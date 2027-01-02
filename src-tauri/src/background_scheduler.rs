//! 后台调度：冷启动扫描之后，按各自周期扫描、同步、读额度、出周报、备份与换壁纸。
//!
//! 这里只决定「什么时候做」，每件事怎么做都在各自的模块里。

use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::{Emitter, Manager};

use crate::app_paths::AppContext;
use crate::ledger_scan::{self, LedgerScanError};
use crate::settings::{self, AppSettings};
use crate::usage::DayStart;
use crate::{
    background_thread, budget, cloud_sync, gateway, local_backup, period_report, quota, quota_sync,
    quota_sync_state, tray_status, usage, usage_anomaly, wallpaper_update,
};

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
    if settings::background_sync_paused_now(ctx) {
        return false;
    }
    // 排队等前一次上传期间被暂停时，拿锁后的复验让它不再启动（返回 None）。
    match block_on_async(cloud_sync::background_sync_to_supabase_impl(ctx)) {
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
    let mut prices_changed = false;
    let mut stats_changed = false;

    match ledger_scan::scan(ctx) {
        Ok(scan) if scan.joined_existing => {
            log::debug!("background scan joined an existing in-flight scan");
            return false;
        }
        Ok(scan) => {
            if scan.outcome.inserted > 0 {
                log::info!("background scan inserted {} rows", scan.outcome.inserted);
                stats_changed = true;
            }
            prices_changed = scan.prices_changed;
        }
        Err(LedgerScanError::Ledger(error)) => {
            log::error!("background db init failed: {error}");
            return false;
        }
        Err(LedgerScanError::Scan(error)) => {
            log::error!("background scan failed: {error}");
        }
    }

    if stats_changed || allow_idle_sync_retry {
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
        tray_status::refresh(ctx, app_handle);
    }
    stats_changed
}

/// 「今日、本周、本月」所属的日子：日历日（本月、今年在零点换）与用户设定起始时刻之下的「今日」。
/// 任一个变了，托盘、各窗口与查询快照都该立即换新，不等下一次到期的扫描或同步（R-52）。
fn period_days(
    now: chrono::NaiveDateTime,
    day_start: DayStart,
) -> (chrono::NaiveDate, chrono::NaiveDate) {
    (now.date(), day_start.day_of(now))
}

fn sync_quota_and_notify(ctx: &AppContext, app_handle: &tauri::AppHandle) {
    if quota_sync_state::background_sync_is_suppressed() {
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
        settings.wallpaper_lockscreen_enabled && wallpaper_update::lockscreen_wallpaper_supported();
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

pub(crate) fn start_background_scheduler(
    ctx: Arc<AppContext>,
    settings_state: Arc<Mutex<AppSettings>>,
    app_handle: tauri::AppHandle,
) {
    thread::spawn(move || {
        background_thread::lower_priority();
        let initial = settings_state
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default();

        let (wallpaper_removed, lockscreen_removed) =
            wallpaper_update::enforce_wallpaper_retention(&ctx);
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
        usage::refresh_query_snapshot(&ctx);
        // 冷启动无论有没有新行，托盘文字都要先落一次“今日”数字。
        tray_status::refresh(&ctx, &app_handle);
        // Quota transport has its own five-minute cadence. Deferring the first
        // secure-session read keeps a local-only cold start quiet while still
        // preserving the configured background refresh policy.
        if let Some(target) = scheduled_wallpaper_target(&initial) {
            if let Err(e) = wallpaper_update::perform_wallpaper_update(&ctx, target) {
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
        let mut current_days = period_days(
            chrono::Local::now().naive_local(),
            DayStart::from_hour(initial.day_rollover_hour),
        );
        let mut next_local_backup = now + Duration::from_secs(10 * 60);
        let mut next_routing_budget = now;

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

            let days = period_days(
                chrono::Local::now().naive_local(),
                DayStart::from_hour(cfg.day_rollover_hour),
            );
            if days != current_days {
                current_days = days;
                // 快照先换新，命令行才不会在新的一天里还说「未知」；再让各窗口重读。
                usage::refresh_query_snapshot(&ctx);
                emit_stats_updated(&app_handle);
                tray_status::refresh(&ctx, &app_handle);
            }

            #[cfg(target_os = "windows")]
            let mut stats_changed = false;
            // 托盘面板「后台扫描」关掉时跳过定时扫描（计时照走，打开后按原节奏继续）；手动刷新照常。
            if now >= next_scan && cfg.background_scan_paused {
                // 扫描停了，上传照旧按 15 分钟重试：网关请求不经扫描也会进账本，之前没传完的也要补传。
                if now >= next_cloud_sync_retry {
                    if background_usage_sync(&ctx) {
                        emit_stats_updated(&app_handle);
                        tray_status::refresh(&ctx, &app_handle);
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
                usage::refresh_query_snapshot(&ctx);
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
                    tray_status::refresh(&ctx, &app_handle);
                }
                // 额度读取可能要几秒，同步前重新读暂停状态，不用这一轮开始时的 cfg。
                if !settings::background_sync_paused_now(&ctx) {
                    sync_quota_and_notify(&ctx, &app_handle);
                }
                // Gateway requests land in the ledger without a scan, so
                // budgets get their own five-minute check.
                if !budget::load_settings(ctx.app_data_dir()).rules.is_empty()
                    || usage_anomaly::load_settings(ctx.app_data_dir()).notify
                {
                    tray_status::refresh(&ctx, &app_handle);
                }
                period_report::check_due(&ctx, &app_handle);
                next_quota_sync = now + Duration::from_secs(5 * 60);
            }

            // 预算管着路由时，网关有新请求就一分钟内复查，超出后不必等上面的五分钟。
            if now >= next_routing_budget {
                if budget::steers_routing(ctx.app_data_dir())
                    && app_handle
                        .state::<Arc<gateway::Gateway>>()
                        .take_unchecked_calls()
                {
                    tray_status::refresh(&ctx, &app_handle);
                }
                next_routing_budget = now + Duration::from_secs(60);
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
                    if let Err(e) = wallpaper_update::perform_wallpaper_update(&ctx, "desktop") {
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
                if let Err(e) = wallpaper_update::perform_wallpaper_update(&ctx, "lockscreen") {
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn periods_roll_over_at_midnight_and_when_the_users_day_starts() {
        let days = |hour, wall: &str| {
            let wall = chrono::NaiveDateTime::parse_from_str(wall, "%Y-%m-%d %H:%M:%S").unwrap();
            period_days(wall, DayStart::from_hour(hour))
        };
        assert_ne!(
            days(0, "2026-09-25 23:59:59"),
            days(0, "2026-09-26 00:00:00")
        );
        assert_eq!(
            days(0, "2026-09-26 03:59:59"),
            days(0, "2026-09-26 04:00:00")
        );
        assert_ne!(
            days(4, "2026-09-25 23:59:59"),
            days(4, "2026-09-26 00:00:00")
        );
        assert_ne!(
            days(4, "2026-09-26 03:59:59"),
            days(4, "2026-09-26 04:00:00")
        );
        assert_eq!(
            days(4, "2026-09-26 04:00:00"),
            days(4, "2026-09-26 23:59:59")
        );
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
}
