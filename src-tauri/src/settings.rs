use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};

use serde::{Deserialize, Serialize};

use crate::app_paths::AppContext;

/// 订阅设置的存储模型与校验（T10.188）。文件在 `cost_profile/` 目录、命令在
/// `crate::cost_profile`；在这里声明，是因为 `tests/quota_parser.rs` 按路径单独编译本文件，
/// 那个测试 crate 里没有 `crate::cost_profile`。
#[path = "cost_profile/model.rs"]
pub(crate) mod cost_model;

const SETTINGS_FILE: &str = "app_settings.json";
const SETTINGS_LOCK_FILE: &str = "app_settings.lock.sqlite3";
const SETTINGS_LOCK_TIMEOUT_MILLIS: u64 = 2_000;
pub const WALLPAPER_CONSENT_VERSION: u32 = 1;
static SETTINGS_FILE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CustomQuotaEndpointConfig {
    pub id: String,
    pub display_name: String,
    pub url: String,
    pub enabled: bool,
    /// Non-secret metadata used to render settings without reading the API
    /// key. A missing value means this installation predates the metadata
    /// field and will be checked only during an explicit action.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key_configured: Option<bool>,
}

fn settings_file_lock() -> MutexGuard<'static, ()> {
    SETTINGS_FILE_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn with_settings_cross_process_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    // 加锁流程与另外两把状态锁共用 `cross_process_lock`：加固只有一份。
    crate::cross_process_lock::with_cross_process_lock(
        app,
        crate::cross_process_lock::CrossProcessLockSpec {
            file_name: SETTINGS_LOCK_FILE,
            table: "settings_lock",
            timeout_millis: SETTINGS_LOCK_TIMEOUT_MILLIS,
            acquire_error: "Unable to acquire settings persistence lock.",
            release_error: "Unable to release settings persistence lock.",
        },
        action,
    )
}

