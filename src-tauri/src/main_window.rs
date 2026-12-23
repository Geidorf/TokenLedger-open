//! 主窗口的显示、收进托盘与启动时的显示方式。
//!
//! 主窗口关闭只是隐藏，进程常驻托盘；托盘、第二次启动、挂件与 Dock 都从这里把它找回来。

#[cfg(target_os = "macos")]
use std::time::Duration;

use tauri::{Emitter, Manager};

use crate::app_windows;
use crate::generation::Generation;

/// 主窗口收进托盘的世代号：全屏时要先退出全屏再隐藏，期间窗口可能又被打开。
pub(crate) struct TrayWindowState {
    hide_generation: Generation,
}

impl TrayWindowState {
    pub(crate) fn new() -> Self {
        Self {
            hide_generation: Generation::new(),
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

pub(crate) fn hide_main_window_to_tray<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let hide_generation = app.state::<TrayWindowState>().begin_hide();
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
                let _ = window.set_fullscreen(false);
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(800)).await;
                    if !app.state::<TrayWindowState>().owns_hide(hide_generation) {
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

pub(crate) fn show_main_window_from_tray<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    app.state::<TrayWindowState>().cancel_pending_hide();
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

pub(crate) fn should_start_minimized(settings_start_minimized: bool, args: &[String]) -> bool {
    if args.iter().any(|arg| arg == "--show") {
        return false;
    }
    settings_start_minimized || args.iter().any(|arg| arg == "--minimized")
}

pub(crate) fn should_hide_main_window_on_close(window_label: &str) -> bool {
    window_label == app_windows::MAIN_LABEL
}

#[tauri::command]
pub fn focus_main_window(app_handle: tauri::AppHandle) -> Result<(), String> {
    let handle = app_handle.clone();
    app_handle
        .run_on_main_thread(move || show_main_window_from_tray(&handle))
        .map_err(|error| error.to_string())
}

/// 挂件里的“设置”：拉起主窗口并让 React 切到设置页的“桌面挂件”分区（托盘挂件与
/// 桌面小组件的开关都在那里）。
#[tauri::command]
pub fn open_main_settings(
    app_handle: tauri::AppHandle,
    anchor: Option<String>,
) -> Result<(), String> {
    let anchor = main_settings_anchor(anchor.as_deref());
    let handle = app_handle.clone();
    app_handle
        .run_on_main_thread(move || {
            show_main_window_from_tray(&handle);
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

/// Back the transparent window (see tauri.macos.conf.json, which sets
/// transparent + Overlay titlebar) with a native NSVisualEffect material so the
/// chrome reads as frosted glass. Progressive enhancement: any failure is logged
/// and ignored so a styling issue can never block startup.
#[cfg(target_os = "macos")]
pub(crate) fn apply_window_material(app: &tauri::AppHandle) {
    use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
    if let Some(window) = app.get_webview_window(app_windows::MAIN_LABEL) {
        if let Err(e) = apply_vibrancy(&window, NSVisualEffectMaterial::Sidebar, None, None) {
            log::warn!("apply_vibrancy failed: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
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
