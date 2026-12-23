//! 后端发给所有窗口的「某类数据变了」通知。

use tauri::Emitter;

pub(crate) fn emit_app_event(app_handle: &tauri::AppHandle, event: &str) {
    let _ = app_handle.emit(event, serde_json::json!({ "source": "backend" }));
}
