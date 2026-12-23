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
use std::time::Duration;

use tauri::{Emitter, Manager};

use app_paths::AppContext;

mod alert_delivery;
mod alert_state;
mod alert_throttle;
mod alert_webhook;
mod app_events;
mod app_paths;
mod app_windows;
mod autostart;
mod background_scheduler;
mod background_thread;
mod blocking_task;
mod bounded_http;
mod budget;
mod cache;
mod cli;
mod cloud_rpc;
mod cloud_session;
mod cloud_snapshot;
mod cloud_stats;
mod cloud_sync;
mod cross_process_lock;
mod generation;
mod mcp;
pub use cli::run_cli;
mod commands;
pub(crate) mod db;
mod device_identity;
mod gateway;
mod ledger_identity;
mod ledger_scan;
mod local_backup;
mod machine_report;
mod models_dev;
mod project_index;
mod query_snapshot;
mod quota;
pub use quota::run_claude_statusline_helper;
#[cfg(target_os = "macos")]
mod macos_wallpaper_window;
mod peer_live;
mod peer_sync;
mod peer_wire;
mod period_report;
mod poisoned_lock;
mod pricing;
mod private_app_data;
mod private_state;
mod quota_sync;
mod quota_sync_state;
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
mod tray_status;
mod usage;
mod usage_anomaly;
mod usage_dimensions_publish;
mod wallpaper;
mod wallpaper_update;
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
    let db_path = app_ctx.db_path();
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
        &device_identity::local_machine_id(&app_ctx),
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
                let db_path = ctx.db_path();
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
                    tray_status::refresh(ctx.inner(), &tray_app);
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
            background_scheduler::start_background_scheduler(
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
            usage::external_ledger_import::external_ledger_import_status,
            usage::external_ledger_import::external_ledger_import_run,
            usage::external_ledger_import::external_ledger_import_clear,
            peer_sync::peer_sync_get_config,
            peer_sync::peer_sync_save_config,
            peer_sync::peer_sync_preview,
            peer_sync::peer_sync_import_providers,
            peer_sync::shared::peer_sync_shared_list,
            peer_sync::shared::peer_sync_shared_pull,
            peer_sync::shared::peer_sync_shared_clear,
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
            commands::set_budget_settings,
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
            wallpaper_update::preview::preview_wallpaper,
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
mod window_tests {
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
    fn default_lockscreen_setting_matches_compiled_platform_capability() {
        assert!(!settings::AppSettings::default().wallpaper_lockscreen_enabled);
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
