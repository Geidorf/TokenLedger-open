//! `scanner::tests` 的 claude 分片（原 `scanner/tests.rs` 里的 `scanner_claude_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use std::fs::{self, File, OpenOptions};
use std::io::Write;

fn write_assistant_line(
    file: &mut File,
    msg_id: &str,
    request_id: &str,
    uuid: &str,
    output_tokens: i64,
) {
    let line = serde_json::json!({
        "type": "assistant",
        "uuid": uuid,
        "requestId": request_id,
        "timestamp": "2026-06-13T03:00:00.000Z",
        "message": {
            "id": msg_id,
            "model": "claude-fable-5",
            "usage": {
                "input_tokens": 5,
                "output_tokens": output_tokens,
                "cache_read_input_tokens": 100,
                "cache_creation_input_tokens": 10
            }
        }
    });
    writeln!(file, "{}", line).unwrap();
}

fn scan_fixture(roots: &[PathBuf], db_path: &Path) -> Result<(ScanOutcome, CheckpointScanStats)> {
    let conn = crate::db::get_connection(db_path)?;
    let checkpoints = crate::db::load_scan_checkpoints(&conn, CLAUDE_CHECKPOINT_SOURCE_KIND)?;
    drop(conn);
    let mut logs = Vec::new();
    let mut pending = Vec::new();
    let stats = scan_claude_roots_checkpointed(roots, &checkpoints, &mut logs, &mut pending);
    let outcome = persist_scan_batch(db_path, logs, pending, Vec::new(), None)?;
    Ok((outcome, stats))
}

#[test]
fn discovers_cli_macos_windows_msix_and_xdg_candidates() {
    let root = temp_root("claude");
    let home = root.join("home");
    let appdata = root.join("roaming");
    let local_appdata = root.join("local");
    let xdg = root.join("xdg");
    let dynamic_package = local_appdata.join("Packages/Claude_preview");
    fs::create_dir_all(&dynamic_package).unwrap();

    let macos = claude_log_candidates_for(ClaudeHostPlatform::Macos, &home, None, None, None);
    assert!(macos.contains(&home.join(".claude/projects")));
    assert!(
        macos.contains(&home.join("Library/Application Support/Claude/local-agent-mode-sessions"))
    );
    assert!(macos
        .contains(&home.join("Library/Application Support/Claude-3p/local-agent-mode-sessions")));

    let windows = claude_log_candidates_for(
        ClaudeHostPlatform::Windows,
        &home,
        Some(&appdata),
        Some(&local_appdata),
        None,
    );
    assert!(windows.contains(&appdata.join("Claude/local-agent-mode-sessions")));
    assert!(windows.contains(&local_appdata.join(
        "Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/local-agent-mode-sessions"
    )));
    assert!(windows
        .contains(&dynamic_package.join("LocalCache/Roaming/Claude-3p/local-agent-mode-sessions")));

    let linux = claude_log_candidates_for(ClaudeHostPlatform::Other, &home, None, None, Some(&xdg));
    assert!(linux.contains(&xdg.join("Claude/local-agent-mode-sessions")));

    fs::remove_dir_all(root).ok();
}

#[test]
fn dedupes_entries_of_same_message_keeping_final_snapshot() {
    let root = temp_root("claude");
    // 夹具布局是测试自己的事：共享助手只建根目录，子目录在这里显式声明。
    fs::create_dir_all(root.join("proj")).unwrap();
    let mut file = File::create(root.join("proj/session-abc.jsonl")).unwrap();
    // One API response split into three content-block entries: usage is
    // repeated, output_tokens grows from the streaming placeholder (1)
    // to the final value (318).
    write_assistant_line(&mut file, "msg_1", "req_1", "u1", 1);
    write_assistant_line(&mut file, "msg_1", "req_1", "u2", 1);
    write_assistant_line(&mut file, "msg_1", "req_1", "u3", 318);
    // A second, independent API call.
    write_assistant_line(&mut file, "msg_2", "req_2", "u4", 42);
    drop(file);

    let mut logs = Vec::new();
    let count = scan_claude_dir(&root, &mut logs);
    assert_eq!(count, 2);
    assert_eq!(logs.len(), 2);

    let first = logs
        .iter()
        .find(|l| l.unique_key == "claude_msg_1_req_1")
        .expect("msg_1 record");
    assert_eq!(first.output_tokens, 318);
    assert_eq!(first.input_tokens, 5);
    assert_eq!(first.cached_tokens, 110);
    assert_eq!(first.cache_write_tokens, 10);
    assert_eq!(first.model, "claude-fable-5");

    let second = logs
        .iter()
        .find(|l| l.unique_key == "claude_msg_2_req_2")
        .expect("msg_2 record");
    assert_eq!(second.output_tokens, 42);

    fs::remove_dir_all(&root).ok();
}

