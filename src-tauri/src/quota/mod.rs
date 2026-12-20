//! Quota provider envelopes and the opt-in Codex local observation adapter.
//!
//! The Codex adapter is intentionally narrow: it only reads bounded tails of
//! `sessions/**/*.jsonl`, byte-filters for `rate_limits` before deserializing,
//! and retains only the normalized quota fields. It never returns or logs a
//! session path, raw JSON, prompts, responses, or account credentials.

use crate::poisoned_lock;
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

mod antigravity;
use antigravity::{
    antigravity_authorization_required, antigravity_envelope, antigravity_failure_user_message,
    clear_antigravity_probe_cache,
};

pub(crate) const CODEX_PROVIDER_ID: &str = "openai-codex-local";
pub(crate) const CLAUDE_PROVIDER_ID: &str = "anthropic-claude-consumer";
pub(crate) const ANTIGRAVITY_PROVIDER_ID: &str = "google-antigravity-consumer";
const STALE_AFTER_SECONDS: i64 = 15 * 60;
/// 允许的未来时钟偏移： 5 分钟。
///
/// 观测时间比现在晚超过这个数的快照，一律丢弃。
/// 被 antigravity / codex_sessions / claude / balance / persisted_envelope 与 alerts 共用；
/// `alerts.rs` 此前另有一份同名同值的私有副本，漂开时两条路径会对同一个上游给出不同结论（ADR-ARCH-501）。
pub(crate) const MAX_FUTURE_CLOCK_SKEW_SECONDS: i64 = 5 * 60;
const RECENT_RESULT_REUSE: Duration = Duration::from_secs(5);
const LAST_GOOD_RETENTION: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const APP_SERVER_TIMEOUT: Duration = Duration::from_secs(3);
const APP_SERVER_READER_JOIN_TIMEOUT: Duration = Duration::from_millis(250);
const APP_SERVER_TERMINATION_TIMEOUT: Duration = Duration::from_millis(250);
const APP_SERVER_MAX_LINE_BYTES: usize = 512 * 1024;
const APP_SERVER_MAX_MESSAGES: usize = 64;
const APP_SERVER_MAX_BUCKETS: usize = 32;
const APP_SERVER_MAX_WINDOWS: usize = 32;
const CLAUDE_STATUSLINE_FILE: &str = "claude_statusline_quota.json";
const CLAUDE_NATIVE_CLI_TIMEOUT: Duration = Duration::from_secs(24);
const CLAUDE_NATIVE_TOTAL_TIMEOUT: Duration = Duration::from_secs(44);
const CLAUDE_NATIVE_ATTEMPT_TIMEOUT: Duration = Duration::from_secs(20);
const CLAUDE_NATIVE_STARTUP_GRACE: Duration = Duration::from_secs(2);
const CLAUDE_NATIVE_CLI_SETTLE: Duration = Duration::from_millis(900);
const CLAUDE_NATIVE_MAX_OUTPUT_BYTES: usize = 256 * 1024;
const CLAUDE_NATIVE_MAX_WINDOWS: usize = 16;
const CLAUDE_PROBE_SETTINGS_MAX_BYTES: usize = 16 * 1024;
const CLAUDE_FALLBACK_CLI_TOTAL_TIMEOUT: Duration = Duration::from_secs(24);
const CLAUDE_FALLBACK_CLI_TIMEOUT: Duration = Duration::from_secs(20);
const CLAUDE_FALLBACK_CLI_READER_JOIN_TIMEOUT: Duration = Duration::from_millis(250);
const CLAUDE_FALLBACK_CLI_MAX_OUTPUT_BYTES: usize = 256 * 1024;
const CLAUDE_FALLBACK_CLI_MAX_WINDOWS: usize = 16;
const CODEX_LAST_GOOD_FILE: &str = "quota_lkg_codex.json";
const CLAUDE_LAST_GOOD_FILE: &str = "quota_lkg_claude.json";
const ANTIGRAVITY_LAST_GOOD_FILE: &str = "quota_lkg_antigravity.json";
const MAX_CLAUDE_INPUT_BYTES: usize = 32 * 1024;
const MAX_CLAUDE_SNAPSHOT_BYTES: usize = 16 * 1024;
const MAX_PERSISTED_ENVELOPE_BYTES: usize = 64 * 1024;
const CODEX_MAX_WINDOW_MINUTES: u64 = 8 * 24 * 60;
const CODEX_MAX_RESET_SECONDS: i64 = 8 * 24 * 60 * 60;
const CLAUDE_FIVE_HOUR_MAX_RESET_SECONDS: i64 = 8 * 60 * 60;
const CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS: i64 = 8 * 24 * 60 * 60;
static QUOTA_PERSISTENCE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static CLAUDE_NATIVE_PROBE_STATE: OnceLock<Mutex<ClaudeNativeProbeState>> = OnceLock::new();

#[derive(Clone, Copy)]
struct ScanLimits {
    max_session_files: usize,
    max_directory_entries: usize,
    max_directory_depth: usize,
    max_file_tail_bytes: usize,
    max_line_bytes: usize,
    max_total_read_bytes: usize,
    max_filtered_lines: usize,
    max_scan_duration: Duration,
}

