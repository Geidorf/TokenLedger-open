//! Claude 额度来源：statusline 文件、codexbar 兜底 CLI、原生 CLI（PTY 探测）、信封合成。
//!
//! 从 `quota/mod.rs` 搬出的第三块。三条来源各有自己的失败语义与优先级：
//!
//! - **statusline**：Claude Code 自己写在本机的一份窗口快照，最便宜也最新；
//! - **兜底 CLI**（codexbar 风格）：跑一条命令拿文本，解析窗口；
//! - **原生 CLI**：在伪终端里启动 `claude` 并等它把用量画出来，最慢、最脆，也最完整。
//!
//! 三者都要产出同一种东西——`QuotaProviderEnvelope`——并且要能互相比较、合并、判断
//! 「本机观测是否可以替换云端缓存」。这套判断（窗口角色、来源优先级、新鲜度、完整性）
//! 是 Claude 独有的领域知识，正是它该独立成模块的理由。

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};
use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering as AtomicOrdering;
use std::sync::mpsc;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use portable_pty::{native_pty_system, CommandBuilder as PtyCommandBuilder, PtySize};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    atomic_replace, atomic_write_private, canonical_executable, claude_envelope,
    clear_disabled_provider_data, configure_app_server_command, format_timestamp, parse_timestamp,
    persistence_guard, read_bounded_private_file, secure_app_data_root, terminate_process_tree,
    valid_codex_reset_time, wait_for_child_exit, CachedEnvelope, RawTimestamp, SnapshotFailure,
    APP_SERVER_TERMINATION_TIMEOUT, ATOMIC_FILE_COUNTER, CLAUDE_FALLBACK_CLI_MAX_OUTPUT_BYTES,
    CLAUDE_FALLBACK_CLI_MAX_WINDOWS, CLAUDE_FALLBACK_CLI_READER_JOIN_TIMEOUT,
    CLAUDE_FALLBACK_CLI_TIMEOUT, CLAUDE_FALLBACK_CLI_TOTAL_TIMEOUT,
    CLAUDE_FIVE_HOUR_MAX_RESET_SECONDS, CLAUDE_NATIVE_ATTEMPT_TIMEOUT, CLAUDE_NATIVE_CLI_SETTLE,
    CLAUDE_NATIVE_CLI_TIMEOUT, CLAUDE_NATIVE_MAX_OUTPUT_BYTES, CLAUDE_NATIVE_MAX_WINDOWS,
    CLAUDE_NATIVE_PROBE_STATE, CLAUDE_NATIVE_STARTUP_GRACE, CLAUDE_NATIVE_TOTAL_TIMEOUT,
    CLAUDE_PROBE_SETTINGS_MAX_BYTES, CLAUDE_PROVIDER_ID, CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS,
    CLAUDE_STATUSLINE_FILE, CODEX_MAX_WINDOW_MINUTES, LAST_GOOD_RETENTION, MAX_CLAUDE_INPUT_BYTES,
    MAX_CLAUDE_SNAPSHOT_BYTES, MAX_FUTURE_CLOCK_SKEW_SECONDS, RECENT_RESULT_REUSE,
    STALE_AFTER_SECONDS,
};

use super::claude_setup;
use super::types::{
    QuotaAction, QuotaActionKind, QuotaCapability, QuotaMode, QuotaProviderEnvelope, QuotaScope,
    QuotaSource, QuotaStatus, QuotaUnit, QuotaWindowSnapshot, QuotaWindowStatus,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ClaudeStatuslineSnapshot {
    pub(super) schema_version: u8,
    pub(super) observed_at: String,
    pub(super) windows: Vec<ClaudeStatuslineWindow>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ClaudeStatuslineWindow {
    pub(super) window_id: String,
    pub(super) used_percent: f64,
    pub(super) resets_at: String,
}

#[derive(Deserialize)]
pub(super) struct RawClaudeStatuslineInput {
    pub(super) rate_limits: RawClaudeRateLimits,
}

#[derive(Deserialize)]
pub(super) struct RawClaudeRateLimits {
    #[serde(default)]
    pub(super) five_hour: Option<RawClaudeWindow>,
    #[serde(default)]
    pub(super) seven_day: Option<RawClaudeWindow>,
}

#[derive(Deserialize)]
pub(super) struct RawClaudeWindow {
    pub(super) used_percentage: f64,
    pub(super) resets_at: RawTimestamp,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FallbackCliFailure {
    Unavailable,
    Timeout,
    ResponseInvalid,
}

impl FallbackCliFailure {
    pub(super) fn reason_code(self) -> &'static str {
        match self {
            Self::Unavailable => "claude_codexbar_unavailable",
            Self::Timeout => "claude_codexbar_timeout",
            Self::ResponseInvalid => "claude_codexbar_response_invalid",
        }
    }

    pub(super) fn user_message(self) -> &'static str {
        match self {
            Self::Unavailable => {
                "未找到可执行的 CodexBar CLI，且 Claude 内置 /usage 回退未能返回额度"
            }
            Self::Timeout => "CodexBar Claude 额度读取超时，请稍后重试",
            Self::ResponseInvalid => {
                "CodexBar 未返回可验证的 Claude 消费者额度，请在 CodexBar 中确认 Claude 来源已授权"
            }
        }
    }
}

pub(super) fn parse_fallback_cli_claude_output(
    bytes: &[u8],
    fetched_at: DateTime<Utc>,
) -> Result<QuotaProviderEnvelope, FallbackCliFailure> {
    if bytes.is_empty() || bytes.len() > CLAUDE_FALLBACK_CLI_MAX_OUTPUT_BYTES {
        return Err(FallbackCliFailure::ResponseInvalid);
    }
    let root: Value =
        serde_json::from_slice(bytes).map_err(|_| FallbackCliFailure::ResponseInvalid)?;
    let payload = match &root {
        Value::Array(items) => items
            .iter()
            .find(|item| item.get("provider").and_then(Value::as_str) == Some("claude")),
        Value::Object(_) if root.get("provider").and_then(Value::as_str) == Some("claude") => {
            Some(&root)
        }
        _ => None,
    }
    .ok_or(FallbackCliFailure::ResponseInvalid)?;
    let source = payload
        .get("source")
        .and_then(Value::as_str)
        .ok_or(FallbackCliFailure::ResponseInvalid)?;
    if !matches!(source, "web" | "oauth" | "claude" | "cli" | "claude-web") {
        // API/Admin output is a different scope and must never be projected as
        // a consumer subscription window by this bridge.
        return Err(FallbackCliFailure::ResponseInvalid);
    }
    let usage = payload
        .get("usage")
        .and_then(Value::as_object)
        .ok_or(FallbackCliFailure::ResponseInvalid)?;
    let observed_at = usage
        .get("updatedAt")
        .and_then(Value::as_str)
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .map(|timestamp| timestamp.with_timezone(&Utc))
        .ok_or(FallbackCliFailure::ResponseInvalid)?;
    let future_limit = fetched_at
        .checked_add_signed(chrono::Duration::seconds(MAX_FUTURE_CLOCK_SKEW_SECONDS))
        .ok_or(FallbackCliFailure::ResponseInvalid)?;
    if observed_at > future_limit
        || fetched_at.signed_duration_since(observed_at).num_seconds()
            > LAST_GOOD_RETENTION.as_secs() as i64
    {
        return Err(FallbackCliFailure::ResponseInvalid);
    }

    let mut windows = Vec::new();
    for (key, label, default_minutes) in [
        ("primary", "Primary window", Some(5 * 60)),
        ("secondary", "Secondary window", Some(7 * 24 * 60)),
        ("tertiary", "Tertiary window", None),
    ] {
        if let Some(window) = usage.get(key).filter(|value| !value.is_null()) {
            windows.push(normalize_fallback_cli_window(
                &format!("codexbar-{key}"),
                label,
                window,
                default_minutes,
                observed_at,
                fetched_at,
            )?);
        }
    }
    if let Some(extra) = usage.get("extraRateWindows").and_then(Value::as_array) {
        let remaining = CLAUDE_FALLBACK_CLI_MAX_WINDOWS.saturating_sub(windows.len());
        if extra.len() > remaining {
            return Err(FallbackCliFailure::ResponseInvalid);
        }
        for (index, item) in extra.iter().enumerate() {
            let window = item.get("window").unwrap_or(item);
            let id = item
                .get("id")
                .and_then(Value::as_str)
                .and_then(sanitize_fallback_cli_identifier)
                .unwrap_or_else(|| format!("extra-{index}"));
            let label = item
                .get("title")
                .and_then(Value::as_str)
                .and_then(sanitize_fallback_cli_label)
                .unwrap_or_else(|| format!("Additional window {}", index + 1));
            windows.push(normalize_fallback_cli_window(
                &format!("codexbar-{id}"),
                &label,
                window,
                None,
                observed_at,
                fetched_at,
            )?);
        }
    }
    if windows.is_empty() || windows.len() > CLAUDE_FALLBACK_CLI_MAX_WINDOWS {
        return Err(FallbackCliFailure::ResponseInvalid);
    }
    let mut stable_ids = std::collections::HashSet::new();
    if windows
        .iter()
        .any(|window| !stable_ids.insert(window.window_id.as_str()))
    {
        return Err(FallbackCliFailure::ResponseInvalid);
    }
    let observation_stale =
        fetched_at.signed_duration_since(observed_at).num_seconds() > STALE_AFTER_SECONDS;
    if observation_stale {
        for window in &mut windows {
            window.status = QuotaWindowStatus::Stale;
            window.reason_code = Some("observation_stale".to_string());
        }
    }
    let any_stale = windows
        .iter()
        .any(|window| window.status == QuotaWindowStatus::Stale);
    Ok(QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        display_name: "Claude consumer usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Experimental,
        status: if any_stale {
            QuotaStatus::Stale
        } else {
            QuotaStatus::Ok
        },
        windows,
        reason_code: any_stale.then(|| {
            if observation_stale {
                "observation_stale".to_string()
            } else {
                "reset_elapsed".to_string()
            }
        }),
        action: None,
    })
}