fn with_settings_write_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    // Lock order is managed AppSettings state (when a caller has it), then the
    // process mutex, then this short cross-process SQLite lock. The action may
    // only perform settings file I/O; it must never acquire quota/pending locks
    // or perform network work while the SQLite transaction is open.
    let _guard = settings_file_lock();
    with_settings_cross_process_lock(app, action)
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AppSettings {
    /// Local log scan interval (seconds).
    pub scan_interval_secs: u64,
    /// Extra Codex homes or session directories to scan, in addition to the
    /// built-in locations. Entries may use `~` and `%NAME%` placeholders.
    #[serde(default)]
    pub codex_extra_dirs: Vec<String>,
    /// Internal one-time migration marker for background scan policy defaults.
    #[serde(default)]
    pub scan_policy_version: u32,
    /// Desktop wallpaper refresh interval (seconds).
    pub desktop_interval_secs: u64,
    /// Lock-screen wallpaper refresh interval (seconds).
    pub lockscreen_interval_secs: u64,
    /// Whether the desktop wallpaper is auto-updated.
    pub wallpaper_desktop_enabled: bool,
    /// Whether the lock-screen wallpaper is auto-updated.
    pub wallpaper_lockscreen_enabled: bool,
    /// Explicit authorization generation for automatic system wallpaper
    /// writes. Settings written before M10 deserialize to 0 and are therefore
    /// inert until the user confirms or rejects the historical choices.
    #[serde(default)]
    pub wallpaper_consent_version: u32,
    /// Launch on system startup.
    pub autostart_enabled: bool,
    /// Start hidden to the tray instead of showing the window.
    pub start_minimized: bool,
    /// Show the compact desktop widget window when the app starts. It is a
    /// user-visible side effect, so it defaults to off (ADR-015).
    #[serde(default)]
    pub widget_open_at_startup: bool,
    /// 在 macOS 菜单栏图标旁显示今日预估费用（T10.154 D69）。悬停提示始终
    /// 带着这份摘要；只有常驻的菜单栏标题需要用户开启。
    #[serde(default)]
    pub tray_text_enabled: bool,
    /// 托盘文字显示哪一项：`cost` 今日预估费用（默认）、`quota` 最紧额度的可用百分比。
    /// macOS 写在菜单栏图标旁；Windows / Linux 托盘没有标题位，改把它画成图标本身。
    #[serde(default = "default_tray_text_metric")]
    pub tray_text_metric: String,
    /// 托盘面板的快捷开关：暂停后台定时扫描（手动刷新照常）。只经
    /// `update_background_pause` 写入，通用 `save_settings` 不合并它。
    #[serde(default)]
    pub background_scan_paused: bool,
    /// 托盘面板的快捷开关：暂停后台云端同步（扫描后的用量同步与额度快照同步；手动同步照常）。
    /// 只经 `update_background_pause` 写入，通用 `save_settings` 不合并它。
    #[serde(default)]
    pub background_sync_paused: bool,
    /// Show the tray widget while the pointer hovers the tray icon and hide it
    /// again once the pointer has left both the icon and the widget; a click
    /// pins it instead (T10.110). Default on: this is the status-bar popover
    /// behaviour users expect, and the transient window never takes focus.
    #[serde(default = "default_tray_hover_widget_enabled")]
    pub tray_hover_widget_enabled: bool,
    /// 指针要在托盘图标上停留多少毫秒才弹出托盘挂件；取值与上限见
    /// `DEFAULT_TRAY_HOVER_DELAY_MS` / `TRAY_HOVER_DELAY_MAX_MS`。
    #[serde(default = "default_tray_hover_delay_ms")]
    pub tray_hover_delay_ms: u64,
    /// Keep a second widget window on the desktop layer (below normal windows,
    /// above the wallpaper). A visible side effect, so it defaults to off.
    #[serde(default)]
    pub desktop_widget_enabled: bool,
    /// Publish the live routing scene to the cloud for the Android live
    /// wallpaper (routing-snapshot-v1). Uploads data, so it defaults to off.
    #[serde(default)]
    pub routing_publish_enabled: bool,
    /// Independent, opt-in uploads of daily usage aggregates.
    #[serde(default)]
    pub usage_dimension_sessions_enabled: bool,
    #[serde(default)]
    pub usage_dimension_providers_enabled: bool,
    #[serde(default)]
    pub usage_dimension_context_enabled: bool,
    /// Last desktop-widget position in physical pixels; None = bottom-right
    /// corner of the primary work area.
    #[serde(default)]
    pub desktop_widget_position: Option<(i32, i32)>,
    /// Per-surface widget content configuration (T10.124). The tray popover
    /// and the desktop widget render the same view but serve different jobs
    /// (deliberate glance vs. ambient), so each keeps its own layout, theme,
    /// default range and pinned quota provider — mirroring the Android
    /// per-instance `WidgetConfig`. Unknown strings fall back to the default
    /// in `sanitized`, so a settings file written by a newer build never
    /// leaves an older one rendering nothing.
    #[serde(default = "default_popover_layout")]
    pub widget_popover_layout: String,
    #[serde(default = "default_widget_theme")]
    pub widget_popover_theme: String,
    #[serde(default = "default_widget_range")]
    pub widget_popover_range: String,
    /// None = pick the tightest readable window across every source.
    #[serde(default)]
    pub widget_popover_provider: Option<String>,
    #[serde(default = "default_widget_layout")]
    pub widget_desktop_layout: String,
    #[serde(default = "default_widget_theme")]
    pub widget_desktop_theme: String,
    #[serde(default = "default_widget_range")]
    pub widget_desktop_range: String,
    #[serde(default)]
    pub widget_desktop_provider: Option<String>,
    /// Whether to use cloud aggregated stats to render wallpaper.
    pub wallpaper_use_cloud: bool,
    /// Device filter applied when rendering wallpaper from cloud stats.
    #[serde(default = "default_wallpaper_device_filter")]
    pub wallpaper_device_filter: String,
    /// Whether to use dynamic background (Webview overlay) on macOS instead of static image wallpaper.
    #[serde(default = "default_wallpaper_dynamic_bg_enabled")]
    pub wallpaper_dynamic_bg_enabled: bool,
    /// Allow the local Codex quota provider. It prefers the stable app-server
    /// protocol and may fall back to a constrained experimental JSONL reader.
    #[serde(default)]
    pub quota_codex_local_enabled: bool,
    /// 「读取 Claude 额度」总开关（U-107）。status line 来源恒随它开关；实验来源
    /// `quota_claude_codexbar_enabled` 只有它为真时才参与。旧设置文件没有这个键时，
    /// 按两个旧开关迁移（`migrate_legacy_claude_quota_toggle`）。
    #[serde(default)]
    pub quota_claude_enabled: bool,
    /// Allow reading the normalized snapshot written by the explicit Claude
    /// Code status-line integration. The helper never persists the full
    /// status-line payload.
    #[serde(default)]
    pub quota_claude_statusline_enabled: bool,
    /// Allow TokenLedger's built-in Claude consumer quota reader to run the
    /// locally installed Claude agent in a bounded PTY and parse `/usage`.
    /// The field retains its historical name so existing settings migrate;
    /// an installed CodexBar CLI is used only as an optional fallback.
    #[serde(default)]
    pub quota_claude_codexbar_enabled: bool,
    /// Allow the built-in Antigravity local provider. It probes only an
    /// explicitly enabled, same-device Antigravity app/agy loopback service.
    #[serde(default)]
    pub quota_antigravity_local_enabled: bool,
    /// Allow an installed CodexBar CLI as a fallback when the built-in
    /// Antigravity local probe cannot produce a validated quota snapshot.
    #[serde(default)]
    pub quota_antigravity_codexbar_enabled: bool,
    /// User-configured company quota endpoints. API keys are deliberately not
    /// serialized here; they live in the operating-system credential store.
    #[serde(default)]
    pub quota_custom_endpoints: Vec<CustomQuotaEndpointConfig>,
    /// Allow the validated quota envelope projection to be synchronized to
    /// the authenticated user's cloud account. This is deliberately separate
    /// from each local Provider authorization and defaults to disabled.
    #[serde(default)]
    pub quota_snapshot_sync_enabled: bool,
    /// 订阅设置（T10.188，契约 docs/contracts/cost-profile-local-v1.md）。这四个
    /// `cost_*` 字段只经 `cost_profile` 的专用命令按 revision 条件写入；通用
    /// `save_settings` 不合并它们，陈旧的设置页状态因此覆盖不了订阅设置。读取宽松：
    /// 任何一项不合法只丢这一项并记条数，绝不让整份设置文件解析失败。
    #[serde(default, deserialize_with = "cost_model::deserialize_stored_plans")]
    pub cost_subscription_plans: Vec<cost_model::CostSubscriptionPlan>,
    /// 标为按量付费的工具；不在其中的工具即「未设置」，不默认视为按量。
    #[serde(
        default,
        deserialize_with = "cost_model::deserialize_stored_billing_modes"
    )]
    pub cost_tool_billing_modes: BTreeMap<String, cost_model::CostBillingMode>,
    /// 1 美元 = x 元，默认 7.2；`None` 表示文件里的值无法识别，人民币换算不可得。
    #[serde(
        default = "cost_model::default_cny_per_usd",
        deserialize_with = "cost_model::deserialize_stored_cny_per_usd"
    )]
    pub cost_cny_per_usd: Option<f64>,
    /// 订阅设置的版本号：每次成功保存（含「删除全部订阅设置」）加一。
    #[serde(default, deserialize_with = "cost_model::deserialize_stored_revision")]
    pub cost_profile_revision: u64,
    /// 模型接入总开关（U-112）：供应商、Agent、网关、路由四个入口与本地网关监听。
    /// 只经 `update_model_access_enabled` 写入，通用 `save_settings` 不合并它。
    #[serde(default)]
    pub model_access_enabled: bool,
    /// 一次性迁移标记：0 表示旧设置文件还没按升级前的使用情况决定上面的开关。
    #[serde(default)]
    pub model_access_version: u32,
    /// 一次性迁移标记：0 表示托盘挂件还停在旧默认板式「用量详情」时，要换成新默认「托盘面板」。
    #[serde(default)]
    pub widget_panel_version: u32,
    #[serde(default)]
    pub colorblind_palette: bool,
    #[serde(default = "default_reduced_motion")]
    pub reduced_motion: String,
    #[serde(default = "default_tray_click_action")]
    pub tray_click_action: String,
    #[serde(default = "default_preferred_terminal")]
    pub preferred_terminal: String,
    #[serde(default)]
    pub panel_shortcut: String,
    #[serde(default = "default_quota_display_mode")]
    pub quota_display_mode: String,
    #[serde(default = "default_quota_refresh_policy")]
    pub quota_refresh_policy: String,
    #[serde(default = "default_display_currency")]
    pub display_currency: String,
    #[serde(default = "default_number_unit_style")]
    pub number_unit_style: String,
    #[serde(default)]
    pub day_rollover_hour: u8,
    #[serde(default)]
    pub disabled_scan_tools: Vec<String>,
    #[serde(default)]
    pub known_scan_tools: Vec<String>,
    #[serde(default = "default_scan_auto_enable_new_agents")]
    pub scan_auto_enable_new_agents: bool,
    #[serde(default)]
    pub peer_data_dir: Option<String>,
    #[serde(default = "default_peer_auto_import_enabled")]
    pub peer_auto_import_enabled: bool,
    #[serde(default = "default_gateway_port")]
    pub gateway_port: u16,
    #[serde(default = "default_gateway_quit_protection")]
    pub gateway_quit_protection: String,
    #[serde(default)]
    pub gateway_paused: bool,
}

