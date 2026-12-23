use std::fs;
use std::path::{Path, PathBuf};
#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{json, Value};

use crate::app_events::emit_app_event;
use crate::app_paths::AppContext;
use crate::budget;
use crate::cloud_session::{
    best_effort_remote_logout, cloud_session_coordinator, get_cloud_config_impl,
    get_cloud_status_impl, load_cloud_config_file_for_sign_out, merge_supabase_sign_out_result,
    save_cloud_config_impl, supabase_sign_in_impl, supabase_sign_up_impl, AuthRequest, CloudConfig,
};
use crate::cloud_stats::{
    get_cached_stats_query_impl, get_cloud_entity_dashboard_impl, get_cloud_usage_details_impl,
};
use crate::cloud_sync::{background_sync_to_supabase_impl, sync_to_supabase_impl};
use crate::device_identity::local_machine_id;
use crate::pricing::{
    dismiss_price_migration_notice_impl, get_price_migration_notice_impl, get_prices_impl,
    reset_prices_impl, save_prices_for_editor, PriceMigrationNoticeView,
};
use crate::scanner;
use crate::usage::{
    export_db_csv_impl, export_usage_csv_impl, get_db_info_impl, get_local_behavior_analysis_impl,
    get_local_entity_dashboard_impl, get_usage_details_impl, EntityDashboardQuery, LocalStatsQuery,
    StatsScope, UsageDetailsQuery,
};
use crate::wallpaper_update::{cleanup_history_files_strict, perform_wallpaper_update};
use crate::{cache, ledger_scan};

pub mod alert_webhooks;
pub mod gateway_request_log;
mod maintenance;
pub(crate) use maintenance::*;

#[cfg(target_os = "windows")]
static EVENT_LOCKSCREEN_REFRESH_PENDING: AtomicBool = AtomicBool::new(false);

// =============================================================================
// Tauri command wrappers
// =============================================================================
// 每个 `#[tauri::command]` 函数**自己就是薄转发层**：从
// `tauri::State<Arc<AppContext>>` 取出 `AppContext` 后转给同名的 `xxx_impl`，
// 真正的实现在 `_impl` 里（后台调度器与 eframe 路径直接调 `_impl`）。
//
// 这里没有第二层包装：命令名不带 `_cmd` 后缀。全仓 `fn *_cmd` 为 0 处——
// 早先这段注释描述的「内部 `xxx` + 兄弟 `xxx_cmd` 包装」两层结构已经不存在了，
// 留下它只会让读的人去找一个找不到的函数。

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

fn quote_statusline_executable(path: &Path) -> String {
    #[cfg(windows)]
    {
        format!("\"{}\"", path.to_string_lossy().replace('%', "%%"))
    }
    #[cfg(not(windows))]
    {
        format!("'{}'", path.to_string_lossy().replace('\'', "'\"'\"'"))
    }
}

fn statusline_settings_command(path: &Path) -> Result<String, String> {
    let shell_command = format!("{} --claude-statusline", quote_statusline_executable(path));
    let json_value = serde_json::to_string(&shell_command)
        .map_err(|_| "Unable to encode the Claude status-line command.".to_string())?;
    Ok(format!("\"command\": {json_value}"))
}

/// 完整可粘贴的 `statusLine` 对象。
///
/// 此前设置页只给 `"command": …` 这一行**片段**，既没有外层 `statusLine` 对象也
/// 没有 `"type"`，用户复制过去无法直接使用——这是「两个开关都开了却一直读不到
/// 额度」的直接原因之一。
fn statusline_settings_block(path: &Path) -> Result<String, String> {
    let shell_command = format!("{} --claude-statusline", quote_statusline_executable(path));
    let block = serde_json::json!({
        "statusLine": { "type": "command", "command": shell_command }
    });
    serde_json::to_string_pretty(&block)
        .map_err(|_| "Unable to encode the Claude status-line settings block.".to_string())
}

/// Claude Code 全局设置文件路径。两个平台都是 `~/.claude/settings.json`，但要把
/// 真实展开后的绝对路径显示给用户，而不是让他自己猜 `~` 在哪。设置了
/// `CLAUDE_CONFIG_DIR` 时以它为准（GUI 进程只能看到自己继承到的环境变量）。
fn claude_settings_file_path() -> Option<PathBuf> {
    claude_settings_path_from(std::env::var_os("CLAUDE_CONFIG_DIR"), dirs::home_dir())
}

