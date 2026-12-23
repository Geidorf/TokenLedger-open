//! 本机额度 → 云端投影：哪些 provider、哪些窗口、什么单位可以离开这台机器。
//!
//! 从 `mod.rs` 切出。这里是 `quota-provider-v1` 契约的上行一侧：先把本机信封收敛成
//! `SyncedQuotaProvider`（未知单位窗口剪掉、币种按传输版本降级、未授权 provider 不上行），
//! 再校验一遍云端回来的投影（`validate_synced_providers`），最后编码成 RPC 载荷。
//!
//! 上行与下行放在同一个文件里是刻意的：**两者的白名单必须同步演进**，分开写必然漂移。

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use serde_json::Value;

use crate::quota;
use crate::quota::{
    QuotaCapability, QuotaMode, QuotaProviderEnvelope, QuotaScope, QuotaSource, QuotaStatus,
    QuotaWindowStatus,
};
use crate::settings::AppSettings;

use super::model::*;
use super::QuotaRpcError;
use super::{
    cloud_reason_code, reason_code_registered, scope_key, strip_currency_providers,
    supported_transport, valid_rfc3339, valid_string, validate_window_values,
    window_currency_allowed, CURRENCY_TRANSPORT_VERSION, MAX_PROVIDERS, MAX_SAFE_INTEGER,
    MAX_STABLE_ID_BYTES, MAX_STRING_BYTES, MAX_TIMELINE_INTEGER, MAX_WINDOWS_PER_PROVIDER,
    PRODUCER_MAX_BYTES,
};

pub(crate) fn prune_unknown_unit_windows(value: &mut Value) {
    let Some(providers) = value.get_mut("providers").and_then(Value::as_array_mut) else {
        return;
    };
    providers.retain_mut(|provider| {
        let Some(windows) = provider.get_mut("windows").and_then(Value::as_array_mut) else {
            return true;
        };
        let before = windows.len();
        windows.retain(|window| {
            window
                .get("unit")
                .and_then(Value::as_str)
                .is_none_or(|unit| quota::QUOTA_KNOWN_UNITS.contains(&unit))
        });
        if windows.len() == before {
            return true;
        }
        let has_status = |status: &str| {
            windows
                .iter()
                .any(|window| window.get("status").and_then(Value::as_str) == Some(status))
        };
        let (has_ok, has_stale) = (has_status("ok"), has_status("stale"));
        match provider.get("status").and_then(Value::as_str) {
            Some("ok") if has_ok => true,
            Some("ok") | Some("stale") if has_stale => {
                provider["status"] = Value::String("stale".to_string());
                true
            }
            _ => false,
        }
    });
}

