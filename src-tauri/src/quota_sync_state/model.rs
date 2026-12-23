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
pub(crate) struct QuotaSyncBinding {
    pub(crate) schema_version: u8,
    pub(crate) transport_version: u8,
    pub(crate) supabase_origin: String,
    pub(crate) user_id: String,
    pub(crate) epoch: u64,
    pub(crate) revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) last_synced_at: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SyncedQuotaWindow {
    pub(crate) provider_id: String,
    pub(crate) window_id: String,
    pub(crate) window_label: String,
    pub(crate) scope: QuotaScope,
    pub(crate) source: QuotaSource,
    pub(crate) status: QuotaWindowStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) used: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) limit: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) remaining: Option<f64>,
    pub(crate) unit: QuotaUnit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) currency: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) window_minutes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) resets_at: Option<String>,
    pub(crate) observed_at: String,
    pub(crate) fetched_at: String,
    pub(crate) stale_after_seconds: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) reason_code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SyncedQuotaProvider {
    pub(crate) schema_version: u8,
    pub(crate) provider_id: String,
    pub(crate) display_name: String,
    pub(crate) scope: QuotaScope,
    pub(crate) mode: QuotaMode,
    pub(crate) capability: QuotaCapability,
    pub(crate) status: QuotaStatus,
    pub(crate) windows: Vec<SyncedQuotaWindow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) reason_code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct QuotaProviderState {
    pub(crate) provider_id: String,
    pub(crate) scope: QuotaScope,
    pub(crate) generation: u64,
    pub(crate) deleted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) source_observed_at: Option<String>,
    pub(crate) received_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RemoteQuotaCache {
    pub(crate) schema_version: u8,
    pub(crate) transport_version: u8,
    pub(crate) supabase_origin: String,
    pub(crate) user_id: String,
    pub(crate) epoch: u64,
    pub(crate) revision: u64,
    pub(crate) generated_at: String,
    pub(crate) providers: Vec<SyncedQuotaProvider>,
    pub(crate) provider_states: Vec<QuotaProviderState>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct QuotaUpsertEntry {
    pub(crate) generation: u64,
    pub(crate) envelope: SyncedQuotaProvider,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GetQuotaSnapshotsResponse {
    pub(crate) status: String,
    pub(crate) transport_version: u8,
    pub(crate) epoch: u64,
    pub(crate) revision: u64,
    pub(crate) generated_at: String,
    pub(crate) providers: Vec<SyncedQuotaProvider>,
    pub(crate) provider_states: Vec<QuotaProviderState>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ClearQuotaMetadata {
    pub(crate) status: String,
    pub(crate) transport_version: u8,
    pub(crate) epoch: u64,
    pub(crate) revision: u64,
    pub(crate) generated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UpsertQuotaSnapshotsResponse {
    pub(crate) status: String,
    pub(crate) transport_version: u8,
    pub(crate) epoch: u64,
    pub(crate) revision: u64,
    pub(crate) upserted_provider_count: usize,
    pub(crate) ignored_provider_count: usize,
    pub(crate) generated_at: String,
    pub(crate) providers: Vec<SyncedQuotaProvider>,
    pub(crate) provider_states: Vec<QuotaProviderState>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ClearQuotaSnapshotsResponse {
    pub(crate) status: String,
    pub(crate) transport_version: u8,
    pub(crate) epoch: u64,
    pub(crate) revision: u64,
    pub(crate) cleared_provider_count: usize,
    pub(crate) generated_at: String,
    pub(crate) providers: Vec<SyncedQuotaProvider>,
    pub(crate) provider_states: Vec<QuotaProviderState>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DeleteQuotaProviderResponse {
    pub(crate) status: String,
    pub(crate) transport_version: u8,
    pub(crate) epoch: u64,
    pub(crate) revision: u64,
    pub(crate) generated_at: String,
    pub(crate) providers: Vec<SyncedQuotaProvider>,
    pub(crate) provider_states: Vec<QuotaProviderState>,
    pub(crate) deleted_provider_id: String,
    pub(crate) deleted_scope: QuotaScope,
    pub(crate) provider_generation: u64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PostgrestErrorBody {
    pub(crate) code: String,
    pub(crate) message: String,
    pub(crate) details: Option<Value>,
    pub(crate) hint: Option<Value>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct CloudIdentity {
    pub(crate) origin: String,
    pub(crate) user_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RemoteClearPendingEntry {
    pub(crate) supabase_origin: String,
    pub(crate) user_id: String,
    #[serde(default)]
    pub(crate) intent_id: String,
    pub(crate) pending_since: String,
    pub(crate) expires_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RemoteClearPendingStore {
    pub(crate) schema_version: u8,
    pub(crate) entries: Vec<RemoteClearPendingEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LocalStopStore {
    pub(crate) schema_version: u8,
    pub(crate) active: bool,
}
