//! 「扫描会去哪里找」的只读命令。位置来自 `scanner::catalog`，显示名来自共享名字表；
//! 名字表在壁纸模块里，扫描器不该反过来依赖它，所以在命令层拼。

use std::sync::Arc;

use crate::app_paths::AppContext;
use crate::scanner::inventory::{scan_inventory, ScanInventoryTool};
use crate::scanner::ScanOptions;

pub(crate) fn scan_inventory_impl(app: &AppContext) -> Vec<ScanInventoryTool> {
    let options = ScanOptions::from_settings(&crate::settings::load_settings(app));
    scan_inventory(&options, &|id| crate::wallpaper::tool_display_name(id))
}

/// 每个受支持工具的扫描位置与本机是否存在。只看路径元数据，不读文件内容。
#[tauri::command]
pub async fn get_scan_inventory(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Vec<ScanInventoryTool>, String> {
    let app = app_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || scan_inventory_impl(&app))
        .await
        .map_err(|error| format!("get_scan_inventory task panicked: {error}"))
}
