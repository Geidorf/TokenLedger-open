//! `scanner::tests` 的 reasonix 分片（原 `scanner/tests.rs` 里的 `scanner_reasonix_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use crate::ledger_identity::{clean_model_name, reasonix_root_session_id};
use std::fs;

fn write_json(path: &Path, value: &serde_json::Value) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, serde_json::to_string_pretty(value).unwrap()).unwrap();
}

/// Real-world classic meta snapshot (desktop-202605271533-1, sanitized).
fn legacy_meta() -> serde_json::Value {
    serde_json::json!({
        "workspace": "/Users/demo/Documents/Projects/sample-workspace",
        "summary": "analysis task",
        "totalCostUsd": 2.2658253900000003,
        "cacheHitTokens": 0,
        "cacheMissTokens": 5134948,
        "totalCompletionTokens": 36923,
        "lastPromptTokens": 111502
    })
}

/// Real-world telemetry `usage` snapshot (sanitized).
fn telemetry_usage() -> serde_json::Value {
    serde_json::json!({
        "version": 2,
        "usage": {
            "promptTokens": 1078239,
            "completionTokens": 25660,
            "totalTokens": 1103899,
            "cacheHitTokens": 1007104,
            "cacheMissTokens": 71135,
            "requestCount": 12,
            "sessionCost": 0.22589363999999992,
            "sessionCurrency": "\u{00a5}",
            "sessionCostUsd": 0.22589363999999992,
            "sources": {
                "executor": { "promptTokens": 1, "completionTokens": 1 },
                "planner": { "promptTokens": 1, "completionTokens": 1 }
            }
        }
    })
}

fn scan_fixture(root: &Path, logs: &mut Vec<LogRecord>) -> usize {
    let bases = vec![root.join(".reasonix")];
    let roots = reasonix_session_roots(&bases);
    scan_reasonix_from(&roots, &bases, logs)
}

#[test]
fn reasonix_legacy_meta_and_new_telemetry_are_both_scanned() {
    let root = temp_root("reasonix");
    let sessions = root.join(".reasonix/sessions");
    fs::create_dir_all(&sessions).unwrap();
    write_json(
        &sessions.join("desktop-202605271533-1.meta.json"),
        &legacy_meta(),
    );
    // Zero-token classic meta must be skipped (old imports have no usage).
    write_json(
        &sessions.join("claude-imported-empty.meta.json"),
        &serde_json::json!({ "workspace": "/tmp", "summary": "no usage" }),
    );
    // Newer per-workspace telemetry layout.
    let ws_sessions = root.join(".reasonix/projects/-Users-demo-Documents-Projects-Test/sessions");
    fs::create_dir_all(&ws_sessions).unwrap();
    write_json(
        &ws_sessions.join("20260802-141107.449320000-session.jsonl.telemetry.json"),
        &telemetry_usage(),
    );
    // The `.jsonl.meta` sidecar carries the real model and the RFC 3339
    // UTC session start; both must win over config defaults and the
    // session-id stamp.
    write_json(
        &ws_sessions.join("20260802-141107.449320000-session.jsonl.meta"),
        &serde_json::json!({
            "model": "BC_CLAUD/deepseek-v4-flash",
            "created_at": "2026-08-02T14:11:07.449320000Z",
            "workspace_root": "/Users/demo/Documents/Projects/Test",
            "turns": 4
        }),
    );
    // config.json supplies the fallback model.
    write_json(
        &root.join(".reasonix/config.json"),
        &serde_json::json!({ "model": "deepseek-v4-pro" }),
    );

    let mut logs = Vec::new();
    let count = scan_fixture(&root, &mut logs);
    assert_eq!(count, 2, "zero-token meta must be skipped");
    assert_eq!(logs.len(), 2);

    let legacy = logs
        .iter()
        .find(|r| r.session_id == "desktop-202605271533-1")
        .expect("legacy meta scanned");
    assert_eq!(legacy.tool, "reasonix");
    // Classic meta.json files have no `model`/`created_at` sidecar
    // fields, so the config.json default applies and the id stamp is
    // interpreted as UTC and converted to local time.
    assert_eq!(legacy.model, "deepseek-v4-pro");
    assert_eq!(legacy.input_tokens, 5134948);
    assert_eq!(legacy.output_tokens, 36923);
    assert_eq!(legacy.cached_tokens, 0);
    assert_eq!(legacy.cost_usd, Some(2.2658253900000003));
    assert_eq!(legacy.unique_key, "reasonix_desktop-202605271533-1");
    let legacy_utc = chrono::NaiveDate::from_ymd_opt(2026, 5, 27)
        .unwrap()
        .and_hms_opt(15, 33, 0)
        .unwrap();
    assert_eq!(
        legacy.timestamp,
        Local
            .from_utc_datetime(&legacy_utc)
            .format("%Y-%m-%d %H:%M:%S")
            .to_string()
    );
    assert!(legacy.cumulative);

    let telemetry = logs
        .iter()
        .find(|r| r.session_id == "20260802-141107.449320000-session")
        .expect("telemetry scanned");
    assert_eq!(telemetry.input_tokens, 71135);
    assert_eq!(telemetry.output_tokens, 25660);
    assert_eq!(telemetry.cached_tokens, 1007104);
    assert_eq!(telemetry.cost_usd, Some(0.22589363999999992));
    assert_eq!(
        telemetry.unique_key,
        "reasonix_20260802-141107.449320000-session"
    );
    // Sidecar model and created_at (UTC) win over defaults and the
    // session-id stamp (with provider prefix cleaned).
    assert_eq!(telemetry.model, "deepseek-v4-flash");
    let telemetry_utc = chrono::NaiveDate::from_ymd_opt(2026, 8, 2)
        .unwrap()
        .and_hms_opt(14, 11, 7)
        .unwrap();
    assert_eq!(
        telemetry.timestamp,
        Local
            .from_utc_datetime(&telemetry_utc)
            .format("%Y-%m-%d %H:%M:%S")
            .to_string()
    );

    fs::remove_dir_all(&root).ok();
}