#[test]
fn dedupes_history_entries_copied_across_session_files() {
    let root = temp_root("claude");
    fs::create_dir_all(root.join("proj")).unwrap();
    let mut a = File::create(root.join("proj/session-a.jsonl")).unwrap();
    write_assistant_line(&mut a, "msg_1", "req_1", "u1", 200);
    drop(a);
    // Resumed session: the same message is copied into a new file.
    let mut b = File::create(root.join("proj/session-b.jsonl")).unwrap();
    write_assistant_line(&mut b, "msg_1", "req_1", "u1", 200);
    drop(b);

    let mut logs = Vec::new();
    let count = scan_claude_dir(&root, &mut logs);
    assert_eq!(count, 1);

    fs::remove_dir_all(&root).ok();
}

#[test]
fn dedupes_across_cli_and_cowork_roots_before_persisting() {
    let root = temp_root("claude");
    let cli_root = root.join("cli");
    let cowork_root = root.join("cowork/deep/sandbox");
    fs::create_dir_all(&cli_root).unwrap();
    fs::create_dir_all(&cowork_root).unwrap();
    let db_path = root.join("tokenboard.db");
    crate::db::init_test_db(&db_path).unwrap();

    let mut cli = File::create(cli_root.join("session-cli.jsonl")).unwrap();
    write_assistant_line(&mut cli, "msg_shared", "", "cli-1", 1);
    drop(cli);
    let mut cowork = File::create(cowork_root.join("agent-cowork.jsonl")).unwrap();
    write_assistant_line(&mut cowork, "msg_shared", "", "cowork-1", 318);
    drop(cowork);

    let (outcome, stats) =
        scan_fixture(&[cli_root.clone(), cowork_root.clone()], &db_path).unwrap();
    assert_eq!(outcome.inserted, 1);
    assert_eq!(stats.parsed_files, 2);
    assert_eq!(stats.parsed_records, 1);
    let conn = crate::db::get_connection(&db_path).unwrap();
    let (rows, output): (i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), MAX(output_tokens) FROM token_logs WHERE unique_key = 'claude_msg_shared'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!((rows, output), (1, 318));

    fs::remove_dir_all(root).ok();
}

#[test]
fn appended_final_snapshot_updates_row_and_unchanged_file_is_skipped() {
    let root = temp_root("claude");
    let source_root = root.join("cowork");
    fs::create_dir_all(&source_root).unwrap();
    let db_path = root.join("tokenboard.db");
    crate::db::init_test_db(&db_path).unwrap();
    let log_path = source_root.join("agent-stream.jsonl");

    let mut file = File::create(&log_path).unwrap();
    write_assistant_line(&mut file, "msg_stream", "req_stream", "u1", 1);
    drop(file);
    let (first, first_stats) =
        scan_fixture(std::slice::from_ref(&source_root), &db_path).expect("first Claude scan");
    assert_eq!(first.inserted, 1);
    assert_eq!(first_stats.parsed_files, 1);

    let mut file = OpenOptions::new().append(true).open(&log_path).unwrap();
    write_assistant_line(&mut file, "msg_stream", "req_stream", "u2", 318);
    file.sync_all().unwrap();
    drop(file);
    let (updated, updated_stats) =
        scan_fixture(std::slice::from_ref(&source_root), &db_path).expect("updated Claude scan");
    assert_eq!(
        updated.inserted, 1,
        "the corrected row is a persisted change"
    );
    assert_eq!(updated_stats.parsed_files, 1);
    assert_eq!(updated_stats.parsed_records, 1);

    let conn = crate::db::get_connection(&db_path).unwrap();
    let (rows, output, cache): (i64, i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), MAX(output_tokens), MAX(cached_tokens) FROM token_logs WHERE unique_key = 'claude_msg_stream_req_stream'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!((rows, output, cache), (1, 318, 110));
    drop(conn);

    let (unchanged, unchanged_stats) =
        scan_fixture(std::slice::from_ref(&source_root), &db_path).expect("unchanged Claude scan");
    assert_eq!(unchanged.inserted, 0);
    assert_eq!(unchanged_stats.parsed_files, 0);
    assert_eq!(unchanged_stats.skipped_files, 1);

    fs::remove_dir_all(root).ok();
}

#[test]
#[ignore = "requires an explicit user-local Claude Cowork root"]
fn scans_opt_in_real_cowork_root() {
    let root = std::env::var_os("TOKENLEDGER_CLAUDE_REAL_ROOT")
        .map(PathBuf::from)
        .expect("set TOKENLEDGER_CLAUDE_REAL_ROOT explicitly");
    let canonical = fs::canonicalize(root).expect("resolve real Cowork root");
    assert!(
        discover_claude_log_roots().contains(&canonical),
        "production discovery must include the explicitly selected Cowork root"
    );
    let mut logs = Vec::new();
    let mut pending = Vec::new();
    let stats =
        scan_claude_roots_checkpointed(&[canonical], &HashMap::new(), &mut logs, &mut pending);
    assert!(stats.parsed_files > 0, "real root must contain JSONL files");
    assert!(
        stats.parsed_records > 0,
        "real root must contain usage rows"
    );
    assert_eq!(stats.failed_files, 0);
    println!(
        "real Cowork validation: files={}, deduped_records={}",
        stats.parsed_files, stats.parsed_records
    );
}
