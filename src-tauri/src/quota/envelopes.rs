//! 额度信封的构造与归一化：把三种来源的原始观测变成界面对外承诺的 `QuotaProviderEnvelope`。
//!
//! 从 `quota/mod.rs` 搬出的第五块。这份文件回答两个问题：
//!
//! 1. **观测怎么变成信封**：app-server 快照、本地会话事件、statusline 快照三条路径各有
//!    `normalize_*`，再做窗口去重/排序、补齐 `stale` 标记与 `reason_code`；
//! 2. **失败怎么表达**：`codex_error`/`codex_authorization_required`/`claude_unsupported`
//!    这些「空信封」是 UI 的分支输入，字段一旦缺失或被猜改，界面就会显示错误的引导。
//!
//! 归一化的每条规则都能对应到一次线上问题（超长窗口、未来时钟、重复窗口、缓存读数重复计入
//! 有效 Token 等），所以它们集中在一处比散落在协调器里更安全。

use chrono::{DateTime, Utc};

use super::antigravity::antigravity_error_code;
use super::balance;
use super::claude::{claude_error, claude_fallback_cli_error, claude_native_error_code};
use super::codex_app_server::AppServerObservation;
use super::codex_sessions::{valid_codex_reset_time, NormalizedEvent, NormalizedWindow};
use super::types::{
    QuotaAction, QuotaActionKind, QuotaCapability, QuotaMode, QuotaProviderEnvelope, QuotaScope,
    QuotaSource, QuotaStatus, QuotaUnit, QuotaWindowSnapshot, QuotaWindowStatus,
};
use super::{
    format_timestamp, ANTIGRAVITY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID,
    STALE_AFTER_SECONDS,
};

pub(super) fn stale_from_last_good(
    last_good: &QuotaProviderEnvelope,
    reason_code: &str,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let mut envelope = last_good.clone();
    let fetched_at = format_timestamp(fetched_at);
    envelope.status = QuotaStatus::Stale;
    envelope.reason_code = Some(reason_code.to_string());
    envelope.action = if envelope.provider_id == CLAUDE_PROVIDER_ID {
        if reason_code.starts_with("claude_native_") {
            claude_native_error_code(reason_code).action
        } else if reason_code.starts_with("claude_codexbar_") {
            claude_fallback_cli_error(reason_code).action
        } else {
            claude_error(reason_code).action
        }
    } else if envelope.provider_id == ANTIGRAVITY_PROVIDER_ID {
        antigravity_error_code(reason_code).action
    } else if balance::is_balance_provider_id(&envelope.provider_id) {
        None
    } else {
        codex_error(reason_code).action
    };
    for window in &mut envelope.windows {
        window.status = QuotaWindowStatus::Stale;
        window.fetched_at.clone_from(&fetched_at);
        window.reason_code = Some(reason_code.to_string());
    }
    envelope
}

pub(super) fn codex_authorization_required() -> QuotaProviderEnvelope {
    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CODEX_PROVIDER_ID.to_string(),
        display_name: "Codex local usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Stable,
        status: QuotaStatus::AuthRequired,
        windows: Vec::new(),
        reason_code: Some("local_authorization_required".to_string()),
        action: Some(QuotaAction {
            kind: QuotaActionKind::OpenSettings,
            label_key: "quota.action.enableCodexLocal".to_string(),
            value: "codex-local".to_string(),
        }),
    }
}

pub(super) fn codex_error(reason_code: &str) -> QuotaProviderEnvelope {
    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CODEX_PROVIDER_ID.to_string(),
        display_name: "Codex local usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Stable,
        status: QuotaStatus::Error,
        windows: Vec::new(),
        reason_code: Some(reason_code.to_string()),
        action: Some(QuotaAction {
            kind: QuotaActionKind::OpenSettings,
            label_key: "quota.action.reviewCodexLocal".to_string(),
            value: "codex-local".to_string(),
        }),
    }
}

/// Claude 消费者额度信封的公共骨架：`provider_id`、显示名、作用域与 `schema_version`
/// 五处固定字段只在这里写一次，五个构造器只声明各自的差异（模式、能力、状态、原因码、动作）。
///
/// 这些字段此前在每个构造器里各抄一遍：新增一个信封字段（例如抓取时间）必须记得改五处，
/// 漏一处就会让某一个失败分支的响应形状与契约不符。
pub(super) fn claude_envelope(
    mode: QuotaMode,
    capability: QuotaCapability,
    status: QuotaStatus,
    reason_code: &str,
    action: QuotaAction,
) -> QuotaProviderEnvelope {
    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        display_name: "Claude consumer usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode,
        capability,
        status,
        windows: Vec::new(),
        reason_code: Some(reason_code.to_string()),
        action: Some(action),
    }
}

