//! 公司额度端点的响应解析与信封合成。
//!
//! 从 `quota/custom.rs` 切出。这一层面对的是**别人写的接口**：字段可能缺、可能是字符串也可能是
//! 数字、单位可能写 `%` 也可能写 `0.42`。所有宽容都在这里，而且只在这里——
//! 端点管理（凭据、增删改、限流状态）那半边不该知道响应的形状。
//!
//! 输出统一是 `QuotaProviderEnvelope`，与其它来源同构，所以看板不需要为它写特例。

use chrono::{DateTime, Utc};
use reqwest::header::{ACCEPT, RETRY_AFTER};
use reqwest::{redirect, StatusCode};
use serde_json::Value;

use crate::app_paths::AppContext;
use crate::settings;

use super::custom::{
    clear_rate_limit, decode_bound_key, last_good_file_name, load_api_key_for_read,
    lock_endpoint_mutations, provider_id, rate_limit_is_active, register_rate_limit,
    remove_legacy_endpoint_snapshots, same_endpoint_origin, CONNECT_TIMEOUT, MAX_RESPONSE_BYTES,
    REQUEST_TIMEOUT, RESPONSE_SCHEMA_VERIFIED, STALE_AFTER_SECONDS,
};
use super::types::{
    QuotaCapability, QuotaMode, QuotaProviderEnvelope, QuotaScope, QuotaSource, QuotaStatus,
    QuotaUnit, QuotaWindowSnapshot, QuotaWindowStatus,
};
use super::{finalize_with_persisted_last_good, format_timestamp, remove_persisted_snapshot};
use crate::settings::CustomQuotaEndpointConfig;

fn error_envelope(
    config: &CustomQuotaEndpointConfig,
    status: QuotaStatus,
    reason: &str,
) -> QuotaProviderEnvelope {
    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: provider_id(&config.id),
        display_name: config.display_name.clone(),
        scope: QuotaScope::ApiOrganization,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::PlanDependent,
        status,
        windows: Vec::new(),
        reason_code: Some(reason.to_string()),
        action: None,
    }
}

fn value_at<'a>(root: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(root, |value, key| value.get(*key))
}

pub(super) fn number_at(root: &Value, paths: &[&[&str]]) -> Result<Option<f64>, ()> {
    let mut selected = None;
    let mut saw_null = false;
    for path in paths {
        let Some(value) = value_at(root, path) else {
            continue;
        };
        let number = match value {
            Value::Number(number) => number.as_f64(),
            Value::String(text) => text.parse::<f64>().ok(),
            Value::Null => {
                saw_null = true;
                continue;
            }
            _ => None,
        }
        .ok_or(())?;
        if !number.is_finite() || number < 0.0 {
            return Err(());
        }
        if saw_null || selected.is_some_and(|current: f64| (current - number).abs() > 0.000_001) {
            return Err(());
        }
        selected = Some(number);
    }
    if saw_null && selected.is_some() {
        return Err(());
    }
    Ok(selected)
}

fn observed_at(root: &Value, fetched_at: DateTime<Utc>) -> String {
    for path in [
        &["observed_at"][..],
        &["observedAt"][..],
        &["generated_at"][..],
        &["generatedAt"][..],
        &["timestamp"][..],
    ] {
        let Some(text) = value_at(root, path).and_then(Value::as_str) else {
            continue;
        };
        let Ok(parsed) = DateTime::parse_from_rfc3339(text) else {
            continue;
        };
        let parsed = parsed.with_timezone(&Utc);
        if parsed <= fetched_at + chrono::Duration::minutes(5) {
            return format_timestamp(parsed);
        }
    }
    format_timestamp(fetched_at)
}

