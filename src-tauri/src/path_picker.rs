//! 系统的文件与文件夹选择框：设置页的「浏览…」。
//!
//! 选择框由官方 dialog 插件在 Rust 侧弹出，任何窗口都没有 `dialog:*` 权限；网页一侧只能调
//! 下面这一条命令，拿回用户亲手选的那一个路径。这里不读、不写、不创建任何文件，也不给选中的
//! 路径开任何访问范围，路径交回去之后怎么用仍由各功能自己的命令把关。

use serde::Deserialize;
use tauri_plugin_dialog::DialogExt;

/// 选什么。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PickKind {
    Folder,
    File,
}

/// 弹出系统选择框，返回用户选的路径；取消返回 `None`。只允许主窗口调用。
#[tauri::command]
pub async fn pick_local_path(
    window: tauri::WebviewWindow,
    kind: PickKind,
) -> Result<Option<String>, String> {
    crate::app_windows::require_main(
        window.label(),
        pick!(
            "只有主窗口可以打开文件选择框",
            "Only the main window can open the file picker"
        ),
    )?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let answer = move |picked| {
        let _ = sender.send(picked);
    };
    // 用回调版本：阻塞版本不能在主线程上调，而回调版本由插件自己排到合适的线程。
    let dialog = window.dialog().file().set_parent(&window);
    match kind {
        PickKind::Folder => dialog.pick_folder(answer),
        PickKind::File => dialog.pick_file(answer),
    }
    let picked = receiver.await.map_err(|_| {
        msg!(
            "文件选择框没有返回结果",
            "The file picker returned no result"
        )
    })?;
    Ok(picked
        .and_then(|path| path.into_path().ok())
        .map(|path| path.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_two_known_kinds_are_accepted() {
        let parse = |text: &str| serde_json::from_str::<PickKind>(text).ok();
        assert_eq!(parse("\"folder\""), Some(PickKind::Folder));
        assert_eq!(parse("\"file\""), Some(PickKind::File));
        for other in ["\"save\"", "\"Folder\"", "\"\"", "null", "1"] {
            assert_eq!(parse(other), None, "{other}");
        }
    }

    #[test]
    fn other_windows_are_refused_before_any_dialog_opens() {
        for label in ["widget", "desktop-widget", "wallpaper", "main-evil"] {
            assert!(crate::app_windows::require_main(label, "denied").is_err());
        }
    }
}