const DEFAULT_SCAN_LIMITS: ScanLimits = ScanLimits {
    max_session_files: 64,
    max_directory_entries: 4_096,
    max_directory_depth: 8,
    max_file_tail_bytes: 256 * 1024,
    // The total bound covers every retained file tail. Directory, time, line,
    // and byte limits still fail closed; max_session_files is a bounded newest
    // file selection after complete directory enumeration.
    max_total_read_bytes: 64 * 256 * 1024,
    max_line_bytes: 64 * 1024,
    max_filtered_lines: 512,
    max_scan_duration: Duration::from_millis(750),
};

pub mod types;
pub use types::*;
pub mod alerts;
pub mod balance;
pub mod claude_setup;
pub mod custom;
pub mod detect;

/// Return all first-release consumer quota providers.
///
/// The authorization gate is read only from the persisted Rust settings
/// state. The IPC caller cannot bypass it with an invoke argument.
#[tauri::command]
pub async fn get_quota_providers(
    app_state: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
) -> Result<Vec<QuotaProviderEnvelope>, String> {
    Ok(get_quota_providers_impl(app_state.inner().as_ref()).await)
}

/// Retry quota reads after an explicit user action. Automatic refreshes use
/// the non-retrying command so a locked system credential store cannot keep
/// reopening authorization prompts.
#[tauri::command]
pub async fn retry_quota_providers(
    app_state: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
) -> Result<Vec<QuotaProviderEnvelope>, String> {
    Ok(get_quota_providers_impl_with_retry(app_state.inner().as_ref()).await)
}

/// Return only local quota observations without resolving the cloud session.
///
/// The dashboard uses this projection during cold start so a local-only view
/// never needs to unlock the cloud Keychain entry. The settings/cloud flow
/// explicitly calls `get_quota_providers` when remote cached snapshots are
/// useful and the user has entered that surface.
#[tauri::command]
pub async fn get_local_quota_providers(
    app_state: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
) -> Result<Vec<QuotaProviderEnvelope>, String> {
    Ok(get_local_quota_providers_impl(app_state.inner().as_ref()).await)
}

#[tauri::command]
pub async fn retry_local_quota_providers(
    app_state: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
) -> Result<Vec<QuotaProviderEnvelope>, String> {
    Ok(get_local_quota_providers_impl_with_retry(app_state.inner().as_ref()).await)
}

pub(crate) async fn get_quota_providers_impl(
    app: &crate::app_paths::AppContext,
) -> Vec<QuotaProviderEnvelope> {
    get_quota_providers_impl_with_retry_flag(app, false).await
}

async fn get_quota_providers_impl_with_retry(
    app: &crate::app_paths::AppContext,
) -> Vec<QuotaProviderEnvelope> {
    get_quota_providers_impl_with_retry_flag(app, true).await
}

async fn get_quota_providers_impl_with_retry_flag(
    app: &crate::app_paths::AppContext,
    retry_keyring_read: bool,
) -> Vec<QuotaProviderEnvelope> {
    let local = get_local_quota_providers_impl_with_retry_flag(app, retry_keyring_read).await;
    #[cfg(not(test))]
    {
        let merged = crate::quota_sync::merge_remote_providers_for_display(app, local);
        alerts::check_quota_alerts(app, &merged);
        merged
    }
    #[cfg(test)]
    {
        local
    }
}

/// Read saved observations using the current local authorization.
/** 首次被限流后的基础退避：1 分钟。 */
pub(crate) const DEFAULT_RATE_LIMIT_BACKOFF_SECONDS: u64 = 60;
/** 指数退避的上限：1 小时。超过就交给 `Retry-After`，不无限翻倍。 */
pub(crate) const MAX_EXPONENTIAL_BACKOFF_SECONDS: u64 = 60 * 60;

/**
 * 连续被限流 `consecutive` 次后的等待秒数：基础值按 2^n 翻倍（最多翻 6 次），
 * 取 `Retry-After` 与指数退避中较大的一个，再统一夹在 `MAX_RETRY_AFTER_SECONDS` 以内。
 *
 * 余额 Provider 与自定义额度端点此前各写一份这个计算（连同两个常量），只差在「服务商 id 从哪来」；
 * 把策略抽出来，两条路径就不会出现一个改了上限而另一个没改的情况。
 */
pub(crate) fn rate_limit_backoff_seconds(
    consecutive: u8,
    retry_after: Option<&str>,
    now: DateTime<Utc>,
) -> u64 {
    let exponent = u32::from(consecutive.saturating_sub(1).min(6));
    DEFAULT_RATE_LIMIT_BACKOFF_SECONDS
        .saturating_mul(1_u64 << exponent)
        .min(MAX_EXPONENTIAL_BACKOFF_SECONDS)
        .max(retry_after_seconds(retry_after, now).unwrap_or(0))
        .min(MAX_RETRY_AFTER_SECONDS)
}

/// 限流状态的 schema 版本与体积上限：两条来源（余额 Provider、自定义额度端点）共用。
///
/// 这两个常量与 `RateLimitState` 此前在 `quota/custom.rs` 与 `quota/balance/mod.rs`
/// 各写一份（都是 `1` 与 `1_024`）。体积上限被突破时两边要一起改，漏改一处只表现为
/// 「某一条来源的限流状态被静默丢弃」，不会有编译或测试报错。
pub(crate) const RATE_LIMIT_STATE_SCHEMA_VERSION: u8 = 1;
pub(crate) const MAX_RATE_LIMIT_STATE_BYTES: usize = 1_024;

