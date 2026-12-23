//! 云端额度的 RPC：会话围栏、发请求、错误分类、响应核对。
//!
//! - **会话围栏**（`QuotaRpcSessionFence`）：每次登录会话有一个代号；请求途中用户登出或换号，
//!   迟到的响应必须被丢弃，而不是写进新账号的缓存；
//! - **错误分类**（`QuotaRpcError`）：把「网络失败 / 未授权 / 服务端拒绝 / 响应损坏」分开，
//!   上层据此决定重试、重新授权还是标记为不可得；
//! - **响应核对**（`fetch_*` / `parse_*`）：版本、epoch、revision 与来源状态都对得上才交给上层。
//!
//! 什么时候可以发、发完写哪些本机状态，由 `quota_sync` 决定。

use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(test)]
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::bounded_http::{read_body, BodyError};
use crate::quota::QuotaScope;
use crate::quota_sync_state::{
    provider_key, prune_unknown_unit_windows, valid_rfc3339, valid_string,
    validate_provider_states, validate_synced_providers, ClearQuotaMetadata,
    ClearQuotaSnapshotsResponse, CloudIdentity, DeleteQuotaProviderResponse,
    GetQuotaSnapshotsResponse, PostgrestErrorBody, QuotaRpcError, QuotaSyncBinding,
    UpsertQuotaSnapshotsResponse, CURRENCY_TRANSPORT_VERSION, MAX_SAFE_INTEGER, MAX_STRING_BYTES,
    TRANSPORT_VERSION,
};

pub(super) const MAX_RPC_RESPONSE_BYTES: usize = 128 * 1024;
const MAX_ERROR_RESPONSE_BYTES: usize = 8 * 1024;
pub(super) const MAX_CLEAR_METADATA_BYTES: usize = 1024;

pub(super) struct QuotaRpcSessionFence {
    pub(super) app: AppContext,
    pub(super) lease: crate::cloud_session::CloudSessionUseLease,
}

pub(super) struct QuotaRpcContext {
    pub(super) identity: CloudIdentity,
    pub(super) supabase_key: String,
    pub(super) access_token: String,
    pub(super) client: reqwest::Client,
    pub(super) session_fence: Option<QuotaRpcSessionFence>,
    #[cfg(test)]
    pub(super) test_session_generation: Option<(Arc<std::sync::atomic::AtomicU64>, u64)>,
    #[cfg(test)]
    pub(super) before_clear_authorization: Option<Arc<dyn Fn() + Send + Sync>>,
}

impl QuotaRpcSessionFence {
    fn ensure_current(&self) -> Result<(), QuotaRpcError> {
        self.lease
            .ensure_current(&self.app)
            .map_err(|_| QuotaRpcError::Superseded)
    }

    fn commit_if_current<T>(
        &self,
        mutation: impl FnOnce() -> Result<T, QuotaRpcError>,
    ) -> Result<T, QuotaRpcError> {
        let mut result = None;
        self.lease
            .commit_if_current(&self.app, || {
                result = Some(mutation());
                Ok(())
            })
            .map_err(|_| QuotaRpcError::Superseded)?;
        result.unwrap_or(Err(QuotaRpcError::InvalidResponse))
    }
}

impl QuotaRpcContext {
    pub(super) async fn for_app(app: &AppContext) -> Result<Self, QuotaRpcError> {
        let before = crate::cloud_session::load_cloud_config_file(app)
            .map_err(|_| QuotaRpcError::AuthRequired)?;
        if crate::cloud_session::is_forbidden_supabase_service_role_key(&before.supabase_key) {
            return Err(QuotaRpcError::ServiceRoleRejected);
        }
        if before.session.is_none() {
            return Err(QuotaRpcError::AuthRequired);
        }
        let (config, lease) = crate::cloud_session::acquire_current_cloud_session(app)
            .await
            .map_err(|_| QuotaRpcError::Transport)?;
        let session = config.session.ok_or(QuotaRpcError::AuthRequired)?;
        if crate::cloud_session::is_forbidden_supabase_service_role_key(&config.supabase_key) {
            return Err(QuotaRpcError::ServiceRoleRejected);
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| QuotaRpcError::Transport)?;
        Ok(Self {
            identity: CloudIdentity {
                origin: config.supabase_url,
                user_id: session.user_id,
            },
            supabase_key: config.supabase_key,
            access_token: session.access_token,
            client,
            session_fence: Some(QuotaRpcSessionFence {
                app: app.clone(),
                lease,
            }),
            #[cfg(test)]
            test_session_generation: None,
            #[cfg(test)]
            before_clear_authorization: None,
        })
    }

