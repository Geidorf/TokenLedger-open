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

use chrono::Utc;
use serde_json::json;

use crate::app_paths::AppContext;
use crate::quota::{QuotaProviderEnvelope, QuotaScope};
use crate::settings::AppSettings;
use crate::{quota, settings};

mod display;
mod rpc;

use display::{
    merge_provider_sets, retain_publishable_local_providers, synced_provider_into_display,
};
use rpc::{
    fetch_clear_metadata, fetch_remote_snapshots, parse_clear_response, parse_delete_response,
    parse_upsert_response, upsert_function_name, QuotaRpcContext, MAX_RPC_RESPONSE_BYTES,
};

use crate::quota_sync_state::{
    binding_from_remote, binding_matches, build_projection, build_upsert_entries, coordinator,
    has_local_stop_pending, load_binding, load_binding_result, load_remote_cache,
    normalize_cloud_identity, prepare_and_apply_stop, prepare_and_apply_stop_unlocked,
    provider_key, remote_cache_from_delete, remote_cache_from_get, remote_cache_from_upsert,
    rollback_enable_failure, save_binding, save_remote_cache, scope_key,
    stop_sync_locally_fail_closed, valid_string, with_local_state_lock,
    write_local_stop_store_unlocked, CloudIdentity, OperationClaim, QuotaRpcError,
    QuotaSyncBinding, QuotaSyncCoordinator, QuotaSyncState, QuotaSyncStatus, MAX_STABLE_ID_BYTES,
    REMOTE_CLEAR_INCOMPLETE, TRANSPORT_VERSION,
};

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
    normalize_cloud_identity(&CloudIdentity {
        origin: config.supabase_url.clone(),
        user_id: session.user_id.clone(),
    })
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
        // a publishable state.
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

pub(crate) async fn prepare_for_sign_out_with_config(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
    _captured_config: Option<&crate::cloud_session::CloudConfig>,
) -> (Option<String>, bool) {
    let (claim, preparation) = coordinator().begin_tombstone("quota_sync_signed_out", || {
        prepare_and_apply_stop(app, Some(settings_state))
    });
    let cleanup_pending = preparation.intent_error.is_some() || preparation.local_cleanup_pending;
    if coordinator()
        .finish_device_stop(claim, cleanup_pending, "quota_sync_signed_out")
        .is_err()
    {
        return (
            Some(msg!(
                "本地额度同步停止状态未能安全保存，请修复本地存储后重试。",
                "The stopped state of local quota sync could not be saved safely. Fix local storage and try again."
            )),
            true,
        );
    }
    (
        cleanup_pending
            .then(|| msg!(
                "本地额度同步停止状态未能安全保存，请修复本地存储后重试。",
                "The stopped state of local quota sync could not be saved safely. Fix local storage and try again."
            )),
        cleanup_pending,
    )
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
                let preparation = prepare_and_apply_stop(app, Some(settings_state));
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
            let commit = coordinator().commit_reauthorized(app, claim, || {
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
        prepare_and_apply_stop(app, Some(settings_state))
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
            Err(msg!(
                "云端额度状态刚被另一台设备更新，请重试同步。",
                "Another device just updated the cloud quota state. Sync again."
            ))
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
        return Err(msg!(
            "Provider 标识不符合额度同步契约。",
            "The provider ID does not fit the quota sync contract."
        ));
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
            msg!(
                "quota_sync_clear_busy: 另一项额度操作正在进行，本次清空尚未发送；请稍后重新确认。",
                "quota_sync_clear_busy: Another quota operation is running and this clear was not sent. Confirm again later."
            ),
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
