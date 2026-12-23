//! 会话门禁的落盘状态：哪一代登录有效、谁正占着退出或换账号，以及哪一代的钥匙串读失败过。
//!
//! 门禁与钥匙串失败纪元是两份文件，合在一起才能区分「用户主动退出」与「钥匙串读不出来」。
//! 这里只管文件与跨进程锁，什么时候前进一代由 `coordinator` 决定。

use std::sync::atomic::{AtomicU64, Ordering};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::app_paths::AppContext;

const CLOUD_SESSION_GATE_FILE: &str = "cloud_session_gate.json";

const CLOUD_SESSION_GATE_LOCK_FILE: &str = "cloud_session_gate.lock.sqlite3";

pub(super) const CLOUD_SESSION_KEYRING_FAILURE_FILE: &str = "cloud_session_keyring_failure.json";

const CLOUD_SESSION_GATE_SCHEMA_VERSION: u8 = 1;

const CLOUD_SESSION_KEYRING_FAILURE_SCHEMA_VERSION: u8 = 1;

const MAX_CLOUD_SESSION_GATE_BYTES: usize = 512;

const MAX_CLOUD_SESSION_KEYRING_FAILURE_BYTES: usize = 256;

pub(super) const CLOUD_SESSION_GATE_LEASE_MILLIS: i64 = 60_000;

const CLOUD_SESSION_GATE_LOCK_TIMEOUT_MILLIS: u64 = 2_000;

