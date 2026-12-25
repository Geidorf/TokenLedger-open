//! 永久清理的整条链路：清理 → 各种重扫 → 恢复 → 重建，行都不会自己回来，也不会被误删。

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;
use crate::scanner::runner::persist_scan_batch;
use crate::scanner::types::{LogRecord, ScanOutcome};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

struct Ledger {
    root: PathBuf,
    app: AppContext,
}

impl Ledger {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "tokenledger_cleanup_{}_{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&root);
        let app = AppContext::for_test(root.join("app"));
        db::init_test_db(&app.db_path()).unwrap();
        Self { root, app }
    }

    fn try_scan(&self, logs: &[LogRecord]) -> rusqlite::Result<ScanOutcome> {
        persist_scan_batch(&self.app.db_path(), logs.to_vec(), vec![], vec![], None)
    }

    fn scan(&self, logs: &[LogRecord]) -> usize {
        self.try_scan(logs).unwrap().inserted
    }

    fn keys(&self) -> Vec<String> {
        db::get_connection(&self.app.db_path())
            .unwrap()
            .prepare("SELECT unique_key FROM token_logs ORDER BY unique_key")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    fn input_total(&self) -> i64 {
        db::get_connection(&self.app.db_path())
            .unwrap()
            .query_row(
                "SELECT COALESCE(SUM(input_tokens), 0) FROM token_logs",
                [],
                |row| row.get(0),
            )
            .unwrap()
    }
}

impl Drop for Ledger {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn log(tool: &str, key: &str, timestamp: &str) -> LogRecord {
    LogRecord {
        tool: tool.to_string(),
        model: "model-a".to_string(),
        input_tokens: 100,
        output_tokens: 10,
        cached_tokens: 0,
        cache_write_tokens: 0,
        timestamp: timestamp.to_string(),
        session_id: "s1".to_string(),
        unique_key: key.to_string(),
        cost_usd: None,
        cumulative: false,
    }
}

fn session(input: i64, timestamp: &str) -> LogRecord {
    LogRecord {
        input_tokens: input,
        cumulative: true,
        ..log("hermes", "hermes_s1", timestamp)
    }
}

const TOOLS: [&str; 6] = [
    "claude",
    "codex",
    "gemini",
    "opencode",
    "antigravity",
    "minimax",
];

fn history() -> Vec<LogRecord> {
    TOOLS
        .iter()
        .flat_map(|tool| {
            [
                log(tool, &format!("{tool}-1-old"), "2026-11-30 23:59:59"),
                log(tool, &format!("{tool}-2-edge"), "2026-12-01 00:00:00"),
            ]
        })
        .collect()
}

#[test]
fn cleaned_rows_never_come_back_from_a_rescan_of_any_tool() {
    let ledger = Ledger::new();
    ledger.scan(&history());
    let preview = cleanup_preview_impl(&ledger.app, "2026-12-01").unwrap();
    assert_eq!(preview, json!({ "affected": 6, "total": 12 }));
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    let edge: Vec<String> = TOOLS.iter().map(|tool| format!("{tool}-2-edge")).collect();
    let mut expected = edge.clone();
    expected.sort();
    assert_eq!(ledger.keys(), expected);

    // An old session continues: its whole file is read again, twice.
    let mut continued = history();
    continued.push(log("claude", "claude-3-new", "2026-12-20 08:00:00"));
    assert_eq!(ledger.scan(&continued), 1);
    assert_eq!(ledger.scan(&continued), 0);
    expected.push("claude-3-new".to_string());
    expected.sort();
    assert_eq!(ledger.keys(), expected);

    // Cleaning again changes nothing more, and an earlier date brings nothing back.
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    cleanup_db_impl(&ledger.app, "2026-01-01".to_string()).unwrap();
    ledger.scan(&continued);
    assert_eq!(ledger.keys(), expected);
}

#[test]
fn cleaning_everything_with_a_future_date_keeps_new_usage() {
    let ledger = Ledger::new();
    let old = [
        log("claude", "a", "2025-01-01 00:00:00"),
        log("claude", "b", "2025-06-01 00:00:00"),
    ];
    ledger.scan(&old);
    let next_year = (chrono::Local::now() + chrono::Duration::days(365))
        .format("%Y-%m-%d")
        .to_string();
    assert_eq!(
        cleanup_preview_impl(&ledger.app, &next_year).unwrap(),
        json!({ "affected": 2, "total": 2 })
    );
    cleanup_db_impl(&ledger.app, next_year).unwrap();
    let soon = (chrono::Local::now() + chrono::Duration::seconds(5))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    let mut logs = old.to_vec();
    logs.push(log("claude", "c", &soon));
    ledger.scan(&logs);
    assert_eq!(ledger.keys(), ["c"]);
}

#[test]
fn a_cumulative_session_keeps_counting_new_usage_only() {
    let ledger = Ledger::new();
    ledger.scan(&[session(100, "2026-11-01 10:00:00")]);
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    assert_eq!(ledger.input_total(), 0);
    ledger.scan(&[session(100, "2026-11-01 10:00:00")]);
    assert_eq!(ledger.input_total(), 0);
    // It goes on after the clean-up: only the growth is new.
    ledger.scan(&[session(130, "2026-11-01 10:00:00")]);
    assert_eq!(ledger.input_total(), 30);

    // Its baseline is lost with a rebuilt database.
    db::get_connection(&ledger.app.db_path())
        .unwrap()
        .execute_batch("DELETE FROM token_logs; DELETE FROM scan_cumulative_state;")
        .unwrap();
    ledger.scan(&[session(130, "2026-11-01 10:00:00")]);
    assert_eq!(ledger.input_total(), 0);
    ledger.scan(&[session(150, "2026-11-01 10:00:00")]);
    assert_eq!(ledger.input_total(), 20);
}

#[test]
fn a_clean_up_killed_before_deleting_is_finished_by_repeating_it() {
    let ledger = Ledger::new();
    ledger.scan(&history());
    // The cutoff was saved; the process died before the delete committed.
    ledger_retention::clean_before(
        &ledger.app.db_path(),
        cleanup_date("2026-12-01").unwrap(),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(ledger.keys().len(), 12);
    ledger.scan(&history());
    assert_eq!(ledger.keys().len(), 12);
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    ledger.scan(&history());
    assert_eq!(ledger.keys().len(), 6);
}

#[test]
fn a_clean_up_that_cannot_write_changes_nothing() {
    let ledger = Ledger::new();
    ledger.scan(&history());
    let conn = db::get_connection(&ledger.app.db_path()).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER refuse BEFORE DELETE ON token_logs BEGIN SELECT RAISE(ABORT, 'disk'); END;",
    )
    .unwrap();
    assert!(cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).is_err());
    assert_eq!(ledger_retention::load(&ledger.app.db_path()).unwrap(), None);
    assert_eq!(ledger.keys().len(), 12);
}