#[test]
fn reasonix_relay_usage_recovers_prompt_tokens_and_leaves_cost_repriceable() {
    let root = temp_root("reasonix");
    let ws_sessions = root.join(".reasonix/projects/e--relay/sessions");
    fs::create_dir_all(&ws_sessions).unwrap();
    // Real shape from a relay provider configured without prices: the
    // cache breakdown does not add up to `promptTokens` and the session
    // cost stays at 0 while tokens keep growing.
    write_json(
        &ws_sessions.join("20260803-075127.108092400-session.jsonl.telemetry.json"),
        &serde_json::json!({
            "version": 2,
            "usage": {
                "promptTokens": 367156,
                "completionTokens": 7427,
                "cacheHitTokens": 305024,
                "cacheMissTokens": 46349,
                "sessionCostUsd": 0.0
            }
        }),
    );
    write_json(
        &ws_sessions.join("20260803-075127.108092400-session.jsonl.meta"),
        &serde_json::json!({
            "model": "bcnw/deepseek-v4-flash",
            "created_at": "2026-08-03T07:51:27.1086147Z",
            "updated_at": "2026-08-03T09:22:57.2259201Z"
        }),
    );

    let mut logs = Vec::new();
    assert_eq!(scan_fixture(&root, &mut logs), 1);
    let record = &logs[0];
    // 367156 - 305024 = 62132 uncached prompt tokens; `cacheMissTokens`
    // alone would have dropped 15783 of them.
    assert_eq!(record.input_tokens, 62132);
    assert_eq!(record.cached_tokens, 305024);
    assert_eq!(record.output_tokens, 7427);
    assert_eq!(
        record.cost_usd, None,
        "a zero source cost must stay repriceable, not pin the row at $0"
    );
    // `updated_at` is when the session stopped spending; `created_at` can
    // be days earlier.
    let updated_utc = chrono::NaiveDate::from_ymd_opt(2026, 8, 3)
        .unwrap()
        .and_hms_opt(9, 22, 57)
        .unwrap();
    assert_eq!(
        record.timestamp,
        Local
            .from_utc_datetime(&updated_utc)
            .format("%Y-%m-%d %H:%M:%S")
            .to_string()
    );

    fs::remove_dir_all(&root).ok();
}

#[test]
fn reasonix_recovery_forks_collapse_into_one_root_session() {
    let root = temp_root("reasonix");
    let ws_sessions = root.join(".reasonix/projects/e--forked/sessions");
    fs::create_dir_all(&ws_sessions).unwrap();
    let base = "20260806-033150.212737500-deepseek-deepseek-v4-pro";
    // Each fork's telemetry re-reports its ancestors' counters, so the
    // family total is the deepest fork, not the sum of all three.
    for (id, miss, completion, hit) in [
        (base.to_string(), 120280, 8832, 1193728),
        (
            format!("{base}-recovery-c1d49fa41c445687"),
            144497,
            12672,
            1279744,
        ),
        (
            format!("{base}-7b8579ec21a9-recovery-2fc94e3b0d68012c"),
            490546,
            48159,
            7947776,
        ),
    ] {
        write_json(
            &ws_sessions.join(format!("{id}.jsonl.telemetry.json")),
            &serde_json::json!({
                "usage": {
                    "cacheMissTokens": miss,
                    "completionTokens": completion,
                    "cacheHitTokens": hit,
                    "sessionCostUsd": 0.5
                }
            }),
        );
        write_json(
            &ws_sessions.join(format!("{id}.jsonl.meta")),
            &serde_json::json!({
                "model": "deepseek/deepseek-v4-flash",
                "created_at": "2026-08-06T03:31:50.2137607Z"
            }),
        );
    }

    let mut logs = Vec::new();
    assert_eq!(scan_fixture(&root, &mut logs), 1, "one row per family");
    let record = &logs[0];
    assert_eq!(record.session_id, base);
    assert_eq!(record.unique_key, format!("reasonix_{base}"));
    assert_eq!(record.input_tokens, 490546);
    assert_eq!(record.output_tokens, 48159);
    assert_eq!(record.cached_tokens, 7947776);

    fs::remove_dir_all(&root).ok();
}