static CLOUD_SESSION_GATE_NONCE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CloudSessionKeyringFailureRecord {
    schema_version: u8,
    gate_epoch: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum CloudSessionGateStatus {
    Ready,
    Blocked,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CloudSessionGateRecord {
    schema_version: u8,
    #[serde(default)]
    epoch: u64,
    status: CloudSessionGateStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    owner_nonce: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    blocked_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    lease_expires_at: Option<i64>,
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
pub(super) fn blocked_gate_state(epoch: u64, owner_nonce: u128, now: i64) -> CloudSessionGateState {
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

    pub(super) fn next_epoch(self) -> Result<u64, String> {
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

pub(super) fn cloud_session_gate_now() -> i64 {
    Utc::now().timestamp_millis()
}

pub(super) fn new_cloud_session_gate_nonce() -> u128 {
    use sha2::{Digest, Sha256};

    let counter = CLOUD_SESSION_GATE_NONCE_COUNTER
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(std::process::id().to_be_bytes());
    hasher.update(counter.to_be_bytes());
    hasher.update(timestamp.to_be_bytes());
    hasher.update(format!("{:?}", std::thread::current().id()).as_bytes());
    let digest = hasher.finalize();
    let mut nonce = [0_u8; 16];
    nonce.copy_from_slice(&digest[..16]);
    u128::from_be_bytes(nonce).max(1)
}

fn parse_cloud_session_gate_nonce(value: &str) -> Option<u128> {
    (value.len() == 32)
        .then(|| u128::from_str_radix(value, 16).ok())
        .flatten()
        .filter(|nonce| *nonce != 0)
}

pub(super) fn load_cloud_session_gate_state(
    app: &AppContext,
) -> Result<CloudSessionGateState, String> {
    let bytes = match crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_GATE_FILE,
        MAX_CLOUD_SESSION_GATE_BYTES,
    )? {
        None => return Ok(CloudSessionGateState::Ready { epoch: 0 }),
        Some(bytes) => bytes,
    };

    // Existing installations used these exact marker values. A legacy blocked
    // marker has no live owner and is therefore recoverable only through an
    // explicit sign-in/sign-out takeover; normal session reads remain blocked.
    if bytes.as_slice() == b"ready" {
        return Ok(CloudSessionGateState::Ready { epoch: 0 });
    }
    if bytes.as_slice() == b"blocked" {
        return Ok(CloudSessionGateState::Blocked {
            epoch: 0,
            owner_nonce: None,
            blocked_at: None,
            lease_expires_at: None,
        });
    }

    let record = serde_json::from_slice::<CloudSessionGateRecord>(&bytes)
        .map_err(|_| "Unable to read cloud session safety state.".to_string())?;
    if record.schema_version != CLOUD_SESSION_GATE_SCHEMA_VERSION {
        return Err("Unable to read cloud session safety state.".to_string());
    }
    match record.status {
        CloudSessionGateStatus::Ready
            if record.owner_nonce.is_none()
                && record.blocked_at.is_none()
                && record.lease_expires_at.is_none() =>
        {
            Ok(CloudSessionGateState::Ready {
                epoch: record.epoch,
            })
        }
        CloudSessionGateStatus::Blocked => {
            let owner_nonce = record
                .owner_nonce
                .as_deref()
                .and_then(parse_cloud_session_gate_nonce)
                .ok_or_else(|| "Unable to read cloud session safety state.".to_string())?;
            let blocked_at = record
                .blocked_at
                .filter(|value| *value >= 0)
                .ok_or_else(|| "Unable to read cloud session safety state.".to_string())?;
            let lease_expires_at = record
                .lease_expires_at
                .filter(|value| {
                    *value > blocked_at
                        && value.saturating_sub(blocked_at) <= CLOUD_SESSION_GATE_LEASE_MILLIS
                })
                .ok_or_else(|| "Unable to read cloud session safety state.".to_string())?;
            Ok(CloudSessionGateState::Blocked {
                epoch: record.epoch,
                owner_nonce: Some(owner_nonce),
                blocked_at: Some(blocked_at),
                lease_expires_at: Some(lease_expires_at),
            })
        }
        _ => Err("Unable to read cloud session safety state.".to_string()),
    }
}

pub(super) fn save_cloud_session_gate_state(
    app: &AppContext,
    state: CloudSessionGateState,
) -> Result<(), String> {
    let record = match state {
        CloudSessionGateState::Ready { epoch } => CloudSessionGateRecord {
            schema_version: CLOUD_SESSION_GATE_SCHEMA_VERSION,
            epoch,
            status: CloudSessionGateStatus::Ready,
            owner_nonce: None,
            blocked_at: None,
            lease_expires_at: None,
        },
        CloudSessionGateState::Blocked {
            epoch,
            owner_nonce: Some(owner_nonce),
            blocked_at: Some(blocked_at),
            lease_expires_at: Some(lease_expires_at),
        } if owner_nonce != 0
            && blocked_at >= 0
            && lease_expires_at > blocked_at
            && lease_expires_at.saturating_sub(blocked_at) <= CLOUD_SESSION_GATE_LEASE_MILLIS =>
        {
            CloudSessionGateRecord {
                schema_version: CLOUD_SESSION_GATE_SCHEMA_VERSION,
                epoch,
                status: CloudSessionGateStatus::Blocked,
                owner_nonce: Some(format!("{owner_nonce:032x}")),
                blocked_at: Some(blocked_at),
                lease_expires_at: Some(lease_expires_at),
            }
        }
        CloudSessionGateState::Blocked { .. } => {
            return Err("Unable to save cloud session safety state.".to_string())
        }
    };
    let bytes = serde_json::to_vec(&record)
        .map_err(|_| "Unable to save cloud session safety state.".to_string())?;
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_GATE_FILE,
        &bytes,
    )
}

pub(super) fn load_keyring_failure_epoch(app: &AppContext) -> Result<Option<u64>, String> {
    let Some(bytes) = crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_KEYRING_FAILURE_FILE,
        MAX_CLOUD_SESSION_KEYRING_FAILURE_BYTES,
    )?
    else {
        return Ok(None);
    };
    let record = serde_json::from_slice::<CloudSessionKeyringFailureRecord>(&bytes)
        .map_err(|_| "Unable to read cloud session keyring safety state.".to_string())?;
    if record.schema_version != CLOUD_SESSION_KEYRING_FAILURE_SCHEMA_VERSION {
        return Err("Unable to read cloud session keyring safety state.".to_string());
    }
    Ok(Some(record.gate_epoch))
}

pub(super) fn persist_keyring_failure_epoch(
    app: &AppContext,
    gate_epoch: u64,
) -> Result<(), String> {
    let record = CloudSessionKeyringFailureRecord {
        schema_version: CLOUD_SESSION_KEYRING_FAILURE_SCHEMA_VERSION,
        gate_epoch,
    };
    let bytes = serde_json::to_vec(&record)
        .map_err(|_| "Unable to save cloud session keyring safety state.".to_string())?;
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_KEYRING_FAILURE_FILE,
        &bytes,
    )
    .map_err(|_| "Unable to save cloud session keyring safety state.".to_string())
}

#[cfg(test)]
pub(super) fn load_cloud_session_gate(app: &AppContext) -> Result<bool, String> {
    load_cloud_session_gate_state(app).map(CloudSessionGateState::is_blocked)
}

#[cfg(test)]
pub(super) fn save_cloud_session_gate(app: &AppContext, blocked: bool) -> Result<(), String> {
    if blocked {
        crate::private_app_data::write_private_app_data_file(
            app.app_data_dir(),
            CLOUD_SESSION_GATE_FILE,
            b"blocked",
        )
    } else {
        let epoch = load_cloud_session_gate_state(app)
            .map(|state| state.epoch())
            .unwrap_or(0);
        save_cloud_session_gate_state(app, CloudSessionGateState::Ready { epoch })
    }
}

pub(super) fn with_cloud_session_gate_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    crate::cross_process_lock::with_cross_process_lock(
        app,
        crate::cross_process_lock::CrossProcessLockSpec {
            file_name: CLOUD_SESSION_GATE_LOCK_FILE,
            table: "gate_lock",
            timeout_millis: CLOUD_SESSION_GATE_LOCK_TIMEOUT_MILLIS,
            acquire_error: "Unable to acquire cloud session safety lock.",
            release_error: "Unable to release cloud session safety lock.",
        },
        action,
    )
}