/// 一条来源的限流状态：连续被限流几次、下一次最早什么时候可以再试。
///
/// 两条来源的字段、修饰与校验规则此前各写一份（ADR-ARCH-498）。按 `file_name`
/// 参数化后，两条路径只剩「文件名怎么拼」这一处差异。
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RateLimitState {
    schema_version: u8,
    retry_at: String,
    consecutive_limits: u8,
}

/// 读限流状态；任何一处不合法都把文件删掉并当作「没有状态」。
///
/// 校验规则（schema 版本、次数非零、`retry_at` 落在「30 天前 ~ 上限」之间）此前在
/// `custom.rs` 用 `match` + 提前返回写一遍、在 `balance/mod.rs` 用 `and_then` +
/// `valid.then_some` 又写一遍——语义相同而写法不同，改一处必漏另一处。
fn load_rate_limit_state_unlocked(
    app_data_dir: &Path,
    file_name: &str,
    now: DateTime<Utc>,
) -> Option<(RateLimitState, DateTime<Utc>)> {
    let bytes =
        read_bounded_private_file(app_data_dir, file_name, MAX_RATE_LIMIT_STATE_BYTES).ok()?;
    let parsed = serde_json::from_slice::<RateLimitState>(&bytes)
        .ok()
        .and_then(|state| {
            let retry_at = DateTime::parse_from_rfc3339(&state.retry_at)
                .ok()?
                .with_timezone(&Utc);
            let valid = state.schema_version == RATE_LIMIT_STATE_SCHEMA_VERSION
                && state.consecutive_limits > 0
                && retry_at <= now + chrono::Duration::seconds(MAX_RETRY_AFTER_SECONDS as i64)
                && retry_at >= now - chrono::Duration::days(30);
            valid.then_some((state, retry_at))
        });
    if parsed.is_none() {
        remove_persisted_snapshot(app_data_dir, file_name);
    }
    parsed
}

/// 限流窗口是否还没过去。
pub(crate) fn rate_limit_is_active(
    app_data_dir: &Path,
    file_name: &str,
    now: DateTime<Utc>,
) -> bool {
    let _persistence = persistence_guard();
    load_rate_limit_state_unlocked(app_data_dir, file_name, now)
        .is_some_and(|(_, retry_at)| retry_at > now)
}

/// 记一次被限流：连续次数加一（封顶 16），按共用退避策略算出下一次可试时间并写回。
pub(crate) fn register_rate_limit(
    app_data_dir: &Path,
    file_name: &str,
    retry_after: Option<&str>,
    now: DateTime<Utc>,
) {
    let _persistence = persistence_guard();
    let consecutive = load_rate_limit_state_unlocked(app_data_dir, file_name, now)
        .map(|(state, _)| state.consecutive_limits.saturating_add(1))
        .unwrap_or(1)
        .min(16);
    let delay = rate_limit_backoff_seconds(consecutive, retry_after, now);
    let state = RateLimitState {
        schema_version: RATE_LIMIT_STATE_SCHEMA_VERSION,
        retry_at: format_timestamp(now + chrono::Duration::seconds(delay as i64)),
        consecutive_limits: consecutive,
    };
    if let Ok(bytes) = serde_json::to_vec(&state) {
        if bytes.len() <= MAX_RATE_LIMIT_STATE_BYTES {
            let _ = atomic_write_private(app_data_dir, file_name, &bytes);
        }
    }
}

/// 清掉限流状态（成功一次即解除）。
pub(crate) fn clear_rate_limit(app_data_dir: &Path, file_name: &str) {
    let _persistence = persistence_guard();
    remove_persisted_snapshot(app_data_dir, file_name);
}

/** `Retry-After` 的上限：一天。超过一天的重试窗口等价于「今天别再试」，不必照抄上游数值。 */
pub(crate) const MAX_RETRY_AFTER_SECONDS: u64 = 24 * 60 * 60;

/// 解析 `Retry-After`：秒数或 RFC 2822 时间点，超过上限按上限算，过去的时刻表示不再等待。
///
/// 余额 Provider 与自定义额度端点都会读这个响应头，两边此前各写一份相同实现：
/// 任一处改了上限或对不合法值的处理，同一个上游在两条路径上就会表现出不同的重试节奏。
pub(crate) fn retry_after_seconds(value: Option<&str>, now: DateTime<Utc>) -> Option<u64> {
    let value = value?.trim();
    if let Ok(seconds) = value.parse::<u64>() {
        return Some(seconds.min(MAX_RETRY_AFTER_SECONDS));
    }
    let retry_at = DateTime::parse_from_rfc2822(value)
        .ok()?
        .with_timezone(&Utc);
    let seconds = retry_at.signed_duration_since(now).num_seconds();
    (seconds > 0).then_some((seconds as u64).min(MAX_RETRY_AFTER_SECONDS))
}

