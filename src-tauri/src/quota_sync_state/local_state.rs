//! 本机状态：跨进程锁、云端清除待办、本机停止标记、清理待办判定。
//!
//! 从 `quota_sync/mod.rs` 切出的第一块。云端同步有两份**本机**状态，它们决定「能不能继续、
//! 能不能重试、上次是否清干净」：
//!
//! - **云端清除待办**（`quota_remote_clear_pending_v1.json`）：用户点了「从云端删除额度数据」，
//!   这次没做完就记一份，之后某次清除成功时删掉。带 25 小时 TTL 与 intent id。只有写入与删除，
//!   没有代码在重启后读它来接着做：要清干净，用户得再点一次。
//! - **本机停止标记**（`quota_local_stop_v1.json`）：本机已停止同步。它必须足够"粘"——
//!   崩溃恢复后仍要挡住重启，直到真的清干净。
//!
//! 两份状态各有自己的跨进程锁（`crate::cross_process_lock`），并且都遵循同一条锁序：
//! 进程内 mutex → 跨进程 SQLite 锁，action 里只做本地文件读写。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock};

use chrono::{DateTime, Duration as ChronoDuration, Utc};

use crate::app_paths::AppContext;
use crate::poisoned_lock;

#[cfg(test)]
use super::coordinator::QuotaSyncCoordinator;
use super::model::{
    CloudIdentity, LocalStopStore, RemoteClearPendingEntry, RemoteClearPendingStore,
};
use super::validation::{valid_string, MAX_STRING_BYTES};

pub(crate) const REMOTE_CLEAR_PENDING_FILE: &str = "quota_remote_clear_pending_v1.json";
pub(crate) const REMOTE_CLEAR_PENDING_LOCK_FILE: &str =
    "quota_remote_clear_pending_v1.lock.sqlite3";
pub(crate) const REMOTE_CLEAR_PENDING_SCHEMA_VERSION: u8 = 1;
const MAX_REMOTE_CLEAR_PENDING_BYTES: usize = 32 * 1024;
const MAX_REMOTE_CLEAR_PENDING_ENTRIES: usize = 64;
const MAX_REMOTE_CLEAR_INTENT_ID_BYTES: usize = 128;
pub(super) const REMOTE_CLEAR_PENDING_TTL_HOURS: i64 = 25;
const REMOTE_CLEAR_PENDING_LOCK_TIMEOUT_MILLIS: u64 = 2_000;
pub(crate) const LOCAL_STOP_FILE: &str = "quota_local_stop_v1.json";
pub(crate) const LOCAL_STATE_LOCK_FILE: &str = "quota_local_state.lock.sqlite3";
const LOCAL_STATE_LOCK_TIMEOUT_MILLIS: u64 = 2_000;
const LOCAL_STOP_SCHEMA_VERSION: u8 = 1;
const MAX_LOCAL_STOP_BYTES: usize = 1024;

pub(crate) static REMOTE_CLEAR_PENDING_STORE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static LOCAL_STATE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static REMOTE_CLEAR_INTENT_COUNTER: AtomicU64 = AtomicU64::new(0);

pub(crate) fn remote_clear_pending_store_lock() -> MutexGuard<'static, ()> {
    poisoned_lock::lock(REMOTE_CLEAR_PENDING_STORE_LOCK.get_or_init(|| Mutex::new(())))
}

pub(crate) fn with_remote_clear_pending_cross_process_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    crate::cross_process_lock::with_cross_process_lock(
        app,
        crate::cross_process_lock::CrossProcessLockSpec {
            file_name: REMOTE_CLEAR_PENDING_LOCK_FILE,
            table: "pending_lock",
            timeout_millis: REMOTE_CLEAR_PENDING_LOCK_TIMEOUT_MILLIS,
            acquire_error: "quota_sync_pending_lock_unavailable",
            release_error: "quota_sync_pending_lock_release_failed",
        },
        action,
    )
}

fn with_remote_clear_pending_store_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    // Lock order is coordinator/settings-state (when already held), then this
    // process mutex, then the short cross-process SQLite lock. The action is
    // limited to the pending JSON RMW; it never acquires settings/local-stop
    // locks and never performs network work, so no reverse edge is introduced.
    let _guard = remote_clear_pending_store_lock();
    with_remote_clear_pending_cross_process_lock(app, action)
}

