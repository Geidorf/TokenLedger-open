//! 绑定与远端缓存的落盘：谁在同步、同步到哪一步。
//!
//! 从 `mod.rs` 切出（原 2,825 行）。这里的三个文件是「同步的账本」：
//! `quota_sync_binding_v2.json`（当前绑定的云端身份与 epoch/revision）、
//! `quota_remote_cache_v2.json`（云端最后一次成功的投影，离线时给界面看）、
//! 以及它们从 RPC 响应重建出来的入口（`*_from_get` / `*_from_upsert` / `*_from_delete`）。
//!
//! 三者的共同约束：**读失败一律降级为 `None` 或空缓存，不抛给界面**；写失败必须抛，
//! 否则下一次同步会拿着过期的 epoch 去覆盖别人。这条区别是本文件存在的理由。

use std::collections::HashSet;

use crate::app_paths::AppContext;

use super::model::*;
use super::projection::{provider_key, validate_provider_states, validate_synced_providers};
use super::validation::{
    provider_has_currency, supported_transport, valid_rfc3339, valid_string,
    CURRENCY_TRANSPORT_VERSION, MAX_SAFE_INTEGER, MAX_STRING_BYTES, TRANSPORT_VERSION,
};

pub(crate) const BINDING_SCHEMA_VERSION: u8 = 2;
pub(crate) const BINDING_FILE: &str = "quota_sync_binding_v2.json";
const MAX_BINDING_BYTES: usize = 8 * 1024;
const REMOTE_CACHE_SCHEMA_VERSION: u8 = 2;
pub(crate) const REMOTE_CACHE_FILE: &str = "quota_remote_cache_v2.json";
pub(crate) const MAX_REMOTE_CACHE_BYTES: usize = 128 * 1024;

fn validate_binding(binding: &QuotaSyncBinding) -> bool {
    binding.schema_version == BINDING_SCHEMA_VERSION
        && binding.transport_version == TRANSPORT_VERSION
        && valid_string(&binding.supabase_origin, MAX_STRING_BYTES, false)
        && valid_string(&binding.user_id, MAX_STRING_BYTES, false)
        && binding.epoch <= MAX_SAFE_INTEGER
        && binding.revision <= MAX_SAFE_INTEGER
        && binding.last_synced_at.as_deref().is_none_or(valid_rfc3339)
}

pub(crate) fn load_binding_result(app: &AppContext) -> Result<Option<QuotaSyncBinding>, String> {
    let bytes = match crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        BINDING_FILE,
        MAX_BINDING_BYTES,
    ) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return Ok(None),
        Err(_) => return Err("quota_sync_binding_read_failed".to_string()),
    };
    let binding = serde_json::from_slice::<QuotaSyncBinding>(&bytes)
        .map_err(|_| "quota_sync_invalid_binding".to_string())?;
    if !validate_binding(&binding) {
        return Err("quota_sync_invalid_binding".to_string());
    }
    Ok(Some(binding))
}

pub(crate) fn load_binding(app: &AppContext) -> Option<QuotaSyncBinding> {
    load_binding_result(app).ok().flatten()
}

pub(crate) fn save_binding(app: &AppContext, binding: &QuotaSyncBinding) -> Result<(), String> {
    if !validate_binding(binding) {
        return Err("quota_sync_invalid_binding".to_string());
    }
    let bytes =
        serde_json::to_vec(binding).map_err(|_| "quota_sync_invalid_binding".to_string())?;
    crate::private_app_data::write_private_app_data_file(app.app_data_dir(), BINDING_FILE, &bytes)
}

pub(crate) fn clear_binding(app: &AppContext) {
    crate::private_app_data::remove_private_app_data_file(app.app_data_dir(), BINDING_FILE);
}

pub(crate) fn clear_binding_checked(app: &AppContext) -> Result<(), String> {
    clear_binding(app);
    match crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        BINDING_FILE,
        MAX_BINDING_BYTES,
    ) {
        Ok(None) => Ok(()),
        Ok(Some(_)) | Err(_) => Err("quota_sync_binding_clear_unconfirmed".to_string()),
    }
}

pub(crate) fn validate_remote_cache(cache: &RemoteQuotaCache) -> Result<(), String> {
    if cache.schema_version != REMOTE_CACHE_SCHEMA_VERSION
        || !supported_transport(cache.transport_version)
        || !valid_string(&cache.supabase_origin, MAX_STRING_BYTES, false)
        || !valid_string(&cache.user_id, MAX_STRING_BYTES, false)
        || cache.epoch > MAX_SAFE_INTEGER
        || cache.revision > MAX_SAFE_INTEGER
        || !valid_rfc3339(&cache.generated_at)
    {
        return Err("quota_sync_invalid_remote_cache".to_string());
    }
    validate_synced_providers(&cache.providers, cache.transport_version)
        .map_err(|_| "quota_sync_invalid_remote_cache".to_string())?;
    validate_provider_states(
        &cache.providers,
        &cache.provider_states,
        cache.transport_version,
    )
    .map_err(|_| "quota_sync_invalid_remote_cache".to_string())
}

