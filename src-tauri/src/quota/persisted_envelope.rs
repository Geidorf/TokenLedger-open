//! 「最后一次好观测」的持久化：三家 provider 共用的一套快照读写与校验。
//!
//! 云端读取失败时，界面显示的应当是**上一次成功观测到的额度**，并明确标注它已经陈旧，
//! 而不是空白。这份缓存就是 last-good 信封：`quota_lkg_{codex,claude,antigravity}.json`。
//!
//! 它有三个必须一起看的部分，所以放在同一个模块里：
//!
//! 1. **写入**：只有「直接来源的观测」才值得持久化（`is_direct_source_observation`）——
//!    从缓存里读出来又原样写回去，会让陈旧数据永远看起来新鲜。
//! 2. **读取与校验**（`validate_persisted_envelope`）：字段合法性、窗口 id 形状、时间戳不得
//!    远超当前时钟、保留期（`LAST_GOOD_RETENTION`）。磁盘上的文件可能被改过，必须当作不可信输入。
//! 3. **降级**（`finalize_with_persisted_last_good`）：把「刚拿到的失败结果」与「上次的好观测」
//!    合成最终要交给 UI 的信封。

use std::path::Path;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::codex_common::sanitize_plan_type;
use super::provider_ids::is_api_organization;
use super::types::{
    QuotaAction, QuotaMode, QuotaProviderEnvelope, QuotaScope, QuotaSource, QuotaStatus, QuotaUnit,
    QuotaWindowStatus,
};
use super::{
    currency_fields_valid, format_timestamp, persistence_guard, CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS,
    LAST_GOOD_RETENTION, MAX_FUTURE_CLOCK_SKEW_SECONDS, MAX_PERSISTED_ENVELOPE_BYTES,
};
use crate::private_app_data::{atomic_write_private, read_bounded_private_file, SnapshotFailure};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct PersistedEnvelope {
    pub(super) schema_version: u8,
    pub(super) stored_at: String,
    pub(super) envelope: QuotaProviderEnvelope,
}

pub(super) fn finalize_with_persisted_last_good(
    app_data_dir: &Path,
    file_name: &str,
    provider_id: &str,
    envelope: QuotaProviderEnvelope,
    stale_action: fn(&str) -> Option<QuotaAction>,
    now: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let _persistence = persistence_guard();
    if is_direct_source_observation(&envelope) {
        let _ = persist_last_good(app_data_dir, file_name, &envelope, now);
        return envelope;
    }
    if !envelope.windows.is_empty() {
        return envelope;
    }
    let reason_code = envelope
        .reason_code
        .as_deref()
        .unwrap_or("source_temporarily_unavailable");
    read_persisted_last_good(app_data_dir, file_name, provider_id, now)
        .map(|last_good| {
            stale_from_last_good(&last_good, reason_code, stale_action(reason_code), now)
        })
        .unwrap_or(envelope)
}

/// 刚读取失败时改用上一次的好观测：窗口原样保留，状态与原因换成「陈旧」，动作由来源自己给。
pub(super) fn stale_from_last_good(
    last_good: &QuotaProviderEnvelope,
    reason_code: &str,
    action: Option<QuotaAction>,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let mut envelope = last_good.clone();
    let fetched_at = format_timestamp(fetched_at);
    envelope.status = QuotaStatus::Stale;
    envelope.reason_code = Some(reason_code.to_string());
    envelope.action = action;
    for window in &mut envelope.windows {
        window.status = QuotaWindowStatus::Stale;
        window.fetched_at.clone_from(&fetched_at);
        window.reason_code = Some(reason_code.to_string());
    }
    envelope
}

pub(super) fn is_direct_source_observation(envelope: &QuotaProviderEnvelope) -> bool {
    !envelope.windows.is_empty() && envelope.status == QuotaStatus::Ok
}

pub(super) fn persist_last_good(
    app_data_dir: &Path,
    file_name: &str,
    envelope: &QuotaProviderEnvelope,
    now: DateTime<Utc>,
) -> Result<(), SnapshotFailure> {
    let mut envelope = envelope.clone();
    envelope.action = None;
    let persisted = PersistedEnvelope {
        schema_version: 1,
        stored_at: format_timestamp(now),
        envelope,
    };
    let bytes = serde_json::to_vec(&persisted).map_err(|_| SnapshotFailure::Invalid)?;
    if bytes.len() > MAX_PERSISTED_ENVELOPE_BYTES {
        return Err(SnapshotFailure::Invalid);
    }
    atomic_write_private(app_data_dir, file_name, &bytes)
}

