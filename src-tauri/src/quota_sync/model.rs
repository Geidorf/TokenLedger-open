//! 云端额度同步的线上数据形状：状态、绑定、缓存、RPC 请求与响应。
//!
//! 从 `quota_sync/mod.rs` 切出的第三块。这些类型是**契约的落点**：字段名用 `camelCase`
//! 与 `docs/contracts/quota-provider-v1.md` 及 Supabase RPC 对齐，`deny_unknown_fields`
//! 让服务端多返回一个字段就成为显式错误而不是静默忽略。
//!
//! 单独成文件的价值在于可对照阅读：想知道「我们往云端写了什么、从云端读了什么」，
//! 打开这一份就够，不必在 3,000 行同步逻辑里翻结构体定义。

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::quota::{
    QuotaCapability, QuotaMode, QuotaScope, QuotaSource, QuotaStatus, QuotaUnit, QuotaWindowStatus,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum QuotaSyncState {
    Disabled,
    Active,
    Syncing,
    Paused,
    AuthRequired,
    Unavailable,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSyncStatus {
    pub enabled: bool,
    pub state: QuotaSyncState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_synced_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason_code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct QuotaSyncBinding {
    pub(super) schema_version: u8,
    pub(super) transport_version: u8,
    pub(super) supabase_origin: String,
    pub(super) user_id: String,
    pub(super) epoch: u64,
    pub(super) revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) last_synced_at: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SyncedQuotaWindow {
    pub(super) provider_id: String,
    pub(super) window_id: String,
    pub(super) window_label: String,
    pub(super) scope: QuotaScope,
    pub(super) source: QuotaSource,
    pub(super) status: QuotaWindowStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) used: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) limit: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) remaining: Option<f64>,
    pub(super) unit: QuotaUnit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) currency: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) window_minutes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) resets_at: Option<String>,
    pub(super) observed_at: String,
    pub(super) fetched_at: String,
    pub(super) stale_after_seconds: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) reason_code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SyncedQuotaProvider {
    pub(super) schema_version: u8,
    pub(super) provider_id: String,
    pub(super) display_name: String,
    pub(super) scope: QuotaScope,
    pub(super) mode: QuotaMode,
    pub(super) capability: QuotaCapability,
    pub(super) status: QuotaStatus,
    pub(super) windows: Vec<SyncedQuotaWindow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) reason_code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct QuotaProviderState {
    pub(super) provider_id: String,
    pub(super) scope: QuotaScope,
    pub(super) generation: u64,
    pub(super) deleted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) source_observed_at: Option<String>,
    pub(super) received_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RemoteQuotaCache {
    pub(super) schema_version: u8,
    pub(super) transport_version: u8,
    pub(super) supabase_origin: String,
    pub(super) user_id: String,
    pub(super) epoch: u64,
    pub(super) revision: u64,
    pub(super) generated_at: String,
    pub(super) providers: Vec<SyncedQuotaProvider>,
    pub(super) provider_states: Vec<QuotaProviderState>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct QuotaUpsertEntry {
    pub(super) generation: u64,
    pub(super) envelope: SyncedQuotaProvider,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct GetQuotaSnapshotsResponse {
    pub(super) status: String,
    pub(super) transport_version: u8,
    pub(super) epoch: u64,
    pub(super) revision: u64,
    pub(super) generated_at: String,
    pub(super) providers: Vec<SyncedQuotaProvider>,
    pub(super) provider_states: Vec<QuotaProviderState>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ClearQuotaMetadata {
    pub(super) status: String,
    pub(super) transport_version: u8,
    pub(super) epoch: u64,
    pub(super) revision: u64,
    pub(super) generated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct UpsertQuotaSnapshotsResponse {
    pub(super) status: String,
    pub(super) transport_version: u8,
    pub(super) epoch: u64,
    pub(super) revision: u64,
    pub(super) upserted_provider_count: usize,
    pub(super) ignored_provider_count: usize,
    pub(super) generated_at: String,
    pub(super) providers: Vec<SyncedQuotaProvider>,
    pub(super) provider_states: Vec<QuotaProviderState>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ClearQuotaSnapshotsResponse {
    pub(super) status: String,
    pub(super) transport_version: u8,
    pub(super) epoch: u64,
    pub(super) revision: u64,
    pub(super) cleared_provider_count: usize,
    pub(super) generated_at: String,
    pub(super) providers: Vec<SyncedQuotaProvider>,
    pub(super) provider_states: Vec<QuotaProviderState>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct DeleteQuotaProviderResponse {
    pub(super) status: String,
    pub(super) transport_version: u8,
    pub(super) epoch: u64,
    pub(super) revision: u64,
    pub(super) generated_at: String,
    pub(super) providers: Vec<SyncedQuotaProvider>,
    pub(super) provider_states: Vec<QuotaProviderState>,
    pub(super) deleted_provider_id: String,
    pub(super) deleted_scope: QuotaScope,
    pub(super) provider_generation: u64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PostgrestErrorBody {
    pub(super) code: String,
    pub(super) message: String,
    pub(super) details: Option<Value>,
    pub(super) hint: Option<Value>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(super) struct CloudIdentity {
    pub(super) origin: String,
    pub(super) user_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RemoteClearPendingEntry {
    pub(super) supabase_origin: String,
    pub(super) user_id: String,
    #[serde(default)]
    pub(super) intent_id: String,
    pub(super) pending_since: String,
    pub(super) expires_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RemoteClearPendingStore {
    pub(super) schema_version: u8,
    pub(super) entries: Vec<RemoteClearPendingEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct LocalStopStore {
    pub(super) schema_version: u8,
    pub(super) active: bool,
}
