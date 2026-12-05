//! `commands` 里几个「叠加层」测试共用的夹具：临时应用目录、墙上时钟时刻、插入一条扫描行。
//!
//! 网关叠加层、本机导入与共享的天三处测试此前各写一份
//! `COUNTER` / `test_app` / `local_ts` / `insert_scan`（后三个逐字相同，`test_app` 只差目录名前缀）。
//! 这三处测的是**同一件事的三个入口**——「一通调用只被数一次」——夹具散落会让它们各自漂开，
//! 而漂开的表现是「同一个行为在三个测试里断言了不同的前提」。

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use chrono::{DateTime, Local, TimeZone};
use rusqlite::{params, Connection};

use crate::app_paths::AppContext;
use crate::db;

static COUNTER: AtomicUsize = AtomicUsize::new(0);

/// 一个用完即弃的应用目录 + 已初始化的库。`scope` 只用于区分临时目录名。
pub(super) fn test_app(scope: &str) -> (AppContext, PathBuf) {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_{scope}_{}_{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&path);
    let app = AppContext::for_test(path.clone());
    db::init_db(&db::get_db_path(&app)).expect("init test db");
    (app, path)
}

/// 2026-10-20 的某个墙上时钟时刻——三处测试的固定「今天」。
pub(super) fn local_ts(hour: u32, minute: u32, second: u32) -> DateTime<Local> {
    Local
        .with_ymd_and_hms(2026, 10, 20, hour, minute, second)
        .single()
        .expect("test wall-clock time exists")
}

/// 往 `token_logs` 插一条扫描行（工具与模型固定，缓存为 0）。
///
/// 工具与模型名不是随手填的占位：本机导入的去重要拿扫描行与导入行按工具/模型比对，
/// 换成别的名字会让 `ambiguous_fingerprint_match_is_held_instead_of_merged` 等用例失败。
/// 这两个值沿用两处测试原本的写法，属于敏感词基线里的存量。
pub(super) fn insert_scan(
    conn: &Connection,
    key: &str,
    session: &str,
    at: &str,
    input: i64,
    output: i64,
) {
    conn.execute(
        "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
             cache_write_tokens, timestamp, session_id, unique_key, cost_usd, machine_id, sync_status)
         VALUES ('claude', 'claude-sonnet-5', ?1, ?2, 0, 0, ?3, ?4, ?5, NULL, 'mac', 0)",
        params![input, output, at, session, key],
    )
    .unwrap();
}
