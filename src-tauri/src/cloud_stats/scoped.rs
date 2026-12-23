//! 明细与实体看板按 `scope` 分派到本机账本或云端 RPC。

use std::sync::Arc;

use serde_json::Value;

use super::{get_cloud_entity_dashboard_impl, get_cloud_usage_details_impl};
use crate::app_paths::AppContext;
use crate::usage::{
    get_local_entity_dashboard_impl, get_usage_details_impl, EntityDashboardQuery, StatsScope,
    UsageDetailsQuery,
};

/// 分派不写在命令里：测试造不出 `tauri::State`，要能直接调用这里，才拦得住有人在云端分派
/// 之前重新加一道客户端侧的 `custom` 拒绝（T10.185）。
pub(crate) async fn get_usage_details_for_scope(
    app: Arc<AppContext>,
    query: UsageDetailsQuery,
) -> Result<Value, String> {
    match StatsScope::parse(query.scope.as_deref())? {
        StatsScope::Local => {
            tauri::async_runtime::spawn_blocking(move || get_usage_details_impl(&app, query))
                .await
                .map_err(|error| format!("local usage details task panicked: {error}"))?
        }
        StatsScope::Cloud => get_cloud_usage_details_impl(&app, query).await,
    }
}

pub(crate) async fn get_entity_dashboard_for_scope(
    app: Arc<AppContext>,
    query: EntityDashboardQuery,
) -> Result<Value, String> {
    match StatsScope::parse(query.scope.as_deref())? {
        StatsScope::Local => tauri::async_runtime::spawn_blocking(move || {
            get_local_entity_dashboard_impl(&app, query)
        })
        .await
        .map_err(|error| format!("local entity dashboard task panicked: {error}"))?,
        StatsScope::Cloud => get_cloud_entity_dashboard_impl(&app, query).await,
    }
}