pub const WIDGET_PANEL_VERSION: u32 = 1;

pub const MODEL_ACCESS_VERSION: u32 = 1;

fn default_wallpaper_device_filter() -> String {
    "all_cloud".to_string()
}

fn default_wallpaper_dynamic_bg_enabled() -> bool {
    true
}

fn default_tray_hover_widget_enabled() -> bool {
    true
}

/// 指针要在托盘图标上停留这么久才弹出托盘挂件（T10.125）。托盘图标只有十几像素宽，
/// 去点旁边的图标、去右下角看时间都会从它上面扫过；没有停留判定就变成"路过即弹出"。
/// 0 表示恢复旧的"立即弹出"。
pub const DEFAULT_TRAY_HOVER_DELAY_MS: u64 = 450;
/// 停留时长的上限：再长就不像"悬停查看"而像没反应，越界一律夹回。
pub const TRAY_HOVER_DELAY_MAX_MS: u64 = 2000;

fn default_tray_hover_delay_ms() -> u64 {
    DEFAULT_TRAY_HOVER_DELAY_MS
}

/// 挂件板式的闭合取值。前端 `src/utils/widgetConfig.ts` 用同一组字符串；
/// 两端都以「未知即回落到默认」为准，不做静默丢弃。
pub const WIDGET_LAYOUTS: [&str; 6] = ["usage", "combo", "quota", "compact", "routing", "panel"];
/// 托盘挂件的默认板式：额度、今日用量、网关与快捷开关一屏看完。
pub const DEFAULT_POPOVER_LAYOUT: &str = "panel";
pub const TRAY_TEXT_METRICS: [&str; 2] = ["cost", "quota"];
pub const WIDGET_THEMES: [&str; 3] = ["system", "light", "dark"];
pub const WIDGET_RANGES: [&str; 3] = ["today", "week", "month"];
pub const REDUCED_MOTIONS: [&str; 3] = ["system", "on", "off"];
pub const TRAY_CLICK_ACTIONS: [&str; 2] = ["panel", "window"];
pub const PREFERRED_TERMINALS: [&str; 10] = [
    "auto",
    "wt",
    "powershell",
    "cmd",
    "iterm2",
    "terminal",
    "warp",
    "ghostty",
    "kitty",
    "alacritty",
];
pub const QUOTA_DISPLAY_MODES: [&str; 2] = ["remaining", "used"];
pub const QUOTA_REFRESH_POLICIES: [&str; 2] = ["auto", "on_demand"];
pub const DISPLAY_CURRENCIES: [&str; 2] = ["USD", "CNY"];
pub const NUMBER_UNIT_STYLES: [&str; 2] = ["en", "zh"];
pub const GATEWAY_QUIT_PROTECTIONS: [&str; 3] = ["ask", "restore", "keep"];
pub const DEFAULT_GATEWAY_PORT: u16 = 3462;
const SCAN_TOOL_LIST_MAX: usize = 64;
const PEER_DATA_DIR_MAX_LEN: usize = 1024;
const PANEL_SHORTCUT_MAX_BYTES: usize = 64;

fn default_reduced_motion() -> String {
    REDUCED_MOTIONS[0].to_string()
}

fn default_tray_click_action() -> String {
    TRAY_CLICK_ACTIONS[0].to_string()
}

fn default_preferred_terminal() -> String {
    PREFERRED_TERMINALS[0].to_string()
}

fn default_quota_display_mode() -> String {
    QUOTA_DISPLAY_MODES[0].to_string()
}

fn default_quota_refresh_policy() -> String {
    QUOTA_REFRESH_POLICIES[0].to_string()
}

fn default_display_currency() -> String {
    DISPLAY_CURRENCIES[0].to_string()
}

fn default_number_unit_style() -> String {
    NUMBER_UNIT_STYLES[0].to_string()
}

fn default_scan_auto_enable_new_agents() -> bool {
    true
}

fn default_peer_auto_import_enabled() -> bool {
    true
}

fn default_gateway_port() -> u16 {
    DEFAULT_GATEWAY_PORT
}

fn default_gateway_quit_protection() -> String {
    GATEWAY_QUIT_PROTECTIONS[0].to_string()
}

fn default_widget_layout() -> String {
    WIDGET_LAYOUTS[0].to_string()
}

fn default_popover_layout() -> String {
    DEFAULT_POPOVER_LAYOUT.to_string()
}

fn default_tray_text_metric() -> String {
    TRAY_TEXT_METRICS[0].to_string()
}

fn default_widget_theme() -> String {
    WIDGET_THEMES[0].to_string()
}

fn default_widget_range() -> String {
    WIDGET_RANGES[0].to_string()
}

