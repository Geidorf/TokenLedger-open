// objc 0.2's msg_send! macro still probes the removed `cargo-clippy` cfg.
// This macOS-only compatibility exception can go when that dependency is retired.
#![cfg_attr(target_os = "macos", allow(unexpected_cfgs))]

// TokenLedger — Tauri 2 + React main entry point.
//
// Migration note (2026-06-07): the binary used to be launched via
// `eframe::run_native` in this same function, with the eframe UI living
// in `ui.rs` (now removed). The React frontend in `src/App.tsx` was
// previously dead code because no Tauri runtime was ever started. The
// Tauri 2 builder below makes the React UI canonical and removes the
// eframe dependency from the build.

use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::{Emitter, Manager};

use app_paths::AppContext;
use settings::AppSettings;

mod alert_delivery;
mod alert_state;
mod alert_throttle;
mod alert_webhook;
mod app_paths;
mod app_windows;
mod autostart;
mod blocking_task;
mod bounded_http;
mod budget;
mod cache;
mod cli;
mod cloud_rpc;
mod cloud_snapshot;
mod cross_process_lock;
mod generation;
mod mcp;
pub use cli::run_cli;
mod commands;
mod db;
mod device_identity;
mod gateway;
mod ledger_identity;
mod local_backup;
mod machine_report;
mod models_dev;
mod project_index;
mod query_snapshot;
mod quota;
pub use quota::run_claude_statusline_helper;
mod macos_wallpaper_window;
mod peer_live;
mod peer_sync;
mod peer_wire;
mod period_report;
mod poisoned_lock;
mod private_app_data;
mod private_state;
mod quota_sync;
mod redact;
mod routing_publish;
mod scanner;
mod session_analysis;
mod settings;
mod stable_hash;
mod startup_lock;
mod stats_query;
// macOS 把数字写在菜单栏标题位，徽章只在 Windows / Linux 托盘上画；单测在所有平台都跑。
#[cfg_attr(all(target_os = "macos", not(test)), allow(dead_code))]
mod tray_badge;
mod tray_panel;
mod usage_anomaly;
mod usage_dimensions_publish;
mod wallpaper;
mod widget_window;

struct TrayWindowState {
    hide_generation: crate::generation::Generation,
}

impl TrayWindowState {
    fn new() -> Self {
        Self {
            hide_generation: crate::generation::Generation::new(),
        }
    }

    fn begin_hide(&self) -> u64 {
        self.hide_generation.begin()
    }

    fn cancel_pending_hide(&self) {
        self.hide_generation.cancel_pending();
    }

    // Only macOS defers the hide: leaving fullscreen needs an animation window
    // before the window may disappear, so that timer has to re-check whether a
    // later show/hide already took over. Every other platform hides
    // synchronously and never has a pending hide to lose — but the generation
    // arithmetic itself is platform independent, so the tests below keep
    // exercising it everywhere (same idiom as `should_refresh_lockscreen`).
    #[cfg(any(target_os = "macos", test))]
    fn owns_hide(&self, generation: u64) -> bool {
        self.hide_generation.owns(generation)
    }
}

fn report_fatal(message: &str) {
    log::error!("{message}");
    eprintln!("{message}");
    #[cfg(target_os = "windows")]
    {
        use windows::core::HSTRING;
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let title = HSTRING::from("TokenLedger 启动失败");
        let body = HSTRING::from(message);
        unsafe {
            MessageBoxW(None, &body, &title, MB_OK | MB_ICONERROR);
        }
    }
}

fn block_on_async<T, F>(future: F) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, String>>,
{
    tauri::async_runtime::block_on(future)
}

fn emit_stats_updated(app_handle: &tauri::AppHandle) {
    let _ = app_handle.emit(
        "stats-updated",
        serde_json::json!({ "source": "scheduler" }),
    );
}

fn sync_result_has_stats_changes(result: &serde_json::Value) -> bool {
    ["synced_count", "purged_count"].iter().any(|field| {
        result
            .get(field)
            .and_then(serde_json::Value::as_u64)
            .is_some_and(|count| count > 0)
    })
}

/// 后台用量上传；返回云端是否带回了统计变化。托盘面板「后台同步」关掉时不上传（设置页与
/// 手动同步不受影响），暂停状态在真正上传前才读：扫描途中关掉同步也不会再上传。
fn background_usage_sync(ctx: &AppContext) -> bool {
    if crate::settings::background_sync_paused_now(ctx) {
        return false;
    }
    // 排队等前一次上传期间被暂停时，拿锁后的复验让它不再启动（返回 None）。
    match block_on_async(commands::background_sync_to_supabase_impl(ctx)) {
        Ok(Some(result)) => sync_result_has_stats_changes(&result),
        Ok(None) => false,
        Err(e) => {
            log::debug!("Background cloud sync skipped/failed: {}", e);
            false
        }
    }
}

fn scan_sync_and_notify(
    ctx: &AppContext,
    app_handle: &tauri::AppHandle,
    allow_idle_sync_retry: bool,
) -> bool {
    let db_path = db::get_db_path(ctx);
    if let Err(e) = db::init_db(&db_path) {
        log::error!("background db init failed: {e}");
        return false;
    }
    let prices_before = commands::auto_discovered_price_keys(ctx);
    let mut prices_changed = false;
    let mut stats_changed = false;
    let mut persisted_changes = false;

    let scan_options = scanner::ScanOptions::from_settings(&crate::settings::load_settings(ctx));
    match scanner::run_scan_singleflight(&db_path, &scan_options) {
        Ok(scan) => {
            if scan.joined_existing {
                log::debug!("background scan joined an existing in-flight scan");
                return false;
            }
            let outcome = scan.outcome;
            if outcome.inserted > 0 {
                log::info!("background scan inserted {} rows", outcome.inserted);
                cache::invalidate_all(&db_path);
                stats_changed = true;
                persisted_changes = true;
            }
            prices_changed = commands::auto_discovered_price_keys(ctx) != prices_before;
        }
        Err(e) => {
            log::error!("background scan failed: {e}");
        }
    }

    if persisted_changes || allow_idle_sync_retry {
        stats_changed |= background_usage_sync(ctx);
    }
    if prices_changed {
        let _ = app_handle.emit(
            "prices-updated",
            serde_json::json!({ "source": "scheduler" }),
        );
    }
    if stats_changed || prices_changed {
        emit_stats_updated(app_handle);
        refresh_tray_status(ctx, app_handle);
    }
    stats_changed
}

