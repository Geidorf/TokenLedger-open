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

use super::claude::{claude_window_slot, parse_window_timestamp, sort_claude_windows};
use super::codex_common::sanitize_plan_type;
use super::provider_ids::is_api_organization;
use super::types::{
    QuotaAction, QuotaMode, QuotaProviderEnvelope, QuotaScope, QuotaSource, QuotaStatus, QuotaUnit,
    QuotaWindowStatus,
};
use super::{
    currency_fields_valid, format_timestamp, persistence_guard, CLAUDE_PROVIDER_ID,
    CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS, LAST_GOOD_RETENTION, MAX_FUTURE_CLOCK_SKEW_SECONDS,
    MAX_PERSISTED_ENVELOPE_BYTES,
};
use crate::private_app_data::{atomic_write_private, read_bounded_private_file, SnapshotFailure};

/// 只说明「这是旧值」，不是读取失败的原因。
const OBSERVATION_STALE: &str = "observation_stale";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct PersistedEnvelope {
    pub(super) schema_version: u8,
    pub(super) stored_at: String,
    pub(super) envelope: QuotaProviderEnvelope,
}

/// 把本次读取结果合成最终要显示的信封，并在读到直接观测时写回缓存。
///
/// `envelope.reason_code` 是本次读取的失败原因：没有原因就是读取成功，原样返回。
/// 有原因时，信封里仍可能带着另一条来源留下的旧窗口，或一扇窗口也没有；两种情况都要与
/// 已保存的最近成功值比 `observedAt`，只留较新的，显示出来的数字才不会倒退。
pub(super) fn finalize_with_persisted_last_good(
    app_data_dir: &Path,
    file_name: &str,
    provider_id: &str,
    mut envelope: QuotaProviderEnvelope,
    stale_action: fn(&str) -> Option<QuotaAction>,
    now: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let _persistence = persistence_guard();
    let failure = envelope.reason_code.clone().or_else(|| {
        (envelope.status != QuotaStatus::Ok).then(|| "source_temporarily_unavailable".to_string())
    });
    if let Some(reason_code) = failure {
        for window in &mut envelope.windows {
            if window.reason_code.as_deref() == Some(OBSERVATION_STALE) {
                window.reason_code = Some(reason_code.clone());
            }
        }
        if let Ok(last_good) = read_persisted_last_good(app_data_dir, file_name, provider_id, now) {
            // 只是旧了、没有哪条来源出错时，没有需要用户处理的动作。
            let action = (reason_code != OBSERVATION_STALE)
                .then(|| stale_action(&reason_code))
                .flatten();
            let last_good = stale_from_last_good(&last_good, &reason_code, action, now);
            envelope = keep_newest_windows(envelope, last_good);
        }
    }
    if is_direct_source_observation(&envelope) {
        // 还有新鲜窗口：另一条来源的失败不影响整体可用，不往外带。
        envelope.reason_code = None;
        envelope.action = None;
        let _ = persist_last_good(app_data_dir, file_name, &envelope, now);
    }
    envelope
}

/// `current` 与已标为陈旧的 `last_good` 之间取较新的观测；一样新时保留 `current`。
///
/// Claude 的两条来源各报各的窗口，逐个角色比较并补齐缺的角色。其余来源一次观测就是一整份，
/// 不同读取方式的窗口编号也不能互相对应，所以整份取舍，避免同一额度出现两次。
fn keep_newest_windows(
    current: QuotaProviderEnvelope,
    last_good: QuotaProviderEnvelope,
) -> QuotaProviderEnvelope {
    if current.windows.is_empty() {
        return last_good;
    }
    if current.provider_id != CLAUDE_PROVIDER_ID {
        let observed_at = |envelope: &QuotaProviderEnvelope| {
            envelope
                .windows
                .iter()
                .filter_map(|window| parse_window_timestamp(&window.observed_at))
                .max()
        };
        return if observed_at(&last_good) > observed_at(&current) {
            last_good
        } else {
            current
        };
    }
    let mut windows = current.windows;
    for saved in last_good.windows {
        let slot = claude_window_slot(&saved);
        match windows
            .iter_mut()
            .find(|window| claude_window_slot(window) == slot)
        {
            Some(window) => {
                if parse_window_timestamp(&saved.observed_at)
                    > parse_window_timestamp(&window.observed_at)
                {
                    *window = saved;
                }
            }
            None => windows.push(saved),
        }
    }
    sort_claude_windows(&mut windows);
    let any_fresh = windows
        .iter()
        .any(|window| window.status == QuotaWindowStatus::Ok);
    QuotaProviderEnvelope {
        status: if any_fresh {
            QuotaStatus::Ok
        } else {
            QuotaStatus::Stale
        },
        reason_code: last_good.reason_code,
        action: last_good.action,
        windows,
        ..current
    }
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
