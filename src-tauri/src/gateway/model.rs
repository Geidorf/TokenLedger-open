//! 网关对界面暴露的数据形状：状态、路由决策流、供应商视图、写操作入参。
//!
//! 从 `gateway/mod.rs` 切出的第一块。这些类型是 IPC 与前端 store 的契约：
//! 字段一律 `camelCase`（`#[serde(rename_all = "camelCase")]`），改动要同步
//! `src/types.ts` 与设置页的展示逻辑。
//!
//! 与 `quota_sync/model.rs` 同一条理由：想知道「界面上那一片数据从哪来」，
//! 打开这一份就够，不必在网关的启动/路由/代理逻辑里翻结构体。

use serde::{Deserialize, Serialize};

use super::ledger::LedgerRecord;
use super::routing::RouteDecision;
use super::store::ProviderRecord;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayStatus {
    pub running: bool,
    /// 临时暂停：停监听但不动总开关。
    pub paused: bool,
    pub port: u16,
    pub base_url: Option<String>,
    pub token_hint: Option<String>,
    pub error: Option<String>,
    pub provider_count: usize,
    pub enabled_count: usize,
    /// 正在处理（响应体未读完也算）的请求数；没在监听时为 0。
    pub active_requests: usize,
    /// 同时处理的请求上限（gateway-safety-v1「活跃请求」）；超出的请求直接收到 503。
    pub max_active_requests: usize,
}

/// 改端口的结果：落盘后的设置，以及跟着换了地址（或没换成）的 Agent。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayPortChange {
    pub settings: crate::settings::AppSettings,
    pub agents: Vec<AgentReaddress>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentReaddress {
    pub agent: String,
    /// 没换成的原因；`None` 是换好了。
    pub error: Option<String>,
}

/// Read-only routing view for the live routing stage in the widget windows.
/// Carries only what the stage draws: no session ids, error bodies, decision
/// details, token counts or endpoints.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeed {
    pub running: bool,
    pub decisions: Vec<RoutingFeedDecision>,
    pub requests: Vec<RoutingFeedRequest>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeedDecision {
    pub ts: String,
    pub request_id: String,
    pub group: String,
    pub chosen: Option<String>,
    pub attempts: Vec<RoutingFeedAttempt>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeedAttempt {
    pub member: String,
    pub outcome: &'static str,
    pub status: Option<u16>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeedRequest {
    pub ts: String,
    pub request_id: String,
    pub logical_request_id: Option<String>,
    pub agent: Option<String>,
    pub provider: String,
    pub requested_model: String,
    pub upstream_model: String,
    pub group: Option<String>,
    pub status: u16,
    pub ok: bool,
}

impl From<RouteDecision> for RoutingFeedDecision {
    fn from(decision: RouteDecision) -> Self {
        Self {
            ts: decision.ts,
            request_id: decision.request_id,
            group: decision.group,
            chosen: decision.chosen,
            attempts: decision
                .attempts
                .into_iter()
                .map(|attempt| RoutingFeedAttempt {
                    member: attempt.member,
                    outcome: attempt.outcome,
                    status: attempt.status,
                })
                .collect(),
        }
    }
}

impl From<LedgerRecord> for RoutingFeedRequest {
    fn from(record: LedgerRecord) -> Self {
        Self {
            ts: record.ts,
            request_id: record.request_id,
            logical_request_id: record.logical_request_id,
            agent: record.agent,
            provider: record.provider,
            requested_model: record.requested_model,
            upstream_model: record.upstream_model,
            group: record.group,
            status: record.status,
            ok: record.ok,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderView {
    #[serde(flatten)]
    pub record: ProviderRecord,
    pub has_key: bool,
    /// Over a budget that makes routing groups try it last.
    pub over_budget: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetProviderKeyInput {
    pub id: String,
    pub key: String,
}

impl std::fmt::Debug for SetProviderKeyInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SetProviderKeyInput")
            .field("id", &self.id)
            .field("key", &crate::redact::Hidden(&self.key))
            .finish()
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexApplyInput {
    pub model: String,
    /// `beforeVersion` from the preview; a mismatch means the file changed.
    pub expected_version: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentApplyInput {
    pub agent: String,
    pub model: String,
    /// `beforeVersion` from the preview; a mismatch means a file changed.
    pub expected_version: Option<String>,
}