/// 托盘 tooltip / 菜单栏标题跟随本机“今日”统计（T10.105a，B6）。`pub(crate)` 是因为
/// `commands::refresh_scan`（手动刷新，R-52）也要在同一次调用里立即刷新一次，不必等下一次
/// 后台扫描周期。
pub(crate) fn refresh_tray_status(ctx: &AppContext, app_handle: &tauri::AppHandle) {
    let (tray_text_enabled, tray_text_metric) = app_handle
        .try_state::<Arc<Mutex<AppSettings>>>()
        .and_then(|state| {
            state
                .lock()
                .ok()
                .map(|guard| (guard.tray_text_enabled, guard.tray_text_metric.clone()))
        })
        .unwrap_or_else(|| (false, "cost".to_string()));
    // Budgets read the same local stats, so they are re-checked on every
    // refresh: alerts fire here and near/over budgets add a tooltip line.
    let budget_line = budget::tray_summary(&budget::check_budget_alerts(ctx));
    // Anomaly alerts are off by default and throttle themselves.
    usage_anomaly::check_anomaly_alerts(ctx);
    widget_window::refresh_tray_status(
        ctx,
        app_handle,
        tray_text_enabled,
        &tray_text_metric,
        budget_line,
    );
}

/// 跨日检测（R-52）：与上次记录的本地日历日不同就该立即刷新一次托盘文字（“今日”的统计换了
/// 一天），不必等到下一次到期的扫描/云同步定时器。纯函数，方便单测与故障注入。
fn day_has_changed(previous: chrono::NaiveDate, current: chrono::NaiveDate) -> bool {
    previous != current
}

fn sync_quota_and_notify(ctx: &AppContext, app_handle: &tauri::AppHandle) {
    if quota_sync::background_sync_is_suppressed() {
        log::debug!(
            "Background quota sync is paused after an authentication/keyring failure; explicit settings retry is required"
        );
        return;
    }
    match block_on_async(quota_sync::background_sync_quota_snapshots_impl(ctx)) {
        Ok(status) => {
            let _ = app_handle.emit("quota-sync-updated", status);
        }
        Err(error) => {
            log::debug!("Background quota sync skipped/failed: {error}");
            let status = quota_sync::get_background_quota_snapshot_sync_status_impl(ctx);
            let _ = app_handle.emit("quota-sync-updated", status);
        }
    }
}

fn scheduled_wallpaper_target(settings: &AppSettings) -> Option<&'static str> {
    if !settings.wallpaper_automation_authorized() {
        return None;
    }
    let desktop = settings.wallpaper_desktop_enabled
        && !(cfg!(target_os = "macos") && settings.wallpaper_dynamic_bg_enabled);
    let lockscreen =
        settings.wallpaper_lockscreen_enabled && commands::lockscreen_wallpaper_supported();
    match (desktop, lockscreen) {
        (true, true) => Some("both"),
        (true, false) => Some("desktop"),
        (false, true) => Some("lockscreen"),
        (false, false) => None,
    }
}

#[cfg(any(target_os = "windows", test))]
fn should_refresh_lockscreen(enabled: bool, interval_due: bool, stats_changed: bool) -> bool {
    enabled && (interval_due || stats_changed)
}

