//! `scanner::tests` 的 codex 分片（原 `scanner/tests.rs` 里的 `scanner_codex_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use crate::poisoned_lock;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;

const ROOT_ID: &str = "00000000-0000-4000-8000-000000000001";
const PARENT_ID: &str = "00000000-0000-4000-8000-000000000002";
const CHILD_ID: &str = "00000000-0000-4000-8000-000000000003";
const OTHER_ID: &str = "00000000-0000-4000-8000-000000000004";

fn write_json_line(file: &mut File, value: Value) {
    writeln!(file, "{}", serde_json::to_string(&value).unwrap()).unwrap();
}

fn rollout_path(root: &Path, thread_id: &str) -> PathBuf {
    root.join(format!("rollout-2026-07-15T00-00-00-{thread_id}.jsonl"))
}

fn session_meta(
    thread_id: &str,
    timestamp: &str,
    forked_from: Option<&str>,
    top_level_parent: Option<&str>,
    spawned_from: Option<&str>,
) -> Value {
    let source = spawned_from.map_or_else(
        || Value::String("cli".to_string()),
        |parent| {
            serde_json::json!({
                "subagent": { "thread_spawn": { "parent_thread_id": parent } }
            })
        },
    );
    serde_json::json!({
        "timestamp": timestamp,
        "type": "session_meta",
        "payload": {
            "id": thread_id,
            "forked_from_id": forked_from,
            "parent_thread_id": top_level_parent,
            "source": source,
        }
    })
}

fn turn_context(timestamp: &str, model: &str) -> Value {
    serde_json::json!({
        "timestamp": timestamp,
        "type": "turn_context",
        "payload": { "model": model }
    })
}

fn token_event(
    timestamp: &str,
    total_input: i64,
    total_cached: i64,
    total_output: i64,
    last_input: i64,
    last_cached: i64,
    last_output: i64,
) -> Value {
    serde_json::json!({
        "timestamp": timestamp,
        "type": "event_msg",
        "payload": {
            "type": "token_count",
            "info": {
                "total_token_usage": {
                    "input_tokens": total_input,
                    "cached_input_tokens": total_cached,
                    "output_tokens": total_output,
                    "total_tokens": total_input + total_output
                },
                "last_token_usage": {
                    "input_tokens": last_input,
                    "cached_input_tokens": last_cached,
                    "output_tokens": last_output,
                    "total_tokens": last_input + last_output
                }
            }
        }
    })
}

fn token_event_with(
    timestamp: Option<&str>,
    total: (i64, i64, i64),
    last: Option<(i64, i64, i64)>,
    lane: Option<&str>,
) -> Value {
    let mut value = token_event(
        timestamp.unwrap_or("2026-07-15T00:00:00Z"),
        total.0,
        total.1,
        total.2,
        last.map(|usage| usage.0).unwrap_or(0),
        last.map(|usage| usage.1).unwrap_or(0),
        last.map(|usage| usage.2).unwrap_or(0),
    );
    let payload = value["payload"].as_object_mut().unwrap();
    if let Some(lane) = lane {
        payload.insert(
            "rate_limits".to_string(),
            serde_json::json!({ "limit_id": lane }),
        );
    }
    if last.is_none() {
        payload["info"]
            .as_object_mut()
            .unwrap()
            .remove("last_token_usage");
    }
    if timestamp.is_none() {
        value.as_object_mut().unwrap().remove("timestamp");
    }
    value
}

fn write_rollout_values(path: &Path, values: &[Value]) {
    let mut file = File::create(path).expect("create rollout fixture");
    for value in values {
        write_json_line(&mut file, value.clone());
    }
    file.sync_all().expect("sync rollout fixture");
}

struct CheckpointFixture {
    root: PathBuf,
    db_path: PathBuf,
    rollout: PathBuf,
}

impl CheckpointFixture {
    fn new(label: &str) -> Self {
        let root = temp_root("codex").join(label);
        fs::create_dir_all(&root).expect("create checkpoint fixture root");
        let db_path = root.join("tokenboard.db");
        crate::db::init_test_db(&db_path).expect("initialize checkpoint fixture db");
        let rollout = rollout_path(&root, ROOT_ID);
        Self {
            root,
            db_path,
            rollout,
        }
    }

    fn checkpoint(&self) -> crate::db::ScanCheckpoint {
        let fingerprint = source_fingerprint(&self.rollout).expect("fingerprint rollout");
        let conn = crate::db::get_connection(&self.db_path).expect("open fixture db");
        crate::db::load_scan_checkpoints(&conn, CODEX_CHECKPOINT_SOURCE_KIND)
            .expect("load fixture checkpoints")
            .remove(&fingerprint.normalized_path)
            .expect("rollout checkpoint")
    }

    fn row_count(&self) -> i64 {
        let conn = crate::db::get_connection(&self.db_path).expect("open fixture db");
        conn.query_row("SELECT COUNT(*) FROM token_logs", [], |row| row.get(0))
            .expect("count fixture rows")
    }
}

impl Drop for CheckpointFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(
            self.root
                .parent()
                .expect("checkpoint fixture root has a parent"),
        );
    }
}

fn write_rollout(path: &Path, sequence: i64) {
    write_thread_rollout(path, ROOT_ID, sequence);
}

fn write_thread_rollout(path: &Path, thread_id: &str, sequence: i64) {
    let mut file = File::create(path).expect("create rollout fixture");
    write_json_line(
        &mut file,
        session_meta(thread_id, "2026-07-15T00:00:00Z", None, None, None),
    );
    write_json_line(
        &mut file,
        turn_context("2026-07-15T00:00:00Z", "gpt-checkpoint"),
    );
    append_token_event_to(&mut file, sequence);
    file.sync_all().expect("sync rollout fixture");
}

fn append_token_event(path: &Path, sequence: i64) {
    let mut file = OpenOptions::new()
        .append(true)
        .open(path)
        .expect("open rollout fixture for append");
    append_token_event_to(&mut file, sequence);
    file.sync_all().expect("sync appended rollout fixture");
}

fn append_token_event_to(file: &mut File, sequence: i64) {
    write_json_line(
        file,
        token_event(
            &format!("2026-07-15T00:00:{sequence:02}Z"),
            sequence * 1_000,
            sequence * 800,
            sequence * 100,
            1_000,
            800,
            100,
        ),
    );
}

fn scan_checkpoint_fixture(
    root: &Path,
    db_path: &Path,
) -> Result<(ScanOutcome, CheckpointScanStats)> {
    let conn = crate::db::get_connection(db_path)?;
    let checkpoints = crate::db::load_scan_checkpoints(&conn, CODEX_CHECKPOINT_SOURCE_KIND)?;
    drop(conn);
    let mut batch = scan_codex_roots_checkpointed(&[root.to_path_buf()], &checkpoints, false);
    let stats = batch.stats;
    let outcome = persist_scan_batch(
        db_path,
        std::mem::take(&mut batch.logs),
        std::mem::take(&mut batch.checkpoints),
        Vec::new(),
        None,
    )?;
    Ok((outcome, stats))
}

#[test]
fn checkpoint_skips_unchanged_and_rescans_append() {
    let fixture = CheckpointFixture::new("lifecycle");
    write_rollout(&fixture.rollout, 1);

    let (first, first_stats) =
        scan_checkpoint_fixture(&fixture.root, &fixture.db_path).expect("first scan");
    assert_eq!(first.inserted, 1);
    assert_eq!(first_stats.parsed_files, 1);
    assert_eq!(first_stats.skipped_files, 0);
    let first_checkpoint = fixture.checkpoint();
    assert_eq!(
        first_checkpoint.size_bytes,
        first_checkpoint.processed_offset
    );

    let (unchanged, unchanged_stats) =
        scan_checkpoint_fixture(&fixture.root, &fixture.db_path).expect("unchanged scan");
    assert_eq!(unchanged.inserted, 0);
    assert_eq!(unchanged_stats.parsed_files, 0);
    assert_eq!(unchanged_stats.skipped_files, 1);

    append_token_event(&fixture.rollout, 2);
    let (appended, append_stats) =
        scan_checkpoint_fixture(&fixture.root, &fixture.db_path).expect("append scan");
    assert_eq!(appended.inserted, 1);
    assert_eq!(append_stats.parsed_files, 1);
    assert_eq!(append_stats.parsed_records, 2);
    let append_checkpoint = fixture.checkpoint();
    assert!(append_checkpoint.size_bytes > first_checkpoint.size_bytes);
    assert_eq!(fixture.row_count(), 2);
}

