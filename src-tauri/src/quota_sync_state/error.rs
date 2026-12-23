//! 额度同步的失败分类：原因码、给用户看的说法。

pub(crate) const REMOTE_CLEAR_INCOMPLETE: &str = "quota_sync_remote_clear_incomplete";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum QuotaRpcError {
    AuthRequired,
    ServiceRoleRejected,
    MissingRpc,
    UnsupportedTransport,
    InvalidEpoch,
    StaleEpoch,
    InvalidProviderGeneration,
    StaleProviderGeneration,
    Superseded,
    InvalidPayload,
    InvalidProviderCount,
    CapacityExceeded,
    PayloadTooLarge,
    RateLimited,
    Http(u16),
    Transport,
    InvalidResponse,
    ClearOutcomeUnknown,
    ClearOutcomeUnknownLocalStopIncomplete,
    ClearLocalStopIncomplete,
    ClearDispatchStopIncomplete,
    ClearRejectedDeviceStopped,
}

impl QuotaRpcError {
    pub(crate) fn reason_code(self) -> &'static str {
        match self {
            Self::AuthRequired => "quota_sync_auth_required",
            Self::ServiceRoleRejected => "quota_sync_service_role_rejected",
            Self::MissingRpc => "quota_sync_rpc_unavailable",
            Self::UnsupportedTransport => "quota_sync_unsupported_transport",
            Self::InvalidEpoch => "quota_sync_invalid_epoch",
            Self::StaleEpoch => "quota_sync_stale_epoch",
            Self::InvalidProviderGeneration => "quota_sync_invalid_provider_generation",
            Self::StaleProviderGeneration => "quota_sync_stale_provider_generation",
            Self::Superseded => "quota_sync_superseded",
            Self::InvalidPayload => "quota_sync_invalid_payload",
            Self::InvalidProviderCount => "quota_sync_invalid_provider_count",
            Self::CapacityExceeded => "quota_sync_capacity_exceeded",
            Self::PayloadTooLarge => "quota_sync_payload_too_large",
            Self::RateLimited => "quota_sync_rate_limited",
            Self::Http(_) => "quota_sync_http_error",
            Self::Transport => "quota_sync_transport_error",
            Self::InvalidResponse => "quota_sync_invalid_response",
            Self::ClearOutcomeUnknown => "quota_sync_clear_outcome_unknown",
            Self::ClearOutcomeUnknownLocalStopIncomplete => {
                "quota_sync_clear_outcome_unknown_local_stop_incomplete"
            }
            Self::ClearLocalStopIncomplete => "quota_sync_clear_local_stop_incomplete",
            Self::ClearDispatchStopIncomplete => "quota_sync_clear_dispatch_stop_incomplete",
            Self::ClearRejectedDeviceStopped => "quota_sync_clear_rejected_device_stopped",
        }
    }

    pub(crate) fn safe_message(self) -> String {
        match self {
            Self::AuthRequired => "请先登录云端账户。".to_string(),
            Self::ServiceRoleRejected => "额度同步只接受 Supabase publishable key。".to_string(),
            Self::MissingRpc => "云端额度同步能力尚未部署。".to_string(),
            Self::StaleEpoch => "云端额度授权已变化，请重新显式启用同步。".to_string(),
            Self::StaleProviderGeneration => {
                "云端 Provider 已被另一台设备更新，请刷新后重试。".to_string()
            }
            Self::Superseded => "额度同步请求已被更新的本地状态取代。".to_string(),
            Self::InvalidProviderCount => {
                "跨设备额度同步最多支持 8 个活跃来源；请在额度设置中关闭部分本机来源后重试。"
                    .to_string()
            }
            Self::CapacityExceeded => "本次同步会使云端活跃额度来源超过 8 个上限，新增来源未同步；关闭本机来源不会删除云端历史。如需删除全部云端快照，请在设置中明确确认该操作。".to_string(),
            Self::ClearOutcomeUnknown => "quota_sync_clear_outcome_unknown: 云端清空结果尚未确认，可能已经完成；请检查云端状态后再决定是否重试，不会自动再次清空。".to_string(),
            Self::ClearOutcomeUnknownLocalStopIncomplete => "quota_sync_clear_outcome_unknown_local_stop_incomplete: 云端清空结果尚未确认，本机停止同步也未完整落盘；当前进程保持安全封锁，请先重试关闭同步，不会自动再次清空云端。".to_string(),
            Self::ClearLocalStopIncomplete => "quota_sync_clear_local_stop_incomplete: 云端额度已确认清空，但本机停止同步尚未完成；本机保持安全封锁，请重试关闭同步。".to_string(),
            Self::ClearDispatchStopIncomplete => "quota_sync_clear_dispatch_stop_incomplete: 本机安全停止尚未完整落盘，云端清空尚未发送；当前进程保持封锁，请先重试关闭同步。".to_string(),
            Self::ClearRejectedDeviceStopped => "quota_sync_clear_rejected_device_stopped: 云端未确认本次清空请求，本机已安全停止同步；请检查云端状态，需继续同步时重新显式启用，不会自动再次清空。".to_string(),
            Self::PayloadTooLarge => "额度快照超过安全传输上限。".to_string(),
            Self::RateLimited => "云端额度同步请求过于频繁，请稍后重试。".to_string(),
            Self::Http(status) => format!("云端额度同步失败（HTTP {status}）。"),
            Self::Transport => "暂时无法连接云端额度同步服务。".to_string(),
            Self::UnsupportedTransport
            | Self::InvalidEpoch
            | Self::InvalidProviderGeneration
            | Self::InvalidPayload
            | Self::InvalidResponse => "云端额度同步响应不符合安全契约。".to_string(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ReauthorizationFailure {
    pub(crate) error: QuotaRpcError,
    pub(crate) rollback_failed: bool,
}

impl From<QuotaRpcError> for ReauthorizationFailure {
    fn from(error: QuotaRpcError) -> Self {
        Self {
            error,
            rollback_failed: false,
        }
    }
}