fn sanitize_enum(value: &str, allowed: &[&str], fallback: &str) -> String {
    if allowed.contains(&value) {
        value.to_string()
    } else {
        fallback.to_string()
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        AppSettings {
            scan_interval_secs: 900,
            codex_extra_dirs: Vec::new(),
            scan_policy_version: 1,
            desktop_interval_secs: 60,
            lockscreen_interval_secs: 300,
            wallpaper_desktop_enabled: false,
            wallpaper_lockscreen_enabled: false,
            wallpaper_consent_version: WALLPAPER_CONSENT_VERSION,
            autostart_enabled: false,
            start_minimized: false,
            widget_open_at_startup: false,
            tray_text_enabled: false,
            tray_text_metric: default_tray_text_metric(),
            background_scan_paused: false,
            background_sync_paused: false,
            tray_hover_widget_enabled: true,
            tray_hover_delay_ms: default_tray_hover_delay_ms(),
            desktop_widget_enabled: false,
            routing_publish_enabled: false,
            usage_dimension_sessions_enabled: false,
            usage_dimension_providers_enabled: false,
            usage_dimension_context_enabled: false,
            desktop_widget_position: None,
            widget_popover_layout: default_popover_layout(),
            widget_popover_theme: default_widget_theme(),
            widget_popover_range: default_widget_range(),
            widget_popover_provider: None,
            widget_desktop_layout: default_widget_layout(),
            widget_desktop_theme: default_widget_theme(),
            widget_desktop_range: default_widget_range(),
            widget_desktop_provider: None,
            wallpaper_use_cloud: false,
            wallpaper_device_filter: "all_cloud".to_string(),
            wallpaper_dynamic_bg_enabled: false,
            quota_codex_local_enabled: false,
            quota_claude_enabled: false,
            quota_claude_statusline_enabled: false,
            quota_claude_codexbar_enabled: false,
            quota_antigravity_local_enabled: false,
            quota_antigravity_codexbar_enabled: false,
            quota_custom_endpoints: Vec::new(),
            quota_snapshot_sync_enabled: false,
            cost_subscription_plans: Vec::new(),
            cost_tool_billing_modes: BTreeMap::new(),
            cost_cny_per_usd: cost_model::default_cny_per_usd(),
            cost_profile_revision: 0,
            model_access_enabled: false,
            model_access_version: MODEL_ACCESS_VERSION,
            widget_panel_version: WIDGET_PANEL_VERSION,
            colorblind_palette: false,
            reduced_motion: default_reduced_motion(),
            tray_click_action: default_tray_click_action(),
            preferred_terminal: default_preferred_terminal(),
            panel_shortcut: String::new(),
            quota_display_mode: default_quota_display_mode(),
            quota_refresh_policy: default_quota_refresh_policy(),
            display_currency: default_display_currency(),
            number_unit_style: default_number_unit_style(),
            day_rollover_hour: 0,
            disabled_scan_tools: Vec::new(),
            known_scan_tools: Vec::new(),
            scan_auto_enable_new_agents: default_scan_auto_enable_new_agents(),
            peer_data_dir: None,
            peer_auto_import_enabled: default_peer_auto_import_enabled(),
            gateway_port: default_gateway_port(),
            gateway_quit_protection: default_gateway_quit_protection(),
            gateway_paused: false,
        }
    }
}

impl AppSettings {
    /// Automatic wallpaper work is fail-closed. A legacy settings file may
    /// still carry its old switches so the confirmation UI can accurately
    /// offer to restore them, but native startup/schedulers must ignore them.
    pub fn wallpaper_automation_authorized(&self) -> bool {
        self.wallpaper_consent_version >= WALLPAPER_CONSENT_VERSION
    }

    /// Legacy settings that already have every wallpaper-related switch off
    /// are safe and require no user decision. Advance only those settings to
    /// the current consent generation; any historical opt-in stays paused so
    /// the UI can ask whether it should be restored.
    fn normalize_safe_wallpaper_consent(&mut self) -> bool {
        if self.wallpaper_consent_version < WALLPAPER_CONSENT_VERSION
            && !self.wallpaper_desktop_enabled
            && !self.wallpaper_lockscreen_enabled
            && !self.wallpaper_dynamic_bg_enabled
            && !self.wallpaper_use_cloud
        {
            self.wallpaper_consent_version = WALLPAPER_CONSENT_VERSION;
            return true;
        }
        false
    }

    /// 两个旧 Claude 字段由总开关派生（U-107）：status line 与总开关一致，实验来源
    /// 只能在总开关打开时为真。读取额度的各处仍按旧字段判断，因此只需在这里收敛。
    fn normalize_claude_quota_toggles(&mut self) {
        self.quota_claude_statusline_enabled = self.quota_claude_enabled;
        self.quota_claude_codexbar_enabled &= self.quota_claude_enabled;
    }