struct PercentWindowSpec<'a> {
    id: &'a str,
    label: &'a str,
    window_minutes: Option<u64>,
    used_paths: &'a [&'a [&'a str]],
    limit_paths: &'a [&'a [&'a str]],
}

fn percent_window(
    root: &Value,
    provider: &str,
    observed_at: &str,
    fetched_at: &str,
    spec: PercentWindowSpec<'_>,
) -> Result<Option<QuotaWindowSnapshot>, ()> {
    let used = number_at(root, spec.used_paths)?;
    let limit = number_at(root, spec.limit_paths)?;
    let (Some(used), Some(limit)) = (used, limit) else {
        return if used.is_none() && limit.is_none() {
            Ok(None)
        } else {
            Err(())
        };
    };
    if limit <= 0.0 || used > limit {
        return Err(());
    }
    let used_percent = used / limit * 100.0;
    Ok(Some(QuotaWindowSnapshot {
        provider_id: provider.to_string(),
        window_id: spec.id.to_string(),
        window_label: spec.label.to_string(),
        account_label: None,
        scope: QuotaScope::ApiOrganization,
        source: QuotaSource::OfficialApi,
        status: QuotaWindowStatus::Ok,
        used: Some(used_percent),
        limit: Some(100.0),
        remaining: Some(100.0 - used_percent),
        unit: QuotaUnit::Percent,
        currency: None,
        window_minutes: spec.window_minutes,
        resets_at: None,
        observed_at: observed_at.to_string(),
        fetched_at: fetched_at.to_string(),
        stale_after_seconds: STALE_AFTER_SECONDS,
        reason_code: None,
    }))
}

pub(super) fn parse_quota_response(
    config: &CustomQuotaEndpointConfig,
    root: &Value,
    fetched_at: DateTime<Utc>,
) -> Result<QuotaProviderEnvelope, ()> {
    let root = root
        .get("data")
        .filter(|value| value.is_object())
        .unwrap_or(root);
    if !root.is_object() {
        return Err(());
    }
    let provider = provider_id(&config.id);
    let observed_at = observed_at(root, fetched_at);
    let fetched_at = format_timestamp(fetched_at);
    let mut windows = Vec::new();

    let specs = [
        PercentWindowSpec {
            id: "key-daily",
            label: "API Key 今日限额",
            window_minutes: Some(1_440),
            used_paths: &[&["key_day_cost_cny"]],
            limit_paths: &[&["key_daily_limit_effective_cny"]],
        },
        PercentWindowSpec {
            id: "user-daily",
            label: "用户今日限额",
            window_minutes: Some(1_440),
            used_paths: &[&["user_quota", "day_cost_cny"]],
            limit_paths: &[&["user_quota", "day_limit_cny"]],
        },
        PercentWindowSpec {
            id: "user-monthly",
            label: "用户本月限额",
            window_minutes: None,
            used_paths: &[&["user_quota", "month_cost_cny"]],
            limit_paths: &[&["user_quota", "month_limit_cny"]],
        },
    ];
    for spec in specs {
        if let Some(window) = percent_window(root, &provider, &observed_at, &fetched_at, spec)? {
            windows.push(window);
        }
    }
    if windows.is_empty() {
        return Err(());
    }
    Ok(QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: provider,
        display_name: config.display_name.clone(),
        scope: QuotaScope::ApiOrganization,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::PlanDependent,
        status: QuotaStatus::Ok,
        windows,
        reason_code: None,
        action: None,
    })
}

fn with_matching_current_config<R>(
    app: &AppContext,
    config: &CustomQuotaEndpointConfig,
    action: impl FnOnce() -> R,
) -> Option<R> {
    let _mutation = lock_endpoint_mutations();
    let current = settings::load_settings_result(app).ok()?;
    current
        .quota_custom_endpoints
        .iter()
        .any(|saved| saved.id == config.id && saved.enabled && saved.url == config.url)
        .then(action)
}

fn capture_current_key<F>(
    app: &AppContext,
    expected: &CustomQuotaEndpointConfig,
    retry: bool,
    read: &F,
) -> Option<(CustomQuotaEndpointConfig, Result<Option<String>, String>)>
where
    F: Fn(&str, bool) -> Result<Option<String>, String>,
{
    let _mutation = lock_endpoint_mutations();
    let current = settings::load_settings_result(app).ok()?;
    let config = current
        .quota_custom_endpoints
        .into_iter()
        .find(|config| config.id == expected.id && config.enabled)?;
    if !same_endpoint_origin(&expected.url, &config.url) {
        return None;
    }
    let key =
        read(&config.id, retry).map(|raw| raw.and_then(|raw| decode_bound_key(&raw, &config.url)));
    Some((config, key))
}

