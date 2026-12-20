//! `scanner::tests` 的 scale_gate 分片（原 `scanner/tests.rs` 里的 `scanner_scale_gate_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use std::collections::HashMap;
use std::time::Instant;

#[derive(Clone, Debug, PartialEq, Eq)]
struct CodexDbGateStats {
    user_version: i64,
    codex_rows: i64,
    input_tokens: i64,
    output_tokens: i64,
    cached_tokens: i64,
    cache_write_tokens: i64,
    v1_keys: i64,
    v2_keys: i64,
    ready_purges: i64,
    staged_purges: i64,
    non_codex_rows: i64,
}

fn codex_db_gate_stats(conn: &Connection) -> CodexDbGateStats {
    let user_version = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read schema version from authorized DB copy");
    let (
        codex_rows,
        input_tokens,
        output_tokens,
        cached_tokens,
        cache_write_tokens,
        v1_keys,
        v2_keys,
    ) = conn
        .query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(input_tokens), 0),
                    COALESCE(SUM(output_tokens), 0),
                    COALESCE(SUM(cached_tokens), 0),
                    COALESCE(SUM(cache_write_tokens), 0),
                    COALESCE(SUM(CASE WHEN unique_key NOT LIKE 'codex_v2_%' THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN unique_key LIKE 'codex_v2_%' THEN 1 ELSE 0 END), 0)
             FROM token_logs WHERE tool = 'codex'",
            [],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                ))
            },
        )
        .expect("read Codex totals from authorized DB copy");
    let (ready_purges, staged_purges) = conn
        .query_row(
            "SELECT COALESCE(SUM(CASE WHEN ready = 1 THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN ready = 0 THEN 1 ELSE 0 END), 0)
             FROM pending_cloud_purges WHERE tool = 'codex'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("read Codex purge state from authorized DB copy");
    let non_codex_rows = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE tool != 'codex'",
            [],
            |row| row.get(0),
        )
        .expect("count non-Codex rows in authorized DB copy");
    CodexDbGateStats {
        user_version,
        codex_rows,
        input_tokens,
        output_tokens,
        cached_tokens,
        cache_write_tokens,
        v1_keys,
        v2_keys,
        ready_purges,
        staged_purges,
        non_codex_rows,
    }
}

fn configured_real_db_path() -> PathBuf {
    const APP_ID: &str = "com.jeidorf.tokenledger";
    if let Some(path) = std::env::var_os("TOKENLEDGER_APPDATA") {
        return PathBuf::from(path).join("tokenboard.db");
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| dirs::data_dir().unwrap_or_default())
            .join(APP_ID)
            .join("tokenboard.db")
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(APP_ID)
                .join("tokenboard.db");
        }
        dirs::data_dir()
            .unwrap_or_default()
            .join(APP_ID)
            .join("tokenboard.db")
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        dirs::data_dir()
            .unwrap_or_default()
            .join(APP_ID)
            .join("tokenboard.db")
    }
}

fn authorized_codex_rebuild_copy_path() -> PathBuf {
    assert_eq!(
        std::env::var("TOKENLEDGER_RUN_REAL_SCAN_GATE").as_deref(),
        Ok("1"),
        "set TOKENLEDGER_RUN_REAL_SCAN_GATE=1 to authorize local source reads"
    );
    let db_path = PathBuf::from(
        std::env::var_os("TOKENLEDGER_CODEX_REBUILD_DB_COPY")
            .expect("set TOKENLEDGER_CODEX_REBUILD_DB_COPY to an absolute database-copy path"),
    );
    assert!(db_path.is_absolute(), "database-copy path must be absolute");
    let link_metadata =
        fs::symlink_metadata(&db_path).expect("authorized database copy must already exist");
    assert!(
        link_metadata.file_type().is_file(),
        "authorized database copy must be a regular file, not a directory or symlink"
    );
    let canonical_copy = fs::canonicalize(&db_path).expect("canonicalize database-copy path");
    let real_db_path = configured_real_db_path();
    if real_db_path.exists() {
        let canonical_real =
            fs::canonicalize(&real_db_path).expect("canonicalize real AppData database path");
        assert_ne!(
            canonical_copy, canonical_real,
            "refusing to run the rebuild gate on the real AppData database"
        );
        let copy_identity = source_fingerprint(&canonical_copy)
            .expect("fingerprint authorized database copy")
            .source_identity;
        let real_identity = source_fingerprint(&canonical_real)
            .expect("fingerprint real AppData database")
            .source_identity;
        assert_ne!(
            copy_identity, real_identity,
            "refusing a hard link to the real AppData database"
        );
    }
    canonical_copy
}

