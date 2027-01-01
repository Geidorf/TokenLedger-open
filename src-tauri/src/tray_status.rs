//! 托盘 tooltip 与菜单栏标题跟随本机「今日」统计，顺带复查预算与用量异常。

use std::sync::{Arc, Mutex};

use tauri::Manager;

use crate::app_paths::AppContext;
use crate::gateway::Gateway;
use crate::settings::AppSettings;
use crate::{budget, usage_anomaly, widget_window};

/// 扫描、同步、手动刷新或设置变化之后立即调用，不必等下一次后台周期（T10.105a，R-52）。
pub(crate) fn refresh(ctx: &AppContext, app_handle: &tauri::AppHandle) {
    let (tray_text_enabled, tray_text_metric) = app_handle
        .try_state::<Arc<Mutex<AppSettings>>>()
        .and_then(|state| {
            state
                .lock()
                .ok()
                .map(|guard| (guard.tray_text_enabled, guard.tray_text_metric.clone()))
        })
        .unwrap_or_else(|| (false, "cost".to_string()));
    // Budgets read the same local stats, so they are re-checked on every
    // refresh: alerts fire here and near/over budgets add a tooltip line.
    let budget_line = budget::tray_summary(&budget::check_budget_alerts(ctx, |over| {
        if let Some(gateway) = app_handle.try_state::<Arc<Gateway>>() {
            gateway.set_over_budget(over);
        }
    }));
    // Anomaly alerts are off by default and throttle themselves.
    usage_anomaly::check_anomaly_alerts(ctx);
    widget_window::show_tray_status(
        ctx,
        app_handle,
        tray_text_enabled,
        &tray_text_metric,
        budget_line,
    );
}
