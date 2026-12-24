//! 在本机停掉额度同步：先写停止标记，再清绑定与镜像；任何一步没落盘都保持封锁。

use std::sync::{Arc, Mutex};

use super::error::{QuotaRpcError, ReauthorizationFailure};
use super::local_state::{with_local_state_lock, write_local_stop_store_unlocked};
use super::persistence::{clear_binding_checked, clear_remote_cache, load_binding_result};
use crate::app_paths::AppContext;
use crate::settings::{self, AppSettings};

#[derive(Debug)]
pub(crate) struct StopPreparation {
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
) -> StopPreparation {
    prepare_and_apply_stop_with_observer(app, settings_state, || {})
}

pub(crate) fn prepare_and_apply_stop_with_observer(
    app: &AppContext,
    settings_state: Option<&Arc<Mutex<AppSettings>>>,
    before_local_mutation: impl FnOnce(),
) -> StopPreparation {
    match with_local_state_lock(app, || {
        prepare_and_apply_stop_unlocked(app, settings_state, before_local_mutation)
    }) {
        Ok(preparation) => preparation,
        Err(error) => StopPreparation {
            intent_error: Some(error),
            local_cleanup_pending: true,
        },
    }
}

pub(crate) fn prepare_and_apply_stop_unlocked(
    app: &AppContext,
    settings_state: Option<&Arc<Mutex<AppSettings>>>,
    before_local_mutation: impl FnOnce(),
) -> StopPreparation {
    if let Err(error) = load_binding_result(app) {
        let sentinel_error = write_local_stop_store_unlocked(app, true).err();
        return StopPreparation {
            intent_error: Some(sentinel_error.unwrap_or(error)),
            local_cleanup_pending: true,
        };
    }
    if let Err(error) = write_local_stop_store_unlocked(app, true) {
        return StopPreparation {
            intent_error: Some(error),
            local_cleanup_pending: true,
        };
    }

    before_local_mutation();
    let _ = clear_binding_checked(app);
    clear_remote_cache(app);
    let _ = update_sync_setting(app, settings_state, false);
    let local_cleanup_pending = verify_local_stop_and_clear_sentinel_unlocked(app).is_err();
    StopPreparation {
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
