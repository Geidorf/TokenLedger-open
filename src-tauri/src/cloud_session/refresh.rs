use chrono::Utc;
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_session::coordinator::{
    cloud_session_coordinator, AuthChangeClaim, CloudSessionUseLease,
};
use crate::cloud_session::http::{
    cloud_client_builder, send_cloud_request_with_retry, supabase_api_error,
};
use crate::cloud_session::model::{CloudConfig, CloudSession};
use crate::cloud_session::session_keyring::{clear_session_from_keyring, save_session_to_keyring};
use crate::cloud_session::store::load_cloud_config_file;

pub(super) fn parse_auth_session(body: &Value) -> Option<CloudSession> {
    let source = body
        .get("session")
        .filter(|v| v.is_object())
        .unwrap_or(body);
    let access_token = source.get("access_token")?.as_str()?.to_string();
    let refresh_token = source.get("refresh_token")?.as_str()?.to_string();
    let expires_in = source
        .get("expires_in")
        .and_then(|v| v.as_i64())
        .unwrap_or(3600);
    let user = source.get("user").or_else(|| body.get("user"))?;
    let user_id = user.get("id")?.as_str()?.to_string();
    let email = user
        .get("email")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    Some(CloudSession {
        access_token,
        refresh_token,
        user_id,
        email,
        expires_at: Utc::now().timestamp() + expires_in - 60,
    })
}

async fn refresh_session_if_needed(app: &AppContext) -> Result<CloudConfig, String> {
    let lease = cloud_session_coordinator().begin_session_use(app)?;
    refresh_session_if_needed_with_lease(app, &lease).await
}

/// Acquire a durable-epoch-fenced cloud session for callers outside this
/// module. The returned lease must be retained for the entire remote request;
/// callers must validate it before send and after response, and use
/// `commit_if_current` for any account-scoped local commit.
pub(crate) async fn acquire_current_cloud_session(
    app: &AppContext,
) -> Result<(CloudConfig, CloudSessionUseLease), String> {
    let _ = refresh_session_if_needed(app).await?;
    let lease = cloud_session_coordinator().begin_session_use(app)?;
    let config = load_cloud_config_file(app)?;
    lease.ensure_current(app)?;
    Ok((config, lease))
}

async fn refresh_session_if_needed_with_lease(
    app: &AppContext,
    lease: &CloudSessionUseLease,
) -> Result<CloudConfig, String> {
    let expected_generation = lease.generation;
    let config = load_cloud_config_file(app)?;
    lease.ensure_current(app)?;
    let session = config
        .session
        .clone()
        .ok_or_else(|| "Please sign in to Supabase first.".to_string())?;

    if config.supabase_url.is_empty() || config.supabase_key.is_empty() {
        return Err("Please configure Supabase URL and publishable key first.".to_string());
    }

    if session.expires_at > Utc::now().timestamp() + 60 {
        lease.ensure_current(app)?;
        return Ok(config);
    }

    let coordinator = cloud_session_coordinator();
    let mut refresh_claim = coordinator.claim_refresh(expected_generation)?;
    if !refresh_claim.is_leader() {
        return refresh_claim.wait_result(app).await;
    }

    // Re-read after winning the flight. A preceding flight can finish between
    // the first stale read and this claim being installed.
    let latest = load_cloud_config_file(app)?;
    lease.ensure_current(app)?;
    let result = match latest.session.as_ref() {
        Some(current) if current.expires_at > Utc::now().timestamp() + 60 => Ok(latest),
        Some(_) => perform_session_refresh(app, lease, expected_generation, latest).await,
        None => Err("Please sign in to Supabase first.".to_string()),
    };
    refresh_claim.publish(result.clone())?;
    result
}

async fn perform_session_refresh(
    app: &AppContext,
    lease: &CloudSessionUseLease,
    expected_generation: u64,
    mut config: CloudConfig,
) -> Result<CloudConfig, String> {
    let session = config
        .session
        .clone()
        .ok_or_else(|| "Please sign in to Supabase first.".to_string())?;

    let url = format!(
        "{}/auth/v1/token?grant_type=refresh_token",
        config.supabase_url
    );
    let client = cloud_client_builder(std::time::Duration::from_secs(10))
        .build()
        .map_err(|error| format!("Supabase session refresh client unavailable: {error}"))?;
    lease.ensure_current(app)?;
    // 超时后重发同一个 refresh token 不会让用户掉线：Supabase 允许 10 秒内重复使用；更晚的话，
    // 只要它是当前令牌的上一个，仍会拿回当前令牌。不重发反而把同一次重试拖到下次同步。
    let res = send_cloud_request_with_retry("Supabase session refresh", || {
        client
            .post(&url)
            .header("apikey", &config.supabase_key)
            .header("Content-Type", "application/json")
            .json(&json!({ "refresh_token": session.refresh_token }))
    })
    .await?;
    // Re-read the durable gate before interpreting or committing an old
    // process's response. Process-local generation alone is insufficient.
    lease.ensure_current(app)?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        lease.ensure_current(app)?;
        if matches!(status.as_u16(), 400 | 401 | 403) {
            config.session = None;
            cloud_session_coordinator().commit_new_session_with_keyring_ops(
                app,
                AuthChangeClaim {
                    generation: expected_generation,
                    gate_epoch: lease.gate_epoch,
                },
                clear_session_from_keyring,
                || Ok(()),
            )?;
            crate::quota_sync_state::invalidate_session_locally(app);
            return Err("Supabase session expired. Please sign in again.".to_string());
        }
        return Err(supabase_api_error(status, body));
    }

    let body: Value = res.json().await.map_err(|e| e.without_url().to_string())?;
    lease.ensure_current(app)?;
    let refreshed = parse_auth_session(&body)
        .ok_or_else(|| "Invalid Supabase refresh response.".to_string())?;
    if refreshed.user_id != session.user_id {
        return Err("Invalid Supabase refresh response.".to_string());
    }
    cloud_session_coordinator().commit_new_session_with_keyring_ops(
        app,
        AuthChangeClaim {
            generation: expected_generation,
            gate_epoch: lease.gate_epoch,
        },
        clear_session_from_keyring,
        || save_session_to_keyring(&refreshed),
    )?;
    config.session = Some(refreshed);
    Ok(config)
}
