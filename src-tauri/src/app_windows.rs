//! 窗口标签，以及「哪个窗口可以调用这条命令」的判定。
//!
//! 标签与 `tauri.conf.json`、`capabilities/` 里的名字一一对应；能力清单是第一道门，这里是
//! 命令自己的第二道门。各模块只给出被拒时的说法，不各自比较字符串。

pub const MAIN_LABEL: &str = "main";
pub const WIDGET_LABEL: &str = "widget";
pub const DESKTOP_WIDGET_LABEL: &str = "desktop-widget";

/// 只允许主窗口；否则返回 `denied`。
pub(crate) fn require_main(label: &str, denied: &str) -> Result<(), String> {
    if label == MAIN_LABEL {
        Ok(())
    } else {
        Err(denied.to_string())
    }
}

/// 主窗口与两个挂件窗口都允许；否则返回 `denied`。
pub(crate) fn require_main_or_widget(label: &str, denied: &str) -> Result<(), String> {
    match label {
        MAIN_LABEL | WIDGET_LABEL | DESKTOP_WIDGET_LABEL => Ok(()),
        _ => Err(denied.to_string()),
    }
}
