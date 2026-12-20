#[cfg(target_os = "macos")]
use tauri::Manager;

#[cfg(target_os = "macos")]
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    time::Duration,
};

#[cfg(target_os = "macos")]
extern "C" {
    pub fn CGWindowLevelForKey(key: i32) -> i32;
}

#[cfg(target_os = "macos")]
const K_CG_DESKTOP_WINDOW_LEVEL_KEY: i32 = 2;

#[cfg(target_os = "macos")]
fn is_main_thread() -> bool {
    use objc::{class, msg_send, sel, sel_impl};
    unsafe { msg_send![class!(NSThread), isMainThread] }
}

#[cfg(target_os = "macos")]
fn show_wallpaper_window_on_main_thread(app_handle: &tauri::AppHandle) -> Result<(), String> {
    let monitor = app_handle
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "macOS primary monitor is unavailable".to_string())?;
    let size = monitor.size();
    let position = monitor.position();
    let scale = monitor.scale_factor();
    let x = position.x as f64 / scale;
    let y = position.y as f64 / scale;
    let width = size.width as f64 / scale;
    let height = size.height as f64 / scale;

    let window = if let Some(window) = app_handle.get_webview_window("wallpaper") {
        window
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::LogicalSize::new(width, height))
            .map_err(|e| e.to_string())?;
        window.unminimize().map_err(|e| e.to_string())?;
        window
    } else {
        tauri::WebviewWindowBuilder::new(
            app_handle,
            "wallpaper",
            tauri::WebviewUrl::App("index.html?view=wallpaper".into()),
        )
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .visible(false)
        .focusable(false)
        .focused(false)
        .title("TokenLedger Wallpaper")
        .position(x, y)
        .inner_size(width, height)
        .skip_taskbar(true)
        .build()
        .map_err(|error| format!("failed to build wallpaper window: {error}"))?
    };

    use objc::{msg_send, sel, sel_impl};
    let ns_window = window
        .ns_window()
        .map_err(|error| format!("failed to access wallpaper NSWindow: {error}"))?;
    let native_window = ns_window as *mut objc::runtime::Object;
    window
        .set_focusable(false)
        .map_err(|error| format!("failed to make wallpaper window non-focusable: {error}"))?;
    unsafe {
        // Keep the WebView above the system background and below desktop icons.
        let desktop_level = CGWindowLevelForKey(K_CG_DESKTOP_WINDOW_LEVEL_KEY);
        let () = msg_send![native_window, setLevel: (desktop_level + 1) as isize];
        let () = msg_send![native_window, setIgnoresMouseEvents: true];
        let () = msg_send![native_window, setCanBecomeVisibleWithoutLogin: false];

        // Public NSWindowCollectionBehavior values from AppKit/NSWindow.h.
        const CAN_JOIN_ALL_SPACES: usize = 1 << 0;
        const STATIONARY: usize = 1 << 4;
        const IGNORES_CYCLE: usize = 1 << 6;
        let behavior: usize = msg_send![native_window, collectionBehavior];
        let new_behavior = behavior | CAN_JOIN_ALL_SPACES | STATIONARY | IGNORES_CYCLE;
        let () = msg_send![native_window, setCollectionBehavior: new_behavior];
    }
    window.show().map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
const MAIN_THREAD_DISPATCH_TIMEOUT: Duration = Duration::from_secs(5);

#[cfg(target_os = "macos")]
fn dispatch_with_timeout<S, F>(
    on_main_thread: bool,
    timeout: Duration,
    timeout_context: &str,
    schedule: S,
    operation: F,
) -> Result<(), String>
where
    S: FnOnce(Box<dyn FnOnce() + Send>) -> Result<(), String>,
    F: FnOnce() -> Result<(), String> + Send + 'static,
{
    if on_main_thread {
        return operation();
    }
    let (sender, receiver) = mpsc::sync_channel(1);
    let cancelled = Arc::new(AtomicBool::new(false));
    let cancelled_on_main = Arc::clone(&cancelled);
    schedule(Box::new(move || {
        if cancelled_on_main.load(Ordering::Acquire) {
            return;
        }
        let _ = sender.send(operation());
    }))?;
    match receiver.recv_timeout(timeout) {
        Ok(result) => result,
        Err(error) => {
            cancelled.store(true, Ordering::Release);
            Err(format!("{timeout_context}: {error}"))
        }
    }
}

