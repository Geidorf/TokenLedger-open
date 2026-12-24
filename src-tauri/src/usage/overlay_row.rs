//! 并入统计的一行网关类用量（本机网关、导入的外部账本、别的电脑共享），
//! 以及三种来源共用的行号、会话占位名与工具名写法。

use crate::gateway::ContextSize;

/// Prefix of the placeholder session id given to calls without a real session.
pub(super) const SYNTHETIC_SESSION_PREFIX: &str = "gateway:";

/// Where a merged row came from: TokenLedger's own gateway, or the external
/// ledger `usage.jsonl` imported by the user (`external_ledger_import`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum RowSource {
    #[default]
    Gateway,
    ImportedExternalLedger,
    /// Another computer's call, shared by the peer on WebDAV (`peer_shared`).
    SharedPeer,
}

impl RowSource {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Gateway => "gateway",
            Self::ImportedExternalLedger => "imported-external-ledger",
            Self::SharedPeer => "shared-peer",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct GatewayRow {
    pub id: i64,
    pub source: RowSource,
    pub request_id: String,
    pub tool: String,
    pub model: String,
    pub provider: String,
    pub session_id: String,
    pub real_session: bool,
    /// When the request was recorded (its end), in storage time.
    pub timestamp: String,
    /// `ts − latencyMs`, in storage time.
    pub start_timestamp: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cached_tokens: i64,
    pub cache_write_tokens: i64,
    /// `Some(true)` when the source stated the cache write; `None` leaves the
    /// split to be inferred from the counts.
    pub cache_write_known: Option<bool>,
    /// Machine the row is counted under; `None` is this computer.
    pub machine_id: Option<String>,
    /// Request duration in milliseconds as the gateway measured it; 0 when unknown.
    pub latency_ms: i64,
    /// Prompt composition sizes; only gateway rows recorded after it existed carry one.
    pub context: Option<ContextSize>,
}

pub(super) fn is_synthetic_session(session_id: &str) -> bool {
    session_id.starts_with(SYNTHETIC_SESSION_PREFIX)
}

pub(crate) fn tool_for_agent(agent: Option<&str>) -> String {
    match agent.map(str::trim).filter(|value| !value.is_empty()) {
        None => "gateway".to_string(),
        Some("claude-code") => "claude".to_string(),
        Some("gemini-cli") => "gemini".to_string(),
        Some(other) => other.to_string(),
    }
}

/// Stable negative id so gateway rows never collide with scanned row ids and
/// detail cursors stay valid across reloads (FNV-1a of the request id).
pub(super) fn row_id(request_id: &str) -> i64 {
    let hash = crate::stable_hash::fnv1a(request_id.as_bytes());
    -((hash & 0x3fff_ffff_ffff_ffff) as i64) - 1
}