    pub(super) async fn call(
        &self,
        function_name: &str,
        payload: &Value,
    ) -> Result<Value, QuotaRpcError> {
        self.call_with_budget(
            function_name,
            payload,
            MAX_RPC_RESPONSE_BYTES,
            || Ok(()),
            None,
        )
        .await
    }

    pub(super) async fn call_with_budget(
        &self,
        function_name: &str,
        payload: &Value,
        response_budget: usize,
        before_send: impl FnOnce() -> Result<(), QuotaRpcError>,
        sent: Option<&AtomicBool>,
    ) -> Result<Value, QuotaRpcError> {
        self.ensure_session_current()?;
        let request = self
            .client
            .post(format!(
                "{}/rest/v1/rpc/{function_name}",
                self.identity.origin
            ))
            .header("apikey", &self.supabase_key)
            .header("Authorization", format!("Bearer {}", self.access_token))
            .header("Content-Type", "application/json")
            .json(payload);
        self.ensure_session_current()?;
        #[cfg(test)]
        if function_name == "clear_quota_snapshots_v2" {
            if let Some(observer) = &self.before_clear_authorization {
                observer();
            }
        }
        before_send()?;
        if let Some(sent) = sent {
            // Once send starts, a lost response cannot prove that the server
            // did not commit. Destructive callers must preserve that uncertainty.
            debug_assert!(sent.load(Ordering::SeqCst));
        }
        let response = request.send().await.map_err(|_| QuotaRpcError::Transport)?;
        self.ensure_session_current()?;
        let status = response.status();
        if matches!(status.as_u16(), 401 | 403) {
            return Err(QuotaRpcError::AuthRequired);
        }
        if status.as_u16() == 404 && function_name != "get_quota_snapshot_clear_metadata_v2" {
            return Err(QuotaRpcError::MissingRpc);
        }
        if status.as_u16() == 429 {
            return Err(QuotaRpcError::RateLimited);
        }
        if status.is_success() {
            let bytes =
                read_body(response, response_budget)
                    .await
                    .map_err(|error| match error {
                        BodyError::Transport(_) => QuotaRpcError::Transport,
                        BodyError::TooLarge => QuotaRpcError::InvalidResponse,
                    })?;
            self.ensure_session_current()?;
            return serde_json::from_slice(&bytes).map_err(|_| QuotaRpcError::InvalidResponse);
        }
        let bytes = match read_body(response, MAX_ERROR_RESPONSE_BYTES).await {
            Ok(bytes) => bytes,
            Err(BodyError::Transport(_)) => return Err(QuotaRpcError::Transport),
            Err(BodyError::TooLarge) => return Err(QuotaRpcError::Http(status.as_u16())),
        };
        self.ensure_session_current()?;
        if let Ok(error) = serde_json::from_slice::<PostgrestErrorBody>(&bytes) {
            if error.code == "PGRST202" {
                return Err(QuotaRpcError::MissingRpc);
            }
            if error.details.is_none() && error.hint.is_none() {
                let classified = match (error.code.as_str(), error.message.as_str()) {
                    ("22023", "quota_snapshot_unsupported_transport") => {
                        Some(QuotaRpcError::UnsupportedTransport)
                    }
                    ("22023", "quota_snapshot_invalid_epoch") => Some(QuotaRpcError::InvalidEpoch),
                    ("22023", "quota_snapshot_stale_epoch") => Some(QuotaRpcError::StaleEpoch),
                    ("22023", "quota_snapshot_invalid_provider_generation") => {
                        Some(QuotaRpcError::InvalidProviderGeneration)
                    }
                    ("22023", "quota_snapshot_stale_provider_generation") => {
                        Some(QuotaRpcError::StaleProviderGeneration)
                    }
                    ("22023", "quota_snapshot_invalid_payload") => {
                        Some(QuotaRpcError::InvalidPayload)
                    }
                    ("22023", "quota_snapshot_payload_too_large") => {
                        Some(QuotaRpcError::PayloadTooLarge)
                    }
                    ("22023", "quota_snapshot_capacity_exceeded") => {
                        Some(QuotaRpcError::CapacityExceeded)
                    }
                    ("42501", _) => Some(QuotaRpcError::AuthRequired),
                    _ => None,
                };
                if let Some(error) = classified {
                    return Err(error);
                }
            }
        }
        Err(QuotaRpcError::Http(status.as_u16()))
    }

