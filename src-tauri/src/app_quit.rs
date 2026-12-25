//! 用户主动退出应用时的最后一步：还有 Agent 接在本机网关上就先问一声。
//!
//! 只有托盘与应用菜单里的「退出」走这里。系统关机、注销、结束进程，以及应用自己要求的
//! 重开（修复账本、安装更新）都不经过，因此不会被询问卡住。
//!
//! 询问在主窗口里进行，用的是关闭总开关时的同一个弹窗。界面没在限定时间内应答
//! （页面没加载出来或卡住）就按用户说的退出，不能让「退出」变成没有反应。

use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

use crate::app_windows::{require_main, MAIN_LABEL};
use crate::gateway::Gateway;
use crate::generation::Generation;
use crate::main_window::show_main_window_from_tray;
use crate::poisoned_lock;
use crate::settings::AppSettings;
use crate::widget_window::DesktopWidgetState;

/// 主窗口收到后检查 Agent 并弹窗；事件名与 `GatewayQuitGuard.tsx` 一致。
const QUIT_REQUESTED: &str = "app-quit-requested";
const MAIN_ONLY: crate::language::Text = crate::language::Text::new(
    "退出应用只允许主窗口调用。",
    "Only the main window can quit the app.",
);
const PROMPT_TIMEOUT: Duration = Duration::from_secs(5);

/// 正在等界面应答的那次退出；应答后作废，超时仍有效就直接退出。
#[derive(Default)]
pub(crate) struct QuitPrompt(Generation);

#[derive(Debug, PartialEq, Eq)]
enum Step {
    Exit,
    Restore,
    Ask,
}

/// `attached`：还有 Agent 指向本机网关。读它要打开各 Agent 的配置，所以只在用得上时才问。
fn next_step(protection: &str, serving: bool, attached: impl Fn() -> bool) -> Step {
    match protection {
        "keep" => Step::Exit,
        "restore" if attached() => Step::Restore,
        // 已经暂停或没在监听：退出不会让任何 Agent 断线。
        "ask" if serving && attached() => Step::Ask,
        _ => Step::Exit,
    }
}

pub(crate) fn request(app: &AppHandle) {
    let (enabled, protection) = {
        let settings = app.state::<Arc<Mutex<AppSettings>>>();
        let settings = poisoned_lock::lock(&settings);
        (
            settings.model_access_enabled,
            settings.gateway_quit_protection.clone(),
        )
    };
    let gateway = app.state::<Arc<Gateway>>();
    let step = if enabled {
        next_step(&protection, gateway.status().running, || {
            gateway.has_attached_agents()
        })
    } else {
        Step::Exit
    };
    match step {
        Step::Exit => exit(app),
        Step::Restore => match gateway.restore_connected_agents() {
            Ok(_) => exit(app),
            Err(error) => {
                log::warn!("failed to restore connected agents on quit: {error}");
                ask(app);
            }
        },
        Step::Ask => ask(app),
    }
}

fn ask(app: &AppHandle) {
    let generation = app.state::<QuitPrompt>().0.begin();
    show_main_window_from_tray(app);
    if let Err(error) = app.emit_to(MAIN_LABEL, QUIT_REQUESTED, ()) {
        log::warn!("failed to ask before quitting: {error}");
        exit(app);
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(PROMPT_TIMEOUT).await;
        if app.state::<QuitPrompt>().0.owns(generation) {
            log::warn!("the main window did not answer the quit prompt; quitting");
            exit(&app);
        }
    });
}

fn exit(app: &AppHandle) {
    app.state::<Arc<DesktopWidgetState>>().mark_exiting();
    app.exit(0);
}

/// 界面已经接手这次退出：之后由用户在弹窗里决定，不再超时退出。
#[tauri::command]
pub fn app_quit_prompt_ready(
    window: tauri::WebviewWindow,
    prompt: tauri::State<'_, QuitPrompt>,
) -> Result<(), String> {
    require_main(window.label(), MAIN_ONLY.get())?;
    prompt.0.cancel_pending();
    Ok(())
}

/// 用户在弹窗里选定后退出。
#[tauri::command]
pub fn app_quit(window: tauri::WebviewWindow, app: AppHandle) -> Result<(), String> {
    require_main(window.label(), MAIN_ONLY.get())?;
    exit(&app);
    Ok(())
}

/// macOS 的默认应用菜单里「退出」直接结束进程；换成同名菜单项，让 Cmd+Q 也先问一声。
/// 菜单事件与托盘共用 `tray::on_menu_event`。只在 macOS 调用，别的系统没有应用菜单栏。
pub(crate) fn install_menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItemBuilder};
    let menu = Menu::default(app)?;
    if let Some(first) = menu.items()?.first().and_then(|item| item.as_submenu()) {
        if let Some(last) = first.items()?.len().checked_sub(1) {
            first.remove_at(last)?;
        }
        let quit = MenuItemBuilder::with_id("quit", pick!("退出 TokenLedger", "Quit TokenLedger"))
            .accelerator("CmdOrCtrl+Q")
            .build(app)?;
        first.append(&quit)?;
    }
    app.set_menu(menu)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quitting_asks_only_when_an_agent_would_lose_its_gateway() {
        let unread = || -> bool { panic!("must not open Agent configs") };
        assert_eq!(next_step("keep", true, unread), Step::Exit);
        assert_eq!(next_step("ask", false, unread), Step::Exit);
        assert_eq!(next_step("ask", true, || true), Step::Ask);
        assert_eq!(next_step("ask", true, || false), Step::Exit);
        for serving in [true, false] {
            assert_eq!(next_step("restore", serving, || true), Step::Restore);
            assert_eq!(next_step("restore", serving, || false), Step::Exit);
        }
    }

    #[test]
    fn an_unanswered_prompt_still_owns_the_quit_and_an_answered_one_does_not() {
        let prompt = QuitPrompt::default();
        let first = prompt.0.begin();
        assert!(prompt.0.owns(first));
        prompt.0.cancel_pending();
        assert!(!prompt.0.owns(first));
    }
}
