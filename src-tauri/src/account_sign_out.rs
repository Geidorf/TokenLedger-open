//! 退出云端账号：先立墓碑、停掉额度同步，再吊销远端会话，最后清本机会话。
//!
//! 顺序是安全约束。`quota_sync` 依赖 `cloud_session`，两边都不能反过来编排对方，所以放在它们之上。

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cache;
use crate::cloud_session::{
    best_effort_remote_logout, cloud_session_coordinator, load_cloud_config_file_for_sign_out,
    merge_supabase_sign_out_result,
};
use crate::settings::AppSettings;

pub(crate) async fn sign_out(app: &AppContext, settings_state: &Arc<Mutex<AppSettings>>) -> Value {
    let session_coordinator = cloud_session_coordinator();
    let sign_out_attempt = match session_coordinator.begin_sign_out(app) {
        Ok(attempt) => attempt,
        Err(error) => {
            // Do not start quota cleanup, remote logout, or keyring mutation
            // unless the crash-safe tombstone was durably installed and this
            // caller owns the process-wide sign-out flight.
            return merge_supabase_sign_out_result(None, false, Err(error));
        }
    };
    cache::invalidate_all(&app.db_path());
    let captured_config = load_cloud_config_file_for_sign_out(app).ok();
    let drained = session_coordinator.wait_for_session_uses_to_drain().await;
    // Stop this device's quota producer before discarding the authenticated
    // session. Logout never deletes durable cloud quota history.
    let (warning, quota_cleanup_pending) = crate::quota_sync::prepare_for_sign_out_with_config(
        app,
        settings_state,
        drained.then_some(()).and(captured_config.as_ref()),
    )
    .await;
    // Keep the durable cross-process gate blocked until the old Supabase
    // refresh session has been revoked. Opening the gate first would let a
    // second process commit a new session before the captured old session is
    // revoked. This network call is bounded and does not hold the SQLite lock.
    best_effort_remote_logout(captured_config.as_ref()).await;
    let local_result = if drained {
        session_coordinator.complete_sign_out(app, sign_out_attempt)
    } else {
        session_coordinator.fail_sign_out_after_drain_timeout(app, sign_out_attempt)
    };
    let local_success = local_result.is_ok();
    let finish_result =
        session_coordinator.finish_sign_out_attempt(sign_out_attempt, local_success);
    let local_result = local_result.and(finish_result).map(|_| {
        json!({
            "success": true,
            "signedOut": true,
            "message": "Signed out from Supabase."
        })
    });
    merge_supabase_sign_out_result(warning, quota_cleanup_pending, local_result)
}