pub(crate) fn save_remote_cache(app: &AppContext, cache: &RemoteQuotaCache) -> Result<(), String> {
    validate_remote_cache(cache)?;
    let bytes =
        serde_json::to_vec(cache).map_err(|_| "quota_sync_invalid_remote_cache".to_string())?;
    if bytes.len() > MAX_REMOTE_CACHE_BYTES {
        return Err("quota_sync_remote_cache_too_large".to_string());
    }
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        REMOTE_CACHE_FILE,
        &bytes,
    )
}

pub(crate) fn load_remote_cache(app: &AppContext) -> Result<Option<RemoteQuotaCache>, String> {
    let bytes = match crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        REMOTE_CACHE_FILE,
        MAX_REMOTE_CACHE_BYTES,
    ) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return Ok(None),
        Err(_) => return Err("quota_sync_remote_cache_read_failed".to_string()),
    };
    let cache = serde_json::from_slice::<RemoteQuotaCache>(&bytes)
        .map_err(|_| "quota_sync_invalid_remote_cache".to_string())?;
    validate_remote_cache(&cache)?;
    Ok(Some(cache))
}

pub(super) fn clear_remote_cache(app: &AppContext) {
    crate::private_app_data::remove_private_app_data_file(app.app_data_dir(), REMOTE_CACHE_FILE);
}

pub(crate) fn remote_cache_from_get(
    identity: &CloudIdentity,
    response: &GetQuotaSnapshotsResponse,
) -> RemoteQuotaCache {
    RemoteQuotaCache {
        schema_version: REMOTE_CACHE_SCHEMA_VERSION,
        transport_version: response.transport_version,
        supabase_origin: identity.origin.clone(),
        user_id: identity.user_id.clone(),
        epoch: response.epoch,
        revision: response.revision,
        generated_at: response.generated_at.clone(),
        providers: response.providers.clone(),
        provider_states: response.provider_states.clone(),
    }
}

pub(crate) fn binding_from_remote(
    identity: &CloudIdentity,
    epoch: u64,
    revision: u64,
    last_synced_at: Option<String>,
) -> QuotaSyncBinding {
    QuotaSyncBinding {
        schema_version: BINDING_SCHEMA_VERSION,
        transport_version: TRANSPORT_VERSION,
        supabase_origin: identity.origin.clone(),
        user_id: identity.user_id.clone(),
        epoch,
        revision,
        last_synced_at,
    }
}

pub(crate) fn remote_cache_from_upsert(
    identity: &CloudIdentity,
    response: &UpsertQuotaSnapshotsResponse,
) -> RemoteQuotaCache {
    RemoteQuotaCache {
        schema_version: REMOTE_CACHE_SCHEMA_VERSION,
        transport_version: response.transport_version,
        supabase_origin: identity.origin.clone(),
        user_id: identity.user_id.clone(),
        epoch: response.epoch,
        revision: response.revision,
        generated_at: response.generated_at.clone(),
        providers: response.providers.clone(),
        provider_states: response.provider_states.clone(),
    }
}

/// The delete RPC answers with the v2 projection, which omits currency
/// envelopes together with their states. When the preceding read used v3,
/// those untouched Providers are carried over so the cache does not briefly
/// forget balances that are still stored in the cloud.
pub(crate) fn remote_cache_from_delete(
    identity: &CloudIdentity,
    response: &DeleteQuotaProviderResponse,
    remote_before: &GetQuotaSnapshotsResponse,
) -> RemoteQuotaCache {
    let mut providers = response.providers.clone();
    let mut provider_states = response.provider_states.clone();
    let transport_version = if remote_before.transport_version >= CURRENCY_TRANSPORT_VERSION {
        let projected_keys = provider_states
            .iter()
            .map(|state| provider_key(&state.provider_id, state.scope))
            .collect::<HashSet<_>>();
        for state in &remote_before.provider_states {
            let key = provider_key(&state.provider_id, state.scope);
            if projected_keys.contains(&key) {
                continue;
            }
            if let Some(provider) = remote_before.providers.iter().find(|provider| {
                provider_key(&provider.provider_id, provider.scope) == key
                    && provider_has_currency(provider)
            }) {
                providers.push(provider.clone());
                provider_states.push(state.clone());
            }
        }
        CURRENCY_TRANSPORT_VERSION
    } else {
        response.transport_version
    };
    RemoteQuotaCache {
        schema_version: REMOTE_CACHE_SCHEMA_VERSION,
        transport_version,
        supabase_origin: identity.origin.clone(),
        user_id: identity.user_id.clone(),
        epoch: response.epoch,
        revision: response.revision,
        generated_at: response.generated_at.clone(),
        providers,
        provider_states,
    }
}