pub(crate) fn get_local_quota_snapshots_only(
    app: &crate::app_paths::AppContext,
) -> Vec<QuotaProviderEnvelope> {
    let app_data_dir = app.app_data_dir();
    let Ok(settings) = crate::settings::load_settings_result(app) else {
        return Vec::new();
    };
    let now = Utc::now();
    let mut providers = Vec::new();
    let builtins = [
        (
            CODEX_PROVIDER_ID,
            CODEX_LAST_GOOD_FILE,
            settings.quota_codex_local_enabled,
        ),
        (
            CLAUDE_PROVIDER_ID,
            CLAUDE_LAST_GOOD_FILE,
            settings.quota_claude_enabled,
        ),
        (
            ANTIGRAVITY_PROVIDER_ID,
            ANTIGRAVITY_LAST_GOOD_FILE,
            settings.quota_antigravity_local_enabled,
        ),
    ];
    for (provider_id, file_name, enabled) in builtins {
        if !enabled {
            continue;
        }
        if let Ok(snapshot) = read_persisted_last_good(app_data_dir, file_name, provider_id, now) {
            providers.push(snapshot);
        }
    }
    providers.extend(custom::read_saved_providers(
        app_data_dir,
        &settings.quota_custom_endpoints,
        now,
    ));
    providers.extend(balance::read_saved_providers(app_data_dir, now));
    for envelope in &mut providers {
        for window in &mut envelope.windows {
            if window.status != QuotaWindowStatus::Ok {
                continue;
            }
            let expired = DateTime::parse_from_rfc3339(&window.observed_at)
                .ok()
                .and_then(|observed| {
                    let ttl = i64::try_from(window.stale_after_seconds).ok()?;
                    observed.checked_add_signed(chrono::Duration::try_seconds(ttl)?)
                })
                .is_none_or(|until| until <= now);
            let reset = window
                .resets_at
                .as_deref()
                .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
                .is_some_and(|until| until <= now);
            if expired || reset {
                window.status = QuotaWindowStatus::Stale;
                window.reason_code = Some("observation_stale".into());
            }
        }
        if envelope
            .windows
            .iter()
            .any(|window| window.status == QuotaWindowStatus::Stale)
        {
            envelope.status = QuotaStatus::Stale;
            envelope
                .reason_code
                .get_or_insert_with(|| "observation_stale".into());
        }
    }
    providers
}

/// Read local sources authorized by this device for display and sync.
pub(crate) async fn get_local_quota_providers_impl(
    app: &crate::app_paths::AppContext,
) -> Vec<QuotaProviderEnvelope> {
    get_local_quota_providers_impl_with_retry_flag(app, false).await
}

pub(crate) async fn get_local_quota_providers_impl_with_retry(
    app: &crate::app_paths::AppContext,
) -> Vec<QuotaProviderEnvelope> {
    get_local_quota_providers_impl_with_retry_flag(app, true).await
}

pub(crate) async fn get_local_quota_providers_impl_with_retry_flag(
    app: &crate::app_paths::AppContext,
    retry_keyring_read: bool,
) -> Vec<QuotaProviderEnvelope> {
    // Disk settings are authoritative across concurrently running app
    // processes. A stale process-local State must never recreate snapshots
    // after another process has revoked authorization.
    let settings = crate::settings::load_settings(app);
    let (
        codex_enabled,
        claude_statusline_enabled,
        claude_experimental_enabled,
        antigravity_local_enabled,
        antigravity_fallback_cli_enabled,
        custom_endpoints,
    ) = (
        settings.quota_codex_local_enabled,
        settings.quota_claude_statusline_enabled,
        settings.quota_claude_codexbar_enabled,
        settings.quota_antigravity_local_enabled,
        settings.quota_antigravity_codexbar_enabled,
        settings.quota_custom_endpoints,
    );
    let mut providers = provider_envelopes(
        codex_enabled,
        claude_statusline_enabled,
        claude_experimental_enabled,
        antigravity_local_enabled,
        antigravity_fallback_cli_enabled,
        app.app_data_dir().to_path_buf(),
    )
    .await;
    custom::remove_disabled_last_good(app.app_data_dir(), &custom_endpoints);
    providers
        .extend(custom::collect_custom_providers(app, &custom_endpoints, retry_keyring_read).await);
    providers.extend(balance::collect_balance_providers(app, retry_keyring_read).await);
    let current = crate::settings::load_settings(app);
    let (
        current_codex_enabled,
        current_claude_statusline_enabled,
        current_claude_experimental_enabled,
        current_antigravity_local_enabled,
        current_antigravity_fallback_cli_enabled,
    ) = (
        current.quota_codex_local_enabled,
        current.quota_claude_statusline_enabled,
        current.quota_claude_codexbar_enabled,
        current.quota_antigravity_local_enabled,
        current.quota_antigravity_codexbar_enabled,
    );
    enforce_current_authorization(
        app.app_data_dir(),
        current_codex_enabled,
        current_claude_statusline_enabled,
        current_claude_experimental_enabled,
        current_antigravity_local_enabled,
        current_antigravity_fallback_cli_enabled,
        &mut providers,
    );
    providers.retain(|provider| {
        custom::config_id_from_provider_id(&provider.provider_id).is_none()
            || custom::is_enabled_provider(&provider.provider_id, &current.quota_custom_endpoints)
    });
    if providers
        .iter()
        .any(|provider| balance::is_balance_provider_id(&provider.provider_id))
    {
        let enabled_balances = balance::enabled_provider_ids(app.app_data_dir());
        providers.retain(|provider| {
            !balance::is_balance_provider_id(&provider.provider_id)
                || enabled_balances.contains(&provider.provider_id)
        });
    }
    alerts::check_quota_alerts(app, &providers);
    // 托盘数字的最紧额度缓存；`tests/quota_parser.rs` 单独编译本模块，那里没有托盘。
    #[cfg(not(test))]
    crate::tray_panel::record_local_quota(&providers);
    providers
}