#[test]
fn append_after_index_uses_frozen_prefix_then_catches_up() {
    let fixture = CheckpointFixture::new("frozen-append");
    write_rollout(&fixture.rollout, 1);
    let frozen = source_fingerprint(&fixture.rollout).expect("freeze rollout fingerprint");
    let candidate = CodexSourceCandidate {
        path: fixture.rollout.clone(),
        fingerprint: frozen.clone(),
        checkpoint_current: false,
    };

    append_token_event(&fixture.rollout, 2);
    let grown = source_fingerprint(&fixture.rollout).expect("fingerprint appended rollout");
    assert!(grown.size_bytes > frozen.size_bytes);
    assert_eq!(grown.source_identity, frozen.source_identity);

    let parsed = parse_codex_candidate(&candidate, ROOT_ID, &mut CodexParseCache::new())
        .expect("parse the frozen prefix after an append");
    let frozen_logs = codex_logs_from_rollout(&parsed, 0);
    assert_eq!(
        frozen_logs.len(),
        1,
        "the appended event belongs to the next scan"
    );
    let first = persist_scan_batch(
        &fixture.db_path,
        frozen_logs,
        vec![frozen.checkpoint_for(CODEX_CHECKPOINT_SOURCE_KIND)],
        Vec::new(),
        None,
    )
    .expect("persist frozen snapshot");
    assert_eq!(first.inserted, 1);
    let frozen_checkpoint = fixture.checkpoint();
    assert_eq!(frozen_checkpoint.size_bytes, frozen.size_bytes);
    assert_eq!(frozen_checkpoint.modified_ns, frozen.modified_ns);

    let (caught_up, stats) =
        scan_checkpoint_fixture(&fixture.root, &fixture.db_path).expect("catch up append");
    assert_eq!(caught_up.inserted, 1);
    assert_eq!(stats.parsed_files, 1);
    assert_eq!(stats.parsed_records, 2);
    assert_eq!(fixture.row_count(), 2);
    let caught_up_checkpoint = fixture.checkpoint();
    assert_eq!(caught_up_checkpoint.size_bytes, grown.size_bytes);
    assert!(caught_up_checkpoint.size_bytes > frozen_checkpoint.size_bytes);
}

#[test]
fn frozen_snapshot_rejects_truncation_replacement_and_same_size_mtime_change() {
    let root = temp_root("codex");
    let path = rollout_path(&root, ROOT_ID);

    write_rollout(&path, 1);
    let frozen = source_fingerprint(&path).expect("freeze rollout before truncation");
    let truncated = CodexSourceCandidate {
        path: path.clone(),
        fingerprint: frozen,
        checkpoint_current: false,
    };
    OpenOptions::new()
        .write(true)
        .truncate(true)
        .open(&path)
        .expect("truncate rollout")
        .sync_all()
        .expect("sync truncated rollout");
    assert!(
        parse_codex_candidate(&truncated, ROOT_ID, &mut CodexParseCache::new()).is_err(),
        "a source shorter than the frozen prefix must fail"
    );

    write_rollout(&path, 1);
    let frozen = source_fingerprint(&path).expect("freeze rollout before replacement");
    let replaced = CodexSourceCandidate {
        path: path.clone(),
        fingerprint: frozen.clone(),
        checkpoint_current: false,
    };
    let replacement_path = root.join("replacement.jsonl");
    write_rollout(&replacement_path, 1);
    fs::remove_file(&path).expect("remove original rollout");
    fs::rename(&replacement_path, &path).expect("replace rollout");
    let replacement = source_fingerprint(&path).expect("fingerprint replacement rollout");
    assert_ne!(replacement.source_identity, frozen.source_identity);
    assert!(
        parse_codex_candidate(&replaced, ROOT_ID, &mut CodexParseCache::new()).is_err(),
        "a replacement at the same path must fail"
    );

    let actual = source_fingerprint(&path).expect("freeze rollout before mtime change");
    let mut stale_mtime = actual.clone();
    stale_mtime.modified_ns = stale_mtime.modified_ns.saturating_sub(1);
    let rewritten = CodexSourceCandidate {
        path: path.clone(),
        fingerprint: stale_mtime,
        checkpoint_current: false,
    };
    assert!(
        parse_codex_candidate(&rewritten, ROOT_ID, &mut CodexParseCache::new()).is_err(),
        "a same-size source with a changed mtime must fail"
    );

    fs::remove_dir_all(root).expect("remove frozen snapshot fixture");
}

#[test]
fn frozen_prefix_must_end_at_a_jsonl_boundary() {
    let root = temp_root("codex");
    let path = rollout_path(&root, ROOT_ID);
    write_rollout(&path, 1);
    let length = fs::metadata(&path).expect("stat rollout").len();
    OpenOptions::new()
        .write(true)
        .open(&path)
        .expect("open rollout for partial tail")
        .set_len(length - 1)
        .expect("remove final newline");
    let frozen = source_fingerprint(&path).expect("fingerprint partial rollout");
    let candidate = CodexSourceCandidate {
        path: path.clone(),
        fingerprint: frozen,
        checkpoint_current: false,
    };
    let error = parse_codex_candidate(&candidate, ROOT_ID, &mut CodexParseCache::new())
        .expect_err("a frozen partial JSONL line must fail");
    assert!(error.contains("does not end at a JSONL boundary"));

    fs::remove_dir_all(root).expect("remove partial prefix fixture");
}

#[test]
fn empty_rollout_defers_without_advancing_checkpoint() {
    let root = temp_root("codex");
    let path = rollout_path(&root, ROOT_ID);
    File::create(&path)
        .expect("create empty rollout")
        .sync_all()
        .expect("sync empty rollout");

    let batch = scan_codex_roots_checkpointed(std::slice::from_ref(&root), &HashMap::new(), false);
    assert!(!batch.complete);
    assert_eq!(batch.stats.failed_files, 1);
    assert!(batch.logs.is_empty());
    assert!(batch.checkpoints.is_empty());

    fs::remove_dir_all(root).expect("remove empty rollout fixture");
}

#[test]
fn rebuild_requires_an_active_sessions_root_but_normal_scan_allows_missing_roots() {
    let root = temp_root("codex");
    let missing_primary = root.join("sessions");
    let archived = root.join("archived_sessions");
    fs::create_dir_all(&archived).expect("create optional archive root");
    write_rollout(&rollout_path(&archived, ROOT_ID), 1);
    let roots = vec![missing_primary.clone(), archived];

    let normal = scan_codex_roots_checkpointed(&roots, &HashMap::new(), false);
    assert!(
        normal.complete,
        "archive-only normal scans remain supported"
    );
    assert_eq!(normal.logs.len(), 1);

    let rebuild = scan_codex_roots_for_rebuild(&roots, &HashMap::new());
    assert!(!rebuild.complete);
    assert_eq!(rebuild.stats.failed_files, 1);
    assert!(rebuild.logs.is_empty());
    assert!(rebuild.checkpoints.is_empty());

    let no_sources = scan_codex_roots_checkpointed(
        &[root.join("absent-sessions"), root.join("absent-archive")],
        &HashMap::new(),
        false,
    );
    assert!(no_sources.complete);
    assert!(no_sources.logs.is_empty());
    assert!(no_sources.checkpoints.is_empty());

    fs::remove_dir_all(root).expect("remove missing primary fixture");
}

