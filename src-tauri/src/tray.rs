//! 系统托盘：图标、右键菜单，以及点击、悬停与菜单动作各交给谁。
//!
//! 状态都从 Tauri 托管状态里取，事件到来时再读，入口只需要调用一次 `install`。
//! 托盘上的文字与数字由 `tray_status` 刷新，面板的快捷开关在 `tray_panel`。

use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::menu::{
    CheckMenuItemBuilder, IsMenuItem, MenuBuilder, MenuEvent, MenuItem, MenuItemBuilder,
    MenuItemKind, PredefinedMenuItem,
};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::alert_delivery::{AlertNotifier, TauriNotifier};
use crate::app_paths::AppContext;
use crate::gateway::{Gateway, SamplingActivity};
use crate::language::Text;
use crate::main_window::show_main_window_from_tray;
use crate::settings::{self, AppSettings};
use crate::widget_window::{self, DesktopWidgetState, WidgetPopoverState};

/// 菜单上文字固定的几项，换语言时照着重写；采样状态那一项由 `follow_content_sampling` 更新。
pub(crate) struct TrayLabels(Vec<(MenuItemKind<tauri::Wry>, Text)>);

const QUIT: Text = Text::new("退出", "Quit");
const SHOW: Text = Text::new("显示窗口", "Show window");
const TOGGLE_WIDGET: Text = Text::new("显示 / 隐藏托盘挂件", "Show / hide tray widget");
const DESKTOP_WIDGET: Text = Text::new(
    "桌面小组件（长驻桌面）",
    "Desktop widget (stays on the desktop)",
);
const STOP_SAMPLING: Text = Text::new("停止采样并删除样本", "Stop sampling and delete samples");

/// 界面换了语言：菜单文字跟着换。悬停提示由 `tray_status::refresh` 重写。
pub(crate) fn relabel(app: &AppHandle) {
    let Some(labels) = app.try_state::<TrayLabels>() else {
        return;
    };
    for (item, text) in &labels.0 {
        let done = match item {
            MenuItemKind::MenuItem(item) => item.set_text(text.get()),
            MenuItemKind::Check(item) => item.set_text(text.get()),
            _ => Ok(()),
        };
        if let Err(error) = done {
            log::warn!("tray menu text not updated: {error}");
        }
    }
}

/// 建好托盘并接上事件。要在相关状态都已 `manage` 之后、主线程上调用。
pub(crate) fn install(app: &AppHandle) -> tauri::Result<()> {
    let quit_i = MenuItemBuilder::with_id("quit", QUIT.get()).build(app)?;
    let show_i = MenuItemBuilder::with_id("show", SHOW.get()).build(app)?;
    let widget_i = MenuItemBuilder::with_id("widget", TOGGLE_WIDGET.get()).build(app)?;
    let desktop_widget_enabled = app
        .state::<Arc<Mutex<AppSettings>>>()
        .lock()
        .map(|guard| guard.desktop_widget_enabled)
        .unwrap_or(false);
    // 勾选项直接表达“桌面上现在有没有小组件”，和设置页开关是同一个持久化字段。
    let desktop_i = CheckMenuItemBuilder::with_id("desktop-widget", DESKTOP_WIDGET.get())
        .checked(desktop_widget_enabled)
        .build(app)?;
    app.state::<Arc<DesktopWidgetState>>()
        .set_menu_item(desktop_i.clone());
    let sampling_i = MenuItemBuilder::with_id(
        "content-sampling-status",
        pick!("内容采样已关闭", "Content sampling is off"),
    )
    .enabled(false)
    .build(app)?;
    let stop_sampling_i = MenuItemBuilder::with_id("content-sampling-stop", STOP_SAMPLING.get())
        .enabled(false)
        .build(app)?;
    follow_content_sampling(
        app.state::<Arc<Gateway>>().inner().clone(),
        sampling_i.clone(),
        stop_sampling_i.clone(),
    );
    app.manage(TrayLabels(vec![
        (show_i.kind(), SHOW),
        (widget_i.kind(), TOGGLE_WIDGET),
        (desktop_i.kind(), DESKTOP_WIDGET),
        (stop_sampling_i.kind(), STOP_SAMPLING),
        (quit_i.kind(), QUIT),
    ]));
    let menu_separator = PredefinedMenuItem::separator(app)?;
    let menu = MenuBuilder::new(app)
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

    // macOS 菜单栏由系统给模板图标着色，随明暗菜单栏保持清晰。
    let tray_icon = if cfg!(target_os = "macos") {
        tauri::include_image!("icons/tray-template.png")
    } else {
        tauri::include_image!("icons/32x32.png")
    };
    TrayIconBuilder::with_id(widget_window::TRAY_ID)
        .icon(tray_icon)
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip(pick!(
            "TokenLedger · 悬停或单击查看托盘挂件 · 菜单显示窗口或退出",
            "TokenLedger · hover or click for the tray widget · menu to show the window or quit"
        ))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(on_menu_event)
        .on_tray_icon_event(on_icon_event)
        .build(app)?;
    Ok(())
}

