#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::app_events::emit_app_event;
use crate::app_paths::AppContext;
use crate::budget;
use crate::cloud_session::{
    get_cloud_config_impl, get_cloud_status_impl, save_cloud_config_impl, supabase_sign_in_impl,
    supabase_sign_up_impl, AuthRequest, CloudConfig,
};
use crate::cloud_stats::{
    export_usage_csv_for_scope, get_cached_stats_query_impl, get_entity_dashboard_for_scope,
    get_usage_details_for_scope,
};
use crate::cloud_sync::{background_sync_to_supabase_impl, sync_to_supabase_impl};
use crate::device_identity::local_machine_id;
use crate::language::{self, Lang};
use crate::pricing::{
    dismiss_price_migration_notice_impl, get_price_migration_notice_impl, get_prices_impl,
    reset_prices_impl, save_prices_for_editor, EffectiveFrom, PriceDay, PriceMigrationNoticeView,
};
use crate::quota::claude_setup;
use crate::settings;
use crate::usage::{
    get_db_info_impl, get_local_behavior_analysis_impl, DayStart, EntityDashboardQuery,
    LocalStatsQuery, SessionSort, UsageDetailsQuery,
};
use crate::wallpaper_update::{cleanup_history_files_strict, perform_wallpaper_update};
use crate::{account_sign_out, ledger_maintenance, ledger_scan};

pub mod alert_webhooks;
pub mod scan_inventory;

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

