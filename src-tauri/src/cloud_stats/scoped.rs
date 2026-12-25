//! 明细与实体看板按 `scope` 分派到本机账本或云端 RPC。

use std::sync::Arc;

use serde_json::Value;

use super::export::export_cloud_usage_csv;
use super::{get_cloud_entity_dashboard_impl, get_cloud_usage_details_impl};
use crate::app_paths::AppContext;
use crate::usage::{
    export_local_usage_csv, get_local_entity_dashboard_impl, get_usage_details_impl,
    EntityDashboardQuery, StatsScope, UsageDetailsQuery,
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

/// 导出与列表发同一份查询，按同一规则分派。
pub(crate) async fn export_usage_csv_for_scope(
    app: Arc<AppContext>,
    query: UsageDetailsQuery,
) -> Result<Value, String> {
    match StatsScope::parse(query.scope.as_deref())? {
        StatsScope::Local => {
            tauri::async_runtime::spawn_blocking(move || export_local_usage_csv(&app, query))
                .await
                .map_err(|error| format!("local usage export task panicked: {error}"))?
        }
        StatsScope::Cloud => export_cloud_usage_csv(&app, query).await,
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
