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

use tauri::{Emitter, Manager};

use app_paths::AppContext;
use main_window::{hide_main_window_to_tray, show_main_window_from_tray};
use settings::AppSettings;
use widget_window::{DesktopWidgetState, WidgetPopoverState};

// 其余模块要用它的 `msg!` 与 `pick!`，所以排在最前。
#[macro_use]
mod language;
mod language_file;

mod account_sign_out;
mod alert_delivery;
mod alert_state;
mod alert_throttle;
mod alert_webhook;
mod app_events;
mod app_paths;
mod app_quit;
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
mod codex_home;
mod cross_process_lock;
mod generation;
mod mcp;
pub use cli::run_cli;
mod commands;
pub(crate) mod db;
mod device_identity;
mod export_files;
mod gateway;
mod gateway_request_log;
mod ledger_identity;
mod ledger_maintenance;
mod ledger_retention;
mod ledger_scan;
mod local_backup;
mod machine_report;
mod main_window;
mod models_dev;
mod number_format;
mod path_picker;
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
mod tray;
// macOS 把数字写在菜单栏标题位，徽章只在 Windows / Linux 托盘上画；单测在所有平台都跑。
#[cfg_attr(all(target_os = "macos", not(test)), allow(dead_code))]
mod tray_badge;
mod tray_panel;
mod tray_status;
mod update_check;
mod usage;
mod usage_anomaly;
mod usage_dimensions_publish;
mod wallpaper;
mod wallpaper_update;
mod widget_window;

fn report_fatal(message: &str) {
    log::error!("{message}");
    eprintln!("{message}");
    #[cfg(target_os = "windows")]
    {
        use windows::core::HSTRING;
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let title = HSTRING::from(pick!("TokenLedger 启动失败", "TokenLedger could not start"));
        let body = HSTRING::from(message);
        unsafe {
            MessageBoxW(None, &body, &title, MB_OK | MB_ICONERROR);
        }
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

fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    match event {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            if main_window::should_hide_main_window_on_close(window.label()) {
                api.prevent_close();
                hide_main_window_to_tray(window.app_handle());
            } else if widget_window::should_hide_widget_window_on_close(window.label()) {
                api.prevent_close();
                widget_window::release_pin(&window.state::<Arc<WidgetPopoverState>>());
                let _ = window.hide();
            } else if window.label() == app_windows::DESKTOP_WIDGET_LABEL {
                // 关掉桌面小组件窗口 = 从桌面移除：开关与托盘菜单勾选一起关闭。
                widget_window::on_desktop_widget_closed(
                    &window.state::<Arc<AppContext>>(),
                    &window.state::<Arc<Mutex<AppSettings>>>(),
                    &window.state::<Arc<DesktopWidgetState>>(),
                );
            }
        }
        tauri::WindowEvent::Moved(position)
            if window.label() == app_windows::DESKTOP_WIDGET_LABEL =>
        {
            widget_window::on_desktop_widget_moved(
                window.state::<Arc<AppContext>>().inner().clone(),
                window.state::<Arc<Mutex<AppSettings>>>().inner().clone(),
                &window.state::<Arc<DesktopWidgetState>>(),
                *position,
            );
        }
        _ => {}
    }
}