fn local_state_process_lock() -> MutexGuard<'static, ()> {
    poisoned_lock::lock(LOCAL_STATE_LOCK.get_or_init(|| Mutex::new(())))
}

fn with_local_state_cross_process_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> T,
) -> Result<T, String> {
    // 这里的动作不可失败：读改写要么完成要么 panic 之外没有半途结果，所以恒 COMMIT。
    crate::cross_process_lock::with_cross_process_lock(
        app,
        crate::cross_process_lock::CrossProcessLockSpec {
            file_name: LOCAL_STATE_LOCK_FILE,
            table: "local_state_lock",
            timeout_millis: LOCAL_STATE_LOCK_TIMEOUT_MILLIS,
            acquire_error: "quota_sync_local_state_lock_unavailable",
            release_error: "quota_sync_local_state_lock_release_failed",
        },
        || Ok(action()),
    )
}

pub(crate) fn with_local_state_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> T,
) -> Result<T, String> {
    // Global lock order: coordinator/cloud-session lease (when already held),
    // then this local-state process/SQLite lock, then pending/settings locks.
    // Callers must never perform network work while this short transaction is
    // open. Nested local-state calls use the explicit `_unlocked` helpers.
    let _guard = local_state_process_lock();
    with_local_state_cross_process_lock(app, action)
}

fn next_remote_clear_intent_id() -> String {
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let counter = REMOTE_CLEAR_INTENT_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{:x}-{:x}-{:x}", std::process::id(), timestamp, counter)
}

pub(crate) fn normalize_pending_identity(identity: &CloudIdentity) -> Option<CloudIdentity> {
    if !valid_string(&identity.user_id, MAX_STRING_BYTES, false)
        || identity.user_id.chars().any(char::is_control)
    {
        return None;
    }
    let url = reqwest::Url::parse(&identity.origin).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return None;
    }
    let origin = url.origin().ascii_serialization();
    if !valid_string(&origin, MAX_STRING_BYTES, false) {
        return None;
    }
    Some(CloudIdentity {
        origin,
        user_id: identity.user_id.clone(),
    })
}

fn write_remote_clear_pending_store_unlocked(
    app: &AppContext,
    entries: Vec<RemoteClearPendingEntry>,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(&RemoteClearPendingStore {
        schema_version: REMOTE_CLEAR_PENDING_SCHEMA_VERSION,
        entries,
    })
    .map_err(|_| "quota_sync_pending_invalid".to_string())?;
    if bytes.len() > MAX_REMOTE_CLEAR_PENDING_BYTES {
        return Err("quota_sync_pending_too_large".to_string());
    }
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        REMOTE_CLEAR_PENDING_FILE,
        &bytes,
    )
}