pub(super) fn read_persisted_last_good(
    app_data_dir: &Path,
    file_name: &str,
    provider_id: &str,
    now: DateTime<Utc>,
) -> Result<QuotaProviderEnvelope, SnapshotFailure> {
    let bytes = read_bounded_private_file(app_data_dir, file_name, MAX_PERSISTED_ENVELOPE_BYTES)?;
    let persisted: PersistedEnvelope =
        serde_json::from_slice(&bytes).map_err(|_| SnapshotFailure::Invalid)?;
    if persisted.schema_version != 1 {
        return Err(SnapshotFailure::Invalid);
    }
    let stored_at = DateTime::parse_from_rfc3339(&persisted.stored_at)
        .map_err(|_| SnapshotFailure::Invalid)?
        .with_timezone(&Utc);
    let future_limit = now
        .checked_add_signed(chrono::Duration::seconds(MAX_FUTURE_CLOCK_SKEW_SECONDS))
        .ok_or(SnapshotFailure::Invalid)?;
    if stored_at > future_limit
        || now.signed_duration_since(stored_at).num_seconds() > LAST_GOOD_RETENTION.as_secs() as i64
        || !validate_persisted_envelope(&persisted.envelope, provider_id, now)
    {
        return Err(SnapshotFailure::Invalid);
    }
    Ok(persisted.envelope)
}

pub(super) fn validate_persisted_envelope(
    envelope: &QuotaProviderEnvelope,
    provider_id: &str,
    now: DateTime<Utc>,
) -> bool {
    let is_api_organization = is_api_organization(provider_id);
    let expected_scope = if is_api_organization {
        QuotaScope::ApiOrganization
    } else {
        QuotaScope::ConsumerSubscription
    };
    let expected_source = if is_api_organization {
        QuotaSource::OfficialApi
    } else {
        QuotaSource::LocalAuthorized
    };
    if envelope.schema_version != 1
        || envelope.provider_id != provider_id
        || envelope.scope != expected_scope
        || envelope.mode != QuotaMode::Automatic
        || envelope.windows.is_empty()
        || envelope.windows.len() > 32
        || envelope.action.is_some()
        || !matches!(envelope.status, QuotaStatus::Ok | QuotaStatus::Stale)
    {
        return false;
    }
    envelope.windows.iter().all(|window| {
        window.provider_id == provider_id
            && window.scope == expected_scope
            && window.source == expected_source
            && sanitize_stable_window_id(&window.window_id)
            && window.window_label.len() <= 128
            && window
                .account_label
                .as_deref()
                .is_none_or(|label| sanitize_plan_type(Some(label)).as_deref() == Some(label))
            && valid_optional_number(window.used)
            && valid_optional_number(window.limit)
            && valid_optional_number(window.remaining)
            && currency_fields_valid(
                window.unit,
                window.currency.as_deref(),
                window.window_minutes,
                window.resets_at.as_deref(),
                window.reason_code.as_deref(),
            )
            && (window.unit != QuotaUnit::Percent
                || matches!(
                    (window.used, window.limit, window.remaining),
                    (Some(used), Some(limit), Some(remaining))
                        if (0.0..=100.0).contains(&used)
                            && (limit - 100.0).abs() < f64::EPSILON
                            && (remaining - (100.0 - used)).abs() < 0.000_001
                ))
            && valid_persisted_timestamp(&window.observed_at, now, MAX_FUTURE_CLOCK_SKEW_SECONDS)
            && valid_persisted_timestamp(&window.fetched_at, now, MAX_FUTURE_CLOCK_SKEW_SECONDS)
            && window.resets_at.as_deref().is_none_or(|timestamp| {
                valid_persisted_timestamp(timestamp, now, CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS)
            })
            && window.stale_after_seconds > 0
            && window.stale_after_seconds <= LAST_GOOD_RETENTION.as_secs()
    })
}

pub(super) fn sanitize_stable_window_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-_:.".contains(character))
}

pub(super) fn valid_optional_number(value: Option<f64>) -> bool {
    value.is_none_or(|value| value.is_finite() && value >= 0.0)
}

pub(super) fn valid_persisted_timestamp(
    value: &str,
    now: DateTime<Utc>,
    max_future_seconds: i64,
) -> bool {
    DateTime::parse_from_rfc3339(value)
        .map(|timestamp| {
            let timestamp = timestamp.with_timezone(&Utc);
            timestamp
                <= now
                    .checked_add_signed(chrono::Duration::seconds(max_future_seconds))
                    .unwrap_or(now)
                && now.signed_duration_since(timestamp).num_seconds()
                    <= LAST_GOOD_RETENTION.as_secs() as i64
        })
        .unwrap_or(false)
}