#[test]
fn reasonix_root_session_id_strips_recovery_chains() {
    assert_eq!(
        reasonix_root_session_id(
            "20260806-033150.212737500-deepseek-deepseek-v4-pro-7b8579ec21a9-recovery-2fc94e3b0d68012c"
        ),
        "20260806-033150.212737500-deepseek-deepseek-v4-pro"
    );
    assert_eq!(
        reasonix_root_session_id(
            "20260802-075036.841025100-BC_CLAUD-claude-opus-4-8-6f11957dd281-e3476c10f3ff-recovery-42458f4fb1d679ca"
        ),
        "20260802-075036.841025100-BC_CLAUD-claude-opus-4-8"
    );
    assert_eq!(
        reasonix_root_session_id(
            "20260616-021205.767861700-deepseek-v4-flash + planner claude-opus-4-8-recovery-6ab3ab1f0a8b3828"
        ),
        "20260616-021205.767861700-deepseek-v4-flash + planner claude-opus-4-8"
    );
    // Sessions that never crashed keep their id verbatim.
    assert_eq!(
        reasonix_root_session_id("desktop-202605271533-1"),
        "desktop-202605271533-1"
    );
}

#[test]
fn reasonix_default_model_prefers_config_toml() {
    let root = temp_root("reasonix");
    let base = root.join(".reasonix");
    fs::create_dir_all(&base).unwrap();
    // A stale pre-TOML config.json must not win over the current one.
    write_json(
        &base.join("config.json"),
        &serde_json::json!({ "model": "deepseek-v4-pro" }),
    );
    fs::write(
        base.join("config.toml"),
        concat!(
            "# default_model = \"commented-out\"\n",
            "config_version = 5\n",
            "default_model = \"deepseek/deepseek-v4-flash\"   # session default\n",
            "\n",
            "[[providers]]\n",
            "default_model = \"provider-scoped\"\n",
        ),
    )
    .unwrap();

    assert_eq!(
        reasonix_default_model(std::slice::from_ref(&base)),
        "deepseek-v4-flash"
    );
    assert_eq!(reasonix_toml_default_model("no keys here"), None);

    fs::remove_dir_all(&root).ok();
}

