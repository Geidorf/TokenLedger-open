use std::fs;
use std::path::Path;
use std::sync::Mutex;

use chrono::Local;
use chrono_tz::Tz;

use crate::app_paths::AppContext;
use crate::cloud_stats::get_cached_stats_impl;
use crate::settings::AppSettings;
use crate::wallpaper_update::{
    apply_lockscreen_setter, cleanup_old_files, enforce_wallpaper_retention, fetch_cloud_yesterday,
    lockscreen_wallpaper_supported, wallstats_from_dashboard_json, WALLPAPER_HISTORY_LIMIT,
    WALLPAPER_UPDATE_LOCK,
};
use crate::{settings, wallpaper};

#[cfg(target_os = "windows")]
pub(super) fn get_screen_size() -> (u32, u32) {
    use windows::Win32::Graphics::Gdi::{
        GetDC, GetDeviceCaps, ReleaseDC, DESKTOPHORZRES, DESKTOPVERTRES,
    };
    unsafe {
        let hdc = GetDC(None);
        let w = GetDeviceCaps(Some(hdc), DESKTOPHORZRES);
        let h = GetDeviceCaps(Some(hdc), DESKTOPVERTRES);
        ReleaseDC(None, hdc);
        if w > 0 && h > 0 {
            (w as u32, h as u32)
        } else {
            (1920, 1080)
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub(super) fn get_screen_size() -> (u32, u32) {
    (1920, 1080)
}

pub(super) fn canonical_wallpaper_timezone(timezone: &str) -> Result<String, String> {
    let timezone = timezone
        .parse::<Tz>()
        .map_err(|_| format!("invalid local IANA timezone '{timezone}'"))?;
    Ok(timezone.name().to_string())
}

pub(super) fn local_wallpaper_timezone() -> Result<String, String> {
    let detected = iana_time_zone::get_timezone()
        .map_err(|error| format!("cannot detect the local IANA timezone: {error}"))?;
    canonical_wallpaper_timezone(&detected)
}

/// Statistics the raster wallpaper is drawn from: `None` means the local
/// SQLite path (`draw_*_wallpaper_image` reads it directly), `Some` is the
/// verified cloud dashboard. Shared by the real update and the settings
/// preview so both draw the same numbers.
pub(super) fn resolve_wallpaper_stats(
    app: &AppContext,
    settings: &AppSettings,
) -> Result<Option<wallpaper::WallStats>, String> {
    if !settings.wallpaper_use_cloud {
        return Ok(None);
    }
    let device_filter = settings.wallpaper_device_filter.clone();
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| {
            format!(
                "Cloud wallpaper update aborted before system changes: runtime unavailable: {error}"
            )
        })?;
    // Raster wallpapers run outside the WebView, so resolve the
    // operating-system IANA timezone here. Using UTC made a Shanghai lock
    // screen stop at the current UTC wall-clock hour while the dashboard
    // correctly continued through local time.
    let timezone = local_wallpaper_timezone()?;
    let json = rt
        .block_on(get_cached_stats_impl(
            app,
            "cloud".to_string(),
            "today".to_string(),
            device_filter.clone(),
            timezone.clone(),
        ))
        .map_err(|error| {
            format!("Cloud wallpaper update aborted before system changes: {error}")
        })?;
    let mut cloud_stats = wallstats_from_dashboard_json(&json).map_err(|error| {
        format!("Cloud wallpaper update aborted before system changes: {error}")
    })?;
    // dashboard RPC 不含 24 小时参照曲线，单独补一次；「较昨日同期」标量已经
    // 由 wallstats_from_dashboard_json 从同一份 JSON 的 comparison 里读出
    // （T10.195 review P1-1），这里不再覆盖，因为这个兼容 RPC 报的是整个
    // 昨天（supabase/schema.sql 的 get_yesterday_stats），不是同一时刻截断。
    // 主统计已经经过强制云端校验，绝不会因此改走本地渲染。
    match rt.block_on(fetch_cloud_yesterday(app, &device_filter, &timezone)) {
        Ok((_, _, y_hourly)) => {
            cloud_stats.yesterday_hourly_trend = y_hourly;
        }
        Err(error) => log::warn!("Failed to fetch cloud yesterday data: {error}"),
    }
    Ok(Some(cloud_stats))
}

pub(super) fn render_desktop_wallpaper(
    stats: Option<&wallpaper::WallStats>,
    db_path: &Path,
    width: u32,
    height: u32,
) -> Result<image::RgbaImage, String> {
    match stats {
        Some(stats) => wallpaper::draw_desktop_wallpaper_image_with_stats(stats, width, height),
        None => wallpaper::draw_desktop_wallpaper_image(db_path, width, height),
    }
    .ok_or_else(|| "Failed to draw desktop wallpaper.".to_string())
}

pub fn perform_wallpaper_update(
    app: &AppContext,
    target: &str,
) -> Result<(bool, bool, String), String> {
    let settings = settings::load_settings(app);
    if !settings.wallpaper_automation_authorized() {
        return Err("Wallpaper authorization is required before system changes.".to_string());
    }
    if cfg!(target_os = "macos")
        && settings.wallpaper_dynamic_bg_enabled
        && matches!(target, "desktop" | "both")
        && !settings.wallpaper_desktop_enabled
    {
        return Err("请先启用桌面壁纸，再执行更新。".to_string());
    }
    let _update_guard = WALLPAPER_UPDATE_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "wallpaper update lock poisoned".to_string())?;
    let app_dir = app.app_data_dir();
    let (wallpaper_removed, lockscreen_removed) = enforce_wallpaper_retention(app);
    if wallpaper_removed > 0 || lockscreen_removed > 0 {
        log::info!(
            "wallpaper retention pruned {wallpaper_removed} desktop and {lockscreen_removed} lockscreen history files"
        );
    }

    if target == "lockscreen" && !lockscreen_wallpaper_supported() {
        return Err("Lock-screen wallpaper is only supported on Windows".to_string());
    }

    let wp_dir = app_dir.join("wallpapers");
    let ls_dir = app_dir.join("lockscreens");
    fs::create_dir_all(&wp_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&ls_dir).map_err(|e| e.to_string())?;

    // Stable path reused on every update so the macOS wallpaper agent
    // does not re-parse a brand-new file on each refresh (avoids the
    // ~1s flicker to the previous / system-default wallpaper).
    let wallpaper_path = wp_dir.join("wallpaper_current.png");
    let lockscreen_path = ls_dir.join("lockscreen_current.png");
    #[cfg(target_os = "macos")]
    if settings.wallpaper_dynamic_bg_enabled && matches!(target, "desktop" | "both") {
        // The dynamic desktop is rendered by the transparent Webview and never
        // consumes raster statistics. Return before any SQLite/cloud query.
        return Ok((true, false, wallpaper_path.to_string_lossy().to_string()));
    }

    let db_path = app.db_path();
    let (width, height) = get_screen_size();
    let stamp = Local::now().format("%Y%m%d_%H%M%S_%f").to_string();
    let mut set_bg_ok = false;
    let mut set_ls_ok = false;

    let stats = resolve_wallpaper_stats(app, &settings)?;

    if target == "desktop" || target == "both" {
        #[cfg(target_os = "macos")]
        {
            if settings.wallpaper_dynamic_bg_enabled {
                // On macOS, desktop wallpaper is program-driven via a transparent Webview window.
                // We bypass PNG rendering and set picture commands, returning success.
                set_bg_ok = true;
            } else {
                // Render static PNG and set via AppleScript
                let img = render_desktop_wallpaper(stats.as_ref(), &db_path, width, height)?;

                img.save(&wallpaper_path).map_err(|e| e.to_string())?;
                if let Ok(f) = std::fs::File::open(&wallpaper_path) {
                    let _ = f.sync_all();
                }
                let history_path = wp_dir.join(format!("wallpaper_{}.png", stamp));
                let _ = std::fs::copy(&wallpaper_path, &history_path);
                set_bg_ok = wallpaper::set_wallpaper(&wallpaper_path);
                if set_bg_ok {
                    cleanup_old_files(&wp_dir, "wallpaper_", WALLPAPER_HISTORY_LIMIT);
                }
            }
        }

        #[cfg(not(target_os = "macos"))]
        {
            let img = render_desktop_wallpaper(stats.as_ref(), &db_path, width, height)?;

            img.save(&wallpaper_path).map_err(|e| e.to_string())?;
            // fsync so the wallpaper agent can never read a half-written file.
            if let Ok(f) = std::fs::File::open(&wallpaper_path) {
                let _ = f.sync_all();
            }
            // Save a timestamped history copy so users can roll back.
            let history_path = wp_dir.join(format!("wallpaper_{}.png", stamp));
            let _ = std::fs::copy(&wallpaper_path, &history_path);
            set_bg_ok = wallpaper::set_wallpaper(&wallpaper_path);
            if set_bg_ok {
                cleanup_old_files(&wp_dir, "wallpaper_", WALLPAPER_HISTORY_LIMIT);
            }
        }
    }

    if (target == "lockscreen" || target == "both") && lockscreen_wallpaper_supported() {
        let previous_current = match fs::read(&lockscreen_path) {
            Ok(previous) => Some(previous),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        };
        let img = if let Some(ref s) = stats {
            wallpaper::draw_lockscreen_wallpaper_image_with_stats(s, width, height)
        } else {
            wallpaper::draw_lockscreen_wallpaper_image(&db_path, width, height)
        }
        .ok_or_else(|| "Failed to draw lock screen wallpaper.".to_string())?;

        img.save(&lockscreen_path).map_err(|e| e.to_string())?;
        if let Ok(f) = std::fs::File::open(&lockscreen_path) {
            let _ = f.sync_all();
        }
        // Windows identifies a file-backed lock-screen image by its StorageFile
        // URI. Keep `current` as our latest artifact, but apply a fresh path on
        // every update so the system cannot reuse the previous URI/cache entry.
        let ls_history = ls_dir.join(format!("lockscreen_{}.png", stamp));
        apply_lockscreen_setter(
            &lockscreen_path,
            &ls_history,
            previous_current.as_deref(),
            wallpaper::set_lockscreen,
        )?;
        set_ls_ok = true;
        cleanup_old_files(&ls_dir, "lockscreen_", WALLPAPER_HISTORY_LIMIT);
    }

    let returned_path = if target == "lockscreen" {
        lockscreen_path.to_string_lossy().to_string()
    } else {
        wallpaper_path.to_string_lossy().to_string()
    };
    Ok((set_bg_ok, set_ls_ok, returned_path))
}

/// 把 [perform_wallpaper_update] 的结果格式化成给前端的状态 JSON。
///
/// 调用方是 `save_settings` 里 macOS 分支：用户改了壁纸设置后立刻应用一次。
/// 此前这里标着 `#[allow(dead_code)]` 并说「eframe 路径已移除、不再接线」——
/// 与事实不符：macOS 上它有真实调用方，删掉会让保存设置后不再应用壁纸。
/// 唯一调用方只在 macOS 编译，所以它也只在 macOS 编译（否则 Windows clippy 报 dead_code）。
#[cfg(target_os = "macos")]
pub fn update_wallpaper_impl(app: &AppContext, target: String) -> Result<Value, String> {
    match perform_wallpaper_update(app, &target) {
        Ok((set_bg_ok, set_ls_ok, path)) => Ok(json!({
            "success": if target == "both" { set_bg_ok || set_ls_ok } else if target == "lockscreen" { set_ls_ok } else { set_bg_ok },
            "message": format!("Wallpaper update finished. desktop={}, lockscreen={}", set_bg_ok, set_ls_ok),
            "path": path
        })),
        Err(e) => Err(e),
    }
}