#[test]
fn rebuild_accepts_multica_sessions_when_global_sessions_are_missing() {
    let home = temp_root("codex");
    let global_sessions = home.join(".codex").join("sessions");
    let global_archive = home.join(".codex").join("archived_sessions");
    let multica_sessions = multica_task_home(&home, "workspace-id", "task-only").join("sessions");
    fs::create_dir_all(&multica_sessions).expect("create Multica sessions root");
    write_rollout(&rollout_path(&multica_sessions, ROOT_ID), 1);
    let mut roots = vec![global_sessions, global_archive];
    roots.extend(discover_multica_codex_roots(&home).roots);

    let rebuild = scan_codex_roots_for_rebuild(&roots, &HashMap::new());

    assert!(rebuild.complete);
    assert_eq!(rebuild.logs.len(), 1);
    assert_eq!(rebuild.root_session_ids, vec![ROOT_ID.to_string()]);
    fs::remove_dir_all(home).expect("remove Multica-only rebuild fixture");
}

#[test]
fn checkpoint_rejects_mtime_rollback_and_incomplete_cursor() {
    let fixture = CheckpointFixture::new("fingerprint");
    write_rollout(&fixture.rollout, 1);
    let fingerprint = source_fingerprint(&fixture.rollout).expect("fingerprint fixture");
    let mut checkpoint = fingerprint.checkpoint_for(CODEX_CHECKPOINT_SOURCE_KIND);
    assert!(checkpoint_is_current(
        &checkpoint,
        &fingerprint,
        CODEX_CHECKPOINT_SOURCE_KIND
    ));

    checkpoint.modified_ns = fingerprint.modified_ns.saturating_add(1);
    assert!(
        !checkpoint_is_current(&checkpoint, &fingerprint, CODEX_CHECKPOINT_SOURCE_KIND),
        "an mtime rollback must force a full-file rescan"
    );
    checkpoint.modified_ns = fingerprint.modified_ns;
    checkpoint.processed_offset -= 1;
    assert!(
        !checkpoint_is_current(&checkpoint, &fingerprint, CODEX_CHECKPOINT_SOURCE_KIND),
        "a partial cursor must never be treated as a completed file"
    );
}

#[test]
fn failures_never_advance_checkpoint_and_retry_recovers() {
    let fixture = CheckpointFixture::new("failure");
    write_rollout(&fixture.rollout, 1);
    let conn = crate::db::get_connection(&fixture.db_path).expect("open fixture db");
    let checkpoints = crate::db::load_scan_checkpoints(&conn, CODEX_CHECKPOINT_SOURCE_KIND)
        .expect("load empty checkpoints");
    drop(conn);

    let mut broken = OpenOptions::new()
        .append(true)
        .open(&fixture.rollout)
        .expect("open rollout for corrupt append");
    writeln!(broken, "{{broken-json").unwrap();
    broken.sync_all().unwrap();
    let failed =
        scan_codex_roots_checkpointed(std::slice::from_ref(&fixture.root), &checkpoints, false);
    assert!(!failed.complete);
    assert_eq!(failed.stats.failed_files, 1);
    assert!(failed.logs.is_empty());
    assert!(failed.checkpoints.is_empty());

    write_rollout(&fixture.rollout, 1);
    let mut parsed =
        scan_codex_roots_checkpointed(std::slice::from_ref(&fixture.root), &checkpoints, false);
    assert_eq!(parsed.stats.parsed_files, 1);
    parsed.checkpoints[0].processed_offset = parsed.checkpoints[0].size_bytes + 1;
    assert!(persist_scan_batch(
        &fixture.db_path,
        parsed.logs,
        parsed.checkpoints,
        Vec::new(),
        None,
    )
    .is_err());

    let conn = crate::db::get_connection(&fixture.db_path).expect("reopen fixture db");
    assert!(
        crate::db::load_scan_checkpoints(&conn, CODEX_CHECKPOINT_SOURCE_KIND)
            .expect("load checkpoints after rollback")
            .is_empty()
    );
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM token_logs", [], |row| row.get(0))
        .expect("count rolled back rows");
    assert_eq!(rows, 0);
    drop(conn);

    let (retry, retry_stats) =
        scan_checkpoint_fixture(&fixture.root, &fixture.db_path).expect("retry scan");
    assert_eq!(retry.inserted, 1);
    assert_eq!(retry_stats.parsed_files, 1);
    assert_eq!(fixture.row_count(), 1);
    let _ = fixture.checkpoint();
}

#[test]
fn checkpointed_scan_is_singleflight_and_repeat_is_skipped() {
    let fixture = CheckpointFixture::new("concurrent");
    write_rollout(&fixture.rollout, 1);
    let starts = Arc::new(AtomicUsize::new(0));
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();

    let leader_db = fixture.db_path.clone();
    let leader_root = fixture.root.clone();
    let leader_starts = Arc::clone(&starts);
    let leader = thread::spawn(move || {
        run_scan_singleflight_with(&leader_db.clone(), || {
            leader_starts.fetch_add(1, Ordering::SeqCst);
            started_tx.send(()).expect("signal fixture leader");
            release_rx.recv().expect("release fixture leader");
            let (outcome, stats) = scan_checkpoint_fixture(&leader_root, &leader_db)
                .map_err(|error| error.to_string())?;
            assert_eq!(stats.parsed_files, 1);
            Ok(outcome)
        })
    });

    started_rx.recv().expect("fixture leader started");
    let follower_db = fixture.db_path.clone();
    let follower_root = fixture.root.clone();
    let follower_starts = Arc::clone(&starts);
    let follower = thread::spawn(move || {
        run_scan_singleflight_with(&follower_db.clone(), || {
            follower_starts.fetch_add(1, Ordering::SeqCst);
            scan_checkpoint_fixture(&follower_root, &follower_db)
                .map(|(outcome, _stats)| outcome)
                .map_err(|error| error.to_string())
        })
    });

    let flight = {
        let active = poisoned_lock::lock(active_scan_flights());
        Arc::clone(
            active
                .get(&fixture.db_path)
                .expect("active fixture scan flight"),
        )
    };
    let follower_deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while Arc::strong_count(&flight) < 4 && std::time::Instant::now() < follower_deadline {
        thread::sleep(std::time::Duration::from_millis(1));
    }
    assert!(Arc::strong_count(&flight) >= 4, "follower joined flight");
    release_tx.send(()).expect("release fixture scan");

    let (leader_result, leader_ran) = leader.join().expect("join fixture leader");
    let (follower_result, follower_ran) = follower.join().expect("join fixture follower");
    assert!(leader_ran);
    assert!(!follower_ran);
    assert_eq!(starts.load(Ordering::SeqCst), 1);
    assert_eq!(leader_result.expect("leader result").inserted, 1);
    assert_eq!(follower_result.expect("follower result").inserted, 1);

    let (repeat, repeat_stats) =
        scan_checkpoint_fixture(&fixture.root, &fixture.db_path).expect("repeat scan");
    assert_eq!(repeat.inserted, 0);
    assert_eq!(repeat_stats.parsed_files, 0);
    assert_eq!(repeat_stats.skipped_files, 1);
    assert_eq!(fixture.row_count(), 1);
}

#[test]
fn reads_current_rollout_cache_shape() {
    let usage = serde_json::json!({
        "input_tokens": 208_415,
        "cached_input_tokens": 198_400,
        "output_tokens": 646,
        "reasoning_output_tokens": 44,
        "total_tokens": 209_061
    });

    let counters = codex_counters_signature(Some(&usage))
        .unwrap()
        .unwrap()
        .usage();
    assert_eq!(counters.cache_read, 198_400);
    assert_eq!(counters.cache_write, 0);
}

