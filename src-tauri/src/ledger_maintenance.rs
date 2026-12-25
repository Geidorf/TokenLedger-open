//! 本机数据库的维护：按日期清理、回收空间、清除本地同步状态。
//!
//! 四件事都直接改本机库，**共同前提是先让查询快照失效并拿到
//! 写者租约**——否则正在读的快照会看到被删掉的行，或者统计缓存继续按旧修订号命中。
//!
//! 清空与回收都不可逆，因此每个入口都先校验输入（日期格式、保留期下限），
//! 校验失败返回文案而不是静默跳过。

use chrono::NaiveDate;
use rusqlite::{params, TransactionBehavior};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::device_identity::for_db_or_unknown;
use crate::{cache, db, ledger_retention};

/// 界面传来的清理日期。
fn cleanup_date(date: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()
        .filter(|parsed| parsed.to_string() == date)
        .ok_or_else(|| {
            msg!(
                "日期格式必须为 YYYY-MM-DD",
                "The date must be written as YYYY-MM-DD"
            )
        })
}

/// 账本时间是本地时间，日期的起点就是当天零点。
fn before_midnight(date: NaiveDate) -> String {
    format!("{date} 00:00:00")
}

/// 清理 `date` 之前会删掉多少条、账本一共多少条；只读。
pub fn cleanup_preview_impl(app: &AppContext, date: &str) -> Result<Value, String> {
    let date = cleanup_date(date)?;
    let conn = db::get_connection(&app.db_path()).map_err(|e| e.to_string())?;
    let (total, affected): (i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), COUNT(CASE WHEN timestamp < ?1 THEN 1 END) FROM token_logs",
            [before_midnight(date)],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    Ok(json!({ "affected": affected, "total": total }))
}

pub fn cleanup_db_impl(app: &AppContext, date: String) -> Result<Value, String> {
    let date = cleanup_date(&date)?;

    let db_path = app.db_path();
    let snapshot_writer = crate::query_snapshot::writer(&db_path);
    crate::query_snapshot::invalidate(app.app_data_dir())?;
    let mut conn = db::get_connection(&db_path).map_err(|e| e.to_string())?;

    // 先拿写锁：正在落库的扫描要么在这之前写完（下面一并删掉），要么在这之后读到新的界线。
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let affected = ledger_retention::clean_before(&db_path, date, || {
        let affected = tx
            .execute(
                "DELETE FROM token_logs WHERE timestamp < ?",
                params![before_midnight(date)],
            )
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(affected)
    })?;
    drop(conn);
    drop(snapshot_writer);
    crate::usage::refresh_query_snapshot(app);

    let mut message = msg!(
        "成功清理了 {affected} 条在 {date} 之前的记录，以后扫描也不会再带回来",
        "Removed {affected} records from before {date}. Later scans will not bring them back"
    );
    if affected > 0 {
        cache::invalidate_all(&db_path);
        // 删除只会把页面挂到空闲链表上，文件不会变小；清理本来就是用户确认过的
        // 重操作，顺手回收超过一成的空闲页，用户才能看到“清理”真的释放了磁盘。
        match db::reclaim_space_if_fragmented(&db_path, CLEANUP_RECLAIM_MIN_FREE_RATIO) {
            Ok(Some(reclaimed)) => {
                message.push_str(&msg!(
                    "，并回收了 {} 磁盘空间",
                    ", and reclaimed {} of disk space",
                    format_megabytes(reclaimed.freed_bytes())
                ));
            }
            Ok(None) => {}
            Err(error) => {
                log::warn!("post-cleanup vacuum skipped: {error}");
                message.push_str(pick!(
                    "；空间回收未完成，可稍后在“数据库概览”手动回收",
                    ". Space was not reclaimed; you can do it later under “Database overview”"
                ));
            }
        }
    }

    Ok(json!({ "message": message }))
}

/// 清理后自动回收的空闲页占比门槛。
const CLEANUP_RECLAIM_MIN_FREE_RATIO: f64 = 0.10;

pub fn format_megabytes(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / 1_048_576.0)
}

/// 用户在设置页显式触发的空间回收；不改数据，因此不动统计缓存。
pub fn reclaim_db_space_impl(app: &AppContext) -> Result<Value, String> {
    let db_path = app.db_path();
    let reclaimed = db::reclaim_space(&db_path).map_err(|e| {
        msg!(
            "空间回收失败：{e}。若正在扫描或同步，请稍后再试",
            "Could not reclaim space: {e}. If a scan or sync is running, try again later"
        )
    })?;
    Ok(json!({
        "message": msg!("已回收 {}，数据库现为 {}", "Reclaimed {}. The database is now {}",
            format_megabytes(reclaimed.freed_bytes()),
            format_megabytes(reclaimed.after_bytes)
        ),
        "beforeBytes": reclaimed.before_bytes,
        "afterBytes": reclaimed.after_bytes,
        "freedBytes": reclaimed.freed_bytes(),
    }))
}

pub fn reset_local_sync_impl(app: &AppContext) -> Result<Value, String> {
    let db_path = app.db_path();
    let conn = db::get_connection(&db_path).map_err(|e| e.to_string())?;
    let machine_id = for_db_or_unknown(&db_path);

    // Query all distinct tools to queue a cloud purge
    let mut stmt = conn
        .prepare("SELECT DISTINCT tool FROM token_logs")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    let mut tools = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let tool: String = row.get(0).map_err(|e| e.to_string())?;
        tools.push(tool);
    }

    for tool in tools {
        conn.execute(
            "INSERT OR IGNORE INTO pending_cloud_purges (tool, machine_id) VALUES (?1, ?2)",
            params![tool, machine_id],
        )
        .map_err(|e| e.to_string())?;
    }

    let affected = conn
        .execute(
            "UPDATE token_logs SET sync_status = 0, cloud_user_id = NULL, synced_at = NULL",
            [],
        )
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "message": msg!(
            "本地同步状态重置成功，并已加入云端清理队列，共标记 {} 条历史日志为未同步",
            "Local sync state was reset and queued for cloud cleanup. {} past records are marked as not synced",
            affected
        )
    }))
}

#[cfg(test)]
#[path = "ledger_maintenance_tests.rs"]
mod tests;