async fn provider_envelopes(
    codex_enabled: bool,
    claude_statusline_enabled: bool,
    claude_experimental_enabled: bool,
    antigravity_local_enabled: bool,
    antigravity_fallback_cli_enabled: bool,
    app_data_dir: PathBuf,
) -> Vec<QuotaProviderEnvelope> {
    clear_disabled_provider_data(
        &app_data_dir,
        codex_enabled,
        claude_statusline_enabled,
        claude_experimental_enabled,
        antigravity_local_enabled,
        antigravity_fallback_cli_enabled,
    );
    let codex = if !codex_enabled {
        codex_authorization_required()
    } else if let Some(root) = configured_codex_home() {
        let fallback_root = root.clone();
        let app_data_for_worker = app_data_dir.clone();
        match tauri::async_runtime::spawn_blocking(move || {
            let envelope = quota_coordinator().refresh_root(root);
            finalize_with_persisted_last_good(
                &app_data_for_worker,
                CODEX_LAST_GOOD_FILE,
                CODEX_PROVIDER_ID,
                envelope,
                Utc::now(),
            )
        })
        .await
        {
            Ok(envelope) => envelope,
            Err(_) => {
                let now = Utc::now();
                let envelope = quota_coordinator().failure_for_root(
                    &fallback_root,
                    ScanFailure::ProviderWorkerFailed,
                    now,
                );
                finalize_with_persisted_last_good(
                    &app_data_dir,
                    CODEX_LAST_GOOD_FILE,
                    CODEX_PROVIDER_ID,
                    envelope,
                    now,
                )
            }
        }
    } else {
        codex_error("source_not_found")
    };

    let claude = if !claude_statusline_enabled && !claude_experimental_enabled {
        claude_authorization_required()
    } else {
        let fetched_at = Utc::now();
        let envelope = if claude_experimental_enabled {
            let app_data_for_worker = app_data_dir.clone();
            let enhanced = match tauri::async_runtime::spawn_blocking(move || {
                claude_native_envelope(&app_data_for_worker, fetched_at)
            })
            .await
            {
                Ok(envelope) => envelope,
                Err(_) => claude_native_error(ClaudeNativeFailure::UsageUnavailable),
            };
            let mut sources = vec![enhanced.clone()];
            if claude_statusline_enabled {
                sources.push(claude_envelope_from_app_data(&app_data_dir, fetched_at));
            }
            merge_claude_provider_envelopes(&sources).unwrap_or(enhanced)
        } else {
            claude_envelope_from_app_data(&app_data_dir, fetched_at)
        };
        finalize_with_persisted_last_good(
            &app_data_dir,
            CLAUDE_LAST_GOOD_FILE,
            CLAUDE_PROVIDER_ID,
            envelope,
            fetched_at,
        )
    };

    let antigravity = if !antigravity_local_enabled {
        antigravity_authorization_required()
    } else {
        let fetched_at = Utc::now();
        let envelope =
            antigravity_envelope(&app_data_dir, fetched_at, antigravity_fallback_cli_enabled).await;
        finalize_with_persisted_last_good(
            &app_data_dir,
            ANTIGRAVITY_LAST_GOOD_FILE,
            ANTIGRAVITY_PROVIDER_ID,
            envelope,
            fetched_at,
        )
    };

    vec![codex, claude, antigravity]
}

pub(crate) fn clear_codex_local_cache() {
    quota_coordinator().clear();
}

fn persistence_guard() -> MutexGuard<'static, ()> {
    poisoned_lock::lock(QUOTA_PERSISTENCE_LOCK.get_or_init(|| Mutex::new(())))
}

pub(crate) fn clear_disabled_provider_data(
    app_data_dir: &Path,
    codex_enabled: bool,
    claude_statusline_enabled: bool,
    claude_experimental_enabled: bool,
    antigravity_local_enabled: bool,
    antigravity_fallback_cli_enabled: bool,
) {
    let _persistence = persistence_guard();
    if !codex_enabled {
        clear_codex_local_cache();
        remove_persisted_snapshot(app_data_dir, CODEX_LAST_GOOD_FILE);
    }
    if !claude_statusline_enabled {
        remove_persisted_snapshot(app_data_dir, CLAUDE_STATUSLINE_FILE);
    }
    if !claude_experimental_enabled {
        clear_claude_native_probe_cache();
    }
    if !claude_statusline_enabled && !claude_experimental_enabled {
        remove_persisted_snapshot(app_data_dir, CLAUDE_LAST_GOOD_FILE);
    }
    if !antigravity_local_enabled {
        clear_antigravity_probe_cache();
        remove_persisted_snapshot(app_data_dir, ANTIGRAVITY_LAST_GOOD_FILE);
    } else if !antigravity_fallback_cli_enabled {
        // The built-in probe remains enabled; only cached bridge-derived
        // results are discarded by starting the next refresh from scratch.
        clear_antigravity_probe_cache();
    }
}