pub(super) fn normalize_fallback_cli_window(
    window_id: &str,
    window_label: &str,
    value: &Value,
    default_minutes: Option<u64>,
    observed_at: DateTime<Utc>,
    fetched_at: DateTime<Utc>,
) -> Result<QuotaWindowSnapshot, FallbackCliFailure> {
    let used = value
        .get("usedPercent")
        .and_then(Value::as_f64)
        .ok_or(FallbackCliFailure::ResponseInvalid)?;
    if !used.is_finite() || !(0.0..=100.0).contains(&used) {
        return Err(FallbackCliFailure::ResponseInvalid);
    }
    let window_minutes = value
        .get("windowMinutes")
        .and_then(Value::as_u64)
        .or(default_minutes)
        .filter(|minutes| (1..=CODEX_MAX_WINDOW_MINUTES).contains(minutes));
    let resets_at = match value.get("resetsAt") {
        Some(Value::String(raw)) => {
            let reset = DateTime::parse_from_rfc3339(raw)
                .map_err(|_| FallbackCliFailure::ResponseInvalid)?
                .with_timezone(&Utc);
            if !valid_codex_reset_time(reset, observed_at) {
                return Err(FallbackCliFailure::ResponseInvalid);
            }
            Some(format_timestamp(reset))
        }
        Some(Value::Null) | None => None,
        _ => return Err(FallbackCliFailure::ResponseInvalid),
    };
    let reset_stale = resets_at
        .as_deref()
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .is_some_and(|reset| reset.with_timezone(&Utc) <= fetched_at);
    Ok(QuotaWindowSnapshot {
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        window_id: window_id.to_string(),
        window_label: window_label.to_string(),
        account_label: None,
        scope: QuotaScope::ConsumerSubscription,
        source: QuotaSource::LocalAuthorized,
        status: if reset_stale {
            QuotaWindowStatus::Stale
        } else {
            QuotaWindowStatus::Ok
        },
        used: Some(used),
        limit: Some(100.0),
        remaining: Some(100.0 - used),
        unit: QuotaUnit::Percent,
        currency: None,
        window_minutes,
        resets_at,
        observed_at: format_timestamp(observed_at),
        fetched_at: format_timestamp(fetched_at),
        stale_after_seconds: STALE_AFTER_SECONDS as u64,
        reason_code: reset_stale.then(|| "reset_elapsed".to_string()),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ClaudeCoreWindowRole {
    FiveHour,
    SevenDay,
}

pub(super) fn claude_core_window_role(
    window: &QuotaWindowSnapshot,
) -> Option<ClaudeCoreWindowRole> {
    let id = window.window_id.to_ascii_lowercase();
    match id.as_str() {
        "five-hour" | "native-cli-five-hour" | "codexbar-primary" => {
            Some(ClaudeCoreWindowRole::FiveHour)
        }
        "seven-day" | "native-cli-seven-day" | "codexbar-secondary" => {
            Some(ClaudeCoreWindowRole::SevenDay)
        }
        _ if claude_historical_all_models_week(window) => Some(ClaudeCoreWindowRole::SevenDay),
        _ => None,
    }
}

pub(super) fn claude_historical_all_models_week(window: &QuotaWindowSnapshot) -> bool {
    if window.window_minutes != Some(7 * 24 * 60)
        || !window
            .window_id
            .to_ascii_lowercase()
            .starts_with("codexbar-")
    {
        return false;
    }
    let identity = format!(
        "{} {}",
        window.window_id.to_ascii_lowercase(),
        window.window_label.to_ascii_lowercase()
    );
    identity.contains("all-model")
        || identity.contains("all model")
        // Older CodexBar payloads emitted the truncated "ll models only".
        || identity.contains("ll-model")
        || identity.contains("ll model")
}

pub(super) fn normalize_claude_core_window(
    window: &QuotaWindowSnapshot,
    role: ClaudeCoreWindowRole,
) -> QuotaWindowSnapshot {
    let mut normalized = window.clone();
    if role == ClaudeCoreWindowRole::SevenDay && claude_historical_all_models_week(window) {
        normalized.window_id = "codexbar-secondary".to_string();
        normalized.window_label = "Secondary window".to_string();
    }
    normalized
}

pub(super) fn claude_window_source_priority(window: &QuotaWindowSnapshot) -> u8 {
    match window.window_id.as_str() {
        "five-hour" | "seven-day" => 3,
        id if id.starts_with("codexbar-") => 2,
        id if id.starts_with("native-cli-") => 1,
        _ => 0,
    }
}

pub(super) fn claude_window_freshness_priority(window: &QuotaWindowSnapshot) -> u8 {
    match window.status {
        QuotaWindowStatus::Ok => 2,
        QuotaWindowStatus::Stale => 1,
        QuotaWindowStatus::AuthRequired | QuotaWindowStatus::Error => 0,
    }
}

pub(super) fn compare_claude_window_quality(
    left: &QuotaWindowSnapshot,
    right: &QuotaWindowSnapshot,
) -> Ordering {
    let left_usable = matches!(
        left.status,
        QuotaWindowStatus::Ok | QuotaWindowStatus::Stale
    );
    let right_usable = matches!(
        right.status,
        QuotaWindowStatus::Ok | QuotaWindowStatus::Stale
    );
    left_usable
        .cmp(&right_usable)
        .then_with(|| {
            claude_window_freshness_priority(left).cmp(&claude_window_freshness_priority(right))
        })
        .then_with(|| {
            parse_window_timestamp(&left.observed_at)
                .cmp(&parse_window_timestamp(&right.observed_at))
        })
        .then_with(|| {
            claude_window_source_priority(left).cmp(&claude_window_source_priority(right))
        })
        .then_with(|| {
            parse_window_timestamp(&left.fetched_at).cmp(&parse_window_timestamp(&right.fetched_at))
        })
        .then_with(|| right.window_id.cmp(&left.window_id))
}

pub(super) fn parse_window_timestamp(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|timestamp| timestamp.with_timezone(&Utc))
}

pub(super) fn claude_additional_window_key(window: &QuotaWindowSnapshot) -> String {
    let identity = format!(
        "{} {}",
        window.window_id.to_ascii_lowercase(),
        window.window_label.to_ascii_lowercase()
    );
    let model = if identity.contains("sonnet") {
        Some("sonnet")
    } else if identity.contains("opus") {
        Some("opus")
    } else {
        None
    };
    model.map_or_else(
        || format!("id:{}", window.window_id),
        |model| {
            format!(
                "model:{model}:{}",
                window.window_minutes.unwrap_or_default()
            )
        },
    )
}

pub(super) fn best_claude_core_window<'a>(
    envelopes: impl IntoIterator<Item = &'a QuotaProviderEnvelope>,
    role: ClaudeCoreWindowRole,
) -> Option<&'a QuotaWindowSnapshot> {
    envelopes
        .into_iter()
        .filter(|envelope| {
            envelope.provider_id == CLAUDE_PROVIDER_ID
                && matches!(envelope.status, QuotaStatus::Ok | QuotaStatus::Stale)
        })
        .flat_map(|envelope| envelope.windows.iter())
        .filter(|window| {
            matches!(
                window.status,
                QuotaWindowStatus::Ok | QuotaWindowStatus::Stale
            )
        })
        .filter(|window| claude_core_window_role(window) == Some(role))
        .max_by(|left, right| compare_claude_window_quality(left, right))
}

pub(super) fn claude_envelope_has_complete_core_roles(envelope: &QuotaProviderEnvelope) -> bool {
    [
        ClaudeCoreWindowRole::FiveHour,
        ClaudeCoreWindowRole::SevenDay,
    ]
    .into_iter()
    .all(|role| best_claude_core_window([envelope], role).is_some())
}