/// 采样状态没有事件可听，每两秒看一次，状态或语言变了才改菜单文字。
fn follow_content_sampling(
    gateway: Arc<Gateway>,
    notice: MenuItem<tauri::Wry>,
    stop: MenuItem<tauri::Wry>,
) {
    tauri::async_runtime::spawn(async move {
        let mut previous = None;
        loop {
            let (activity, can_stop) = gateway.content_sampling_tray_state();
            let now = Some((activity, can_stop, crate::language::current()));
            if previous != now {
                let _ = notice.set_text(match activity {
                    SamplingActivity::Active => {
                        pick!("正在采样请求内容", "Sampling request content")
                    }
                    SamplingActivity::Paused => {
                        pick!("内容采样已暂停", "Content sampling is paused")
                    }
                    SamplingActivity::Off => pick!("内容采样已关闭", "Content sampling is off"),
                });
                let _ = stop.set_enabled(can_stop);
                previous = now;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });
}

fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "quit" => crate::app_quit::request(app),
        "show" => show_main_window_from_tray(app),
        "widget" => {
            let popover_state = app.state::<Arc<WidgetPopoverState>>();
            let _ = widget_window::toggle_on_main_thread(app, &popover_state, None);
        }
        "content-sampling-stop" => {
            let gateway = app.state::<Arc<Gateway>>().inner().clone();
            let notifier = TauriNotifier(app.clone());
            std::mem::drop(tauri::async_runtime::spawn_blocking(move || {
                gateway.stop_content_sampling_from_tray(|error| {
                    if notifier
                        .notify(pick!("内容采样", "Content sampling"), &error)
                        .is_err()
                    {
                        eprintln!("Failed to display the content sampling notification");
                    }
                });
            }));
        }
        "desktop-widget" => {
            let settings_state = app.state::<Arc<Mutex<AppSettings>>>();
            let enabled = settings_state
                .lock()
                .map(|guard| guard.desktop_widget_enabled)
                .unwrap_or(false);
            if let Err(error) = widget_window::set_desktop_widget_enabled_impl(
                app,
                &app.state::<Arc<AppContext>>(),
                &settings_state,
                &app.state::<Arc<DesktopWidgetState>>(),
                !enabled,
            ) {
                log::warn!("desktop widget toggle failed: {error}");
            }
        }
        _ => {}
    }
}

/// 指向托盘 = 临时弹出挂件（不抢焦点，移开即收起）；单击托盘 = 钉住 / 收起；
/// Windows 双击仍然打开主窗口，菜单“显示窗口”两端通用。
fn on_icon_event(tray: &TrayIcon, event: TrayIconEvent) {
    let app = tray.app_handle();
    let settings_state = app.state::<Arc<Mutex<AppSettings>>>();
    let popover_state = app.state::<Arc<WidgetPopoverState>>();
    match event {
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            position,
            ..
        } => {
            let action = settings_state
                .lock()
                .map(|guard| guard.tray_click_action.clone())
                .unwrap_or_else(|_| "panel".to_string());
            if action == "window" {
                let _ = widget_window::dismiss_on_main_thread(app, &popover_state);
                show_main_window_from_tray(app);
            } else {
                let anchor = widget_window::Anchor::point(position.x, position.y);
                let _ = widget_window::toggle_on_main_thread(app, &popover_state, Some(anchor));
            }
        }
        TrayIconEvent::DoubleClick {
            button: MouseButton::Left,
            ..
        } => {
            // 双击前总会先收到一次单击：把挂件收回去再开主窗口，避免两层叠着。
            let _ = widget_window::dismiss_on_main_thread(app, &popover_state);
            show_main_window_from_tray(app);
        }
        TrayIconEvent::Enter { position, .. } => {
            let (hover_enabled, dwell_ms) = settings_state
                .lock()
                .map(|guard| (guard.tray_hover_widget_enabled, guard.tray_hover_delay_ms))
                .unwrap_or((true, settings::DEFAULT_TRAY_HOVER_DELAY_MS));
            if hover_enabled {
                let anchor = widget_window::Anchor::point(position.x, position.y);
                let _ = widget_window::on_tray_enter(app, &popover_state, anchor, dwell_ms);
            }
        }
        TrayIconEvent::Leave { .. } => widget_window::on_tray_leave(app, &popover_state),
        _ => {}
    }
}