#[test]
fn null_or_missing_token_info_is_skipped_but_non_null_invalid_shape_defers() {
    let root = temp_root("codex");
    let path = rollout_path(&root, ROOT_ID);
    write_rollout_values(
        &path,
        &[
            session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
            serde_json::json!({
                "timestamp": "2026-07-15T00:00:01Z",
                "type": "event_msg",
                "payload": { "type": "token_count" }
            }),
            serde_json::json!({
                "timestamp": "2026-07-15T00:00:02Z",
                "type": "event_msg",
                "payload": { "type": "token_count", "info": null }
            }),
            token_event_with(
                Some("2026-07-15T00:00:03Z"),
                (500, 300, 50),
                Some((500, 300, 50)),
                None,
            ),
        ],
    );
    let accepted =
        scan_codex_roots_checkpointed(std::slice::from_ref(&root), &HashMap::new(), false);
    assert!(accepted.complete);
    assert_eq!(accepted.logs.len(), 1);
    assert!(accepted.deferred_reasons.is_empty());

    write_rollout_values(
        &path,
        &[
            session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
            serde_json::json!({
                "timestamp": "2026-07-15T00:00:01Z",
                "type": "event_msg",
                "payload": { "type": "token_count", "info": "invalid" }
            }),
        ],
    );
    let rejected =
        scan_codex_roots_checkpointed(std::slice::from_ref(&root), &HashMap::new(), false);
    assert!(!rejected.complete);
    assert!(rejected.logs.is_empty());
    assert!(rejected.checkpoints.is_empty());
    assert_eq!(
        rejected
            .deferred_reasons
            .get(&CodexDeferredReason::InvalidUsageShape),
        Some(&1)
    );

    let _ = fs::remove_dir_all(root);
}

#[test]
fn accepts_gpt_5_6_cache_write_details_when_rollout_exposes_them() {
    let usage = serde_json::json!({
        "input_tokens_details": {
            "cached_tokens": 800_000,
            "cache_write_tokens": 100_000
        }
    });

    let counters = codex_counters_signature(Some(&usage))
        .unwrap()
        .unwrap()
        .usage();
    assert_eq!(counters.cache_read, 800_000);
    assert_eq!(counters.cache_write, 100_000);
}

#[test]
fn normalizes_cached_input_and_dedupes_repeated_snapshots() {
    let root = temp_root("codex");
    let path = rollout_path(&root, ROOT_ID);
    let mut file = File::create(&path).unwrap();

    write_json_line(
        &mut file,
        session_meta(ROOT_ID, "2026-07-10T03:00:00Z", None, None, None),
    );
    write_json_line(
        &mut file,
        turn_context("2026-07-10T03:00:00Z", "gpt-5.6-sol"),
    );
    // Spawned sessions can begin with inherited totals but no last-usage
    // split. This is metadata, not a request.
    write_json_line(
        &mut file,
        token_event("2026-07-10T03:00:00Z", 5_000, 4_500, 100, 0, 0, 0),
    );
    let first = token_event("2026-07-10T03:00:01Z", 1_000, 800, 100, 1_000, 800, 100);
    write_json_line(&mut file, first.clone());
    write_json_line(&mut file, first);
    let second = token_event("2026-07-10T03:00:02Z", 2_200, 1_800, 150, 1_200, 1_000, 50);
    write_json_line(&mut file, second.clone());
    write_json_line(&mut file, second);
    drop(file);

    let mut logs = Vec::new();
    let batch = scan_codex_roots(std::slice::from_ref(&root), &mut logs);
    assert!(batch.complete);
    assert_eq!(logs.len(), 2);
    assert_eq!(logs[0].model, "gpt-5.6-sol");
    assert_eq!(logs[0].input_tokens, 200);
    assert_eq!(logs[0].cached_tokens, 800);
    assert_eq!(logs[0].output_tokens, 100);
    assert_eq!(logs[1].input_tokens, 200);
    assert_eq!(logs[1].cached_tokens, 1_000);
    assert_eq!(logs[1].output_tokens, 50);
    assert_eq!(logs[0].unique_key, format!("codex_v2_{ROOT_ID}_1"));

    let _ = fs::remove_dir_all(root);
}

#[test]
fn fork_of_an_idle_parent_deduplicates_replay_and_checkpoints_child_usage() {
    let mut fixture = CheckpointFixture::new("idle-parent-fork");
    let parent_path = rollout_path(&fixture.root, PARENT_ID);
    fixture.rollout = rollout_path(&fixture.root, CHILD_ID);
    let inherited_a = token_event_with(
        Some("2026-07-15T00:00:01Z"),
        (1_000, 800, 100),
        Some((1_000, 800, 100)),
        Some("lane-a"),
    );
    let parent_only = token_event_with(
        Some("2026-07-15T00:00:02Z"),
        (1_500, 1_000, 150),
        Some((500, 200, 50)),
        Some("lane-b"),
    );
    let inherited_b = token_event_with(
        Some("2026-07-15T00:00:03Z"),
        (2_200, 1_500, 220),
        Some((700, 500, 70)),
        Some("lane-a"),
    );
    write_rollout_values(
        &parent_path,
        &[
            session_meta(PARENT_ID, "2026-07-15T00:00:00Z", None, None, None),
            turn_context("2026-07-15T00:00:00Z", "gpt-parent"),
            inherited_a.clone(),
            parent_only,
            inherited_b.clone(),
            serde_json::json!({
                "timestamp": "2026-07-15T00:00:04Z",
                "type": "event_msg",
                "payload": { "type": "task_complete" }
            }),
        ],
    );
    let child_usage = token_event_with(
        Some("2026-07-15T00:00:06Z"),
        (2_800, 1_900, 300),
        Some((600, 400, 80)),
        Some("lane-a"),
    );
    write_rollout_values(
        &fixture.rollout,
        &[
            session_meta(
                CHILD_ID,
                "2026-07-15T00:00:05Z",
                Some(PARENT_ID),
                Some(PARENT_ID),
                Some(PARENT_ID),
            ),
            turn_context("2026-07-15T00:00:05Z", "gpt-child"),
            inherited_a,
            inherited_b,
            child_usage,
            token_event_with(
                Some("2026-07-15T00:00:07Z"),
                (3_000, 2_000, 330),
                None,
                None,
            ),
        ],
    );

    let batch =
        scan_codex_roots_checkpointed(std::slice::from_ref(&fixture.root), &HashMap::new(), false);
    assert!(batch.complete);
    let child_logs = batch
        .logs
        .iter()
        .filter(|log| log.session_id == CHILD_ID)
        .collect::<Vec<_>>();
    assert_eq!(batch.checkpoints.len(), 2);
    assert_eq!(
        batch
            .logs
            .iter()
            .filter(|log| log.session_id == PARENT_ID)
            .count(),
        3
    );
    assert_eq!(child_logs.len(), 2);
    assert_eq!(child_logs[0].unique_key, format!("codex_v2_{CHILD_ID}_3"));
    assert_eq!(child_logs[0].input_tokens, 200);
    assert_eq!(child_logs[0].cached_tokens, 400);
    assert_eq!(child_logs[1].unique_key, format!("codex_v2_{CHILD_ID}_4"));
    assert_eq!(child_logs[1].input_tokens, 100);
    assert_eq!(child_logs[1].cached_tokens, 100);
    assert_eq!(child_logs[1].output_tokens, 30);

    let outcome = persist_scan_batch(
        &fixture.db_path,
        batch.logs,
        batch.checkpoints,
        Vec::new(),
        None,
    )
    .expect("persist fork usage and checkpoints");
    assert_eq!(outcome.inserted, 5);
    assert_eq!(fixture.row_count(), 5);
    let checkpoint = fixture.checkpoint();
    assert_eq!(checkpoint.processed_offset, checkpoint.size_bytes);
    let (repeated, stats) = scan_checkpoint_fixture(&fixture.root, &fixture.db_path)
        .expect("rescan the same parent and fork");
    assert_eq!(repeated.inserted, 0);
    assert_eq!(stats.skipped_files, 2);
}