    /// Clamp intervals to sane lower bounds so the scheduler can never busy-loop.
    pub fn sanitized(mut self) -> Self {
        self.normalize_claude_quota_toggles();
        // Run this before platform sanitization clears an unsupported
        // lock-screen switch so a historical Windows opt-in still requires a
        // decision when the same settings file is opened elsewhere.
        self.normalize_safe_wallpaper_consent();
        self.scan_interval_secs = self.scan_interval_secs.max(60);
        self.codex_extra_dirs = sanitize_codex_extra_dirs(&self.codex_extra_dirs);
        self.desktop_interval_secs = self.desktop_interval_secs.max(15);
        self.lockscreen_interval_secs = self.lockscreen_interval_secs.max(30);
        if !cfg!(target_os = "windows") {
            self.wallpaper_lockscreen_enabled = false;
        }
        self.tray_hover_delay_ms = self.tray_hover_delay_ms.min(TRAY_HOVER_DELAY_MAX_MS);
        // 挂件配置写进文件的是自由字符串（旧版本、手改文件、未来新增取值都可能出现）。
        // 渲染时再判断就得在四处各写一遍兜底，这里一次性收敛到闭合取值。
        self.widget_popover_layout = sanitize_enum(
            &self.widget_popover_layout,
            &WIDGET_LAYOUTS,
            DEFAULT_POPOVER_LAYOUT,
        );
        self.tray_text_metric = sanitize_enum(
            &self.tray_text_metric,
            &TRAY_TEXT_METRICS,
            TRAY_TEXT_METRICS[0],
        );
        self.widget_desktop_layout = sanitize_enum(
            &self.widget_desktop_layout,
            &WIDGET_LAYOUTS,
            WIDGET_LAYOUTS[0],
        );
        self.widget_popover_theme =
            sanitize_enum(&self.widget_popover_theme, &WIDGET_THEMES, WIDGET_THEMES[0]);
        self.widget_desktop_theme =
            sanitize_enum(&self.widget_desktop_theme, &WIDGET_THEMES, WIDGET_THEMES[0]);
        self.widget_popover_range =
            sanitize_enum(&self.widget_popover_range, &WIDGET_RANGES, WIDGET_RANGES[0]);
        self.widget_desktop_range =
            sanitize_enum(&self.widget_desktop_range, &WIDGET_RANGES, WIDGET_RANGES[0]);
        // 空串等价于"不钉住来源"，避免界面上出现一个永远匹配不到的空 id。
        self.widget_popover_provider = self
            .widget_popover_provider
            .take()
            .filter(|value| !value.trim().is_empty());
        self.widget_desktop_provider = self
            .widget_desktop_provider
            .take()
            .filter(|value| !value.trim().is_empty());
        // 订阅设置：不合法的条目丢弃并只记条数，从不改写成默认值（T10.188）。
        cost_model::sanitize_stored(&mut self);
        self.reduced_motion =
            sanitize_enum(&self.reduced_motion, &REDUCED_MOTIONS, REDUCED_MOTIONS[0]);
        self.tray_click_action = sanitize_enum(
            &self.tray_click_action,
            &TRAY_CLICK_ACTIONS,
            TRAY_CLICK_ACTIONS[0],
        );
        self.preferred_terminal = sanitize_enum(
            &self.preferred_terminal,
            &PREFERRED_TERMINALS,
            PREFERRED_TERMINALS[0],
        );
        self.panel_shortcut = sanitize_panel_shortcut(&self.panel_shortcut);
        self.quota_display_mode = sanitize_enum(
            &self.quota_display_mode,
            &QUOTA_DISPLAY_MODES,
            QUOTA_DISPLAY_MODES[0],
        );
        self.quota_refresh_policy = sanitize_enum(
            &self.quota_refresh_policy,
            &QUOTA_REFRESH_POLICIES,
            QUOTA_REFRESH_POLICIES[0],
        );
        self.display_currency = sanitize_enum(
            &self.display_currency,
            &DISPLAY_CURRENCIES,
            DISPLAY_CURRENCIES[0],
        );
        self.number_unit_style = sanitize_enum(
            &self.number_unit_style,
            &NUMBER_UNIT_STYLES,
            NUMBER_UNIT_STYLES[0],
        );
        self.day_rollover_hour = self.day_rollover_hour.min(6);
        self.disabled_scan_tools = sanitize_scan_tool_list(&self.disabled_scan_tools);
        self.known_scan_tools = sanitize_scan_tool_list(&self.known_scan_tools);
        self.peer_data_dir = sanitize_peer_data_dir(self.peer_data_dir.take());
        if self.gateway_port < 1024 {
            self.gateway_port = DEFAULT_GATEWAY_PORT;
        }
        self.gateway_quit_protection = sanitize_enum(
            &self.gateway_quit_protection,
            &GATEWAY_QUIT_PROTECTIONS,
            GATEWAY_QUIT_PROTECTIONS[0],
        );
        self
    }
}

fn sanitize_panel_shortcut(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || !trimmed.is_ascii()
        || trimmed.len() > PANEL_SHORTCUT_MAX_BYTES
        || trimmed.chars().any(|ch| ch.is_control())
    {
        String::new()
    } else {
        trimmed.to_string()
    }
}

fn sanitize_scan_tool_list(entries: &[String]) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for entry in entries {
        let normalized = entry.trim().to_ascii_lowercase();
        if normalized.is_empty()
            || normalized.len() > 64
            || normalized.contains('\0')
            || kept.iter().any(|existing| existing == &normalized)
        {
            continue;
        }
        kept.push(normalized);
        if kept.len() == SCAN_TOOL_LIST_MAX {
            break;
        }
    }
    kept
}

fn sanitize_peer_data_dir(value: Option<String>) -> Option<String> {
    value.and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty()
            || trimmed.chars().count() > PEER_DATA_DIR_MAX_LEN
            || trimmed.contains('\0')
        {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

const CODEX_EXTRA_DIRS_MAX: usize = 16;
const CODEX_EXTRA_DIR_MAX_LEN: usize = 1024;

/// Trims entries, drops empty, overlong and duplicate ones, and caps the list.
fn sanitize_codex_extra_dirs(entries: &[String]) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for entry in entries {
        let entry = entry.trim();
        if entry.is_empty()
            || entry.len() > CODEX_EXTRA_DIR_MAX_LEN
            || entry.contains('\0')
            || kept.iter().any(|existing| existing == entry)
        {
            continue;
        }
        kept.push(entry.to_string());
        if kept.len() == CODEX_EXTRA_DIRS_MAX {
            break;
        }
    }
    kept
}

fn settings_path(app: &AppContext) -> Result<PathBuf, String> {
    let app_dir = app.app_data_dir();
    fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
    Ok(app_dir.join(SETTINGS_FILE))
}

pub fn load_settings(app: &AppContext) -> AppSettings {
    let _guard = settings_file_lock();
    let (mut settings, claude_migrated) =
        load_settings_raw_with_migration_unlocked(app).unwrap_or_default();
    let mut should_persist = settings.normalize_safe_wallpaper_consent() || claude_migrated;
    if settings.scan_policy_version == 0 {
        // Version 0 covers every settings file written before T5.1c. Only the
        // historical 60-second default is migrated; deliberate custom values
        // remain untouched.
        if settings.scan_interval_secs == 60 {
            settings.scan_interval_secs = 900;
        }
        settings.scan_policy_version = 1;
        should_persist = true;
    }
    if settings.widget_panel_version < WIDGET_PANEL_VERSION {
        // 只替换旧默认值：用户主动选过的其他板式保持不动。
        if settings.widget_popover_layout == WIDGET_LAYOUTS[0] {
            settings.widget_popover_layout = DEFAULT_POPOVER_LAYOUT.to_string();
        }
        settings.widget_panel_version = WIDGET_PANEL_VERSION;
        should_persist = true;
    }
    settings = settings.sanitized();
    if should_persist {
        if let Err(error) =
            with_settings_cross_process_lock(app, || save_settings_file_unlocked(app, &settings))
        {
            log::warn!("failed to persist settings migration: {error}");
        }
    }
    settings
}

fn load_settings_result_unlocked(app: &AppContext) -> Result<AppSettings, String> {
    load_settings_raw_result_unlocked(app).map(AppSettings::sanitized)
}

fn load_settings_raw_result_unlocked(app: &AppContext) -> Result<AppSettings, String> {
    load_settings_raw_with_migration_unlocked(app).map(|(settings, _)| settings)
}

/// 第二个值表示这份文件是迁移前的旧格式，需要写回。
fn load_settings_raw_with_migration_unlocked(
    app: &AppContext,
) -> Result<(AppSettings, bool), String> {
    let path = app.app_data_dir().join(SETTINGS_FILE);
    let content = match fs::read_to_string(path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok((AppSettings::default(), false));
        }
        Err(error) => return Err(error.to_string()),
    };
    parse_settings_with_migration(&content)
}

