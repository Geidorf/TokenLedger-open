//! 额度同步的协调器：同一时刻只有一次操作，停止与重新授权都让在途的旧操作失效。

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use chrono::{DateTime, Duration as ChronoDuration, Utc};

use super::error::{QuotaRpcError, ReauthorizationFailure, REMOTE_CLEAR_INCOMPLETE};
#[cfg(test)]
use super::local_state::remove_remote_clear_pending_at;
use super::local_state::{
    normalize_pending_identity, persist_remote_clear_pending_at, set_local_stop_active,
    REMOTE_CLEAR_PENDING_TTL_HOURS,
};
use super::model::CloudIdentity;
use super::stop::{prepare_and_apply_stop, rollback_enable_failure};
use crate::app_paths::AppContext;
use crate::poisoned_lock;
use crate::settings::AppSettings;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct OperationClaim {
    pub(crate) generation: u64,
    pub(crate) request_id: u64,
}

#[derive(Default)]
pub(crate) struct CoordinatorState {
    pub(crate) generation: u64,
    pub(crate) next_request_id: u64,
    pub(crate) in_flight: Option<u64>,
    pub(crate) last_reason_code: Option<String>,
    pub(crate) sync_blocked: bool,
    pub(crate) remote_clear_pending: HashMap<CloudIdentity, i64>,
}

#[derive(Default)]
pub(crate) struct QuotaSyncCoordinator {
    pub(crate) state: Mutex<CoordinatorState>,
}

