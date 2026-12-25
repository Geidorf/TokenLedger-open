//! 告警 Webhook 设置页的命令：端点管理在 `alert_webhook`，这里再补上「四类提醒各自开没开」。
//!
//! 开关分属预算、额度、用量异常与周期报告四个模块，投递模块不该反过来依赖它们，
//! 所以汇总放在命令层。

use std::path::Path;
use std::sync::Arc;

use crate::alert_webhook::{self, AlertWebhookView, EndpointInput, SourceSwitches};
use crate::app_paths::AppContext;

fn source_switches(app_data_dir: &Path) -> SourceSwitches {
    let period_report = crate::period_report::load_settings(app_data_dir);
    SourceSwitches {
        budget: crate::budget::load_settings(app_data_dir).reminders_on(),
        quota: crate::quota::alerts::load_settings(app_data_dir).enabled,
        anomaly: crate::usage_anomaly::load_settings(app_data_dir).notify,
        period_report: Some(period_report.weekly || period_report.monthly),
    }
}

#[tauri::command]
pub async fn get_alert_webhooks(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<AlertWebhookView, String> {
    let app = app_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || view(app.app_data_dir()))
        .await
        .map_err(|error| format!("get_alert_webhooks task panicked: {error}"))
}

#[tauri::command]
pub async fn set_alert_webhooks_enabled(
    app_state: tauri::State<'_, Arc<AppContext>>,
    enabled: bool,
) -> Result<AlertWebhookView, String> {
    let app = app_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        alert_webhook::set_enabled(app.app_data_dir(), enabled)?;
        Ok(view(app.app_data_dir()))
    })
    .await
    .map_err(|error| format!("set_alert_webhooks_enabled task panicked: {error}"))?
}

#[tauri::command]
pub async fn save_alert_webhook(
    app_state: tauri::State<'_, Arc<AppContext>>,
    input: EndpointInput,
) -> Result<AlertWebhookView, String> {
    let app = app_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        alert_webhook::upsert_endpoint(app.app_data_dir(), alert_webhook::keyring_store(), input)?;
        Ok(view(app.app_data_dir()))
    })
    .await
    .map_err(|error| format!("save_alert_webhook task panicked: {error}"))?
}

#[tauri::command]
pub async fn delete_alert_webhook(
    app_state: tauri::State<'_, Arc<AppContext>>,
    id: String,
) -> Result<AlertWebhookView, String> {
    if !alert_webhook::valid_id(&id) {
        return Err(msg!("Webhook 配置 ID 无效。", "The webhook ID is invalid."));
    }
    let app = app_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        alert_webhook::remove_endpoint(app.app_data_dir(), alert_webhook::keyring_store(), &id)?;
        Ok(view(app.app_data_dir()))
    })
    .await
    .map_err(|error| format!("delete_alert_webhook task panicked: {error}"))?
}

fn view(app_data_dir: &Path) -> AlertWebhookView {
    alert_webhook::view(app_data_dir, source_switches(app_data_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn period_report_switch_follows_either_cadence() {
        let dir = std::env::temp_dir().join(format!(
            "tokenledger_webhook_sources_{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        crate::private_app_data::write_private_app_data_file(
            &dir,
            "period_report_settings.json",
            br#"{"weekly":false,"monthly":false}"#,
        )
        .unwrap();
        assert_eq!(source_switches(&dir).period_report, Some(false));
        crate::private_app_data::write_private_app_data_file(
            &dir,
            "period_report_settings.json",
            br#"{"weekly":true,"monthly":false}"#,
        )
        .unwrap();
        assert_eq!(source_switches(&dir).period_report, Some(true));
        crate::private_app_data::write_private_app_data_file(
            &dir,
            "period_report_settings.json",
            br#"{"weekly":false,"monthly":true}"#,
        )
        .unwrap();
        assert_eq!(source_switches(&dir).period_report, Some(true));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