/// 旧版本只有两个 Claude 开关，任一为真都表示用户授权过 Claude 额度读取。
pub(crate) fn migrate_legacy_claude_quota_toggle(
    statusline_enabled: bool,
    codexbar_enabled: bool,
) -> bool {
    statusline_enabled || codexbar_enabled
}

fn parse_settings_with_migration(content: &str) -> Result<(AppSettings, bool), String> {
    let value = serde_json::from_str::<serde_json::Value>(content).map_err(|e| e.to_string())?;
    let legacy_claude = value
        .as_object()
        .is_some_and(|object| !object.contains_key("quota_claude_enabled"));
    let mut settings =
        serde_json::from_value::<AppSettings>(value).map_err(|error| error.to_string())?;
    if legacy_claude {
        settings.quota_claude_enabled = migrate_legacy_claude_quota_toggle(
            settings.quota_claude_statusline_enabled,
            settings.quota_claude_codexbar_enabled,
        );
    }
    Ok((settings, legacy_claude))
}

pub(crate) fn load_settings_result(app: &AppContext) -> Result<AppSettings, String> {
    let _guard = settings_file_lock();
    load_settings_result_unlocked(app)
}

#[cfg(test)]
pub fn save_settings_file(app: &AppContext, settings: &AppSettings) -> Result<(), String> {
    with_settings_write_lock(app, || save_settings_file_unlocked(app, settings))
}

fn save_settings_file_unlocked(app: &AppContext, settings: &AppSettings) -> Result<(), String> {
    let content = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        SETTINGS_FILE,
        content.as_bytes(),
    )
}

/// Atomically updates the quota sync opt-in from the authoritative on-disk
/// settings value while preserving every unrelated field.
pub(crate) fn update_quota_snapshot_sync_enabled(
    app: &AppContext,
    enabled: bool,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        current.quota_snapshot_sync_enabled = enabled;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// 自启只接受专用操作；在文件锁内保留其他设置的最新值。
pub(crate) fn update_autostart_enabled(
    app: &AppContext,
    enabled: bool,
) -> Result<AppSettings, String> {
    let mut previous = None;
    let result = with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        previous = Some(current.autostart_enabled);
        current.autostart_enabled = enabled;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    });
    match result {
        Ok(settings) => Ok(settings),
        Err(_) => {
            // 原子写后释放持久化锁也可能失败，重新读改写以恢复旧偏好。
            if let Some(previous) = previous.filter(|previous| *previous != enabled) {
                let restore = with_settings_write_lock(app, || {
                    let mut current = load_settings_result_unlocked(app)?;
                    if current.autostart_enabled != previous {
                        current.autostart_enabled = previous;
                        save_settings_file_unlocked(app, &current)?;
                    }
                    Ok(())
                });
                if restore.is_err() {
                    return Err("保存登录启动偏好失败，恢复原偏好也失败，请重读设置后核对。".into());
                }
            }
            Err("保存登录启动偏好失败。".into())
        }
    }
}

pub(crate) fn enable_quota_snapshot_sync(app: &AppContext) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        // A read-only desktop is a supported sync participant: it may have no
        // local Provider authorization and still consume durable snapshots
        // published by another device.
        current.quota_snapshot_sync_enabled = true;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// Replaces only the non-secret custom quota endpoint metadata while
