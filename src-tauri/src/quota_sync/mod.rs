//! Owner-scoped cross-device synchronization for validated quota snapshots.
//!
//! This module is deliberately separate from Stats v2. The renderer can only
//! enable/disable or request a refresh; it can never provide the Provider
//! payload. Rust reads locally authorized Providers, copies an allow-listed
//! projection, validates it, and sends per-Provider latest-wins entries through
//! the v2 RPCs. Cloud snapshots are cached owner-bound and merged only for
//! display; they are never echoed back as local observations.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::quota::{QuotaProviderEnvelope, QuotaScope, QuotaStatus, QuotaWindowStatus};
use crate::settings::AppSettings;
use crate::{quota, settings};

mod rpc;

use rpc::*;

use crate::quota_sync_state::*;

/// Contract §2.2 rule 5 for v3 readers: a window whose `unit` this build does
/// not recognize is dropped on its own. The envelope survives while it still
/// satisfies the status invariants (an `ok` envelope that lost its only fresh
/// window degrades to `stale`); otherwise it is omitted like an unsynced one.
fn synced_provider_into_display(
    provider: &SyncedQuotaProvider,
    now: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let mut windows = provider
        .windows
        .iter()
        .map(|window| {
            let observed = DateTime::parse_from_rfc3339(&window.observed_at)
                .ok()
                .map(|value| value.with_timezone(&Utc));
            let expired = window.status == QuotaWindowStatus::Ok
                && observed.is_none_or(|value| {
                    value + ChronoDuration::seconds(window.stale_after_seconds as i64) <= now
                });
            quota::QuotaWindowSnapshot {
                provider_id: window.provider_id.clone(),
                window_id: window.window_id.clone(),
                window_label: window.window_label.clone(),
                account_label: None,
                scope: window.scope,
                source: window.source,
                status: if expired {
                    QuotaWindowStatus::Stale
                } else {
                    window.status
                },
                used: window.used,
                limit: window.limit,
                remaining: window.remaining,
                unit: window.unit,
                currency: window.currency.clone(),
                window_minutes: window.window_minutes,
                resets_at: window.resets_at.clone(),
                observed_at: window.observed_at.clone(),
                fetched_at: window.fetched_at.clone(),
                stale_after_seconds: window.stale_after_seconds,
                reason_code: if expired {
                    Some("observation_stale".to_string())
                } else {
                    window.reason_code.clone()
                },
            }
        })
        .collect::<Vec<_>>();
    let has_ok = windows
        .iter()
        .any(|window| window.status == QuotaWindowStatus::Ok);
    let status = if has_ok {
        QuotaStatus::Ok
    } else if windows
        .iter()
        .any(|window| window.status == QuotaWindowStatus::Stale)
    {
        QuotaStatus::Stale
    } else {
        provider.status
    };
    if status == QuotaStatus::Stale {
        for window in &mut windows {
            if window.status == QuotaWindowStatus::Ok {
                window.status = QuotaWindowStatus::Stale;
                window.reason_code = Some("observation_stale".to_string());
            }
        }
    }
    QuotaProviderEnvelope {
        schema_version: provider.schema_version,
        provider_id: provider.provider_id.clone(),
        display_name: provider.display_name.clone(),
        scope: provider.scope,
        mode: provider.mode,
        capability: provider.capability,
        status,
        windows,
        reason_code: if status == QuotaStatus::Stale {
            Some("observation_stale".to_string())
        } else {
            provider.reason_code.clone()
        },
        action: None,
    }
}

fn quota_provider_observed_at(provider: &QuotaProviderEnvelope) -> Option<DateTime<Utc>> {
    provider
        .windows
        .iter()
        .filter_map(|window| DateTime::parse_from_rfc3339(&window.observed_at).ok())
        .map(|value| value.with_timezone(&Utc))
        .max()
}

fn quota_provider_usable(provider: &QuotaProviderEnvelope) -> bool {
    matches!(provider.status, QuotaStatus::Ok | QuotaStatus::Stale) && !provider.windows.is_empty()
}

fn merge_provider_sets(
    mut local: Vec<QuotaProviderEnvelope>,
    remote: Vec<QuotaProviderEnvelope>,
) -> Vec<QuotaProviderEnvelope> {
    for remote in remote {
        let key = provider_key(&remote.provider_id, remote.scope);
        match local
            .iter()
            .position(|provider| provider_key(&provider.provider_id, provider.scope) == key)
        {
            Some(index) => {
                if remote.provider_id == quota::CLAUDE_PROVIDER_ID {
                    if let Some(merged) = quota::merge_claude_provider_envelopes(&[
                        local[index].clone(),
                        remote.clone(),
                    ]) {
                        local[index] = merged;
                        continue;
                    }
                }
                let local_observed = quota_provider_observed_at(&local[index]);
                let remote_observed = quota_provider_observed_at(&remote);
                if !quota_provider_usable(&local[index])
                    || (quota_provider_usable(&remote)
                        && remote_observed.is_some()
                        && remote_observed > local_observed)
                {
                    local[index] = remote;
                }
            }
            None => local.push(remote),
        }
    }
    local
}

