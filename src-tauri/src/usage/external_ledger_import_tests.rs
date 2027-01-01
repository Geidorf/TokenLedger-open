use chrono::Local;

use super::*;
use crate::usage::import_store::store_dir;
use crate::usage::imported_ledger::{call_to_row, store_path};
use crate::usage::overlay_test_support::{insert_scan, local_ts, test_app};

pub(super) fn storage(at: DateTime<Local>) -> String {
    at.format("%Y-%m-%d %H:%M:%S").to_string()
}

fn external_ledger_line(at: DateTime<Local>, session: &str, input: i64, output: i64) -> Value {
    json!({
        "t": at.with_timezone(&Utc).to_rfc3339(), "agent": "claude", "provider": "anthropic",
        "host": "api.example.com", "providerKeyName": "work key", "providerKeyId": "fp",
        "providerAccount": "someone@example.com", "model": "claude-sonnet-5",
        "in": input, "out": output, "cache_read": 0, "cache_write": 0, "ms": 2000,
        "status": 200, "session": session, "rid": format!("req-{input}-{output}"),
        "err": "", "ep": "/v1/messages"
    })
}

fn write_external_ledger(root: &Path, lines: &[Value]) -> PathBuf {
    let dir = root.join("external-ledger-home");
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join(SOURCE_FILE);
    let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
    fs::write(&path, text).unwrap();
    path
}

fn merged_totals(db_path: &Path) -> (i64, i64) {
    let conn = gateway_overlay::open_stats_connection(db_path).unwrap();
    conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(input_tokens + output_tokens), 0) FROM token_logs",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .unwrap()
}

#[test]
fn parse_keeps_counted_calls_and_drops_identifying_fields() {
    let (_app, root) = test_app("local_import");
    let at = local_ts(9, 0, 0);
    let mut rejected = external_ledger_line(at, "s", 1, 1);
    rejected["rejected"] = json!(true);
    let mut legacy_rejected = external_ledger_line(at, "s", 2, 1);
    legacy_rejected["provider"] = json!("");
    legacy_rejected["status"] = json!(429);
    let mut other = external_ledger_line(at, "s", 3, 1);
    other["computer"] = json!("abcdef0123456789");
    let mut routed = external_ledger_line(at, "", 7, 8);
    routed["model"] = json!("");
    routed["req"] = json!("openrouter/vendor-model");
    let source = write_external_ledger(
        &root,
        &[
            external_ledger_line(at, "s1", 100, 20),
            external_ledger_line(at, "s1", 100, 20), // the same line twice counts once
            external_ledger_line(at, "s1", 0, 0),
            rejected,
            legacy_rejected,
            other,
            routed,
            json!("not a record"),
        ],
    );
    fs::write(
        &source,
        format!("{}{{broken\n\n", fs::read_to_string(&source).unwrap()),
    )
    .unwrap();

    let (calls, counts) = parse_usage(&source).unwrap();
    assert_eq!(
        counts,
        ParseCounts {
            lines: 9,
            imported: 2,
            invalid: 2,
            zero_tokens: 1,
            rejected: 2,
            other_computer: 1,
            repeated: 1,
        }
    );
    assert_eq!(calls.len(), 2);
    assert!(calls.iter().any(|call| call.model == "claude-sonnet-5"));
    assert!(calls.iter().any(|call| call.model == "vendor-model"));
    let kept = serde_json::to_string(&calls).unwrap();
    for dropped in [
        "api.example.com",
        "work key",
        "someone@example.com",
        "req-",
        "/v1/messages",
    ] {
        assert!(!kept.contains(dropped), "{dropped} must not be kept");
    }
    let _ = fs::remove_dir_all(root);
}