pub(super) async fn request_provider(
    app: &AppContext,
    config: &CustomQuotaEndpointConfig,
    api_key: &str,
) -> QuotaProviderEnvelope {
    let now = Utc::now();
    if with_matching_current_config(app, config, || ()).is_none() {
        return error_envelope(config, QuotaStatus::Error, "source_temporarily_unavailable");
    }
    let app_data_dir = app.app_data_dir();
    if rate_limit_is_active(app_data_dir, config, now) {
        return error_envelope(config, QuotaStatus::Error, "rate_limited");
    }
    let client = match reqwest::Client::builder()
        .redirect(redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .build()
    {
        Ok(client) => client,
        Err(_) => return error_envelope(config, QuotaStatus::Error, "upstream_unavailable"),
    };
    let response = match client
        .get(&config.url)
        .header(ACCEPT, "application/json")
        .bearer_auth(api_key)
        .send()
        .await
    {
        Ok(response) => response,
        Err(_) => return error_envelope(config, QuotaStatus::Error, "upstream_unavailable"),
    };
    let status = response.status();
    if status == StatusCode::TOO_MANY_REQUESTS {
        let retry_after = response
            .headers()
            .get(RETRY_AFTER)
            .and_then(|value| value.to_str().ok());
        let _ = with_matching_current_config(app, config, || {
            register_rate_limit(app_data_dir, config, retry_after, Utc::now());
        });
        return error_envelope(config, QuotaStatus::Error, "rate_limited");
    }
    let _ = with_matching_current_config(app, config, || clear_rate_limit(app_data_dir, config));
    match status {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            return error_envelope(config, QuotaStatus::AuthRequired, "api_key_required");
        }
        status if status.is_server_error() => {
            return error_envelope(config, QuotaStatus::Error, "upstream_unavailable");
        }
        status if !status.is_success() => {
            return error_envelope(config, QuotaStatus::Error, "source_temporarily_unavailable");
        }
        _ => {}
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return error_envelope(config, QuotaStatus::Error, "source_schema_unsupported");
    }
    let mut response = response;
    let mut bytes = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
                    return error_envelope(config, QuotaStatus::Error, "source_schema_unsupported");
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(_) => return error_envelope(config, QuotaStatus::Error, "upstream_unavailable"),
        }
    }
    let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
        return error_envelope(config, QuotaStatus::Error, "source_schema_unsupported");
    };
    parse_quota_response(config, &value, now)
        .unwrap_or_else(|_| error_envelope(config, QuotaStatus::Error, "source_schema_unsupported"))
}

pub(crate) async fn collect_custom_providers(
    app: &AppContext,
    configs: &[CustomQuotaEndpointConfig],
    retry_keyring_read: bool,
) -> Vec<QuotaProviderEnvelope> {
    collect_custom_providers_with_reader(app, configs, retry_keyring_read, &load_api_key_for_read)
        .await
}

pub(super) async fn collect_custom_providers_with_reader<F>(
    app: &AppContext,
    configs: &[CustomQuotaEndpointConfig],
    retry_keyring_read: bool,
    read: &F,
) -> Vec<QuotaProviderEnvelope>
where
    F: Fn(&str, bool) -> Result<Option<String>, String>,
{
    let mut tasks = Vec::new();
    for config in configs.iter().filter(|config| config.enabled) {
        remove_legacy_endpoint_snapshots(app.app_data_dir(), &config.id);
        let Some((config, api_key)) = capture_current_key(app, config, retry_keyring_read, read)
        else {
            continue;
        };
        let worker_app = app.clone();
        tasks.push((
            config.clone(),
            tauri::async_runtime::spawn(async move {
                match api_key {
                    Ok(Some(api_key)) => request_provider(&worker_app, &config, &api_key).await,
                    Ok(None) => {
                        error_envelope(&config, QuotaStatus::AuthRequired, "api_key_required")
                    }
                    Err(_) => {
                        error_envelope(&config, QuotaStatus::Error, "secure_storage_unavailable")
                    }
                }
            }),
        ));
    }
    let mut providers = Vec::with_capacity(tasks.len());
    for (config, task) in tasks {
        let envelope = task.await.unwrap_or_else(|_| {
            error_envelope(&config, QuotaStatus::Error, "provider_worker_failed")
        });
        let provider = provider_id(&config.id);
        if let Some(envelope) = with_matching_current_config(app, &config, || {
            if RESPONSE_SCHEMA_VERIFIED {
                finalize_with_persisted_last_good(
                    app.app_data_dir(),
                    &last_good_file_name(&config),
                    &provider,
                    envelope,
                    Utc::now(),
                )
            } else {
                remove_persisted_snapshot(app.app_data_dir(), &last_good_file_name(&config));
                remove_persisted_snapshot(
                    app.app_data_dir(),
                    &format!("quota_lkg_custom_{}.json", config.id),
                );
                envelope
            }
        }) {
            providers.push(envelope);
        }
    }
    providers
}