fn retain_publishable_local_providers(
    mut local: Vec<QuotaProviderEnvelope>,
    remote: &[QuotaProviderEnvelope],
) -> Vec<QuotaProviderEnvelope> {
    local.retain(|local_provider| {
        if local_provider.provider_id != quota::CLAUDE_PROVIDER_ID {
            return true;
        }
        remote
            .iter()
            .find(|remote_provider| {
                provider_key(&remote_provider.provider_id, remote_provider.scope)
                    == provider_key(&local_provider.provider_id, local_provider.scope)
            })
            .is_none_or(|remote_provider| {
                quota::claude_local_envelope_may_replace_remote(local_provider, remote_provider)
            })
    });
    local
}

fn merge_remote_providers_for_display(
    app: &AppContext,
    local: Vec<QuotaProviderEnvelope>,
) -> Vec<QuotaProviderEnvelope> {
    let settings = settings::load_settings(app);
    if !settings.quota_snapshot_sync_enabled {
        return local;
    }
    let Some(identity) = crate::cloud_session::load_cloud_config_file(app)
        .ok()
        .as_ref()
        .and_then(cloud_identity_from_config)
    else {
        return local;
    };
    let Some(cache) = load_remote_cache(app).ok().flatten().filter(|cache| {
        cache.supabase_origin == identity.origin && cache.user_id == identity.user_id
    }) else {
        return local;
    };
    let now = Utc::now();
    let remote = cache
        .providers
        .iter()
        .map(|provider| synced_provider_into_display(provider, now))
        .map(quota::custom::suppress_unverified_remote_envelope)
        .collect::<Vec<_>>();
    merge_provider_sets(local, remote)
}