pub(crate) fn merge_claude_provider_envelopes(
    envelopes: &[QuotaProviderEnvelope],
) -> Option<QuotaProviderEnvelope> {
    let usable = envelopes
        .iter()
        .filter(|envelope| {
            envelope.provider_id == CLAUDE_PROVIDER_ID
                && matches!(envelope.status, QuotaStatus::Ok | QuotaStatus::Stale)
                && !envelope.windows.is_empty()
        })
        .collect::<Vec<_>>();
    if usable.is_empty() {
        return None;
    }

    let mut windows = Vec::new();
    for role in [
        ClaudeCoreWindowRole::FiveHour,
        ClaudeCoreWindowRole::SevenDay,
    ] {
        if let Some(window) = best_claude_core_window(usable.iter().copied(), role) {
            windows.push(normalize_claude_core_window(window, role));
        }
    }

    let mut additional = BTreeMap::<String, &QuotaWindowSnapshot>::new();
    for window in usable.iter().flat_map(|envelope| envelope.windows.iter()) {
        if !matches!(
            window.status,
            QuotaWindowStatus::Ok | QuotaWindowStatus::Stale
        ) {
            continue;
        }
        if claude_core_window_role(window).is_some() {
            continue;
        }
        let key = claude_additional_window_key(window);
        match additional.get(&key) {
            Some(current)
                if compare_claude_window_quality(window, current) != Ordering::Greater => {}
            _ => {
                additional.insert(key, window);
            }
        }
    }
    windows.extend(additional.into_values().cloned());
    windows.sort_by(|left, right| {
        let role_rank = |window: &QuotaWindowSnapshot| match claude_core_window_role(window) {
            Some(ClaudeCoreWindowRole::FiveHour) => 0,
            Some(ClaudeCoreWindowRole::SevenDay) => 1,
            None => 2,
        };
        role_rank(left)
            .cmp(&role_rank(right))
            .then_with(|| {
                left.window_minutes
                    .unwrap_or(u64::MAX)
                    .cmp(&right.window_minutes.unwrap_or(u64::MAX))
            })
            .then_with(|| left.window_id.cmp(&right.window_id))
    });
    if windows.is_empty() {
        return None;
    }

    let any_fresh = windows
        .iter()
        .any(|window| window.status == QuotaWindowStatus::Ok);
    let only_statusline = windows
        .iter()
        .all(|window| matches!(window.window_id.as_str(), "five-hour" | "seven-day"));
    Some(QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        display_name: "Claude consumer usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: if only_statusline {
            QuotaCapability::PlanDependent
        } else {
            QuotaCapability::Experimental
        },
        status: if any_fresh {
            QuotaStatus::Ok
        } else {
            QuotaStatus::Stale
        },
        windows,
        reason_code: (!any_fresh).then(|| "observation_stale".to_string()),
        action: None,
    })
}

pub(crate) fn claude_local_envelope_may_replace_remote(
    local: &QuotaProviderEnvelope,
    remote: &QuotaProviderEnvelope,
) -> bool {
    [
        ClaudeCoreWindowRole::FiveHour,
        ClaudeCoreWindowRole::SevenDay,
    ]
    .into_iter()
    .all(|role| {
        let remote_window = best_claude_core_window([remote], role);
        let local_window = best_claude_core_window([local], role);
        match (local_window, remote_window) {
            (_, None) => true,
            (None, Some(_)) => false,
            (Some(local_window), Some(remote_window)) => {
                compare_claude_window_quality(local_window, remote_window) != Ordering::Less
            }
        }
    })
}

pub(crate) fn sanitize_fallback_cli_identifier(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()
        && value.len() <= 64
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-_.".contains(character)))
    .then(|| value.to_string())
}

pub(crate) fn sanitize_fallback_cli_label(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()
        && value.chars().count() <= 64
        && value.chars().all(|character| !character.is_control()))
    .then(|| value.to_string())
}

pub(crate) fn resolve_fallback_cli_executables() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(explicit) = env::var_os("TOKENLEDGER_CODEXBAR_BIN") {
        let explicit = PathBuf::from(explicit);
        if explicit.is_absolute() {
            candidates.push(explicit);
        }
    }
    #[cfg(not(windows))]
    if let Some(home) = dirs::home_dir() {
        #[cfg(target_os = "macos")]
        candidates.push(home.join("Applications/CodexBar.app/Contents/Helpers/CodexBarCLI"));
        #[cfg(not(windows))]
        candidates.push(home.join(".local/bin/codexbar"));
    }
    #[cfg(target_os = "macos")]
    candidates.extend([
        PathBuf::from("/Applications/CodexBar.app/Contents/Helpers/CodexBarCLI"),
        PathBuf::from("/opt/homebrew/bin/codexbar"),
        PathBuf::from("/usr/local/bin/codexbar"),
    ]);
    #[cfg(all(unix, not(target_os = "macos")))]
    candidates.extend([
        PathBuf::from("/usr/local/bin/codexbar"),
        PathBuf::from("/usr/bin/codexbar"),
    ]);
    #[cfg(windows)]
    {
        if let Some(local_app_data) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            candidates.extend([
                local_app_data.join("Programs/CodexBar/CodexBarCLI.exe"),
                local_app_data.join("CodexBar/CodexBarCLI.exe"),
            ]);
        }
        if let Some(program_files) = env::var_os("ProgramFiles").map(PathBuf::from) {
            candidates.push(program_files.join("CodexBar/CodexBarCLI.exe"));
        }
    }
    if let Some(search_path) = env::var_os("PATH") {
        let names: &[&str] = if cfg!(windows) {
            &["codexbar.exe", "CodexBarCLI.exe"]
        } else {
            &["codexbar", "CodexBarCLI"]
        };
        for directory in env::split_paths(&search_path).filter(|directory| directory.is_absolute())
        {
            candidates.extend(names.iter().map(|name| directory.join(name)));
        }
    }

    let mut resolved = Vec::new();
    for candidate in candidates {
        let Some(candidate) = canonical_executable(&candidate) else {
            continue;
        };
        if !resolved.contains(&candidate) {
            resolved.push(candidate);
        }
    }
    resolved
}

pub(super) fn claude_fallback_cli_envelope(
    app_data_dir: &Path,
    fetched_at: DateTime<Utc>,
) -> Result<QuotaProviderEnvelope, FallbackCliFailure> {
    let candidates = resolve_fallback_cli_executables();
    if candidates.is_empty() {
        return Err(FallbackCliFailure::Unavailable);
    }
    let deadline = Instant::now()
        .checked_add(CLAUDE_FALLBACK_CLI_TOTAL_TIMEOUT)
        .ok_or(FallbackCliFailure::Timeout)?;
    let mut best_failure = FallbackCliFailure::Unavailable;
    for candidate in candidates {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or(FallbackCliFailure::Timeout)?;
        let bytes = match capture_fallback_cli_claude_output(
            &candidate,
            app_data_dir,
            remaining.min(CLAUDE_FALLBACK_CLI_TIMEOUT),
        ) {
            Ok(bytes) => bytes,
            Err(failure) => {
                best_failure = prefer_fallback_cli_failure(best_failure, failure);
                continue;
            }
        };
        match parse_fallback_cli_claude_output(&bytes, fetched_at) {
            Ok(envelope) => return Ok(envelope),
            Err(failure) => best_failure = prefer_fallback_cli_failure(best_failure, failure),
        }
    }
    Err(best_failure)
}

pub(super) fn prefer_fallback_cli_failure(
    current: FallbackCliFailure,
    candidate: FallbackCliFailure,
) -> FallbackCliFailure {
    fn priority(failure: FallbackCliFailure) -> u8 {
        match failure {
            FallbackCliFailure::ResponseInvalid => 3,
            FallbackCliFailure::Timeout => 2,
            FallbackCliFailure::Unavailable => 1,
        }
    }
    if priority(candidate) > priority(current) {
        candidate
    } else {
        current
    }
}

pub(super) fn capture_fallback_cli_claude_output(
    program: &Path,
    app_data_dir: &Path,
    timeout: Duration,
) -> Result<Vec<u8>, FallbackCliFailure> {
    capture_fallback_cli_provider_output(program, app_data_dir, "claude", "auto", timeout)
}

pub(crate) fn capture_fallback_cli_provider_output(
    program: &Path,
    app_data_dir: &Path,
    provider: &str,
    source: &str,
    timeout: Duration,
) -> Result<Vec<u8>, FallbackCliFailure> {
    if !matches!(provider, "claude" | "antigravity") || !matches!(source, "auto" | "cli") {
        return Err(FallbackCliFailure::Unavailable);
    }
    let working_directory =
        secure_app_data_root(app_data_dir, true).map_err(|_| FallbackCliFailure::Unavailable)?;
    let mut command = Command::new(program);
    command
        .args([
            "--provider",
            provider,
            "--source",
            source,
            "--format",
            "json",
            "--no-color",
            "--json-only",
        ])
        .current_dir(working_directory)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env("NO_COLOR", "1");
    if provider == "claude" {
        command.args(["--web-timeout", "15"]);
    }
    for (key, _) in env::vars_os() {
        let key_text = key.to_string_lossy();
        if key_text.starts_with("ANTHROPIC_")
            || key_text.starts_with("ANTIGRAVITY_OAUTH_")
            || key_text.starts_with("GOOGLE_APPLICATION_CREDENTIALS")
        {
            command.env_remove(key);
        }
    }
    configure_app_server_command(&mut command);
    let mut child = command
        .spawn()
        .map_err(|_| FallbackCliFailure::Unavailable)?;
    let tree_id = child.id();
    let Some(mut stdout) = child.stdout.take() else {
        terminate_process_tree(tree_id);
        let _ = child.kill();
        let _ = wait_for_child_exit(&mut child, APP_SERVER_TERMINATION_TIMEOUT);
        return Err(FallbackCliFailure::Unavailable);
    };
    let (sender, receiver) = mpsc::sync_channel(1);
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = Read::by_ref(&mut stdout)
            .take((CLAUDE_FALLBACK_CLI_MAX_OUTPUT_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .map(|_| bytes);
        let _ = sender.send(result);
    });
    let deadline = Instant::now()
        .checked_add(timeout)
        .ok_or(FallbackCliFailure::Timeout)?;

    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
            Ok(None) => {
                terminate_process_tree(tree_id);
                let _ = child.kill();
                let _ = wait_for_child_exit(&mut child, APP_SERVER_TERMINATION_TIMEOUT);
                let _ = receiver.recv_timeout(CLAUDE_FALLBACK_CLI_READER_JOIN_TIMEOUT);
                if reader.is_finished() {
                    let _ = reader.join();
                }
                return Err(FallbackCliFailure::Timeout);
            }
            Err(_) => {
                terminate_process_tree(tree_id);
                let _ = child.kill();
                let _ = wait_for_child_exit(&mut child, APP_SERVER_TERMINATION_TIMEOUT);
                return Err(FallbackCliFailure::Unavailable);
            }
        }
    };
    let bytes = match receiver.recv_timeout(CLAUDE_FALLBACK_CLI_READER_JOIN_TIMEOUT) {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(_)) => return Err(FallbackCliFailure::Unavailable),
        Err(_) => {
            terminate_process_tree(tree_id);
            return Err(FallbackCliFailure::Timeout);
        }
    };
    if reader.is_finished() {
        let _ = reader.join();
    }
    if !status.success() || bytes.is_empty() || bytes.len() > CLAUDE_FALLBACK_CLI_MAX_OUTPUT_BYTES {
        return Err(FallbackCliFailure::ResponseInvalid);
    }
    Ok(bytes)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ClaudeNativeFailure {
    AuthorizationRequired,
    CliUnavailable,
    Timeout,
    UsageUnavailable,
    SubscriptionUnavailable,
    ResponseInvalid,
}