fn claude_settings_path_from(
    config_dir: Option<std::ffi::OsString>,
    home: Option<PathBuf>,
) -> Option<PathBuf> {
    if let Some(dir) = config_dir.filter(|dir| !dir.is_empty()) {
        let text = dir.to_string_lossy();
        let expanded = match (text.strip_prefix("~/"), home.as_ref()) {
            (Some(rest), Some(home)) => Some(home.join(rest)),
            _ => Some(PathBuf::from(&dir)).filter(|path| path.is_absolute()),
        };
        if let Some(dir) = expanded {
            return Some(dir.join("settings.json"));
        }
    }
    home.map(|home| home.join(".claude").join("settings.json"))
}

fn claude_helper_command() -> Result<String, String> {
    let executable =
        std::env::current_exe().map_err(|_| "无法确定 TokenLedger 可执行文件路径。".to_string())?;
    Ok(format!(
        "{} --claude-statusline",
        quote_statusline_executable(&executable)
    ))
}

fn required_claude_settings_path() -> Result<PathBuf, String> {
    claude_settings_file_path()
        .ok_or_else(|| "找不到用户主目录，无法定位 Claude Code 配置。".to_string())
}

/// 读取 Claude Code 设置，判断 statusLine 是否已经指向本应用。
///
/// 只解析出一个布尔值，不保留、不回传文件里的任何其他内容。
fn statusline_is_wired(path: &Path) -> bool {
    let Ok(text) = fs::read_to_string(path) else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return false;
    };
    value
        .get("statusLine")
        .and_then(|status_line| status_line.get("command"))
        .and_then(Value::as_str)
        .is_some_and(|command| command.contains("--claude-statusline"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeQuotaSetup {
    /// 完整的 `statusLine` 对象，可直接合并进设置文件。
    settings_block: String,
    /// 兼容旧界面的单行 `"command": …` 片段。
    command_property: String,
    /// Claude Code 设置文件的绝对路径；解析不出主目录时为空。
    settings_path: String,
    /// statusLine 是否已经指向本应用——没接上时界面要直说，而不是干等。
    status_line_wired: bool,
    /// TokenLedger 是否已经收到过至少一次快照。
    snapshot_present: bool,
    /// 内置 `/usage` 探针实际会依次尝试的 CLI。为空即本机找不到 Claude CLI。
    cli_candidates: Vec<String>,
    /// 一键接入留下的备份；为空即没有可恢复的写入。
    backup: Option<crate::gateway::AgentBackupView>,
    /// 是否有原 status line 由 helper 继续执行。
    chain_present: bool,
}

#[tauri::command]
pub fn get_claude_quota_setup(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<ClaudeQuotaSetup, String> {
    let executable =
        std::env::current_exe().map_err(|_| "Unable to resolve the TokenLedger executable.")?;
    let settings_path = claude_settings_file_path();
    let app_data_dir = app_state.inner().app_data_dir();
    Ok(ClaudeQuotaSetup {
        settings_block: statusline_settings_block(&executable)?,
        command_property: statusline_settings_command(&executable)?,
        status_line_wired: settings_path.as_deref().is_some_and(statusline_is_wired),
        backup: settings_path
            .as_deref()
            .and_then(|path| crate::quota::claude_setup::backup(path, app_data_dir)),
        chain_present: crate::quota::claude_setup::chain_present(app_data_dir),
        settings_path: settings_path
            .map(|path: PathBuf| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        snapshot_present: app_state
            .inner()
            .app_data_dir()
            .join("claude_statusline_quota.json")
            .is_file(),
        cli_candidates: crate::quota::claude_cli_candidate_paths(),
    })
}

/// 设置页打开时的本机来源检测：只看路径元数据，不启动进程、不读凭据。
#[tauri::command]
pub fn detect_quota_sources() -> Vec<crate::quota::detect::QuotaSourceDetection> {
    let claude_config_dir = claude_settings_file_path()
        .and_then(|path| path.parent().map(std::path::Path::to_path_buf));
    crate::quota::detect::detect_local_quota_sources(claude_config_dir.as_deref())
}

/// 「供应商」页里的每个供应商能否读官方余额、是否已开启；只读元数据，不读钥匙串。
#[tauri::command]
pub fn list_quota_balance_sources(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Vec<crate::quota::balance::BalanceSourceView>, String> {
    crate::quota::balance::list_quota_balance_sources_impl(app_state.inner().as_ref())
}

/// 逐个开启或关闭供应商余额；中转站需带同源余额地址、取值路径与币种。
#[tauri::command]
pub fn set_quota_balance_source(
    app_state: tauri::State<'_, Arc<AppContext>>,
    input: crate::quota::balance::SetBalanceSourceInput,
) -> Result<Vec<crate::quota::balance::BalanceSourceView>, String> {
    crate::quota::balance::set_quota_balance_source_impl(app_state.inner().as_ref(), input)
}

/// 实验性套餐用量来源（智谱 GLM、MiniMax、Kimi Code）的开关与风险确认状态；只读元数据，不读钥匙串。
#[tauri::command]
pub fn list_quota_experimental_plans(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Vec<crate::quota::balance::experimental::ExperimentalPlanView>, String> {
    crate::quota::balance::experimental::list_quota_experimental_plans_impl(
        app_state.inner().as_ref(),
    )
}

/// 开启实验来源前必须带上当前风险提示版本完成确认；关闭会清理该来源的本机旧值。
#[tauri::command]
pub fn set_quota_experimental_plan(
    app_state: tauri::State<'_, Arc<AppContext>>,
    input: crate::quota::balance::experimental::SetExperimentalPlanInput,
) -> Result<Vec<crate::quota::balance::experimental::ExperimentalPlanView>, String> {
    crate::quota::balance::experimental::set_quota_experimental_plan_impl(
        app_state.inner().as_ref(),
        input,
    )
}

/// 预览一键接入要对 Claude Code `settings.json` 做的改动（只含 `statusLine`）。
#[tauri::command]
pub fn preview_claude_statusline_setup(
) -> Result<crate::quota::claude_setup::ClaudeStatuslinePreview, String> {
    crate::quota::claude_setup::preview(
        &required_claude_settings_path()?,
        &claude_helper_command()?,
        dirs::home_dir().as_deref(),
    )
}

/// 按预览时的版本写入；预览之后文件被外部改过就拒绝。
#[tauri::command]
pub fn apply_claude_statusline_setup(
    app_state: tauri::State<'_, Arc<AppContext>>,
    expected_version: String,
) -> Result<crate::quota::claude_setup::ClaudeStatuslineApplyResult, String> {
    let app = app_state.inner();
    if !settings::load_settings(app).quota_claude_statusline_enabled {
        return Err("请先打开「读取 Claude 额度」，再一键接入。".to_string());
    }
    crate::quota::claude_setup::apply(
        &required_claude_settings_path()?,
        app.app_data_dir(),
        &claude_helper_command()?,
        &expected_version,
    )
}

/// 写回接入前的 `settings.json`；接入后文件被改过时需要 `force`。
#[tauri::command]
pub fn restore_claude_statusline_setup(
    app_state: tauri::State<'_, Arc<AppContext>>,
    force: bool,
) -> Result<crate::quota::claude_setup::ClaudeStatuslineRestoreResult, String> {
    crate::quota::claude_setup::restore(
        &required_claude_settings_path()?,
        app_state.inner().app_data_dir(),
        force,
    )
}

#[tauri::command]
pub fn get_settings(
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<crate::settings::AppSettings, String> {
    get_settings_impl(state.inner())
}

#[tauri::command]
pub async fn get_autostart_status() -> Result<crate::autostart::Status, String> {
    tauri::async_runtime::spawn_blocking(crate::autostart::status)
        .await
        .map_err(|_| "读取登录启动状态的任务失败，请重试。".to_string())
}

#[tauri::command]
pub async fn set_autostart_enabled(
    state: tauri::State<'_, Arc<AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<crate::settings::AppSettings>>>,
    enabled: bool,
) -> Result<crate::settings::AppSettings, String> {
    let app = state.inner().clone();
    let runtime_settings = settings_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = runtime_settings
            .lock()
            .map_err(|_| "设置状态暂不可用，请重试。".to_string())?;
        // 锁顺序与普通设置保存一致；系统登记成功后才持久化这一字段。
        let next = crate::autostart::change_with_persistence(enabled, || {
            settings::update_autostart_enabled(&app, enabled)
        })?;
        *guard = next.clone();
        Ok(next)
    })
    .await
    .map_err(|_| "更新登录启动状态的任务失败，请重试。".to_string())?
}

#[tauri::command]
pub async fn save_settings(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<crate::settings::AppSettings>>>,
    settings: crate::settings::AppSettings,
) -> Result<Value, String> {
    let (previous, settings) =
        persist_general_settings_change(state.inner(), settings_state.inner(), settings)?;
    crate::quota::clear_disabled_provider_data(
        state.app_data_dir(),
        settings.quota_codex_local_enabled,
        settings.quota_claude_statusline_enabled,
        settings.quota_claude_codexbar_enabled,
        settings.quota_antigravity_local_enabled,
        settings.quota_antigravity_codexbar_enabled,
    );

    let (quota_sync_warning, quota_cleanup_pending) =
        crate::quota_sync::handle_provider_authorization_change(
            state.inner(),
            settings_state.inner(),
            &previous,
            &settings,
        )
        .await;
    let settings = settings::load_settings(state.inner());
    // 桌面小组件随设置页开关即时创建/移除（T10.110）。
    crate::widget_window::sync_desktop_widget_from_settings(&app_handle, &settings);
    // 切换 macOS 菜单栏标题开关要立即生效，不等下一次后台扫描周期（R-52）。
    if previous.tray_text_enabled != settings.tray_text_enabled
        || previous.tray_text_metric != settings.tray_text_metric
    {
        crate::tray_status::refresh(state.inner(), &app_handle);
    }

    #[cfg(target_os = "macos")]
    let wallpaper_changed = wallpaper_settings_changed(&previous, &settings);
    #[cfg(target_os = "macos")]
    let wallpaper_warning = if wallpaper_changed {
        let app_ctx = state.inner().clone();
        let app_handle_for_wallpaper = app_handle.clone();
        let settings_for_wallpaper = settings.clone();
        match tauri::async_runtime::spawn_blocking(move || {
            if should_show_dynamic_wallpaper(&settings_for_wallpaper) {
                crate::macos_wallpaper_window::show_wallpaper_window(&app_handle_for_wallpaper)
            } else {
                crate::macos_wallpaper_window::hide_wallpaper_window(&app_handle_for_wallpaper)?;
                if settings_for_wallpaper.wallpaper_automation_authorized()
                    && settings_for_wallpaper.wallpaper_desktop_enabled
                {
                    perform_wallpaper_update(&app_ctx, "desktop")?;
                }
                Ok(())
            }
        })
        .await
        {
            Ok(Ok(())) => None,
            Ok(Err(error)) => Some(format!("壁纸设置已保存，但应用失败：{error}")),
            Err(error) => Some(format!("壁纸设置已保存，但后台任务失败：{error}")),
        }
    } else {
        None
    };

    #[cfg(not(target_os = "macos"))]
    let wallpaper_warning: Option<String> = None;
    #[cfg(target_os = "macos")]
    if wallpaper_changed {
        emit_app_event(&app_handle, "settings-updated");
    }

    Ok(json!({
        "message": quota_sync_warning.unwrap_or_else(|| "保存设置成功".to_string()),
        "settings": settings,
        "quotaCleanupPending": quota_cleanup_pending,
        "wallpaperWarning": wallpaper_warning
    }))
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn should_show_dynamic_wallpaper(settings: &AppSettings) -> bool {
    settings.wallpaper_automation_authorized()
        && settings.wallpaper_desktop_enabled
        && settings.wallpaper_dynamic_bg_enabled
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn wallpaper_settings_changed(previous: &AppSettings, current: &AppSettings) -> bool {
    previous.wallpaper_consent_version != current.wallpaper_consent_version
        || previous.wallpaper_desktop_enabled != current.wallpaper_desktop_enabled
        || previous.wallpaper_dynamic_bg_enabled != current.wallpaper_dynamic_bg_enabled
        || previous.wallpaper_use_cloud != current.wallpaper_use_cloud
        || previous.wallpaper_device_filter != current.wallpaper_device_filter
}

pub(crate) fn persist_general_settings_change(
    app: &AppContext,
    settings_state: &Arc<Mutex<crate::settings::AppSettings>>,
    incoming: crate::settings::AppSettings,
) -> Result<(crate::settings::AppSettings, crate::settings::AppSettings), String> {
    let mut guard = settings_state
        .lock()
        .map_err(|_| "settings state lock poisoned".to_string())?;
    let previous = guard.clone();
    let candidate = incoming.sanitized();
    // Provider authorization only controls this device's producer. Removing
    // it must not delete another device's durable cloud snapshot.
    crate::quota_sync::prepare_provider_authorization_change(app, &previous, &candidate)?;
    // The settings module serializes this whole-file RMW with the dedicated
    // quota-sync toggle, preserving the latest authoritative opt-in.
    let next = settings::save_general_settings_preserving_quota_sync(app, &previous, candidate)?;
    *guard = next.clone();
    Ok((previous, next))
}

#[tauri::command]
pub async fn set_budget_settings(
    app_state: tauri::State<'_, Arc<AppContext>>,
    app_handle: tauri::AppHandle,
    settings: budget::BudgetSettings,
) -> Result<budget::BudgetSettings, String> {
    let settings = settings.sanitized();
    budget::save_settings(app_state.inner().app_data_dir(), &settings)?;
    // Apply right away: a lowered limit should show on the tray without
    // waiting for the next scan. The saved settings do not wait for it.
    let app = app_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || crate::tray_status::refresh(&app, &app_handle));
    budget::publish::wake();
    Ok(settings)
}

#[tauri::command]
pub fn get_prices(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    get_prices_impl(state.inner())
}

// 以下几个命令会做整表 UPDATE / 全表导出 / COUNT(*)：同步 #[tauri::command]
// 在 Tauri 2 里跑在主线程，UI 冻结随表规模线性增长，因此统一改为
// async + spawn_blocking（与 refresh_scan 同一范式）。
#[tauri::command]
pub async fn save_prices(
    state: tauri::State<'_, Arc<AppContext>>,
    prices: Value,
    price_table_revision: Option<u64>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        save_prices_for_editor(&app, prices, price_table_revision)
    })
    .await
    .map_err(|error| format!("save_prices task panicked: {error}"))?
}

#[tauri::command]
pub fn reset_prices(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    reset_prices_impl(state.inner())
}

/// The settings page's one-time notice about the last migration of the price
/// override file (T10.189, U-5 and U-6); `null` when there is none to show.
#[tauri::command]
pub fn get_price_migration_notice(
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Option<PriceMigrationNoticeView>, String> {
    get_price_migration_notice_impl(state.inner())
}

/// Where the default prices come from (bundled or updated online), their
/// revision and dates, and the auto-update setting (`price_feed`).
#[tauri::command]
pub fn get_price_table_status(
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<crate::pricing::feed::PriceTableStatus, String> {
    Ok(crate::pricing::feed::status(state.inner().app_data_dir()))
}

/// Checks the online price table now, whatever the schedule says.
#[tauri::command]
pub async fn check_price_table_update(
    state: tauri::State<'_, Arc<AppContext>>,
    app_handle: tauri::AppHandle,
) -> Result<crate::pricing::feed::PriceTableStatus, String> {
    let (status, updated) = crate::pricing::feed::check_for_update(state.inner(), true).await;
    if updated {
        emit_app_event(&app_handle, "prices-updated");
    }
    Ok(status)
}

#[tauri::command]
pub fn set_price_table_auto_update(
    state: tauri::State<'_, Arc<AppContext>>,
    enabled: bool,
) -> Result<crate::pricing::feed::PriceTableStatus, String> {
    crate::pricing::feed::set_auto_update(state.inner().app_data_dir(), enabled)
}

/// Starts the daily online price table check (`price_feed`).
pub fn start_price_table_updates(app: Arc<AppContext>, handle: tauri::AppHandle) {
    crate::pricing::feed::start_scheduler(app, handle);
}

#[tauri::command]
pub fn dismiss_price_migration_notice(
    state: tauri::State<'_, Arc<AppContext>>,
    id: String,
) -> Result<(), String> {
    dismiss_price_migration_notice_impl(state.inner(), &id)
}

#[tauri::command]
pub async fn get_db_info(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || get_db_info_impl(&app))
        .await
        .map_err(|error| format!("get_db_info task panicked: {error}"))?
}

#[tauri::command]
pub async fn export_db_csv(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || export_db_csv_impl(&app))
        .await
        .map_err(|error| format!("export_db_csv task panicked: {error}"))?
}

/// 用量 · 请求的「导出 CSV」：正文由前端按当前筛选逐页取完后生成（本地与云端同一条路径），
/// 这里只负责写到应用数据目录下的固定文件名，前端给不了路径。
#[tauri::command]
pub async fn export_usage_csv(
    state: tauri::State<'_, Arc<AppContext>>,
    content: String,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || export_usage_csv_impl(&app, &content))
        .await
        .map_err(|error| format!("export_usage_csv task panicked: {error}"))?
}

#[tauri::command]
pub async fn cleanup_db(
    state: tauri::State<'_, Arc<AppContext>>,
    before_date: String,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || cleanup_db_impl(&app, before_date))
        .await
        .map_err(|error| format!("cleanup_db task panicked: {error}"))?
}

#[tauri::command]
pub async fn reclaim_db_space(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || reclaim_db_space_impl(&app))
        .await
        .map_err(|error| format!("reclaim_db_space task panicked: {error}"))?
}

#[tauri::command]
pub fn cleanup_wallpaper(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app_dir = state.app_data_dir();
    let wp_dir = app_dir.join("wallpapers");
    let ls_dir = app_dir.join("lockscreens");

    // Keep the stable current files because the operating system may still
    // reference them. Only TokenLedger-owned rollback history is removable.
    let wallpaper_removed = cleanup_history_files_strict(&wp_dir, "wallpaper_")?;
    let lockscreen_removed = cleanup_history_files_strict(&ls_dir, "lockscreen_")?;

    Ok(json!({
        "message": "历史壁纸已清理，当前壁纸与设置保持不变",
        "wallpaperRemoved": wallpaper_removed,
        "lockscreenRemoved": lockscreen_removed
    }))
}

#[tauri::command]
pub fn detect_scan_agents() -> Vec<scanner::DetectedScanAgent> {
    scanner::detect_local_agents()
}

#[tauri::command]
pub async fn reset_local_sync(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || reset_local_sync_impl(&app))
        .await
        .map_err(|error| format!("reset_local_sync task panicked: {error}"))?
}

