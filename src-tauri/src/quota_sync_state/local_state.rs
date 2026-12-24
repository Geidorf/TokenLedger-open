//! 本机状态：停止标记和它的跨进程锁。
//!
//! 停止标记（`quota_local_stop_v1.json`）表示本机已停止同步。它必须足够"粘"——崩溃恢复后仍要
//! 挡住重启，直到真的清干净。
//!
//! 锁序：进程内 mutex → 跨进程 SQLite 锁，action 里只做本地文件读写。

use std::sync::{Mutex, MutexGuard, OnceLock};

use crate::app_paths::AppContext;
use crate::poisoned_lock;

use super::model::LocalStopStore;

pub(crate) const LOCAL_STOP_FILE: &str = "quota_local_stop_v1.json";
pub(crate) const LOCAL_STATE_LOCK_FILE: &str = "quota_local_state.lock.sqlite3";
const LOCAL_STATE_LOCK_TIMEOUT_MILLIS: u64 = 2_000;
const LOCAL_STOP_SCHEMA_VERSION: u8 = 1;
const MAX_LOCAL_STOP_BYTES: usize = 1024;

static LOCAL_STATE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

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
    // then this local-state process/SQLite lock, then the settings lock.
    // Callers must never perform network work while this short transaction is
    // open. Nested local-state calls use the explicit `_unlocked` helpers.
    let _guard = local_state_process_lock();
    with_local_state_cross_process_lock(app, action)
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