#[test]
fn reasonix_cumulative_reset_rebaselines_instead_of_swallowing_tokens() {
    let root = temp_root("reasonix");
    let db_path = root.join("reasonix-reset.db");
    crate::db::init_db(&db_path).unwrap();
    let sessions = root.join(".reasonix/sessions");
    fs::create_dir_all(&sessions).unwrap();
    let meta_path = sessions.join("desktop-202606011200-1.meta.json");

    let snapshot = |miss: i64, completion: i64| {
        serde_json::json!({
            "cacheHitTokens": 0,
            "cacheMissTokens": miss,
            "totalCompletionTokens": completion
        })
    };
    let scan_once = |logs: &mut Vec<LogRecord>| {
        let count = scan_fixture(&root, logs);
        assert_eq!(count, 1);
    };

    write_json(&meta_path, &snapshot(1000, 100));
    let mut logs = Vec::new();
    scan_once(&mut logs);
    persist_scan_batch(&db_path, logs, Vec::new(), Vec::new(), None).unwrap();

    // The source restarts its counters (session id reuse / repaired
    // state). No row is invented for the shrink itself...
    write_json(&meta_path, &snapshot(200, 20));
    let mut logs = Vec::new();
    scan_once(&mut logs);
    let outcome = persist_scan_batch(&db_path, logs, Vec::new(), Vec::new(), None).unwrap();
    assert_eq!(outcome.inserted, 0, "a shrink must not invent a row");

    // ...but the next real growth is measured from the new baseline
    // instead of being swallowed until it passes the old high-water mark.
    write_json(&meta_path, &snapshot(500, 60));
    let mut logs = Vec::new();
    scan_once(&mut logs);
    let outcome = persist_scan_batch(&db_path, logs, Vec::new(), Vec::new(), None).unwrap();
    assert_eq!(outcome.inserted, 1, "growth after a reset is recorded");

    let conn = crate::db::get_connection(&db_path).unwrap();
    let (sum_in, sum_out): (i64, i64) = conn
        .query_row(
            "SELECT SUM(input_tokens), SUM(output_tokens)
             FROM token_logs WHERE tool = 'reasonix'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(sum_in, 1300, "1000 before the reset + 300 after");
    assert_eq!(sum_out, 140);

    drop(conn);
    fs::remove_dir_all(&root).ok();
}

#[test]
fn reasonix_timestamp_from_session_id_variants() {
    // The id embeds a UTC wall-clock stamp; the parser returns the raw
    // UTC NaiveDateTime and the caller converts to local time.
    let utc = |y, mo, d, h, mi, s| {
        chrono::NaiveDate::from_ymd_opt(y, mo, d)
            .unwrap()
            .and_hms_opt(h, mi, s)
            .unwrap()
    };
    assert_eq!(
        reasonix_timestamp_from_session_id("desktop-202605271533-1"),
        Some(utc(2026, 5, 27, 15, 33, 0))
    );
    assert_eq!(
        reasonix_timestamp_from_session_id("subagent-sub-6-202605271537"),
        Some(utc(2026, 5, 27, 15, 37, 0))
    );
    assert_eq!(
        reasonix_timestamp_from_session_id(
            "20260603-165101.114909000-deepseek-v4-flash + planner deepseek-v4-pro"
        ),
        Some(utc(2026, 6, 3, 16, 51, 1))
    );
    assert_eq!(
        reasonix_timestamp_from_session_id("20260802-141107.449320000-session"),
        Some(utc(2026, 8, 2, 14, 11, 7))
    );
    assert_eq!(
        reasonix_timestamp_from_session_id("claude-imported-without-stamp"),
        None
    );
}

#[test]
fn reasonix_cumulative_delta_persists_increments() {
    let root = temp_root("reasonix");
    let db_path = root.join("reasonix-test.db");
    crate::db::init_db(&db_path).unwrap();

    let sessions = root.join(".reasonix/sessions");
    fs::create_dir_all(&sessions).unwrap();
    let meta_path = sessions.join("desktop-202606011200-1.meta.json");

    // Snapshot A: first scan writes the full row.
    write_json(
        &meta_path,
        &serde_json::json!({
            "totalCostUsd": 1.0,
            "cacheHitTokens": 50,
            "cacheMissTokens": 1000,
            "totalCompletionTokens": 100
        }),
    );
    let mut logs = Vec::new();
    assert_eq!(scan_fixture(&root, &mut logs), 1);
    let outcome = persist_scan_batch(&db_path, logs, Vec::new(), Vec::new(), None).unwrap();
    assert_eq!(outcome.inserted, 1);

    // Snapshot B: grown in place, only the delta row is stored.
    write_json(
        &meta_path,
        &serde_json::json!({
            "totalCostUsd": 1.5,
            "cacheHitTokens": 200,
            "cacheMissTokens": 1500,
            "totalCompletionTokens": 250
        }),
    );
    let mut logs = Vec::new();
    assert_eq!(scan_fixture(&root, &mut logs), 1);
    let outcome = persist_scan_batch(&db_path, logs, Vec::new(), Vec::new(), None).unwrap();
    assert_eq!(outcome.inserted, 1, "second scan stores only the delta");

    let conn = crate::db::get_connection(&db_path).unwrap();
    let (rows, sum_in, sum_out, sum_cached) = conn
        .query_row(
            "SELECT COUNT(*), SUM(input_tokens), SUM(output_tokens), SUM(cached_tokens)
             FROM token_logs WHERE tool = 'reasonix'",
            [],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            },
        )
        .unwrap();
    assert_eq!(rows, 2, "full row + one delta row");
    assert_eq!(sum_in, 1500);
    assert_eq!(sum_out, 250);
    assert_eq!(sum_cached, 200);

    fs::remove_dir_all(&root).ok();
}

#[test]
fn cleans_custom_proxy_and_provider_prefixes() {
    assert_eq!(
        clean_model_name("minimax-cn-anthropic/MiniMax-M3"),
        "MiniMax-M3"
    );
    assert_eq!(
        clean_model_name("BC_CLAUD/deepseek-v4-flash"),
        "deepseek-v4-flash"
    );
    assert_eq!(
        clean_model_name("openrouter/anthropic/claude-3.5-sonnet"),
        "claude-3.5-sonnet"
    );
    assert_eq!(clean_model_name("models/gemini-1.5-pro"), "gemini-1.5-pro");
    assert_eq!(clean_model_name("gpt-4o"), "gpt-4o");
    assert_eq!(clean_model_name("  proxy/provider/my-model  "), "my-model");
    assert_eq!(clean_model_name(""), "");
}
