//! 额度同步在本机的状态：绑定、远端镜像、待清除意图、停止标记，以及「能不能发」的协调器。
//!
//! 不发任何请求。登录模块失效会话时要在同一步里停掉额度同步（失败即封锁），
//! 所以这一半必须在 `cloud_session` 之下；真正的上传与拉取在 `quota_sync`。

mod coordinator;
mod error;
mod local_state;
mod model;
mod persistence;
mod projection;
mod stop;
mod validation;

// 登录与后台调度只用这两个入口。
pub(crate) use coordinator::background_sync_is_suppressed;
pub(crate) use stop::invalidate_session_locally;

// 以下只给 `quota_sync` 用。
pub(crate) use coordinator::{coordinator, OperationClaim, QuotaSyncCoordinator};
pub(crate) use error::{QuotaRpcError, REMOTE_CLEAR_INCOMPLETE};
pub(crate) use local_state::{
    has_local_stop_pending, normalize_pending_identity, with_local_state_lock,
    write_local_stop_store_unlocked,
};
pub(crate) use model::{
    ClearQuotaMetadata, ClearQuotaSnapshotsResponse, CloudIdentity, DeleteQuotaProviderResponse,
    GetQuotaSnapshotsResponse, PostgrestErrorBody, QuotaSyncBinding, QuotaSyncState,
    QuotaSyncStatus, SyncedQuotaProvider, UpsertQuotaSnapshotsResponse,
};
pub(crate) use persistence::{
    binding_from_remote, load_binding, load_binding_result, load_remote_cache,
    remote_cache_from_delete, remote_cache_from_get, remote_cache_from_upsert, save_binding,
    save_remote_cache,
};
pub(crate) use projection::{
    build_projection, build_upsert_entries, provider_key, prune_unknown_unit_windows,
    validate_provider_states, validate_synced_providers,
};
pub(crate) use stop::{
    prepare_and_apply_stop, prepare_and_apply_stop_unlocked, rollback_enable_failure,
    stop_sync_locally_fail_closed,
};
pub(crate) use validation::{
    binding_matches, scope_key, valid_rfc3339, valid_string, CURRENCY_TRANSPORT_VERSION,
    MAX_SAFE_INTEGER, MAX_STABLE_ID_BYTES, MAX_STRING_BYTES, TRANSPORT_VERSION,
};

// `quota_sync` 的测试直接核对落盘文件、上限与中间步骤。
#[cfg(test)]
pub(crate) use coordinator::ReauthorizationFailure;
#[cfg(test)]
pub(crate) use local_state::{
    has_any_cleanup_pending_at, has_remote_clear_pending_at, load_local_stop_active_unlocked,
    load_remote_clear_pending_at, persist_remote_clear_pending_at,
    remote_clear_pending_intent_id_under_local_state, remote_clear_pending_store_lock,
    remove_remote_clear_pending_at,
    remove_remote_clear_pending_if_intent_matches_under_local_state, set_local_stop_active,
    with_remote_clear_pending_cross_process_lock, LOCAL_STATE_LOCK_FILE, LOCAL_STOP_FILE,
    REMOTE_CLEAR_PENDING_FILE, REMOTE_CLEAR_PENDING_LOCK_FILE, REMOTE_CLEAR_PENDING_SCHEMA_VERSION,
    REMOTE_CLEAR_PENDING_STORE_LOCK,
};
#[cfg(test)]
pub(crate) use model::{QuotaProviderState, RemoteClearPendingStore, RemoteQuotaCache};
#[cfg(test)]
pub(crate) use persistence::{
    clear_binding, clear_binding_checked, validate_remote_cache, BINDING_FILE,
    BINDING_SCHEMA_VERSION, MAX_REMOTE_CACHE_BYTES, REMOTE_CACHE_FILE,
};
#[cfg(test)]
pub(crate) use projection::{
    encode_projection, project_provider, provider_is_authorized, MAX_PROVIDERS,
    MAX_WINDOWS_PER_PROVIDER, PRODUCER_MAX_BYTES,
};
#[cfg(test)]
pub(crate) use stop::{prepare_and_apply_stop_with_observer, update_sync_setting};
#[cfg(test)]
pub(crate) use validation::{
    cloud_reason_code, local_only_stale_reason, provider_has_currency, reason_code_registered,
    strip_currency_providers,
};