#[tauri::command]
pub async fn refresh_scan(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || refresh_scan_impl(&app))
        .await
        .map_err(|error| format!("scan task panicked: {error}"))?;
    if let Ok(payload) = &result {
        // A follower wakes as soon as the scan result is available, before
        // the scheduler leader has necessarily invalidated cache and emitted
        // its final update. Let the leader own those side effects.
        if payload.get("shared").and_then(Value::as_bool) != Some(true) {
            emit_app_event(&app_handle, "stats-updated");
            // 挂件里手动刷新也要立即跟上托盘文字，不等下一次后台扫描周期（R-52）。
            crate::tray_status::refresh(state.inner(), &app_handle);
            if payload
                .get("inserted")
                .and_then(Value::as_u64)
                .is_some_and(|inserted| inserted > 0)
            {
                request_windows_lockscreen_refresh(state.inner().clone(), app_handle.clone());
            }
            if payload
                .get("discoveredPriceModels")
                .and_then(Value::as_array)
                .is_some_and(|models| !models.is_empty())
            {
                emit_app_event(&app_handle, "prices-updated");
            }
        }
    }
    result
}

#[cfg(target_os = "windows")]
fn request_windows_lockscreen_refresh(app: Arc<AppContext>, app_handle: tauri::AppHandle) {
    if !settings::load_settings(&app).wallpaper_lockscreen_enabled
        || EVENT_LOCKSCREEN_REFRESH_PENDING.swap(true, Ordering::AcqRel)
    {
        return;
    }

    tauri::async_runtime::spawn_blocking(move || {
        match perform_wallpaper_update(&app, "lockscreen") {
            Ok((_, true, _)) => emit_app_event(&app_handle, "wallpaper-updated"),
            Ok(_) => {
                log::error!("post-scan lock-screen refresh returned without applying an image")
            }
            Err(error) => log::error!("post-scan lock-screen refresh failed: {error}"),
        }
        EVENT_LOCKSCREEN_REFRESH_PENDING.store(false, Ordering::Release);
    });
}