fn enforce_current_authorization(
    app_data_dir: &Path,
    codex_enabled: bool,
    claude_statusline_enabled: bool,
    claude_experimental_enabled: bool,
    antigravity_local_enabled: bool,
    antigravity_fallback_cli_enabled: bool,
    providers: &mut [QuotaProviderEnvelope],
) {
    clear_disabled_provider_data(
        app_data_dir,
        codex_enabled,
        claude_statusline_enabled,
        claude_experimental_enabled,
        antigravity_local_enabled,
        antigravity_fallback_cli_enabled,
    );
    if !codex_enabled {
        if let Some(codex) = providers
            .iter_mut()
            .find(|provider| provider.provider_id == CODEX_PROVIDER_ID)
        {
            *codex = codex_authorization_required();
        }
    }
    if !claude_statusline_enabled && !claude_experimental_enabled {
        if let Some(claude) = providers
            .iter_mut()
            .find(|provider| provider.provider_id == CLAUDE_PROVIDER_ID)
        {
            *claude = claude_authorization_required();
        }
    }
    if !antigravity_local_enabled {
        if let Some(antigravity) = providers
            .iter_mut()
            .find(|provider| provider.provider_id == ANTIGRAVITY_PROVIDER_ID)
        {
            *antigravity = antigravity_authorization_required();
        }
    }
}

#[tauri::command]
pub async fn authorize_claude_native_quota(
    app_state: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
) -> Result<String, String> {
    let app = app_state.inner().as_ref();
    if !crate::settings::load_settings(app).quota_claude_codexbar_enabled {
        return Err("请先开启 Claude 内置额度读取".to_string());
    }
    let now = Utc::now();
    let app_data_dir = app.app_data_dir().to_path_buf();
    let envelope =
        tauri::async_runtime::spawn_blocking(move || claude_native_envelope(&app_data_dir, now))
            .await
            .map_err(|_| "Claude 本地 /usage 读取任务失败".to_string())?;
    if !matches!(envelope.status, QuotaStatus::Ok | QuotaStatus::Stale) {
        let reason_code = envelope.reason_code.as_deref().unwrap_or_default();
        if let Some(failure) = claude_fallback_cli_failure_from_reason(reason_code) {
            return Err(failure.user_message().to_string());
        }
        let failure = claude_native_failure_from_reason(reason_code)
            .unwrap_or(ClaudeNativeFailure::ResponseInvalid);
        return Err(failure.user_message().to_string());
    }
    if !crate::settings::load_settings(app).quota_claude_codexbar_enabled {
        return Err("Claude 内置额度读取已被关闭".to_string());
    }
    let _ = finalize_with_persisted_last_good(
        app.app_data_dir(),
        CLAUDE_LAST_GOOD_FILE,
        CLAUDE_PROVIDER_ID,
        envelope,
        now,
    );
    Ok("Claude 额度读取已启用：内置 /usage 优先，CodexBar 仅在本地读取失败时兜底".to_string())
}

#[tauri::command]
pub async fn authorize_antigravity_quota(
    app_state: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
) -> Result<String, String> {
    let app = app_state.inner().as_ref();
    let settings = crate::settings::load_settings(app);
    if !settings.quota_antigravity_local_enabled {
        return Err("请先开启 Antigravity 本地额度读取".to_string());
    }
    let now = Utc::now();
    let envelope = antigravity_envelope(
        app.app_data_dir(),
        now,
        settings.quota_antigravity_codexbar_enabled,
    )
    .await;
    if !matches!(envelope.status, QuotaStatus::Ok | QuotaStatus::Stale) {
        return Err(antigravity_failure_user_message(
            envelope.reason_code.as_deref().unwrap_or_default(),
        )
        .to_string());
    }
    if !crate::settings::load_settings(app).quota_antigravity_local_enabled {
        return Err("Antigravity 本地额度读取已被关闭".to_string());
    }
    let window_count = envelope.windows.len();
    let _ = finalize_with_persisted_last_good(
        app.app_data_dir(),
        ANTIGRAVITY_LAST_GOOD_FILE,
        ANTIGRAVITY_PROVIDER_ID,
        envelope,
        now,
    );
    Ok(format!(
        "Antigravity 本地额度读取成功，共识别 {window_count} 个额度窗口"
    ))
}

pub(super) fn claude_fallback_cli_failure_from_reason(
    reason_code: &str,
) -> Option<FallbackCliFailure> {
    match reason_code {
        "claude_codexbar_unavailable" => Some(FallbackCliFailure::Unavailable),
        "claude_codexbar_timeout" => Some(FallbackCliFailure::Timeout),
        "claude_codexbar_response_invalid" => Some(FallbackCliFailure::ResponseInvalid),
        _ => None,
    }
}

// Tauri 命令留在本模块：`generate_handler!` 是按 `quota::<command>` 路径引用的，
// 命令必须与它的 `__cmd__` 宏一起挂在 `quota` 上（搬进子模块会让引用失效）。

mod codex_launch;

