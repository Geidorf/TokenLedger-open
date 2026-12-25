//! 内置本机来源（Codex、Claude、Antigravity）的一张表。
//!
//! 授权判断、last-good 文件、撤权清理、陈旧快照的动作都按这张表取，不再各处重写一遍分支。
//! 怎么读取各来源互不相同，仍由各自的适配模块负责，本文件只写调用顺序。
//! 新增一个来源：适配模块、设置项，以及这里的一个开关、一行描述与一次读取。

use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};

use super::antigravity::{
    antigravity_authorization_required, antigravity_envelope, antigravity_error_code,
    clear_antigravity_probe_cache,
};
use super::claude::{
    claude_authorization_required, claude_envelope_from_app_data, claude_native_envelope,
    claude_native_error, claude_stale_action, clear_claude_native_probe_cache,
    merge_claude_provider_envelopes,
};
use super::claude_usage_text::ClaudeNativeFailure;
use super::codex_common::ScanFailure;
use super::envelopes::{codex_authorization_required, codex_error};
use super::persisted_envelope::{finalize_with_persisted_last_good, read_persisted_last_good};
use super::types::{QuotaAction, QuotaProviderEnvelope};
use super::{
    mark_expired, persistence_guard, quota_coordinator, remove_persisted_snapshot,
    ANTIGRAVITY_LAST_GOOD_FILE, ANTIGRAVITY_PROVIDER_ID, CLAUDE_LAST_GOOD_FILE, CLAUDE_PROVIDER_ID,
    CLAUDE_STATUSLINE_FILE, CODEX_LAST_GOOD_FILE, CODEX_PROVIDER_ID,
};
use crate::settings::AppSettings;

/// 设置里与内置本机来源有关的开关。
#[derive(Clone, Copy)]
pub(super) struct LocalQuotaSwitches {
    codex: bool,
    claude_statusline: bool,
    claude_native: bool,
    antigravity: bool,
    antigravity_fallback_cli: bool,
}

impl LocalQuotaSwitches {
    pub(super) fn from_settings(settings: &AppSettings) -> Self {
        Self {
            codex: settings.quota_codex_local_enabled,
            claude_statusline: settings.quota_claude_statusline_enabled,
            claude_native: settings.quota_claude_fallback_cli_enabled,
            antigravity: settings.quota_antigravity_local_enabled,
            antigravity_fallback_cli: settings.quota_antigravity_fallback_cli_enabled,
        }
    }
}

pub(super) struct LocalProvider {
    pub(super) id: &'static str,
    /// 提醒与托盘里的短名；信封自带的 `display_name` 是契约字段，两者不同。
    pub(super) short_name: &'static str,
    pub(super) last_good_file: &'static str,
    pub(super) enabled: fn(&LocalQuotaSwitches) -> bool,
    /// 清掉已撤权部分的内存缓存与原始快照；last-good 文件由调用方统一删除。
    clear_revoked: fn(&Path, &LocalQuotaSwitches),
    authorization_required: fn() -> QuotaProviderEnvelope,
    /// 不刷新来源，只读它已经写在本机的观测；调用方先确认已授权。
    pub(super) read_saved:
        fn(&Path, &LocalQuotaSwitches, DateTime<Utc>) -> Option<QuotaProviderEnvelope>,
    pub(super) stale_action: fn(&str) -> Option<QuotaAction>,
}

impl LocalProvider {
    fn read_last_good(
        &self,
        app_data_dir: &Path,
        now: DateTime<Utc>,
    ) -> Option<QuotaProviderEnvelope> {
        read_persisted_last_good(app_data_dir, self.last_good_file, self.id, now).ok()
    }

    pub(super) fn finalize(
        &self,
        app_data_dir: &Path,
        envelope: QuotaProviderEnvelope,
        now: DateTime<Utc>,
    ) -> QuotaProviderEnvelope {
        finalize_with_persisted_last_good(
            app_data_dir,
            self.last_good_file,
            self.id,
            envelope,
            self.stale_action,
            now,
        )
    }
}

static CODEX: LocalProvider = LocalProvider {
    id: CODEX_PROVIDER_ID,
    short_name: "Codex",
    last_good_file: CODEX_LAST_GOOD_FILE,
    enabled: |switches| switches.codex,
    clear_revoked: |_, switches| {
        if !switches.codex {
            quota_coordinator().clear();
        }
    },
    authorization_required: codex_authorization_required,
    read_saved: |dir, _, now| CODEX.read_last_good(dir, now),
    stale_action: |reason_code| codex_error(reason_code).action,
};