#[cfg(test)]
pub(super) fn claude_unsupported() -> QuotaProviderEnvelope {
    claude_envelope(
        QuotaMode::Unsupported,
        QuotaCapability::Unsupported,
        QuotaStatus::Unsupported,
        "consumer_api_unavailable",
        QuotaAction {
            kind: QuotaActionKind::ShowCommand,
            label_key: "quota.action.showClaudeUsage".to_string(),
            value: "/usage".to_string(),
        },
    )
}

pub(super) fn codex_envelope_from_app_server(
    observation: AppServerObservation,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let snapshot_at = fetched_at;
    let observed_at = format_timestamp(snapshot_at);
    let fetched_at = observed_at.clone();
    let mut windows = Vec::new();
    for bucket in observation.buckets {
        let prefix = (bucket.id != "default").then_some(bucket.id.as_str());
        if let Some(primary) = bucket.primary {
            windows.push(normalize_app_server_snapshot(
                prefix,
                "primary",
                "Primary",
                primary,
                bucket.plan_type.as_deref(),
                snapshot_at,
                &observed_at,
                &fetched_at,
            ));
        }
        if let Some(secondary) = bucket.secondary {
            windows.push(normalize_app_server_snapshot(
                prefix,
                "secondary",
                "Secondary",
                secondary,
                bucket.plan_type.as_deref(),
                snapshot_at,
                &observed_at,
                &fetched_at,
            ));
        }
        if let Some(credits) = bucket.credits {
            let id = prefix.map_or_else(
                || "credits".to_string(),
                |prefix| format!("{prefix}:credits"),
            );
            let label = prefix.map_or_else(
                || "Credits".to_string(),
                |prefix| format!("{prefix} · Credits"),
            );
            windows.push(QuotaWindowSnapshot {
                provider_id: CODEX_PROVIDER_ID.to_string(),
                window_id: id,
                window_label: label,
                account_label: bucket.plan_type.clone(),
                scope: QuotaScope::ConsumerSubscription,
                source: QuotaSource::LocalAuthorized,
                status: QuotaWindowStatus::Ok,
                used: None,
                limit: None,
                remaining: credits.remaining,
                unit: QuotaUnit::Credits,
                currency: None,
                window_minutes: None,
                resets_at: None,
                observed_at: observed_at.clone(),
                fetched_at: fetched_at.clone(),
                stale_after_seconds: STALE_AFTER_SECONDS as u64,
                reason_code: credits.unlimited.then(|| "credits_unlimited".to_string()),
            });
        }
    }

    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CODEX_PROVIDER_ID.to_string(),
        display_name: "Codex local usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Stable,
        status: QuotaStatus::Ok,
        windows,
        reason_code: None,
        action: None,
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn normalize_app_server_snapshot(
    prefix: Option<&str>,
    suffix: &str,
    label: &str,
    window: NormalizedWindow,
    plan_type: Option<&str>,
    snapshot_at: DateTime<Utc>,
    observed_at: &str,
    fetched_at: &str,
) -> QuotaWindowSnapshot {
    let window_id =
        prefix.map_or_else(|| suffix.to_string(), |prefix| format!("{prefix}:{suffix}"));
    let window_label =
        prefix.map_or_else(|| label.to_string(), |prefix| format!("{prefix} · {label}"));
    let resets_at = window
        .resets_at
        .filter(|resets_at| valid_codex_reset_time(*resets_at, snapshot_at));
    QuotaWindowSnapshot {
        provider_id: CODEX_PROVIDER_ID.to_string(),
        window_id,
        window_label,
        account_label: plan_type.map(str::to_string),
        scope: QuotaScope::ConsumerSubscription,
        source: QuotaSource::LocalAuthorized,
        status: QuotaWindowStatus::Ok,
        used: Some(window.used_percent),
        limit: Some(100.0),
        remaining: Some(100.0 - window.used_percent),
        unit: QuotaUnit::Percent,
        currency: None,
        window_minutes: window.window_minutes,
        resets_at: resets_at.map(format_timestamp),
        observed_at: observed_at.to_string(),
        fetched_at: fetched_at.to_string(),
        stale_after_seconds: STALE_AFTER_SECONDS as u64,
        reason_code: None,
    }
}

pub(super) fn codex_envelope_from_event(
    event: NormalizedEvent,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let observation_stale = fetched_at
        .signed_duration_since(event.observed_at)
        .num_seconds()
        > STALE_AFTER_SECONDS;
    let mut any_stale = observation_stale;
    let observed_at = format_timestamp(event.observed_at);
    let fetched_at_text = format_timestamp(fetched_at);

    let mut windows = Vec::with_capacity(3);
    if let Some(primary) = event.primary {
        let stale = observation_stale
            || primary
                .resets_at
                .is_some_and(|resets_at| resets_at <= fetched_at);
        any_stale |= stale;
        windows.push(normalize_snapshot(
            "primary",
            "Primary",
            primary,
            event.plan_type.as_deref(),
            if stale {
                QuotaWindowStatus::Stale
            } else {
                QuotaWindowStatus::Ok
            },
            stale.then_some("observation_stale"),
            &observed_at,
            &fetched_at_text,
        ));
    }
    if let Some(secondary) = event.secondary {
        let stale = observation_stale
            || secondary
                .resets_at
                .is_some_and(|resets_at| resets_at <= fetched_at);
        any_stale |= stale;
        windows.push(normalize_snapshot(
            "secondary",
            "Secondary",
            secondary,
            event.plan_type.as_deref(),
            if stale {
                QuotaWindowStatus::Stale
            } else {
                QuotaWindowStatus::Ok
            },
            stale.then_some("observation_stale"),
            &observed_at,
            &fetched_at_text,
        ));
    }
    if let Some(credits) = event.credits {
        windows.push(QuotaWindowSnapshot {
            provider_id: CODEX_PROVIDER_ID.to_string(),
            window_id: "credits".to_string(),
            window_label: "Credits".to_string(),
            account_label: event.plan_type.clone(),
            scope: QuotaScope::ConsumerSubscription,
            source: QuotaSource::LocalAuthorized,
            status: if observation_stale {
                QuotaWindowStatus::Stale
            } else {
                QuotaWindowStatus::Ok
            },
            used: None,
            limit: None,
            remaining: credits.remaining,
            unit: QuotaUnit::Credits,
            currency: None,
            window_minutes: None,
            resets_at: None,
            observed_at: observed_at.clone(),
            fetched_at: fetched_at_text.clone(),
            stale_after_seconds: STALE_AFTER_SECONDS as u64,
            reason_code: observation_stale
                .then(|| "observation_stale".to_string())
                .or_else(|| credits.unlimited.then(|| "credits_unlimited".to_string())),
        });
    }

    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CODEX_PROVIDER_ID.to_string(),
        display_name: "Codex local usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Experimental,
        status: if any_stale {
            QuotaStatus::Stale
        } else {
            QuotaStatus::Ok
        },
        windows,
        reason_code: any_stale.then(|| "observation_stale".to_string()),
        action: None,
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn normalize_snapshot(
    window_id: &str,
    window_label: &str,
    window: NormalizedWindow,
    plan_type: Option<&str>,
    status: QuotaWindowStatus,
    reason_code: Option<&str>,
    observed_at: &str,
    fetched_at: &str,
) -> QuotaWindowSnapshot {
    QuotaWindowSnapshot {
        provider_id: CODEX_PROVIDER_ID.to_string(),
        window_id: window_id.to_string(),
        window_label: window_label.to_string(),
        account_label: plan_type.map(str::to_string),
        scope: QuotaScope::ConsumerSubscription,
        source: QuotaSource::LocalAuthorized,
        status,
        used: Some(window.used_percent),
        limit: Some(100.0),
        remaining: Some(100.0 - window.used_percent),
        unit: QuotaUnit::Percent,
        currency: None,
        window_minutes: window.window_minutes,
        resets_at: window.resets_at.map(format_timestamp),
        observed_at: observed_at.to_string(),
        fetched_at: fetched_at.to_string(),
        stale_after_seconds: STALE_AFTER_SECONDS as u64,
        reason_code: reason_code.map(str::to_string),
    }
}