#[cfg(not(target_os = "windows"))]
fn request_windows_lockscreen_refresh(_app: Arc<AppContext>, _app_handle: tauri::AppHandle) {}

#[tauri::command]
pub async fn get_usage_details(
    state: tauri::State<'_, Arc<AppContext>>,
    query: UsageDetailsQuery,
) -> Result<Value, String> {
    let app = state.inner().clone();
    get_usage_details_for_scope(app, query).await
}

/// T10.185 review P2-1/FI-1: the scope dispatch used to live inline in the
/// `#[tauri::command]` function, which cannot be called directly from a unit
/// test (there is no ergonomic way to construct a `tauri::State` outside a
/// running app). Extracted so a regression — re-adding a client-side
/// `custom` rejection ahead of the cloud dispatch — is caught by a test that
/// calls this function directly.
pub(crate) async fn get_usage_details_for_scope(
    app: Arc<AppContext>,
    query: UsageDetailsQuery,
) -> Result<Value, String> {
    match StatsScope::parse(query.scope.as_deref())? {
        StatsScope::Local => {
            tauri::async_runtime::spawn_blocking(move || get_usage_details_impl(&app, query))
                .await
                .map_err(|error| format!("local usage details task panicked: {error}"))?
        }
        StatsScope::Cloud => get_cloud_usage_details_impl(&app, query).await,
    }
}