pub(crate) fn validate_synced_providers(
    providers: &[SyncedQuotaProvider],
    transport_version: u8,
) -> Result<(), &'static str> {
    if !supported_transport(transport_version) {
        return Err("quota_sync_unsupported_transport");
    }
    if providers.len() > MAX_PROVIDERS {
        return Err("quota_sync_invalid_provider_count");
    }
    let mut provider_keys = HashSet::new();
    let mut window_keys = HashSet::new();
    for provider in providers {
        if provider.schema_version != 1
            || !valid_string(&provider.provider_id, MAX_STABLE_ID_BYTES, false)
            || !valid_string(&provider.display_name, MAX_STRING_BYTES, false)
            || provider.windows.len() > MAX_WINDOWS_PER_PROVIDER
            || provider.reason_code.as_deref().is_some_and(|reason| {
                !valid_string(reason, MAX_STRING_BYTES, false) || !reason_code_registered(reason)
            })
        {
            return Err("quota_sync_invalid_provider");
        }
        let provider_key = format!("{}:{}", provider.provider_id, scope_key(provider.scope));
        if !provider_keys.insert(provider_key) {
            return Err("quota_sync_duplicate_provider");
        }
        if provider.status == QuotaStatus::Unsupported {
            if provider.mode != QuotaMode::Unsupported
                || provider.capability != QuotaCapability::Unsupported
                || !provider.windows.is_empty()
                || provider.reason_code.is_none()
            {
                return Err("quota_sync_invalid_provider_status");
            }
            continue;
        }
        if provider.mode == QuotaMode::Unsupported
            || provider.capability == QuotaCapability::Unsupported
        {
            return Err("quota_sync_invalid_provider_status");
        }
        let manual = provider.mode == QuotaMode::Manual;
        if manual != (provider.capability == QuotaCapability::Manual)
            || manual != (provider.scope == QuotaScope::ManualBudget)
        {
            return Err("quota_sync_invalid_provider_mode");
        }
        if matches!(
            provider.status,
            QuotaStatus::AuthRequired | QuotaStatus::Error
        ) {
            if !provider.windows.is_empty() {
                return Err("quota_sync_invalid_provider_status");
            }
            continue;
        }
        if provider.windows.is_empty() {
            return Err("quota_sync_invalid_provider_status");
        }

        let mut has_ok = false;
        let mut has_stale = false;
        for window in &provider.windows {
            if window.provider_id != provider.provider_id
                || window.scope != provider.scope
                || !valid_string(&window.provider_id, MAX_STABLE_ID_BYTES, false)
                || !valid_string(&window.window_id, MAX_STABLE_ID_BYTES, false)
                || !valid_string(&window.window_label, MAX_STRING_BYTES, false)
                || !valid_string(&window.observed_at, MAX_STRING_BYTES, false)
                || !valid_string(&window.fetched_at, MAX_STRING_BYTES, false)
                || !valid_rfc3339(&window.observed_at)
                || !valid_rfc3339(&window.fetched_at)
                || window.stale_after_seconds == 0
                || window.stale_after_seconds > MAX_TIMELINE_INTEGER
                || window
                    .window_minutes
                    .is_some_and(|minutes| minutes == 0 || minutes > MAX_TIMELINE_INTEGER)
                || window.resets_at.as_deref().is_some_and(|value| {
                    !valid_string(value, MAX_STRING_BYTES, false) || !valid_rfc3339(value)
                })
                || window.reason_code.as_deref().is_some_and(|reason| {
                    !valid_string(reason, MAX_STRING_BYTES, false)
                        || !reason_code_registered(reason)
                })
                || manual != (window.source == QuotaSource::Manual)
                || match provider.scope {
                    QuotaScope::ConsumerSubscription => {
                        window.source != QuotaSource::LocalAuthorized
                    }
                    QuotaScope::ApiOrganization => window.source != QuotaSource::OfficialApi,
                    QuotaScope::ManualBudget => window.source != QuotaSource::Manual,
                }
                || !window_currency_allowed(window, transport_version)
            {
                return Err("quota_sync_invalid_window");
            }
            let window_key = format!(
                "{}:{}:{}",
                window.provider_id,
                scope_key(window.scope),
                window.window_id
            );
            if !window_keys.insert(window_key) {
                return Err("quota_sync_duplicate_window");
            }
            match window.status {
                QuotaWindowStatus::Ok => {
                    has_ok = true;
                    if !validate_window_values(window) {
                        return Err("quota_sync_invalid_window_values");
                    }
                }
                QuotaWindowStatus::Stale => {
                    has_stale = true;
                    if !validate_window_values(window) {
                        return Err("quota_sync_invalid_window_values");
                    }
                }
                QuotaWindowStatus::AuthRequired | QuotaWindowStatus::Error => {
                    if window.used.is_some() || window.limit.is_some() || window.remaining.is_some()
                    {
                        return Err("quota_sync_invalid_window_values");
                    }
                }
            }
        }
        if (provider.status == QuotaStatus::Ok && !has_ok)
            || (provider.status == QuotaStatus::Stale && !has_stale)
        {
            return Err("quota_sync_invalid_provider_status");
        }
    }
    Ok(())
}