/// Return all first-release consumer quota providers.
///
/// The authorization gate is read only from the persisted Rust settings
/// state. The IPC caller cannot bypass it with an invoke argument.
#[tauri::command]
pub async fn get_quota_providers(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Vec<QuotaProviderEnvelope>, String> {
    Ok(local_and_remote_providers(app_state.inner().as_ref(), false).await)
}

/// Retry quota reads after an explicit user action. Automatic refreshes use
/// the non-retrying command so a locked system credential store cannot keep
/// reopening authorization prompts.
#[tauri::command]
pub async fn retry_quota_providers(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Vec<QuotaProviderEnvelope>, String> {
    Ok(local_and_remote_providers(app_state.inner().as_ref(), true).await)
}

async fn local_and_remote_providers(
    app: &AppContext,
    retry_keyring_read: bool,
) -> Vec<QuotaProviderEnvelope> {
    let local =
        quota::get_local_quota_providers_impl_with_retry_flag(app, retry_keyring_read).await;
    let merged = merge_remote_providers_for_display(app, local);
    quota::alerts::check_quota_alerts(app, &merged);
    merged
}

fn cloud_identity_from_config(config: &crate::cloud_session::CloudConfig) -> Option<CloudIdentity> {
    let session = config.session.as_ref()?;
    normalize_pending_identity(&CloudIdentity {
        origin: config.supabase_url.clone(),
        user_id: session.user_id.clone(),
    })
}

#[cfg(test)]
fn select_clear_previous_binding(
    stored: Option<QuotaSyncBinding>,
    captured: Option<&QuotaSyncBinding>,
) -> Result<Option<QuotaSyncBinding>, QuotaRpcError> {
    match (stored, captured) {
        (Some(stored), Some(captured)) if stored != *captured => Err(QuotaRpcError::InvalidEpoch),
        (Some(stored), _) => Ok(Some(stored)),
        (None, Some(captured)) => Ok(Some(captured.clone())),
        (None, None) => Ok(None),
    }
}

impl QuotaRpcContext {
    async fn for_app(app: &AppContext) -> Result<Self, QuotaRpcError> {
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

    async fn call(&self, function_name: &str, payload: &Value) -> Result<Value, QuotaRpcError> {
        self.call_with_budget(
            function_name,
            payload,
            MAX_RPC_RESPONSE_BYTES,
            || Ok(()),
            None,
        )
        .await
    }

    async fn call_with_budget(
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
            let bytes = read_response_bounded(response, response_budget)
                .await
                .map_err(|error| match error {
                    BoundedReadError::Transport => QuotaRpcError::Transport,
                    BoundedReadError::TooLarge => QuotaRpcError::InvalidResponse,
                })?;
            self.ensure_session_current()?;
            return serde_json::from_slice(&bytes).map_err(|_| QuotaRpcError::InvalidResponse);
        }
        let bytes = match read_response_bounded(response, MAX_ERROR_RESPONSE_BYTES).await {
            Ok(bytes) => bytes,
            Err(BoundedReadError::Transport) => return Err(QuotaRpcError::Transport),
            Err(BoundedReadError::TooLarge) => return Err(QuotaRpcError::Http(status.as_u16())),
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

fn get_function_name(transport_version: u8) -> &'static str {
    if transport_version >= CURRENCY_TRANSPORT_VERSION {
        "get_quota_snapshots_v3"
    } else {
        "get_quota_snapshots_v2"
    }
}

fn upsert_function_name(transport_version: u8) -> &'static str {
    if transport_version >= CURRENCY_TRANSPORT_VERSION {
        "upsert_quota_snapshots_v3"
    } else {
        "upsert_quota_snapshots_v2"
    }
}

/// Reads through v3 first; a cloud that has not deployed it answers with a
/// missing-function error and is read through v2 instead (contract §6.1).
async fn fetch_remote_snapshots(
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

fn parse_get_response(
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

async fn fetch_clear_metadata(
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

async fn clear_quota_snapshots_with_context(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
    coordinator: &QuotaSyncCoordinator,
    claim: OperationClaim,
    context: &QuotaRpcContext,
) -> Result<(), QuotaRpcError> {
    let metadata = fetch_clear_metadata(context).await?;
    let previous = load_binding_result(app).map_err(|_| QuotaRpcError::InvalidResponse)?;
    if let Some(previous) = previous {
        if !binding_matches(&previous, &context.identity) {
            return Err(QuotaRpcError::Superseded);
        }
        if metadata.epoch < previous.epoch || metadata.revision < previous.revision {
            return Err(QuotaRpcError::InvalidResponse);
        }
    }
    let current = binding_from_remote(
        &context.identity,
        metadata.epoch,
        metadata.revision,
        Some(metadata.generated_at),
    );
    let sent = AtomicBool::new(false);
    let result = context
        .call_with_budget(
            "clear_quota_snapshots_v2",
            &json!({ "p_transport_version": TRANSPORT_VERSION, "p_epoch": current.epoch }),
            MAX_RPC_RESPONSE_BYTES,
            || coordinator.authorize_clear_dispatch(claim, context, app, settings_state, &sent),
            Some(&sent),
        )
        .await;
    let value = result.map_err(|error| {
        if sent.load(Ordering::SeqCst)
            && matches!(
                error,
                QuotaRpcError::Transport
                    | QuotaRpcError::InvalidResponse
                    | QuotaRpcError::Superseded
                    | QuotaRpcError::Http(_)
            )
        {
            QuotaRpcError::ClearOutcomeUnknown
        } else {
            error
        }
    });
    let response = value.and_then(|value| {
        parse_clear_response(value, Some(&current)).map_err(|_| QuotaRpcError::ClearOutcomeUnknown)
    });
    if let Err(error) = response {
        if error == QuotaRpcError::ClearOutcomeUnknown {
            // Do not let this device immediately republish after a possibly
            // committed clear. Superseded owners never touch the new state.
            if coordinator.commit_clear_stop(claim, context, app, settings_state, true)
                == Err(QuotaRpcError::ClearLocalStopIncomplete)
            {
                return Err(QuotaRpcError::ClearOutcomeUnknownLocalStopIncomplete);
            }
        }
        if sent.load(Ordering::SeqCst) && error != QuotaRpcError::ClearOutcomeUnknown {
            return Err(QuotaRpcError::ClearRejectedDeviceStopped);
        }
        return Err(error);
    }
    coordinator.commit_clear_stop(claim, context, app, settings_state, false)
}

fn parse_upsert_response(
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

fn parse_clear_response(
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

fn parse_delete_response(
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

fn enable_sync_setting_if_authorized(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
) -> Result<AppSettings, QuotaRpcError> {
    let mut guard = settings_state
        .lock()
        .map_err(|_| QuotaRpcError::InvalidResponse)?;
    match settings::enable_quota_snapshot_sync(app) {
        Ok(current) => {
            *guard = current.clone();
            Ok(current)
        }
        Err(_) => {
            guard.quota_snapshot_sync_enabled = false;
            Err(QuotaRpcError::InvalidResponse)
        }
    }
}

fn commit_enable_local_state(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
    binding: &QuotaSyncBinding,
) -> Result<(), QuotaRpcError> {
    commit_enable_local_state_with_observer(app, settings_state, binding, || {})
}

fn commit_enable_local_state_with_observer(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
    binding: &QuotaSyncBinding,
    before_publishable_write: impl FnOnce(),
) -> Result<(), QuotaRpcError> {
    with_local_state_lock(app, || {
        // The local stop sentinel must exist before either file can describe
        // a publishable state. Remote v1 clear markers are deliberately not
        // consulted: transport v2 never treats enable/disable as deletion.
        write_local_stop_store_unlocked(app, true).map_err(|_| QuotaRpcError::InvalidResponse)?;
        before_publishable_write();
        save_binding(app, binding).map_err(|_| QuotaRpcError::InvalidResponse)?;
        enable_sync_setting_if_authorized(app, settings_state)?;
        // Successful enable clears the durable block only after both
        // publishable files are committed.
        write_local_stop_store_unlocked(app, false).map_err(|_| QuotaRpcError::InvalidResponse)
    })
    .map_err(|_| QuotaRpcError::InvalidResponse)?
}

#[cfg(test)]
async fn clear_remote_with_context(
    app: &AppContext,
    context: QuotaRpcContext,
    expected_identity: Option<&CloudIdentity>,
    previous_binding: Option<&QuotaSyncBinding>,
) -> Result<ClearQuotaSnapshotsResponse, QuotaRpcError> {
    if expected_identity.is_some_and(|expected| !same_cloud_identity(expected, &context.identity)) {
        return Err(QuotaRpcError::InvalidEpoch);
    }
    let stored_binding = load_binding_result(app).map_err(|_| QuotaRpcError::InvalidResponse)?;
    if stored_binding
        .as_ref()
        .is_some_and(|binding| !binding_matches(binding, &context.identity))
    {
        return Err(QuotaRpcError::InvalidEpoch);
    }
    if previous_binding.is_some_and(|binding| !binding_matches(binding, &context.identity)) {
        return Err(QuotaRpcError::InvalidEpoch);
    }
    let previous = select_clear_previous_binding(stored_binding, previous_binding)?;
    let value = context
        .call(
            "clear_quota_snapshots_v1",
            &json!({ "p_transport_version": TRANSPORT_VERSION }),
        )
        .await?;
    parse_clear_response(value, previous.as_ref())
}

pub(crate) async fn prepare_for_sign_out_with_config(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
    _captured_config: Option<&crate::cloud_session::CloudConfig>,
) -> (Option<String>, bool) {
    let (claim, preparation) = coordinator().begin_tombstone("quota_sync_signed_out", || {
        prepare_and_apply_stop(app, Some(settings_state), None, false, Utc::now())
    });
    let cleanup_pending = preparation.intent_error.is_some() || preparation.local_cleanup_pending;
    if coordinator()
        .finish_device_stop(claim, cleanup_pending, "quota_sync_signed_out")
        .is_err()
    {
        return (
            Some("本地额度同步停止状态未能安全保存，请修复本地存储后重试。".to_string()),
            true,
        );
    }
    (
        cleanup_pending
            .then(|| "本地额度同步停止状态未能安全保存，请修复本地存储后重试。".to_string()),
        cleanup_pending,
    )
}

fn provider_authorization_revoked(previous: &AppSettings, current: &AppSettings) -> bool {
    (previous.quota_codex_local_enabled && !current.quota_codex_local_enabled)
        || (claude_provider_enabled(previous) && !claude_provider_enabled(current))
        || (antigravity_provider_enabled(previous) && !antigravity_provider_enabled(current))
}

/// 清空云端要在「登录没变」的围栏里提交，围栏只有发请求的这一侧才有。
impl QuotaSyncCoordinator {
    fn commit_clear_stop(
        &self,
        claim: OperationClaim,
        context: &QuotaRpcContext,
        app: &AppContext,
        settings_state: &Arc<Mutex<AppSettings>>,
        outcome_unknown: bool,
    ) -> Result<(), QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::ClearOutcomeUnknown);
        }
        context
            .commit_if_session_current(|| {
                let preparation = prepare_and_apply_stop(
                    app,
                    Some(settings_state),
                    Some(context.identity.clone()),
                    false,
                    Utc::now(),
                );
                state.generation = state.generation.wrapping_add(1);
                state.in_flight = None;
                state.sync_blocked = true;
                let incomplete =
                    preparation.intent_error.is_some() || preparation.local_cleanup_pending;
                state.last_reason_code = match (incomplete, outcome_unknown) {
                    (true, true) => Some(
                        QuotaRpcError::ClearOutcomeUnknownLocalStopIncomplete
                            .reason_code()
                            .to_string(),
                    ),
                    (true, false) => Some(
                        QuotaRpcError::ClearLocalStopIncomplete
                            .reason_code()
                            .to_string(),
                    ),
                    (false, true) => {
                        Some(QuotaRpcError::ClearOutcomeUnknown.reason_code().to_string())
                    }
                    (false, false) => None,
                };
                if incomplete {
                    Err(QuotaRpcError::ClearLocalStopIncomplete)
                } else {
                    Ok(())
                }
            })
            .map_err(|error| {
                if error == QuotaRpcError::Superseded {
                    QuotaRpcError::ClearOutcomeUnknown
                } else {
                    error
                }
            })
    }

    fn authorize_clear_dispatch(
        &self,
        claim: OperationClaim,
        context: &QuotaRpcContext,
        app: &AppContext,
        settings_state: &Arc<Mutex<AppSettings>>,
        sent: &AtomicBool,
    ) -> Result<(), QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::Superseded);
        }
        context.commit_if_session_current(|| {
            let preparation = with_local_state_lock(app, || {
                let binding = load_binding_result(app)
                    .map_err(|_| QuotaRpcError::ClearDispatchStopIncomplete)?;
                if binding
                    .as_ref()
                    .is_some_and(|binding| !binding_matches(binding, &context.identity))
                {
                    return Err(QuotaRpcError::Superseded);
                }
                Ok(prepare_and_apply_stop_unlocked(
                    app,
                    Some(settings_state),
                    Some(context.identity.clone()),
                    false,
                    Utc::now(),
                    || {},
                ))
            });
            let preparation = match preparation {
                Ok(Ok(preparation)) => preparation,
                Ok(Err(QuotaRpcError::Superseded)) => return Err(QuotaRpcError::Superseded),
                _ => {
                    state.sync_blocked = true;
                    return Err(QuotaRpcError::ClearDispatchStopIncomplete);
                }
            };
            // Retain this claim for its receipt, but block every producer before
            // granting dispatch. A crash now cannot rebind and republish.
            state.sync_blocked = true;
            if preparation.intent_error.is_some() || preparation.local_cleanup_pending {
                return Err(QuotaRpcError::ClearDispatchStopIncomplete);
            }
            // This is a dispatch-permission linearization point, not proof of
            // bytes on the wire. Later cancellation cannot revoke permission.
            sent.store(true, Ordering::SeqCst);
            Ok(())
        })
    }
}

/// Provider authorization is local producer state. Revocation never implies
/// deletion of the durable cloud snapshot.
pub(crate) fn prepare_provider_authorization_change(
    _app: &AppContext,
    previous: &AppSettings,
    current: &AppSettings,
) -> Result<(), String> {
    let _ = provider_authorization_revoked(previous, current);
    Ok(())
}

pub(crate) async fn handle_provider_authorization_change(
    _app: &AppContext,
    _settings_state: &Arc<Mutex<AppSettings>>,
    previous: &AppSettings,
    current: &AppSettings,
) -> (Option<String>, bool) {
    let _ = provider_authorization_revoked(previous, current);
    // Local authorization controls only this device's producer. It does not
    // imply consent to erase another device's durable cloud snapshot.
    (None, false)
}

async fn enable_sync(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
) -> Result<QuotaSyncStatus, String> {
    let Some(claim) = coordinator().begin() else {
        return Ok(get_quota_snapshot_sync_status_impl(app));
    };
    let result = async {
        let context = QuotaRpcContext::for_app(app).await?;
        let response = fetch_remote_snapshots(&context).await?;
        let identity = context.identity.clone();
        let cache = remote_cache_from_get(&identity, &response);
        let binding = binding_from_remote(&identity, response.epoch, response.revision, None);
        Ok((context, binding, cache))
    }
    .await;
    match result {
        Ok((context, binding, cache)) => {
            let identity = context.identity.clone();
            let commit =
                coordinator().commit_reauthorized(app, claim, &identity, Utc::now(), || {
                    context
                        .commit_if_session_current(|| {
                            save_remote_cache(app, &cache)
                                .map_err(|_| QuotaRpcError::InvalidResponse)?;
                            commit_enable_local_state(app, settings_state, &binding)
                        })
                        .map_err(|error| rollback_enable_failure(app, settings_state, error))
                });
            if let Err(error) = commit {
                if error == QuotaRpcError::Superseded {
                    return Ok(get_quota_snapshot_sync_status_impl(app));
                }
                return Err(error.safe_message());
            }
            match sync_quota_snapshots_impl(app).await {
                Ok(status) => Ok(status),
                Err(_) => Ok(get_quota_snapshot_sync_status_impl(app)),
            }
        }
        Err(error) => {
            let committed_error =
                coordinator().finish_failed_reauthorization(app, settings_state, claim, error);
            if committed_error == Err(QuotaRpcError::Superseded) {
                return Ok(get_quota_snapshot_sync_status_impl(app));
            }
            Err(error.safe_message())
        }
    }
}

async fn disable_sync(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
) -> Result<QuotaSyncStatus, String> {
    let (claim, preparation) = coordinator().begin_tombstone("quota_sync_disabled", || {
        prepare_and_apply_stop(app, Some(settings_state), None, false, Utc::now())
    });
    let local_cleanup_pending =
        preparation.intent_error.is_some() || preparation.local_cleanup_pending;
    if coordinator()
        .finish_device_stop(claim, local_cleanup_pending, "quota_sync_disabled")
        .is_err()
    {
        return Ok(get_quota_snapshot_sync_status_impl(app));
    }
    Ok(get_quota_snapshot_sync_status_impl(app))
}

#[tauri::command]
pub async fn set_quota_snapshot_sync_enabled(
    app_state: tauri::State<'_, Arc<AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<AppSettings>>>,
    enabled: bool,
) -> Result<QuotaSyncStatus, String> {
    if enabled {
        enable_sync(app_state.inner().as_ref(), settings_state.inner()).await
    } else {
        disable_sync(app_state.inner().as_ref(), settings_state.inner()).await
    }
}

/// 谁发起的这次额度同步。只有调度器的自动同步要服从托盘面板的「后台同步」暂停；
/// 设置页的「立即同步」和开启同步后的首传是用户明确要的，照常上传。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum QuotaSyncTrigger {
    Explicit,
    Background,
}

pub(crate) async fn sync_quota_snapshots_impl(app: &AppContext) -> Result<QuotaSyncStatus, String> {
    sync_quota_snapshots_impl_with_retry(app, false, QuotaSyncTrigger::Explicit).await
}

/// 调度器用的自动额度同步：读完云端与本机额度、真正发 upsert 前再读一次暂停状态。
pub(crate) async fn background_sync_quota_snapshots_impl(
    app: &AppContext,
) -> Result<QuotaSyncStatus, String> {
    sync_quota_snapshots_impl_with_retry(app, false, QuotaSyncTrigger::Background).await
}

/// 自动同步在内部读取（可能要几秒）结束后的最后一道暂停检查，读磁盘上的最新设置。
fn background_quota_upload_paused(app: &AppContext, trigger: QuotaSyncTrigger) -> bool {
    trigger == QuotaSyncTrigger::Background && settings::background_sync_paused_now(app)
}

async fn sync_quota_snapshots_impl_with_retry(
    app: &AppContext,
    retry_keyring_read: bool,
    trigger: QuotaSyncTrigger,
) -> Result<QuotaSyncStatus, String> {
    if coordinator().sync_is_blocked() || has_local_stop_pending(app) {
        return Ok(get_quota_snapshot_sync_status_impl(app));
    }
    let initial_settings = settings::load_settings(app);
    if !initial_settings.quota_snapshot_sync_enabled {
        return Ok(get_quota_snapshot_sync_status_impl(app));
    }
    let (claim, blocked) = coordinator().begin_sync();
    let Some(claim) = claim else {
        if blocked {
            return Ok(get_quota_snapshot_sync_status_impl(app));
        }
        let mut status = get_quota_snapshot_sync_status_impl(app);
        if status.reason_code.as_deref() != Some(REMOTE_CLEAR_INCOMPLETE) {
            status.state = QuotaSyncState::Syncing;
        }
        return Ok(status);
    };
    let result = async {
        let context = QuotaRpcContext::for_app(app).await?;
        let previous_binding = load_binding(app)
            .filter(|binding| binding_matches(binding, &context.identity))
            .ok_or(QuotaRpcError::InvalidEpoch)?;
        let remote = fetch_remote_snapshots(&context).await?;
        let transport_version = remote.transport_version;
        if remote.revision < previous_binding.revision {
            return Err(QuotaRpcError::InvalidResponse);
        }
        let mut providers =
            quota::get_local_quota_providers_impl_with_retry_flag(app, retry_keyring_read).await;
        if !coordinator().is_current(claim) {
            return Err(QuotaRpcError::Superseded);
        }
        let current_settings = settings::load_settings(app);
        if !current_settings.quota_snapshot_sync_enabled {
            return Err(QuotaRpcError::Superseded);
        }
        if background_quota_upload_paused(app, trigger) {
            return Err(QuotaRpcError::Superseded);
        }
        let now = Utc::now();
        let remote_display = remote
            .providers
            .iter()
            .map(|provider| synced_provider_into_display(provider, now))
            .collect::<Vec<_>>();
        providers = retain_publishable_local_providers(providers, &remote_display);
        let enabled_balances = quota::balance::enabled_provider_ids(app.app_data_dir());
        let (projected, _) = build_projection(
            &providers,
            &current_settings,
            &enabled_balances,
            transport_version,
        )
        .map_err(|error| match error.as_str() {
            "quota_sync_payload_too_large" => QuotaRpcError::PayloadTooLarge,
            "quota_sync_invalid_provider_count" => QuotaRpcError::InvalidProviderCount,
            _ => QuotaRpcError::InvalidPayload,
        })?;
        let entries = build_upsert_entries(projected, &remote.provider_states)?;
        let (cache, synced_at) = if entries.is_empty() {
            (
                remote_cache_from_get(&context.identity, &remote),
                remote.generated_at.clone(),
            )
        } else {
            let entries_value =
                serde_json::to_value(&entries).map_err(|_| QuotaRpcError::InvalidPayload)?;
            let value = match context
                .call(
                    upsert_function_name(transport_version),
                    &json!({
                        "p_transport_version": transport_version,
                        "p_epoch": remote.epoch,
                        "p_providers": entries_value,
                    }),
                )
                .await
            {
                Err(QuotaRpcError::StaleEpoch) if !coordinator().is_current(claim) => {
                    return Err(QuotaRpcError::Superseded)
                }
                result => result?,
            };
            let response = parse_upsert_response(
                value,
                transport_version,
                remote.epoch,
                remote.revision,
                entries.len(),
            )?;
            (
                remote_cache_from_upsert(&context.identity, &response),
                response.generated_at.clone(),
            )
        };
        coordinator().commit_current(claim, || {
            context.commit_if_session_current(|| {
                let latest = load_binding(app)
                    .filter(|latest| binding_matches(latest, &context.identity))
                    .ok_or(QuotaRpcError::InvalidEpoch)?;
                let latest_settings = settings::load_settings(app);
                if !latest_settings.quota_snapshot_sync_enabled {
                    return Err(QuotaRpcError::Superseded);
                }
                let next = QuotaSyncBinding {
                    epoch: cache.epoch,
                    revision: latest.revision.max(cache.revision),
                    last_synced_at: Some(synced_at),
                    ..latest
                };
                save_remote_cache(app, &cache).map_err(|_| QuotaRpcError::InvalidResponse)?;
                save_binding(app, &next).map_err(|_| QuotaRpcError::InvalidResponse)?;
                Ok(next)
            })
        })
    }
    .await;
    match result {
        Ok(binding) => {
            if has_local_stop_pending(app) {
                Ok(get_quota_snapshot_sync_status_impl(app))
            } else {
                Ok(QuotaSyncStatus {
                    enabled: true,
                    state: QuotaSyncState::Active,
                    last_synced_at: binding.last_synced_at,
                    reason_code: None,
                })
            }
        }
        Err(QuotaRpcError::StaleEpoch) => {
            coordinator().finish(claim, Some("quota_sync_stale_epoch"));
            Err("云端额度状态刚被另一台设备更新，请重试同步。".to_string())
        }
        Err(QuotaRpcError::InvalidEpoch) => {
            if stop_sync_locally_fail_closed(app, "quota_sync_binding_required") {
                return Ok(get_quota_snapshot_sync_status_impl(app));
            }
            Ok(QuotaSyncStatus {
                enabled: false,
                state: QuotaSyncState::Paused,
                last_synced_at: None,
                reason_code: Some("quota_sync_binding_required".to_string()),
            })
        }
        Err(QuotaRpcError::Superseded) => {
            coordinator().finish(claim, None);
            Ok(get_quota_snapshot_sync_status_impl(app))
        }
        Err(error) => {
            coordinator().finish(claim, Some(error.reason_code()));
            Err(error.safe_message())
        }
    }
}

#[tauri::command]
pub async fn sync_quota_snapshots_now(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> Result<QuotaSyncStatus, String> {
    sync_quota_snapshots_impl_with_retry(
        app_state.inner().as_ref(),
        true,
        QuotaSyncTrigger::Explicit,
    )
    .await
}

#[tauri::command]
pub async fn delete_quota_snapshot_provider(
    app_state: tauri::State<'_, Arc<AppContext>>,
    provider_id: String,
    scope: QuotaScope,
) -> Result<QuotaSyncStatus, String> {
    let app = app_state.inner().as_ref();
    if !valid_string(&provider_id, MAX_STABLE_ID_BYTES, false) {
        return Err("Provider 标识不符合额度同步契约。".to_string());
    }
    let Some(claim) = coordinator().begin() else {
        return Ok(get_quota_snapshot_sync_status_impl(app));
    };
    let result = async {
        let context = QuotaRpcContext::for_app(app).await?;
        let remote = fetch_remote_snapshots(&context).await?;
        let key = provider_key(&provider_id, scope);
        let generation = remote
            .provider_states
            .iter()
            .find(|state| provider_key(&state.provider_id, state.scope) == key)
            .map_or(0, |state| state.generation);
        let current = binding_from_remote(
            &context.identity,
            remote.epoch,
            remote.revision,
            Some(remote.generated_at.clone()),
        );
        let value = context
            .call(
                "delete_quota_snapshot_provider_v2",
                &json!({
                    "p_transport_version": TRANSPORT_VERSION,
                    "p_epoch": current.epoch,
                    "p_provider_id": provider_id.clone(),
                    "p_scope": scope_key(scope),
                    "p_generation": generation,
                }),
            )
            .await?;
        let response = parse_delete_response(value, &current, &provider_id, scope, generation)?;
        let cache = remote_cache_from_delete(&context.identity, &response, &remote);
        coordinator().commit_current(claim, || {
            context.commit_if_session_current(|| {
                let mut next = binding_from_remote(
                    &context.identity,
                    response.epoch,
                    response.revision,
                    Some(response.generated_at.clone()),
                );
                if settings::load_settings(app).quota_snapshot_sync_enabled {
                    save_remote_cache(app, &cache).map_err(|_| QuotaRpcError::InvalidResponse)?;
                    save_binding(app, &next).map_err(|_| QuotaRpcError::InvalidResponse)?;
                } else {
                    next.last_synced_at = None;
                }
                Ok(next)
            })
        })
    }
    .await;
    match result {
        Ok(binding) => {
            let mut status = get_quota_snapshot_sync_status_impl(app);
            if status.enabled {
                status.state = QuotaSyncState::Active;
                status.last_synced_at = binding.last_synced_at;
                status.reason_code = None;
            }
            Ok(status)
        }
        Err(error) => {
            coordinator().finish(claim, Some(error.reason_code()));
            Err(error.safe_message())
        }
    }
}

#[tauri::command]
pub async fn clear_quota_snapshots(
    app_state: tauri::State<'_, Arc<AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<AppSettings>>>,
) -> Result<QuotaSyncStatus, String> {
    let app = app_state.inner().as_ref();
    let Some(claim) = coordinator().begin() else {
        return Err(
            "quota_sync_clear_busy: 另一项额度操作正在进行，本次清空尚未发送；请稍后重新确认。"
                .to_string(),
        );
    };
    let result = async {
        let context = QuotaRpcContext::for_app(app).await?;
        clear_quota_snapshots_with_context(
            app,
            settings_state.inner(),
            coordinator(),
            claim,
            &context,
        )
        .await
    }
    .await;
    match result {
        Ok(()) => Ok(get_quota_snapshot_sync_status_impl(app)),
        Err(error) => {
            coordinator().finish(claim, Some(error.reason_code()));
            Err(error.safe_message())
        }
    }
}

pub(crate) fn get_quota_snapshot_sync_status_impl(app: &AppContext) -> QuotaSyncStatus {
    let settings = settings::load_settings(app);
    let sync_blocked = coordinator().sync_is_blocked();
    if has_local_stop_pending(app) {
        return QuotaSyncStatus {
            enabled: settings.quota_snapshot_sync_enabled && !sync_blocked,
            state: QuotaSyncState::Error,
            last_synced_at: None,
            reason_code: Some("quota_sync_local_stop_incomplete".to_string()),
        };
    }
    if sync_blocked || !settings.quota_snapshot_sync_enabled {
        let (_, runtime_reason) = coordinator().runtime_snapshot();
        let state = match runtime_reason.as_deref() {
            Some("quota_sync_stale_epoch") => QuotaSyncState::Paused,
            _ => QuotaSyncState::Disabled,
        };
        return QuotaSyncStatus {
            enabled: false,
            state,
            last_synced_at: None,
            reason_code: runtime_reason,
        };
    }
    let config = match crate::cloud_session::load_cloud_config_file(app) {
        Ok(config) => config,
        Err(_) => {
            return QuotaSyncStatus {
                enabled: true,
                state: QuotaSyncState::Unavailable,
                last_synced_at: None,
                reason_code: Some("quota_sync_config_unavailable".to_string()),
            }
        }
    };
    let Some(session) = config.session else {
        return QuotaSyncStatus {
            enabled: true,
            state: QuotaSyncState::AuthRequired,
            last_synced_at: None,
            reason_code: Some("quota_sync_auth_required".to_string()),
        };
    };
    let identity = CloudIdentity {
        origin: config.supabase_url,
        user_id: session.user_id,
    };
    let Some(binding) = load_binding(app).filter(|binding| binding_matches(binding, &identity))
    else {
        return QuotaSyncStatus {
            enabled: true,
            state: QuotaSyncState::Paused,
            last_synced_at: None,
            reason_code: Some("quota_sync_binding_required".to_string()),
        };
    };
    let (in_flight, runtime_reason) = coordinator().runtime_snapshot();
    let state = if in_flight {
        QuotaSyncState::Syncing
    } else if runtime_reason.as_deref() == Some("quota_sync_rpc_unavailable") {
        QuotaSyncState::Unavailable
    } else if runtime_reason.is_some() {
        QuotaSyncState::Error
    } else {
        QuotaSyncState::Active
    };
    QuotaSyncStatus {
        enabled: true,
        state,
        last_synced_at: binding.last_synced_at,
        reason_code: runtime_reason,
    }
}

/// Return scheduler status without resolving the secure cloud session. This
/// error path is intentionally disk/runtime-only: calling the regular status
/// function after a failed Keychain read would immediately ask macOS to read
/// the same entry again.
pub(crate) fn get_background_quota_snapshot_sync_status_impl(app: &AppContext) -> QuotaSyncStatus {
    let settings = settings::load_settings(app);
    let sync_blocked = coordinator().sync_is_blocked();
    let (in_flight, runtime_reason) = coordinator().runtime_snapshot();
    let enabled = settings.quota_snapshot_sync_enabled && !sync_blocked;
    let state = if !enabled {
        QuotaSyncState::Disabled
    } else if in_flight {
        QuotaSyncState::Syncing
    } else {
        match runtime_reason.as_deref() {
            Some("quota_sync_auth_required") => QuotaSyncState::AuthRequired,
            Some("quota_sync_rpc_unavailable") => QuotaSyncState::Unavailable,
            Some(_) => QuotaSyncState::Error,
            None => QuotaSyncState::Active,
        }
    };
    let last_synced_at = load_binding(app).and_then(|binding| binding.last_synced_at);
    QuotaSyncStatus {
        enabled,
        state,
        last_synced_at,
        reason_code: runtime_reason,
    }
}

#[tauri::command]
pub fn get_quota_snapshot_sync_status(
    app_state: tauri::State<'_, Arc<AppContext>>,
) -> QuotaSyncStatus {
    get_quota_snapshot_sync_status_impl(app_state.inner().as_ref())
}
#[cfg(test)]
mod tests;
