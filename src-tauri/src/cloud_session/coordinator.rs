use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use crate::app_paths::AppContext;
use crate::cloud_session::{
    clear_session_from_keyring, cloud_session_gate_now, load_cloud_session_gate_state,
    load_keyring_failure_epoch, new_cloud_session_gate_nonce, persist_keyring_failure_epoch,
    save_cloud_session_gate_state, with_cloud_session_gate_lock, CloudConfig, CloudSession,
};
use crate::poisoned_lock;

pub(super) const DEFAULT_CLOUD_CONFIG_JSON: &str = include_str!("../../cloud.defaults.json");

pub(crate) const CLOUD_CONFIG_FILE: &str = "cloud_config.json";

pub(crate) const KEYRING_SERVICE: &str = "com.jeidorf.tokenledger";

pub(super) const KEYRING_SESSION_USER: &str = "supabase_session";

// Automatically migrate installs that still point at the retired cloud project.
pub(super) const LEGACY_SUPABASE_REFS: [&str; 1] = ["legacyretiredprojectref"];

pub(super) const SESSION_OPERATION_SUPERSEDED: &str = "Supabase session operation was superseded.";

pub(super) const CLOUD_SESSION_GATE_FILE: &str = "cloud_session_gate.json";

pub(super) const CLOUD_SESSION_GATE_LOCK_FILE: &str = "cloud_session_gate.lock.sqlite3";

pub(super) const CLOUD_SESSION_KEYRING_FAILURE_FILE: &str = "cloud_session_keyring_failure.json";

pub(super) const CLOUD_SESSION_GATE_SCHEMA_VERSION: u8 = 1;

pub(super) const CLOUD_SESSION_KEYRING_FAILURE_SCHEMA_VERSION: u8 = 1;

pub(super) const MAX_CLOUD_SESSION_GATE_BYTES: usize = 512;

pub(super) const MAX_CLOUD_SESSION_KEYRING_FAILURE_BYTES: usize = 256;

pub(super) const CLOUD_SESSION_GATE_LEASE_MILLIS: i64 = 60_000;

pub(super) const CLOUD_SESSION_GATE_LOCK_TIMEOUT_MILLIS: u64 = 2_000;

const SESSION_DRAIN_TIMEOUT_SECS: u64 = 15;

pub(super) const SIGN_OUT_ALREADY_IN_PROGRESS: &str = "A Supabase sign-out is already in progress.";

const REFRESH_FLIGHT_INTERRUPTED: &str = "Supabase session refresh was interrupted.";

pub(super) const CACHED_KEYRING_READ_FAILURE: &str =
    "system keyring read is blocked until an explicit status retry.";

// 用户可见文案：清除失败必须说清「重试为什么没生效」和「下一步做什么」，
// 否则界面表现就是「点了重试，什么都没发生」。
const KEYRING_GATE_CLEAR_FAILED: &str =
    "系统安全存储的重试标记清除失败，本次重试未生效；请关闭其他 TokenLedger 窗口后重试，或重启应用";

pub(super) static CLOUD_SESSION_GATE_NONCE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub(crate) struct CloudSessionCoordinator {
    generation: AtomicU64,
    commit: Mutex<()>,
    session_cache: Mutex<Option<CachedCloudSession>>,
    // A denied/failed Keychain read must not turn every background command
    // into another interactive macOS authorization prompt.
    keyring_read_failure: Mutex<Option<CachedKeyringReadFailure>>,
    active_uses: AtomicU64,
    pub(super) sign_out_in_progress: AtomicBool,
    pub(super) sign_out_attempt: AtomicU64,
    next_sign_out_attempt: AtomicU64,
    pub(super) session_blocked: AtomicBool,
    pub(super) refresh_state: Mutex<RefreshState>,
}

#[derive(Clone)]
struct CachedCloudSession {
    generation: u64,
    gate_epoch: u64,
    session: Option<CloudSession>,
}