#[cfg(target_os = "windows")]
fn lower_background_thread_priority() {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThread() -> *mut std::ffi::c_void;
        fn SetThreadPriority(thread: *mut std::ffi::c_void, priority: i32) -> i32;
    }
    const THREAD_PRIORITY_BELOW_NORMAL: i32 = -1;
    let succeeded = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL) };
    if succeeded == 0 {
        log::warn!(
            "failed to lower background scheduler priority: {}",
            std::io::Error::last_os_error()
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn lower_background_thread_priority() {}

fn publish_query_snapshot(ctx: &AppContext) {
    if let Err(error) = commands::publish_query_snapshot(ctx) {
        log::warn!("query snapshot refresh failed: {error}");
    }
}

fn start_background_scheduler(
    ctx: Arc<AppContext>,
    settings_state: Arc<Mutex<AppSettings>>,
    app_handle: tauri::AppHandle,
) {
    thread::spawn(move || {
        lower_background_thread_priority();
        let initial = settings_state
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default();

        let (wallpaper_removed, lockscreen_removed) = commands::enforce_wallpaper_retention(&ctx);
        if wallpaper_removed > 0 || lockscreen_removed > 0 {
            log::info!(
                "startup wallpaper migration pruned {wallpaper_removed} desktop and {lockscreen_removed} lockscreen history files"
            );
        }

        // Cold start scans local sources immediately, but an unchanged local
        // database must not trigger a surprise cloud/keychain operation.
        // Newly inserted rows still sync through `persisted_changes`; an idle
        // retry is deliberately deferred to the first 15-minute retry window.
        // 托盘面板「后台扫描」关着时冷启动也不扫，等用户手动刷新或重新打开。
        if !initial.background_scan_paused {
            let _ = scan_sync_and_notify(&ctx, &app_handle, false);
        }
        publish_query_snapshot(&ctx);
        // 冷启动无论有没有新行，托盘文字都要先落一次“今日”数字。
        refresh_tray_status(&ctx, &app_handle);
        // Quota transport has its own five-minute cadence. Deferring the first
        // secure-session read keeps a local-only cold start quiet while still
        // preserving the configured background refresh policy.
        if let Some(target) = scheduled_wallpaper_target(&initial) {
            if let Err(e) = commands::perform_wallpaper_update(&ctx, target) {
                log::error!("background wallpaper update failed: {e}");
            } else {
                let _ = app_handle.emit(
                    "wallpaper-updated",
                    serde_json::json!({ "source": "scheduler" }),
                );
            }
        }

        let now = Instant::now();
        let mut next_scan = now + Duration::from_secs(initial.scan_interval_secs);
        let mut next_cloud_sync_retry = now + Duration::from_secs(15 * 60);
        let mut next_desktop = now + Duration::from_secs(initial.desktop_interval_secs);
        let mut next_quota_sync = now + Duration::from_secs(5 * 60);
        let mut next_query_snapshot = now + Duration::from_secs(5 * 60);
        #[cfg(target_os = "windows")]
        let mut next_lockscreen = now + Duration::from_secs(initial.lockscreen_interval_secs);
        let mut current_day = chrono::Local::now().date_naive();
        let mut next_local_backup = now + Duration::from_secs(10 * 60);

        loop {
            let now = Instant::now();
            // 只在 Windows 上把锁屏计时纳入最早到期时间；用 cfg 遮蔽的 `let`
            // 而不是 `let mut` + cfg 块，否则非 Windows 目标会触发 unused_mut，
            // macOS/Ubuntu 的 clippy -D warnings 直接失败。
            let min_next = next_scan.min(next_quota_sync).min(next_desktop);
            #[cfg(target_os = "windows")]
            let min_next = min_next.min(next_lockscreen);
            let sleep_dur = min_next
                .saturating_duration_since(now)
                .clamp(Duration::from_millis(500), Duration::from_secs(15));
            thread::sleep(sleep_dur);
            let now = Instant::now();
            let cfg = settings_state
                .lock()
                .map(|guard| guard.clone())
                .unwrap_or_default();

            // 跨日：不等定时器，当天日历日一变就立即补一次托盘文字（R-52）。
            let today = chrono::Local::now().date_naive();
            if day_has_changed(current_day, today) {
                current_day = today;
                refresh_tray_status(&ctx, &app_handle);
            }

            #[cfg(target_os = "windows")]
            let mut stats_changed = false;
            // 托盘面板「后台扫描」关掉时跳过定时扫描（计时照走，打开后按原节奏继续）；手动刷新照常。
            if now >= next_scan && cfg.background_scan_paused {
                // 扫描停了，上传照旧按 15 分钟重试：网关请求不经扫描也会进账本，之前没传完的也要补传。
                if now >= next_cloud_sync_retry {
                    if background_usage_sync(&ctx) {
                        emit_stats_updated(&app_handle);
                        refresh_tray_status(&ctx, &app_handle);
                    }
                    next_cloud_sync_retry = now + Duration::from_secs(15 * 60);
                }
                next_scan = now + Duration::from_secs(cfg.scan_interval_secs);
            }
            if now >= next_scan {
                let allow_idle_sync_retry = now >= next_cloud_sync_retry;
                let scan_stats_changed =
                    scan_sync_and_notify(&ctx, &app_handle, allow_idle_sync_retry);
                #[cfg(target_os = "windows")]
                {
                    stats_changed = scan_stats_changed;
                }
                #[cfg(not(target_os = "windows"))]
                let _ = scan_stats_changed;
                if allow_idle_sync_retry {
                    next_cloud_sync_retry = now + Duration::from_secs(15 * 60);
                }
                next_scan = now + Duration::from_secs(cfg.scan_interval_secs);
            }

            if now >= next_query_snapshot {
                publish_query_snapshot(&ctx);
                next_query_snapshot = Instant::now() + Duration::from_secs(5 * 60);
            }
            if now >= next_quota_sync {
                // The main window only polls quotas while visible; a tray-resident
                // app still needs a fresh local read for alerts. No keychain retry.
                // 托盘显示最紧额度时同样要后台读一次，否则主窗口不开时数字不会更新。
                let tray_shows_quota = cfg.tray_text_enabled && cfg.tray_text_metric == "quota";
                if tray_shows_quota || quota::alerts::load_settings(ctx.app_data_dir()).enabled {
                    let _ =
                        tauri::async_runtime::block_on(quota::get_local_quota_providers_impl(&ctx));
                    refresh_tray_status(&ctx, &app_handle);
                }
                // 额度读取可能要几秒，同步前重新读暂停状态，不用这一轮开始时的 cfg。
                if !crate::settings::background_sync_paused_now(&ctx) {
                    sync_quota_and_notify(&ctx, &app_handle);
                }
                // Gateway requests land in the ledger without a scan, so
                // budgets get their own five-minute check.
                if !budget::load_settings(ctx.app_data_dir()).rules.is_empty()
                    || usage_anomaly::load_settings(ctx.app_data_dir()).notify
                {
                    refresh_tray_status(&ctx, &app_handle);
                }
                period_report::check_due(&ctx, &app_handle);
                next_quota_sync = now + Duration::from_secs(5 * 60);
            }

            if now >= next_local_backup {
                // Scheduled local backups (local-backup-v1 §5); off by default.
                let gateway = app_handle.state::<Arc<gateway::Gateway>>();
                local_backup::auto::run_if_due(&ctx, &gateway, &gateway::KeyringSecrets);
                next_local_backup = now + Duration::from_secs(10 * 60);
            }

            if now >= next_desktop {
                if cfg.wallpaper_automation_authorized()
                    && cfg.wallpaper_desktop_enabled
                    && !(cfg!(target_os = "macos") && cfg.wallpaper_dynamic_bg_enabled)
                {
                    if let Err(e) = commands::perform_wallpaper_update(&ctx, "desktop") {
                        log::error!("scheduled desktop wallpaper update failed: {e}");
                    } else {
                        let _ = app_handle.emit(
                            "wallpaper-updated",
                            serde_json::json!({ "source": "scheduler" }),
                        );
                    }
                }
                next_desktop = now + Duration::from_secs(cfg.desktop_interval_secs);
            }

            #[cfg(target_os = "windows")]
            if should_refresh_lockscreen(
                cfg.wallpaper_automation_authorized() && cfg.wallpaper_lockscreen_enabled,
                now >= next_lockscreen,
                stats_changed,
            ) {
                if let Err(e) = commands::perform_wallpaper_update(&ctx, "lockscreen") {
                    log::error!("scheduled lockscreen wallpaper update failed: {e}");
                } else {
                    let _ = app_handle.emit(
                        "wallpaper-updated",
                        serde_json::json!({ "source": "scheduler" }),
                    );
                }
                next_lockscreen = now + Duration::from_secs(cfg.lockscreen_interval_secs);
            }
        }
    });
}

fn hide_main_window_to_tray<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    tray_state: &Arc<TrayWindowState>,
) {
    let hide_generation = tray_state.begin_hide();
    // The bump itself is what keeps a later `cancel_pending_hide` monotonic on
    // every platform; only the macOS delayed-hide path reads the value back.
    #[cfg(not(target_os = "macos"))]
    let _ = hide_generation;
    if let Some(window) = app.get_webview_window(app_windows::MAIN_LABEL) {
        #[cfg(target_os = "macos")]
        {
            if window.is_fullscreen().unwrap_or(false) {
                let app = app.clone();
                let w = window.clone();
                let tray_state = tray_state.clone();
                let _ = window.set_fullscreen(false);
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(800)).await;
                    if !tray_state.owns_hide(hide_generation) {
                        return;
                    }
                    let _ = w.hide();
                    let _ = app.set_dock_visibility(false);
                });
            } else {
                let _ = window.hide();
                let _ = app.set_dock_visibility(false);
            }
        }

        #[cfg(not(target_os = "macos"))]
        {
            let _ = window.hide();
        }
    }
}

fn show_main_window_from_tray<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    tray_state: &Arc<TrayWindowState>,
) {
    tray_state.cancel_pending_hide();
    #[cfg(target_os = "macos")]
    {
        // Hiding the last window also leaves the accessory app hidden from
        // macOS. Showing only the WebView is not sufficient when the user
        // reopens the app from the Dock or launcher.
        let _ = app.show();
        let _ = app.set_dock_visibility(true);
    }

    if let Some(window) = app.get_webview_window(app_windows::MAIN_LABEL) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();

        #[cfg(target_os = "macos")]
        activate_macos_application();

        #[cfg(target_os = "windows")]
        activate_windows_window(&window);
    }
}

#[cfg(target_os = "macos")]
#[allow(deprecated)]
fn activate_macos_application() {
    use cocoa::appkit::{NSApplicationActivateIgnoringOtherApps, NSRunningApplication};
    use cocoa::base::nil;

    // Tauri's window focus call brings the NSWindow forward, but a tray-only
    // app can still remain behind the current application. Explicitly
    // activate the running application so clicking “显示窗口” or using
    // --show returns the user to TokenLedger rather than leaving a visible
    // window behind another app.
    unsafe {
        let application = NSRunningApplication::currentApplication(nil);
        let _ = application.activateWithOptions_(NSApplicationActivateIgnoringOtherApps);
    }
}