    pub(super) fn ensure_session_current(&self) -> Result<(), QuotaRpcError> {
        #[cfg(test)]
        if self
            .test_session_generation
            .as_ref()
            .is_some_and(|(generation, captured)| generation.load(Ordering::SeqCst) != *captured)
        {
            return Err(QuotaRpcError::Superseded);
        }
        self.session_fence
            .as_ref()
            .map_or(Ok(()), QuotaRpcSessionFence::ensure_current)
    }

    pub(super) fn commit_if_session_current<T>(
        &self,
        mutation: impl FnOnce() -> Result<T, QuotaRpcError>,
    ) -> Result<T, QuotaRpcError> {
        self.ensure_session_current()?;
        match self.session_fence.as_ref() {
            Some(fence) => fence.commit_if_current(mutation),
            None => mutation(),
        }
    }
}

fn validate_transport_header(
    status: &str,
    transport_version: u8,
    expected_transport_version: u8,
    epoch: u64,
    revision: u64,
    generated_at: &str,
) -> Result<(), QuotaRpcError> {
    if status != "ok"
        || transport_version != expected_transport_version
        || epoch > MAX_SAFE_INTEGER
        || revision > MAX_SAFE_INTEGER
        || !valid_rfc3339(generated_at)
    {
        return Err(QuotaRpcError::InvalidResponse);
    }
    Ok(())
}

pub(super) fn get_function_name(transport_version: u8) -> &'static str {
    if transport_version >= CURRENCY_TRANSPORT_VERSION {
        "get_quota_snapshots_v3"
    } else {
        "get_quota_snapshots_v2"
    }
}

pub(super) fn upsert_function_name(transport_version: u8) -> &'static str {
    if transport_version >= CURRENCY_TRANSPORT_VERSION {
        "upsert_quota_snapshots_v3"
    } else {
        "upsert_quota_snapshots_v2"
    }
}

/// Reads through v3 first; a cloud that has not deployed it answers with a
/// missing-function error and is read through v2 instead (contract §6.1).
pub(super) async fn fetch_remote_snapshots(
    context: &QuotaRpcContext,
) -> Result<GetQuotaSnapshotsResponse, QuotaRpcError> {
    match context
        .call(get_function_name(CURRENCY_TRANSPORT_VERSION), &json!({}))
        .await
    {
        Ok(value) => parse_get_response(value, CURRENCY_TRANSPORT_VERSION),
        Err(QuotaRpcError::MissingRpc) => parse_get_response(
            context
                .call(get_function_name(TRANSPORT_VERSION), &json!({}))
                .await?,
            TRANSPORT_VERSION,
        ),
        Err(error) => Err(error),
    }
}

pub(super) fn parse_get_response(
    mut value: Value,
    expected_transport_version: u8,
) -> Result<GetQuotaSnapshotsResponse, QuotaRpcError> {
    if expected_transport_version >= CURRENCY_TRANSPORT_VERSION {
        prune_unknown_unit_windows(&mut value);
    }
    let response = serde_json::from_value::<GetQuotaSnapshotsResponse>(value)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_transport_header(
        &response.status,
        response.transport_version,
        expected_transport_version,
        response.epoch,
        response.revision,
        &response.generated_at,
    )?;
    validate_synced_providers(&response.providers, response.transport_version)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_provider_states(
        &response.providers,
        &response.provider_states,
        response.transport_version,
    )?;
    Ok(response)
}

pub(super) async fn fetch_clear_metadata(
    context: &QuotaRpcContext,
) -> Result<ClearQuotaMetadata, QuotaRpcError> {
    match context
        .call_with_budget(
            "get_quota_snapshot_clear_metadata_v2",
            &json!({}),
            MAX_CLEAR_METADATA_BYTES,
            || Ok(()),
            None,
        )
        .await
    {
        Ok(value) => {
            let metadata: ClearQuotaMetadata =
                serde_json::from_value(value).map_err(|_| QuotaRpcError::InvalidResponse)?;
            validate_transport_header(
                &metadata.status,
                metadata.transport_version,
                TRANSPORT_VERSION,
                metadata.epoch,
                metadata.revision,
                &metadata.generated_at,
            )?;
            if !valid_string(&metadata.generated_at, MAX_STRING_BYTES, false) {
                return Err(QuotaRpcError::InvalidResponse);
            }
            Ok(metadata)
        }
        Err(QuotaRpcError::MissingRpc) => {
            // Older servers remain usable only when their complete snapshot
            // passes the ordinary reader. Never salvage a header from bad data.
            let remote = fetch_remote_snapshots(context).await?;
            Ok(ClearQuotaMetadata {
                status: remote.status,
                transport_version: TRANSPORT_VERSION,
                epoch: remote.epoch,
                revision: remote.revision,
                generated_at: remote.generated_at,
            })
        }
        Err(error) => Err(error),
    }
}

