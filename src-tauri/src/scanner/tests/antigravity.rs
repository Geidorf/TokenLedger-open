//! `scanner::tests` 的 antigravity 分片（原 `scanner/tests.rs` 里的 `antigravity_usage_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use crate::scanner::antigravity::*;
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};
static SEQUENCE: AtomicUsize = AtomicUsize::new(0);

struct Fixture {
    root: PathBuf,
    db: PathBuf,
    roots: Vec<(PathBuf, bool)>,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "tokenledger_antigravity_{}_{}",
            std::process::id(),
            SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&root).unwrap();
        let db = root.join("isolated.db");
        crate::db::init_test_db(&db).unwrap();
        let roots = vec![(root.join("app"), false), (root.join("cli"), true)];
        Self { root, db, roots }
    }
    fn write(&self, root: usize, session: &str, rows: &[Value]) -> PathBuf {
        let path = self.roots[root]
            .0
            .join(session)
            .join(".system_generated/logs/transcript.jsonl");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let text = rows
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n")
            + "\n";
        fs::write(&path, text).unwrap();
        path
    }
    fn batch(&self) -> AntigravityScanBatch {
        let conn = crate::db::get_connection(&self.db).unwrap();
        let checkpoints =
            crate::db::load_scan_checkpoints(&conn, ANTIGRAVITY_CHECKPOINT_SOURCE_KIND).unwrap();
        scan_antigravity_roots_checkpointed(&self.roots, &checkpoints)
    }
    fn persist(&self, batch: AntigravityScanBatch) -> rusqlite::Result<ScanOutcome> {
        persist_scan_batch_with_antigravity(
            &self.db,
            batch.logs,
            batch.checkpoints,
            Vec::new(),
            None,
            &batch.provenance,
        )
    }
    fn stored(&self) -> (i64, i64, i64, String, bool, i64, i64) {
        let conn = crate::db::get_connection(&self.db).unwrap();
        conn.query_row("SELECT input_tokens,output_tokens,cached_tokens,usage_provenance,cache_write_known,sync_revision,sync_status FROM token_logs WHERE tool='antigravity'", [], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?))).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}
fn row(step: i64, input: i64, output: i64, read: i64) -> Value {
    json!({"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","step_index":step,
        "created_at":"2026-10-08T00:00:00Z","input_tokens":input,"output_tokens":output,"cache_read_tokens":read,
        "thinking":"This body is not another token counter.","content":"answer"})
}
fn legacy(step: i64) -> Value {
    json!({"source":"MODEL","type":"PLANNER_RESPONSE","step_index":step,
        "created_at":"2026-10-08T00:00:00Z","content":"legacy estimate"})
}
fn selection(label: &str) -> Value {
    json!({"source":"USER_EXPLICIT","type":"USER_INPUT","content":format!("<USER_SETTINGS_CHANGE>The user changed setting Model Selection from Auto to {label}.</USER_SETTINGS_CHANGE>")})
}

#[test]
fn antigravity_top_level_usage_keeps_input_and_thinking_and_unknown_writes() {
    let f = Fixture::new();
    f.write(
        1,
        "session-a",
        &[
            selection("Gemini 3.8 Flash (High)"),
            row(1, 5800, 144, 15315),
            row(2, 0, 0, 0),
        ],
    );
    let batch = f.batch();
    assert_eq!(batch.logs.len(), 2);
    let first = &batch.logs[0];
    assert_eq!(
        (first.input_tokens, first.output_tokens, first.cached_tokens),
        (5800, 144, 15315)
    );
    assert_eq!(first.model, "gemini-3-8-flash");
    assert!(batch.provenance.values().all(|p| !p.cache_write_known));
    assert!(model_discovery_key("antigravity-unknown").is_none());
    assert_eq!(f.persist(batch).unwrap().inserted, 2);
    assert!(f.batch().logs.is_empty());
}