#[derive(Default)]
pub(super) struct ClaudeNativeProbeState {
    pub(super) recent: HashMap<PathBuf, CachedEnvelope>,
}

pub(super) fn lock_claude_native_probe_state() -> MutexGuard<'static, ClaudeNativeProbeState> {
    match CLAUDE_NATIVE_PROBE_STATE
        .get_or_init(|| Mutex::new(ClaudeNativeProbeState::default()))
        .lock()
    {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    }
}

pub(super) fn clear_claude_native_probe_cache() {
    lock_claude_native_probe_state().recent.clear();
}

impl ClaudeNativeFailure {
    pub(super) fn reason_code(self) -> &'static str {
        match self {
            Self::AuthorizationRequired => "claude_native_authorization_required",
            Self::CliUnavailable => "claude_native_cli_unavailable",
            Self::Timeout => "claude_native_timeout",
            Self::UsageUnavailable => "claude_native_usage_unavailable",
            Self::SubscriptionUnavailable => "claude_native_subscription_unavailable",
            Self::ResponseInvalid => "claude_native_response_invalid",
        }
    }

    pub(super) fn user_message(self) -> &'static str {
        match self {
            Self::AuthorizationRequired => {
                "Claude 本地登录已失效，请在 Claude 桌面版或 Claude Code 中重新登录"
            }
            Self::CliUnavailable => {
                "未找到 Claude 桌面版内置代理或 Claude Code，请先安装并登录 Claude"
            }
            Self::Timeout => "Claude 本地 /usage 读取超时，请稍后重试",
            Self::UsageUnavailable => {
                "Claude Desktop 额度页可能正常，但本机 Claude CLI 的 /usage 通道当前加载失败；请稍后重试或在 Claude Code 中重新登录"
            }
            Self::SubscriptionUnavailable => "当前 Claude 订阅没有返回可量化的 5 小时或每周额度",
            Self::ResponseInvalid => "Claude 本地 /usage 返回了无法验证的额度内容",
        }
    }
}

pub(super) fn claude_native_envelope(
    app_data_dir: &Path,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let mut state = lock_claude_native_probe_state();
    let now = Instant::now();
    if let Some(cached) = state
        .recent
        .get(app_data_dir)
        .filter(|cached| now.saturating_duration_since(cached.stored_at) <= RECENT_RESULT_REUSE)
    {
        return cached.envelope.clone();
    }
    let probe_deadline = Instant::now().checked_add(CLAUDE_NATIVE_TOTAL_TIMEOUT);
    let native_result = probe_deadline
        .and_then(|deadline| deadline.checked_duration_since(Instant::now()))
        .filter(|remaining| !remaining.is_zero())
        .ok_or(ClaudeNativeFailure::Timeout)
        .and_then(|remaining| {
            capture_claude_cli_usage_from_candidates(
                &resolve_claude_cli_executables(),
                app_data_dir,
                remaining.min(CLAUDE_NATIVE_CLI_TIMEOUT),
            )
        })
        .and_then(|bytes| parse_claude_cli_usage(&bytes, fetched_at));
    let native_complete = native_result
        .as_ref()
        .is_ok_and(claude_envelope_has_complete_core_roles);
    let native_failure = native_result.as_ref().err().copied();
    let mut sources = native_result.into_iter().collect::<Vec<_>>();

    // A non-empty native result is not proof that both canonical roles were
    // captured correctly. Probe the independently normalized bridge whenever
    // native is incomplete, and also when CodexBar is installed so same-role
    // conflicts can be arbitrated instead of silently trusting PTY order.
    let fallback_cli_installed = !resolve_fallback_cli_executables().is_empty();
    let fallback_cli_result = if !native_complete || fallback_cli_installed {
        probe_deadline
            .and_then(|deadline| deadline.checked_duration_since(Instant::now()))
            .filter(|remaining| !remaining.is_zero())
            .ok_or(FallbackCliFailure::Timeout)
            .and_then(|_| claude_fallback_cli_envelope(app_data_dir, fetched_at))
    } else {
        Err(FallbackCliFailure::Unavailable)
    };
    let fallback_cli_failure = fallback_cli_result.as_ref().err().copied();
    sources.extend(fallback_cli_result);

    let envelope = merge_claude_provider_envelopes(&sources).unwrap_or_else(|| {
        match (native_failure, fallback_cli_failure) {
            (Some(native_failure), Some(FallbackCliFailure::Unavailable)) => {
                claude_native_error(native_failure)
            }
            (_, Some(bridge_failure)) => claude_fallback_cli_error(bridge_failure.reason_code()),
            (Some(native_failure), None) => claude_native_error(native_failure),
            (None, _) => claude_native_error(ClaudeNativeFailure::ResponseInvalid),
        }
    });
    if matches!(envelope.status, QuotaStatus::Ok | QuotaStatus::Stale) {
        state.recent.insert(
            app_data_dir.to_path_buf(),
            CachedEnvelope {
                envelope: envelope.clone(),
                stored_at: Instant::now(),
            },
        );
    } else {
        // A manual retry must start a fresh PTY instead of replaying a recent
        // upstream failure from the in-memory cache.
        state.recent.remove(app_data_dir);
    }
    envelope
}

/// `fs::canonicalize` 在 Windows 上返回扩展长度路径前缀，展示前去掉。
pub(super) const WINDOWS_EXTENDED_PATH_PREFIX: &str = r"\\?\";

/// 设置页要显示「探针实际会用哪些 CLI」，否则用户看到失败也无从判断是没找到
/// CLI 还是找到了但读不出来。
pub(crate) fn claude_cli_candidate_paths() -> Vec<String> {
    resolve_claude_cli_executables()
        .into_iter()
        // Windows 的 canonicalize 会带上 UNC 扩展长度前缀，直接显示给用户很难读。
        .map(|path| {
            let text = path.to_string_lossy().to_string();
            match text.strip_prefix(WINDOWS_EXTENDED_PATH_PREFIX) {
                Some(trimmed) => trimmed.to_string(),
                None => text,
            }
        })
        .collect()
}

pub(super) fn resolve_claude_cli_executables() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(home) = dirs::home_dir() {
        candidates.extend(claude_desktop_cli_candidates(&home));
        #[cfg(not(windows))]
        candidates.extend([
            home.join(".local/bin/claude"),
            home.join(".claude/local/claude"),
        ]);
        #[cfg(windows)]
        candidates.extend([
            home.join(".local/bin/claude.exe"),
            home.join(".local/bin/claude.cmd"),
            home.join(".claude/local/claude.exe"),
            home.join(".claude/local/claude.cmd"),
        ]);
    }
    if let Some(search_path) = env::var_os("PATH") {
        // Windows 上 npm 安装的 Claude Code 只生成 `claude`（sh 脚本）、
        // `claude.cmd` 和 `claude.ps1`，**没有 `claude.exe`**。此前这里只找
        // `claude.exe`，等于把用户 PATH 里那个真正在用的 CLI 整个跳过，只能
        // 落到桌面版内置的旧版本上，`/usage` 输出对不上就报 response_invalid。
        //
        // 顺序即优先级：原生可执行文件不需要再套一层 shell，放最前；.cmd 次之；
        // .ps1 最后（要绕过执行策略，代价最大）。
        let executables: &[&str] = if cfg!(windows) {
            &["claude.exe", "claude.cmd", "claude.bat", "claude.ps1"]
        } else {
            &["claude"]
        };
        for executable in executables {
            candidates.extend(
                env::split_paths(&search_path)
                    .filter(|directory| directory.is_absolute())
                    .map(|directory| directory.join(executable)),
            );
        }
    }
    #[cfg(not(windows))]
    candidates.extend([
        PathBuf::from("/opt/homebrew/bin/claude"),
        PathBuf::from("/usr/local/bin/claude"),
    ]);
    let mut resolved = Vec::new();
    for candidate in candidates {
        let Some(candidate) = canonical_executable(&candidate) else {
            continue;
        };
        if !resolved.contains(&candidate) {
            resolved.push(candidate);
        }
    }
    resolved
}

