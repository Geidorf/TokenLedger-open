//! `scanner::tests` 的 cumulative 分片（原 `scanner/tests.rs` 里的 `scanner_cumulative_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
static NEXT_DB: AtomicUsize = AtomicUsize::new(0);

fn temp_db() -> Connection {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_cumulative_test_{}_{}.db",
        std::process::id(),
        NEXT_DB.fetch_add(1, Ordering::SeqCst)
    ));
    let conn = Connection::open(path).unwrap();
    conn.execute_batch(
        "CREATE TABLE token_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool TEXT NOT NULL,
            model TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cached_tokens INTEGER DEFAULT 0,
            cache_write_tokens INTEGER NOT NULL DEFAULT 0,
            timestamp TEXT NOT NULL,
            session_id TEXT NOT NULL,
            unique_key TEXT UNIQUE NOT NULL,
            cost_usd REAL,
            machine_id TEXT NOT NULL DEFAULT '',
            sync_status INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE scan_cumulative_state (
            unique_key TEXT PRIMARY KEY,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cached_tokens INTEGER NOT NULL,
            cache_write_tokens INTEGER NOT NULL,
            cost_usd REAL,
            generation INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT
                (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        )",
    )
    .unwrap();
    conn
}

fn snapshot(input: i64, output: i64, cost: Option<f64>) -> LogRecord {
    LogRecord {
        tool: "hermes".to_string(),
        model: "hermes-model".to_string(),
        input_tokens: input,
        output_tokens: output,
        cached_tokens: 0,
        cache_write_tokens: 0,
        timestamp: "2026-06-13 10:00:00".to_string(),
        session_id: "s1".to_string(),
        unique_key: "hermes_s1".to_string(),
        cost_usd: cost,
        cumulative: true,
    }
}

fn totals(conn: &Connection) -> (i64, i64, f64) {
    conn.query_row(
        "SELECT COALESCE(SUM(input_tokens),0), COALESCE(SUM(output_tokens),0), COALESCE(SUM(cost_usd),0.0) FROM token_logs",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .unwrap()
}

#[test]
fn growing_snapshot_lands_as_deltas() {
    let mut conn = temp_db();

    // First sighting stores the snapshot verbatim.
    let tx = conn.transaction().unwrap();
    assert!(insert_cumulative_delta(&tx, &snapshot(100, 50, Some(0.5)), "m").unwrap());
    tx.commit().unwrap();
    assert_eq!(totals(&conn), (100, 50, 0.5));

    // Unchanged source: nothing new.
    let tx = conn.transaction().unwrap();
    assert!(!insert_cumulative_delta(&tx, &snapshot(100, 50, Some(0.5)), "m").unwrap());
    tx.commit().unwrap();

    // Grown source: only the delta is added; totals match the source.
    let tx = conn.transaction().unwrap();
    assert!(insert_cumulative_delta(&tx, &snapshot(160, 90, Some(0.8)), "m").unwrap());
    tx.commit().unwrap();
    let (sum_in, sum_out, sum_cost) = totals(&conn);
    assert_eq!((sum_in, sum_out), (160, 90));
    assert!((sum_cost - 0.8).abs() < 1e-9);

    // Shrunk source (DB reset): skipped, totals untouched.
    let tx = conn.transaction().unwrap();
    assert!(!insert_cumulative_delta(&tx, &snapshot(10, 5, None), "m").unwrap());
    tx.commit().unwrap();
    assert_eq!(totals(&conn).0, 160);
    // The reset source reaches totals already used by generation zero.
    let tx = conn.transaction().unwrap();
    assert!(insert_cumulative_delta(&tx, &snapshot(160, 90, None), "m").unwrap());
    tx.commit().unwrap();
    assert_eq!((totals(&conn).0, totals(&conn).1), (310, 175));
    let tx = conn.transaction().unwrap();
    assert!(!insert_cumulative_delta(&tx, &snapshot(160, 90, None), "m").unwrap());
    tx.commit().unwrap();
    assert_eq!((totals(&conn).0, totals(&conn).1), (310, 175));
}

#[test]
fn reset_generation_survives_reopen_and_failed_insert_rolls_back_state() {
    let mut conn = temp_db();
    let path = conn.path().unwrap().to_owned();
    for (input, output) in [(100, 50), (160, 90), (10, 5)] {
        let tx = conn.transaction().unwrap();
        insert_cumulative_delta(&tx, &snapshot(input, output, None), "m").unwrap();
        tx.commit().unwrap();
    }
    drop(conn);
    let mut conn = Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TRIGGER fail_delta BEFORE INSERT ON token_logs BEGIN SELECT RAISE(ABORT, 'injected failure'); END;").unwrap();
    {
        let tx = conn.transaction().unwrap();
        assert!(insert_cumulative_delta(&tx, &snapshot(160, 90, None), "m").is_err());
        // Dropping the transaction also discards any state advance.
    }
    let state: (i64, i64) = conn
        .query_row(
            "SELECT input_tokens, generation FROM scan_cumulative_state",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(state, (10, 1));
    conn.execute_batch("DROP TRIGGER fail_delta").unwrap();
    let tx = conn.transaction().unwrap();
    assert!(insert_cumulative_delta(&tx, &snapshot(160, 90, None), "m").unwrap());
    tx.commit().unwrap();
    assert_eq!((totals(&conn).0, totals(&conn).1), (310, 175));
    drop(conn);
    let _ = std::fs::remove_file(path);
}