#[tauri::command]
pub fn get_claude_quota_setup(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<claude_setup::ClaudeQuotaSetup, String> {
    claude_setup::quota_setup(app_state.inner().app_data_dir())
}

/// 设置页打开时的本机来源检测：只看路径元数据，不启动进程、不读凭据。
#[tauri::command]
pub fn detect_quota_sources() -> Vec<crate::quota::detect::QuotaSourceDetection> {
    crate::quota::detect::detect_local_quota_sources(claude_setup::claude_config_dir().as_deref())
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
pub fn preview_claude_statusline_setup() -> Result<claude_setup::ClaudeStatuslinePreview, String> {
    claude_setup::preview_this_app()
}

/// 按预览时的版本写入；预览之后文件被外部改过就拒绝。
#[tauri::command]
pub fn apply_claude_statusline_setup(
    app_state: tauri::State<'_, Arc<AppContext>>,
    expected_version: String,
) -> Result<claude_setup::ClaudeStatuslineApplyResult, String> {
    claude_setup::apply_this_app(app_state.inner(), &expected_version)
}

/// 写回接入前的 `settings.json`；接入后文件被改过时需要 `force`。
#[tauri::command]
pub fn restore_claude_statusline_setup(
    app_state: tauri::State<'_, Arc<AppContext>>,
    force: bool,
) -> Result<claude_setup::ClaudeStatuslineRestoreResult, String> {
    claude_setup::restore_this_app(app_state.inner().app_data_dir(), force)
}

#[tauri::command]
pub fn get_settings(
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<crate::settings::AppSettings, String> {
    settings::read_settings(state.inner())
}

#[tauri::command]
pub async fn get_autostart_status() -> Result<crate::autostart::Status, String> {
    tauri::async_runtime::spawn_blocking(crate::autostart::status)
        .await
        .map_err(|_| {
            msg!(
                "读取登录启动状态的任务失败，请重试。",
                "Reading the launch-at-login status failed. Try again."
            )
        })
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
        let mut guard = runtime_settings.lock().map_err(|_| {
            msg!(
                "设置状态暂不可用，请重试。",
                "The settings are not available right now. Try again."
            )
        })?;
        // 锁顺序与普通设置保存一致；系统登记成功后才持久化这一字段。
        let next = crate::autostart::change_with_persistence(enabled, || {
            settings::update_autostart_enabled(&app, enabled)
        })?;
        *guard = next.clone();
        Ok(next)
    })
    .await
    .map_err(|_| {
        msg!(
            "更新登录启动状态的任务失败，请重试。",
            "Updating launch at login failed. Try again."
        )
    })?
}

#[tauri::command]
pub async fn save_settings(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<crate::settings::AppSettings>>>,
    changes: settings::SettingsChanges,
) -> Result<Value, String> {
    let (previous, settings) =
        settings::persist_general_settings_change(state.inner(), settings_state.inner(), changes)?;
    crate::quota::clear_disabled_provider_data(state.app_data_dir(), &settings);

    // 清理期间别处可能又改了设置；读不到就用刚保存的这份，不退回默认值。
    let settings = settings::load_settings_result(state.inner()).unwrap_or(settings);
    // 桌面小组件随设置页开关即时创建/移除（T10.110）。
    crate::widget_window::sync_desktop_widget_from_settings(&app_handle, &settings);
    // 切换 macOS 菜单栏标题开关要立即生效，不等下一次后台扫描周期（R-52）。
    if previous.tray_text_enabled != settings.tray_text_enabled
        || previous.tray_text_metric != settings.tray_text_metric
    {
        crate::tray_status::refresh(state.inner(), &app_handle);
    }

    #[cfg(target_os = "macos")]
    let wallpaper_changed = settings.wallpaper_changed_from(&previous);
    #[cfg(target_os = "macos")]
    let wallpaper_warning = if wallpaper_changed {
        let app_ctx = state.inner().clone();
        let app_handle_for_wallpaper = app_handle.clone();
        let settings_for_wallpaper = settings.clone();
        match tauri::async_runtime::spawn_blocking(move || {
            crate::macos_wallpaper_window::apply_settings(
                &app_handle_for_wallpaper,
                &settings_for_wallpaper,
            )?;
            if !settings_for_wallpaper.shows_dynamic_wallpaper()
                && settings_for_wallpaper.wallpaper_automation_authorized()
                && settings_for_wallpaper.wallpaper_desktop_enabled
            {
                perform_wallpaper_update(&app_ctx, "desktop")?;
            }
            Ok::<(), String>(())
        })
        .await
        {
            Ok(Ok(())) => None,
            Ok(Err(error)) => Some(msg!(
                "壁纸设置已保存，但应用失败：{error}",
                "Wallpaper settings saved, but applying them failed: {error}"
            )),
            Err(error) => Some(msg!(
                "壁纸设置已保存，但后台任务失败：{error}",
                "Wallpaper settings saved, but the background task failed: {error}"
            )),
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
        "message": pick!("保存设置成功", "Settings saved"),
        "settings": settings,
        // 收回来源授权只影响本机读取，不删云端快照，所以这里没有待清理的内容。
        "quotaCleanupPending": false,
        "wallpaperWarning": wallpaper_warning
    }))
}

/// 界面用的语言：托盘、通知、告警推送和错误句子从现在起跟着它，下次启动也照用。
#[tauri::command]
pub async fn set_ui_language(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
    language: Lang,
) -> Result<(), String> {
    let dir = state.app_data_dir();
    if crate::language_file::saved(dir) != Some(language) {
        crate::language_file::save(dir, language);
    }
    if language::current() == language {
        return Ok(());
    }
    language::set_current(language);
    crate::tray::relabel(&app_handle);
    crate::widget_window::retitle(&app_handle);
    if cfg!(target_os = "macos") {
        let handle = app_handle.clone();
        app_handle
            .run_on_main_thread(move || {
                if let Err(error) = crate::app_quit::install_menu(&handle) {
                    log::warn!("application menu text not updated: {error}");
                }
            })
            .map_err(|error| error.to_string())?;
    }
    let ctx = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || crate::tray_status::refresh(&ctx, &app_handle));
    Ok(())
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
/// 改价「从今天起」的今天，跟随用户设置的一天起始时刻。
fn price_day(app: &AppContext) -> PriceDay {
    let now = chrono::Local::now();
    let (date, began) = DayStart::from_settings(app).today(now);
    PriceDay {
        date,
        began: began.to_utc(),
        now: now.to_utc(),
    }
}