#[test]
fn import_supersedes_session_duplicates_and_adds_unseen_calls_without_touching_source() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    let conn = db::get_connection(&db_path).unwrap();
    insert_scan(&conn, "a", "sess-1", &storage(local_ts(10, 0, 1)), 100, 20);
    insert_scan(&conn, "b", "elsewhere", &storage(local_ts(12, 0, 0)), 5, 5);
    drop(conn);
    assert_eq!(merged_totals(&db_path), (2, 130));

    let source = write_external_ledger(
        &root,
        &[
            external_ledger_line(local_ts(10, 0, 2), "sess-1", 100, 20),
            external_ledger_line(local_ts(11, 0, 0), "", 40, 2),
        ],
    );
    let before = (
        fs::read(&source).unwrap(),
        fs::metadata(&source).unwrap().modified().unwrap(),
    );
    let meta = import_from(&db_path, &source).unwrap();
    assert_eq!(meta.counts.imported, 2);
    assert_eq!(meta.matched_scans, 1);
    assert_eq!(meta.held, 0);
    assert_eq!(meta.duplicate_of_gateway, 0);
    assert_eq!(
        before,
        (
            fs::read(&source).unwrap(),
            fs::metadata(&source).unwrap().modified().unwrap()
        ),
        "the source ledger file is never written"
    );

    // The scanned duplicate is replaced; the unseen call is added once.
    assert_eq!(merged_totals(&db_path), (3, 120 + 42 + 10));
    let conn = gateway_overlay::open_stats_connection(&db_path).unwrap();
    let id: i64 = conn
        .query_row(
            "SELECT id FROM token_logs WHERE input_tokens = 40",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        gateway_overlay::gateway_detail(&conn, id),
        Some(gateway_overlay::GatewayDetail {
            source: "imported-external-ledger".to_string(),
            provider: "anthropic".to_string(),
            latency_ms: Some(2000),
            context: None,
        })
    );
    drop(conn);

    // Importing again replaces the earlier import rather than adding to it.
    import_from(&db_path, &source).unwrap();
    assert_eq!(merged_totals(&db_path), (3, 172));

    clear(&db_path).unwrap();
    assert!(signature(&db_path).is_none());
    assert_eq!(merged_totals(&db_path), (2, 130));
    assert!(source.exists());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn ambiguous_fingerprint_match_is_held_instead_of_merged() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    let conn = db::get_connection(&db_path).unwrap();
    // Two scanned calls with the same tokens, both inside the window, under
    // sessions the source ledger didn't see: which scanned call it is can't be told.
    insert_scan(&conn, "a", "x", &storage(local_ts(10, 0, 0)), 50, 5);
    insert_scan(&conn, "b", "y", &storage(local_ts(10, 0, 1)), 50, 5);
    drop(conn);
    let source = write_external_ledger(
        &root,
        &[external_ledger_line(local_ts(10, 0, 1), "", 50, 5)],
    );
    let meta = import_from(&db_path, &source).unwrap();
    assert_eq!(meta.held, 1);
    assert_eq!(meta.matched_scans, 0);
    assert_eq!(
        merged_totals(&db_path),
        (2, 110),
        "nothing is double counted"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn tokenledger_gateway_row_wins_over_the_same_imported_call() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    let dir = app.app_data_dir().join("gateway");
    fs::create_dir_all(&dir).unwrap();
    let at = local_ts(14, 0, 0);
    let line = json!({
        "ts": at.with_timezone(&Utc).to_rfc3339(), "requestId": "g1", "agent": "claude-code",
        "session": "sess-9", "endpoint": "messages", "provider": "anthropic",
        "requestedModel": "anthropic/claude-sonnet-5", "upstreamModel": "claude-sonnet-5",
        "wire": "messages", "stream": true, "status": 200, "ok": true, "input": 70,
        "output": 7, "cacheRead": 0, "cacheWrite": 0, "latencyMs": 1500, "error": null
    });
    fs::write(dir.join("usage-v1.jsonl"), format!("{line}\n")).unwrap();
    let source = write_external_ledger(&root, &[external_ledger_line(at, "sess-9", 70, 7)]);
    let meta = import_from(&db_path, &source).unwrap();
    assert_eq!(meta.duplicate_of_gateway, 1);
    assert_eq!(merged_totals(&db_path), (1, 77));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn corrupt_store_is_an_error_not_a_pure_scan_view() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    fs::create_dir_all(store_dir(&db_path)).unwrap();
    fs::write(store_path(&db_path), "{oops\n").unwrap();
    assert!(gateway_overlay::open_stats_connection(&db_path).is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn status_reports_presence_without_reading_other_source_files() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    let missing = status_value(&db_path, Some(&root.join("absent")));
    assert_eq!(missing["sourceFound"], json!(false));
    assert_eq!(missing["usageFound"], json!(false));
    assert_eq!(missing["imported"], json!(false));
    let source =
        write_external_ledger(&root, &[external_ledger_line(local_ts(8, 0, 0), "s", 1, 1)]);
    let found = status_value(&db_path, source.parent());
    assert_eq!(found["sourceFound"], json!(true));
    assert_eq!(found["usageFound"], json!(true));
    let _ = fs::remove_dir_all(root);
}

fn pack(text: &str) -> Vec<u8> {
    use std::io::Write;
    let mut packer = flate2::GzBuilder::new()
        .comment(r#"{"start":0,"size":1}"#)
        .write(Vec::new(), flate2::Compression::default());
    packer.write_all(text.as_bytes()).unwrap();
    packer.finish().unwrap()
}

#[test]
fn reimport_keeps_the_calls_moved_into_archived_parts() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    db::init_db(&db_path).unwrap();
    let lines: Vec<Value> = (1..=4)
        .map(|n| external_ledger_line(local_ts(8, n, 0), &format!("s{n}"), n.into(), 1))
        .collect();
    let source = write_external_ledger(&root, &lines);
    assert_eq!(import_from(&db_path, &source).unwrap().counts.imported, 4);

    let archive = source.with_file_name("usage-archive");
    fs::create_dir_all(&archive).unwrap();
    fs::write(
        archive.join("usage-000001.jsonl.gz"),
        pack(&format!("{}\n", lines[0])),
    )
    .unwrap();
    // A part being packed: both copies hold the same line, and the packed one
    // may still be incomplete.
    fs::write(
        archive.join("usage-000002.jsonl"),
        format!("{}\n", lines[1]),
    )
    .unwrap();
    fs::write(archive.join("usage-000002.jsonl.gz"), b"cut").unwrap();
    fs::write(archive.join("usage-3.jsonl"), "not a part\n").unwrap();
    // The third line was moved while it was read: it is in both places.
    fs::write(
        archive.join("usage-000003.jsonl"),
        format!("{}\n", lines[2]),
    )
    .unwrap();
    write_external_ledger(&root, &lines[2..]);

    let meta = import_from(&db_path, &source).unwrap();
    assert_eq!(meta.counts.imported, 4);
    assert_eq!(meta.counts.repeated, 1);
    assert_eq!(meta.counts.invalid, 0);
    assert_eq!(read_rows(&db_path).unwrap().len(), 4);

    // A part that can't be read must not replace the import with less.
    let whole = pack(&format!("{}\n", lines[0]));
    fs::write(
        archive.join("usage-000001.jsonl.gz"),
        &whole[..whole.len() - 12],
    )
    .unwrap();
    assert!(import_from(&db_path, &source).is_err());
    assert_eq!(read_rows(&db_path).unwrap().len(), 4);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_part_packed_after_it_was_listed_is_read_from_its_packed_copy() {
    let (_app, root) = test_app("local_import");
    let dir = root.join("usage-archive");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("usage-000001.jsonl.gz"), pack("moved\n")).unwrap();
    let mut text = String::new();
    open_part(&dir.join("usage-000001.jsonl"))
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    assert_eq!(text, "moved\n");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_file_past_the_line_cap_is_refused_not_imported_in_part() {
    let (_app, root) = test_app("local_import");
    let dir = root.join("huge-usage");
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join(SOURCE_FILE);
    fs::write(&path, "x\n".repeat(MAX_LINES)).unwrap();
    let (_, counts) = parse_usage(&path).unwrap();
    assert_eq!(counts.lines, MAX_LINES);
    fs::write(&path, "x\n".repeat(MAX_LINES + 1)).unwrap();
    assert!(parse_usage(&path).unwrap_err().contains("行"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn an_overlong_line_is_skipped_without_holding_it_whole() {
    let mut text = "y".repeat(MAX_LINE_BYTES * 4);
    text.push('\n');
    text.push_str("z\n");
    let mut reader = std::io::BufReader::new(text.as_bytes());
    let mut buffer = Vec::new();
    assert_eq!(
        read_line_capped(&mut reader, &mut buffer).unwrap(),
        MAX_LINE_BYTES * 4 + 1
    );
    assert_eq!(buffer.len(), MAX_LINE_BYTES + 1);
    buffer.clear();
    assert_eq!(read_line_capped(&mut reader, &mut buffer).unwrap(), 2);
    assert_eq!(buffer, b"z\n");
    buffer.clear();
    assert_eq!(read_line_capped(&mut reader, &mut buffer).unwrap(), 0);
}

#[test]
fn legacy_store_files_are_renamed_and_still_readable() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    let dir = store_dir(&db_path);
    fs::create_dir_all(&dir).unwrap();
    let call = ImportedCall {
        key: "legacy-1".to_string(),
        t: "2026-10-20T00:00:00Z".to_string(),
        agent: "claude".to_string(),
        provider: "anthropic".to_string(),
        model: "claude-sonnet-5".to_string(),
        input: 4,
        out: 2,
        cache_read: 0,
        cache_write: 0,
        ms: 10,
        session: "s".to_string(),
    };
    fs::write(
        dir.join(LEGACY_STORE_FILE),
        format!("{}\n", serde_json::to_string(&call).unwrap()),
    )
    .unwrap();
    fs::write(dir.join(LEGACY_META_FILE), b"{}").unwrap();

    let rows = read_rows(&db_path).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(dir.join(STORE_FILE).exists());
    assert!(!dir.join(LEGACY_STORE_FILE).exists());
    assert!(signature(&db_path).is_some());
    let _ = read_meta(&db_path);
    assert!(dir.join(META_FILE).exists());
    assert!(!dir.join(LEGACY_META_FILE).exists());

    clear(&db_path).unwrap();
    assert!(!dir.join(STORE_FILE).exists());
    assert!(!dir.join(LEGACY_STORE_FILE).exists());
    let _ = fs::remove_dir_all(root);
}

/// 升级时旧文件改名失败，已导入用量仍要能读到，不能当成没导入。
#[test]
fn legacy_store_stays_readable_when_rename_fails() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    let dir = store_dir(&db_path);
    fs::create_dir_all(&dir).unwrap();
    let call = ImportedCall {
        key: "legacy-blocked".to_string(),
        t: "2026-10-20T00:00:00Z".to_string(),
        agent: "claude".to_string(),
        provider: "anthropic".to_string(),
        model: "claude-sonnet-5".to_string(),
        input: 4,
        out: 2,
        cache_read: 0,
        cache_write: 0,
        ms: 10,
        session: "s".to_string(),
    };
    let legacy_store = dir.join(LEGACY_STORE_FILE);
    let legacy_meta = dir.join(LEGACY_META_FILE);
    fs::write(
        &legacy_store,
        format!("{}\n", serde_json::to_string(&call).unwrap()),
    )
    .unwrap();
    fs::write(
        &legacy_meta,
        br#"{"importedAt":"2026-10-20T00:00:00Z","counts":{"lines":1,"imported":1,"invalid":0,"zeroTokens":0,"rejected":0,"otherComputer":0,"repeated":0},"earliest":null,"latest":null,"duplicateOfGateway":0,"matchedScans":0,"held":0}"#,
    )
    .unwrap();

    let blocker = RenameBlocker::hold(&dir, &legacy_store, &legacy_meta);
    let rows = read_rows(&db_path).expect("rename failure must still read the legacy store");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].input_tokens, 4);
    assert_eq!(rows[0].output_tokens, 2);
    assert!(legacy_store.exists());
    assert!(legacy_meta.exists());
    assert!(!dir.join(STORE_FILE).exists());
    assert!(!dir.join(META_FILE).exists());
    assert!(signature(&db_path).is_some());
    assert!(read_meta(&db_path).is_some());

    drop(blocker);
    let rows = read_rows(&db_path).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(dir.join(STORE_FILE).exists());
    assert!(!legacy_store.exists());
    let _ = read_meta(&db_path);
    assert!(dir.join(META_FILE).exists());
    assert!(!legacy_meta.exists());

    clear(&db_path).unwrap();
    let _ = fs::remove_dir_all(root);
}

#[test]
fn calls_without_agent_or_session_use_neutral_defaults() {
    let (_app, root) = test_app("local_import");
    let call = ImportedCall {
        key: "neutral-1".to_string(),
        t: "2026-10-20T00:00:00Z".to_string(),
        agent: String::new(),
        provider: "anthropic".to_string(),
        model: "claude-sonnet-5".to_string(),
        input: 4,
        out: 2,
        cache_read: 0,
        cache_write: 0,
        ms: 10,
        session: String::new(),
    };
    let row = call_to_row(&call, &crate::usage::stats_model::local_storage_time).unwrap();
    assert_eq!(row.tool, "external-ledger");
    assert_eq!(row.request_id, "external-ledger:neutral-1");
    assert_eq!(row.session_id, "external-ledger:neutral-1");
    assert_eq!(
        row.id,
        crate::usage::overlay_row::row_id("external-ledger:neutral-1")
    );
    assert!(!row.real_session);
    let _ = fs::remove_dir_all(root);
}

/// 旧版落盘记录（含旧来源字段、空 agent、无 session）升级后仍可读，
/// 统计按新的中性缺省工具名与会话前缀生成，口径不变。
#[test]
fn legacy_persisted_record_with_old_source_value_stays_readable() {
    let (app, root) = test_app("local_import");
    let db_path = app.db_path();
    let dir = store_dir(&db_path);
    fs::create_dir_all(&dir).unwrap();
    let legacy_source = concat!("imported-", "mag", "pie");
    let line = format!(
        "{{\"key\":\"legacy-key\",\"t\":\"2026-10-20T00:00:00Z\",\"agent\":\"\",\"provider\":\"anthropic\",\"model\":\"claude-sonnet-5\",\"in\":4,\"out\":2,\"cache_read\":0,\"cache_write\":0,\"ms\":10,\"source\":\"{legacy_source}\"}}\n"
    );
    fs::write(dir.join(LEGACY_STORE_FILE), line).unwrap();
    let rows = read_rows(&db_path).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].source, RowSource::ImportedExternalLedger);
    assert_eq!(rows[0].tool, "external-ledger");
    assert_eq!(rows[0].session_id, "external-ledger:legacy-key");
    assert_eq!(rows[0].input_tokens, 4);
    assert_eq!(rows[0].output_tokens, 2);
    assert_eq!(merged_totals(&db_path), (1, 6));
    let _ = fs::remove_dir_all(root);
}

struct RenameBlocker {
    #[cfg(unix)]
    dir: PathBuf,
    #[cfg(unix)]
    mode: u32,
    #[cfg(windows)]
    _holds: Vec<fs::File>,
}

impl RenameBlocker {
    fn hold(dir: &Path, legacy_store: &Path, legacy_meta: &Path) -> Self {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = (legacy_store, legacy_meta);
            let mode = fs::metadata(dir).unwrap().permissions().mode();
            fs::set_permissions(dir, fs::Permissions::from_mode(0o555)).unwrap();
            Self {
                dir: dir.to_path_buf(),
                mode,
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            let _ = dir;
            // Share read only, so rename cannot take delete access on the legacy files.
            let open = |path: &Path| {
                fs::OpenOptions::new()
                    .read(true)
                    .share_mode(0x1)
                    .open(path)
                    .unwrap()
            };
            Self {
                _holds: vec![open(legacy_store), open(legacy_meta)],
            }
        }
    }
}

#[cfg(unix)]
impl Drop for RenameBlocker {
    fn drop(&mut self) {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&self.dir, fs::Permissions::from_mode(self.mode));
    }
}