fn codex_rebuild_inventory() -> HashSet<String> {
    let codex_home = get_home_dir().join(".codex");
    let mut inventory = HashSet::new();
    for root in [
        codex_home.join("sessions"),
        codex_home.join("archived_sessions"),
    ] {
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(root) {
            let entry = entry.expect("walk complete Codex inventory for rebuild gate");
            let path = entry.path();
            if !is_codex_rollout(path) {
                continue;
            }
            if let Some(legacy_session_id) = codex_legacy_session_id(path) {
                inventory.insert(legacy_session_id);
            }
            if let Some(root_session_id) = codex_thread_id_from_path(path) {
                inventory.insert(root_session_id);
            }
        }
    }
    inventory
}

fn current_v1_codex_rows(conn: &Connection, machine_id: &str) -> HashMap<String, String> {
    conn.prepare(
        "SELECT unique_key, session_id FROM token_logs
         WHERE tool = 'codex'
           AND unique_key NOT LIKE 'codex_v2_%'
           AND (machine_id = ?1 OR machine_id = '')",
    )
    .expect("prepare v1 Codex row query")
    .query_map([machine_id], |row| Ok((row.get(0)?, row.get(1)?)))
    .expect("query v1 Codex rows")
    .collect::<rusqlite::Result<HashMap<_, _>>>()
    .expect("collect v1 Codex rows")
}

fn current_codex_purge_state(conn: &Connection, machine_id: &str) -> (i64, i64) {
    conn.query_row(
        "SELECT COALESCE(SUM(CASE WHEN ready = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN ready = 0 THEN 1 ELSE 0 END), 0)
         FROM pending_cloud_purges
         WHERE tool = 'codex' AND machine_id = ?1",
        [machine_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .expect("read current-machine Codex purge state")
}

#[test]
#[ignore = "explicit release performance gate"]
fn provider_keyset_queries_stay_indexed_at_scale() {
    let conn = Connection::open_in_memory().expect("open scale fixture");
    conn.execute_batch(
        "CREATE TABLE numeric_usage (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
         WITH RECURSIVE rows(id) AS (
             SELECT 1 UNION ALL SELECT id + 1 FROM rows WHERE id < 1000000
         ) INSERT INTO numeric_usage SELECT id, 'usage' FROM rows;
         CREATE TABLE message (
             id TEXT PRIMARY KEY,
             time_updated INTEGER NOT NULL,
             data TEXT NOT NULL
         );
         WITH RECURSIVE rows(id) AS (
             SELECT 1 UNION ALL SELECT id + 1 FROM rows WHERE id < 100000
         ) INSERT INTO message
           SELECT printf('msg_%012d', id), id, '{\"tokens\":{\"input\":1}}' FROM rows;",
    )
    .expect("seed provider scale fixture");

    let numeric_plan: String = conn
        .query_row(
            "EXPLAIN QUERY PLAN SELECT id, payload FROM numeric_usage
             WHERE id > 999990 ORDER BY id",
            [],
            |row| row.get(3),
        )
        .expect("numeric cursor plan");
    let text_plan: String = conn
        .query_row(
            "EXPLAIN QUERY PLAN SELECT id, time_updated, data FROM message
             WHERE id > 'msg_000000099488' ORDER BY id",
            [],
            |row| row.get(3),
        )
        .expect("text cursor plan");
    assert!(
        numeric_plan.contains("INTEGER PRIMARY KEY"),
        "{numeric_plan}"
    );
    assert!(
        text_plan.contains("sqlite_autoindex_message_1"),
        "{text_plan}"
    );

    let started = Instant::now();
    for _ in 0..100 {
        let numeric_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM numeric_usage WHERE id > 999990",
                [],
                |row| row.get(0),
            )
            .expect("numeric tail count");
        let text_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM message WHERE id > 'msg_000000099488'",
                [],
                |row| row.get(0),
            )
            .expect("text tail count");
        assert_eq!(numeric_count, 10);
        assert_eq!(text_count, 512);
    }
    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_millis(250),
        "200 indexed tail queries took {elapsed:?}"
    );
    println!(
        "provider cursor scale gate: 1m numeric + 100k text rows, 200 tail queries in {elapsed:?}"
    );
}