/// `projects` 是行为契约 v1.2 新增的可选顶层参数（项目筛选）；只发 `query` 的旧客户端
/// 照旧得到完整区间聚合。
#[tauri::command]
pub async fn get_local_behavior_analysis(
    state: tauri::State<'_, Arc<AppContext>>,
    query: LocalStatsQuery,
    projects: Option<Vec<String>>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        get_local_behavior_analysis_impl(&app, query, projects.as_deref())
    })
    .await
    .map_err(|error| format!("local behavior analysis task panicked: {error}"))?
}

#[tauri::command]
pub async fn get_entity_dashboard(
    state: tauri::State<'_, Arc<AppContext>>,
    query: EntityDashboardQuery,
) -> Result<Value, String> {
    let app = state.inner().clone();
    get_entity_dashboard_for_scope(app, query).await
}

/// T10.185 review P2-1/FI-1: see `get_usage_details_for_scope` — same reason
/// for the extraction (testability of the scope dispatch without a
/// `tauri::State`).
pub(crate) async fn get_entity_dashboard_for_scope(
    app: Arc<AppContext>,
    query: EntityDashboardQuery,
) -> Result<Value, String> {
    match StatsScope::parse(query.scope.as_deref())? {
        StatsScope::Local => tauri::async_runtime::spawn_blocking(move || {
            get_local_entity_dashboard_impl(&app, query)
        })
        .await
        .map_err(|error| format!("local entity dashboard task panicked: {error}"))?,
        StatsScope::Cloud => get_cloud_entity_dashboard_impl(&app, query).await,
    }
}

