//! `scanner::tests` 的 deepseekgui 分片（原 `scanner/tests.rs` 里的 `scanner_deepseekgui_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use std::fs::{self, File};
use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

fn create_test_thread() -> (PathBuf, PathBuf) {
    let now_nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let test_dir = std::env::temp_dir().join(format!("tokenledger_test_{}", now_nanos));
    let threads_dir = test_dir.join("threads");
    let thread_dir = threads_dir.join("thr_test_session");
    fs::create_dir_all(&thread_dir).unwrap();
    (test_dir, thread_dir)
}

fn write_event(file: &mut File, event: Value) {
    writeln!(file, "{}", event).unwrap();
}

#[test]
fn test_scan_deepseekgui_parsing() {
    let (test_dir, thread_dir) = create_test_thread();
    let threads_dir = test_dir.join("threads");

    let events_path = thread_dir.join("events.jsonl");
    let mut file = File::create(&events_path).unwrap();

    let line1 = serde_json::json!({
        "seq": 42,
        "timestamp": "2026-06-09T11:39:18.575Z",
        "threadId": "thr_test_session",
        "kind": "usage",
        "model": "deepseek-v4-pro",
        "usage": {
            "promptTokens": 1000,
            "completionTokens": 200,
            "cacheMissTokens": 700,
            "cacheHitTokens": 300
        }
    });
    write_event(&mut file, line1);

    let line2 = serde_json::json!({
        "seq": 43,
        "timestamp": "2026-06-09T11:40:00.000Z",
        "threadId": "thr_test_session",
        "kind": "not_usage",
        "model": "deepseek-v4-pro"
    });
    write_event(&mut file, line2);

    let mut logs = Vec::new();
    let count = scan_deepseekgui_dir(&threads_dir, &mut logs);

    assert_eq!(count, 1);
    assert_eq!(logs.len(), 1);

    let record = &logs[0];
    assert_eq!(record.tool, "deepseek");
    assert_eq!(record.model, "deepseek-v4-pro");
    assert_eq!(record.input_tokens, 700);
    assert_eq!(record.output_tokens, 200);
    assert_eq!(record.cached_tokens, 300);
    assert_eq!(record.session_id, "thr_test_session");
    assert_eq!(record.unique_key, "deepseekgui_thr_test_session_42");

    fs::remove_dir_all(&test_dir).ok();
}

#[test]
fn test_scan_deepseekgui_cumulative_usage_becomes_incremental_records() {
    let (test_dir, thread_dir) = create_test_thread();
    let threads_dir = test_dir.join("threads");
    let events_path = thread_dir.join("events.jsonl");
    let mut file = File::create(&events_path).unwrap();

    write_event(
        &mut file,
        serde_json::json!({
            "seq": 10,
            "timestamp": "2026-06-09T11:39:18.575Z",
            "threadId": "thr_test_session",
            "turnId": "turn_cumulative",
            "kind": "usage",
            "model": "deepseek-v4-pro",
            "usage": {
                "promptTokens": 1000,
                "completionTokens": 100,
                "cacheHitTokens": 900,
                "cacheMissTokens": 100,
                "totalTokens": 1100
            }
        }),
    );
    write_event(
        &mut file,
        serde_json::json!({
            "seq": 11,
            "timestamp": "2026-06-09T11:39:20.575Z",
            "threadId": "thr_test_session",
            "turnId": "turn_cumulative",
            "kind": "usage",
            "model": "deepseek-v4-pro",
            "usage": {
                "promptTokens": 1500,
                "completionTokens": 250,
                "cacheHitTokens": 1200,
                "cacheMissTokens": 300,
                "totalTokens": 1750
            }
        }),
    );

    let mut logs = Vec::new();
    let count = scan_deepseekgui_dir(&threads_dir, &mut logs);

    assert_eq!(count, 2);
    assert_eq!(logs.len(), 2);
    assert_eq!(logs[0].input_tokens, 100);
    assert_eq!(logs[0].output_tokens, 100);
    assert_eq!(logs[0].cached_tokens, 900);
    assert_eq!(logs[1].input_tokens, 200);
    assert_eq!(logs[1].output_tokens, 150);
    assert_eq!(logs[1].cached_tokens, 300);

    let total_tokens: i64 = logs
        .iter()
        .map(|record| record.input_tokens + record.output_tokens + record.cached_tokens)
        .sum();
    assert_eq!(total_tokens, 1750);
    assert_eq!(logs[1].unique_key, "deepseekgui_thr_test_session_11");

    fs::remove_dir_all(&test_dir).ok();
}

