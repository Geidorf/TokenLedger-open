//! `scanner::tests` 的 model_discovery 分片（原 `scanner/tests.rs` 里的 `scanner_model_discovery_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;

fn log(tool: &str, model: &str, unique_key: &str) -> LogRecord {
    LogRecord {
        tool: tool.to_string(),
        model: model.to_string(),
        input_tokens: 1,
        output_tokens: 1,
        cached_tokens: 0,
        cache_write_tokens: 0,
        timestamp: "2026-07-10 10:00:00".to_string(),
        session_id: "session".to_string(),
        unique_key: unique_key.to_string(),
        cost_usd: None,
        cumulative: false,
    }
}

#[test]
fn filters_modes_placeholders_and_malformed_model_values() {
    assert_eq!(
        model_discovery_key(" GPT-6.0-Preview "),
        Some("gpt-6.0-preview".to_string())
    );
    assert_eq!(model_discovery_key("auto"), None);
    assert_eq!(model_discovery_key("auto-pro"), None);
    assert_eq!(model_discovery_key("computer-auto"), None);
    assert_eq!(model_discovery_key("codex-agent"), None);
    assert_eq!(model_discovery_key("not a model id"), None);
    assert_eq!(model_discovery_key(&"x".repeat(97)), None);
}

#[test]
fn records_each_tool_model_pair_once_and_reports_new_model_once() {
    let mut conn = Connection::open_in_memory().expect("open memory db");
    conn.execute_batch(
        "CREATE TABLE discovered_models (
            tool TEXT NOT NULL,
            model_key TEXT NOT NULL,
            model TEXT NOT NULL,
            first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
            last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (tool, model_key)
        );",
    )
    .expect("create discovery table");
    let logs = vec![
        log("codex", "GPT-6.0-Preview", "1"),
        log("codex", "gpt-6.0-preview", "2"),
        log("trae", "gpt-6.0-preview", "3"),
        log("workbuddy", "auto", "4"),
    ];

    let tx = conn.transaction().expect("start transaction");
    let first = record_discovered_models(&tx, &logs).expect("record discoveries");
    tx.commit().expect("commit discoveries");
    assert_eq!(first, vec!["gpt-6.0-preview"]);

    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM discovered_models", [], |row| {
            row.get(0)
        })
        .expect("count discoveries");
    assert_eq!(count, 2, "the same model may be observed by two tools");

    let tx = conn.transaction().expect("start repeat transaction");
    let repeated = record_discovered_models(&tx, &logs).expect("repeat discoveries");
    tx.commit().expect("commit repeat");
    assert!(repeated.is_empty());
}