pub(crate) fn project_provider(provider: &QuotaProviderEnvelope) -> SyncedQuotaProvider {
    SyncedQuotaProvider {
        schema_version: provider.schema_version,
        provider_id: provider.provider_id.clone(),
        display_name: provider.display_name.clone(),
        scope: provider.scope,
        mode: provider.mode,
        capability: provider.capability,
        status: provider.status,
        windows: provider
            .windows
            .iter()
            .map(|window| SyncedQuotaWindow {
                provider_id: window.provider_id.clone(),
                window_id: window.window_id.clone(),
                window_label: window.window_label.clone(),
                scope: window.scope,
                source: window.source,
                status: window.status,
                used: window.used,
                limit: window.limit,
                remaining: window.remaining,
                unit: window.unit,
                currency: window.currency.clone(),
                window_minutes: window.window_minutes,
                resets_at: window.resets_at.clone(),
                observed_at: window.observed_at.clone(),
                fetched_at: window.fetched_at.clone(),
                stale_after_seconds: window.stale_after_seconds,
                reason_code: cloud_reason_code(&window.reason_code),
            })
            .collect(),
        reason_code: cloud_reason_code(&provider.reason_code),
    }
}

/// `enabled_balances` is the set of vendor balance Provider IDs the user has
/// switched on; enabling a balance source is its sync authorization.
pub(crate) fn provider_is_authorized(
    provider_id: &str,
    settings: &AppSettings,
    enabled_balances: &HashSet<String>,
) -> bool {
    match provider_id {
        quota::CODEX_PROVIDER_ID => settings.quota_codex_local_enabled,
        quota::CLAUDE_PROVIDER_ID => claude_provider_enabled(settings),
        quota::ANTIGRAVITY_PROVIDER_ID => antigravity_provider_enabled(settings),
        _ if quota::balance::is_balance_provider_id(provider_id) => {
            enabled_balances.contains(provider_id)
        }
        _ => quota::custom::is_sync_enabled_provider(provider_id, &settings.quota_custom_endpoints),
    }
}

pub(crate) fn build_projection(
    providers: &[QuotaProviderEnvelope],
    settings: &AppSettings,
    enabled_balances: &HashSet<String>,
    transport_version: u8,
) -> Result<(Vec<SyncedQuotaProvider>, Vec<u8>), String> {
    let projected = providers
        .iter()
        .filter(|provider| {
            provider_is_authorized(&provider.provider_id, settings, enabled_balances)
        })
        .filter(|provider| {
            matches!(provider.status, QuotaStatus::Ok | QuotaStatus::Stale)
                && !provider.windows.is_empty()
        })
        .map(project_provider)
        .collect::<Vec<_>>();
    let projected = if transport_version >= CURRENCY_TRANSPORT_VERSION {
        projected
    } else {
        strip_currency_providers(projected)
    };
    let bytes = encode_projection(&projected, transport_version)?;
    Ok((projected, bytes))
}

pub(crate) fn encode_projection(
    projected: &[SyncedQuotaProvider],
    transport_version: u8,
) -> Result<Vec<u8>, String> {
    validate_synced_providers(projected, transport_version).map_err(str::to_string)?;
    let bytes =
        serde_json::to_vec(&projected).map_err(|_| "quota_sync_invalid_payload".to_string())?;
    if bytes.len() > PRODUCER_MAX_BYTES {
        return Err("quota_sync_payload_too_large".to_string());
    }
    Ok(bytes)
}

pub(crate) fn provider_key(provider_id: &str, scope: QuotaScope) -> String {
    format!("{provider_id}:{}", scope_key(scope))
}

pub(crate) fn provider_source_observed_at(provider: &SyncedQuotaProvider) -> Option<DateTime<Utc>> {
    provider
        .windows
        .iter()
        .filter_map(|window| DateTime::parse_from_rfc3339(&window.observed_at).ok())
        .map(|timestamp| timestamp.with_timezone(&Utc))
        .max()
}