#[test]
fn antigravity_partial_or_invalid_usage_never_becomes_an_estimate() {
    let f = Fixture::new();
    let mut invalid = Vec::new();
    for key in ["input_tokens", "output_tokens", "cache_read_tokens"] {
        for value in [
            Value::Null,
            json!(-1),
            json!(1.5),
            json!("1"),
            json!(9_007_199_254_740_992_i64),
        ] {
            let mut r = row(1, 1, 2, 3);
            r[key] = value;
            invalid.push(r);
        }
        let mut r = row(1, 1, 2, 3);
        r.as_object_mut().unwrap().remove(key);
        invalid.push(r);
    }
    let mut running = row(1, 1, 2, 3);
    running["status"] = json!("RUNNING");
    invalid.push(running);
    let mut bad_time = row(1, 1, 2, 3);
    bad_time["created_at"] = json!("bad");
    invalid.push(bad_time);
    let mut bad_step = row(1, 1, 2, 3);
    bad_step["step_index"] = json!("1");
    invalid.push(bad_step);
    let mut new_without_usage = legacy(1);
    new_without_usage["status"] = json!("DONE");
    invalid.push(new_without_usage);
    f.write(0, "session-a", &invalid);
    let batch = f.batch();
    assert!(batch.logs.is_empty());
    assert!(batch.checkpoints.is_empty());
    f.write(1, "session-b", &[legacy(1)]);
    assert!(f.batch().logs.is_empty());
}

#[test]
fn antigravity_dual_roots_prefer_reported_and_conflicts_defer_whole_group() {
    let f = Fixture::new();
    f.write(0, "session-a", &[legacy(1)]);
    f.write(1, "session-a", &[row(1, 3, 2, 0)]);
    let first = f.batch();
    assert_eq!(first.logs.len(), 1);
    assert_eq!(first.logs[0].input_tokens, 3);
    let mut reverse = f.roots.clone();
    reverse.reverse();
    let second = scan_antigravity_roots_checkpointed(&reverse, &HashMap::new());
    assert_eq!(second.logs[0].input_tokens, 3);
    assert_eq!(f.persist(first).unwrap().inserted, 1);
    // The current CLI checkpoint cannot hide its higher-priority row when an App copy changes.
    f.write(0, "session-a", &[legacy(1), legacy(2)]);
    let changed = f.batch();
    assert_eq!(
        changed
            .logs
            .iter()
            .find(|r| r.unique_key.ends_with("_1"))
            .unwrap()
            .input_tokens,
        3
    );
    f.write(0, "session-a", &[row(1, 4, 2, 0)]);
    let conflict = f.batch();
    assert!(conflict.logs.is_empty());
    assert!(conflict.checkpoints.is_empty());
    assert_eq!(f.stored().0, 3);
}

#[test]
fn antigravity_reported_survives_reopen_source_loss_and_accepts_decreases() {
    let f = Fixture::new();
    f.write(1, "session-a", &[row(1, 5800, 144, 15315)]);
    f.persist(f.batch()).unwrap();
    let old = f.stored();
    fs::remove_file(
        f.roots[1]
            .0
            .join("session-a/.system_generated/logs/transcript.jsonl"),
    )
    .unwrap();
    f.write(0, "session-a", &[legacy(1)]);
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 0);
    assert_eq!(f.stored(), old);
    f.write(1, "session-a", &[row(1, 10, 1, 0)]);
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 1);
    let corrected = f.stored();
    assert_eq!(corrected.0, 10);
    assert_eq!(corrected.5, old.5 + 1);
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 0);
    assert_eq!(f.stored(), corrected);
}

#[test]
fn antigravity_bad_tail_keeps_good_rows_but_not_checkpoints_and_retries() {
    let f = Fixture::new();
    let path = f.write(1, "session-a", &[row(1, 3, 2, 0)]);
    let mut text = fs::read_to_string(&path).unwrap();
    text.push_str("{\"source\":");
    fs::write(&path, text).unwrap();
    let first = f.batch();
    assert_eq!(first.logs.len(), 1);
    assert!(first.checkpoints.is_empty());
    f.persist(first).unwrap();
    f.write(1, "session-a", &[row(1, 3, 2, 0), row(2, 4, 3, 0)]);
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 1);
    assert!(f.batch().logs.is_empty());
}

