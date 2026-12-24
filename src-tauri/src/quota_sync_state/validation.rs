//! 额度快照的取值规则：哪些原因码能上云、窗口数值是否自洽、绑定是否属于当前账号。

use super::model::{CloudIdentity, QuotaSyncBinding, SyncedQuotaProvider, SyncedQuotaWindow};
use crate::quota::{self, QuotaScope, QuotaUnit};
use chrono::DateTime;

/// Epoch/generation stream shared by every transport. Binding, delete and
/// global clear always use the v2 functions (contract §6.1).
pub(crate) const TRANSPORT_VERSION: u8 = 2;
/// Read/write transport that additionally carries `unit='currency'`. Clouds
/// without it answer PGRST202/404 and the client falls back to v2.
pub(crate) const CURRENCY_TRANSPORT_VERSION: u8 = 3;
pub(crate) const MAX_STRING_BYTES: usize = 512;
pub(crate) const MAX_STABLE_ID_BYTES: usize = 128;
pub(crate) const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

pub(crate) fn valid_rfc3339(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value).is_ok()
}

pub(crate) fn valid_string(value: &str, max_bytes: usize, allow_empty: bool) -> bool {
    (allow_empty || !value.is_empty()) && value.len() <= max_bytes
}

pub(crate) fn reason_code_registered(value: &str) -> bool {
    if quota::BALANCE_REASON_CODES.contains(&value) {
        return true;
    }
    matches!(
        value,
        "local_authorization_required"
            | "app_server_unavailable"
            | "app_server_timeout"
            | "app_server_auth_required"
            | "consumer_api_unavailable"
            | "source_not_found"
            | "permission_denied"
            | "secure_storage_unavailable"
            | "source_schema_unsupported"
            | "source_scan_truncated"
            | "source_temporarily_unavailable"
            | "provider_worker_failed"
            | "provider_cache_unavailable"
            | "claude_local_authorization_required"
            | "claude_statusline_snapshot_missing"
            | "claude_statusline_snapshot_invalid"
            | "claude_codexbar_unavailable"
            | "claude_codexbar_timeout"
            | "claude_codexbar_response_invalid"
            | "reset_elapsed"
            | "observation_stale"
            | "credits_unlimited"
            | "admin_key_required"
            | "rate_limited"
            | "upstream_unavailable"
    )
}

/// Local-only failure codes that quota-provider-v1 §4 lets ride on LKG
/// `stale` snapshots. They are not part of the cloud wire enum, and released
/// readers reject unknown codes, so the upload carries the generic
/// `source_temporarily_unavailable` instead; the local display keeps the
/// precise code.
pub(crate) fn local_only_stale_reason(value: &str) -> bool {
    matches!(
        value,
        "claude_native_authorization_required"
            | "claude_native_cli_unavailable"
            | "claude_native_timeout"
            | "claude_native_usage_unavailable"
            | "claude_native_subscription_unavailable"
            | "claude_native_response_invalid"
            | "antigravity_native_authorization_required"
            | "antigravity_native_source_not_found"
            | "antigravity_native_port_unavailable"
            | "antigravity_native_timeout"
            | "antigravity_native_response_invalid"
            | "antigravity_codexbar_unavailable"
            | "antigravity_codexbar_timeout"
            | "antigravity_codexbar_response_invalid"
    )
}

pub(crate) fn cloud_reason_code(reason: &Option<String>) -> Option<String> {
    reason.as_deref().map(|value| {
        if !reason_code_registered(value) && local_only_stale_reason(value) {
            "source_temporarily_unavailable".to_string()
        } else {
            value.to_string()
        }
    })
}

fn approximately_equal(left: f64, right: f64) -> bool {
    let scale = left.abs().max(right.abs()).max(1.0);
    (left - right).abs() <= f64::EPSILON * scale * 16.0
}

pub(super) fn validate_window_values(window: &SyncedQuotaWindow) -> bool {
    let values = [window.used, window.limit, window.remaining];
    if values
        .iter()
        .flatten()
        .any(|value| !value.is_finite() || *value < 0.0)
    {
        return false;
    }
    if window.reason_code.as_deref() == Some("credits_unlimited") {
        return window.unit == QuotaUnit::Credits
            && window.used.is_none()
            && window.limit.is_none()
            && window.remaining.is_none();
    }
    if window.unit == QuotaUnit::Percent {
        let Some(used) = window.used else {
            return false;
        };
        if used > 100.0 || window.limit.is_some_and(|limit| limit != 100.0) {
            return false;
        }
        return window.remaining.is_none_or(|remaining| {
            remaining <= 100.0 && approximately_equal(remaining, 100.0 - used)
        });
    }
    if window.used.is_none() && window.limit.is_none() && window.remaining.is_none() {
        return false;
    }
    if let (Some(used), Some(limit)) = (window.used, window.limit) {
        if used > limit {
            return false;
        }
    }
    if let (Some(remaining), Some(limit)) = (window.remaining, window.limit) {
        if remaining > limit {
            return false;
        }
    }
    match (window.used, window.limit, window.remaining) {
        (Some(used), Some(limit), Some(remaining)) => approximately_equal(remaining, limit - used),
        _ => true,
    }
}

pub(crate) fn scope_key(scope: QuotaScope) -> &'static str {
    match scope {
        QuotaScope::ConsumerSubscription => "consumer-subscription",
        QuotaScope::ApiOrganization => "api-organization",
        QuotaScope::ManualBudget => "manual-budget",
    }
}

pub(super) fn supported_transport(transport_version: u8) -> bool {
    transport_version == TRANSPORT_VERSION || transport_version == CURRENCY_TRANSPORT_VERSION
}

pub(super) fn window_currency_allowed(window: &SyncedQuotaWindow, transport_version: u8) -> bool {
    (window.unit != QuotaUnit::Currency || transport_version >= CURRENCY_TRANSPORT_VERSION)
        && quota::currency_fields_valid(
            window.unit,
            window.currency.as_deref(),
            window.window_minutes,
            window.resets_at.as_deref(),
            window.reason_code.as_deref(),
        )
}

pub(crate) fn provider_has_currency(provider: &SyncedQuotaProvider) -> bool {
    provider
        .windows
        .iter()
        .any(|window| window.unit == QuotaUnit::Currency)
}

/// Contract §6.1: an old cloud cannot accept currency windows, so the whole
/// envelope is withheld from the v2 upload while other Providers still sync.
pub(crate) fn strip_currency_providers(
    projected: Vec<SyncedQuotaProvider>,
) -> Vec<SyncedQuotaProvider> {
    projected
        .into_iter()
        .filter(|provider| !provider_has_currency(provider))
        .collect()
}

pub(crate) fn binding_matches(binding: &QuotaSyncBinding, identity: &CloudIdentity) -> bool {
    binding.transport_version == TRANSPORT_VERSION
        && binding.supabase_origin == identity.origin
        && binding.user_id == identity.user_id
}

/// 云端身份只认干净的来源地址（协议、主机、端口）和正常的用户 id；其余一律当作没有登录。
pub(crate) fn normalize_cloud_identity(identity: &CloudIdentity) -> Option<CloudIdentity> {
    if !valid_string(&identity.user_id, MAX_STRING_BYTES, false)
        || identity.user_id.chars().any(char::is_control)
    {
        return None;
    }
    let url = reqwest::Url::parse(&identity.origin).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return None;
    }
    let origin = url.origin().ascii_serialization();
    if !valid_string(&origin, MAX_STRING_BYTES, false) {
        return None;
    }
    Some(CloudIdentity {
        origin,
        user_id: identity.user_id.clone(),
    })
}