/// v2 responses list exactly one active state per returned envelope. v3
/// readers may have dropped an envelope (or the newest window) that carried
/// an unknown unit, so an active state may lack its envelope and a kept
/// envelope's newest window may predate the state's source time.
pub(crate) fn validate_provider_states(
    providers: &[SyncedQuotaProvider],
    states: &[QuotaProviderState],
    transport_version: u8,
) -> Result<(), QuotaRpcError> {
    let pruned_reader = transport_version >= CURRENCY_TRANSPORT_VERSION;
    let mut state_keys = HashSet::new();
    for state in states {
        if !valid_string(&state.provider_id, MAX_STABLE_ID_BYTES, false)
            || state.generation > MAX_SAFE_INTEGER
            || !valid_rfc3339(&state.received_at)
            || state
                .source_observed_at
                .as_deref()
                .is_some_and(|value| !valid_rfc3339(value))
            || (state.deleted && state.source_observed_at.is_some())
            || (!state.deleted && state.source_observed_at.is_none())
            || !state_keys.insert(provider_key(&state.provider_id, state.scope))
        {
            return Err(QuotaRpcError::InvalidResponse);
        }
    }
    let active_states = states.iter().filter(|state| !state.deleted).count();
    // Tombstones preserve generation and must not consume the active capacity.
    if active_states > MAX_PROVIDERS
        || active_states < providers.len()
        || (!pruned_reader && active_states != providers.len())
    {
        return Err(QuotaRpcError::InvalidResponse);
    }
    for provider in providers {
        if !matches!(provider.status, QuotaStatus::Ok | QuotaStatus::Stale)
            || provider.windows.is_empty()
        {
            return Err(QuotaRpcError::InvalidResponse);
        }
        let key = provider_key(&provider.provider_id, provider.scope);
        let Some(state) = states
            .iter()
            .find(|state| provider_key(&state.provider_id, state.scope) == key)
        else {
            return Err(QuotaRpcError::InvalidResponse);
        };
        let observed =
            provider_source_observed_at(provider).ok_or(QuotaRpcError::InvalidResponse)?;
        let state_observed = state
            .source_observed_at
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .map(|timestamp| timestamp.with_timezone(&Utc))
            .ok_or(QuotaRpcError::InvalidResponse)?;
        let observed_matches = if pruned_reader {
            observed <= state_observed
        } else {
            observed == state_observed
        };
        if state.deleted || !observed_matches {
            return Err(QuotaRpcError::InvalidResponse);
        }
    }
    Ok(())
}

pub(crate) fn build_upsert_entries(
    projected: Vec<SyncedQuotaProvider>,
    states: &[QuotaProviderState],
) -> Result<Vec<QuotaUpsertEntry>, QuotaRpcError> {
    let mut entries = Vec::with_capacity(projected.len());
    for envelope in projected {
        let key = provider_key(&envelope.provider_id, envelope.scope);
        let state = states
            .iter()
            .find(|state| provider_key(&state.provider_id, state.scope) == key);
        let generation = state.map_or(0, |state| state.generation);
        if let Some(tombstone) = state.filter(|state| state.deleted) {
            let observed =
                provider_source_observed_at(&envelope).ok_or(QuotaRpcError::InvalidPayload)?;
            let deleted_at = DateTime::parse_from_rfc3339(&tombstone.received_at)
                .map_err(|_| QuotaRpcError::InvalidResponse)?
                .with_timezone(&Utc);
            // A snapshot captured before an explicit delete is never allowed
            // to resurrect the Provider. A genuinely newer local observation
            // may publish again using the current generation.
            if observed <= deleted_at {
                continue;
            }
        }
        entries.push(QuotaUpsertEntry {
            generation,
            envelope,
        });
    }
    let bytes = serde_json::to_vec(&entries).map_err(|_| QuotaRpcError::InvalidPayload)?;
    if bytes.len() > PRODUCER_MAX_BYTES {
        return Err(QuotaRpcError::PayloadTooLarge);
    }
    Ok(entries)
}

pub(crate) fn claude_provider_enabled(settings: &AppSettings) -> bool {
    settings.quota_claude_statusline_enabled || settings.quota_claude_codexbar_enabled
}

pub(crate) fn antigravity_provider_enabled(settings: &AppSettings) -> bool {
    settings.quota_antigravity_local_enabled
}