pub fn run() {
    let app_ctx = Arc::new(AppContext::new());
    // 启动失败的提示、托盘与通知都可能早于界面加载，先用上次记下的语言。
    language::set_current(language_file::saved(app_ctx.app_data_dir()).unwrap_or_default());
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
                report_fatal(&msg!(
                    "数据库已损坏，且无法安排修复: {e}\n路径: {db_path}",
                    "The database is damaged and a repair could not be scheduled: {e}\nPath: {db_path}",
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
    autostart::sync_on_launch(settings.autostart_enabled);
    let launch_args: Vec<String> = std::env::args().collect();
    let start_minimized =
        main_window::should_start_minimized(settings.start_minimized, &launch_args);

    tauri::Builder::default()
        // Opening TokenLedger again from the Dock/launcher must restore the
        // tray-resident process instead of starting a second scheduler, tray
        // icon, SQLite writer, and cloud-sync loop.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // The plugin receives the secondary launch from its Tokio
            // listener. Window/AppKit operations must be marshalled back
            // to the native main thread or a hidden tray window may stay
            // hidden even though the process is correctly reused.
            let app_handle = app.clone();
            if let Err(error) = app.run_on_main_thread(move || {
                show_main_window_from_tray(&app_handle);
                let _ = app_handle.emit(
                    "single-instance-restore",
                    serde_json::json!({ "source": "launcher" }),
                );
            }) {
                log::warn!("failed to marshal single-instance restore to the main thread: {error}");
            }
        }))
        // Alerts are sent from Rust only; no webview is granted `notification:*`.
        .plugin(tauri_plugin_notification::init())
        // 文件选择框只由 `path_picker::pick_local_path` 在 Rust 侧弹出；capabilities 里不给任何窗口 dialog:*。
        .plugin(tauri_plugin_dialog::init())
        .plugin(log_plugin())
        .manage(app_ctx.clone())
        .manage(gateway_state.clone())
        .manage(settings_state.clone())
        .manage(main_window::TrayWindowState::new())
        .manage(Arc::new(WidgetPopoverState::new()))
        .manage(Arc::new(DesktopWidgetState::new()))
        .manage(app_quit::QuitPrompt::default())
        .on_window_event(on_window_event)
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
                        report_fatal(&msg!(
                            "数据库已损坏，自动修复后仍无法打开: {e}\n路径: {db_path}",
                            "The database is damaged and still cannot be opened after automatic repair: {e}\nPath: {db_path}",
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
            #[cfg(target_os = "macos")]
            main_window::apply_window_material(app.handle());

            let tray_app = app.handle().clone();
            quota::tightest::on_tightest_change(move || {
                if let Some(ctx) = tray_app.try_state::<Arc<AppContext>>() {
                    tray_status::refresh(ctx.inner(), &tray_app);
                }
            });
            if cfg!(target_os = "macos") {
                app_quit::install_menu(app.handle())?;
            }
            tray::install(app.handle())?;

            // Keep the window hidden while the native shell and tray are
            // created. Showing it only after the resolved startup mode is
            // known avoids a visible flash before a persisted minimized
            // setting takes effect; --show still intentionally wins.
            if start_minimized {
                hide_main_window_to_tray(app.handle());
            } else {
                show_main_window_from_tray(app.handle());
            }
            let (widget_open_at_startup, desktop_widget_enabled, desktop_widget_position) =
                settings_state
                    .lock()
                    .map(|guard| {
                        (
                            guard.widget_open_at_startup,
                            guard.desktop_widget_enabled,
                            guard.desktop_widget_position,
                        )
                    })
                    .unwrap_or((false, false, None));
            if widget_open_at_startup {
                let popover_state = app.state::<Arc<WidgetPopoverState>>();
                if let Err(error) = widget_window::show_pinned(app.handle(), &popover_state, None) {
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
                app_ctx.clone(),
                settings_state.clone(),
                app.handle().clone(),
            );
            pricing::feed::start_scheduler(app_ctx.clone(), app.handle().clone());
            update_check::start_scheduler(app_ctx.clone(), app.handle().clone());
            gateway_state.set_paused(gateway_paused_at_launch);
            gateway_state.set_enabled(model_access_at_launch);
            gateway_state.spawn_probe_loop();
            routing_publish::start(
                app_ctx.clone(),
                settings_state.clone(),
                gateway_state.clone(),
            );
            budget::publish::start(app_ctx.clone());
            usage_dimensions_publish::start(app_ctx.clone(), settings_state.clone());

            #[cfg(target_os = "macos")]
            {
                let cfg = settings_state
                    .lock()
                    .map(|guard| guard.clone())
                    .unwrap_or_default();
                if cfg.shows_dynamic_wallpaper() {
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
            local_backup::local_backup_repair_notice,
            local_backup::local_backup_dismiss_repair,
            local_backup::local_backup_resume_pruning,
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
            gateway::gateway_model_speed,
            gateway::gateway_set_health_probe,
            gateway::gateway_probe_providers,
            gateway_request_log::gateway_request_log,
            gateway_request_log::gateway_request_log_export,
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
            commands::list_quota_balance_sources,
            commands::set_quota_balance_source,
            commands::list_quota_experimental_plans,
            commands::set_quota_experimental_plan,
            commands::get_settings,
            commands::save_settings,
            commands::set_ui_language,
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
            path_picker::pick_local_path,
            update_check::get_update_check_status,
            update_check::set_update_check_enabled,
            update_check::check_app_update_now,
            update_check::open_update_release_page,
            commands::get_db_info,
            commands::reveal_exported_file,
            commands::export_usage_csv,
            commands::preview_cleanup_db,
            commands::cleanup_db,
            commands::reset_local_sync,
            commands::refresh_scan,
            commands::scan_inventory::get_scan_inventory,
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
            app_quit::app_quit,
            app_quit::app_quit_prompt_ready,
            main_window::focus_main_window,
            main_window::open_main_settings,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // 退出时窗口逐个销毁：桌面小组件的 close 不能被当成用户“移除”。
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                app.state::<Arc<DesktopWidgetState>>().mark_exiting();
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_main_window_from_tray(app);
            }
        });
}
