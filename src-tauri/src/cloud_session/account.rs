use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cache;
use crate::cloud_session::auth_http;
use crate::cloud_session::coordinator::{
    cloud_session_coordinator, AuthChangeClaim, CloudSessionCoordinator,
};
use crate::cloud_session::http::{authorized, cloud_client_builder};
use crate::cloud_session::model::{AuthRequest, CloudConfig, CloudSession};
use crate::cloud_session::refresh::parse_auth_session;
use crate::cloud_session::session_keyring::{clear_session_from_keyring, save_session_to_keyring};
use crate::cloud_session::store::{
    is_forbidden_supabase_service_role_key, load_cloud_config_file,
    load_cloud_config_file_for_status_check, load_public_cloud_config_file, normalize_supabase_url,
    save_cloud_config_file,
};

pub(crate) async fn best_effort_remote_logout(config: Option<&CloudConfig>) {
    let Some(config) = config else {
        return;
    };
    let Some(session) = config.session.as_ref() else {
        return;
    };
    let Ok(client) = cloud_client_builder(std::time::Duration::from_secs(5)).build() else {
        return;
    };
    let Some(url) = supabase_local_logout_url(&config.supabase_url) else {
        return;
    };
    let _ = authorized(
        client.post(url),
        &config.supabase_key,
        &session.access_token,
    )
    .send()
    .await;
}

pub(super) fn supabase_local_logout_url(origin: &str) -> Option<reqwest::Url> {
    let mut url =
        reqwest::Url::parse(&format!("{}/auth/v1/logout", origin.trim_end_matches('/'))).ok()?;
    // Supabase defaults to global logout. Explicit local scope revokes only
    // the captured old session, so a delayed process cannot revoke a newer
    // session created after an expired durable-gate takeover.
    url.query_pairs_mut().append_pair("scope", "local");
    Some(url)
}

pub(crate) fn merge_supabase_sign_out_result(
    quota_warning: Option<String>,
    quota_cleanup_pending: bool,
    local_result: Result<Value, String>,
) -> Value {
    match local_result {
        Ok(mut result) => {
            if let Some(object) = result.as_object_mut() {
                object.insert("signedOut".to_string(), Value::Bool(true));
                object.insert(
                    "quotaCleanupPending".to_string(),
                    Value::Bool(quota_cleanup_pending),
                );
                if let Some(warning) = quota_warning {
                    object.insert("message".to_string(), Value::String(warning));
                }
            }
            result
        }
        Err(_) => json!({
            "success": false,
            "signedOut": false,
            "localSignOutError": true,
            "quotaCleanupPending": quota_cleanup_pending,
            "message": if quota_cleanup_pending || quota_warning.is_some() {
                pick!(
                    "退出未完成：本机安全存储或额度同步停止状态未能安全保存，请修复本地存储后重试。",
                    "Sign-out is not finished: secure storage on this computer, or the stopped state of quota sync, could not be saved safely. Fix local storage and try again."
                )
            } else {
                pick!(
                    "退出未完成：本机安全存储或配置清理失败，请重试。",
                    "Sign-out is not finished: secure storage or settings on this computer could not be cleared. Try again."
                )
            }
        }),
    }
}

pub(super) fn public_cloud_config_value(config: &CloudConfig) -> Value {
    json!({
        "supabase_url": config.supabase_url,
        "supabase_key": config.supabase_key
    })
}

pub fn get_cloud_config_impl(app: &AppContext) -> Result<Value, String> {
    let config = load_public_cloud_config_file(app)?;
    Ok(public_cloud_config_value(&config))
}

pub fn save_cloud_config_impl(app: &AppContext, config: CloudConfig) -> Result<Value, String> {
    let candidate_key = config.supabase_key.trim().to_string();
    if is_forbidden_supabase_service_role_key(&candidate_key) {
        return Err(
            "Service-role keys are forbidden; use a publishable or legacy anon key.".to_string(),
        );
    }
    let existing = load_cloud_config_file(app)?;
    let next = CloudConfig {
        supabase_url: normalize_supabase_url(&config.supabase_url),
        supabase_key: candidate_key,
        session: None,
    };

    let mut clear_secure_session = clear_session_from_keyring;
    persist_cloud_config_change(app, existing, next, &mut clear_secure_session)
}

pub(super) fn persist_cloud_config_change(
    app: &AppContext,
    existing: CloudConfig,
    mut next: CloudConfig,
    clear_secure_session: &mut crate::cloud_session::session_keyring::ClearSecureSession<'_>,
) -> Result<Value, String> {
    let identity_changes =
        existing.supabase_url != next.supabase_url || existing.supabase_key != next.supabase_key;
    if identity_changes && existing.session.is_some() {
        return Err("Please sign out before changing the Supabase project or key.".to_string());
    }

    if !identity_changes {
        next.session = existing.session;
    } else {
        // Stop quota work before attempting any fallible identity cleanup.
        // A keyring failure must leave the old project intact and sync off.
        crate::quota_sync_state::invalidate_session_locally(app);
        cache::invalidate_all(&app.db_path());
        return cloud_session_coordinator().commit_cloud_identity_change_with_ops(
            app,
            clear_secure_session,
            || {
                save_cloud_config_file(app, &next)?;
                Ok(json!({
                    "success": true,
                    "message": "Supabase configuration saved."
                }))
            },
        );
    }

    save_cloud_config_file(app, &next)?;
    Ok(json!({
        "success": true,
        "message": "Supabase configuration saved."
    }))
}