#[test]
fn test_scan_deepseekgui_derives_cache_miss_when_missing() {
    let (test_dir, thread_dir) = create_test_thread();
    let threads_dir = test_dir.join("threads");
    let events_path = thread_dir.join("events.jsonl");
    let mut file = File::create(&events_path).unwrap();

    write_event(
        &mut file,
        serde_json::json!({
            "seq": 20,
            "timestamp": "2026-06-09T11:39:18.575Z",
            "threadId": "thr_test_session",
            "turnId": "turn_missing_miss",
            "kind": "usage",
            "model": "deepseek-v4-pro",
            "usage": {
                "promptTokens": 1000,
                "completionTokens": 200,
                "cacheHitTokens": 300
            }
        }),
    );

    let mut logs = Vec::new();
    let count = scan_deepseekgui_dir(&threads_dir, &mut logs);

    assert_eq!(count, 1);
    assert_eq!(logs[0].input_tokens, 700);
    assert_eq!(logs[0].output_tokens, 200);
    assert_eq!(logs[0].cached_tokens, 300);

    fs::remove_dir_all(&test_dir).ok();
}

#[test]
fn test_scan_deepseekgui_missing_turn_id_does_not_delta_across_events() {
    let (test_dir, thread_dir) = create_test_thread();
    let threads_dir = test_dir.join("threads");
    let events_path = thread_dir.join("events.jsonl");
    let mut file = File::create(&events_path).unwrap();

    write_event(
        &mut file,
        serde_json::json!({
            "seq": 30,
            "timestamp": "2026-06-09T11:39:18.575Z",
            "threadId": "thr_test_session",
            "kind": "usage",
            "model": "deepseek-v4-pro",
            "usage": {
                "promptTokens": 1000,
                "completionTokens": 100,
                "cacheHitTokens": 900,
                "cacheMissTokens": 100
            }
        }),
    );
    write_event(
        &mut file,
        serde_json::json!({
            "seq": 31,
            "timestamp": "2026-06-09T11:39:20.575Z",
            "threadId": "thr_test_session",
            "kind": "usage",
            "model": "deepseek-v4-pro",
            "usage": {
                "promptTokens": 1500,
                "completionTokens": 250,
                "cacheHitTokens": 1200,
                "cacheMissTokens": 300
            }
        }),
    );

    let mut logs = Vec::new();
    let count = scan_deepseekgui_dir(&threads_dir, &mut logs);

    assert_eq!(count, 2);
    assert_eq!(logs[0].input_tokens, 100);
    assert_eq!(logs[0].output_tokens, 100);
    assert_eq!(logs[0].cached_tokens, 900);
    assert_eq!(logs[1].input_tokens, 300);
    assert_eq!(logs[1].output_tokens, 250);
    assert_eq!(logs[1].cached_tokens, 1200);

    fs::remove_dir_all(&test_dir).ok();
}

#[test]
fn test_scan_deepseekgui_counter_reset_uses_current_snapshot() {
    let (test_dir, thread_dir) = create_test_thread();
    let threads_dir = test_dir.join("threads");
    let events_path = thread_dir.join("events.jsonl");
    let mut file = File::create(&events_path).unwrap();

    write_event(
        &mut file,
        serde_json::json!({
            "seq": 40,
            "timestamp": "2026-06-09T11:39:18.575Z",
            "threadId": "thr_test_session",
            "turnId": "turn_reset",
            "kind": "usage",
            "model": "deepseek-v4-pro",
            "usage": {
                "promptTokens": 1000,
                "completionTokens": 100,
                "cacheHitTokens": 800,
                "cacheMissTokens": 200
            }
        }),
    );
    write_event(
        &mut file,
        serde_json::json!({
            "seq": 41,
            "timestamp": "2026-06-09T11:39:20.575Z",
            "threadId": "thr_test_session",
            "turnId": "turn_reset",
            "kind": "usage",
            "model": "deepseek-v4-pro",
            "usage": {
                "promptTokens": 500,
                "completionTokens": 50,
                "cacheHitTokens": 400,
                "cacheMissTokens": 100
            }
        }),
    );

    let mut logs = Vec::new();
    let count = scan_deepseekgui_dir(&threads_dir, &mut logs);

    assert_eq!(count, 2);
    assert_eq!(logs[1].input_tokens, 100);
    assert_eq!(logs[1].output_tokens, 50);
    assert_eq!(logs[1].cached_tokens, 400);

    fs::remove_dir_all(&test_dir).ok();
}