#[derive(Clone)]
struct CachedKeyringReadFailure {
    gate_epoch: u64,
    error: String,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct CloudSessionKeyringFailureRecord {
    pub(super) schema_version: u8,
    pub(super) gate_epoch: u64,
}

enum KeyringReadOutcome {
    Loaded(Result<Option<CloudSession>, String>),
    CachedFailure,
    Superseded,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct SignOutAttempt {
    id: u64,
    pub(super) owner_nonce: u128,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct AuthChangeClaim {
    pub(super) generation: u64,
    pub(super) gate_epoch: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum CloudSessionGateStatus {
    Ready,
    Blocked,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct CloudSessionGateRecord {
    pub(super) schema_version: u8,
    #[serde(default)]
    pub(super) epoch: u64,
    pub(super) status: CloudSessionGateStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) owner_nonce: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) blocked_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) lease_expires_at: Option<i64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum CloudSessionGateState {
    Ready {
        epoch: u64,
    },
    Blocked {
        epoch: u64,
        owner_nonce: Option<u128>,
        blocked_at: Option<i64>,
        lease_expires_at: Option<i64>,
    },
}

/// 一个「刚被占用」的会话闸门状态。
///
/// 三条认领路径（登出、身份切换、阻塞回收）必须写出一模一样的形状：epoch 前进一格、记下占用者、
/// 并给出同一个租约时长。此前是三份手写的结构体字面量——`Blocked` 加一个字段就要三处同步，
/// 而这是全应用最不能出错的状态机。
fn blocked_gate_state(epoch: u64, owner_nonce: u128, now: i64) -> CloudSessionGateState {
    CloudSessionGateState::Blocked {
        epoch,
        owner_nonce: Some(owner_nonce),
        blocked_at: Some(now),
        lease_expires_at: Some(now + CLOUD_SESSION_GATE_LEASE_MILLIS),
    }
}

impl CloudSessionGateState {
    #[cfg(test)]
    pub(super) fn is_blocked(self) -> bool {
        matches!(self, Self::Blocked { .. })
    }

    pub(super) fn epoch(self) -> u64 {
        match self {
            Self::Ready { epoch } | Self::Blocked { epoch, .. } => epoch,
        }
    }

    fn next_epoch(self) -> Result<u64, String> {
        self.epoch()
            .checked_add(1)
            .ok_or_else(|| "Cloud session safety epoch is exhausted.".to_string())
    }

    pub(super) fn has_active_lease(self, now: i64) -> bool {
        matches!(
            self,
            Self::Blocked {
                lease_expires_at: Some(expires_at),
                ..
            } if expires_at > now
        )
    }

    pub(super) fn is_owned_by(self, owner_nonce: u128) -> bool {
        matches!(
            self,
            Self::Blocked {
                owner_nonce: Some(current),
                ..
            } if current == owner_nonce
        )
    }
}

#[derive(Default)]
pub(super) struct RefreshState {
    next_id: u64,
    pub(super) flights: HashMap<u64, RefreshFlight>,
}

pub(super) struct RefreshFlight {
    id: u64,
    participants: usize,
    result: Option<Result<CloudConfig, String>>,
}

impl CloudSessionCoordinator {
    pub(super) fn current(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    pub(super) fn ensure_current(&self, expected: u64) -> Result<(), String> {
        if self.current() == expected {
            Ok(())
        } else {
            Err(SESSION_OPERATION_SUPERSEDED.to_string())
        }
    }

    pub(super) fn load_session_for_ready_epoch(
        &self,
        app: &AppContext,
        load_secure_session: &mut crate::cloud_session::LoadSecureSession<'_>,
        retry_keyring_read: bool,
    ) -> Result<Option<CloudSession>, String> {
        let generation = self.current();
        let gate_epoch = self.ready_gate_epoch(app)?;
        // Fail-closed load handling advances generation to fence in-flight
        // cloud work. The durable gate epoch is the stable account boundary
        // for this read failure, so it intentionally outlives that fence.
        {
            let mut failure = poisoned_lock::lock(&self.keyring_read_failure);
            if retry_keyring_read
                || failure
                    .as_ref()
                    .is_some_and(|cached| cached.gate_epoch != gate_epoch)
            {
                *failure = None;
            } else if let Some(cached) = failure
                .as_ref()
                .filter(|cached| cached.gate_epoch == gate_epoch)
            {
                return Err(cached.error.clone());
            }
        }
        {
            let cache = poisoned_lock::lock(&self.session_cache);
            if let Some(cached) = cache
                .as_ref()
                .filter(|cached| cached.generation == generation && cached.gate_epoch == gate_epoch)
            {
                return Ok(cached.session.clone());
            }
        }

        // macOS may require interactive approval for a Keychain read. The
        // durable app-data marker and the cross-process SQLite lock together
        // keep that boundary to one read per account epoch, even after the
        // app restarts or a second Tauri process starts. Explicit status
        // checking is the only path that clears the marker and retries.
        let outcome = with_cloud_session_gate_lock(app, || {
            let current_gate = load_cloud_session_gate_state(app)?;
            if current_gate.epoch() != gate_epoch {
                return Ok(KeyringReadOutcome::Superseded);
            }
            let persisted_epoch = load_keyring_failure_epoch(app)?;
            if retry_keyring_read || persisted_epoch != Some(gate_epoch) {
                if persisted_epoch.is_some() {
                    // Deleting this marker is the *only* way out of the
                    // "stop asking for the Keychain" state. If the removal
                    // fails (file locked, permissions), silently continuing
                    // would leave the user pressing a retry button that can
                    // never work. Surface it instead.
                    crate::private_app_data::remove_private_app_data_file_checked(
                        app.app_data_dir(),
                        CLOUD_SESSION_KEYRING_FAILURE_FILE,
                    )
                    .map_err(|error| format!("{KEYRING_GATE_CLEAR_FAILED}（{error}）"))?;
                }
            } else {
                return Ok(KeyringReadOutcome::CachedFailure);
            }

            let session = load_secure_session();
            match &session {
                Ok(_) => {
                    crate::private_app_data::remove_private_app_data_file_checked(
                        app.app_data_dir(),
                        CLOUD_SESSION_KEYRING_FAILURE_FILE,
                    )
                    .map_err(|error| format!("{KEYRING_GATE_CLEAR_FAILED}（{error}）"))?;
                }
                Err(_) => {
                    persist_keyring_failure_epoch(app, gate_epoch)?;
                }
            }
            Ok(KeyringReadOutcome::Loaded(session))
        })?;

        let session = match outcome {
            KeyringReadOutcome::Loaded(Ok(session)) => session,
            KeyringReadOutcome::Loaded(Err(error)) => {
                *poisoned_lock::lock(&self.keyring_read_failure) = Some(CachedKeyringReadFailure {
                    gate_epoch,
                    error: error.clone(),
                });
                return Err(error);
            }
            KeyringReadOutcome::CachedFailure => {
                let error = CACHED_KEYRING_READ_FAILURE.to_string();
                *poisoned_lock::lock(&self.keyring_read_failure) = Some(CachedKeyringReadFailure {
                    gate_epoch,
                    error: error.clone(),
                });
                return Err(error);
            }
            KeyringReadOutcome::Superseded => return Err(SESSION_OPERATION_SUPERSEDED.to_string()),
        };
        self.ensure_current(generation)?;
        if self.ready_gate_epoch(app)? != gate_epoch {
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        let mut cache = poisoned_lock::lock(&self.session_cache);
        *cache = Some(CachedCloudSession {
            generation,
            gate_epoch,
            session: session.clone(),
        });
        Ok(session)
    }

    pub(super) fn invalidate_claims(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    pub(super) fn begin_auth_change(&self, app: &AppContext) -> Result<AuthChangeClaim, String> {
        // Match session commits: commit lock first, then the durable gate lock.
        // Every explicit auth attempt replaces earlier attempts before HTTP starts.
        let _guard = poisoned_lock::lock(&self.commit);
        if self.sign_out_in_progress.load(Ordering::SeqCst) {
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        let gate = with_cloud_session_gate_lock(app, || load_cloud_session_gate_state(app))?;
        if gate.has_active_lease(cloud_session_gate_now()) {
            self.session_blocked.store(true, Ordering::SeqCst);
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        if self.sign_out_in_progress.load(Ordering::SeqCst) {
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        let previous_generation = self.generation.fetch_add(1, Ordering::SeqCst);
        let generation = previous_generation.wrapping_add(1);
        // Auth entry does not change the account or durable epoch. Reuse an
        // already-read session without prompting the keyring again.
        if let Some(cached) = poisoned_lock::lock(&self.session_cache)
            .as_mut()
            .filter(|cached| {
                cached.generation == previous_generation && cached.gate_epoch == gate.epoch()
            })
        {
            cached.generation = generation;
        }
        let claim = AuthChangeClaim {
            generation,
            gate_epoch: gate.epoch(),
        };
        self.ensure_auth_claim_current(app, claim)?;
        Ok(claim)
    }

    pub(super) fn ensure_auth_claim_current(
        &self,
        app: &AppContext,
        claim: AuthChangeClaim,
    ) -> Result<(), String> {
        self.ensure_current(claim.generation)?;
        let gate = load_cloud_session_gate_state(app)?;
        if gate.epoch() == claim.gate_epoch
            && !gate.has_active_lease(cloud_session_gate_now())
            && !self.sign_out_in_progress.load(Ordering::SeqCst)
        {
            Ok(())
        } else {
            Err(SESSION_OPERATION_SUPERSEDED.to_string())
        }
    }

    fn ready_gate_epoch(&self, app: &AppContext) -> Result<u64, String> {
        if self.sign_out_in_progress.load(Ordering::SeqCst) {
            self.session_blocked.store(true, Ordering::SeqCst);
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        match load_cloud_session_gate_state(app) {
            Ok(CloudSessionGateState::Ready { epoch }) => {
                self.session_blocked.store(false, Ordering::SeqCst);
                Ok(epoch)
            }
            Ok(CloudSessionGateState::Blocked { .. }) | Err(_) => {
                self.session_blocked.store(true, Ordering::SeqCst);
                Err(SESSION_OPERATION_SUPERSEDED.to_string())
            }
        }
    }

    fn ensure_gate_epoch(&self, app: &AppContext, expected_epoch: u64) -> Result<(), String> {
        if self.ready_gate_epoch(app)? == expected_epoch {
            Ok(())
        } else {
            self.session_blocked.store(true, Ordering::SeqCst);
            Err(SESSION_OPERATION_SUPERSEDED.to_string())
        }
    }

    pub(super) fn is_session_blocked(&self, app: &AppContext) -> bool {
        match load_cloud_session_gate_state(app) {
            Ok(CloudSessionGateState::Ready { .. }) => {
                let locally_blocked = self.sign_out_in_progress.load(Ordering::SeqCst);
                self.session_blocked
                    .store(locally_blocked, Ordering::SeqCst);
                locally_blocked
            }
            Ok(state @ CloudSessionGateState::Blocked { .. }) => {
                // A Blocked record is normally reserved for an explicit
                // sign-in/sign-out takeover (see the marker comment in
                // `load_cloud_session_gate_state`). But a crash or an
                // interrupted sync can leave a stale Blocked record whose
                // lease has already expired; treating that as permanently
                // blocked forces a needless re-login after every reinstall.
                // Once the lease has expired there is no live owner, so it is
                // safe to self-heal back to Ready instead of staying stuck.
                let now = cloud_session_gate_now();
                if state.has_active_lease(now) {
                    self.session_blocked.store(true, Ordering::SeqCst);
                    return true;
                }
                // A legacy ownerless marker has no lease to expire and stays
                // recoverable only through an explicit sign-in/sign-out
                // takeover; normal session reads remain blocked (fail-closed).
                if matches!(
                    state,
                    CloudSessionGateState::Blocked {
                        owner_nonce: None,
                        ..
                    }
                ) {
                    self.session_blocked.store(true, Ordering::SeqCst);
                    return true;
                }
                let recovered = CloudSessionGateState::Ready {
                    epoch: state.epoch(),
                };
                if let Err(error) = save_cloud_session_gate_state(app, recovered) {
                    // Persisting the recovery failed; stay fail-closed rather
                    // than risk two processes both treating the gate as Ready.
                    log::warn!("cloud session gate self-heal failed to persist: {error}");
                    self.session_blocked.store(true, Ordering::SeqCst);
                    return true;
                }
                let locally_blocked = self.sign_out_in_progress.load(Ordering::SeqCst);
                self.session_blocked
                    .store(locally_blocked, Ordering::SeqCst);
                locally_blocked
            }
            Err(_) => {
                self.session_blocked.store(true, Ordering::SeqCst);
                true
            }
        }
    }

    fn ensure_session_gate_open(&self, app: &AppContext) -> Result<(), String> {
        if self.sign_out_in_progress.load(Ordering::SeqCst) || self.is_session_blocked(app) {
            Err(SESSION_OPERATION_SUPERSEDED.to_string())
        } else {
            Ok(())
        }
    }

    pub(super) fn begin_session_use(
        &'static self,
        app: &AppContext,
    ) -> Result<CloudSessionUseLease, String> {
        let gate_epoch = self.ready_gate_epoch(app).map_err(|_| {
            "Supabase session use is blocked until sign-out cleanup completes.".to_string()
        })?;
        let generation = self.current();
        self.active_uses.fetch_add(1, Ordering::SeqCst);
        if self.sign_out_in_progress.load(Ordering::SeqCst)
            || self.ensure_gate_epoch(app, gate_epoch).is_err()
            || self.current() != generation
        {
            self.active_uses.fetch_sub(1, Ordering::SeqCst);
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        Ok(CloudSessionUseLease {
            coordinator: self,
            generation,
            gate_epoch,
        })
    }

    pub(crate) fn begin_sign_out(&self, app: &AppContext) -> Result<SignOutAttempt, String> {
        self.begin_sign_out_with_gate(|attempt| {
            with_cloud_session_gate_lock(app, || {
                let gate = load_cloud_session_gate_state(app)?;
                if gate.has_active_lease(cloud_session_gate_now()) {
                    return Err(SIGN_OUT_ALREADY_IN_PROGRESS.to_string());
                }
                let blocked_epoch = gate.next_epoch()?;
                let now = cloud_session_gate_now();
                save_cloud_session_gate_state(
                    app,
                    blocked_gate_state(blocked_epoch, attempt.owner_nonce, now),
                )
            })
        })
    }

    pub(super) fn begin_sign_out_with_gate(
        &self,
        persist_blocked_gate: impl FnOnce(SignOutAttempt) -> Result<(), String>,
    ) -> Result<SignOutAttempt, String> {
        self.sign_out_in_progress
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| SIGN_OUT_ALREADY_IN_PROGRESS.to_string())?;
        let attempt_id = loop {
            let id = self
                .next_sign_out_attempt
                .fetch_add(1, Ordering::SeqCst)
                .wrapping_add(1);
            if id != 0 {
                break id;
            }
        };
        let attempt = SignOutAttempt {
            id: attempt_id,
            owner_nonce: new_cloud_session_gate_nonce(),
        };
        self.sign_out_attempt.store(attempt_id, Ordering::SeqCst);
        self.session_blocked.store(true, Ordering::SeqCst);
        self.invalidate_claims();
        let _guard = poisoned_lock::lock(&self.commit);
        let result = persist_blocked_gate(attempt);
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Err(error) = result {
            // The operation must stop before any remote or keyring cleanup if
            // its crash tombstone could not be made durable. Keep the in-memory
            // session blocked (fail closed), but release the single-flight so a
            // deliberate retry or explicit sign-in recovery remains possible.
            let _ = self.sign_out_attempt.compare_exchange(
                attempt_id,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
            self.sign_out_in_progress.store(false, Ordering::SeqCst);
            return Err(error);
        }
        Ok(attempt)
    }

    pub(crate) async fn wait_for_session_uses_to_drain(&self) -> bool {
        let deadline = tokio::time::Instant::now()
            + std::time::Duration::from_secs(SESSION_DRAIN_TIMEOUT_SECS);
        loop {
            if self.active_uses.load(Ordering::SeqCst) == 0 {
                return true;
            }
            if tokio::time::Instant::now() >= deadline {
                return false;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
    }

    pub(crate) fn complete_sign_out(
        &self,
        app: &AppContext,
        attempt: SignOutAttempt,
    ) -> Result<(), String> {
        self.complete_sign_out_with_clear(app, attempt, clear_session_from_keyring)
    }

    pub(super) fn complete_sign_out_with_clear(
        &self,
        app: &AppContext,
        attempt: SignOutAttempt,
        clear_secure_session: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let result = self.mutate_sign_out_attempt(attempt, || {
            with_cloud_session_gate_lock(app, || {
                let gate = load_cloud_session_gate_state(app)?;
                if !gate.is_owned_by(attempt.owner_nonce) {
                    return Err(SESSION_OPERATION_SUPERSEDED.to_string());
                }
                clear_secure_session()?;
                save_cloud_session_gate_state(
                    app,
                    CloudSessionGateState::Ready {
                        epoch: gate.next_epoch()?,
                    },
                )
            })
        });
        if result.is_err() {
            self.session_blocked.store(true, Ordering::SeqCst);
        }
        result
    }

    pub(crate) fn fail_sign_out_after_drain_timeout(
        &self,
        app: &AppContext,
        attempt: SignOutAttempt,
    ) -> Result<(), String> {
        let _ = self.mutate_sign_out_attempt(attempt, || {
            with_cloud_session_gate_lock(app, || {
                let gate = load_cloud_session_gate_state(app)?;
                if !gate.is_owned_by(attempt.owner_nonce) {
                    return Err(SESSION_OPERATION_SUPERSEDED.to_string());
                }
                clear_session_from_keyring()
            })
        });
        self.session_blocked.store(true, Ordering::SeqCst);
        Err(
            "Supabase sign-out is still stopping an earlier cloud operation; please retry."
                .to_string(),
        )
    }

    pub(super) fn commit_new_session_with_keyring_ops(
        &self,
        app: &AppContext,
        claim: AuthChangeClaim,
        clear_secure_session: impl FnOnce() -> Result<(), String>,
        save_secure_session: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        self.replace_if_current(claim.generation, || {
            with_cloud_session_gate_lock(app, || {
                let gate = load_cloud_session_gate_state(app)?;
                if gate.epoch() != claim.gate_epoch
                    || gate.has_active_lease(cloud_session_gate_now())
                {
                    return Err(SESSION_OPERATION_SUPERSEDED.to_string());
                }

                // Claim the short commit window durably before touching the
                // keyring. A crash therefore leaves a bounded blocked lease,
                // never a ready gate pointing at a half-written session.
                let now = cloud_session_gate_now();
                let blocked_epoch = gate.next_epoch()?;
                save_cloud_session_gate_state(
                    app,
                    blocked_gate_state(blocked_epoch, new_cloud_session_gate_nonce(), now),
                )?;
                clear_secure_session()?;
                save_secure_session()?;
                save_cloud_session_gate_state(
                    app,
                    CloudSessionGateState::Ready {
                        epoch: blocked_epoch.checked_add(1).ok_or_else(|| {
                            "Cloud session safety epoch is exhausted.".to_string()
                        })?,
                    },
                )
            })
        })?;
        self.session_blocked.store(false, Ordering::SeqCst);
        Ok(())
    }

    pub(super) fn commit_cloud_identity_change_with_ops<T>(
        &self,
        app: &AppContext,
        clear_secure_session: impl FnOnce() -> Result<(), String>,
        persist_new_identity: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let result = self.invalidate(|| {
            with_cloud_session_gate_lock(app, || {
                let gate = load_cloud_session_gate_state(app)?;
                if gate.has_active_lease(cloud_session_gate_now()) {
                    return Err(SESSION_OPERATION_SUPERSEDED.to_string());
                }

                let now = cloud_session_gate_now();
                let blocked_epoch = gate.next_epoch()?;
                save_cloud_session_gate_state(
                    app,
                    blocked_gate_state(blocked_epoch, new_cloud_session_gate_nonce(), now),
                )?;
                clear_secure_session()?;
                let value = persist_new_identity()?;
                save_cloud_session_gate_state(
                    app,
                    CloudSessionGateState::Ready {
                        epoch: blocked_epoch.checked_add(1).ok_or_else(|| {
                            "Cloud session safety epoch is exhausted.".to_string()
                        })?,
                    },
                )?;
                Ok(value)
            })
        });
        self.session_blocked
            .store(result.is_err(), Ordering::SeqCst);
        result
    }

    pub(crate) fn finish_sign_out_attempt(
        &self,
        attempt: SignOutAttempt,
        local_success: bool,
    ) -> Result<(), String> {
        let _guard = poisoned_lock::lock(&self.commit);
        self.ensure_sign_out_attempt(attempt)?;
        self.session_blocked.store(!local_success, Ordering::SeqCst);
        self.sign_out_attempt.store(0, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.sign_out_in_progress.store(false, Ordering::SeqCst);
        Ok(())
    }

    fn ensure_sign_out_attempt(&self, attempt: SignOutAttempt) -> Result<(), String> {
        if self.sign_out_in_progress.load(Ordering::SeqCst)
            && self.sign_out_attempt.load(Ordering::SeqCst) == attempt.id
        {
            Ok(())
        } else {
            Err(SESSION_OPERATION_SUPERSEDED.to_string())
        }
    }

    fn mutate_sign_out_attempt<T>(
        &self,
        attempt: SignOutAttempt,
        mutation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let _guard = poisoned_lock::lock(&self.commit);
        self.ensure_sign_out_attempt(attempt)?;
        let result = mutation();
        self.generation.fetch_add(1, Ordering::SeqCst);
        result
    }

    pub(super) fn claim_refresh(&self, generation: u64) -> Result<RefreshClaim<'_>, String> {
        self.ensure_current(generation)?;
        if self.sign_out_in_progress.load(Ordering::SeqCst)
            || self.session_blocked.load(Ordering::SeqCst)
        {
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        let mut state = poisoned_lock::lock(&self.refresh_state);
        if let Some(flight) = state.flights.get_mut(&generation) {
            flight.participants = flight.participants.saturating_add(1);
            return Ok(RefreshClaim {
                coordinator: self,
                generation,
                flight_id: flight.id,
                leader: false,
                published: false,
            });
        }
        state.next_id = state.next_id.wrapping_add(1).max(1);
        let flight_id = state.next_id;
        state.flights.insert(
            generation,
            RefreshFlight {
                id: flight_id,
                participants: 1,
                result: None,
            },
        );
        Ok(RefreshClaim {
            coordinator: self,
            generation,
            flight_id,
            leader: true,
            published: false,
        })
    }

    fn publish_refresh_result(
        &self,
        generation: u64,
        flight_id: u64,
        result: Result<CloudConfig, String>,
    ) -> Result<(), String> {
        let mut state = poisoned_lock::lock(&self.refresh_state);
        let flight = state
            .flights
            .get_mut(&generation)
            .filter(|flight| flight.id == flight_id)
            .ok_or_else(|| SESSION_OPERATION_SUPERSEDED.to_string())?;
        if flight.result.is_some() {
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        flight.result = Some(result);
        Ok(())
    }

    pub(super) fn refresh_result(
        &self,
        generation: u64,
        flight_id: u64,
    ) -> Result<Option<Result<CloudConfig, String>>, String> {
        let state = poisoned_lock::lock(&self.refresh_state);
        let flight = state
            .flights
            .get(&generation)
            .filter(|flight| flight.id == flight_id)
            .ok_or_else(|| SESSION_OPERATION_SUPERSEDED.to_string())?;
        Ok(flight.result.clone())
    }

    fn release_refresh_claim(
        &self,
        generation: u64,
        flight_id: u64,
        leader: bool,
        published: bool,
    ) {
        let mut state = poisoned_lock::lock(&self.refresh_state);
        let mut remove = false;
        if let Some(flight) = state
            .flights
            .get_mut(&generation)
            .filter(|flight| flight.id == flight_id)
        {
            if leader && !published && flight.result.is_none() {
                flight.result = Some(Err(REFRESH_FLIGHT_INTERRUPTED.to_string()));
            }
            flight.participants = flight.participants.saturating_sub(1);
            remove = flight.participants == 0;
        }
        if remove {
            state.flights.remove(&generation);
        }
    }

    pub(super) fn replace_if_current<T>(
        &self,
        expected: u64,
        mutation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let _guard = poisoned_lock::lock(&self.commit);
        self.ensure_current(expected)?;
        let result = mutation();
        match self.generation.compare_exchange(
            expected,
            expected.wrapping_add(1),
            Ordering::SeqCst,
            Ordering::SeqCst,
        ) {
            Ok(_) => result,
            Err(_) => Err(SESSION_OPERATION_SUPERSEDED.to_string()),
        }
    }

    pub(super) fn inspect_if_current<T>(
        &self,
        expected: u64,
        inspection: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let _guard = poisoned_lock::lock(&self.commit);
        self.ensure_current(expected)?;
        let result = inspection();
        self.ensure_current(expected)?;
        result
    }

    pub(super) fn invalidate<T>(
        &self,
        mutation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        // Advance before waiting for the commit lock so a slow refresh cannot
        // pass its final generation check while sign-out is queued.
        self.generation.fetch_add(1, Ordering::SeqCst);
        let _guard = poisoned_lock::lock(&self.commit);
        let result = mutation();
        self.generation.fetch_add(1, Ordering::SeqCst);
        result
    }
}

pub(super) struct RefreshClaim<'a> {
    coordinator: &'a CloudSessionCoordinator,
    generation: u64,
    pub(super) flight_id: u64,
    leader: bool,
    published: bool,
}

impl RefreshClaim<'_> {
    pub(super) fn is_leader(&self) -> bool {
        self.leader
    }

    pub(super) fn publish(&mut self, result: Result<CloudConfig, String>) -> Result<(), String> {
        if !self.leader || self.published {
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        self.coordinator
            .publish_refresh_result(self.generation, self.flight_id, result)?;
        self.published = true;
        Ok(())
    }

    pub(super) async fn wait_result(&self, app: &AppContext) -> Result<CloudConfig, String> {
        loop {
            // A sign-out in another TokenLedger process only communicates via
            // this durable marker, so followers must not rely on atomics alone.
            self.coordinator.ensure_session_gate_open(app)?;
            if let Some(result) = self
                .coordinator
                .refresh_result(self.generation, self.flight_id)?
            {
                return result;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    }
}

impl Drop for RefreshClaim<'_> {
    fn drop(&mut self) {
        self.coordinator.release_refresh_claim(
            self.generation,
            self.flight_id,
            self.leader,
            self.published,
        );
    }
}

pub(crate) struct CloudSessionUseLease {
    pub(crate) coordinator: &'static CloudSessionCoordinator,
    pub(crate) generation: u64,
    pub(crate) gate_epoch: u64,
}

impl CloudSessionUseLease {
    pub(crate) fn ensure_current(&self, app: &AppContext) -> Result<(), String> {
        if self.coordinator.sign_out_in_progress.load(Ordering::SeqCst)
            || self
                .coordinator
                .ensure_gate_epoch(app, self.gate_epoch)
                .is_err()
        {
            return Err(SESSION_OPERATION_SUPERSEDED.to_string());
        }
        self.coordinator.ensure_current(self.generation)
    }

    pub(crate) fn commit_if_current<T>(
        &self,
        app: &AppContext,
        mutation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        self.ensure_current(app)?;
        with_cloud_session_gate_lock(app, || {
            self.ensure_current(app)?;
            let result = mutation()?;
            self.ensure_current(app)?;
            Ok(result)
        })
    }
}

impl Drop for CloudSessionUseLease {
    fn drop(&mut self) {
        self.coordinator.active_uses.fetch_sub(1, Ordering::SeqCst);
    }
}

static CLOUD_SESSION_COORDINATOR: OnceLock<CloudSessionCoordinator> = OnceLock::new();

pub(crate) fn cloud_session_coordinator() -> &'static CloudSessionCoordinator {
    CLOUD_SESSION_COORDINATOR.get_or_init(CloudSessionCoordinator::default)
}

pub(super) fn fail_closed_cloud_session_after_load_error(
    app: &AppContext,
    session_coordinator: &CloudSessionCoordinator,
    expected_generation: u64,
    source_error: &str,
) {
    if source_error == SESSION_OPERATION_SUPERSEDED {
        return;
    }
    // A real secure-storage failure only owns its captured generation. A newer
    // auth may have acquired the commit lock since this failed load returned.
    let _ = session_coordinator.replace_if_current(expected_generation, || {
        crate::quota_sync_state::invalidate_session_locally(app);
        Ok(())
    });
}