#[test]
fn antigravity_metadata_only_update_revises_once_and_batch_failure_rolls_back() {
    let f = Fixture::new();
    f.write(1, "session-a", &[row(1, 3, 2, 0)]);
    f.persist(f.batch()).unwrap();
    let before = f.stored();
    let mut explicit = row(1, 3, 2, 0);
    explicit["cache_write_tokens"] = json!(0);
    f.write(1, "session-a", &[explicit]);
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 1);
    let known = f.stored();
    assert!(known.4);
    assert_eq!(known.5, before.5 + 1);
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 0);
    f.write(1, "session-a", &[row(1, 1, 1, 0)]);
    let mut batch = f.batch();
    batch.checkpoints[0].processed_offset += 1;
    assert!(f.persist(batch).is_err());
    assert_eq!(f.stored(), known);
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 1);
}

#[test]
fn antigravity_full_files_and_invalid_session_layouts_are_ignored() {
    let f = Fixture::new();
    let path = f.write(1, "session-a", &[row(1, 3, 2, 0)]);
    fs::write(
        path.with_file_name("transcript_full.jsonl"),
        row(1, 999, 999, 999).to_string(),
    )
    .unwrap();
    f.write(1, "unknown_session", &[row(1, 3, 2, 0)]);
    let batch = f.batch();
    assert_eq!(batch.logs.len(), 1);
    // Even a persisted v1 checkpoint must not suppress the v2 group parse.
    let mut v1 = batch.checkpoints[0].clone();
    v1.source_kind = "antigravity-transcript-jsonl-v1".into();
    let legacy_checkpoints = HashMap::from([(v1.source_path.clone(), v1)]);
    assert_eq!(
        scan_antigravity_roots_checkpointed(&f.roots, &legacy_checkpoints)
            .logs
            .len(),
        1
    );
}

#[test]
fn antigravity_selected_model_helper_keeps_decimal_labels() {
    for (label, expected) in [
        ("Gemini 3.8 Flash (High)", "gemini-3-8-flash"),
        ("Claude Sonnet 4.6", "claude-sonnet-4-6"),
        ("Gemini 3.5 Flash", "gemini-3-5-flash"),
    ] {
        let value = selection(label);
        assert_eq!(
            extract_model_from_settings_change(value["content"].as_str().unwrap()).as_deref(),
            Some(expected)
        );
    }
    let f = Fixture::new();
    f.write(
        1,
        "session-a",
        &[
            row(1, 1, 1, 0),
            selection("Claude Sonnet 4.6"),
            row(2, 1, 1, 0),
        ],
    );
    let batch = f.batch();
    assert_eq!(batch.logs[0].model, "antigravity-unknown");
    assert_eq!(batch.logs[1].model, "claude-sonnet-4-6");
}

#[test]
fn antigravity_same_file_reported_snapshot_never_downgrades_and_pure_cache_is_kept() {
    let f = Fixture::new();
    f.write(
        0,
        "session-a",
        &[row(1, 90, 20, 30), row(1, 0, 0, 30), legacy(1)],
    );
    let batch = f.batch();
    assert_eq!(batch.logs.len(), 1);
    assert_eq!(
        (
            batch.logs[0].input_tokens,
            batch.logs[0].output_tokens,
            batch.logs[0].cached_tokens
        ),
        (0, 0, 30)
    );
    assert_eq!(
        batch.provenance["antigravity_session-a_1"].usage,
        AntigravityUsageProvenance::Reported
    );
    assert_eq!(f.persist(batch).unwrap().inserted, 1);
}

#[test]
fn antigravity_identical_copies_and_root_aliases_fold_and_same_size_rewrite_reparses() {
    let f = Fixture::new();
    let path = f.write(1, "session-a", &[row(1, 3, 2, 0)]);
    f.write(0, "session-a", &[row(1, 3, 2, 0)]);
    let mut roots = f.roots.clone();
    roots.push((f.roots[1].0.join("."), true));
    let batch = scan_antigravity_roots_checkpointed(&roots, &HashMap::new());
    assert_eq!(batch.logs.len(), 1);
    assert_eq!(batch.checkpoints.len(), 2);
    f.persist(batch).unwrap();
    fs::remove_file(
        f.roots[0]
            .0
            .join("session-a/.system_generated/logs/transcript.jsonl"),
    )
    .unwrap();
    let before = fs::metadata(&path).unwrap();
    f.write(1, "session-a", &[row(1, 4, 2, 0)]);
    // Explicitly change mtime: no sleeps or host filesystem granularity assumptions.
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_times(
            fs::FileTimes::new().set_modified(before.modified().unwrap() + Duration::from_secs(2)),
        )
        .unwrap();
    assert_eq!(fs::metadata(&path).unwrap().len(), before.len());
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 1);
    assert_eq!(f.stored().0, 4);
    assert!(f.batch().logs.is_empty());
}