pub(super) fn claude_desktop_cli_candidates(home: &Path) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    #[cfg(windows)]
    let _ = home;
    #[cfg(target_os = "macos")]
    roots.extend([
        home.join("Library/Application Support/Claude/claude-code"),
        home.join("Library/Application Support/Claude-3p/claude-code"),
    ]);
    #[cfg(windows)]
    {
        if let Some(app_data) = env::var_os("APPDATA").map(PathBuf::from) {
            roots.extend([
                app_data.join("Claude/claude-code"),
                app_data.join("Claude-3p/claude-code"),
            ]);
        }
        if let Some(local_app_data) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            roots.extend([
                local_app_data.join("Claude/claude-code"),
                local_app_data.join("Claude-3p/claude-code"),
                local_app_data
                    .join("Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/claude-code"),
                local_app_data
                    .join("Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude-3p/claude-code"),
            ]);
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    roots.extend([
        home.join(".config/Claude/claude-code"),
        home.join(".config/Claude-3p/claude-code"),
    ]);

    let mut versioned = Vec::new();
    for root in roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.take(64).flatten() {
            let name = entry.file_name();
            let key = claude_cli_version_key(&name);
            let base = entry.path();
            #[cfg(target_os = "macos")]
            let candidate = base.join("claude.app/Contents/MacOS/claude");
            #[cfg(windows)]
            let candidate = base.join("claude.exe");
            #[cfg(not(any(target_os = "macos", windows)))]
            let candidate = base.join("claude");
            versioned.push((key, candidate));
        }
    }
    versioned.sort_by_key(|item| std::cmp::Reverse(item.0));
    versioned
        .into_iter()
        .map(|(_, candidate)| candidate)
        .collect()
}

pub(super) fn claude_cli_version_key(name: &OsStr) -> [u64; 4] {
    let mut key = [0_u64; 4];
    if let Some(name) = name.to_str() {
        for (index, value) in name
            .split(|character: char| !character.is_ascii_digit())
            .filter(|value| !value.is_empty())
            .take(4)
            .enumerate()
        {
            key[index] = value.parse().unwrap_or_default();
        }
    }
    key
}

// Only `#[cfg(unix)]` tests call this (Unix shell-script fake Claude CLI);
// see the note on `resolve_codex_launch_plan_from` above (T10.203).
#[cfg(all(test, unix))]
pub(super) fn capture_claude_cli_usage(
    program: &Path,
    app_data_dir: &Path,
) -> Result<Vec<u8>, ClaudeNativeFailure> {
    capture_claude_cli_usage_with_timeout(program, app_data_dir, CLAUDE_NATIVE_CLI_TIMEOUT)
}

pub(super) fn capture_claude_cli_usage_from_candidates(
    candidates: &[PathBuf],
    app_data_dir: &Path,
    total_timeout: Duration,
) -> Result<Vec<u8>, ClaudeNativeFailure> {
    capture_claude_cli_usage_from_candidates_with(candidates, total_timeout, |program, timeout| {
        capture_claude_cli_usage_with_timeout(program, app_data_dir, timeout)
    })
}

pub(super) fn capture_claude_cli_usage_from_candidates_with<F>(
    candidates: &[PathBuf],
    total_timeout: Duration,
    mut capture: F,
) -> Result<Vec<u8>, ClaudeNativeFailure>
where
    F: FnMut(&Path, Duration) -> Result<Vec<u8>, ClaudeNativeFailure>,
{
    if candidates.is_empty() {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }
    let deadline = Instant::now()
        .checked_add(total_timeout)
        .ok_or(ClaudeNativeFailure::Timeout)?;
    let mut best_failure = ClaudeNativeFailure::CliUnavailable;
    let mut retry_candidates = Vec::new();

    for candidate in candidates {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            return Err(prefer_claude_native_failure(
                best_failure,
                ClaudeNativeFailure::Timeout,
            ));
        };
        match capture(candidate, remaining.min(CLAUDE_NATIVE_ATTEMPT_TIMEOUT)) {
            Ok(output) => return Ok(output),
            Err(failure) => {
                best_failure = prefer_claude_native_failure(best_failure, failure);
                if matches!(
                    failure,
                    ClaudeNativeFailure::Timeout
                        | ClaudeNativeFailure::UsageUnavailable
                        | ClaudeNativeFailure::ResponseInvalid
                ) {
                    retry_candidates.push(candidate);
                }
            }
        }
    }

    // CodexBar retries a startup-looking or unavailable capture from a fresh
    // session. Do the same only after every distinct local Claude candidate
    // has had one chance, and keep the entire recovery sequence time-bounded.
    for candidate in retry_candidates {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            break;
        };
        if remaining.is_zero() {
            break;
        }
        match capture(candidate, remaining.min(CLAUDE_NATIVE_ATTEMPT_TIMEOUT)) {
            Ok(output) => return Ok(output),
            Err(failure) => {
                best_failure = prefer_claude_native_failure(best_failure, failure);
            }
        }
    }

    Err(best_failure)
}

pub(super) fn prefer_claude_native_failure(
    current: ClaudeNativeFailure,
    candidate: ClaudeNativeFailure,
) -> ClaudeNativeFailure {
    fn priority(failure: ClaudeNativeFailure) -> u8 {
        match failure {
            ClaudeNativeFailure::UsageUnavailable => 6,
            ClaudeNativeFailure::AuthorizationRequired => 5,
            ClaudeNativeFailure::SubscriptionUnavailable => 4,
            ClaudeNativeFailure::Timeout => 3,
            ClaudeNativeFailure::ResponseInvalid => 2,
            ClaudeNativeFailure::CliUnavailable => 1,
        }
    }
    if priority(candidate) > priority(current) {
        candidate
    } else {
        current
    }
}