impl QuotaSyncCoordinator {
    pub(crate) fn lock(&self) -> MutexGuard<'_, CoordinatorState> {
        poisoned_lock::lock(&self.state)
    }

    pub(crate) fn begin(&self) -> Option<OperationClaim> {
        let mut state = self.lock();
        if state.in_flight.is_some() {
            return None;
        }
        state.next_request_id = state.next_request_id.wrapping_add(1).max(1);
        let claim = OperationClaim {
            generation: state.generation,
            request_id: state.next_request_id,
        };
        state.in_flight = Some(claim.request_id);
        state.last_reason_code = None;
        Some(claim)
    }

    pub(crate) fn begin_sync(&self) -> (Option<OperationClaim>, bool) {
        let mut state = self.lock();
        if state.sync_blocked {
            return (None, true);
        }
        if state.in_flight.is_some() {
            return (None, false);
        }
        state.next_request_id = state.next_request_id.wrapping_add(1).max(1);
        let claim = OperationClaim {
            generation: state.generation,
            request_id: state.next_request_id,
        };
        state.in_flight = Some(claim.request_id);
        state.last_reason_code = None;
        (Some(claim), false)
    }

    pub(crate) fn begin_tombstone<T>(
        &self,
        reason_code: &str,
        mutation: impl FnOnce() -> T,
    ) -> (OperationClaim, T) {
        let mut state = self.lock();
        state.generation = state.generation.wrapping_add(1);
        state.next_request_id = state.next_request_id.wrapping_add(1).max(1);
        let claim = OperationClaim {
            generation: state.generation,
            request_id: state.next_request_id,
        };
        state.in_flight = Some(claim.request_id);
        state.last_reason_code = Some(reason_code.to_string());
        state.sync_blocked = true;
        let result = mutation();
        (claim, result)
    }

    pub(crate) fn is_current(&self, claim: OperationClaim) -> bool {
        let state = self.lock();
        state.generation == claim.generation && state.in_flight == Some(claim.request_id)
    }

    pub(crate) fn finish(&self, claim: OperationClaim, reason_code: Option<&str>) {
        let mut state = self.lock();
        if state.generation == claim.generation && state.in_flight == Some(claim.request_id) {
            state.in_flight = None;
            state.last_reason_code = reason_code.map(str::to_string);
        }
    }

    pub(crate) fn commit_current<T>(
        &self,
        claim: OperationClaim,
        mutation: impl FnOnce() -> Result<T, QuotaRpcError>,
    ) -> Result<T, QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::Superseded);
        }
        let result = mutation();
        state.in_flight = None;
        state.last_reason_code = result
            .as_ref()
            .err()
            .map(|error| error.reason_code().to_string());
        result
    }

    #[cfg(test)]
    pub(crate) fn finish_tombstone<T>(
        &self,
        app: &AppContext,
        claim: OperationClaim,
        identity: Option<&CloudIdentity>,
        remote_cleanup_pending: bool,
        now: DateTime<Utc>,
        mutation: impl FnOnce() -> (T, bool, bool),
    ) -> Result<T, QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::Superseded);
        }
        let (result, allow_sync, local_cleanup_pending) = mutation();
        let cleanup_pending = remote_cleanup_pending || local_cleanup_pending;
        state.in_flight = None;
        state.sync_blocked = cleanup_pending || !allow_sync;
        state.last_reason_code = cleanup_pending.then(|| REMOTE_CLEAR_INCOMPLETE.to_string());
        let mut durable_store_failed = false;
        if let Some(identity) = identity.and_then(normalize_pending_identity) {
            if remote_cleanup_pending {
                let expires_at = now + ChronoDuration::hours(REMOTE_CLEAR_PENDING_TTL_HOURS);
                state
                    .remote_clear_pending
                    .insert(identity.clone(), expires_at.timestamp());
                durable_store_failed =
                    persist_remote_clear_pending_at(app, &identity, now).is_err();
            } else {
                match remove_remote_clear_pending_at(app, &identity, now) {
                    Ok(()) => {
                        state.remote_clear_pending.remove(&identity);
                    }
                    Err(_) => durable_store_failed = true,
                }
            }
        }
        if durable_store_failed {
            let _ = set_local_stop_active(app, true);
            state.sync_blocked = true;
            state.last_reason_code = Some(REMOTE_CLEAR_INCOMPLETE.to_string());
            return Err(QuotaRpcError::InvalidResponse);
        }
        Ok(result)
    }

    pub(crate) fn finish_device_stop(
        &self,
        claim: OperationClaim,
        cleanup_pending: bool,
        reason_code: &str,
    ) -> Result<(), QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::Superseded);
        }
        state.in_flight = None;
        state.sync_blocked = true;
        state.last_reason_code = Some(
            if cleanup_pending {
                "quota_sync_local_stop_incomplete"
            } else {
                reason_code
            }
            .to_string(),
        );
        Ok(())
    }

    pub(crate) fn finish_local_tombstone(
        &self,
        app: &AppContext,
        claim: OperationClaim,
        identity: Option<&CloudIdentity>,
        cleanup_pending: bool,
        reason_code: &str,
        now: DateTime<Utc>,
    ) -> Result<(), QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::Superseded);
        }
        state.in_flight = None;
        state.sync_blocked = true;
        state.last_reason_code = Some(
            if cleanup_pending {
                REMOTE_CLEAR_INCOMPLETE
            } else {
                reason_code
            }
            .to_string(),
        );
        if cleanup_pending {
            if let Some(identity) = identity.and_then(normalize_pending_identity) {
                let expires_at = now + ChronoDuration::hours(REMOTE_CLEAR_PENDING_TTL_HOURS);
                state
                    .remote_clear_pending
                    .insert(identity.clone(), expires_at.timestamp());
                if persist_remote_clear_pending_at(app, &identity, now).is_err() {
                    let _ = set_local_stop_active(app, true);
                    return Err(QuotaRpcError::InvalidResponse);
                }
            }
        }
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn invalidate(&self, reason_code: Option<&str>) {
        let mut state = self.lock();
        state.generation = state.generation.wrapping_add(1);
        state.in_flight = None;
        state.last_reason_code = reason_code.map(str::to_string);
    }

    #[cfg(test)]
    pub(crate) fn record_remote_clear_failure(
        &self,
        app: &AppContext,
        identity: Option<&CloudIdentity>,
        now: DateTime<Utc>,
    ) {
        let mut state = self.lock();
        state.generation = state.generation.wrapping_add(1);
        state.in_flight = None;
        state.last_reason_code = Some(REMOTE_CLEAR_INCOMPLETE.to_string());
        state.sync_blocked = true;
        if let Some(identity) = identity.and_then(normalize_pending_identity) {
            let expires_at = now + ChronoDuration::hours(REMOTE_CLEAR_PENDING_TTL_HOURS);
            state
                .remote_clear_pending
                .insert(identity.clone(), expires_at.timestamp());
            let _ = persist_remote_clear_pending_at(app, &identity, now);
        }
    }

    #[cfg(test)]
    pub(crate) fn resolve_remote_clear(
        &self,
        app: &AppContext,
        identity: &CloudIdentity,
        now: DateTime<Utc>,
    ) {
        let mut state = self.lock();
        state.generation = state.generation.wrapping_add(1);
        state.in_flight = None;
        state.last_reason_code = None;
        let Some(identity) = normalize_pending_identity(identity) else {
            return;
        };
        if remove_remote_clear_pending_at(app, &identity, now).is_ok() {
            state.remote_clear_pending.remove(&identity);
        }
    }

    pub(crate) fn commit_reauthorized<T>(
        &self,
        app: &AppContext,
        claim: OperationClaim,
        identity: &CloudIdentity,
        _now: DateTime<Utc>,
        mutation: impl FnOnce() -> Result<T, ReauthorizationFailure>,
    ) -> Result<T, QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::Superseded);
        }
        match mutation() {
            Ok(value) => {
                state.in_flight = None;
                state.last_reason_code = None;
                state.sync_blocked = false;
                if let Some(identity) = normalize_pending_identity(identity) {
                    // The disk CAS already ran inside the enable local-state
                    // critical section. Never perform a second unconditional
                    // remove here: another process may have written a newer
                    // stop intent after local enable committed.
                    state.remote_clear_pending.remove(&identity);
                }
                Ok(value)
            }
            Err(failure) => {
                state.in_flight = None;
                Self::record_reauthorization_failure(&mut state, app, failure);
                Err(failure.error)
            }
        }
    }

    pub(crate) fn finish_failed_reauthorization(
        &self,
        app: &AppContext,
        settings_state: &Arc<Mutex<AppSettings>>,
        claim: OperationClaim,
        error: QuotaRpcError,
    ) -> Result<(), QuotaRpcError> {
        let mut state = self.lock();
        if state.generation != claim.generation || state.in_flight != Some(claim.request_id) {
            return Err(QuotaRpcError::Superseded);
        }
        // Keep claim validation and rollback atomic against disable and a
        // newer enable; a late failure must never stop the newer binding.
        let failure = rollback_enable_failure(app, settings_state, error);
        state.in_flight = None;
        Self::record_reauthorization_failure(&mut state, app, failure);
        Err(failure.error)
    }

    fn record_reauthorization_failure(
        state: &mut CoordinatorState,
        app: &AppContext,
        failure: ReauthorizationFailure,
    ) {
        if failure.rollback_failed {
            // Retry the durable stop write even though rollback already tried.
            // If storage is unavailable, the runtime block still prevents this
            // process from publishing until an explicit successful reauth.
            let _ = set_local_stop_active(app, true);
            state.sync_blocked = true;
            state.last_reason_code = Some(REMOTE_CLEAR_INCOMPLETE.to_string());
        } else {
            state.last_reason_code = Some(failure.error.reason_code().to_string());
        }
    }

    pub(crate) fn runtime_snapshot(&self) -> (bool, Option<String>) {
        let state = self.lock();
        (state.in_flight.is_some(), state.last_reason_code.clone())
    }

    pub(crate) fn background_sync_is_suppressed(&self) -> bool {
        let state = self.lock();
        state.last_reason_code.as_deref() == Some("quota_sync_auth_required")
    }

    pub(crate) fn sync_is_blocked(&self) -> bool {
        self.lock().sync_blocked
    }

    #[cfg(test)]
    pub(crate) fn has_runtime_remote_clear_pending(&self, now: DateTime<Utc>) -> bool {
        let mut state = self.lock();
        state
            .remote_clear_pending
            .retain(|_, expires_at| *expires_at > now.timestamp());
        !state.remote_clear_pending.is_empty()
    }
}

static QUOTA_SYNC_COORDINATOR: OnceLock<QuotaSyncCoordinator> = OnceLock::new();

pub(crate) fn coordinator() -> &'static QuotaSyncCoordinator {
    QUOTA_SYNC_COORDINATOR.get_or_init(QuotaSyncCoordinator::default)
}

/// A failed background session read must not be retried by the scheduler on
/// every five-minute tick. Explicit settings actions call `begin_sync` and
/// clear this marker before retrying, so the user keeps control over the next
/// Keychain prompt.
pub(crate) fn background_sync_is_suppressed() -> bool {
    coordinator().background_sync_is_suppressed()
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