pub(super) static CLAUDE: LocalProvider = LocalProvider {
    id: CLAUDE_PROVIDER_ID,
    short_name: "Claude",
    last_good_file: CLAUDE_LAST_GOOD_FILE,
    enabled: |switches| switches.claude_statusline || switches.claude_native,
    clear_revoked: |app_data_dir, switches| {
        if !switches.claude_statusline {
            remove_persisted_snapshot(app_data_dir, CLAUDE_STATUSLINE_FILE);
        }
        if !switches.claude_native {
            clear_claude_native_probe_cache();
        }
    },
    authorization_required: claude_authorization_required,
    read_saved: read_saved_claude,
    stale_action: claude_stale_action,
};

pub(super) static ANTIGRAVITY: LocalProvider = LocalProvider {
    id: ANTIGRAVITY_PROVIDER_ID,
    short_name: "Antigravity",
    last_good_file: ANTIGRAVITY_LAST_GOOD_FILE,
    enabled: |switches| switches.antigravity,
    clear_revoked: |_, switches| {
        // 只关掉兜底时内置读取仍可用，但缓存里可能是兜底结果，下次从头读。
        if !switches.antigravity || !switches.antigravity_fallback_cli {
            clear_antigravity_probe_cache();
        }
    },
    authorization_required: antigravity_authorization_required,
    read_saved: |dir, _, now| ANTIGRAVITY.read_last_good(dir, now),
    stale_action: |reason_code| antigravity_error_code(reason_code).action,
};

/// 状态栏脚本每次都把最新读数写进自己的文件，而 last-good 只在桌面端读额度时才更新，所以两份都看，
/// 逐窗口用与桌面端相同的规则取较新的。状态栏来源没有授权时，它的文件即使还在也不读。
fn read_saved_claude(
    app_data_dir: &Path,
    switches: &LocalQuotaSwitches,
    now: DateTime<Utc>,
) -> Option<QuotaProviderEnvelope> {
    let last_good = CLAUDE.read_last_good(app_data_dir, now);
    if !switches.claude_statusline {
        return last_good;
    }
    let mut saved: Vec<_> = last_good.into_iter().collect();
    saved.push(claude_envelope_from_app_data(app_data_dir, now));
    // 先按现在的时间标出过期，再比较：落盘的「正常」是当时的状态。
    for envelope in &mut saved {
        mark_expired(envelope, now);
    }
    merge_claude_provider_envelopes(&saved)
}

/// 顺序就是看板与同步里的来源顺序。
pub(super) static LOCAL_PROVIDERS: [&LocalProvider; 3] = [&CODEX, &CLAUDE, &ANTIGRAVITY];

pub(super) fn local_provider(provider_id: &str) -> Option<&'static LocalProvider> {
    LOCAL_PROVIDERS
        .into_iter()
        .find(|provider| provider.id == provider_id)
}

/// 采集方式与厂商的说法，不是账号名。
const TECHNICAL_SUFFIXES: [&str; 6] = [
    "account usage",
    "local usage",
    "consumer usage",
    "openai codex",
    "anthropic claude",
    "google antigravity",
];

fn is_name_separator(ch: char) -> bool {
    ch.is_whitespace() || matches!(ch, '·' | ':' | '-' | '—')
}

/// 信封名里用来分辨账号的那一段：「Codex Team A」→「Team A」，「Codex account usage」→ `None`；
/// 没以来源名开头的，整段都算。与看板 `quotaAccountSuffix`、安卓 `resolveDisplayLabel` 同一规则，
/// 用例在 `fixtures/quota-display-v1/cases.json` 的 `accountSuffixes`。
pub(super) fn account_suffix(provider: &QuotaProviderEnvelope) -> Option<&str> {
    let short_name = local_provider(&provider.provider_id)?.short_name;
    let raw = provider.display_name.trim();
    let named = raw
        .get(..short_name.len())
        .filter(|head| head.eq_ignore_ascii_case(short_name))
        .map(|_| &raw[short_name.len()..])
        .filter(|rest| rest.is_empty() || rest.starts_with(is_name_separator));
    let suffix = named.map_or(raw, |rest| rest.trim_start_matches(is_name_separator));
    let normalized = suffix
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let technical = TECHNICAL_SUFFIXES.contains(&normalized.as_str())
        || (provider.provider_id == CLAUDE_PROVIDER_ID && normalized == "code");
    (!suffix.is_empty() && !technical).then_some(suffix)
}

/// 该来源是否被用户授权；不是内置本机来源时返回 `None`。
pub(crate) fn local_provider_enabled(provider_id: &str, settings: &AppSettings) -> Option<bool> {
    local_provider(provider_id)
        .map(|provider| (provider.enabled)(&LocalQuotaSwitches::from_settings(settings)))
}