// 启动计划只在额度模块内部使用：`quota::detect` 与 `quota::antigravity` 经 `super::` 取用，
// 因此这里保持私有导入，不对外暴露。
use codex_launch::{canonical_executable, configured_codex_home, resolve_codex_launch_plans};
// 以下四个入口只被「测试 + Unix」下的夹具引用（Unix shell 脚本假可执行文件），
// 与它们的调用点保持同一 cfg，避免在其它平台上变成未使用导入。
#[cfg(all(test, unix))]
use codex_launch::{
    codex_launch_plan_for_candidate, codex_native_package_layout, resolve_codex_launch_plan_from,
    resolve_codex_launch_plans_from,
};

// 私有 app data 文件的原语住在 `crate::private_app_data`（ADR-ARCH-040）。这里只导入
// **本模块子树自己要用**的那几个，外部调用方一律直接写 `crate::private_app_data::…`——
// 转发导出已随调用点迁移删除，不再有第二处入口。
use crate::private_app_data::{
    atomic_replace, atomic_write_private, read_bounded_private_file, read_private_app_data_file,
    remove_persisted_snapshot, remove_private_app_data_file_checked, same_object_identity,
    secure_app_data_root, write_private_app_data_file, SnapshotFailure, ATOMIC_FILE_COUNTER,
};

mod codex_app_server;

// app-server 族的对外入口：`quota::antigravity` 也复用其中的子进程守卫。
use codex_app_server::{
    configure_app_server_command, query_codex_app_server_from_candidates, terminate_process_tree,
    wait_for_child_exit,
};

static QUOTA_COORDINATOR: OnceLock<QuotaCoordinator> = OnceLock::new();

fn quota_coordinator() -> &'static QuotaCoordinator {
    QUOTA_COORDINATOR.get_or_init(QuotaCoordinator::default)
}

#[derive(Default)]
struct QuotaCoordinator {
    state: Mutex<CoordinatorState>,
    completed: Condvar,
}

#[derive(Default)]
struct CoordinatorState {
    roots: HashMap<PathBuf, RootCacheState>,
    generation: u64,
}

#[derive(Default)]
struct RootCacheState {
    in_flight: bool,
    recent: Option<CachedEnvelope>,
    last_good: Option<CachedEnvelope>,
}

struct CachedEnvelope {
    envelope: QuotaProviderEnvelope,
    stored_at: Instant,
}

impl QuotaCoordinator {
    fn refresh_root(&self, root: PathBuf) -> QuotaProviderEnvelope {
        let scan_root = root.clone();
        self.refresh_envelope_with(root, move || {
            let app_server = query_codex_app_server_from_candidates(
                resolve_codex_launch_plans(),
                APP_SERVER_TIMEOUT,
            );
            match app_server {
                Ok(observation) => Ok(codex_envelope_from_app_server(observation, Utc::now())),
                Err(app_server_failure) => {
                    let scan_started_at = Utc::now();
                    match scan_latest_rate_limit_event(
                        &scan_root,
                        scan_started_at,
                        DEFAULT_SCAN_LIMITS,
                    ) {
                        Ok(event) => Ok(codex_envelope_from_event(event, Utc::now())),
                        Err(_) => Err(app_server_failure.into_scan_failure()),
                    }
                }
            }
        })
    }

    #[cfg(test)]
    fn refresh_with<F>(&self, root: PathBuf, scan: F) -> QuotaProviderEnvelope
    where
        F: FnOnce() -> Result<NormalizedEvent, ScanFailure>,
    {
        self.refresh_envelope_with(root, move || {
            scan().map(|event| codex_envelope_from_event(event, Utc::now()))
        })
    }

    fn refresh_envelope_with<F>(&self, root: PathBuf, refresh: F) -> QuotaProviderEnvelope
    where
        F: FnOnce() -> Result<QuotaProviderEnvelope, ScanFailure>,
    {
        let claimed_generation;
        let mut state = self.lock_state();
        let request_generation = state.generation;
        loop {
            if state.generation != request_generation {
                return codex_authorization_required();
            }
            let now = Instant::now();
            let root_state = state.roots.entry(root.clone()).or_default();
            if root_state.recent.as_ref().is_some_and(|cached| {
                now.saturating_duration_since(cached.stored_at) <= RECENT_RESULT_REUSE
            }) {
                return root_state
                    .recent
                    .as_ref()
                    .map(|cached| cached.envelope.clone())
                    .unwrap_or_else(|| codex_error("provider_cache_unavailable"));
            }
            root_state.recent = None;

            if !root_state.in_flight {
                root_state.in_flight = true;
                claimed_generation = request_generation;
                break;
            }
            state = self.wait_for_completion(state);
        }
        drop(state);

        let refresh_result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(refresh))
            .unwrap_or(Err(ScanFailure::ProviderWorkerFailed));
        let fetched_at = Utc::now();
        let stored_at = Instant::now();

        let mut state = self.lock_state();
        if state.generation != claimed_generation {
            self.completed.notify_all();
            return codex_authorization_required();
        }

        let root_state = state.roots.entry(root).or_default();
        if root_state.last_good.as_ref().is_some_and(|cached| {
            stored_at.saturating_duration_since(cached.stored_at) > LAST_GOOD_RETENTION
        }) {
            root_state.last_good = None;
        }

