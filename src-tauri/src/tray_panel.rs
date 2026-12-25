//! 托盘面板的状态与三个快捷开关（托盘数字用的「最紧额度」在 `quota::tightest`）。
//!
//! 网关（模型接入总开关，面板里只能打开；关闭要去主窗口检查 Agent）、后台同步、后台扫描三个开关。挂件窗口只拿到这两条命令，
//! 拿不到通用 `save_settings`，也读不到任何密钥、地址或账号。

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{Emitter, Manager};

use crate::app_paths::AppContext;
use crate::gateway::Gateway;
use crate::settings::{self, AppSettings, BackgroundPause};

/// 面板不直接关网关：关之前要在主窗口检查仍指向网关的 Agent。
pub const GATEWAY_CLOSE_IN_MAIN: crate::language::Text = crate::language::Text::new(
    "关闭网关请在主窗口「模型接入」完成",
    "Turn the gateway off under “Model access” in the main window",
);

/// 托盘面板顶部开关区要的状态。只有开关与运行状态，不带地址、令牌或错误原文。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrayPanelStatus {
    /// 模型接入总开关（网关监听随它启停）。
    pub gateway_enabled: bool,
    pub gateway_running: bool,
    pub gateway_port: u16,
    /// 网关开着却没在监听（端口被占等）：面板只说「未运行」，原因去主窗口看。
    pub gateway_failed: bool,
    /// 网关开着但没有启用的供应商：不会启动，也没有错误。面板提示去主窗口添加，而不是一直写「正在启动」。
    pub gateway_no_provider: bool,
    pub sync_paused: bool,
    pub scan_paused: bool,
    pub scan_interval_secs: u64,
}

/// 网关「开着却没在跑」时的两种原因：有错误（端口被占等）记为失败；没有错误且没有启用的供应商
/// 记为未配置。两者都不是时才是真的正在启动。返回 (failed, no_provider)。
fn gateway_idle_reason(
    enabled: bool,
    running: bool,
    has_error: bool,
    has_provider: bool,
) -> (bool, bool) {
    let idle = enabled && !running;
    (idle && has_error, idle && !has_error && !has_provider)
}

fn panel_status(settings: &AppSettings, gateway: &Gateway) -> TrayPanelStatus {
    let status = gateway.status();
    let (gateway_failed, gateway_no_provider) = gateway_idle_reason(
        settings.model_access_enabled,
        status.running,
        status.error.is_some(),
        gateway.has_enabled_provider(),
    );
    TrayPanelStatus {
        gateway_enabled: settings.model_access_enabled,
        gateway_running: status.running,
        gateway_port: status.port,
        gateway_failed,
        gateway_no_provider,
        sync_paused: settings.background_sync_paused,
        scan_paused: settings.background_scan_paused,
        scan_interval_secs: settings.scan_interval_secs,
    }
}

/// 快捷开关的目标。字符串取值是闭合集合，未知值直接拒绝。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PanelToggle {
    Gateway,
    Sync,
    Scan,
}

impl PanelToggle {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "gateway" => Ok(PanelToggle::Gateway),
            "sync" => Ok(PanelToggle::Sync),
            "scan" => Ok(PanelToggle::Scan),
            _ => Err(msg!("未知的快捷开关", "Unknown quick switch")),
        }
    }
}

fn store_settings(state: &Mutex<AppSettings>, saved: &AppSettings) {
    let mut guard = crate::poisoned_lock::lock(state);
    guard.model_access_enabled = saved.model_access_enabled;
    guard.background_scan_paused = saved.background_scan_paused;
    guard.background_sync_paused = saved.background_sync_paused;
}

#[tauri::command]
pub fn tray_panel_status(
    settings_state: tauri::State<'_, Arc<Mutex<AppSettings>>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<TrayPanelStatus, String> {
    let settings = settings_state
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();
    Ok(panel_status(&settings, &gateway))
}

/// 托盘面板的快捷开关。每一项都只改自己那个字段（专用读改写），改完广播
/// `settings-updated`，主窗口与另一块挂件随之刷新。
#[tauri::command]
pub fn tray_panel_toggle(
    app_handle: tauri::AppHandle,
    app: tauri::State<'_, Arc<AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<AppSettings>>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
    target: String,
    enabled: bool,
) -> Result<TrayPanelStatus, String> {
    let target = PanelToggle::parse(&target)?;
    let saved = match target {
        // 关网关要先检查哪些 Agent 还指向网关并提供恢复（主窗口「模型接入」卡片），面板只负责打开；
        // 这里拒绝关闭，避免绕过那一步让 Agent 的请求无声失败。
        PanelToggle::Gateway if !enabled => return Err(GATEWAY_CLOSE_IN_MAIN.to_string()),
        PanelToggle::Gateway => {
            let saved = settings::update_model_access_enabled(&app, enabled)?;
            gateway.set_enabled(saved.model_access_enabled);
            saved
        }
        // 开关文案是「后台同步 / 后台扫描」开着，存的是「暂停」，所以取反。
        PanelToggle::Sync => {
            settings::update_background_pause(&app, BackgroundPause::Sync, !enabled)?
        }
        PanelToggle::Scan => {
            settings::update_background_pause(&app, BackgroundPause::Scan, !enabled)?
        }
    };
    store_settings(&settings_state, &saved);
    let _ = app_handle.emit(
        "settings-updated",
        serde_json::json!({ "source": "tray-panel" }),
    );
    if let Some(state) = app_handle.try_state::<Arc<Mutex<AppSettings>>>() {
        if let Ok(guard) = state.lock() {
            return Ok(panel_status(&guard, &gateway));
        }
    }
    Ok(panel_status(&saved, &gateway))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gateway_close_message_points_to_the_main_window() {
        assert!(GATEWAY_CLOSE_IN_MAIN.get().contains("主窗口"));
    }

    #[test]
    fn an_enabled_gateway_without_providers_is_not_reported_as_starting() {
        assert_eq!(
            gateway_idle_reason(true, false, false, false),
            (false, true)
        );
        assert_eq!(gateway_idle_reason(true, false, true, false), (true, false));
        assert_eq!(
            gateway_idle_reason(true, false, false, true),
            (false, false)
        );
        assert_eq!(gateway_idle_reason(true, true, false, true), (false, false));
        assert_eq!(
            gateway_idle_reason(false, false, false, false),
            (false, false)
        );
    }

    #[test]
    fn unknown_toggle_targets_are_rejected() {
        assert_eq!(PanelToggle::parse("gateway"), Ok(PanelToggle::Gateway));
        assert_eq!(PanelToggle::parse("sync"), Ok(PanelToggle::Sync));
        assert_eq!(PanelToggle::parse("scan"), Ok(PanelToggle::Scan));
        assert!(PanelToggle::parse("save_settings").is_err());
    }
}