#[tauri::command]
pub async fn update_wallpaper(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
    target: String,
) -> Result<Value, String> {
    let app = state.inner().clone();
    let target_for_task = target.clone();
    // perform_wallpaper_update is sync; wrap in spawn_blocking to keep
    // the Tauri command await-friendly and not stall the IPC dispatcher.
    let result = tauri::async_runtime::spawn_blocking(move || {
        commands_update_wallpaper(&app, &target_for_task)
    })
    .await
    .map_err(|e| format!("wallpaper task panicked: {e}"))?;
    if result.is_ok() {
        #[cfg(target_os = "macos")]
        {
            if target == "desktop" || target == "both" {
                let settings = settings::load_settings(state.inner());
                let app_handle_for_wallpaper = app_handle.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    if should_show_dynamic_wallpaper(&settings) {
                        crate::macos_wallpaper_window::show_wallpaper_window(
                            &app_handle_for_wallpaper,
                        )
                    } else {
                        crate::macos_wallpaper_window::hide_wallpaper_window(
                            &app_handle_for_wallpaper,
                        )
                    }
                })
                .await
                .map_err(|error| format!("wallpaper window task panicked: {error}"))??;
            }
        }
        emit_app_event(&app_handle, "wallpaper-updated");
    }
    result
}

fn commands_update_wallpaper(app: &AppContext, target: &str) -> Result<Value, String> {
    let (desktop, lockscreen, path) = perform_wallpaper_update(app, target)?;
    let applied = match target {
        "desktop" => desktop,
        "lockscreen" => lockscreen,
        "both" => desktop && lockscreen,
        _ => false,
    };
    if !applied {
        return Err(format!("Wallpaper target was not applied: {target}"));
    }
    Ok(json!({
        "message": "壁纸已更新",
        "desktop": desktop,
        "lockscreen": lockscreen,
        "path": path,
    }))
}