fn load_remote_clear_pending_at_unlocked(
    app: &AppContext,
    now: DateTime<Utc>,
) -> Result<Vec<RemoteClearPendingEntry>, String> {
    let bytes = match crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        REMOTE_CLEAR_PENDING_FILE,
        MAX_REMOTE_CLEAR_PENDING_BYTES,
    ) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return Ok(Vec::new()),
        Err(_) => return Err("quota_sync_pending_read_failed".to_string()),
    };
    let store = serde_json::from_slice::<RemoteClearPendingStore>(&bytes)
        .map_err(|_| "quota_sync_pending_invalid".to_string())?;
    if store.schema_version != REMOTE_CLEAR_PENDING_SCHEMA_VERSION
        || store.entries.len() > MAX_REMOTE_CLEAR_PENDING_ENTRIES
    {
        return Err("quota_sync_pending_schema_unsupported".to_string());
    }

    let original_len = store.entries.len();
    let mut changed = false;
    let mut by_identity = HashMap::<CloudIdentity, RemoteClearPendingEntry>::new();
    for entry in store.entries {
        let identity = normalize_pending_identity(&CloudIdentity {
            origin: entry.supabase_origin.clone(),
            user_id: entry.user_id.clone(),
        })
        .ok_or_else(|| "quota_sync_pending_identity_invalid".to_string())?;
        let pending_since = DateTime::parse_from_rfc3339(&entry.pending_since)
            .ok()
            .map(|value| value.with_timezone(&Utc))
            .ok_or_else(|| "quota_sync_pending_timestamp_invalid".to_string())?;
        let expires_at = DateTime::parse_from_rfc3339(&entry.expires_at)
            .ok()
            .map(|value| value.with_timezone(&Utc))
            .ok_or_else(|| "quota_sync_pending_timestamp_invalid".to_string())?;
        if !valid_string(&entry.intent_id, MAX_REMOTE_CLEAR_INTENT_ID_BYTES, true)
            || entry.intent_id.chars().any(char::is_control)
        {
            return Err("quota_sync_pending_intent_invalid".to_string());
        }
        if pending_since > now + ChronoDuration::minutes(5)
            || expires_at <= pending_since
            || expires_at > pending_since + ChronoDuration::hours(REMOTE_CLEAR_PENDING_TTL_HOURS)
        {
            return Err("quota_sync_pending_timestamp_invalid".to_string());
        }
        if expires_at <= now {
            changed = true;
            continue;
        }
        let normalized = RemoteClearPendingEntry {
            supabase_origin: identity.origin.clone(),
            user_id: identity.user_id.clone(),
            intent_id: entry.intent_id.clone(),
            pending_since: pending_since.to_rfc3339(),
            expires_at: expires_at.to_rfc3339(),
        };
        if normalized.supabase_origin != entry.supabase_origin
            || normalized.pending_since != entry.pending_since
            || normalized.expires_at != entry.expires_at
        {
            changed = true;
        }
        match by_identity.get(&identity) {
            Some(existing) if existing.expires_at >= normalized.expires_at => {
                changed = true;
            }
            Some(_) => {
                changed = true;
                by_identity.insert(identity, normalized);
            }
            None => {
                by_identity.insert(identity, normalized);
            }
        }
    }
    let mut entries = by_identity.into_values().collect::<Vec<_>>();
    entries.sort_by(|left, right| {
        left.supabase_origin
            .cmp(&right.supabase_origin)
            .then_with(|| left.user_id.cmp(&right.user_id))
    });
    if changed || entries.len() != original_len {
        write_remote_clear_pending_store_unlocked(app, entries.clone())?;
    }
    Ok(entries)
}

#[cfg(test)]
pub(crate) fn load_remote_clear_pending_at(
    app: &AppContext,
    now: DateTime<Utc>,
) -> Result<Vec<RemoteClearPendingEntry>, String> {
    with_remote_clear_pending_store_lock(app, || load_remote_clear_pending_at_unlocked(app, now))
}

pub(super) fn persist_remote_clear_pending_at_under_local_state(
    app: &AppContext,
    identity: &CloudIdentity,
    now: DateTime<Utc>,
) -> Result<(), String> {
    with_remote_clear_pending_store_lock(app, || {
        let identity = normalize_pending_identity(identity)
            .ok_or_else(|| "quota_sync_pending_identity_invalid".to_string())?;
        let mut entries = load_remote_clear_pending_at_unlocked(app, now)?;
        entries.retain(|entry| {
            entry.supabase_origin != identity.origin || entry.user_id != identity.user_id
        });
        if entries.len() >= MAX_REMOTE_CLEAR_PENDING_ENTRIES {
            return Err("quota_sync_pending_too_many_identities".to_string());
        }
        entries.push(RemoteClearPendingEntry {
            supabase_origin: identity.origin,
            user_id: identity.user_id,
            intent_id: next_remote_clear_intent_id(),
            pending_since: now.to_rfc3339(),
            expires_at: (now + ChronoDuration::hours(REMOTE_CLEAR_PENDING_TTL_HOURS)).to_rfc3339(),
        });
        write_remote_clear_pending_store_unlocked(app, entries)
    })
}

pub(crate) fn persist_remote_clear_pending_at(
    app: &AppContext,
    identity: &CloudIdentity,
    now: DateTime<Utc>,
) -> Result<(), String> {
    with_local_state_lock(app, || {
        persist_remote_clear_pending_at_under_local_state(app, identity, now)
    })
    .and_then(|result| result)
}

#[cfg(test)]
fn remove_remote_clear_pending_at_under_local_state(
    app: &AppContext,
    identity: &CloudIdentity,
    now: DateTime<Utc>,
) -> Result<(), String> {
    with_remote_clear_pending_store_lock(app, || {
        let identity = normalize_pending_identity(identity)
            .ok_or_else(|| "quota_sync_pending_identity_invalid".to_string())?;
        let mut entries = load_remote_clear_pending_at_unlocked(app, now)?;
        entries.retain(|entry| {
            entry.supabase_origin != identity.origin || entry.user_id != identity.user_id
        });
        write_remote_clear_pending_store_unlocked(app, entries)
    })
}

