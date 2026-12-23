//! 在本机停掉额度同步：先写停止标记，再清绑定与镜像；任何一步没落盘都保持封锁。

use std::sync::{Arc, Mutex};

use chrono::{DateTime, Utc};

use super::coordinator::{coordinator, ReauthorizationFailure};
use super::error::QuotaRpcError;
use super::local_state::{
    persist_remote_clear_pending_at_under_local_state, with_local_state_lock,
    write_local_stop_store_unlocked,
};
use super::model::CloudIdentity;
use super::persistence::{clear_binding_checked, clear_remote_cache, load_binding_result};
use super::validation::binding_identity;
use crate::app_paths::AppContext;
use crate::settings::{self, AppSettings};

#[derive(Debug)]
pub(crate) struct StopPreparation {
    pub(crate) identity: Option<CloudIdentity>,
    pub(crate) intent_error: Option<String>,
    pub(crate) local_cleanup_pending: bool,
}

fn verify_local_stop_and_clear_sentinel_unlocked(app: &AppContext) -> Result<(), String> {
    let settings = settings::load_settings_result(app)?;
    if settings.quota_snapshot_sync_enabled || load_binding_result(app)?.is_some() {
        return Err("quota_sync_local_stop_unconfirmed".to_string());
    }
    write_local_stop_store_unlocked(app, false)
}

pub(crate) fn prepare_and_apply_stop(
    app: &AppContext,
    settings_state: Option<&Arc<Mutex<AppSettings>>>,
    fallback_identity: Option<CloudIdentity>,
    persist_remote_intent: bool,
    now: DateTime<Utc>,
) -> StopPreparation {
    prepare_and_apply_stop_with_observer(
        app,
        settings_state,
        fallback_identity,
        persist_remote_intent,
        now,
        || {},
    )
}

pub(crate) fn prepare_and_apply_stop_with_observer(
    app: &AppContext,
    settings_state: Option<&Arc<Mutex<AppSettings>>>,
    fallback_identity: Option<CloudIdentity>,
    persist_remote_intent: bool,
    now: DateTime<Utc>,
    before_local_mutation: impl FnOnce(),
) -> StopPreparation {
    let fallback_after_lock_failure = fallback_identity.clone();
    match with_local_state_lock(app, || {
        prepare_and_apply_stop_unlocked(
            app,
            settings_state,
            fallback_identity,
            persist_remote_intent,
            now,
            before_local_mutation,
        )
    }) {
        Ok(preparation) => preparation,
        Err(error) => StopPreparation {
            identity: fallback_after_lock_failure,
            intent_error: Some(error),
            local_cleanup_pending: true,
        },
    }
}

pub(crate) fn prepare_and_apply_stop_unlocked(
    app: &AppContext,
    settings_state: Option<&Arc<Mutex<AppSettings>>>,
    fallback_identity: Option<CloudIdentity>,
    persist_remote_intent: bool,
    now: DateTime<Utc>,
    before_local_mutation: impl FnOnce(),
) -> StopPreparation {
    let old_binding = match load_binding_result(app) {
        Ok(binding) => binding,
        Err(error) => {
            let sentinel_error = write_local_stop_store_unlocked(app, true).err();
            return StopPreparation {
                identity: fallback_identity,
                intent_error: Some(sentinel_error.unwrap_or(error)),
                local_cleanup_pending: true,
            };
        }
    };
    let identity = old_binding
        .as_ref()
        .map(binding_identity)
        .or(fallback_identity);

    let mut intent_error = write_local_stop_store_unlocked(app, true).err();
    if intent_error.is_none() && persist_remote_intent {
        if let Some(identity) = identity.as_ref() {
            intent_error =
                persist_remote_clear_pending_at_under_local_state(app, identity, now).err();
        }
    }
    if intent_error.is_some() {
        return StopPreparation {
            identity,
            intent_error,
            local_cleanup_pending: true,
        };
    }

    before_local_mutation();
    let _ = clear_binding_checked(app);
    clear_remote_cache(app);
    let _ = update_sync_setting(app, settings_state, false);
    let local_cleanup_pending = verify_local_stop_and_clear_sentinel_unlocked(app).is_err();
    StopPreparation {
        identity,
        intent_error: None,
        local_cleanup_pending,
    }
}

pub(crate) fn update_sync_setting(
    app: &AppContext,
    settings_state: Option<&Arc<Mutex<AppSettings>>>,
    enabled: bool,
) -> Result<AppSettings, String> {
    if let Some(settings_state) = settings_state {
        let mut guard = settings_state
            .lock()
            .map_err(|_| "settings state lock poisoned".to_string())?;
        return match settings::update_quota_snapshot_sync_enabled(app, enabled) {
            Ok(current) => {
                *guard = current.clone();
                Ok(current)
            }
            Err(error) => {
                guard.quota_snapshot_sync_enabled = false;
                Err(error)
            }
        };
    }
    settings::update_quota_snapshot_sync_enabled(app, enabled)
}

pub(crate) fn stop_sync_locally_fail_closed(app: &AppContext, reason_code: &str) -> bool {
    let (claim, preparation) = coordinator().begin_tombstone(reason_code, || {
        prepare_and_apply_stop(app, None, None, false, Utc::now())
    });
    let cleanup_pending = preparation.intent_error.is_some() || preparation.local_cleanup_pending;
    let _ = coordinator().finish_local_tombstone(
        app,
        claim,
        preparation.identity.as_ref(),
        cleanup_pending,
        reason_code,
        Utc::now(),
    );
    cleanup_pending
}

pub(crate) fn invalidate_session_locally(app: &AppContext) {
    let _ = stop_sync_locally_fail_closed(app, "quota_sync_auth_required");
}

fn rollback_enable_fail_closed(app: &AppContext, settings_state: &Arc<Mutex<AppSettings>>) -> bool {
    with_local_state_lock(app, || {
        if write_local_stop_store_unlocked(app, true).is_err() {
            return false;
        }
        let binding_failed = clear_binding_checked(app).is_err();
        let settings_failed = update_sync_setting(app, Some(settings_state), false).is_err();
        let verified = !binding_failed
            && !settings_failed
            && verify_local_stop_and_clear_sentinel_unlocked(app).is_ok();
        if !verified {
            let _ = write_local_stop_store_unlocked(app, true);
        }
        verified
    })
    .unwrap_or(false)
}

pub(crate) fn rollback_enable_failure(
    app: &AppContext,
    settings_state: &Arc<Mutex<AppSettings>>,
    error: QuotaRpcError,
) -> ReauthorizationFailure {
    ReauthorizationFailure {
        error,
        rollback_failed: !rollback_enable_fail_closed(app, settings_state),
    }
}