/// This computer's device id, so device pickers can mark which one is here.
#[tauri::command]
pub fn get_device_id(state: tauri::State<'_, Arc<AppContext>>) -> String {
    local_machine_id(state.inner())
}

#[tauri::command]
pub fn get_cloud_config(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    get_cloud_config_impl(state.inner())
}

#[tauri::command]
pub fn save_cloud_config(
    state: tauri::State<'_, Arc<AppContext>>,
    config: CloudConfig,
) -> Result<Value, String> {
    save_cloud_config_impl(state.inner(), config)
}

#[tauri::command]
pub async fn get_cloud_status(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app = state.inner().clone();
    get_cloud_status_impl(&app).await
}

#[tauri::command]
pub async fn supabase_sign_in(
    state: tauri::State<'_, Arc<AppContext>>,
    credentials: AuthRequest,
) -> Result<Value, String> {
    let app = state.inner().clone();
    supabase_sign_in_impl(&app, credentials).await
}

#[tauri::command]
pub async fn supabase_sign_up(
    state: tauri::State<'_, Arc<AppContext>>,
    credentials: AuthRequest,
) -> Result<Value, String> {
    let app = state.inner().clone();
    supabase_sign_up_impl(&app, credentials).await
}

#[tauri::command]
pub async fn supabase_sign_out(
    state: tauri::State<'_, Arc<AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<crate::settings::AppSettings>>>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    let session_coordinator = cloud_session_coordinator();
    let sign_out_attempt = match session_coordinator.begin_sign_out(&app) {
        Ok(attempt) => attempt,
        Err(error) => {
            // Do not start quota cleanup, remote logout, or keyring mutation
            // unless the crash-safe tombstone was durably installed and this
            // caller owns the process-wide sign-out flight.
            return Ok(merge_supabase_sign_out_result(None, false, Err(error)));
        }
    };
    cache::invalidate_all(&app.db_path());
    let captured_config = load_cloud_config_file_for_sign_out(&app).ok();
    let drained = session_coordinator.wait_for_session_uses_to_drain().await;
    // Stop this device's quota producer before discarding the authenticated
    // session. Logout never deletes durable cloud quota history.
    let (warning, quota_cleanup_pending) = crate::quota_sync::prepare_for_sign_out_with_config(
        &app,
        settings_state.inner(),
        drained.then_some(()).and(captured_config.as_ref()),
    )
    .await;
    // Keep the durable cross-process gate blocked until the old Supabase
    // refresh session has been revoked. Opening the gate first would let a
    // second process commit a new session before the captured old session is
    // revoked. This network call is bounded and does not hold the SQLite lock.
    best_effort_remote_logout(captured_config.as_ref()).await;
    let local_result = if drained {
        session_coordinator.complete_sign_out(&app, sign_out_attempt)
    } else {
        session_coordinator.fail_sign_out_after_drain_timeout(&app, sign_out_attempt)
    };
    let local_success = local_result.is_ok();
    let finish_result =
        session_coordinator.finish_sign_out_attempt(sign_out_attempt, local_success);
    let local_result = local_result.and(finish_result).map(|_| {
        json!({
            "success": true,
            "signedOut": true,
            "message": "Signed out from Supabase."
        })
    });
    Ok(merge_supabase_sign_out_result(
        warning,
        quota_cleanup_pending,
        local_result,
    ))
}