pub async fn get_cloud_status_impl(app: &AppContext) -> Result<Value, String> {
    let config = load_cloud_config_file_for_status_check(app)?;
    let session = config.session.as_ref();
    Ok(json!({
        "configured": !config.supabase_url.is_empty() && !config.supabase_key.is_empty(),
        "authenticated": session.is_some(),
        "email": session.map(|s| s.email.clone()).unwrap_or_default(),
        "userId": session.map(|s| s.user_id.clone()).unwrap_or_default()
    }))
}

fn persist_new_cloud_session(
    app: &AppContext,
    claim: AuthChangeClaim,
    session: &CloudSession,
) -> Result<(), String> {
    cloud_session_coordinator().commit_new_session_with_keyring_ops(
        app,
        claim,
        clear_session_from_keyring,
        || save_session_to_keyring(session),
    )?;
    cache::invalidate_all(&app.db_path());
    Ok(())
}

pub async fn supabase_sign_in_impl(
    app: &AppContext,
    credentials: AuthRequest,
) -> Result<Value, String> {
    let auth_claim = cloud_session_coordinator().begin_auth_change(app)?;
    let config = load_cloud_config_file(app)?;
    cloud_session_coordinator().ensure_auth_claim_current(app, auth_claim)?;
    if config.session.is_some() {
        return Err("Please sign out before signing in to another account.".to_string());
    }
    if config.supabase_url.is_empty() || config.supabase_key.is_empty() {
        return Err("Please configure Supabase URL and publishable key first.".to_string());
    }

    let url = format!("{}/auth/v1/token?grant_type=password", config.supabase_url);
    let response = auth_http::request_auth(
        &url,
        &config.supabase_key,
        &json!({ "email": credentials.email, "password": credentials.password }),
        auth_http::AuthOperation::SignIn,
        // Poll only the atomic generation while awaiting HTTP. The durable gate
        // is checked below and by the commit, without synchronous disk polling.
        || cloud_session_coordinator().ensure_current(auth_claim.generation),
    )
    .await;
    cloud_session_coordinator().ensure_auth_claim_current(app, auth_claim)?;
    let body = response?;
    let session = parse_auth_session(&body)
        .ok_or_else(|| "Invalid Supabase sign in response.".to_string())?;
    let email = session.email.clone();
    let user_id = session.user_id.clone();
    persist_new_cloud_session(app, auth_claim, &session)?;

    Ok(json!({
        "success": true,
        "message": "Signed in to Supabase.",
        "email": email,
        "userId": user_id
    }))
}

pub async fn supabase_sign_up_impl(
    app: &AppContext,
    credentials: AuthRequest,
) -> Result<Value, String> {
    let auth_claim = cloud_session_coordinator().begin_auth_change(app)?;
    let config = load_cloud_config_file(app)?;
    cloud_session_coordinator().ensure_auth_claim_current(app, auth_claim)?;
    if config.session.is_some() {
        return Err("Please sign out before creating or switching accounts.".to_string());
    }
    if config.supabase_url.is_empty() || config.supabase_key.is_empty() {
        return Err("Please configure Supabase URL and publishable key first.".to_string());
    }

    let url = format!("{}/auth/v1/signup", config.supabase_url);
    let response = auth_http::request_auth(
        &url,
        &config.supabase_key,
        &json!({ "email": credentials.email, "password": credentials.password }),
        auth_http::AuthOperation::SignUp,
        || cloud_session_coordinator().ensure_current(auth_claim.generation),
    )
    .await;
    cloud_session_coordinator().ensure_auth_claim_current(app, auth_claim)?;
    let body = response?;
    finish_sign_up_response(
        app,
        cloud_session_coordinator(),
        auth_claim,
        &body,
        |session| persist_new_cloud_session(app, auth_claim, session),
    )
}

pub(super) fn finish_sign_up_response<F>(
    app: &AppContext,
    coordinator: &CloudSessionCoordinator,
    claim: AuthChangeClaim,
    body: &Value,
    persist: F,
) -> Result<Value, String>
where
    F: FnOnce(&CloudSession) -> Result<(), String>,
{
    // Email-confirmation responses carry no session to commit, so they need an
    // explicit fence too. An obsolete signup must not report current success.
    coordinator.ensure_auth_claim_current(app, claim)?;
    if let Some(session) = parse_auth_session(body) {
        let email = session.email.clone();
        let user_id = session.user_id.clone();
        persist(&session)?;
        Ok(json!({
            "success": true,
            "message": "Supabase account created and signed in.",
            "email": email,
            "userId": user_id
        }))
    } else {
        Ok(json!({
            "success": true,
            "message": "Supabase account created. Check your email if confirmation is required."
        }))
    }
}