/// 清掉设置里已关闭的来源留在本机的数据。
pub(crate) fn clear_disabled_provider_data(app_data_dir: &Path, settings: &AppSettings) {
    clear_disabled(app_data_dir, &LocalQuotaSwitches::from_settings(settings));
}

pub(super) fn clear_disabled(app_data_dir: &Path, switches: &LocalQuotaSwitches) {
    let _persistence = persistence_guard();
    for provider in LOCAL_PROVIDERS {
        (provider.clear_revoked)(app_data_dir, switches);
        if !(provider.enabled)(switches) {
            remove_persisted_snapshot(app_data_dir, provider.last_good_file);
        }
    }
}

/// 读取期间授权可能已被撤回：再清一次，并把已读到的结果换成「需要授权」。
pub(super) fn enforce_current_authorization(
    app_data_dir: &Path,
    switches: &LocalQuotaSwitches,
    providers: &mut [QuotaProviderEnvelope],
) {
    clear_disabled(app_data_dir, switches);
    for envelope in providers {
        if let Some(provider) = local_provider(&envelope.provider_id) {
            if !(provider.enabled)(switches) {
                *envelope = (provider.authorization_required)();
            }
        }
    }
}

pub(super) async fn provider_envelopes(
    switches: LocalQuotaSwitches,
    app_data_dir: PathBuf,
) -> Vec<QuotaProviderEnvelope> {
    clear_disabled(&app_data_dir, &switches);
    vec![
        read_codex(&switches, &app_data_dir).await,
        read_claude(&switches, &app_data_dir).await,
        read_antigravity(&switches, &app_data_dir).await,
    ]
}

async fn read_codex(switches: &LocalQuotaSwitches, app_data_dir: &Path) -> QuotaProviderEnvelope {
    if !(CODEX.enabled)(switches) {
        return (CODEX.authorization_required)();
    }
    let Some(root) = crate::codex_home::codex_home() else {
        return codex_error("source_not_found");
    };
    let fallback_root = root.clone();
    let app_data_for_worker = app_data_dir.to_path_buf();
    let read = tauri::async_runtime::spawn_blocking(move || {
        let envelope = quota_coordinator().refresh_root(root);
        CODEX.finalize(&app_data_for_worker, envelope, Utc::now())
    })
    .await;
    read.unwrap_or_else(|_| {
        let now = Utc::now();
        let envelope = quota_coordinator().failure_for_root(
            &fallback_root,
            ScanFailure::ProviderWorkerFailed,
            now,
        );
        CODEX.finalize(app_data_dir, envelope, now)
    })
}

async fn read_claude(switches: &LocalQuotaSwitches, app_data_dir: &Path) -> QuotaProviderEnvelope {
    if !(CLAUDE.enabled)(switches) {
        return (CLAUDE.authorization_required)();
    }
    let fetched_at = Utc::now();
    let envelope = if switches.claude_native {
        let app_data_for_worker = app_data_dir.to_path_buf();
        let native = tauri::async_runtime::spawn_blocking(move || {
            claude_native_envelope(&app_data_for_worker, fetched_at)
        })
        .await
        .unwrap_or_else(|_| claude_native_error(ClaudeNativeFailure::UsageUnavailable));
        if switches.claude_statusline {
            let statusline = claude_envelope_from_app_data(app_data_dir, fetched_at);
            combine_claude_sources(native, statusline)
        } else {
            native
        }
    } else {
        claude_envelope_from_app_data(app_data_dir, fetched_at)
    };
    CLAUDE.finalize(app_data_dir, envelope, fetched_at)
}

/// 内置读取失败时窗口只来自 status line，失败原因要跟着留下来，交给 `finalize` 决定显示哪份旧值。
pub(super) fn combine_claude_sources(
    native: QuotaProviderEnvelope,
    statusline: QuotaProviderEnvelope,
) -> QuotaProviderEnvelope {
    let failure = native
        .windows
        .is_empty()
        .then(|| (native.reason_code.clone(), native.action.clone()));
    let Some(mut merged) = merge_claude_provider_envelopes(&[native.clone(), statusline]) else {
        return native;
    };
    if let Some((reason_code, action)) = failure {
        merged.reason_code = reason_code;
        merged.action = action;
    }
    merged
}

async fn read_antigravity(
    switches: &LocalQuotaSwitches,
    app_data_dir: &Path,
) -> QuotaProviderEnvelope {
    if !(ANTIGRAVITY.enabled)(switches) {
        return (ANTIGRAVITY.authorization_required)();
    }
    let fetched_at = Utc::now();
    let envelope =
        antigravity_envelope(app_data_dir, fetched_at, switches.antigravity_fallback_cli).await;
    ANTIGRAVITY.finalize(app_data_dir, envelope, fetched_at)
}