#[cfg(test)]
pub(crate) fn remove_remote_clear_pending_at(
    app: &AppContext,
    identity: &CloudIdentity,
    now: DateTime<Utc>,
) -> Result<(), String> {
    with_local_state_lock(app, || {
        remove_remote_clear_pending_at_under_local_state(app, identity, now)
    })
    .and_then(|result| result)
}

#[cfg(test)]
pub(crate) fn remote_clear_pending_intent_id_under_local_state(
    app: &AppContext,
    identity: &CloudIdentity,
    now: DateTime<Utc>,
) -> Result<Option<String>, String> {
    with_remote_clear_pending_store_lock(app, || {
        let identity = normalize_pending_identity(identity)
            .ok_or_else(|| "quota_sync_pending_identity_invalid".to_string())?;
        Ok(load_remote_clear_pending_at_unlocked(app, now)?
            .into_iter()
            .find(|entry| {
                entry.supabase_origin == identity.origin && entry.user_id == identity.user_id
            })
            .map(|entry| entry.intent_id))
    })
}

#[cfg(test)]
pub(crate) fn remove_remote_clear_pending_if_intent_matches_under_local_state(
    app: &AppContext,
    identity: &CloudIdentity,
    expected_intent_id: Option<&str>,
    now: DateTime<Utc>,
) -> Result<bool, String> {
    let Some(expected_intent_id) = expected_intent_id else {
        return Ok(false);
    };
    with_remote_clear_pending_store_lock(app, || {
        let identity = normalize_pending_identity(identity)
            .ok_or_else(|| "quota_sync_pending_identity_invalid".to_string())?;
        let mut entries = load_remote_clear_pending_at_unlocked(app, now)?;
        let original_len = entries.len();
        entries.retain(|entry| {
            entry.supabase_origin != identity.origin
                || entry.user_id != identity.user_id
                || entry.intent_id != expected_intent_id
        });
        let removed = entries.len() != original_len;
        if removed {
            write_remote_clear_pending_store_unlocked(app, entries)?;
        }
        Ok(removed)
    })
}

#[cfg(test)]
pub(crate) fn has_remote_clear_pending_at(
    app: &AppContext,
    sync_coordinator: &QuotaSyncCoordinator,
    now: DateTime<Utc>,
) -> bool {
    sync_coordinator.has_runtime_remote_clear_pending(now)
        || load_remote_clear_pending_at(app, now)
            .map(|entries| !entries.is_empty())
            .unwrap_or(true)
}

pub(crate) fn write_local_stop_store_unlocked(
    app: &AppContext,
    active: bool,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(&LocalStopStore {
        schema_version: LOCAL_STOP_SCHEMA_VERSION,
        active,
    })
    .map_err(|_| "quota_sync_local_stop_invalid".to_string())?;
    if bytes.len() > MAX_LOCAL_STOP_BYTES {
        return Err("quota_sync_local_stop_too_large".to_string());
    }
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        LOCAL_STOP_FILE,
        &bytes,
    )
}

pub(crate) fn load_local_stop_active_unlocked(app: &AppContext) -> Result<bool, String> {
    let bytes = match crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        LOCAL_STOP_FILE,
        MAX_LOCAL_STOP_BYTES,
    ) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return Ok(false),
        Err(_) => return Err("quota_sync_local_stop_read_failed".to_string()),
    };
    let store = serde_json::from_slice::<LocalStopStore>(&bytes)
        .map_err(|_| "quota_sync_local_stop_invalid".to_string())?;
    if store.schema_version != LOCAL_STOP_SCHEMA_VERSION {
        return Err("quota_sync_local_stop_schema_unsupported".to_string());
    }
    Ok(store.active)
}

pub(crate) fn set_local_stop_active(app: &AppContext, active: bool) -> Result<(), String> {
    with_local_state_lock(app, || write_local_stop_store_unlocked(app, active))
        .and_then(|result| result)
}

pub(crate) fn has_local_stop_pending(app: &AppContext) -> bool {
    with_local_state_lock(app, || load_local_stop_active_unlocked(app))
        .and_then(|result| result)
        .unwrap_or(true)
}

#[cfg(test)]
pub(crate) fn has_any_cleanup_pending_at(
    app: &AppContext,
    sync_coordinator: &QuotaSyncCoordinator,
    now: DateTime<Utc>,
) -> bool {
    has_local_stop_pending(app) || has_remote_clear_pending_at(app, sync_coordinator, now)
}