#[test]
#[ignore = "reads explicitly authorized local provider sources"]
fn authorized_real_scan_second_pass_is_bounded() {
    assert_eq!(
        std::env::var("TOKENLEDGER_RUN_REAL_SCAN_GATE").as_deref(),
        Ok("1"),
        "set TOKENLEDGER_RUN_REAL_SCAN_GATE=1 to authorize local source reads"
    );
    let root = std::env::temp_dir().join(format!(
        "tokenledger-real-scan-gate-{}-{}",
        std::process::id(),
        Local::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    fs::create_dir_all(&root).expect("create real scan gate directory");
    let db_path = root.join("tokenboard.db");
    crate::db::init_test_db(&db_path).expect("initialize real scan gate DB");

    let first_started = Instant::now();
    let first = run_scan(&db_path).expect("first real source scan");
    let first_elapsed = first_started.elapsed();
    let second_started = Instant::now();
    let second = run_scan(&db_path).expect("second real source scan");
    let second_elapsed = second_started.elapsed();

    assert!(
        second_elapsed < Duration::from_secs(5),
        "stable second scan took {second_elapsed:?}"
    );
    println!(
        "real scan gate: first={first_elapsed:?}/{} changes, second={second_elapsed:?}/{} changes",
        first.inserted, second.inserted
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
#[ignore = "mutates only an explicitly authorized copy of the local TokenLedger database"]
fn authorized_codex_rebuild_database_copy_gate() {
    let db_path = authorized_codex_rebuild_copy_path();
    let pre_migration = Connection::open_with_flags(
        &db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .expect("open authorized DB copy read-only before migration");
    let pre_migration_version: i64 = pre_migration
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read pre-migration schema version");
    assert!(
        pre_migration_version <= 9,
        "the rebuild rehearsal accepts only a pre-v9 copy or a resumable v9 rehearsal copy"
    );
    drop(pre_migration);
    let machine_id = hostname::get()
        .expect("read hostname for the Codex rebuild gate")
        .to_string_lossy()
        .trim()
        .to_string();
    assert!(
        !machine_id.is_empty() && machine_id != "unknown_machine",
        "Codex rebuild gate requires a trustworthy hostname"
    );
    let inventory = codex_rebuild_inventory();
    assert!(
        !inventory.is_empty(),
        "Codex rebuild gate requires a non-empty active/archive rollout inventory"
    );

    crate::db::init_db(&db_path).expect("migrate authorized DB copy through schema v9");
    let conn = crate::db::get_connection(&db_path).expect("open migrated DB copy");
    let before = codex_db_gate_stats(&conn);
    if pre_migration_version == 9 {
        assert!(
            before.staged_purges == 1
                || (before.ready_purges == 1 && before.v1_keys == 0 && before.v2_keys > 0),
            "a v9 rehearsal copy must be staged for rebuild or already rebuilt"
        );
    }
    let before_v1 = current_v1_codex_rows(&conn, &machine_id);
    let covered_before = before_v1
        .iter()
        .filter(|(_, session_id)| inventory.contains(*session_id))
        .map(|(key, session_id)| (key.clone(), session_id.clone()))
        .collect::<HashMap<_, _>>();
    let orphan_before = before_v1
        .iter()
        .filter(|(_, session_id)| !inventory.contains(*session_id))
        .map(|(key, session_id)| (key.clone(), session_id.clone()))
        .collect::<HashMap<_, _>>();
    println!(
        "Codex rebuild DB copy before scan: pre_migration_version={pre_migration_version}, {before:?}, covered_v1={}, orphan_v1={}",
        covered_before.len(),
        orphan_before.len()
    );
    drop(conn);

    let first_started = Instant::now();
    let first = run_scan(&db_path).expect("run first rebuild scan on authorized DB copy");
    let first_elapsed = first_started.elapsed();
    let conn = crate::db::get_connection(&db_path).expect("reopen DB copy after first scan");
    let after_first = codex_db_gate_stats(&conn);
    let after_first_v1 = current_v1_codex_rows(&conn, &machine_id);
    let covered_after_first = after_first_v1
        .iter()
        .filter(|(_, session_id)| inventory.contains(*session_id))
        .collect::<HashMap<_, _>>();
    let orphan_after_first = after_first_v1
        .iter()
        .filter(|(_, session_id)| !inventory.contains(*session_id))
        .map(|(key, session_id)| (key.clone(), session_id.clone()))
        .collect::<HashMap<_, _>>();
    let first_purge_state = current_codex_purge_state(&conn, &machine_id);
    println!(
        "Codex rebuild DB copy after first scan: elapsed={first_elapsed:?}, persisted_changes={}, stats={after_first:?}, covered_v1={}, orphan_v1={}",
        first.inserted,
        covered_after_first.len(),
        orphan_after_first.len()
    );
    assert!(
        !first.codex_rebuild_deferred,
        "the authorized source inventory must complete; deferred_files={}",
        first.codex_rebuild_failed_files
    );
    assert_eq!(after_first.user_version, 9, "schema must finish at v9");
    assert_eq!(
        first_purge_state,
        (1, 0),
        "the current-machine Codex purge must be ready only after the atomic rebuild"
    );
    assert!(
        covered_after_first.is_empty(),
        "all v1 rows covered by the active/archive inventory must be replaced"
    );
    assert_eq!(
        orphan_after_first, orphan_before,
        "v1 rows whose rollout is no longer available must be retained as orphans"
    );
    assert!(
        after_first.non_codex_rows >= before.non_codex_rows,
        "the rebuild must not remove non-Codex rows"
    );
    drop(conn);

    let second_started = Instant::now();
    let second = run_scan(&db_path).expect("run repeat scan on authorized DB copy");
    let second_elapsed = second_started.elapsed();
    let conn = crate::db::get_connection(&db_path).expect("reopen DB copy after repeat scan");
    let after_second = codex_db_gate_stats(&conn);
    let after_second_v1 = current_v1_codex_rows(&conn, &machine_id);
    let second_purge_state = current_codex_purge_state(&conn, &machine_id);
    println!(
        "Codex rebuild DB copy after second scan: elapsed={second_elapsed:?}, persisted_changes={}, stats={after_second:?}, orphan_v1={}",
        second.inserted,
        after_second_v1.len()
    );
    assert!(!second.codex_rebuild_deferred);
    assert_eq!(after_second.user_version, 9);
    assert_eq!(after_second.v1_keys, after_first.v1_keys);
    assert!(after_second.v2_keys >= after_first.v2_keys);
    assert!(after_second.codex_rows >= after_first.codex_rows);
    assert!(after_second.input_tokens >= after_first.input_tokens);
    assert!(after_second.output_tokens >= after_first.output_tokens);
    assert!(after_second.cached_tokens >= after_first.cached_tokens);
    assert!(after_second.cache_write_tokens >= after_first.cache_write_tokens);
    assert_eq!(after_second.ready_purges, after_first.ready_purges);
    assert_eq!(after_second.staged_purges, after_first.staged_purges);
    assert_eq!(
        after_second_v1, orphan_after_first,
        "the repeat scan must retain exactly the same v1 orphan set"
    );
    assert_eq!(second_purge_state, (1, 0));
    assert!(
        after_second.non_codex_rows >= after_first.non_codex_rows,
        "the repeat scan must not remove non-Codex rows"
    );
    assert!(
        second_elapsed < Duration::from_secs(5),
        "bounded append catch-up scan took {second_elapsed:?}"
    );
}