#[cfg(target_os = "windows")]
fn activate_windows_window<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{BringWindowToTop, SetForegroundWindow};

    let Ok(native_handle) = window.hwnd() else {
        log::debug!("unable to resolve native window handle while restoring from tray");
        return;
    };

    // Tauri's Windows handle comes from the 0.61 Windows crate while the
    // application uses 0.62 for its other Win32 integrations. Both are the
    // transparent HWND pointer ABI; reconstruct only the handle wrapper so
    // the foreground request remains isolated to the Windows build.
    let hwnd = HWND(native_handle.0);
    unsafe {
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
    }
}

fn should_start_minimized(settings_start_minimized: bool, args: &[String]) -> bool {
    if args.iter().any(|arg| arg == "--show") {
        return false;
    }
    settings_start_minimized || args.iter().any(|arg| arg == "--minimized")
}

fn should_hide_main_window_on_close(window_label: &str) -> bool {
    window_label == app_windows::MAIN_LABEL
}

/// 挂件窗口关闭同样只隐藏：它是常驻进程里按需显示的一层，销毁后再创建会
/// 重新加载 Webview 并丢掉用户拖到的位置。
fn should_hide_widget_window_on_close(window_label: &str) -> bool {
    window_label == app_windows::WIDGET_LABEL
}

#[tauri::command]
fn focus_main_window(
    app_handle: tauri::AppHandle,
    tray_state: tauri::State<'_, Arc<TrayWindowState>>,
) -> Result<(), String> {
    let tray_state = tray_state.inner().clone();
    let handle = app_handle.clone();
    app_handle
        .run_on_main_thread(move || show_main_window_from_tray(&handle, &tray_state))
        .map_err(|error| error.to_string())
}

/// 挂件里的“设置”：拉起主窗口并让 React 切到设置页的“桌面挂件”分区（托盘挂件与
/// 桌面小组件的开关都在那里）。
#[tauri::command]
fn open_main_settings(
    app_handle: tauri::AppHandle,
    tray_state: tauri::State<'_, Arc<TrayWindowState>>,
    anchor: Option<String>,
) -> Result<(), String> {
    let anchor = main_settings_anchor(anchor.as_deref());
    let tray_state = tray_state.inner().clone();
    let handle = app_handle.clone();
    app_handle
        .run_on_main_thread(move || {
            show_main_window_from_tray(&handle, &tray_state);
            let _ = handle.emit("open-settings", serde_json::json!({ "anchor": anchor }));
        })
        .map_err(|error| error.to_string())
}

/// 挂件能跳到的设置分区是闭合集合：默认「桌面挂件」，托盘面板关网关时跳「模型接入」。
fn main_settings_anchor(requested: Option<&str>) -> &'static str {
    match requested {
        Some("settings-model-access") => "settings-model-access",
        _ => "settings-widget",
    }
}

fn init_local_cache(db_path: &std::path::Path) {
    if let Ok(conn) = db::get_connection(db_path) {
        if let Err(e) = db::init_local_cache(&conn) {
            log::warn!("local stats cache init failed: {e}");
        }
    }
}

/// 日志后端：`src-tauri` 里有 193 处 `log::`，此前**没有任何接收者**——它们全部写进虚空。
///
/// 目标与取舍：
///
/// - **写到应用日志目录**（`tokenledger.log`），滚写到 2 MiB 后保留上一份（`.1`），不做无限增长；
/// - **默认 `warn`**：193 处里 115 条 warn + 17 条 error，已经覆盖「出问题时要知道的」；info/debug 默认
///   不落盘，避免把扫描细节与路径长期写进磁盘。需要排查时用环境变量临时抬到 `info` / `debug`；
/// - **不接 webview**：前端不通过这个插件写日志（`console.*` 走 `reportError`），所以不需要
///   `plugin:log|log` 权限，也不给 webview 多开一条写盘通道。
///
/// **写日志的一条纪律**：`log::` 的参数会原样落盘。错误串里可能带本机路径或密钥，新写的日志行要么只
/// 写稳定标识（工具名、状态码、计数），要么用 `crate::redact` 的掩码；不要把整段 `Debug` 输出丢进来。
fn log_level_from_env() -> log::LevelFilter {
    match std::env::var("TOKENLEDGER_LOG").ok().as_deref() {
        Some("trace") => log::LevelFilter::Trace,
        Some("debug") => log::LevelFilter::Debug,
        Some("info") => log::LevelFilter::Info,
        Some("warn") => log::LevelFilter::Warn,
        Some("error") => log::LevelFilter::Error,
        Some("off") => log::LevelFilter::Off,
        _ => log::LevelFilter::Warn,
    }
}

fn log_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_log::Builder::new()
        .level(log_level_from_env())
        .targets([
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                file_name: Some("tokenledger".to_string()),
            }),
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
        ])
        .max_file_size(2 * 1024 * 1024)
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
        .build()
}