#[cfg(target_os = "macos")]
fn run_on_main_thread_with_timeout<F>(
    app_handle: &tauri::AppHandle,
    timeout_context: &str,
    operation: F,
) -> Result<(), String>
where
    F: FnOnce(&tauri::AppHandle) -> Result<(), String> + Send + 'static,
{
    let handle = app_handle.clone();
    dispatch_with_timeout(
        is_main_thread(),
        MAIN_THREAD_DISPATCH_TIMEOUT,
        timeout_context,
        |task| {
            app_handle
                .run_on_main_thread(task)
                .map_err(|error| error.to_string())
        },
        move || operation(&handle),
    )
}

#[cfg(target_os = "macos")]
fn hide_wallpaper_window_on_main_thread(app_handle: &tauri::AppHandle) -> Result<(), String> {
    match app_handle.get_webview_window("wallpaper") {
        Some(window) => window.close().map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

#[cfg(target_os = "macos")]
pub fn show_wallpaper_window(app_handle: &tauri::AppHandle) -> Result<(), String> {
    run_on_main_thread_with_timeout(
        app_handle,
        "timed out applying wallpaper window",
        show_wallpaper_window_on_main_thread,
    )
}

#[cfg(target_os = "macos")]
pub fn hide_wallpaper_window(app_handle: &tauri::AppHandle) -> Result<(), String> {
    run_on_main_thread_with_timeout(
        app_handle,
        "timed out closing wallpaper window",
        hide_wallpaper_window_on_main_thread,
    )
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn dispatch_runs_inline_when_already_on_main_thread() {
        let scheduled = Arc::new(AtomicBool::new(false));
        let scheduled_flag = Arc::clone(&scheduled);
        let ran = Arc::new(AtomicBool::new(false));
        let ran_flag = Arc::clone(&ran);

        let result = dispatch_with_timeout(
            true,
            Duration::from_millis(50),
            "timed out applying wallpaper window",
            move |_task| {
                scheduled_flag.store(true, Ordering::SeqCst);
                Ok(())
            },
            move || {
                ran_flag.store(true, Ordering::SeqCst);
                Ok(())
            },
        );

        assert_eq!(result, Ok(()));
        assert!(ran.load(Ordering::SeqCst));
        assert!(!scheduled.load(Ordering::SeqCst));
    }

    #[test]
    fn dispatch_forwards_scheduled_result_and_error() {
        let ok_result = dispatch_with_timeout(
            false,
            Duration::from_millis(100),
            "timed out applying wallpaper window",
            |task| {
                std::thread::spawn(task);
                Ok(())
            },
            || Ok(()),
        );
        assert_eq!(ok_result, Ok(()));

        let err_result = dispatch_with_timeout(
            false,
            Duration::from_millis(100),
            "timed out closing wallpaper window",
            |task| {
                std::thread::spawn(task);
                Ok(())
            },
            || Err("close failed".to_string()),
        );
        assert_eq!(err_result, Err("close failed".to_string()));
    }

    #[test]
    fn dispatch_sets_cancel_flag_on_timeout_so_late_task_skips_operation() {
        let mut deferred: Option<Box<dyn FnOnce() + Send>> = None;
        let ran = Arc::new(AtomicBool::new(false));
        let ran_flag = Arc::clone(&ran);

        let result = dispatch_with_timeout(
            false,
            Duration::from_millis(10),
            "timed out applying wallpaper window",
            |task| {
                deferred = Some(task);
                Ok(())
            },
            move || {
                ran_flag.store(true, Ordering::SeqCst);
                Ok(())
            },
        );

        let err = result.expect_err("dispatch should time out when task has not run");
        assert!(
            err.starts_with("timed out applying wallpaper window:"),
            "unexpected timeout error: {err}"
        );

        deferred.expect("task should have been scheduled")();
        assert!(
            !ran.load(Ordering::SeqCst),
            "cancelled main-thread task must skip operation after caller timed out"
        );
    }

    #[test]
    fn dispatch_propagates_scheduler_error() {
        let result = dispatch_with_timeout(
            false,
            Duration::from_millis(50),
            "timed out closing wallpaper window",
            |_task| Err("event loop unavailable".to_string()),
            || Ok(()),
        );
        assert_eq!(result, Err("event loop unavailable".to_string()));
    }
}

// Stub implementation for non-macOS platforms
#[cfg(not(target_os = "macos"))]
#[allow(dead_code)]
pub fn show_wallpaper_window(_app_handle: &tauri::AppHandle) -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_os = "macos"))]
#[allow(dead_code)]
pub fn hide_wallpaper_window(_app_handle: &tauri::AppHandle) -> Result<(), String> {
    Ok(())
}