/// preserving every independently coordinated setting field.
pub(crate) fn replace_custom_quota_endpoints(
    app: &AppContext,
    endpoints: Vec<CustomQuotaEndpointConfig>,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        current.quota_custom_endpoints = endpoints;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// 订阅设置（T10.188）的专用读改写，照 `replace_custom_quota_endpoints` 的做法：在设置
/// 写锁内读取磁盘上的权威设置交给 `decide`，revision 比对与校验都在锁内完成；`decide`
/// 给出新值时只替换四个 `cost_*` 字段，其余字段一律保留磁盘上的值，不给出时什么都不写。
/// 失败只报告发生在哪一步：底层错误原文可能引用设置文件内容，不往外传。
pub(crate) fn update_cost_profile<T>(
    app: &AppContext,
    decide: impl FnOnce(&AppSettings) -> (T, Option<cost_model::StoredCostProfile>),
) -> Result<(T, Option<AppSettings>), cost_model::StoreFailure> {
    let mut stage = cost_model::StoreFailure::Lock;
    let result = with_settings_write_lock(app, || {
        stage = cost_model::StoreFailure::Read;
        let mut current = load_settings_result_unlocked(app)?;
        let (outcome, next) = decide(&current);
        let written = match next {
            Some(next) => {
                next.store_into(&mut current);
                stage = cost_model::StoreFailure::Write;
                save_settings_file_unlocked(app, &current)?;
                Some(current)
            }
            None => None,
        };
        stage = cost_model::StoreFailure::Release;
        Ok((outcome, written))
    });
    result.map_err(|_| stage)
}

/// Persists the desktop-widget switch from Rust-side entry points (tray menu,
/// window close) while preserving every unrelated field (T10.110).
pub(crate) fn update_desktop_widget_enabled(
    app: &AppContext,
    enabled: bool,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        current.desktop_widget_enabled = enabled;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// 旧设置文件第一次被读到时决定模型接入开关（U-112）：`was_in_use` 为真（升级前仍有
/// 指向网关且未恢复的 Agent 备份清单）则保持开启，否则关闭；写回标记后不再重判。从没写过
/// 设置文件的旧安装同样要判断，新安装判断结果自然为假。`was_in_use` 在设置锁外执行。
pub(crate) fn migrate_model_access_once(
    app: &AppContext,
    loaded: AppSettings,
    was_in_use: impl FnOnce() -> bool,
) -> AppSettings {
    let file_exists = || settings_path(app).is_ok_and(|path| path.exists());
    if loaded.model_access_version >= MODEL_ACCESS_VERSION && file_exists() {
        return loaded;
    }
    let in_use = was_in_use();
    let result = with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        if current.model_access_version < MODEL_ACCESS_VERSION || !file_exists() {
            current.model_access_enabled = in_use;
            current.model_access_version = MODEL_ACCESS_VERSION;
            save_settings_file_unlocked(app, &current)?;
        }
        Ok(current)
    });
    result.unwrap_or_else(|error| {
        log::warn!("failed to persist model access migration: {error}");
        AppSettings {
            model_access_enabled: in_use,
            ..loaded
        }
    })
}

/// 模型接入总开关的专用读改写：只改这一项，其余字段保留磁盘上的值。
pub(crate) fn update_model_access_enabled(
    app: &AppContext,
    enabled: bool,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        current.model_access_enabled = enabled;
        current.model_access_version = MODEL_ACCESS_VERSION;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// 内置网关端口的专用读改写：只改这一项，其余字段保留磁盘上的值。
/// 端口低于 1024 是特权端口，落盘时回退到默认值（与设置页的输入校验同一条规则）。
pub(crate) fn update_gateway_port(app: &AppContext, port: u16) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        current.gateway_port = if port >= 1024 {
            port
        } else {
            DEFAULT_GATEWAY_PORT
        };
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// 内置网关暂停状态的专用读改写：只改这一项，其余字段保留磁盘上的值。
pub(crate) fn update_gateway_paused(app: &AppContext, paused: bool) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        current.gateway_paused = paused;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// 托盘面板快捷开关里的两项后台暂停：只改这一项，其余字段保留磁盘上的值。
pub(crate) fn update_background_pause(
    app: &AppContext,
    target: BackgroundPause,
    paused: bool,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        match target {
            BackgroundPause::Scan => current.background_scan_paused = paused,
            BackgroundPause::Sync => current.background_sync_paused = paused,
        }
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// 自动同步真正启动前的最后一道检查：每次都从磁盘读最新的「后台同步」暂停状态，
/// 不用扫描或额度读取开始前拿到的旧设置——用户可能在长扫描途中关掉同步。
pub(crate) fn background_sync_paused_now(app: &AppContext) -> bool {
    load_settings(app).background_sync_paused
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BackgroundPause {
    Scan,
    Sync,
}

/// 设备标识从主机名换成随机设备 ID 后（`crate::device_identity`），按机器筛选的设置跟着改：
/// 壁纸的设备筛选，以及订阅设置里的设备范围（改了就把 revision 加一）。没有用到旧名时不写。
pub(crate) fn move_device_filters(
    app: &AppContext,
    loaded: AppSettings,
    legacy: &str,
    device_id: &str,
) -> AppSettings {
    let mentions = |settings: &AppSettings| {
        settings.wallpaper_device_filter == legacy
            || settings
                .cost_subscription_plans
                .iter()
                .any(|plan| plan.machines.iter().any(|machine| machine == legacy))
    };
    if legacy == device_id || !mentions(&loaded) {
        return loaded;
    }
    let result = with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        if !mentions(&current) {
            return Ok(current);
        }
        if current.wallpaper_device_filter == legacy {
            current.wallpaper_device_filter = device_id.to_string();
        }
        let mut plans_changed = false;
        for plan in &mut current.cost_subscription_plans {
            for machine in &mut plan.machines {
                if machine == legacy {
                    *machine = device_id.to_string();
                    plans_changed = true;
                }
            }
            let mut seen = std::collections::BTreeSet::new();
            plan.machines.retain(|machine| seen.insert(machine.clone()));
        }
        if plans_changed {
            current.cost_profile_revision += 1;
        }
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    });
    result.unwrap_or_else(|error| {
        log::warn!("failed to move device filters to the device id: {error}");
        loaded
    })
}

/// Remembers where the user dragged the desktop widget (physical pixels).
pub(crate) fn update_desktop_widget_position(
    app: &AppContext,
    position: Option<(i32, i32)>,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut current = load_settings_result_unlocked(app)?;
        current.desktop_widget_position = position;
        save_settings_file_unlocked(app, &current)?;
        Ok(current)
    })
}