#[tauri::command]
pub async fn save_prices(
    state: tauri::State<'_, Arc<AppContext>>,
    prices: Value,
    price_table_revision: Option<u64>,
    effective_from: Option<EffectiveFrom>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let day = price_day(&app);
        save_prices_for_editor(&app, prices, price_table_revision, effective_from, day)
    })
    .await
    .map_err(|error| format!("save_prices task panicked: {error}"))?
}

#[tauri::command]
pub fn reset_prices(
    state: tauri::State<'_, Arc<AppContext>>,
    effective_from: EffectiveFrom,
) -> Result<Value, String> {
    let app = state.inner();
    reset_prices_impl(app, effective_from, price_day(app))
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

/// 导出 CSV：设置页发「全部」，明细页发列表当前的查询。存到哪里由后端决定，前端给不了路径。
#[tauri::command]
pub async fn export_usage_csv(
    state: tauri::State<'_, Arc<AppContext>>,
    query: UsageDetailsQuery,
) -> Result<Value, String> {
    export_usage_csv_for_scope(state.inner().clone(), query).await
}

/// 打开导出文件所在的文件夹；`path` 只能是本次运行里导出过的文件。
#[tauri::command]
pub fn reveal_exported_file(path: std::path::PathBuf) -> Result<(), String> {
    crate::export_files::reveal(&path)
}

#[tauri::command]
pub async fn preview_cleanup_db(
    state: tauri::State<'_, Arc<AppContext>>,
    before_date: String,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        ledger_maintenance::cleanup_preview_impl(&app, &before_date)
    })
    .await
    .map_err(|error| format!("preview_cleanup_db task panicked: {error}"))?
}

#[tauri::command]
pub async fn cleanup_db(
    state: tauri::State<'_, Arc<AppContext>>,
    before_date: String,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        ledger_maintenance::cleanup_db_impl(&app, before_date)
    })
    .await
    .map_err(|error| format!("cleanup_db task panicked: {error}"))?
}

#[tauri::command]
pub async fn reclaim_db_space(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || ledger_maintenance::reclaim_db_space_impl(&app))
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
        "message": pick!(
            "历史壁纸已清理，当前壁纸与设置保持不变",
            "Old wallpapers removed. The current wallpaper and settings are unchanged."
        ),
        "wallpaperRemoved": wallpaper_removed,
        "lockscreenRemoved": lockscreen_removed
    }))
}

#[tauri::command]
pub async fn reset_local_sync(state: tauri::State<'_, Arc<AppContext>>) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || ledger_maintenance::reset_local_sync_impl(&app))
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

/// `projects` 是行为契约 v1.2 新增的可选顶层参数（项目筛选）；只发 `query` 的旧客户端
/// 照旧得到完整区间聚合。`sessionSort` 不传时按有效 Token 排会话。
#[tauri::command]
pub async fn get_local_behavior_analysis(
    state: tauri::State<'_, Arc<AppContext>>,
    query: LocalStatsQuery,
    projects: Option<Vec<String>>,
    session_sort: Option<SessionSort>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        get_local_behavior_analysis_impl(
            &app,
            query,
            projects.as_deref(),
            session_sort.unwrap_or_default(),
        )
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
                    crate::macos_wallpaper_window::apply_settings(
                        &app_handle_for_wallpaper,
                        &settings,
                    )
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
        "message": pick!("壁纸已更新", "Wallpaper updated"),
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
    Ok(account_sign_out::sign_out(state.inner(), settings_state.inner()).await)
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
    by_day_start: Option<bool>,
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
            by_day_start: by_day_start.unwrap_or(false),
            ..Default::default()
        },
    )
    .await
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
