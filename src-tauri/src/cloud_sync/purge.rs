use std::path::Path;

use rusqlite::params;

use crate::app_paths::AppContext;
use crate::cloud_session::{CloudConfig, CloudSession, CloudSessionUseLease};
use crate::db;

/// Executes (and clears) one-time cloud purge requests queued in the local
/// pending_cloud_purges table. Each entry deletes this user's rows for one
/// (tool, machine_id) pair via PostgREST; RLS scopes the delete to the
/// authenticated user, and other machines' data is untouched.
pub(super) fn load_ready_cloud_purges(
    db_path: &Path,
    machine_id: &str,
) -> Result<Vec<(i64, String, String)>, String> {
    let conn = db::get_connection(db_path).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, tool, coalesce(nullif(machine_id, ''), ?1)
             FROM pending_cloud_purges
             WHERE ready = 1 AND coalesce(nullif(machine_id, ''), ?1) = ?1",
        )
        .map_err(|e| e.to_string())?;
    let purges = stmt
        .query_map(params![machine_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(purges)
}

pub(super) fn complete_local_cloud_purge(
    db_path: &std::path::Path,
    purge_id: i64,
) -> Result<(), String> {
    let conn = db::get_connection(db_path).map_err(|e| e.to_string())?;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM pending_cloud_purges WHERE id = ?1 AND ready = 1",
        params![purge_id],
    )
    .map_err(|e| e.to_string())?;
    // A remote DELETE is immediately user-visible even when the following
    // aggregate upload fails. Drop every cloud-derived cache shape now,
    // including the dedicated wallpaper/yesterday scope that
    // `cache::invalidate_cloud` does not cover.
    tx.execute(
        "DELETE FROM local_stats_cache
         WHERE scope = 'cloud' OR scope = 'cloud_yesterday'",
        [],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

pub(super) async fn process_pending_cloud_purges(
    app: &AppContext,
    db_path: &Path,
    machine_id: &str,
    config: &CloudConfig,
    session: &CloudSession,
    session_lease: &CloudSessionUseLease,
) -> Result<usize, String> {
    let purges = load_ready_cloud_purges(db_path, machine_id)?;

    if purges.is_empty() {
        return Ok(0);
    }

    let purge_count = purges.len();
    let client = crate::cloud_session::cloud_client_builder(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Cloud purge client unavailable: {e}"))?;
    for (purge_id, tool, machine_id) in purges {
        session_lease.ensure_current(app)?;
        let url = format!("{}/rest/v1/token_logs", config.supabase_url);
        let res = crate::cloud_session::authorized(
            client.delete(&url),
            &config.supabase_key,
            &session.access_token,
        )
        .query(&[
            ("tool", format!("eq.{}", tool)),
            ("machine_id", format!("eq.{}", machine_id)),
        ])
        .header("Prefer", "return=minimal")
        .send()
        .await
        .map_err(|e| format!("Cloud purge failed: {}", e.without_url()))?;

        session_lease.ensure_current(app)?;

        if !res.status().is_success() {
            let status = res.status();
            let body = res.text().await.unwrap_or_default();
            session_lease.ensure_current(app)?;
            return Err(format!(
                "Cloud purge for tool={} failed ({}): {}",
                tool, status, body
            ));
        }

        session_lease.commit_if_current(app, || complete_local_cloud_purge(db_path, purge_id))?;
        log::info!("cloud purge done: tool={tool}, machine_id={machine_id}");
    }
    Ok(purge_count)
}

pub(super) fn codex_rebuild_pending(
    db_path: &std::path::Path,
    machine_id: &str,
) -> Result<bool, String> {
    let conn = db::get_connection(db_path).map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pending_cloud_purges
                        WHERE tool = 'codex' AND machine_id = ?1 AND ready = 0)",
        params![machine_id],
        |row| row.get::<_, bool>(0),
    )
    .map_err(|e| e.to_string())
}