/// Persists a general settings edit without allowing a stale managed-state
/// copy to overwrite the independently coordinated quota sync opt-in.
pub(crate) fn save_general_settings_preserving_quota_sync(
    app: &AppContext,
    previous: &AppSettings,
    incoming: AppSettings,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let mut next = load_settings_result_unlocked(app)?;
        let previous = previous.clone().sanitized();
        let incoming = incoming.sanitized();

        macro_rules! merge_changed_field {
            ($field:ident) => {
                if incoming.$field != previous.$field {
                    next.$field = incoming.$field.clone();
                }
            };
        }

        merge_changed_field!(scan_interval_secs);
        merge_changed_field!(desktop_interval_secs);
        merge_changed_field!(lockscreen_interval_secs);
        merge_changed_field!(wallpaper_desktop_enabled);
        merge_changed_field!(wallpaper_lockscreen_enabled);
        merge_changed_field!(wallpaper_consent_version);
        merge_changed_field!(start_minimized);
        merge_changed_field!(widget_open_at_startup);
        merge_changed_field!(tray_text_enabled);
        merge_changed_field!(widget_open_at_startup);
        merge_changed_field!(tray_text_enabled);
        merge_changed_field!(tray_text_metric);
        merge_changed_field!(tray_hover_widget_enabled);
        merge_changed_field!(tray_hover_delay_ms);
        merge_changed_field!(desktop_widget_enabled);
        merge_changed_field!(routing_publish_enabled);
        merge_changed_field!(usage_dimension_sessions_enabled);
        merge_changed_field!(usage_dimension_providers_enabled);
        merge_changed_field!(usage_dimension_context_enabled);
        merge_changed_field!(desktop_widget_position);
        merge_changed_field!(widget_popover_layout);
        merge_changed_field!(widget_popover_theme);
        merge_changed_field!(widget_popover_range);
        merge_changed_field!(widget_popover_provider);
        merge_changed_field!(widget_desktop_layout);
        merge_changed_field!(widget_desktop_theme);
        merge_changed_field!(widget_desktop_range);
        merge_changed_field!(widget_desktop_provider);
        merge_changed_field!(wallpaper_use_cloud);
        merge_changed_field!(wallpaper_device_filter);
        merge_changed_field!(wallpaper_dynamic_bg_enabled);
        merge_changed_field!(quota_codex_local_enabled);
        merge_changed_field!(quota_claude_enabled);
        merge_changed_field!(quota_claude_statusline_enabled);
        merge_changed_field!(quota_claude_codexbar_enabled);
        merge_changed_field!(quota_antigravity_local_enabled);
        merge_changed_field!(quota_antigravity_codexbar_enabled);
        merge_changed_field!(colorblind_palette);
        merge_changed_field!(reduced_motion);
        merge_changed_field!(tray_click_action);
        merge_changed_field!(preferred_terminal);
        merge_changed_field!(panel_shortcut);
        merge_changed_field!(quota_display_mode);
        merge_changed_field!(quota_refresh_policy);
        merge_changed_field!(display_currency);
        merge_changed_field!(number_unit_style);
        merge_changed_field!(day_rollover_hour);
        merge_changed_field!(disabled_scan_tools);
        merge_changed_field!(known_scan_tools);
        merge_changed_field!(scan_auto_enable_new_agents);
        merge_changed_field!(peer_data_dir);
        merge_changed_field!(peer_auto_import_enabled);
        merge_changed_field!(gateway_port);
        merge_changed_field!(gateway_quit_protection);
        merge_changed_field!(gateway_paused);
        // 合并后再收敛一次：另一进程刚关掉总开关时，陈旧的实验来源改动不能单独生效。
        next.normalize_claude_quota_toggles();
        // quota_custom_endpoints is intentionally never accepted through the
        // broad settings save. Dedicated commands coordinate metadata with
        // the operating-system credential store without exposing secrets.
        // quota_snapshot_sync_enabled is intentionally never merged here. It
        // remains owned by its dedicated coordinated command.
        // The cost_* subscription profile fields (T10.188) are never merged here
        // either: only `save_cost_profile` writes them, conditioned on revision.
        // model_access_* likewise belong to `update_model_access_enabled`.
        save_settings_file_unlocked(app, &next)?;
        Ok(next)
    })
}

/// The settings a local backup would leave on this computer (contract
/// `local-backup-v1` §4). What belongs to this computer rather than to the
/// user's setup stays as it is here: OS registrations and authorizations
/// (autostart, system wallpaper writes and their consent, local quota
/// readers, the gateway listener, cloud quota sync) and the widget's screen
/// position. Custom quota endpoints come back without the "key configured"
/// mark, because their keys live in each computer's keychain only.
pub(crate) fn restored_settings(current: &AppSettings, incoming: AppSettings) -> AppSettings {
    let mut next = incoming.sanitized();
    macro_rules! keep_local {
        ($($field:ident),* $(,)?) => {
            $(next.$field = current.$field.clone();)*
        };
    }
    keep_local!(
        scan_policy_version,
        wallpaper_desktop_enabled,
        wallpaper_lockscreen_enabled,
        wallpaper_consent_version,
        autostart_enabled,
        desktop_widget_position,
        model_access_enabled,
        model_access_version,
        cost_profile_revision,
        peer_data_dir,
        gateway_port,
        gateway_paused,
    );
    // Every quota source switch (`quota_*_enabled`) is an authorization given
    // on this computer, as is cloud quota sync: all stay as they are here.
    next = keep_local_quota_switches(current, next);
    for endpoint in &mut next.quota_custom_endpoints {
        let local = current
            .quota_custom_endpoints
            .iter()
            .find(|local| local.id == endpoint.id && local.url == endpoint.url);
        endpoint.api_key_configured = local.and_then(|local| local.api_key_configured);
    }
    next.sanitized()
}

fn keep_local_quota_switches(current: &AppSettings, next: AppSettings) -> AppSettings {
    let (Ok(serde_json::Value::Object(local)), Ok(serde_json::Value::Object(mut merged))) =
        (serde_json::to_value(current), serde_json::to_value(&next))
    else {
        return next;
    };
    for (key, value) in local {
        if key.starts_with("quota_") && key.ends_with("_enabled") {
            merged.insert(key, value);
        }
    }
    serde_json::from_value(serde_json::Value::Object(merged)).unwrap_or(next)
}

/// Writes [`restored_settings`] under the settings lock. The subscription
/// profile revision moves on, so a settings page opened before the restore
/// cannot save its stale copy over it.
pub(crate) fn restore_backup_settings(
    app: &AppContext,
    incoming: AppSettings,
) -> Result<AppSettings, String> {
    with_settings_write_lock(app, || {
        let current = load_settings_result_unlocked(app)?;
        let mut next = restored_settings(&current, incoming);
        next.cost_profile_revision = current.cost_profile_revision.saturating_add(1);
        save_settings_file_unlocked(app, &next)?;
        Ok(next)
    })
}
#[cfg(test)]
#[path = "settings_tests.rs"]
mod tests;