        let envelope = match refresh_result {
            Ok(envelope) => {
                root_state.last_good = Some(CachedEnvelope {
                    envelope: envelope.clone(),
                    stored_at,
                });
                envelope
            }
            Err(failure) => root_state
                .last_good
                .as_ref()
                .map(|cached| {
                    stale_from_last_good(&cached.envelope, failure.reason_code(), fetched_at)
                })
                .unwrap_or_else(|| codex_error(failure.reason_code())),
        };

        root_state.recent = Some(CachedEnvelope {
            envelope: envelope.clone(),
            stored_at,
        });
        root_state.in_flight = false;
        drop(state);
        self.completed.notify_all();
        envelope
    }

    fn failure_for_root(
        &self,
        root: &Path,
        failure: ScanFailure,
        fetched_at: DateTime<Utc>,
    ) -> QuotaProviderEnvelope {
        let now = Instant::now();
        let state = self.lock_state();
        state
            .roots
            .get(root)
            .and_then(|root_state| root_state.last_good.as_ref())
            .filter(|cached| now.saturating_duration_since(cached.stored_at) <= LAST_GOOD_RETENTION)
            .map(|cached| stale_from_last_good(&cached.envelope, failure.reason_code(), fetched_at))
            .unwrap_or_else(|| codex_error(failure.reason_code()))
    }

    fn clear(&self) {
        let mut state = self.lock_state();
        state.generation = state.generation.wrapping_add(1);
        state.roots.clear();
        drop(state);
        self.completed.notify_all();
    }

    fn lock_state(&self) -> MutexGuard<'_, CoordinatorState> {
        poisoned_lock::lock(&self.state)
    }

    fn wait_for_completion<'a>(
        &self,
        state: MutexGuard<'a, CoordinatorState>,
    ) -> MutexGuard<'a, CoordinatorState> {
        match self.completed.wait(state) {
            Ok(state) => state,
            Err(poisoned) => poisoned.into_inner(),
        }
    }
}

mod envelopes;

// 信封构造与归一化现在住在 `quota/envelopes.rs`。
#[allow(unused_imports)]
use envelopes::*;

fn format_timestamp(timestamp: DateTime<Utc>) -> String {
    timestamp.to_rfc3339_opts(SecondsFormat::Millis, true)
}

mod claude;
mod claude_cli;
mod custom_response;

// Claude 族现在住在 `quota/claude.rs`。本模块内部（含本文件庞大的测试模块）大量引用其中的
// 私有细节，用 glob 引入；对外只转发真正跨模块使用的入口，见下方 `pub(crate) use`。
#[allow(unused_imports)]
use claude::*;
#[allow(unused_imports)] // 这些入口被 detect/antigravity/quota_sync/commands/lib 使用
pub(crate) use claude::{
    capture_fallback_cli_provider_output, claude_cli_candidate_paths,
    claude_local_envelope_may_replace_remote, merge_claude_provider_envelopes,
    resolve_fallback_cli_executables, sanitize_fallback_cli_identifier,
    sanitize_fallback_cli_label, FallbackCliFailure,
};
// statusline 子命令从 `main.rs` 直接调用，因此这一项必须真正公开。
#[allow(unused_imports)]
pub use claude::run_claude_statusline_helper;

mod persisted_envelope;

// last-good 持久化族现在住在 `quota/persisted_envelope.rs`。
#[allow(unused_imports)]
use persisted_envelope::*;

mod codex_sessions;

#[cfg(test)]
#[allow(dead_code)]
pub fn codex_envelope_from_root_for_test(
    root: &Path,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    codex_envelope_from_root_at_for_test(root, fetched_at, fetched_at)
}

#[cfg(test)]
#[allow(dead_code)]
pub fn codex_envelope_from_root_at_for_test(
    root: &Path,
    scan_started_at: DateTime<Utc>,
    fetched_at: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    match scan_latest_rate_limit_event(root, scan_started_at, DEFAULT_SCAN_LIMITS) {
        Ok(event) => codex_envelope_from_event(event, fetched_at),
        Err(failure) => codex_error(failure.reason_code()),
    }
}

#[cfg(test)]
#[allow(dead_code)]
pub fn codex_envelope_with_scan_limits_for_test(
    root: &Path,
    scan_started_at: DateTime<Utc>,
    max_session_files: usize,
    max_directory_entries: usize,
    max_total_read_bytes: usize,
) -> QuotaProviderEnvelope {
    let limits = ScanLimits {
        max_session_files,
        max_directory_entries,
        max_total_read_bytes,
        ..DEFAULT_SCAN_LIMITS
    };
    match scan_latest_rate_limit_event(root, scan_started_at, limits) {
        Ok(event) => codex_envelope_from_event(event, scan_started_at),
        Err(failure) => codex_error(failure.reason_code()),
    }
}

#[cfg(test)]
#[allow(dead_code)]
pub fn disabled_provider_envelopes_for_test() -> Vec<QuotaProviderEnvelope> {
    vec![
        codex_authorization_required(),
        claude_unsupported(),
        antigravity_authorization_required(),
    ]
}

// Codex 会话扫描族现在住在 `quota/codex_sessions.rs`；本文件与其测试模块大量引用其中细节。
#[allow(unused_imports)]
use codex_sessions::*;
#[cfg(test)]
mod tests;