#[test]
fn antigravity_bad_middle_does_not_hide_later_rows_and_invalid_writes_are_rejected() {
    let f = Fixture::new();
    let path = f.write(1, "session-a", &[row(1, 3, 2, 0)]);
    fs::write(
        &path,
        format!("{}\n{{bad\n{}\n", row(1, 3, 2, 0), row(2, 4, 3, 0)),
    )
    .unwrap();
    let batch = f.batch();
    assert_eq!(batch.logs.len(), 2);
    assert!(batch.checkpoints.is_empty());
    for value in [
        Value::Null,
        json!(-1),
        json!(1.5),
        json!(9_007_199_254_740_991_i64),
    ] {
        let mut invalid = row(1, 1, 2, 1);
        invalid["cache_write_tokens"] = value;
        f.write(1, "session-a", &[invalid]);
        assert!(f.batch().logs.is_empty());
    }
}

#[test]
fn antigravity_v3_rescans_and_corrects_old_estimated_models_once() {
    let f = Fixture::new();
    f.write(0, "session-a", &[selection("Claude Sonnet 4.6"), legacy(1)]);
    f.persist(f.batch()).unwrap();
    {
        let conn = crate::db::get_connection(&f.db).unwrap();
        conn.execute_batch(
            "UPDATE token_logs SET model='gemini-3.5-flash-agent', sync_status=1;
            UPDATE scan_checkpoints SET source_kind='antigravity-transcript-jsonl-v2';",
        )
        .unwrap();
    }
    let before = f.stored();
    let batch = f.batch();
    assert_eq!(
        batch.logs.len(),
        1,
        "v2 checkpoint must not skip model correction"
    );
    assert_eq!(f.persist(batch).unwrap().inserted, 1);
    let corrected = f.stored();
    assert_eq!(corrected.3, "estimated");
    assert_eq!(corrected.5, before.5 + 1);
    assert_eq!(corrected.6, 0);
    let conn = crate::db::get_connection(&f.db).unwrap();
    let model: String = conn
        .query_row("SELECT model FROM token_logs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(model, "claude-sonnet-4-6");
    drop(conn);
    assert!(f.batch().logs.is_empty());
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 0);
    assert_eq!(f.stored(), corrected);
}

#[test]
fn antigravity_v3_removes_unproven_legacy_placeholder_model() {
    let f = Fixture::new();
    f.write(0, "session-a", &[legacy(1)]);
    f.persist(f.batch()).unwrap();
    {
        let conn = crate::db::get_connection(&f.db).unwrap();
        conn.execute_batch(
            "UPDATE token_logs SET model='gemini-3.5-flash-agent';
            DELETE FROM scan_checkpoints;",
        )
        .unwrap();
    }
    assert_eq!(f.persist(f.batch()).unwrap().inserted, 1);
    let conn = crate::db::get_connection(&f.db).unwrap();
    let model: String = conn
        .query_row("SELECT model FROM token_logs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(model, "antigravity-unknown");
}

#[test]
fn antigravity_legacy_valid_times_and_bad_settings_remain_bounded() {
    let f = Fixture::new();
    let mut rows = Vec::new();
    for (step, value) in [
        json!(1_791_417_600_i64),
        json!("1791417600"),
        json!("2026-10-08 00:00:00"),
    ]
    .into_iter()
    .enumerate()
    {
        let mut r = legacy(step as i64);
        r["created_at"] = value;
        rows.push(r);
    }
    rows.push(json!({"type":"USER_INPUT","content":"</USER_SETTINGS_CHANGE><USER_SETTINGS_CHANGE>Model Selection from Auto to .</USER_SETTINGS_CHANGE>"}));
    rows.push(row(3, 1, 2, 0));
    f.write(0, "session-a", &rows);
    let batch = f.batch();
    assert_eq!(batch.logs.len(), 4);
    assert!(batch.logs.iter().all(|r| r.model == "antigravity-unknown"));
    assert!(scan_antigravity_roots_checkpointed(&[], &HashMap::new())
        .logs
        .is_empty());
}