pub(super) fn parse_upsert_response(
    mut value: Value,
    expected_transport_version: u8,
    expected_epoch: u64,
    previous_revision: u64,
    provider_count: usize,
) -> Result<UpsertQuotaSnapshotsResponse, QuotaRpcError> {
    if expected_transport_version >= CURRENCY_TRANSPORT_VERSION {
        prune_unknown_unit_windows(&mut value);
    }
    let response = serde_json::from_value::<UpsertQuotaSnapshotsResponse>(value)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_transport_header(
        &response.status,
        response.transport_version,
        expected_transport_version,
        response.epoch,
        response.revision,
        &response.generated_at,
    )?;
    if response.epoch != expected_epoch
        || response.revision < previous_revision
        || response.upserted_provider_count + response.ignored_provider_count != provider_count
        || response.upserted_provider_count > provider_count
        || response.ignored_provider_count > provider_count
    {
        return Err(QuotaRpcError::InvalidResponse);
    }
    validate_synced_providers(&response.providers, response.transport_version)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_provider_states(
        &response.providers,
        &response.provider_states,
        response.transport_version,
    )?;
    Ok(response)
}

pub(super) fn parse_clear_response(
    value: Value,
    previous: Option<&QuotaSyncBinding>,
) -> Result<ClearQuotaSnapshotsResponse, QuotaRpcError> {
    let response = serde_json::from_value::<ClearQuotaSnapshotsResponse>(value)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_transport_header(
        &response.status,
        response.transport_version,
        TRANSPORT_VERSION,
        response.epoch,
        response.revision,
        &response.generated_at,
    )?;
    if let Some(previous) = previous {
        if response.epoch <= previous.epoch || response.revision <= previous.revision {
            return Err(QuotaRpcError::InvalidResponse);
        }
    }
    // A historical server bug could leave more than eight active rows. Explicit
    // clear may acknowledge all of them, but must prove that no active row remains.
    if response.cleared_provider_count > response.provider_states.len()
        || !response.providers.is_empty()
        || response.provider_states.iter().any(|state| !state.deleted)
    {
        return Err(QuotaRpcError::InvalidResponse);
    }
    validate_synced_providers(&response.providers, TRANSPORT_VERSION)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_provider_states(
        &response.providers,
        &response.provider_states,
        TRANSPORT_VERSION,
    )?;
    Ok(response)
}

pub(super) fn parse_delete_response(
    value: Value,
    previous: &QuotaSyncBinding,
    provider_id: &str,
    scope: QuotaScope,
    previous_generation: u64,
) -> Result<DeleteQuotaProviderResponse, QuotaRpcError> {
    let response = serde_json::from_value::<DeleteQuotaProviderResponse>(value)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_transport_header(
        &response.status,
        response.transport_version,
        TRANSPORT_VERSION,
        response.epoch,
        response.revision,
        &response.generated_at,
    )?;
    if response.epoch != previous.epoch
        || response.revision <= previous.revision
        || response.deleted_provider_id != provider_id
        || response.deleted_scope != scope
        || response.provider_generation != previous_generation.saturating_add(1)
        || response.provider_generation > MAX_SAFE_INTEGER
    {
        return Err(QuotaRpcError::InvalidResponse);
    }
    validate_synced_providers(&response.providers, TRANSPORT_VERSION)
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    validate_provider_states(
        &response.providers,
        &response.provider_states,
        TRANSPORT_VERSION,
    )?;
    let deleted_key = provider_key(provider_id, scope);
    if !response.provider_states.iter().any(|state| {
        provider_key(&state.provider_id, state.scope) == deleted_key
            && state.deleted
            && state.generation == response.provider_generation
    }) {
        return Err(QuotaRpcError::InvalidResponse);
    }
    Ok(response)
}