#[tauri::command]
pub async fn sync_to_supabase(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    let result = sync_to_supabase_impl(&app).await;
    if result.is_ok() {
        emit_app_event(&app_handle, "stats-updated");
    }
    result
}

// Tauri deserializes these positional command arguments from the established
// frontend invoke contract, so bundling them would be a breaking RPC change.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn get_cached_stats(
    state: tauri::State<'_, Arc<AppContext>>,
    scope: String,
    range: String,
    device_filter: Option<String>,
    timezone: String,
    machines: Option<Vec<String>>,
    tools: Option<Vec<String>>,
    models: Option<Vec<String>>,
    search: Option<String>,
    token_mode: Option<String>,
    start: Option<String>,
    end: Option<String>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    get_cached_stats_query_impl(
        &app,
        scope,
        LocalStatsQuery {
            range,
            timezone,
            machines,
            machine: device_filter,
            tools,
            models,
            search,
            token_mode,
            start,
            end,
            ..Default::default()
        },
    )
    .await
}

use crate::settings::{self, AppSettings};

pub fn get_settings_impl(app: &AppContext) -> Result<AppSettings, String> {
    Ok(settings::load_settings(app))
}

fn spawn_post_scan_sync(app: &AppContext) -> bool {
    if crate::settings::background_sync_paused_now(app) {
        return false;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        if crate::settings::background_sync_paused_now(&handle) {
            return;
        }
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        if let Err(e) = rt.block_on(background_sync_to_supabase_impl(&handle)) {
            log::debug!("Post-scan cloud sync skipped/failed: {}", e);
        }
    });
    true
}

pub fn refresh_scan_impl(app: &AppContext) -> Result<Value, String> {
    let scan = ledger_scan::scan(app).map_err(|error| error.to_string())?;
    if !scan.joined_existing {
        spawn_post_scan_sync(app);
    }
    crate::usage::refresh_query_snapshot(app);
    Ok(scan.to_json())
}

#[cfg(test)]
#[path = "tests/post_scan_sync_tests.rs"]
mod post_scan_sync_tests;

#[cfg(test)]
#[path = "tests/quota_setup_command_tests.rs"]
mod quota_setup_command_tests;