#[test]
fn forks_share_one_parent_snapshot_and_apply_their_own_replay_cutoffs() {
    let root = temp_root("codex");
    let path = rollout_path(&root, PARENT_ID);
    let start = "2026-07-15T00:00:00Z";
    let cutoff = "2026-07-15T00:00:03Z";
    let late = "2026-07-15T00:00:04Z";
    let first = token_event("2026-07-15T00:00:01Z", 100, 25, 10, 100, 25, 10);
    let future = token_event(late, 200, 55, 30, 100, 30, 20);
    let boundary = token_event(cutoff, 300, 75, 60, 100, 20, 30);
    let last = token_event(cutoff, 400, 85, 100, 100, 10, 40);
    write_rollout_values(
        &path,
        &[
            session_meta(PARENT_ID, start, None, None, None),
            first.clone(),
            future.clone(), // a later timestamp before two eligible events
            boundary.clone(),
            last.clone(),
        ],
    );
    let candidate = CodexSourceCandidate {
        fingerprint: source_fingerprint(&path).unwrap(),
        path,
        checkpoint_current: false,
    };
    let mut cache = CodexParseCache::new();
    let snapshot = parse_codex_candidate(&candidate, PARENT_ID, &mut cache).unwrap();
    let again = parse_codex_candidate(&candidate, PARENT_ID, &mut cache).unwrap();
    assert!(Arc::ptr_eq(&snapshot, &again));

    write_rollout_values(
        &rollout_path(&root, ROOT_ID),
        &[
            session_meta(ROOT_ID, cutoff, Some(PARENT_ID), None, None),
            first.clone(),
            first.clone(), // cannot reuse one parent occurrence twice
            boundary.clone(),
        ],
    );
    write_rollout_values(
        &rollout_path(&root, CHILD_ID),
        &[
            session_meta(CHILD_ID, cutoff, Some(PARENT_ID), None, None),
            first,
            boundary,
            future.clone(), // first unmatched event ends replay
            last,           // still billed even though it exists in the parent
        ],
    );
    write_rollout_values(
        &rollout_path(&root, OTHER_ID),
        &[
            session_meta(OTHER_ID, late, Some(PARENT_ID), None, None),
            future,
        ],
    );

    let batch = scan_codex_roots_checkpointed(std::slice::from_ref(&root), &HashMap::new(), false);
    assert!(batch.complete);
    assert_eq!(batch.checkpoints.len(), 4);
    assert_eq!(batch.logs.len(), 7);
    let child_usage = batch
        .logs
        .iter()
        .filter(|log| log.session_id != PARENT_ID)
        .map(|log| {
            (
                log.unique_key.clone(),
                log.input_tokens,
                log.cached_tokens,
                log.output_tokens,
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(
        child_usage,
        vec![
            (format!("codex_v2_{ROOT_ID}_2"), 80, 20, 30),
            (format!("codex_v2_{CHILD_ID}_3"), 70, 30, 20),
            (format!("codex_v2_{CHILD_ID}_4"), 90, 10, 40),
        ]
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn parented_rollout_without_replay_keeps_first_usage() {
    let root = temp_root("codex");
    write_rollout_values(
        &rollout_path(&root, PARENT_ID),
        &[
            session_meta(PARENT_ID, "2026-07-15T00:00:00Z", None, None, None),
            token_event_with(
                Some("2026-07-15T00:00:01Z"),
                (1_000, 800, 100),
                Some((1_000, 800, 100)),
                None,
            ),
            serde_json::json!({
                "timestamp": "2026-07-15T00:00:02Z",
                "type": "event_msg",
                "payload": { "type": "task_complete" }
            }),
        ],
    );
    write_rollout_values(
        &rollout_path(&root, CHILD_ID),
        &[
            session_meta(
                CHILD_ID,
                "2026-07-15T00:00:05Z",
                None,
                Some(PARENT_ID),
                None,
            ),
            token_event_with(
                Some("2026-07-15T00:00:06Z"),
                (700, 400, 80),
                Some((700, 400, 80)),
                None,
            ),
        ],
    );
    let mut logs = Vec::new();
    let batch = scan_codex_roots(std::slice::from_ref(&root), &mut logs);
    assert!(batch.complete);
    assert_eq!(batch.checkpoints.len(), 2);
    assert_eq!(
        logs.iter().filter(|log| log.session_id == CHILD_ID).count(),
        1
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn replay_past_parent_snapshot_waits_until_the_missing_usage_arrives() {
    let root = temp_root("codex");
    let parent_path = rollout_path(&root, PARENT_ID);
    let child_path = rollout_path(&root, CHILD_ID);
    let parent_meta = session_meta(PARENT_ID, "2026-07-15T00:00:00Z", None, None, None);
    let first = token_event_with(Some("2026-07-15T00:00:01Z"), (100, 50, 10), None, None);
    let copied = token_event_with(Some("2026-07-15T00:00:02Z"), (200, 100, 20), None, None);
    write_rollout_values(&parent_path, &[parent_meta.clone(), first.clone()]);
    write_rollout_values(
        &child_path,
        &[
            session_meta(
                CHILD_ID,
                "2026-07-15T00:00:03Z",
                Some(PARENT_ID),
                None,
                None,
            ),
            first.clone(),
            copied.clone(),
            token_event_with(Some("2026-07-15T00:00:04Z"), (300, 150, 30), None, None),
        ],
    );

    let roots = std::slice::from_ref(&root);
    let batch = scan_codex_roots_checkpointed(roots, &HashMap::new(), false);
    assert!(!batch.complete);
    assert_eq!(
        batch
            .deferred_reasons
            .get(&CodexDeferredReason::ParentCutoff),
        Some(&1)
    );
    assert_eq!(batch.checkpoints.len(), 1);
    assert_eq!(batch.logs.len(), 1);
    assert_eq!(batch.logs[0].session_id, PARENT_ID);

    write_rollout_values(&parent_path, &[parent_meta, first, copied]);
    let batch = scan_codex_roots_checkpointed(roots, &HashMap::new(), false);
    assert!(batch.complete);
    assert_eq!(batch.checkpoints.len(), 2);
    assert_eq!(batch.logs.len(), 3);
    let child = batch
        .logs
        .iter()
        .find(|log| log.session_id == CHILD_ID)
        .unwrap();
    assert_eq!(child.unique_key, format!("codex_v2_{CHILD_ID}_3"));
    assert_eq!(child.input_tokens, 50);
    assert_eq!(child.cached_tokens, 50);
    assert_eq!(child.output_tokens, 10);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn lane_dedupe_uses_full_total_and_last_signature() {
    let root = temp_root("codex");
    let first = token_event_with(
        Some("2026-07-15T00:00:01Z"),
        (1_000, 800, 100),
        Some((1_000, 800, 100)),
        Some("lane-a"),
    );
    let same_total_different_last = token_event_with(
        Some("2026-07-15T00:00:02Z"),
        (1_000, 800, 100),
        Some((400, 300, 20)),
        Some("lane-a"),
    );
    write_rollout_values(
        &rollout_path(&root, ROOT_ID),
        &[
            session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
            first.clone(),
            first.clone(),
            same_total_different_last,
            first.clone(),
            first,
        ],
    );
    let mut logs = Vec::new();
    let batch = scan_codex_roots(std::slice::from_ref(&root), &mut logs);
    assert!(batch.complete);
    assert_eq!(logs.len(), 3);
    assert_eq!(logs[1].input_tokens, 100);
    assert_eq!(logs[1].cached_tokens, 300);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn adjacent_cross_lane_replay_is_deduped_but_non_adjacent_recurrence_is_kept() {
    let root = temp_root("codex");
    let signature = token_event_with(
        Some("2026-07-15T00:00:01Z"),
        (1_000, 800, 100),
        Some((1_000, 800, 100)),
        Some("lane-a"),
    );
    let mut adjacent_other_lane = signature.clone();
    adjacent_other_lane["payload"]["rate_limits"]["limit_id"] = Value::String("lane-b".into());
    let middle = token_event_with(
        Some("2026-07-15T00:00:02Z"),
        (1_500, 1_100, 140),
        Some((500, 300, 40)),
        Some("lane-b"),
    );
    let mut later_new_lane = signature.clone();
    later_new_lane["payload"]["rate_limits"]["limit_id"] = Value::String("lane-c".into());
    write_rollout_values(
        &rollout_path(&root, ROOT_ID),
        &[
            session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
            signature,
            adjacent_other_lane,
            middle,
            later_new_lane,
        ],
    );
    let mut logs = Vec::new();
    let batch = scan_codex_roots(std::slice::from_ref(&root), &mut logs);
    assert!(batch.complete);
    assert_eq!(
        logs.len(),
        3,
        "only the adjacent cross-lane replay is zeroed"
    );
    assert_eq!(logs[2].cached_tokens, 800);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn archive_only_rollout_is_scanned_and_later_meta_cannot_replace_root() {
    let root = temp_root("codex");
    write_rollout_values(
        &rollout_path(&root, ROOT_ID),
        &[
            session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
            session_meta(
                OTHER_ID,
                "2026-07-15T00:00:01Z",
                Some(PARENT_ID),
                None,
                None,
            ),
            token_event_with(
                Some("2026-07-15T00:00:02Z"),
                (500, 300, 50),
                Some((500, 300, 50)),
                None,
            ),
        ],
    );
    let mut logs = Vec::new();
    let batch = scan_codex_roots(std::slice::from_ref(&root), &mut logs);
    assert!(batch.complete);
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].session_id, ROOT_ID);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn same_uuid_candidates_with_different_event_timestamps_defer() {
    let root = temp_root("codex");
    let active = root.join("sessions");
    let archived = root.join("archived_sessions");
    fs::create_dir_all(&active).expect("create active fixture root");
    fs::create_dir_all(&archived).expect("create archived fixture root");
    let usage = (1_000, 800, 100);
    for (source_root, timestamp) in [
        (&active, "2026-07-15T00:00:01Z"),
        (&archived, "2026-07-15T01:00:01Z"),
    ] {
        write_rollout_values(
            &rollout_path(source_root, ROOT_ID),
            &[
                session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
                token_event_with(Some(timestamp), usage, Some(usage), None),
            ],
        );
    }

    let batch = scan_codex_roots_checkpointed(&[active, archived], &HashMap::new(), false);
    assert!(!batch.complete);
    assert!(batch.logs.is_empty());
    assert!(batch.checkpoints.is_empty());

    let _ = fs::remove_dir_all(root);
}

#[test]
fn missing_timestamp_and_parent_conflict_defer_without_checkpoint() {
    let root = temp_root("codex");
    write_rollout_values(
        &rollout_path(&root, ROOT_ID),
        &[
            session_meta(
                ROOT_ID,
                "2026-07-15T00:00:00Z",
                Some(PARENT_ID),
                Some(OTHER_ID),
                None,
            ),
            token_event_with(None, (500, 300, 50), Some((500, 300, 50)), None),
        ],
    );
    let batch = scan_codex_roots_checkpointed(std::slice::from_ref(&root), &HashMap::new(), false);
    assert!(!batch.complete);
    assert!(batch.logs.is_empty());
    assert!(batch.checkpoints.is_empty());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn standalone_billable_event_without_timestamp_is_deferred() {
    let root = temp_root("codex");
    write_rollout_values(
        &rollout_path(&root, ROOT_ID),
        &[
            session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
            token_event_with(None, (500, 300, 50), Some((500, 300, 50)), None),
        ],
    );
    let batch = scan_codex_roots_checkpointed(std::slice::from_ref(&root), &HashMap::new(), false);
    assert!(!batch.complete);
    assert!(batch.logs.is_empty());
    assert!(batch.checkpoints.is_empty());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn total_only_events_use_high_water_fallback() {
    let root = temp_root("codex");
    write_rollout_values(
        &rollout_path(&root, ROOT_ID),
        &[
            session_meta(ROOT_ID, "2026-07-15T00:00:00Z", None, None, None),
            token_event_with(Some("2026-07-15T00:00:01Z"), (1_000, 800, 100), None, None),
            token_event_with(
                Some("2026-07-15T00:00:02Z"),
                (1_500, 1_100, 140),
                None,
                None,
            ),
        ],
    );
    let mut logs = Vec::new();
    let batch = scan_codex_roots(std::slice::from_ref(&root), &mut logs);
    assert!(batch.complete);
    assert_eq!(logs.len(), 2);
    assert_eq!(logs[1].input_tokens, 200);
    assert_eq!(logs[1].cached_tokens, 300);
    assert_eq!(logs[1].output_tokens, 40);
    let _ = fs::remove_dir_all(root);
}

/// Builds a Multica-shaped home: `multica_workspaces_<host>/<workspace>/<task>/codex-home`.
const MULTICA_HOST_DIR: &str = "multica_workspaces_desktop-api.multica.ai";

fn multica_task_home(home: &Path, workspace: &str, task: &str) -> PathBuf {
    home.join(MULTICA_HOST_DIR)
        .join(workspace)
        .join(task)
        .join("codex-home")
}

#[test]
fn discovers_multica_task_scoped_codex_homes_in_both_directory_shapes() {
    let home = temp_root("codex");
    // Current daemon layout uses `task-<hex>` names.
    let current = multica_task_home(
        &home,
        "608dca51-1217-4d88-ae77-375428355246",
        "task-e550b24dfba3",
    );
    fs::create_dir_all(current.join("sessions")).unwrap();
    // Older chat-task layout used a bare 8-hex directory name.
    let legacy = multica_task_home(&home, "5ddcee7f-d0b6-49f4-8048-084b579f8fec", "0ce1e6f2");
    fs::create_dir_all(legacy.join("sessions")).unwrap();

    let roots = discover_multica_codex_roots(&home).roots;

    assert!(
        roots.contains(&current.join("sessions")),
        "current task-<hex> layout must be discovered: {roots:?}"
    );
    assert!(
        roots.contains(&legacy.join("sessions")),
        "legacy 8-hex chat layout must be discovered: {roots:?}"
    );
    // Both active and archive roots are offered for every discovered home.
    assert!(roots.contains(&current.join("archived_sessions")));

    fs::remove_dir_all(home).ok();
}

#[test]
fn ignores_unrelated_home_directories() {
    let home = temp_root("codex");
    // A `.codex` home is handled by the caller's static roots, not here.
    fs::create_dir_all(home.join(".codex").join("sessions")).unwrap();
    // Any other product that happens to ship a `codex-home` is not ours.
    fs::create_dir_all(
        home.join("some_other_tool")
            .join("task-1")
            .join("codex-home")
            .join("sessions"),
    )
    .unwrap();

    let roots = discover_multica_codex_roots(&home).roots;

    assert!(
        roots.is_empty(),
        "only multica_workspaces_* roots may be discovered: {roots:?}"
    );

    fs::remove_dir_all(home).ok();
}

#[test]
fn missing_or_empty_multica_workspace_yields_no_roots() {
    let home = temp_root("codex");
    // Present but containing no prepared task yet.
    fs::create_dir_all(home.join(MULTICA_HOST_DIR)).unwrap();

    assert!(discover_multica_codex_roots(&home).roots.is_empty());
    assert!(discover_multica_codex_roots(&home.join("does-not-exist"))
        .roots
        .is_empty());

    fs::remove_dir_all(home).ok();
}

#[test]
fn multica_rollouts_are_scanned_through_the_standard_codex_parser() {
    let home = temp_root("codex");
    let codex_home = multica_task_home(
        &home,
        "608dca51-1217-4d88-ae77-375428355246",
        "task-e550b24dfba3",
    );
    let sessions = codex_home
        .join("sessions")
        .join("2026")
        .join("09")
        .join("12");
    fs::create_dir_all(&sessions).unwrap();
    write_rollout_values(
        &rollout_path(&sessions, ROOT_ID),
        &[
            session_meta(ROOT_ID, "2026-09-12T09:19:00.000Z", None, None, None),
            turn_context("2026-09-12T09:19:01.000Z", "gpt-5.6-sol"),
            token_event(
                "2026-09-12T09:19:02.000Z",
                22622,
                11392,
                300,
                22622,
                11392,
                300,
            ),
        ],
    );

    let roots = discover_multica_codex_roots(&home).roots;
    let batch = scan_codex_roots_checkpointed(&roots, &HashMap::new(), false);

    assert!(batch.complete, "discovered Multica roots must scan cleanly");
    assert_eq!(batch.logs.len(), 1, "one token_count event yields one log");
    let record = &batch.logs[0];
    // 统计口径与直连 Codex 完全一致：`input_tokens` 是扣掉缓存命中后的
    // 新输入，缓存读写单列，不重复并入有效 Token。
    assert_eq!(record.input_tokens, 22622 - 11392);
    assert_eq!(record.output_tokens, 300);
    assert_eq!(record.cached_tokens, 11392);
    assert_eq!(record.input_tokens + record.output_tokens, 11530);
    assert_eq!(record.tool, "codex");
    assert_eq!(record.model, "gpt-5.6-sol");

    fs::remove_dir_all(home).ok();
}

#[test]
fn vanished_multica_task_directory_is_not_a_scan_failure() {
    let home = temp_root("codex");
    let codex_home = multica_task_home(&home, "608dca51-1217-4d88-ae77-375428355246", "task-gone");
    fs::create_dir_all(codex_home.join("sessions")).unwrap();
    let roots = discover_multica_codex_roots(&home).roots;
    assert!(!roots.is_empty());
    // The daemon garbage-collects finished tasks; the tree can disappear
    // between discovery and the rollout read.
    fs::remove_dir_all(&home).unwrap();

    let batch = scan_codex_roots_checkpointed(&roots, &HashMap::new(), false);

    assert!(
        batch.complete,
        "a task directory removed by the Multica GC is expected, not an error"
    );
    assert!(batch.logs.is_empty());
}

/// Real-machine probe: scans the actual Multica task tree on this host.
///
/// Ignored by default because it depends on Multica being installed and on
/// live task directories that the daemon GC may remove at any time. Run
/// explicitly with:
/// `cargo test -- --ignored multica_real_machine_probe --nocapture`
#[test]
#[ignore = "requires a real Multica Desktop installation on this machine"]
fn multica_real_machine_probe() {
    let home = get_home_dir();
    let roots = discover_multica_codex_roots(&home).roots;
    let existing: Vec<&PathBuf> = roots.iter().filter(|root| root.is_dir()).collect();
    println!("discovered roots: {}", roots.len());
    println!("existing roots: {}", existing.len());
    for root in &existing {
        println!("  {root:?}");
    }
    if existing.is_empty() {
        println!("no Multica task-scoped Codex home present; nothing to scan");
        return;
    }

    let batch = scan_codex_roots_checkpointed(&roots, &HashMap::new(), false);
    let input: i64 = batch.logs.iter().map(|log| log.input_tokens).sum();
    let output: i64 = batch.logs.iter().map(|log| log.output_tokens).sum();
    let cached: i64 = batch.logs.iter().map(|log| log.cached_tokens).sum();
    println!(
        "complete={} logs={} input={input} output={output} cached={cached} effective={}",
        batch.complete,
        batch.logs.len(),
        input + output
    );
    assert!(
        batch.complete,
        "real Multica roots must scan without deferral"
    );
    assert!(!batch.logs.is_empty(), "real machine has Multica rollouts");
}

/// The Cindy `userData` directory derived from the fixture home (the
/// platform's per-user app data directory plus the CN build's name).
fn cindy_user_data(home: &Path) -> PathBuf {
    super::super::cindy::cindy_user_data_dirs(home, &[])
        .into_iter()
        .find(|dir| dir.starts_with(home) && dir.ends_with("Cindy"))
        .expect("home-derived Cindy userData directory")
}

fn sessions_day(root: &Path) -> PathBuf {
    let day = root.join("2026").join("10").join("24");
    fs::create_dir_all(&day).unwrap();
    day
}

#[test]
fn discovers_cindy_default_and_account_codex_homes() {
    let home = temp_root("codex");
    let user_data = cindy_user_data(&home);
    let default_home = user_data.join("codex-home");
    fs::create_dir_all(default_home.join("sessions")).unwrap();
    let account_home = user_data
        .join("codex-accounts")
        .join("0f".repeat(32))
        .join("openai");
    fs::create_dir_all(account_home.join("sessions")).unwrap();

    let roots = discover_codex_log_roots_in(&home, &CodexEnvDirs::default());

    assert!(roots.contains(&home.join(".codex").join("sessions")));
    assert!(roots.contains(&default_home.join("sessions")));
    assert!(roots.contains(&default_home.join("archived_sessions")));
    assert!(roots.contains(&account_home.join("sessions")));
    // The global build keeps its own directory next to the CN one.
    assert!(roots
        .iter()
        .any(|root| root.ends_with(Path::new("CindyGlobal/codex-home/sessions"))));
    fs::remove_dir_all(home).ok();
}

#[test]
fn cindy_rollouts_take_deltas_and_count_copied_threads_once() {
    let home = temp_root("codex");
    let codex_sessions = sessions_day(&home.join(".codex").join("sessions"));
    let cindy_sessions = sessions_day(&cindy_user_data(&home).join("codex-home").join("sessions"));
    let first = token_event_with(
        Some("2026-10-24T01:00:01Z"),
        (1_000, 600, 100),
        Some((1_000, 600, 100)),
        None,
    );
    let second = token_event_with(
        Some("2026-10-24T01:00:02Z"),
        (2_500, 1_600, 180),
        Some((1_500, 1_000, 80)),
        None,
    );
    let header = [
        session_meta(ROOT_ID, "2026-10-24T01:00:00Z", None, None, None),
        turn_context("2026-10-24T01:00:00Z", "gpt-5.5"),
    ];
    // Cindy imported the thread from the default home and continued it,
    // so its copy extends the original rollout.
    let mut original = header.to_vec();
    original.push(first.clone());
    write_rollout_values(&rollout_path(&codex_sessions, ROOT_ID), &original);
    let mut copy = header.to_vec();
    copy.extend([first, second]);
    write_rollout_values(&rollout_path(&cindy_sessions, ROOT_ID), &copy);

    let roots = discover_codex_log_roots_in(&home, &CodexEnvDirs::default())
        .into_iter()
        .filter(|root| root.starts_with(&home))
        .collect::<Vec<_>>();
    let batch = scan_codex_roots_checkpointed(&roots, &HashMap::new(), false);

    assert!(batch.complete);
    assert_eq!(batch.logs.len(), 2, "one record per token_count event");
    let input: i64 = batch.logs.iter().map(|log| log.input_tokens).sum();
    let cached: i64 = batch.logs.iter().map(|log| log.cached_tokens).sum();
    let output: i64 = batch.logs.iter().map(|log| log.output_tokens).sum();
    // Sums equal the final cumulative total, not the sum of both copies'
    // totals or of the cumulative snapshots.
    assert_eq!(input + cached, 2_500);
    assert_eq!(cached, 1_600);
    assert_eq!(output, 180);
    fs::remove_dir_all(home).ok();
}

#[test]
fn cindy_fork_of_a_default_home_thread_skips_the_replayed_history() {
    let home = temp_root("codex");
    let codex_sessions = sessions_day(&home.join(".codex").join("sessions"));
    let cindy_sessions = sessions_day(&cindy_user_data(&home).join("codex-home").join("sessions"));
    let inherited = token_event_with(
        Some("2026-10-24T01:00:01Z"),
        (1_000, 800, 100),
        Some((1_000, 800, 100)),
        None,
    );
    write_rollout_values(
        &rollout_path(&codex_sessions, PARENT_ID),
        &[
            session_meta(PARENT_ID, "2026-10-24T01:00:00Z", None, None, None),
            turn_context("2026-10-24T01:00:00Z", "gpt-5.5"),
            inherited.clone(),
            serde_json::json!({
                "timestamp": "2026-10-24T01:00:03Z",
                "type": "event_msg",
                "payload": { "type": "task_complete" }
            }),
        ],
    );
    write_rollout_values(
        &rollout_path(&cindy_sessions, CHILD_ID),
        &[
            session_meta(
                CHILD_ID,
                "2026-10-24T01:00:02Z",
                Some(PARENT_ID),
                None,
                None,
            ),
            turn_context("2026-10-24T01:00:02Z", "gpt-5.5"),
            inherited,
            token_event_with(
                Some("2026-10-24T01:00:04Z"),
                (1_600, 1_200, 150),
                Some((600, 400, 50)),
                None,
            ),
        ],
    );

    let roots = discover_codex_log_roots_in(&home, &CodexEnvDirs::default());
    let batch = scan_codex_roots_checkpointed(&roots, &HashMap::new(), false);

    assert!(batch.complete);
    let child = batch
        .logs
        .iter()
        .filter(|log| log.session_id == CHILD_ID)
        .collect::<Vec<_>>();
    assert_eq!(
        child.len(),
        1,
        "the replayed parent event is not counted again"
    );
    assert_eq!(child[0].input_tokens, 200);
    assert_eq!(child[0].cached_tokens, 400);
    assert_eq!(child[0].output_tokens, 50);
    fs::remove_dir_all(home).ok();
}

#[test]
fn configured_codex_dirs_accept_homes_and_session_dirs() {
    let home = temp_root("codex");
    let codex_home = home.join("custom-codex-home");
    fs::create_dir_all(codex_home.join("sessions")).unwrap();
    let sessions_only = home.join("other").join("sessions");
    fs::create_dir_all(&sessions_only).unwrap();
    let plain = home.join("exported-rollouts");
    fs::create_dir_all(&plain).unwrap();

    let roots = configured_codex_roots(
        &[
            codex_home.to_string_lossy().to_string(),
            sessions_only.to_string_lossy().to_string(),
            "~/exported-rollouts".to_string(),
            "relative/dir".to_string(),
            "%TOKENLEDGER_TEST_UNSET_VARIABLE%/sessions".to_string(),
            "  ".to_string(),
        ],
        &home,
    );

    assert_eq!(
        roots,
        vec![
            codex_home.join("sessions"),
            codex_home.join("archived_sessions"),
            sessions_only,
            plain,
        ]
    );
    fs::remove_dir_all(home).ok();
}

/// 设了 `CODEX_HOME` 以后两处都读：新目录里的用量不漏，`~/.codex` 里的历史不丢。
#[test]
fn codex_home_and_the_default_home_are_both_scanned() {
    let home = temp_root("codex_home");
    let moved = home.join("moved/codex");
    let codex_home = Some(moved.clone());
    fs::create_dir_all(home.join(".codex/sessions")).unwrap();
    fs::create_dir_all(moved.join("sessions")).unwrap();
    write_rollout(&rollout_path(&home.join(".codex/sessions"), ROOT_ID), 1);
    write_thread_rollout(
        &rollout_path(&moved.join("sessions"), CHILD_ID),
        CHILD_ID,
        1,
    );

    let roots = discover_codex_log_roots_in(
        &home,
        &CodexEnvDirs {
            codex_home,
            ..CodexEnvDirs::default()
        },
    );
    let mut logs = Vec::new();
    let batch = scan_codex_roots(&roots, &mut logs);

    assert!(batch.complete);
    let sessions: HashSet<&str> = logs.iter().map(|log| log.session_id.as_str()).collect();
    assert_eq!(sessions, HashSet::from([ROOT_ID, CHILD_ID]));
    fs::remove_dir_all(home).ok();
}

/// `CODEX_HOME` 指到默认目录、编排器的隔离目录或它们的软链接时，同一批会话只读一次。
#[test]
fn a_codex_home_reached_by_two_paths_is_scanned_once() {
    let home = temp_root("codex_alias");
    let task = multica_task_home(&home, "workspace-id", "task-1234");
    fs::create_dir_all(home.join(".codex/sessions")).unwrap();
    fs::create_dir_all(task.join("sessions")).unwrap();
    write_rollout(&rollout_path(&home.join(".codex/sessions"), ROOT_ID), 1);
    write_thread_rollout(&rollout_path(&task.join("sessions"), CHILD_ID), CHILD_ID, 1);
    let count = |codex_home: Option<PathBuf>| {
        let roots = discover_codex_log_roots_in(
            &home,
            &CodexEnvDirs {
                codex_home,
                ..CodexEnvDirs::default()
            },
        );
        let existing = roots.iter().filter(|root| root.is_dir()).count();
        let mut logs = Vec::new();
        scan_codex_roots(&roots, &mut logs);
        (existing, logs.len())
    };
    let baseline = count(None);
    assert_eq!(baseline, (2, 2));
    assert_eq!(count(Some(home.join(".codex"))), baseline);
    assert_eq!(count(Some(home.join(".codex/../.codex/"))), baseline);
    assert_eq!(count(Some(task.clone())), baseline);
    #[cfg(unix)]
    for (name, target) in [("link-default", home.join(".codex")), ("link-task", task)] {
        let link = home.join(name);
        std::os::unix::fs::symlink(target, &link).unwrap();
        assert_eq!(count(Some(link)), baseline, "{name}");
    }
    fs::remove_dir_all(home).ok();
}

/// Real-machine probe: scans the Cindy Codex homes on this host.
///
/// `cargo test -- --ignored cindy_real_machine_probe --nocapture`
/// Only aggregate counters are printed.
#[test]
#[ignore = "requires a real Cindy installation on this machine"]
fn cindy_real_machine_probe() {
    let roots = super::super::cindy::cindy_codex_roots(
        &get_home_dir(),
        &super::super::cindy::cindy_env_app_data_dirs(),
    );
    let existing: Vec<&PathBuf> = roots.iter().filter(|root| root.is_dir()).collect();
    println!("existing Cindy Codex roots: {}", existing.len());
    if existing.is_empty() {
        println!("no Cindy Codex home present; nothing to scan");
        return;
    }
    let batch = scan_codex_roots_checkpointed(&roots, &HashMap::new(), false);
    let threads: HashSet<&str> = batch
        .logs
        .iter()
        .map(|log| log.session_id.as_str())
        .collect();
    let input: i64 = batch.logs.iter().map(|log| log.input_tokens).sum();
    let cached: i64 = batch.logs.iter().map(|log| log.cached_tokens).sum();
    let output: i64 = batch.logs.iter().map(|log| log.output_tokens).sum();
    println!(
        "complete={} threads={} logs={} input={input} cached={cached} output={output}",
        batch.complete,
        threads.len(),
        batch.logs.len()
    );
}