pub(super) fn prepare_claude_probe_directory(
    app_data_dir: &Path,
) -> Result<PathBuf, ClaudeNativeFailure> {
    let probe_dir = app_data_dir.join("ClaudeProbe");
    fs::create_dir_all(&probe_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    let probe_metadata =
        fs::symlink_metadata(&probe_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    if probe_metadata.file_type().is_symlink() || !probe_metadata.is_dir() {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }
    let claude_dir = probe_dir.join(".claude");
    fs::create_dir_all(&claude_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    let claude_metadata =
        fs::symlink_metadata(&claude_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    if claude_metadata.file_type().is_symlink() || !claude_metadata.is_dir() {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }
    let settings_path = claude_dir.join("settings.local.json");
    let mut settings = serde_json::Map::new();
    if let Ok(metadata) = fs::symlink_metadata(&settings_path) {
        if metadata.file_type().is_symlink()
            || !metadata.is_file()
            || metadata.len() > CLAUDE_PROBE_SETTINGS_MAX_BYTES as u64
        {
            return Err(ClaudeNativeFailure::CliUnavailable);
        }
        let bytes = fs::read(&settings_path).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
        if let Ok(Value::Object(existing)) = serde_json::from_slice::<Value>(&bytes) {
            settings = existing;
        }
    }
    settings.insert(
        "disableDeepLinkRegistration".to_string(),
        Value::String("disable".to_string()),
    );
    let bytes = serde_json::to_vec_pretty(&Value::Object(settings))
        .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    if bytes.len() > CLAUDE_PROBE_SETTINGS_MAX_BYTES {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }

    let temp_path = claude_dir.join(format!(
        ".settings.local.json.tmp.{}.{}",
        std::process::id(),
        ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed)
    ));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let write_result = (|| {
        let mut file = options
            .open(&temp_path)
            .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
        drop(file);
        atomic_replace(&temp_path, &settings_path).map_err(|_| ClaudeNativeFailure::CliUnavailable)
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    write_result?;
    Ok(probe_dir)
}

/// Windows 批处理与 PowerShell 脚本不能直接 `CreateProcess`，必须由对应解释器
/// 调起；原生可执行文件则直接执行，不额外套一层 shell。
///
/// 拆成独立函数是为了能在不真正拉起 CLI 的情况下对参数拼装做断言——真机探针
/// 本身依赖已登录的 Claude 订阅，进不了常规门禁。
pub(super) fn claude_pty_launch(program: &Path) -> (PathBuf, Vec<OsString>) {
    #[cfg(windows)]
    {
        let extension = program
            .extension()
            .map(|value| value.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        match extension.as_str() {
            "cmd" | "bat" => {
                let shell = env::var_os("COMSPEC")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("cmd.exe"));
                return (shell, vec![OsString::from("/c"), program.into()]);
            }
            "ps1" => {
                return (
                    PathBuf::from("powershell.exe"),
                    vec![
                        OsString::from("-NoProfile"),
                        OsString::from("-ExecutionPolicy"),
                        OsString::from("Bypass"),
                        OsString::from("-File"),
                        program.into(),
                    ],
                );
            }
            _ => {}
        }
    }
    (program.to_path_buf(), Vec::new())
}

pub(super) fn claude_pty_command(program: &Path) -> PtyCommandBuilder {
    let (executable, prefix_args) = claude_pty_launch(program);
    let mut command = PtyCommandBuilder::new(executable);
    for argument in prefix_args {
        command.arg(argument);
    }
    command
}

pub(super) fn capture_claude_cli_usage_with_timeout(
    program: &Path,
    app_data_dir: &Path,
    timeout: Duration,
) -> Result<Vec<u8>, ClaudeNativeFailure> {
    let probe_dir = prepare_claude_probe_directory(app_data_dir)?;

    let pty = native_pty_system()
        .openpty(PtySize {
            rows: 40,
            cols: 120,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    let mut command = claude_pty_command(program);
    command.args(["--allowed-tools", ""]);
    command.cwd(probe_dir.as_os_str());
    command.env("TERM", "xterm-256color");
    command.env("NO_COLOR", "1");
    command.env("DISABLE_AUTOUPDATER", "1");
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("ANTHROPIC_") {
            command.env_remove(key);
        }
    }
    let mut child = pty
        .slave
        .spawn_command(command)
        .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    drop(pty.slave);

    // From here on the child is live: every failure must fall through to the
    // kill/wait/join cleanup below instead of returning early, or the spawned
    // CLI leaks as an orphan (broken-pipe writes are the common trigger).
    let mut reader = match pty.master.try_clone_reader() {
        Ok(reader) => reader,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ClaudeNativeFailure::CliUnavailable);
        }
    };
    let mut writer = match pty.master.take_writer() {
        Ok(writer) => writer,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ClaudeNativeFailure::CliUnavailable);
        }
    };
    let (sender, receiver) = mpsc::channel();
    let reader_handle = thread::spawn(move || {
        let mut buffer = [0_u8; 4096];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) if sender.send(buffer[..read].to_vec()).is_err() => break,
                Ok(_) => {}
                Err(_) => break,
            }
        }
    });

    let deadline = Instant::now().checked_add(timeout);
    let mut output = Vec::new();
    let launched_at = Instant::now();
    let mut trust_handled = false;
    let mut usage_sent = false;
    let mut last_enter = Instant::now();
    let mut parsed_at = None;
    let result = match deadline {
        None => Err(ClaudeNativeFailure::Timeout),
        Some(deadline) => loop {
            let remaining = match deadline.checked_duration_since(Instant::now()) {
                Some(remaining) => remaining.min(Duration::from_millis(100)),
                None => break Err(ClaudeNativeFailure::Timeout),
            };
            match receiver.recv_timeout(remaining) {
                Ok(chunk) => {
                    if output
                        .len()
                        .checked_add(chunk.len())
                        .is_none_or(|length| length > CLAUDE_NATIVE_MAX_OUTPUT_BYTES)
                    {
                        break Err(ClaudeNativeFailure::ResponseInvalid);
                    }
                    output.extend_from_slice(&chunk);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    if parse_claude_cli_usage(&output, Utc::now()).is_ok() {
                        break Ok(output);
                    }
                    break Err(classify_claude_cli_output(&output));
                }
            }

            let plain = claude_cli_plain_text(&output);
            let lower = plain.to_ascii_lowercase();
            if !trust_handled
                && (lower.contains("quick safety check")
                    || lower.contains("is this a project you created")
                    || lower.contains("yes, i trust this folder"))
            {
                if writer
                    .write_all(b"1\r")
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break Err(ClaudeNativeFailure::CliUnavailable);
                }
                trust_handled = true;
                continue;
            }
            if !usage_sent
                && (lower.contains("welcome back")
                    || lower.contains("claude quota waiting")
                    || lower.contains("tips for getting started")
                    || launched_at.elapsed() >= CLAUDE_NATIVE_STARTUP_GRACE)
            {
                if writer
                    .write_all(b"/usage\r")
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break Err(ClaudeNativeFailure::CliUnavailable);
                }
                usage_sent = true;
                last_enter = Instant::now();
                continue;
            }
            if lower.contains("failed to load usage data")
                || lower.contains("currently using your subscription")
                || lower.contains("token expired")
                || lower.contains("please run") && lower.contains("login")
            {
                break Err(classify_claude_cli_output(&output));
            }
            if parse_claude_cli_usage(&output, Utc::now()).is_ok() {
                let first_parsed = parsed_at.get_or_insert_with(Instant::now);
                if first_parsed.elapsed() >= CLAUDE_NATIVE_CLI_SETTLE {
                    break Ok(output);
                }
            } else if usage_sent && last_enter.elapsed() >= Duration::from_millis(800) {
                if writer
                    .write_all(b"\r")
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break Err(ClaudeNativeFailure::CliUnavailable);
                }
                last_enter = Instant::now();
            }
            match child.try_wait() {
                Ok(Some(_)) => break Err(classify_claude_cli_output(&output)),
                Ok(None) => {}
                Err(_) => break Err(ClaudeNativeFailure::CliUnavailable),
            }
        },
    };

    let _ = child.kill();
    let _ = child.wait();
    drop(writer);
    drop(pty.master);
    let _ = reader_handle.join();
    result
}

pub(super) fn classify_claude_cli_output(bytes: &[u8]) -> ClaudeNativeFailure {
    let lower = claude_cli_plain_text(bytes).to_ascii_lowercase();
    if lower.contains("token expired")
        || lower.contains("authentication")
        || lower.contains("please run") && lower.contains("login")
    {
        ClaudeNativeFailure::AuthorizationRequired
    } else if lower.contains("currently using your subscription")
        || lower.contains("subscription notice")
    {
        ClaudeNativeFailure::SubscriptionUnavailable
    } else if lower.contains("failed to load usage data")
        || lower.contains("could not load usage data")
    {
        ClaudeNativeFailure::UsageUnavailable
    } else {
        ClaudeNativeFailure::ResponseInvalid
    }
}

pub(super) fn claude_cli_plain_text(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let mut plain = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        if character == '\u{1b}' {
            match characters.peek().copied() {
                Some('[') => {
                    characters.next();
                    let mut final_character = None;
                    for control in characters.by_ref() {
                        if ('@'..='~').contains(&control) {
                            final_character = Some(control);
                            break;
                        }
                    }
                    match final_character {
                        Some('C') | Some('G') => plain.push(' '),
                        Some('B') => plain.push('\n'),
                        _ => {}
                    }
                }
                Some(']') => {
                    characters.next();
                    while let Some(control) = characters.next() {
                        if control == '\u{7}' {
                            break;
                        }
                        if control == '\u{1b}' && characters.peek() == Some(&'\\') {
                            characters.next();
                            break;
                        }
                    }
                }
                Some(_) => {
                    characters.next();
                }
                None => {}
            }
            continue;
        }
        match character {
            '\r' | '\n' => plain.push('\n'),
            '\u{8}' => {
                plain.pop();
            }
            character if character.is_control() => {}
            character => plain.push(character),
        }
    }
    plain
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