pub fn run() {
    let app_ctx = Arc::new(AppContext::new());
    let db_path = db::get_db_path(&app_ctx);
    // 单实例插件要到 Builder 才注册。升级后的首次启动会在 init_db 里做迁移，
    // 这时第二次启动如果直接打开账本，会在实例门出现之前撞上写锁。
    let startup_lock =
        startup_lock::acquire_startup_lock(&db_path, startup_lock::STARTUP_LOCK_WAIT);
    // A ledger too damaged to open is rebuilt from the rows that still read
    // (local-backup-v1 §6), but only in setup: a second launch must not move
    // the files a running instance still has open. Anything else stays fatal.
    let ledger_rebuild_deferred = match db::init_db(&db_path) {
        Ok(()) => false,
        Err(error) if local_backup::health::is_corruption(&error) => {
            if let Err(e) = local_backup::health::schedule_rebuild(&app_ctx, true) {
                report_fatal(&format!(
                    "数据库已损坏，且无法安排修复: {e}\n路径: {db_path}",
                    db_path = db_path.display()
                ));
                return;
            }
            true
        }
        Err(e) => {
            report_fatal(&startup_lock::database_busy_message(
                &e.to_string(),
                &db_path,
            ));
            return;
        }
    };
    if !ledger_rebuild_deferred {
        init_local_cache(&db_path);
    }

    let loaded_settings = settings::load_settings(&app_ctx);
    let gateway_state = Arc::new(gateway::Gateway::new(
        &app_ctx.app_data_dir().join("gateway"),
        Arc::new(gateway::KeyringSecrets),
        loaded_settings.gateway_port,
    ));
    // Reconcile crash leftovers even when model access is switched off.
    // Conflicts retain the journal/backups; enabling cannot start the listener
    // until recovery succeeds.
    if let Err(error) = gateway_state.recover_pending_configs() {
        log::warn!("pending gateway configuration recovery failed: {error}");
    }
    let settings = settings::migrate_model_access_once(&app_ctx, loaded_settings, || {
        gateway_state.was_in_use()
    });
    let settings = settings::move_device_filters(
        &app_ctx,
        settings,
        &device_identity::legacy_machine_id(),
        &commands::local_machine_id(&app_ctx),
    );
    let model_access_at_launch = settings.model_access_enabled;
    let gateway_paused_at_launch = settings.gateway_paused;
    let settings_state = Arc::new(Mutex::new(settings.clone()));
    let tray_state = Arc::new(TrayWindowState::new());
    autostart::sync_on_launch(settings.autostart_enabled);
    let launch_args: Vec<String> = std::env::args().collect();
    let start_minimized = should_start_minimized(settings.start_minimized, &launch_args);

    let app_ctx_for_setup = app_ctx.clone();
    let settings_state_for_setup = settings_state.clone();
    let tray_state_for_events = tray_state.clone();
    let tray_state_for_setup = tray_state.clone();
    let tray_state_for_single_instance = tray_state.clone();
    let popover_state = Arc::new(widget_window::WidgetPopoverState::new());
    let popover_state_for_events = popover_state.clone();
    let popover_state_for_setup = popover_state.clone();
    let desktop_state = Arc::new(widget_window::DesktopWidgetState::new());
    let desktop_state_for_events = desktop_state.clone();
    let desktop_state_for_setup = desktop_state.clone();
    let desktop_state_for_run = desktop_state.clone();
    let app_ctx_for_events = app_ctx.clone();
    let settings_state_for_events = settings_state.clone();
    let gateway_for_setup = gateway_state.clone();

    tauri::Builder::default()
        // Opening TokenLedger again from the Dock/launcher must restore the
        // tray-resident process instead of starting a second scheduler, tray
        // icon, SQLite writer, and cloud-sync loop.
        .plugin(tauri_plugin_single_instance::init(
            move |app, _argv, _cwd| {
                // The plugin receives the secondary launch from its Tokio
                // listener. Window/AppKit operations must be marshalled back
                // to the native main thread or a hidden tray window may stay
                // hidden even though the process is correctly reused.
                let app_handle = app.clone();
                let tray_state = tray_state_for_single_instance.clone();
                if let Err(error) = app.run_on_main_thread(move || {
                    show_main_window_from_tray(&app_handle, &tray_state);
                    let _ = app_handle.emit(
                        "single-instance-restore",
                        serde_json::json!({ "source": "launcher" }),
                    );
                }) {
                    log::warn!(
                        "failed to marshal single-instance restore to the main thread: {error}"
                    );
                }
            },
        ))
        // Alerts are sent from Rust only; no webview is granted `notification:*`.
        .plugin(tauri_plugin_notification::init())
        .plugin(log_plugin())
        .manage(app_ctx.clone())
        .manage(gateway_state.clone())
        .manage(settings_state.clone())
        .manage(tray_state)
        .manage(popover_state)
        .manage(desktop_state)
        .on_window_event(move |window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                if should_hide_main_window_on_close(window.label()) {
                    api.prevent_close();
                    hide_main_window_to_tray(window.app_handle(), &tray_state_for_events);
                } else if should_hide_widget_window_on_close(window.label()) {
                    api.prevent_close();
                    widget_window::release_pin(&popover_state_for_events);
                    let _ = window.hide();
                } else if window.label() == app_windows::DESKTOP_WIDGET_LABEL {
                    // 关掉桌面小组件窗口 = 从桌面移除：开关与托盘菜单勾选一起关闭。
                    widget_window::on_desktop_widget_closed(
                        &app_ctx_for_events,
                        &settings_state_for_events,
                        &desktop_state_for_events,
                    );
                }
            }
            tauri::WindowEvent::Moved(position)
                if window.label() == app_windows::DESKTOP_WIDGET_LABEL =>
            {
                widget_window::on_desktop_widget_moved(
                    app_ctx_for_events.clone(),
                    settings_state_for_events.clone(),
                    &desktop_state_for_events,
                    *position,
                );
            }
            _ => {}
        })
        .setup(move |app| {
            // Only the primary instance gets here, before the scheduler or any
            // window opens the ledger: a rebuild the user scheduled from the
            // settings page swaps the database file now.
            {
                let ctx = app.state::<Arc<AppContext>>();
                let db_path = db::get_db_path(&ctx);
                local_backup::health::run_pending(&ctx, &db_path);
                if ledger_rebuild_deferred {
                    if let Err(e) = db::init_db(&db_path) {
                        report_fatal(&format!(
                            "数据库已损坏，自动修复后仍无法打开: {e}\n路径: {db_path}",
                            db_path = db_path.display()
                        ));
                        std::process::exit(1);
                    }
                    init_local_cache(&db_path);
                }
            }
            // 单实例门已经建立，启动期的账本重活也做完了。此后再启动的进程
            // 会由插件移交，不必继续占着启动锁。
            drop(startup_lock);
            // macOS: back the transparent window (see tauri.macos.conf.json,
            // which sets transparent + Overlay titlebar) with a native
            // NSVisualEffect material so the chrome reads as frosted glass.
            // Progressive enhancement — any failure is logged and ignored so a
            // styling issue can never block startup. No-op on Windows/Linux.
            #[cfg(target_os = "macos")]
            {
                use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
                if let Some(window) = app.get_webview_window(app_windows::MAIN_LABEL) {
                    if let Err(e) =
                        apply_vibrancy(&window, NSVisualEffectMaterial::Sidebar, None, None)
                    {
                        log::warn!("apply_vibrancy failed: {e}");
                    }
                }
            }

            let tray_app = app.handle().clone();
            quota::tightest::on_tightest_change(move || {
                if let Some(ctx) = tray_app.try_state::<Arc<AppContext>>() {
                    refresh_tray_status(ctx.inner(), &tray_app);
                }
            });
            // Create System Tray
            let quit_i = tauri::menu::MenuItemBuilder::with_id("quit", "退出").build(app)?;
            let show_i = tauri::menu::MenuItemBuilder::with_id("show", "显示窗口").build(app)?;
            let widget_i = tauri::menu::MenuItemBuilder::with_id("widget", "显示 / 隐藏托盘挂件")
                .build(app)?;
            let (desktop_widget_enabled, desktop_widget_position) = settings_state_for_setup
                .lock()
                .map(|guard| (guard.desktop_widget_enabled, guard.desktop_widget_position))
                .unwrap_or((false, None));
            // 勾选项直接表达“桌面上现在有没有小组件”，和设置页开关是同一个持久化字段。
            let desktop_i = tauri::menu::CheckMenuItemBuilder::with_id(
                "desktop-widget",
                "桌面小组件（长驻桌面）",
            )
            .checked(desktop_widget_enabled)
            .build(app)?;
            desktop_state_for_setup.set_menu_item(desktop_i.clone());
            let sampling_i =
                tauri::menu::MenuItemBuilder::with_id("content-sampling-status", "内容采样已关闭")
                    .enabled(false)
                    .build(app)?;
            let stop_sampling_i = tauri::menu::MenuItemBuilder::with_id(
                "content-sampling-stop",
                "停止采样并删除样本",
            )
            .enabled(false)
            .build(app)?;
            let sampling_gateway = gateway_for_setup.clone();
            let sampling_notice = sampling_i.clone();
            let sampling_stop = stop_sampling_i.clone();
            tauri::async_runtime::spawn(async move {
                let mut previous = None;
                loop {
                    use gateway::SamplingActivity;
                    let (activity, can_stop) = sampling_gateway.content_sampling_tray_state();
                    if previous != Some((activity, can_stop)) {
                        let _ = sampling_notice.set_text(match activity {
                            SamplingActivity::Active => "正在采样请求内容",
                            SamplingActivity::Paused => "内容采样已暂停",
                            SamplingActivity::Off => "内容采样已关闭",
                        });
                        let _ = sampling_stop.set_enabled(can_stop);
                        previous = Some((activity, can_stop));
                    }
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
            });
            let menu_separator = tauri::menu::PredefinedMenuItem::separator(app)?;
            let menu = tauri::menu::MenuBuilder::new(app)
                .items(&[
                    &show_i,
                    &widget_i,
                    &desktop_i,
                    &sampling_i,
                    &stop_sampling_i,
                    &menu_separator,
                    &quit_i,
                ])
                .build()?;

            // 指向托盘 = 临时弹出挂件（不抢焦点，移开即收起）；单击托盘 = 钉住 / 收起
            //（参考 ClaudeBar / token-monitor 的菜单栏弹窗）；Windows 双击仍然打开主窗口，
            // 菜单“显示窗口”两端通用。
            let tray_state_for_menu = tray_state_for_setup.clone();
            let tray_state_for_icon = tray_state_for_setup.clone();
            let popover_state_for_menu = popover_state_for_setup.clone();
            let popover_state_for_icon = popover_state_for_setup.clone();
            let settings_state_for_menu = settings_state_for_setup.clone();
            let settings_state_for_icon = settings_state_for_setup.clone();
            let app_ctx_for_menu = app_ctx_for_setup.clone();
            let desktop_state_for_menu = desktop_state_for_setup.clone();
            // macOS 菜单栏由系统给模板图标着色，随明暗菜单栏保持清晰。
            let tray_icon = if cfg!(target_os = "macos") {
                tauri::include_image!("icons/tray-template.png")
            } else {
                tauri::include_image!("icons/32x32.png")
            };
            let _tray = tauri::tray::TrayIconBuilder::with_id(widget_window::TRAY_ID)
                .icon(tray_icon)
                .icon_as_template(cfg!(target_os = "macos"))
                .tooltip("TokenLedger · 悬停或单击查看托盘挂件 · 菜单显示窗口或退出")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "quit" => {
                        let (model_access_enabled, quit_protection) = settings_state_for_menu
                            .lock()
                            .map(|guard| {
                                (
                                    guard.model_access_enabled,
                                    guard.gateway_quit_protection.clone(),
                                )
                            })
                            .unwrap_or((false, "ask".to_string()));
                        let gateway = app.state::<Arc<gateway::Gateway>>();
                        if model_access_enabled
                            && quit_protection == "restore"
                            && gateway.was_in_use()
                        {
                            if let Err(error) = gateway.restore_connected_agents() {
                                log::warn!("failed to restore connected agents on quit: {error}");
                            }
                        }
                        desktop_state_for_menu.mark_exiting();
                        app.exit(0);
                    }
                    "show" => {
                        show_main_window_from_tray(app, &tray_state_for_menu);
                    }
                    "widget" => {
                        let _ = widget_window::toggle_on_main_thread(
                            app,
                            &popover_state_for_menu,
                            None,
                        );
                    }
                    "content-sampling-stop" => {
                        use alert_delivery::{AlertNotifier, TauriNotifier};

                        let gateway = app.state::<Arc<gateway::Gateway>>().inner().clone();
                        let notifier = TauriNotifier(app.clone());
                        std::mem::drop(tauri::async_runtime::spawn_blocking(move || {
                            gateway.stop_content_sampling_from_tray(|error| {
                                if notifier.notify("内容采样", &error).is_err() {
                                    eprintln!(
                                        "Failed to display the content sampling notification"
                                    );
                                }
                            });
                        }));
                    }
                    "desktop-widget" => {
                        let enabled = settings_state_for_menu
                            .lock()
                            .map(|guard| guard.desktop_widget_enabled)
                            .unwrap_or(false);
                        if let Err(error) = widget_window::set_desktop_widget_enabled_impl(
                            app,
                            &app_ctx_for_menu,
                            &settings_state_for_menu,
                            &desktop_state_for_menu,
                            !enabled,
                        ) {
                            log::warn!("desktop widget toggle failed: {error}");
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(move |tray, event| match event {
                    tauri::tray::TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        position,
                        ..
                    } => {
                        let action = settings_state_for_icon
                            .lock()
                            .map(|guard| guard.tray_click_action.clone())
                            .unwrap_or_else(|_| "panel".to_string());
                        if action == "window" {
                            let _ = widget_window::dismiss_on_main_thread(
                                tray.app_handle(),
                                &popover_state_for_icon,
                            );
                            show_main_window_from_tray(tray.app_handle(), &tray_state_for_icon);
                        } else {
                            let anchor = widget_window::Anchor::point(position.x, position.y);
                            let _ = widget_window::toggle_on_main_thread(
                                tray.app_handle(),
                                &popover_state_for_icon,
                                Some(anchor),
                            );
                        }
                    }
                    tauri::tray::TrayIconEvent::DoubleClick {
                        button: tauri::tray::MouseButton::Left,
                        ..
                    } => {
                        // 双击前总会先收到一次单击：把挂件收回去再开主窗口，避免两层叠着。
                        let _ = widget_window::dismiss_on_main_thread(
                            tray.app_handle(),
                            &popover_state_for_icon,
                        );
                        show_main_window_from_tray(tray.app_handle(), &tray_state_for_icon);
                    }
                    tauri::tray::TrayIconEvent::Enter { position, .. } => {
                        let (hover_enabled, dwell_ms) = settings_state_for_icon
                            .lock()
                            .map(|guard| {
                                (guard.tray_hover_widget_enabled, guard.tray_hover_delay_ms)
                            })
                            .unwrap_or((true, settings::DEFAULT_TRAY_HOVER_DELAY_MS));
                        if hover_enabled {
                            let anchor = widget_window::Anchor::point(position.x, position.y);
                            let _ = widget_window::on_tray_enter(
                                tray.app_handle(),
                                &popover_state_for_icon,
                                anchor,
                                dwell_ms,
                            );
                        }
                    }
                    tauri::tray::TrayIconEvent::Leave { .. } => {
                        widget_window::on_tray_leave(tray.app_handle(), &popover_state_for_icon);
                    }
                    _ => {}
                })
                .build(app)?;

            // Keep the window hidden while the native shell and tray are
            // created. Showing it only after the resolved startup mode is
            // known avoids a visible flash before a persisted minimized
            // setting takes effect; --show still intentionally wins.
            if start_minimized {
                hide_main_window_to_tray(app.handle(), &tray_state_for_setup);
            } else {
                show_main_window_from_tray(app.handle(), &tray_state_for_setup);
            }
            let widget_open_at_startup = settings_state_for_setup
                .lock()
                .map(|guard| guard.widget_open_at_startup)
                .unwrap_or(false);
            if widget_open_at_startup {
                if let Err(error) =
                    widget_window::show_pinned(app.handle(), &popover_state_for_setup, None)
                {
                    log::warn!("widget window could not be shown at startup: {error}");
                }
            }
            if desktop_widget_enabled {
                if let Err(error) =
                    widget_window::show_desktop_widget(app.handle(), desktop_widget_position)
                {
                    log::warn!("desktop widget could not be shown at startup: {error}");
                }
            }

            alert_delivery::install_notifier(Box::new(alert_delivery::TauriNotifier(
                app.handle().clone(),
            )));

            // Background scheduler (scan, sync, wallpaper) — owned by the
            // Tauri process for its lifetime.
            start_background_scheduler(
                app_ctx_for_setup.clone(),
                settings_state_for_setup.clone(),
                app.handle().clone(),
            );
            commands::start_price_table_updates(app_ctx_for_setup.clone(), app.handle().clone());
            gateway_for_setup.set_paused(gateway_paused_at_launch);
            gateway_for_setup.set_enabled(model_access_at_launch);
            gateway_for_setup.spawn_probe_loop();
            routing_publish::start(
                app_ctx_for_setup.clone(),
                settings_state_for_setup.clone(),
                gateway_for_setup.clone(),
            );
            budget::publish::start(app_ctx_for_setup.clone());
            usage_dimensions_publish::start(
                app_ctx_for_setup.clone(),
                settings_state_for_setup.clone(),
            );

            #[cfg(target_os = "macos")]
            {
                let cfg = settings_state_for_setup
                    .lock()
                    .map(|guard| guard.clone())
                    .unwrap_or_default();
                if cfg.wallpaper_automation_authorized()
                    && cfg.wallpaper_desktop_enabled
                    && cfg.wallpaper_dynamic_bg_enabled
                {
                    if let Err(error) = macos_wallpaper_window::show_wallpaper_window(app.handle())
                    {
                        log::error!("dynamic wallpaper window could not be shown: {error}");
                    }
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_autostart_status,
            commands::set_autostart_enabled,
            commands::external_ledger_import::external_ledger_import_status,
            commands::external_ledger_import::external_ledger_import_run,
            commands::external_ledger_import::external_ledger_import_clear,
            peer_sync::peer_sync_get_config,
            peer_sync::peer_sync_save_config,
            peer_sync::peer_sync_preview,
            peer_sync::peer_sync_import_providers,
            commands::peer_shared::peer_sync_shared_list,
            commands::peer_shared::peer_sync_shared_pull,
            commands::peer_shared::peer_sync_shared_clear,
            local_backup::local_backup_status,
            local_backup::local_backup_export,
            local_backup::local_backup_list,
            local_backup::local_backup_preview,
            local_backup::local_backup_apply,
            local_backup::local_backup_save_auto,
            local_backup::local_backup_run_auto_now,
            local_backup::local_backup_db_check,
            local_backup::local_backup_db_repair,
            local_backup::local_backup_quit,
            peer_live::peer_live_snapshot,
            routing_publish::routing_publish_status,
            usage_dimensions_publish::usage_dimensions_publish_status,
            gateway::gateway_legacy_inspect,
            gateway::gateway_legacy_restore,
            gateway::gateway_set_model_access,
            gateway::gateway_status,
            gateway::gateway_set_port,
            gateway::gateway_set_paused,
            gateway::gateway_restore_connected_agents,
            gateway::gateway_list_providers,
            gateway::gateway_upsert_provider,
            gateway::gateway_set_provider_key,
            gateway::gateway_delete_provider,
            gateway::gateway_recent_requests,
            gateway::gateway_codex_inspect,
            gateway::gateway_codex_preview,
            gateway::gateway_codex_apply,
            gateway::gateway_codex_restore,
            gateway::gateway_agent_inspect,
            gateway::gateway_agent_preview,
            gateway::gateway_agent_apply,
            gateway::gateway_agent_restore,
            gateway::gateway_list_routing_groups,
            gateway::gateway_upsert_routing_group,
            gateway::gateway_delete_routing_group,
            gateway::gateway_recent_route_decisions,
            gateway::gateway_routing_cooldowns,
            gateway::gateway_provider_health,
            gateway::gateway_set_health_probe,
            gateway::gateway_probe_providers,
            commands::gateway_request_log::gateway_request_log,
            commands::gateway_request_log::gateway_request_log_export,
            gateway::content_sampling_commands::gateway_content_sampling_status,
            gateway::content_sampling_commands::gateway_set_content_sampling,
            gateway::content_sampling_commands::gateway_read_content_sample,
            gateway::content_sampling_commands::gateway_delete_content_samples,
            gateway::gateway_routing_feed,
            gateway::gateway_external_feed,
            gateway::gateway_reveal_local_token,
            commands::get_app_version,
            commands::get_device_id,
            commands::preview_claude_statusline_setup,
            commands::apply_claude_statusline_setup,
            commands::restore_claude_statusline_setup,
            commands::get_claude_quota_setup,
            commands::detect_quota_sources,
            commands::detect_scan_agents,
            commands::list_quota_balance_sources,
            commands::set_quota_balance_source,
            commands::list_quota_experimental_plans,
            commands::set_quota_experimental_plan,
            commands::get_settings,
            commands::save_settings,
            quota_sync::get_quota_providers,
            quota::get_local_quota_providers,
            quota_sync::retry_quota_providers,
            quota::retry_local_quota_providers,
            quota::custom::list_custom_quota_endpoints,
            quota::custom::upsert_custom_quota_endpoint,
            quota::custom::delete_custom_quota_endpoint,
            quota::authorize_claude_native_quota,
            quota::authorize_antigravity_quota,
            quota::alerts::get_quota_alert_settings,
            quota::alerts::set_quota_alert_settings,
            budget::get_budget_settings,
            budget::set_budget_settings,
            budget::get_budget_status,
            period_report::get_period_report_settings,
            period_report::set_period_report_settings,
            usage_anomaly::get_usage_anomalies,
            usage_anomaly::get_usage_anomaly_settings,
            usage_anomaly::set_usage_anomaly_settings,
            commands::alert_webhooks::get_alert_webhooks,
            commands::alert_webhooks::set_alert_webhooks_enabled,
            commands::alert_webhooks::save_alert_webhook,
            commands::alert_webhooks::delete_alert_webhook,
            alert_webhook::test_alert_webhook,
            quota_sync::get_quota_snapshot_sync_status,
            quota_sync::set_quota_snapshot_sync_enabled,
            quota_sync::sync_quota_snapshots_now,
            quota_sync::delete_quota_snapshot_provider,
            quota_sync::clear_quota_snapshots,
            commands::get_prices,
            commands::save_prices,
            commands::reset_prices,
            commands::get_price_migration_notice,
            commands::dismiss_price_migration_notice,
            commands::get_price_table_status,
            commands::check_price_table_update,
            commands::set_price_table_auto_update,
            models_dev::search_models_dev_prices,
            commands::get_db_info,
            commands::export_db_csv,
            commands::export_usage_csv,
            commands::cleanup_db,
            commands::reset_local_sync,
            commands::refresh_scan,
            commands::get_usage_details,
            commands::get_local_behavior_analysis,
            project_index::get_project_dimension_status,
            project_index::set_project_dimension,
            project_index::rebuild_project_index,
            session_analysis::get_local_session_analysis,
            session_analysis::cancel_local_session_analysis,
            commands::get_entity_dashboard,
            commands::update_wallpaper,
            commands::wallpaper_preview::preview_wallpaper,
            commands::get_cloud_config,
            commands::save_cloud_config,
            commands::get_cloud_status,
            commands::supabase_sign_in,
            commands::supabase_sign_up,
            commands::supabase_sign_out,
            commands::sync_to_supabase,
            commands::get_cached_stats,
            commands::cleanup_wallpaper,
            commands::reclaim_db_space,
            widget_window::hide_widget_window,
            widget_window::widget_pointer_hover,
            widget_window::set_desktop_widget_enabled,
            tray_panel::tray_panel_status,
            tray_panel::tray_panel_toggle,
            focus_main_window,
            open_main_settings,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        // Underscore-prefixed because only the macOS arm consumes them: every
        // other target compiles this closure with an empty body.
        .run(move |_app, event| {
            // 退出时窗口逐个销毁：桌面小组件的 close 不能被当成用户“移除”。
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                desktop_state_for_run.mark_exiting();
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                let tray_state = _app.state::<Arc<TrayWindowState>>();
                show_main_window_from_tray(_app, tray_state.inner());
            }
        });
}

#[cfg(test)]
mod scheduler_tests {
    use super::*;

    #[test]
    fn widgets_can_only_open_the_two_allowed_settings_sections() {
        assert_eq!(main_settings_anchor(None), "settings-widget");
        assert_eq!(
            main_settings_anchor(Some("settings-model-access")),
            "settings-model-access"
        );
        assert_eq!(
            main_settings_anchor(Some("settings-cloud")),
            "settings-widget"
        );
    }

    #[test]
    fn lockscreen_only_settings_schedule_work_on_windows_only() {
        let settings = AppSettings {
            wallpaper_desktop_enabled: false,
            wallpaper_lockscreen_enabled: true,
            ..Default::default()
        };

        let expected = if cfg!(target_os = "windows") {
            Some("lockscreen")
        } else {
            None
        };
        assert_eq!(scheduled_wallpaper_target(&settings), expected);
    }

    #[test]
    fn existing_lockscreen_true_setting_cannot_expand_non_windows_startup_target() {
        let settings = AppSettings {
            wallpaper_desktop_enabled: true,
            wallpaper_lockscreen_enabled: true,
            ..Default::default()
        };

        let expected = if cfg!(target_os = "windows") {
            Some("both")
        } else {
            Some("desktop")
        };
        assert_eq!(scheduled_wallpaper_target(&settings), expected);
    }

    #[test]
    fn default_lockscreen_setting_matches_compiled_platform_capability() {
        assert!(!AppSettings::default().wallpaper_lockscreen_enabled);
    }

    #[test]
    fn legacy_enabled_wallpaper_is_inert_until_consent() {
        let settings = AppSettings {
            wallpaper_consent_version: 0,
            wallpaper_desktop_enabled: true,
            wallpaper_lockscreen_enabled: true,
            ..Default::default()
        };
        assert_eq!(scheduled_wallpaper_target(&settings), None);
    }

    #[test]
    fn macos_dynamic_wallpaper_does_not_schedule_fake_raster_updates() {
        let settings = AppSettings {
            wallpaper_desktop_enabled: true,
            wallpaper_dynamic_bg_enabled: true,
            ..Default::default()
        };
        let expected = if cfg!(target_os = "macos") {
            None
        } else {
            Some("desktop")
        };
        assert_eq!(scheduled_wallpaper_target(&settings), expected);
    }

    #[test]
    fn changed_stats_refresh_an_enabled_lockscreen_before_the_interval() {
        assert!(should_refresh_lockscreen(true, false, true));
        assert!(should_refresh_lockscreen(true, true, false));
        assert!(!should_refresh_lockscreen(false, true, true));
        assert!(!should_refresh_lockscreen(true, false, false));
    }

    #[test]
    fn a_new_local_calendar_day_asks_for_an_immediate_tray_refresh() {
        // R-52：跨日后不等下一次扫描周期，当天日历日一变就该刷新。
        let day1 = chrono::NaiveDate::from_ymd_opt(2026, 9, 25).unwrap();
        let day2 = chrono::NaiveDate::from_ymd_opt(2026, 9, 26).unwrap();
        assert!(day_has_changed(day1, day2));
        assert!(!day_has_changed(day1, day1));
    }

    #[test]
    fn sync_results_only_report_stats_changes_for_completed_writes_or_purges() {
        assert!(!sync_result_has_stats_changes(&serde_json::json!({})));
        assert!(!sync_result_has_stats_changes(&serde_json::json!({
            "synced_count": 0,
            "purged_count": 0
        })));
        assert!(sync_result_has_stats_changes(&serde_json::json!({
            "synced_count": 1,
            "purged_count": 0
        })));
        assert!(sync_result_has_stats_changes(&serde_json::json!({
            "synced_count": 0,
            "purged_count": 1
        })));
    }

    #[test]
    fn explicit_show_overrides_persisted_minimized_setting() {
        let args = vec!["tokenledger".to_string(), "--show".to_string()];
        assert!(!should_start_minimized(true, &args));
    }

    #[test]
    fn explicit_show_wins_when_minimized_is_also_present() {
        let args = vec![
            "tokenledger".to_string(),
            "--minimized".to_string(),
            "--show".to_string(),
        ];
        assert!(!should_start_minimized(false, &args));
    }

    #[test]
    fn minimized_flag_hides_window_without_persisted_setting() {
        let args = vec!["tokenledger".to_string(), "--minimized".to_string()];
        assert!(should_start_minimized(false, &args));
    }

    #[test]
    fn default_launch_remains_visible_without_minimized_setting_or_flag() {
        let args = vec!["tokenledger".to_string()];
        assert!(!should_start_minimized(false, &args));
    }

    #[test]
    fn only_the_main_window_close_is_routed_to_the_tray() {
        assert!(should_hide_main_window_on_close("main"));
        assert!(!should_hide_main_window_on_close("wallpaper"));
        assert!(!should_hide_main_window_on_close("settings"));
        assert!(!should_hide_main_window_on_close("widget"));
    }

    #[test]
    fn closing_the_widget_only_hides_it() {
        assert!(should_hide_widget_window_on_close("widget"));
        assert!(!should_hide_widget_window_on_close("main"));
        assert!(!should_hide_widget_window_on_close("wallpaper"));
    }

    #[test]
    fn restoring_from_tray_invalidates_a_deferred_fullscreen_hide() {
        let state = TrayWindowState::new();
        let pending_hide = state.begin_hide();
        assert!(state.owns_hide(pending_hide));

        state.cancel_pending_hide();

        assert!(!state.owns_hide(pending_hide));
    }

    #[test]
    fn a_new_hide_request_supersedes_an_older_deferred_hide() {
        let state = TrayWindowState::new();
        let first = state.begin_hide();
        let second = state.begin_hide();

        assert!(!state.owns_hide(first));
        assert!(state.owns_hide(second));
    }
}