#[test]
fn rows_an_older_version_brought_back_stay_until_cleaned_again() {
    let ledger = Ledger::new();
    ledger.scan(&history());
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    // A version that does not know the cutoff rescans everything.
    let retention = ledger.app.app_data_dir().join("ledger-retention-v1.json");
    let aside = ledger.root.join("aside");
    std::fs::rename(&retention, &aside).unwrap();
    ledger.scan(&history());
    std::fs::rename(&aside, &retention).unwrap();
    assert_eq!(ledger.keys().len(), 12);
    // Back on this version nothing is deleted behind the user's back, and one
    // more clean-up settles it.
    ledger.scan(&history());
    assert_eq!(ledger.keys().len(), 12);
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    ledger.scan(&history());
    assert_eq!(ledger.keys().len(), 6);
}

#[test]
fn an_unreadable_cutoff_stops_the_scan_instead_of_bringing_rows_back() {
    let ledger = Ledger::new();
    ledger.scan(&history());
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    std::fs::write(
        ledger.app.app_data_dir().join("ledger-retention-v1.json"),
        b"broken",
    )
    .unwrap();
    let error = ledger.try_scan(&history()).unwrap_err();
    assert!(error.to_string().contains("清理旧数据"), "{error}");
    assert_eq!(ledger.keys().len(), 6);
    cleanup_db_impl(&ledger.app, "2026-12-01".to_string()).unwrap();
    assert_eq!(ledger.scan(&history()), 0);
}

#[test]
fn only_real_dates_are_accepted() {
    let ledger = Ledger::new();
    for bad in ["", "2026-13-01", "2026-02-30", "2026-2-3", "12-01-2026"] {
        assert!(
            cleanup_db_impl(&ledger.app, bad.to_string()).is_err(),
            "{bad}"
        );
        assert!(cleanup_preview_impl(&ledger.app, bad).is_err(), "{bad}");
    }
}