pub(super) fn parse_claude_cli_usage(
    bytes: &[u8],
    fetched_at: DateTime<Utc>,
) -> Result<QuotaProviderEnvelope, ClaudeNativeFailure> {
    if bytes.is_empty() || bytes.len() > CLAUDE_NATIVE_MAX_OUTPUT_BYTES {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    let plain = claude_cli_plain_text(bytes);
    let lower = plain.to_ascii_lowercase();
    if lower.contains("failed to load usage data") || lower.contains("could not load usage data") {
        return Err(ClaudeNativeFailure::UsageUnavailable);
    }
    if lower.contains("token expired") || lower.contains("please run") && lower.contains("login") {
        return Err(ClaudeNativeFailure::AuthorizationRequired);
    }

    let mut windows = Vec::new();
    for (labels, id, label, minutes) in [
        (
            &["Current session"][..],
            "native-cli-five-hour",
            "5-hour",
            5 * 60,
        ),
        (
            &["Current week (all models)", "Current week"][..],
            "native-cli-seven-day",
            "7-day",
            7 * 24 * 60,
        ),
        (
            &["Current week (Sonnet only)", "Current week (Sonnet)"][..],
            "native-cli-seven-day-sonnet",
            "Sonnet · weekly",
            7 * 24 * 60,
        ),
        (
            &["Current week (Opus)"][..],
            "native-cli-seven-day-opus",
            "Opus · weekly",
            7 * 24 * 60,
        ),
    ] {
        if let Some((used, reset)) = extract_claude_cli_window(&plain, labels, fetched_at) {
            windows.push(claude_cli_window(
                id, label, used, reset, minutes, fetched_at,
            )?);
        }
    }
    windows.dedup_by(|left, right| left.window_id == right.window_id);
    if windows.is_empty() {
        return if lower.contains("currently using your subscription") {
            Err(ClaudeNativeFailure::SubscriptionUnavailable)
        } else {
            Err(ClaudeNativeFailure::ResponseInvalid)
        };
    }
    if windows.len() > CLAUDE_NATIVE_MAX_WINDOWS {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    Ok(QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        display_name: "Claude consumer usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Experimental,
        status: QuotaStatus::Ok,
        windows,
        reason_code: None,
        action: None,
    })
}

pub(super) fn extract_claude_cli_window(
    text: &str,
    labels: &[&str],
    fetched_at: DateTime<Utc>,
) -> Option<(f64, Option<String>)> {
    let lines = text.lines().collect::<Vec<_>>();
    let headings = lines
        .iter()
        .enumerate()
        .filter_map(|(index, line)| claude_cli_heading(line).map(|heading| (index, heading)))
        .collect::<Vec<_>>();
    let wanted = labels
        .iter()
        .filter_map(|label| claude_cli_heading(label))
        .collect::<Vec<_>>();

    // PTY output is an append-only stream of terminal redraws. Start with the
    // newest matching heading, but never scan beyond the next quota heading.
    // If the newest redraw is truncated, fall back to the preceding complete
    // frame instead of borrowing a percentage from the next frame.
    for (heading_index, heading) in headings.iter().rev() {
        if !wanted.contains(heading) {
            continue;
        }
        let section_end = headings
            .iter()
            .find(|(candidate, _)| candidate > heading_index)
            .map_or(lines.len(), |(candidate, _)| *candidate);
        let section = lines[*heading_index..section_end]
            .join("\n")
            .chars()
            .take(800)
            .collect::<String>();
        let Some(percent) = claude_cli_percent_regex().captures(&section) else {
            continue;
        };
        let value = percent.get(1)?.as_str().parse::<f64>().ok()?;
        if !value.is_finite() || !(0.0..=100.0).contains(&value) {
            continue;
        }
        let direction = percent.get(2)?.as_str().to_ascii_lowercase();
        let used = if direction == "left" {
            100.0 - value
        } else {
            value
        };
        return Some((used, claude_cli_relative_reset(&section, fetched_at)));
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ClaudeCliHeading {
    FiveHour,
    SevenDay,
    SevenDaySonnet,
    SevenDayOpus,
}

pub(super) fn claude_cli_heading(text: &str) -> Option<ClaudeCliHeading> {
    let compact = text
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect::<String>();
    if compact.contains("currentsession") {
        return Some(ClaudeCliHeading::FiveHour);
    }
    if !compact.contains("currentweek") {
        return None;
    }
    if compact.contains("sonnet") {
        Some(ClaudeCliHeading::SevenDaySonnet)
    } else if compact.contains("opus") {
        Some(ClaudeCliHeading::SevenDayOpus)
    } else {
        Some(ClaudeCliHeading::SevenDay)
    }
}

pub(super) fn claude_cli_percent_regex() -> &'static regex::Regex {
    static PERCENT: OnceLock<regex::Regex> = OnceLock::new();
    PERCENT.get_or_init(|| {
        regex::Regex::new(r"(?i)([0-9]{1,3}(?:\.[0-9]+)?)\s*%\s*(left|used)")
            .expect("fixed Claude CLI percentage regex")
    })
}

pub(super) fn claude_cli_relative_reset(
    section: &str,
    fetched_at: DateTime<Utc>,
) -> Option<String> {
    static RESET: OnceLock<regex::Regex> = OnceLock::new();
    let captures = RESET
        .get_or_init(|| {
            regex::Regex::new(
                r"(?i)resets?\s+in\s+(?:(\d+)\s*(?:d|day|days))?\s*(?:(\d+)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes))?",
            )
            .expect("fixed Claude CLI reset regex")
        })
        .captures(section)?;
    let days = captures
        .get(1)
        .and_then(|value| value.as_str().parse::<i64>().ok())
        .unwrap_or_default();
    let hours = captures
        .get(2)
        .and_then(|value| value.as_str().parse::<i64>().ok())
        .unwrap_or_default();
    let minutes = captures
        .get(3)
        .and_then(|value| value.as_str().parse::<i64>().ok())
        .unwrap_or_default();
    let seconds = days
        .checked_mul(24 * 60 * 60)?
        .checked_add(hours.checked_mul(60 * 60)?)?
        .checked_add(minutes.checked_mul(60)?)?;
    if seconds <= 0 || seconds > CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS {
        return None;
    }
    fetched_at
        .checked_add_signed(chrono::Duration::seconds(seconds))
        .map(format_timestamp)
}

pub(super) fn claude_cli_window(
    window_id: &str,
    window_label: &str,
    used: f64,
    resets_at: Option<String>,
    window_minutes: u64,
    fetched_at: DateTime<Utc>,
) -> Result<QuotaWindowSnapshot, ClaudeNativeFailure> {
    if !used.is_finite() || !(0.0..=100.0).contains(&used) {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    if resets_at
        .as_deref()
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .is_some_and(|reset| !valid_codex_reset_time(reset.with_timezone(&Utc), fetched_at))
    {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    Ok(QuotaWindowSnapshot {
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        window_id: window_id.to_string(),
        window_label: window_label.to_string(),
        account_label: None,
        scope: QuotaScope::ConsumerSubscription,
        source: QuotaSource::LocalAuthorized,
        status: QuotaWindowStatus::Ok,
        used: Some(used),
        limit: Some(100.0),
        remaining: Some(100.0 - used),
        unit: QuotaUnit::Percent,
        currency: None,
        window_minutes: Some(window_minutes),
        resets_at,
        observed_at: format_timestamp(fetched_at),
        fetched_at: format_timestamp(fetched_at),
        stale_after_seconds: STALE_AFTER_SECONDS as u64,
        reason_code: None,
    })
}

pub(super) fn claude_native_failure_from_reason(reason_code: &str) -> Option<ClaudeNativeFailure> {
    match reason_code {
        "claude_native_authorization_required" => Some(ClaudeNativeFailure::AuthorizationRequired),
        "claude_native_cli_unavailable" => Some(ClaudeNativeFailure::CliUnavailable),
        "claude_native_timeout" => Some(ClaudeNativeFailure::Timeout),
        "claude_native_usage_unavailable" => Some(ClaudeNativeFailure::UsageUnavailable),
        "claude_native_subscription_unavailable" => {
            Some(ClaudeNativeFailure::SubscriptionUnavailable)
        }
        "claude_native_response_invalid" => Some(ClaudeNativeFailure::ResponseInvalid),
        _ => None,
    }
}

/// Consume one Claude Code status-line JSON object, retain only the documented
/// rate-limit fields, and atomically replace TokenLedger's normalized snapshot.
/// The returned text is safe to print as the user's status line. When the
/// one-click setup chained an original status line (U-106), that command gets
/// the same stdin after the snapshot is recorded and its stdout is returned.
pub fn run_claude_statusline_helper() -> Result<String, &'static str> {
    let app = crate::app_paths::AppContext::new();
    let mut input = Vec::new();
    let read_ok = io::stdin()
        .take((claude_setup::MAX_CHAIN_INPUT_BYTES + 1) as u64)
        .read_to_end(&mut input)
        .is_ok();
    claude_statusline_output(app.app_data_dir(), &input, read_ok, |input| {
        record_claude_statusline(&app, input)
    })
}

pub(super) fn claude_statusline_output(
    app_data_dir: &Path,
    input: &[u8],
    read_ok: bool,
    record: impl FnOnce(&[u8]) -> Result<String, &'static str>,
) -> Result<String, &'static str> {
    let recorded = if read_ok {
        record(input)
    } else {
        Err("claude_statusline_input_unavailable")
    };
    match claude_setup::chained_command(app_data_dir) {
        Some(command) if read_ok && input.len() <= claude_setup::MAX_CHAIN_INPUT_BYTES => {
            Ok(claude_setup::chained_output(&command, input))
        }
        Some(_) => Ok(String::new()),
        None => recorded,
    }
}

pub(super) fn record_claude_statusline(
    app: &crate::app_paths::AppContext,
    input: &[u8],
) -> Result<String, &'static str> {
    let settings = crate::settings::load_settings(app);
    if !settings.quota_claude_statusline_enabled {
        clear_disabled_provider_data(
            app.app_data_dir(),
            settings.quota_codex_local_enabled,
            false,
            settings.quota_claude_codexbar_enabled,
            settings.quota_antigravity_local_enabled,
            settings.quota_antigravity_codexbar_enabled,
        );
        return Ok("Claude quota disabled".to_string());
    }
    if input.len() > MAX_CLAUDE_INPUT_BYTES {
        return Err("claude_statusline_input_invalid");
    }
    let display = process_claude_statusline_input(input, app.app_data_dir(), Utc::now())
        .map_err(|_| "claude_statusline_snapshot_not_updated")?;
    let current = crate::settings::load_settings(app);
    if !current.quota_claude_statusline_enabled {
        clear_disabled_provider_data(
            app.app_data_dir(),
            current.quota_codex_local_enabled,
            false,
            current.quota_claude_codexbar_enabled,
            current.quota_antigravity_local_enabled,
            current.quota_antigravity_codexbar_enabled,
        );
        return Ok("Claude quota disabled".to_string());
    }
    Ok(display)
}

pub(super) fn process_claude_statusline_input(
    input: &[u8],
    app_data_dir: &Path,
    observed_at: DateTime<Utc>,
) -> Result<String, SnapshotFailure> {
    if input.len() > MAX_CLAUDE_INPUT_BYTES {
        return Err(SnapshotFailure::Invalid);
    }
    let snapshot = parse_claude_statusline_input(input, observed_at)?;
    let display = claude_statusline_display(&snapshot);
    let bytes = serde_json::to_vec(&snapshot).map_err(|_| SnapshotFailure::Invalid)?;
    let _persistence = persistence_guard();
    atomic_write_private(app_data_dir, CLAUDE_STATUSLINE_FILE, &bytes)?;
    Ok(display)
}

pub(super) fn parse_claude_statusline_input(
    input: &[u8],
    observed_at: DateTime<Utc>,
) -> Result<ClaudeStatuslineSnapshot, SnapshotFailure> {
    let raw: RawClaudeStatuslineInput =
        serde_json::from_slice(input).map_err(|_| SnapshotFailure::Invalid)?;
    let mut windows = Vec::with_capacity(2);
    if let Some(window) = raw.rate_limits.five_hour {
        windows.push(normalize_claude_statusline_window(
            "five-hour",
            window,
            observed_at,
            CLAUDE_FIVE_HOUR_MAX_RESET_SECONDS,
        )?);
    }
    if let Some(window) = raw.rate_limits.seven_day {
        windows.push(normalize_claude_statusline_window(
            "seven-day",
            window,
            observed_at,
            CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS,
        )?);
    }
    if windows.is_empty() {
        return Err(SnapshotFailure::Invalid);
    }
    Ok(ClaudeStatuslineSnapshot {
        schema_version: 1,
        observed_at: format_timestamp(observed_at),
        windows,
    })
}

pub(super) fn normalize_claude_statusline_window(
    window_id: &str,
    raw: RawClaudeWindow,
    observed_at: DateTime<Utc>,
    max_reset_seconds: i64,
) -> Result<ClaudeStatuslineWindow, SnapshotFailure> {
    if !raw.used_percentage.is_finite() || !(0.0..=100.0).contains(&raw.used_percentage) {
        return Err(SnapshotFailure::Invalid);
    }
    let resets_at = parse_timestamp(&raw.resets_at).ok_or(SnapshotFailure::Invalid)?;
    let earliest = observed_at
        .checked_sub_signed(chrono::Duration::seconds(MAX_FUTURE_CLOCK_SKEW_SECONDS))
        .ok_or(SnapshotFailure::Invalid)?;
    let latest = observed_at
        .checked_add_signed(chrono::Duration::seconds(max_reset_seconds))
        .ok_or(SnapshotFailure::Invalid)?;
    if resets_at < earliest || resets_at > latest {
        return Err(SnapshotFailure::Invalid);
    }
    Ok(ClaudeStatuslineWindow {
        window_id: window_id.to_string(),
        used_percent: raw.used_percentage,
        resets_at: format_timestamp(resets_at),
    })
}

pub(super) fn claude_statusline_display(snapshot: &ClaudeStatuslineSnapshot) -> String {
    let parts = snapshot
        .windows
        .iter()
        .map(|window| {
            let label = if window.window_id == "five-hour" {
                "5h"
            } else {
                "7d"
            };
            format!("{label} {:.0}%", window.used_percent)
        })
        .collect::<Vec<_>>();
    format!("Claude {}", parts.join(" · "))
}

pub(super) fn claude_authorization_required() -> QuotaProviderEnvelope {
    claude_envelope(
        QuotaMode::Automatic,
        QuotaCapability::PlanDependent,
        QuotaStatus::AuthRequired,
        "claude_local_authorization_required",
        QuotaAction {
            kind: QuotaActionKind::OpenSettings,
            label_key: "quota.action.enableClaudeLocal".to_string(),
            value: "claude-local".to_string(),
        },
    )
}

pub(super) fn claude_fallback_cli_error(reason_code: &str) -> QuotaProviderEnvelope {
    claude_envelope(
        QuotaMode::Automatic,
        QuotaCapability::Experimental,
        QuotaStatus::Error,
        reason_code,
        QuotaAction {
            kind: QuotaActionKind::OpenSettings,
            label_key: "quota.action.reviewClaudeCodexBar".to_string(),
            value: "claude-local".to_string(),
        },
    )
}

pub(super) fn claude_native_error(failure: ClaudeNativeFailure) -> QuotaProviderEnvelope {
    claude_native_error_code(failure.reason_code())
}

pub(super) fn claude_native_error_code(reason_code: &str) -> QuotaProviderEnvelope {
    let auth_required = reason_code == "claude_native_authorization_required";
    claude_envelope(
        QuotaMode::Automatic,
        QuotaCapability::Experimental,
        if auth_required {
            QuotaStatus::AuthRequired
        } else {
            QuotaStatus::Error
        },
        reason_code,
        QuotaAction {
            kind: QuotaActionKind::OpenSettings,
            label_key: "quota.action.reviewClaudeNative".to_string(),
            value: "claude-local".to_string(),
        },
    )
}

pub(super) fn claude_error(reason_code: &str) -> QuotaProviderEnvelope {
    claude_envelope(
        QuotaMode::Automatic,
        QuotaCapability::PlanDependent,
        QuotaStatus::Error,
        reason_code,
        QuotaAction {
            kind: QuotaActionKind::OpenSettings,
            label_key: "quota.action.reviewClaudeStatusline".to_string(),
            value: "claude-statusline".to_string(),
        },
    )
}

pub(super) fn claude_envelope_from_app_data(
    app_data_dir: &Path,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    match read_claude_statusline_snapshot(app_data_dir, fetched_at) {
        Ok(snapshot) => claude_envelope_from_snapshot(snapshot, fetched_at),
        Err(SnapshotFailure::Missing) => claude_error("claude_statusline_snapshot_missing"),
        Err(SnapshotFailure::Invalid) => claude_error("claude_statusline_snapshot_invalid"),
    }
}

pub(super) fn read_claude_statusline_snapshot(
    app_data_dir: &Path,
    now: DateTime<Utc>,
) -> Result<ClaudeStatuslineSnapshot, SnapshotFailure> {
    let bytes = read_bounded_private_file(
        app_data_dir,
        CLAUDE_STATUSLINE_FILE,
        MAX_CLAUDE_SNAPSHOT_BYTES,
    )?;
    let snapshot: ClaudeStatuslineSnapshot =
        serde_json::from_slice(&bytes).map_err(|_| SnapshotFailure::Invalid)?;
    if snapshot.schema_version != 1 || snapshot.windows.is_empty() || snapshot.windows.len() > 2 {
        return Err(SnapshotFailure::Invalid);
    }
    let observed_at = DateTime::parse_from_rfc3339(&snapshot.observed_at)
        .map_err(|_| SnapshotFailure::Invalid)?
        .with_timezone(&Utc);
    let future_limit = now
        .checked_add_signed(chrono::Duration::seconds(MAX_FUTURE_CLOCK_SKEW_SECONDS))
        .ok_or(SnapshotFailure::Invalid)?;
    if observed_at > future_limit
        || now.signed_duration_since(observed_at).num_seconds()
            > LAST_GOOD_RETENTION.as_secs() as i64
    {
        return Err(SnapshotFailure::Invalid);
    }
    let mut seen = std::collections::HashSet::new();
    for window in &snapshot.windows {
        if !matches!(window.window_id.as_str(), "five-hour" | "seven-day")
            || !seen.insert(window.window_id.as_str())
            || !window.used_percent.is_finite()
            || !(0.0..=100.0).contains(&window.used_percent)
        {
            return Err(SnapshotFailure::Invalid);
        }
        let reset = DateTime::parse_from_rfc3339(&window.resets_at)
            .map_err(|_| SnapshotFailure::Invalid)?
            .with_timezone(&Utc);
        let max_seconds = if window.window_id == "five-hour" {
            CLAUDE_FIVE_HOUR_MAX_RESET_SECONDS
        } else {
            CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS
        };
        let latest_reset = observed_at
            .checked_add_signed(chrono::Duration::seconds(max_seconds))
            .ok_or(SnapshotFailure::Invalid)?;
        let earliest_reset = observed_at
            .checked_sub_signed(chrono::Duration::seconds(MAX_FUTURE_CLOCK_SKEW_SECONDS))
            .ok_or(SnapshotFailure::Invalid)?;
        if reset < earliest_reset || reset > latest_reset {
            return Err(SnapshotFailure::Invalid);
        }
    }
    Ok(snapshot)
}

pub(super) fn claude_envelope_from_snapshot(
    snapshot: ClaudeStatuslineSnapshot,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let observed_at = DateTime::parse_from_rfc3339(&snapshot.observed_at)
        .expect("validated Claude snapshot timestamp")
        .with_timezone(&Utc);
    let observation_stale =
        fetched_at.signed_duration_since(observed_at).num_seconds() > STALE_AFTER_SECONDS;
    let fetched_at_text = format_timestamp(fetched_at);
    let mut any_stale = observation_stale;
    let windows = snapshot
        .windows
        .into_iter()
        .map(|window| {
            let reset_stale = DateTime::parse_from_rfc3339(&window.resets_at)
                .map(|reset| reset.with_timezone(&Utc) <= fetched_at)
                .unwrap_or(true);
            let stale = observation_stale || reset_stale;
            any_stale |= stale;
            QuotaWindowSnapshot {
                provider_id: CLAUDE_PROVIDER_ID.to_string(),
                window_id: window.window_id.clone(),
                window_label: if window.window_id == "five-hour" {
                    "5-hour".to_string()
                } else {
                    "7-day".to_string()
                },
                account_label: None,
                scope: QuotaScope::ConsumerSubscription,
                source: QuotaSource::LocalAuthorized,
                status: if stale {
                    QuotaWindowStatus::Stale
                } else {
                    QuotaWindowStatus::Ok
                },
                used: Some(window.used_percent),
                limit: Some(100.0),
                remaining: Some(100.0 - window.used_percent),
                unit: QuotaUnit::Percent,
                currency: None,
                window_minutes: Some(if window.window_id == "five-hour" {
                    5 * 60
                } else {
                    7 * 24 * 60
                }),
                resets_at: Some(window.resets_at),
                observed_at: snapshot.observed_at.clone(),
                fetched_at: fetched_at_text.clone(),
                stale_after_seconds: STALE_AFTER_SECONDS as u64,
                reason_code: stale.then(|| "observation_stale".to_string()),
            }
        })
        .collect();
    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        display_name: "Claude consumer usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::PlanDependent,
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
