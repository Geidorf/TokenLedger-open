//! 表结构升级测试：迁移到当前 schema 后的存读一致性（原在 `db.rs` 内联，约 1,640 行）。

use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

static TEST_COUNTER: AtomicUsize = AtomicUsize::new(0);

fn legacy_migration_fixture() -> (PathBuf, PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!(
        "tokenledger_old_ledger_#%_{}_{}",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let old_db_path = root.join("Desktop/tokenboard/tokenboard.db");
    let new_db_path = root.join("ledger.db");
    fs::create_dir_all(old_db_path.parent().unwrap()).unwrap();
    init_test_db(&new_db_path).unwrap();

    (root, old_db_path, new_db_path)
}

fn legacy_migration_source(path: &Path) -> Connection {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let conn = Connection::open(path).unwrap();
    conn.execute_batch(
        "CREATE TABLE token_logs (
                tool TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER,
                cached_tokens INTEGER, timestamp TEXT, session_id TEXT, unique_key TEXT
            );",
    )
    .unwrap();
    conn
}

fn insert_legacy_fixture_row(conn: &Connection, key: &str) {
    conn.execute(
        "INSERT INTO token_logs VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            "gemini",
            "fixture-model",
            120,
            45,
            30,
            "2026-10-01 12:34:56",
            "fixture-session",
            key
        ],
    )
    .unwrap();
}

fn legacy_migration_source_files(path: &Path) -> [Option<Vec<u8>>; 4] {
    ["", "-journal", "-wal", "-shm"].map(|suffix| {
        let mut file = path.as_os_str().to_os_string();
        file.push(suffix);
        match fs::read(file) {
            Ok(bytes) => Some(bytes),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => panic!("could not read legacy fixture: {error}"),
        }
    })
}

#[test]
fn legacy_migration_preserves_fields_and_deduplicates() {
    let (root, old_db_path, new_db_path) = legacy_migration_fixture();
    migrate_legacy_db_for_home(&new_db_path, Some(&root)).unwrap();
    assert_eq!(
        legacy_migration_source_files(&old_db_path),
        [None, None, None, None]
    );

    let old_conn = legacy_migration_source(&old_db_path);
    migrate_legacy_db_for_home(&new_db_path, Some(&root)).unwrap();
    let conn = get_connection(&new_db_path).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 0);
    insert_legacy_fixture_row(&old_conn, "fixture-entry");
    drop(old_conn);
    let before = legacy_migration_source_files(&old_db_path);

    for _ in 0..2 {
        migrate_legacy_db_for_home(&new_db_path, Some(&root)).unwrap();
        assert_eq!(table_rows(&conn, "token_logs"), 1);
        assert_eq!(legacy_migration_source_files(&old_db_path), before);
        conn.query_row(
            "SELECT tool, model, input_tokens, output_tokens, cached_tokens, timestamp,
                    session_id, unique_key, cost_usd, machine_id, sync_status FROM token_logs",
            [],
            |row| {
                assert_eq!(row.get::<_, String>(0)?, "gemini");
                assert_eq!(row.get::<_, String>(1)?, "fixture-model");
                assert_eq!(row.get::<_, i64>(2)?, 120);
                assert_eq!(row.get::<_, i64>(3)?, 45);
                assert_eq!(row.get::<_, i64>(4)?, 30);
                assert_eq!(row.get::<_, String>(5)?, "2026-10-01 12:34:56");
                assert_eq!(row.get::<_, String>(6)?, "fixture-session");
                assert_eq!(row.get::<_, String>(7)?, "fixture-entry");
                assert_eq!(row.get::<_, Option<f64>>(8)?, None);
                assert_eq!(
                    row.get::<_, String>(9)?,
                    crate::device_identity::for_db(&new_db_path).unwrap()
                );
                assert_eq!(row.get::<_, i64>(10)?, 0);
                Ok(())
            },
        )
        .unwrap();
    }
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

fn run_legacy_migration_test_child(test: &str, root: &Path, home: Option<&Path>) {
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    command
        .args(["--exact", test])
        .current_dir(root)
        .env("TOKENLEDGER_LEGACY_MIGRATION_TEST_CHILD", "1");
    if let Some(home) = home {
        command.env("HOME", home);
    } else {
        command.env_remove("HOME");
    }
    let output = command.output().unwrap();
    assert!(
        output.status.success()
            && String::from_utf8_lossy(&output.stdout).contains("running 1 test"),
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn legacy_migration_selects_sources_at_the_production_entry_point() {
    if std::env::var_os("TOKENLEDGER_LEGACY_MIGRATION_TEST_CHILD").is_some() {
        migrate_legacy_db(Path::new("../ledger.db")).unwrap();
        return;
    }

    let test =
        "db::tests::schema_upgrade::legacy_migration_selects_sources_at_the_production_entry_point";
    let (root, source, target) = legacy_migration_fixture();
    let cwd = root.join("work");
    insert_legacy_fixture_row(&legacy_migration_source(&source), "fixed-source");
    for (path, key) in [
        (cwd.join("tokenboard.db"), "working-dir"),
        (root.join("other/tokenboard.db"), "other-dir"),
        (
            cwd.join("relative-home/Desktop/tokenboard/tokenboard.db"),
            "relative-home",
        ),
        (cwd.join("Desktop/tokenboard/tokenboard.db"), "empty-home"),
    ] {
        insert_legacy_fixture_row(&legacy_migration_source(&path), key);
    }

    let conn = get_connection(&target).unwrap();
    for home in [Some(Path::new("relative-home")), Some(Path::new("")), None] {
        run_legacy_migration_test_child(test, &cwd, home);
        assert_eq!(table_rows(&conn, "token_logs"), 0, "HOME={home:?}");
    }

    run_legacy_migration_test_child(test, &cwd, Some(&root));
    #[cfg(target_os = "macos")]
    {
        assert_eq!(table_rows(&conn, "token_logs"), 1);
        let key: String = conn
            .query_row("SELECT unique_key FROM token_logs", [], |row| row.get(0))
            .unwrap();
        assert_eq!(key, "fixed-source");
    }
    #[cfg(not(target_os = "macos"))]
    assert_eq!(table_rows(&conn, "token_logs"), 0);

    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn legacy_migration_skips_file_symlinks_but_allows_linked_directories() {
    use std::os::unix::fs::symlink;

    let (root, source, target) = legacy_migration_fixture();
    let moved = root.join("moved");
    fs::rename(source.parent().unwrap(), &moved).unwrap();
    symlink(&moved, source.parent().unwrap()).unwrap();

    let elsewhere = root.join("elsewhere.db");
    insert_legacy_fixture_row(&legacy_migration_source(&elsewhere), "fixture-entry");
    symlink(&elsewhere, &source).unwrap();
    let conn = get_connection(&target).unwrap();
    migrate_legacy_db_for_home(&target, Some(&root)).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 0);

    fs::remove_file(&source).unwrap();
    fs::rename(&elsewhere, &source).unwrap();
    migrate_legacy_db_for_home(&target, Some(&root)).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 1);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn legacy_migration_skips_the_same_canonical_file() {
    let (root, source, _) = legacy_migration_fixture();
    init_test_db(&source).unwrap();
    // If the alias reached import, this sidecar would reject it.
    fs::write(source.with_file_name("tokenboard.db-journal"), b"fixture").unwrap();
    let alias = source.parent().unwrap().join("../tokenboard/tokenboard.db");
    let before = legacy_migration_source_files(&source);
    migrate_legacy_db_for_home(&alias, Some(&root)).unwrap();
    assert_eq!(legacy_migration_source_files(&source), before);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn legacy_migration_rejects_a_hot_rollback_journal_without_touching_files() {
    if std::env::var_os("TOKENLEDGER_LEGACY_MIGRATION_TEST_CHILD").is_some() {
        let conn = Connection::open("Desktop/tokenboard/tokenboard.db").unwrap();
        conn.execute_batch(
            "PRAGMA cache_size = 1;
             BEGIN IMMEDIATE;
             UPDATE token_logs SET model = hex(zeroblob(65536));",
        )
        .unwrap();
        // Leave SQLite's on-disk transaction open as if the old app crashed.
        std::process::exit(0);
    }

    let (root, source, target) = legacy_migration_fixture();
    insert_legacy_fixture_row(&legacy_migration_source(&source), "fixture-entry");
    run_legacy_migration_test_child(
        "db::tests::schema_upgrade::legacy_migration_rejects_a_hot_rollback_journal_without_touching_files",
        &root,
        None,
    );
    let before = legacy_migration_source_files(&source);
    let hot_journal_magic = [0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7];
    assert!(before[1].as_ref().unwrap().starts_with(&hot_journal_magic));
    assert!(migrate_legacy_db_for_home(&target, Some(&root)).is_err());
    assert_eq!(legacy_migration_source_files(&source), before);
    let conn = get_connection(&target).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 0);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn legacy_migration_rejects_a_wal_without_touching_files() {
    let (root, source, target) = legacy_migration_fixture();
    let old_conn = legacy_migration_source(&source);
    insert_legacy_fixture_row(&old_conn, "checkpointed-entry");
    let mode: String = old_conn
        .query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))
        .unwrap();
    assert_eq!(mode, "wal");
    insert_legacy_fixture_row(&old_conn, "wal-entry");

    let before = legacy_migration_source_files(&source);
    assert!(before[1].is_none());
    assert!(!before[2].as_ref().unwrap().is_empty());
    assert!(migrate_legacy_db_for_home(&target, Some(&root)).is_err());
    assert_eq!(legacy_migration_source_files(&source), before);

    let conn = get_connection(&target).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 0);
    drop(conn);
    drop(old_conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn legacy_migration_rolls_back_an_import_failure() {
    let (root, source, target) = legacy_migration_fixture();
    let old_conn = legacy_migration_source(&source);
    insert_legacy_fixture_row(&old_conn, "new-entry");
    insert_legacy_fixture_row(&old_conn, "rejected-entry");
    drop(old_conn);
    let conn = get_connection(&target).unwrap();
    conn.execute_batch(
        "INSERT INTO token_logs
             (tool, model, input_tokens, output_tokens, timestamp, session_id, unique_key)
         VALUES ('gemini', 'existing-model', 80, 20, '2026-10-01', 'existing', 'existing');
         CREATE TRIGGER reject_legacy_row BEFORE INSERT ON token_logs
         WHEN NEW.unique_key = 'rejected-entry'
         BEGIN
             SELECT CASE WHEN EXISTS(SELECT 1 FROM token_logs WHERE unique_key = 'new-entry')
                 THEN RAISE(FAIL, 'injected after insert')
                 ELSE RAISE(ABORT, 'fixture insertion order changed') END;
         END;",
    )
    .unwrap();
    let source_before = legacy_migration_source_files(&source);
    let target_before = ledger_snapshot(&conn);

    let error = migrate_legacy_db_for_home(&target, Some(&root)).unwrap_err();
    assert!(error.to_string().contains("injected after insert"));
    assert_eq!(legacy_migration_source_files(&source), source_before);
    assert_eq!(ledger_snapshot(&conn), target_before);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn legacy_migration_from_fresh_production_init_preserves_imported_rows() {
    if std::env::var_os("TOKENLEDGER_LEGACY_MIGRATION_TEST_CHILD").is_some() {
        init_db_with_legacy_migration(Path::new("ledger.db"), true).unwrap();
        return;
    }

    let root = std::env::temp_dir().join(format!(
        "tokenledger_fresh_migration_{}_{}",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let source = root.join("Desktop/tokenboard/tokenboard.db");
    let target = root.join("ledger.db");
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    insert_legacy_fixture_row(&legacy_migration_source(&source), "fresh-gemini-entry");

    run_legacy_migration_test_child(
        "db::tests::schema_upgrade::legacy_migration_from_fresh_production_init_preserves_imported_rows",
        &root,
        Some(&root),
    );

    let conn = get_connection(&target).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 1);
    let key: String = conn
        .query_row("SELECT unique_key FROM token_logs", [], |row| row.get(0))
        .unwrap();
    assert_eq!(key, "fresh-gemini-entry");
    assert_eq!(user_version(&conn), LATEST_SCHEMA_VERSION);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn legacy_migration_ignores_clean_wal_and_non_hot_journal_files() {
    let (root, source, target) = legacy_migration_fixture();
    let old_conn = legacy_migration_source(&source);
    insert_legacy_fixture_row(&old_conn, "empty-wal-entry");
    drop(old_conn);
    // Some SQLite builds leave an empty WAL and a stale SHM after a clean close.
    fs::write(source.with_file_name("tokenboard.db-wal"), b"").unwrap();
    fs::write(source.with_file_name("tokenboard.db-shm"), vec![0u8; 32768]).unwrap();
    let before = legacy_migration_source_files(&source);
    migrate_legacy_db_for_home(&target, Some(&root)).unwrap();
    let conn = get_connection(&target).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 1);
    assert_eq!(legacy_migration_source_files(&source), before);
    drop(conn);
    fs::remove_dir_all(root).unwrap();

    let (root, source, target) = legacy_migration_fixture();
    let old_conn = legacy_migration_source(&source);
    insert_legacy_fixture_row(&old_conn, "stale-journal-entry");
    drop(old_conn);
    // A recovered rollback journal keeps its file with a reset (non-hot) header.
    fs::write(
        source.with_file_name("tokenboard.db-journal"),
        vec![0u8; 512],
    )
    .unwrap();
    let before = legacy_migration_source_files(&source);
    migrate_legacy_db_for_home(&target, Some(&root)).unwrap();
    let conn = get_connection(&target).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 1);
    assert_eq!(legacy_migration_source_files(&source), before);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn v15_preserves_cumulative_baseline_and_rolls_back_failed_schema() {
    for inject_failure in [false, true] {
        let path = std::env::temp_dir().join(format!(
            "tokenledger_schema_v15_{}_{}.db",
            std::process::id(),
            TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        init_test_db(&path).unwrap();
        let conn = get_connection(&path).unwrap();
        conn.execute_batch("DROP TRIGGER token_logs_dirty_old_bucket_update;
            DROP TRIGGER token_logs_dirty_old_bucket_delete;
            DROP TABLE scan_cloud_sent_identities; DROP TABLE scan_cloud_dirty_buckets;
            ALTER TABLE scan_cumulative_state DROP COLUMN generation;
            INSERT INTO scan_cumulative_state(unique_key,input_tokens,output_tokens,cached_tokens,cache_write_tokens,cost_usd)
            VALUES('fixture',160,90,0,0,0.8); PRAGMA user_version=14;").unwrap();
        if inject_failure {
            conn.execute_batch("CREATE TABLE scan_cloud_dirty_owner(value INTEGER)")
                .unwrap();
        }
        let result = run_schema_upgrades(&conn);
        assert_eq!(result.is_err(), inject_failure);
        let baseline: (i64, i64, f64) = conn
            .query_row(
                "SELECT input_tokens,output_tokens,cost_usd FROM scan_cumulative_state",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(baseline, (160, 90, 0.8));
        assert_eq!(user_version(&conn), if inject_failure { 14 } else { 16 });
        if inject_failure {
            assert!(conn
                .prepare("SELECT generation FROM scan_cumulative_state")
                .is_err());
            assert!(conn
                .prepare("SELECT * FROM scan_cloud_dirty_buckets")
                .is_err());
        } else {
            assert_eq!(
                conn.query_row("SELECT generation FROM scan_cumulative_state", [], |r| r
                    .get::<_, i64>(0))
                    .unwrap(),
                0
            );
            run_schema_upgrades(&conn).unwrap();
            assert_eq!(table_rows(&conn, "scan_cloud_dirty_buckets"), 0);
        }
        drop(conn);
        let _ = fs::remove_file(path);
    }
}

#[test]
fn provider_source_cursors_round_trip_and_advance_atomically() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_source_cursor_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_test_db(&path).expect("initialize test db");

    let mut conn = Connection::open(&path).expect("open test db");
    let tx = conn.transaction().expect("begin cursor transaction");
    upsert_scan_source_cursors(
        &tx,
        &[ScanSourceCursor {
            source_kind: "provider-v1".to_string(),
            source_path: "C:/provider/data.db".to_string(),
            source_identity: "windows:1:2".to_string(),
            cursor_primary: "42".to_string(),
            cursor_secondary: "row-42".to_string(),
            size_bytes: 1024,
            modified_ns: 123,
            parser_version: 1,
        }],
    )
    .expect("upsert cursor");
    tx.commit().expect("commit cursor");

    let cursors = load_scan_source_cursors(&conn).expect("load cursor");
    let cursor = cursors
        .get(&("provider-v1".to_string(), "C:/provider/data.db".to_string()))
        .expect("persisted cursor");
    assert_eq!(cursor.cursor_primary, "42");
    assert_eq!(cursor.cursor_secondary, "row-42");

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn local_detail_indexes_cover_range_and_entity_keyset_paths() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_detail_indexes_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    for name in [
        "token_logs_timestamp_id_idx",
        "token_logs_tool_timestamp_id_idx",
        "token_logs_model_timestamp_id_idx",
        "token_logs_machine_timestamp_id_idx",
        "token_logs_tool_model_machine_timestamp_id_idx",
    ] {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'index' AND name = ?1",
                [name],
                |row| row.get(0),
            )
            .expect("query index metadata");
        assert_eq!(count, 1, "missing detail index {name}");
    }

    let entity_plan: Vec<String> = conn
        .prepare(
            "EXPLAIN QUERY PLAN
             SELECT id FROM token_logs
             WHERE tool = ?1 AND model = ?2 AND machine_id = ?3
               AND timestamp >= ?4 AND timestamp <= ?5
             ORDER BY timestamp DESC, id DESC LIMIT 101",
        )
        .expect("prepare entity query plan")
        .query_map(
            params![
                "codex",
                "gpt-test",
                "mac",
                "2026-07-01 00:00:00",
                "2026-07-31 23:59:59"
            ],
            |row| row.get(3),
        )
        .expect("explain entity query")
        .collect::<Result<Vec<_>>>()
        .expect("collect entity plan");
    assert!(
        entity_plan
            .iter()
            .any(|line| { line.contains("token_logs_tool_model_machine_timestamp_id_idx") }),
        "entity detail query should use the composite keyset index: {entity_plan:?}"
    );

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn existing_database_gets_scan_checkpoint_table_without_data_loss() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_checkpoint_migration_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    let legacy = Connection::open(&path).expect("open legacy database");
    legacy
        .execute_batch(
            "CREATE TABLE token_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tool TEXT NOT NULL,
                model TEXT NOT NULL,
                input_tokens INTEGER NOT NULL,
                output_tokens INTEGER NOT NULL,
                cached_tokens INTEGER DEFAULT 0,
                timestamp TEXT NOT NULL,
                session_id TEXT NOT NULL,
                unique_key TEXT UNIQUE NOT NULL
             );
             INSERT INTO token_logs (
                tool, model, input_tokens, output_tokens, cached_tokens,
                timestamp, session_id, unique_key
             ) VALUES (
                'legacy', 'legacy-model', 1, 2, 0,
                '2026-07-15 00:00:00', 'legacy-session', 'legacy-row'
             );
             PRAGMA user_version = 6;",
        )
        .expect("seed legacy database");
    drop(legacy);

    init_test_db(&path).expect("migrate existing database schema");
    let conn = Connection::open(&path).expect("reopen migrated database");
    let checkpoint_columns: Vec<String> = conn
        .prepare("PRAGMA table_info(scan_checkpoints)")
        .expect("prepare checkpoint columns")
        .query_map([], |row| row.get(1))
        .expect("query checkpoint columns")
        .collect::<Result<Vec<_>>>()
        .expect("collect checkpoint columns");
    assert_eq!(
        checkpoint_columns,
        vec![
            "source_kind",
            "source_path",
            "source_identity",
            "size_bytes",
            "modified_ns",
            "processed_offset",
            "updated_at",
        ]
    );
    let legacy_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE unique_key = 'legacy-row'",
            [],
            |row| row.get(0),
        )
        .expect("count preserved legacy row");
    assert_eq!(legacy_rows, 1);
    assert!(load_scan_checkpoints(&conn, "codex-rollout-jsonl-v1")
        .expect("load empty migrated checkpoints")
        .is_empty());

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v4_reprices_only_scanner_derived_costs() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v4_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "INSERT INTO token_logs
            (tool, model, input_tokens, output_tokens, cached_tokens, timestamp,
             session_id, unique_key, cost_usd, machine_id, sync_status)
         VALUES
            ('trae', 'minimax-m2.7', 100, 10, 80, '2026-07-10 10:00:00',
             's1', 'trae-derived', 0.01, 'm', 1),
            ('opencode', 'provider-model', 100, 10, 0, '2026-07-10 10:00:00',
             's2', 'provider-cost', 0.02, 'm', 1);
         PRAGMA user_version = 3;",
    )
    .expect("seed v3 data");

    run_schema_upgrades(&conn).expect("run v4 upgrade");

    let (derived_cost, derived_sync): (Option<f64>, i64) = conn
        .query_row(
            "SELECT cost_usd, sync_status FROM token_logs WHERE unique_key = 'trae-derived'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("read derived row");
    let provider_cost: Option<f64> = conn
        .query_row(
            "SELECT cost_usd FROM token_logs WHERE unique_key = 'provider-cost'",
            [],
            |row| row.get(0),
        )
        .expect("read provider row");
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read user version");
    let discovered: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM discovered_models
             WHERE (tool = 'trae' AND model_key = 'minimax-m2.7')
                OR (tool = 'opencode' AND model_key = 'provider-model')",
            [],
            |row| row.get(0),
        )
        .expect("count backfilled model discoveries");

    assert_eq!(derived_cost, None);
    assert_eq!(derived_sync, 0);
    assert_eq!(provider_cost, Some(0.02));
    assert_eq!(version, LATEST_SCHEMA_VERSION);
    assert_eq!(discovered, 2);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v5_to_v9_stages_codex_rebuild_without_deleting_existing_rows() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v6_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    let machine_id = hostname::get()
        .expect("read test hostname")
        .to_string_lossy()
        .to_string();
    conn.execute_batch(
        "DELETE FROM pending_cloud_purges;
         INSERT INTO token_logs
            (tool, model, input_tokens, output_tokens, cached_tokens, timestamp,
             session_id, unique_key, cost_usd, machine_id, sync_status)
         VALUES
            ('codex', 'gpt-5.6-sol', 100, 10, 80, '2026-07-10 10:00:00',
             's1', 'codex-stale', 0.01, '', 1),
            ('opencode', 'provider-model', 100, 10, 0, '2026-07-10 10:00:00',
             's2', 'provider-kept', 0.02, 'm', 1);
         PRAGMA user_version = 5;",
    )
    .expect("seed v5 data");
    conn.execute(
        "INSERT INTO pending_cloud_purges (tool, machine_id, ready)
         VALUES ('codex', ?1, 1)",
        [&machine_id],
    )
    .expect("seed legacy actionable purge");

    run_schema_upgrades(&conn).expect("run staged v9 upgrade");

    let codex_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE tool = 'codex'",
            [],
            |row| row.get(0),
        )
        .expect("count codex rows");
    let provider_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE unique_key = 'provider-kept'",
            [],
            |row| row.get(0),
        )
        .expect("count provider rows");
    let staged_codex_purges: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_cloud_purges
             WHERE tool = 'codex' AND machine_id = ?1 AND ready = 0",
            [&machine_id],
            |row| row.get(0),
        )
        .expect("count codex purges");
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read user version");

    assert_eq!(
        codex_rows, 1,
        "staging must retain last-known-good Codex rows"
    );
    assert_eq!(provider_rows, 1);
    assert_eq!(staged_codex_purges, 1);
    assert_eq!(version, LATEST_SCHEMA_VERSION);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v7_cleans_provider_prefixed_models() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v7_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "INSERT INTO token_logs
            (tool, model, input_tokens, output_tokens, cached_tokens, timestamp,
             session_id, unique_key, cost_usd, machine_id, sync_status)
         VALUES
            ('reasonix', 'minimax-cn-anthropic/MiniMax-M3', 100, 10, 0, '2026-08-02 12:00:00',
             's1', 'k1', 0.1, 'm', 1),
            ('claude', 'BC_CLAUD/deepseek-v4-flash', 200, 20, 0, '2026-08-02 12:00:00',
             's2', 'k2', 0.2, 'm', 1);
         INSERT INTO discovered_models (tool, model_key, model, first_seen_at, last_seen_at)
         VALUES
            ('reasonix', 'minimax-cn-anthropic/minimax-m3', 'minimax-cn-anthropic/MiniMax-M3', '2026-08-02 12:00:00', '2026-08-02 12:00:00');
         PRAGMA user_version = 6;",
    )
    .expect("seed v6 prefixed data");

    run_schema_upgrades(&conn).expect("run v7 upgrade");

    let model1: String = conn
        .query_row(
            "SELECT model FROM token_logs WHERE unique_key = 'k1'",
            [],
            |r| r.get(0),
        )
        .expect("read k1 model");
    let model2: String = conn
        .query_row(
            "SELECT model FROM token_logs WHERE unique_key = 'k2'",
            [],
            |r| r.get(0),
        )
        .expect("read k2 model");
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read user version");

    assert_eq!(model1, "MiniMax-M3");
    assert_eq!(model2, "deepseek-v4-flash");
    assert_eq!(version, LATEST_SCHEMA_VERSION);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v8_folds_reasonix_recovery_baselines_into_the_root_session() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v8_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    // Real shape from a Windows profile: the base session plus two forks
    // whose telemetry re-reports it, each with its own baseline row.
    conn.execute_batch(
        "INSERT INTO scan_cumulative_state
            (unique_key, input_tokens, output_tokens, cached_tokens,
             cache_write_tokens, cost_usd, updated_at)
         VALUES
            ('reasonix_20260806-033150.212737500-deepseek-deepseek-v4-pro',
             120280, 8832, 1193728, 0, 0.0816, '2026-08-06T13:21:45.397Z'),
            ('reasonix_20260806-033150.212737500-deepseek-deepseek-v4-pro-recovery-c1d49fa41c445687',
             144497, 12672, 1279744, 0, 0.1153, '2026-08-06T13:21:45.397Z'),
            ('reasonix_20260806-033150.212737500-deepseek-deepseek-v4-pro-7b8579ec21a9-recovery-2fc94e3b0d68012c',
             490546, 48159, 7947776, 0, 0.6656, '2026-08-06T13:21:45.030Z'),
            ('reasonix_desktop-202605280926-1', 33631842, 108273, 0, 0, 5.7126, '2026-07-20T03:58:29.246Z');
         PRAGMA user_version = 7;",
    )
    .expect("seed v7 cumulative state");

    run_schema_upgrades(&conn).expect("run v8 upgrade");

    let (input, output, cached, cost): (i64, i64, i64, Option<f64>) = conn
        .query_row(
            "SELECT input_tokens, output_tokens, cached_tokens, cost_usd
             FROM scan_cumulative_state
             WHERE unique_key = 'reasonix_20260806-033150.212737500-deepseek-deepseek-v4-pro'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .expect("read folded root state");
    let remaining: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM scan_cumulative_state WHERE unique_key LIKE '%recovery%'",
            [],
            |row| row.get(0),
        )
        .expect("count fork rows");
    let untouched: i64 = conn
        .query_row(
            "SELECT input_tokens FROM scan_cumulative_state
             WHERE unique_key = 'reasonix_desktop-202605280926-1'",
            [],
            |row| row.get(0),
        )
        .expect("read unrelated session");

    // The family is a chain, so its true total is the deepest fork's
    // high-water mark, not the sum the ledger used to record.
    assert_eq!(input, 490546);
    assert_eq!(output, 48159);
    assert_eq!(cached, 7947776);
    assert_eq!(cost, Some(0.6656));
    assert_eq!(remaining, 0, "fork baselines are removed");
    assert_eq!(untouched, 33631842, "unrelated sessions keep their state");

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v9_stages_recovery_when_old_v6_left_only_codex_checkpoints() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v9_checkpoint_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "DELETE FROM pending_cloud_purges;
         INSERT INTO scan_checkpoints (
             source_kind, source_path, source_identity,
             size_bytes, modified_ns, processed_offset
         ) VALUES (
             'codex-rollout-jsonl-v1', 'C:/codex/legacy.jsonl', 'legacy-id',
             100, 1, 100
         );
         PRAGMA user_version = 8;",
    )
    .expect("seed checkpoint-only v8 state");

    run_schema_upgrades(&conn).expect("stage checkpoint-only rebuild");

    let machine_id = hostname::get()
        .expect("read test hostname")
        .to_string_lossy()
        .to_string();
    assert!(
        codex_rebuild_pending(&conn, &machine_id).expect("query staged rebuild"),
        "an installation already damaged by old v6 still needs a full recovery scan"
    );
    let checkpoint_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM scan_checkpoints
             WHERE source_kind = 'codex-rollout-jsonl-v1'",
            [],
            |row| row.get(0),
        )
        .expect("count retained checkpoint");
    assert_eq!(checkpoint_count, 1, "staging must not mutate checkpoints");

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v9_disarms_old_v6_purge_even_when_no_codex_rows_or_checkpoints_remain() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v9_old_purge_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    let machine_id = hostname::get()
        .expect("read test hostname")
        .to_string_lossy()
        .to_string();
    conn.execute_batch(
        "DELETE FROM token_logs WHERE tool = 'codex';
         DELETE FROM scan_checkpoints
             WHERE source_kind LIKE 'codex-rollout-jsonl-%';
         DELETE FROM pending_cloud_purges;",
    )
    .expect("clear newer Codex state");
    conn.execute(
        "INSERT INTO pending_cloud_purges (tool, machine_id, ready)
         VALUES ('codex', ?1, 1)",
        [&machine_id],
    )
    .expect("seed old v6 actionable purge");
    conn.pragma_update(None, "user_version", 8)
        .expect("rewind schema marker");

    run_schema_upgrades(&conn).expect("stage old purge recovery");

    assert!(codex_rebuild_pending(&conn, &machine_id).expect("query staged rebuild"));
    let actionable: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_cloud_purges
             WHERE tool = 'codex' AND machine_id = ?1 AND ready = 1",
            [&machine_id],
            |row| row.get(0),
        )
        .expect("count actionable purges");
    assert_eq!(actionable, 0, "v9 must disarm the old destructive queue");

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v9_adds_ready_to_legacy_purge_queue_without_disarming_unrelated_entries() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v9_ready_column_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "DROP TABLE pending_cloud_purges;
         CREATE TABLE pending_cloud_purges (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             tool TEXT NOT NULL,
             machine_id TEXT NOT NULL,
             created_at TEXT NOT NULL DEFAULT (datetime('now')),
             UNIQUE(tool, machine_id)
         );
         INSERT INTO pending_cloud_purges (tool, machine_id)
             VALUES ('claude', 'machine-a');
         PRAGMA user_version = 8;",
    )
    .expect("seed legacy purge queue");

    run_schema_upgrades(&conn).expect("add staged purge state");

    let ready: i64 = conn
        .query_row(
            "SELECT ready FROM pending_cloud_purges
             WHERE tool = 'claude' AND machine_id = 'machine-a'",
            [],
            |row| row.get(0),
        )
        .expect("read migrated ready state");
    assert_eq!(ready, 1, "legacy non-Codex purges remain actionable");
    let ready_column_count: i64 = conn
        .prepare("PRAGMA table_info(pending_cloud_purges)")
        .expect("prepare purge columns")
        .query_map([], |row| row.get::<_, String>(1))
        .expect("query purge columns")
        .filter_map(|name| name.ok())
        .filter(|name| name == "ready")
        .count() as i64;
    assert_eq!(ready_column_count, 1);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v9_does_not_stage_or_mutate_codex_rows_owned_by_another_machine() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v9_other_machine_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    let current_machine = hostname::get()
        .expect("read test hostname")
        .to_string_lossy()
        .to_string();
    let other_machine = format!("{current_machine}-other");
    conn.execute("DELETE FROM pending_cloud_purges", [])
        .expect("clear purge queue");
    conn.execute(
        "INSERT INTO token_logs (
             tool, model, input_tokens, output_tokens, cached_tokens,
             timestamp, session_id, unique_key, machine_id, sync_status,
             cloud_user_id, synced_at
         ) VALUES (
             'codex', 'gpt-test', 1, 2, 3,
             '2026-08-01 00:00:00', 'other-session', 'other-row', ?1, 1,
             'cloud-user', '2026-08-01 01:00:00'
         )",
        [&other_machine],
    )
    .expect("seed another machine row");
    conn.pragma_update(None, "user_version", 8)
        .expect("rewind schema marker");

    run_schema_upgrades(&conn).expect("run v9 migration");

    assert!(!codex_rebuild_pending(&conn, &current_machine).expect("query rebuild marker"));
    let retained: (i64, String, Option<String>) = conn
        .query_row(
            "SELECT sync_status, machine_id, cloud_user_id
             FROM token_logs WHERE unique_key = 'other-row'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("read retained other-machine row");
    assert_eq!(retained, (1, other_machine, Some("cloud-user".to_string())));

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn codex_rebuild_swap_replaces_inventory_and_preserves_orphans_and_other_tools() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_codex_swap_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let mut conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "INSERT INTO pending_cloud_purges (tool, machine_id, ready)
             VALUES ('codex', 'machine-a', 0);
         INSERT INTO token_logs (
             tool, model, input_tokens, output_tokens, cached_tokens,
             timestamp, session_id, unique_key, machine_id, sync_status,
             cloud_user_id, synced_at
         ) VALUES
             ('codex', 'gpt-old', 10, 1, 20, '2026-08-01 00:00:00',
              'legacy-session', 'old-legacy', 'machine-a', 1, 'cloud-user', '2026-08-01 01:00:00'),
             ('codex', 'gpt-old', 20, 2, 30, '2026-08-01 00:01:00',
              'root-session', 'old-root', '', 1, 'cloud-user', '2026-08-01 01:00:00'),
             ('codex', 'gpt-old', 30, 3, 40, '2026-08-01 00:02:00',
              'orphan-session', 'orphan-current', 'machine-a', 1, 'cloud-user', '2026-08-01 01:00:00'),
             ('codex', 'gpt-old', 40, 4, 50, '2026-08-01 00:03:00',
              'legacy-session', 'other-machine', 'machine-b', 1, 'cloud-user', '2026-08-01 01:00:00'),
             ('opencode', 'provider', 50, 5, 0, '2026-08-01 00:04:00',
              'legacy-session', 'other-tool', 'machine-a', 1, 'cloud-user', '2026-08-01 01:00:00');
         INSERT INTO scan_checkpoints (
             source_kind, source_path, source_identity,
             size_bytes, modified_ns, processed_offset
         ) VALUES
             ('codex-rollout-jsonl-v1', 'C:/codex/old.jsonl', 'old', 100, 1, 100),
             ('claude-jsonl-v1', 'C:/claude/kept.jsonl', 'kept', 100, 1, 100);
         INSERT INTO local_stats_cache
             (scope, range_key, device_filter, data_json, updated_at)
         VALUES
             ('local', 'today', 'all', '{}', 1),
             ('cloud', 'today', 'all', '{}', 1),
             ('cloud_yesterday', 'today', 'all', '{}', 1);",
    )
    .expect("seed staged rebuild state");

    let tx = conn.transaction().expect("begin rebuild transaction");
    let deleted = prepare_codex_rebuild_swap(
        &tx,
        "machine-a",
        &CodexRebuildPlan {
            legacy_session_ids: vec!["legacy-session".to_string()],
            root_session_ids: vec!["root-session".to_string()],
        },
        None,
    )
    .expect("prepare Codex swap");
    assert_eq!(deleted, 2);
    tx.execute(
        "INSERT INTO token_logs (
             tool, model, input_tokens, output_tokens, cached_tokens,
             timestamp, session_id, unique_key, machine_id
         ) VALUES (
             'codex', 'gpt-corrected', 7, 8, 9,
             '2026-08-01 00:05:00', 'root-session', 'corrected-root', 'machine-a'
         )",
        [],
    )
    .expect("persist corrected row");
    upsert_scan_checkpoints(
        &tx,
        &[ScanCheckpoint {
            source_kind: "codex-rollout-jsonl-v2".to_string(),
            source_path: "C:/codex/new.jsonl".to_string(),
            source_identity: "new".to_string(),
            size_bytes: 200,
            modified_ns: 2,
            processed_offset: 200,
        }],
    )
    .expect("persist replacement checkpoint");
    complete_codex_rebuild_swap(&tx, "machine-a").expect("complete Codex swap");
    tx.commit().expect("commit Codex swap");

    let old_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs
             WHERE unique_key IN ('old-legacy', 'old-root')",
            [],
            |row| row.get(0),
        )
        .expect("count replaced rows");
    assert_eq!(old_rows, 0);
    let corrected_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE unique_key = 'corrected-root'",
            [],
            |row| row.get(0),
        )
        .expect("count corrected rows");
    assert_eq!(corrected_rows, 1);
    let orphan_sync: (i64, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT sync_status, cloud_user_id, synced_at
             FROM token_logs WHERE unique_key = 'orphan-current'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("read retained orphan");
    assert_eq!(orphan_sync, (0, None, None));
    let other_machine_sync: (i64, Option<String>) = conn
        .query_row(
            "SELECT sync_status, cloud_user_id
             FROM token_logs WHERE unique_key = 'other-machine'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("read other-machine row");
    assert_eq!(other_machine_sync, (1, Some("cloud-user".to_string())));
    let other_tool_sync: (i64, Option<String>) = conn
        .query_row(
            "SELECT sync_status, cloud_user_id
             FROM token_logs WHERE unique_key = 'other-tool'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("read other-tool row");
    assert_eq!(other_tool_sync, (1, Some("cloud-user".to_string())));
    let checkpoints: Vec<(String, String)> = conn
        .prepare(
            "SELECT source_kind, source_path FROM scan_checkpoints
             ORDER BY source_kind, source_path",
        )
        .expect("prepare checkpoint query")
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("query checkpoints")
        .collect::<Result<Vec<_>>>()
        .expect("collect checkpoints");
    assert_eq!(
        checkpoints,
        vec![
            (
                "claude-jsonl-v1".to_string(),
                "C:/claude/kept.jsonl".to_string()
            ),
            (
                "codex-rollout-jsonl-v2".to_string(),
                "C:/codex/new.jsonl".to_string()
            ),
        ]
    );
    let cache_rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM local_stats_cache", [], |row| {
            row.get(0)
        })
        .expect("count invalidated cache rows");
    assert_eq!(cache_rows, 0);
    let ready: i64 = conn
        .query_row(
            "SELECT ready FROM pending_cloud_purges
             WHERE tool = 'codex' AND machine_id = 'machine-a'",
            [],
            |row| row.get(0),
        )
        .expect("read completed purge marker");
    assert_eq!(ready, 1);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn codex_rebuild_swap_keeps_rows_restored_from_before_a_clean_up() {
    let (root, _, path) = legacy_migration_fixture();
    let mut conn = get_connection(&path).unwrap();
    conn.execute_batch(
        "INSERT INTO pending_cloud_purges (tool, machine_id, ready)
             VALUES ('codex', 'machine-a', 0);
         INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                                 timestamp, session_id, unique_key, machine_id)
         VALUES ('codex', 'm', 1, 1, 0, '2026-07-31 23:59:59', 's', 'restored', 'machine-a'),
                ('codex', 'm', 1, 1, 0, '2026-08-01 00:00:00', 's', 'rescanned', 'machine-a');",
    )
    .unwrap();
    let tx = conn.transaction().unwrap();
    // The scan that follows skips everything before the cutoff, so deleting
    // those rows here would lose them for good.
    let deleted = prepare_codex_rebuild_swap(
        &tx,
        "machine-a",
        &CodexRebuildPlan {
            legacy_session_ids: vec![],
            root_session_ids: vec!["s".to_string()],
        },
        Some("2026-08-01 00:00:00"),
    )
    .unwrap();
    assert_eq!(deleted, 1);
    let left: String = tx
        .query_row("SELECT unique_key FROM token_logs", [], |row| row.get(0))
        .unwrap();
    assert_eq!(left, "restored");
    drop(tx);
    drop(conn);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn legacy_migration_leaves_out_what_the_user_cleaned_up() {
    let (root, old_db_path, new_db_path) = legacy_migration_fixture();
    let old_conn = legacy_migration_source(&old_db_path);
    insert_legacy_fixture_row(&old_conn, "fixture-entry");
    drop(old_conn);
    crate::ledger_retention::clean_before(&new_db_path, "2026-10-02".parse().unwrap(), || Ok(()))
        .unwrap();
    migrate_legacy_db_for_home(&new_db_path, Some(&root)).unwrap();
    let conn = get_connection(&new_db_path).unwrap();
    assert_eq!(table_rows(&conn, "token_logs"), 0);
    drop(conn);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn codex_rebuild_swap_rolls_back_all_destructive_changes_on_failure() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_codex_swap_rollback_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let mut conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "INSERT INTO pending_cloud_purges (tool, machine_id, ready)
             VALUES ('codex', 'machine-a', 0);
         INSERT INTO token_logs (
             tool, model, input_tokens, output_tokens, cached_tokens,
             timestamp, session_id, unique_key, machine_id, sync_status,
             cloud_user_id, synced_at
         ) VALUES (
             'codex', 'gpt-old', 10, 1, 20, '2026-08-01 00:00:00',
             'legacy-session', 'rollback-old', 'machine-a', 1,
             'cloud-user', '2026-08-01 01:00:00'
         );
         INSERT INTO scan_checkpoints (
             source_kind, source_path, source_identity,
             size_bytes, modified_ns, processed_offset
         ) VALUES (
             'codex-rollout-jsonl-v1', 'C:/codex/old.jsonl', 'old', 100, 1, 100
         );
         INSERT INTO local_stats_cache
             (scope, range_key, device_filter, data_json, updated_at)
         VALUES ('local', 'today', 'all', '{}', 1);",
    )
    .expect("seed rollback state");

    let tx = conn.transaction().expect("begin rebuild transaction");
    prepare_codex_rebuild_swap(
        &tx,
        "machine-a",
        &CodexRebuildPlan {
            legacy_session_ids: vec!["legacy-session".to_string()],
            root_session_ids: Vec::new(),
        },
        None,
    )
    .expect("prepare destructive swap");
    tx.rollback().expect("simulate failed scan batch");

    let row_state: (i64, Option<String>) = conn
        .query_row(
            "SELECT sync_status, cloud_user_id
             FROM token_logs WHERE unique_key = 'rollback-old'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("read rolled-back row");
    assert_eq!(row_state, (1, Some("cloud-user".to_string())));
    let checkpoint_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM scan_checkpoints", [], |row| {
            row.get(0)
        })
        .expect("count rolled-back checkpoints");
    assert_eq!(checkpoint_count, 1);
    let cache_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM local_stats_cache", [], |row| {
            row.get(0)
        })
        .expect("count rolled-back cache rows");
    assert_eq!(cache_count, 1);
    assert!(codex_rebuild_pending(&conn, "machine-a").expect("query staged marker"));

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v11_relabels_fabricated_minimax_model_rows_without_touching_values() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v11_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "INSERT INTO token_logs
            (tool, model, input_tokens, output_tokens, cached_tokens, timestamp,
             session_id, unique_key, cost_usd, machine_id, sync_status, cloud_user_id, synced_at)
         VALUES
            ('marvis', 'mavis-mavis', 584, 937, 159345, '2026-08-24 09:20:00',
             'mvs_null', 'mavis_mvs_null_1', 0.0, 'm', 1, 'cloud-user', '2026-08-24 09:21:00'),
            ('marvis', 'mavis-explore', 10, 20, 0, '2026-08-24 09:19:00',
             'mvs_x', 'mavis_mvs_x_2', 0.0, 'm', 1, 'cloud-user', '2026-08-24 09:21:00'),
            ('marvis', 'deepseek-v4-pro-external', 5, 6, 0, '2026-08-21 16:46:00',
             'mvs_real', 'mavis_mvs_real_3', 0.0, 'm', 1, 'cloud-user', '2026-08-21 16:47:00'),
            ('minimax', 'MiniMax-M3', 7, 8, 0, '2026-08-21 15:30:00',
             'mvs_named', 'mavis_mvs_named_4', 0.0, 'm', 1, 'cloud-user', '2026-08-21 15:31:00');
         PRAGMA user_version = 10;",
    )
    .expect("seed v10 data");

    run_schema_upgrades(&conn).expect("run v11 upgrade");

    // 拼造出来的两条改判到产生它们的 App，并标为模型未知。
    let relabelled: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs
             WHERE tool = 'minimax' AND model = 'minimax-unknown'",
            [],
            |row| row.get(0),
        )
        .expect("count relabelled rows");
    assert_eq!(relabelled, 2);

    // 数值一个都不能动：错的只是标签，token 本来就是对的。
    let values: (i64, i64, i64) = conn
        .query_row(
            "SELECT input_tokens, output_tokens, cached_tokens FROM token_logs
             WHERE unique_key = 'mavis_mvs_null_1'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("read relabelled row values");
    assert_eq!(values, (584, 937, 159_345));

    // 改写过的行必须重新排队同步，云端 upsert 键是 (user_id, unique_key)，
    // 所以重传就能覆盖掉云端的错误标签，不需要 purge。
    let resync: (i64, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT sync_status, cloud_user_id, synced_at FROM token_logs
             WHERE unique_key = 'mavis_mvs_null_1'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("read relabelled row sync state");
    assert_eq!(resync, (0, None, None));

    // 真实模型名的 marvis 行不能被牵连——那是 MiniMax Code 跑别家模型，
    // 归 marvis 本来就是对的。
    let untouched: (String, i64) = conn
        .query_row(
            "SELECT tool, sync_status FROM token_logs WHERE unique_key = 'mavis_mvs_real_3'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("read genuine marvis row");
    assert_eq!(untouched, ("marvis".to_string(), 1));

    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read user version");
    assert_eq!(version, LATEST_SCHEMA_VERSION);

    // 重跑迁移链必须幂等：不能把已经同步过的行反复打回未同步。
    conn.execute(
        "UPDATE token_logs SET sync_status = 1 WHERE model = 'minimax-unknown'",
        [],
    )
    .expect("mark relabelled rows synced");
    run_schema_upgrades(&conn).expect("rerun upgrades");
    let still_synced: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE model = 'minimax-unknown' AND sync_status = 1",
            [],
            |row| row.get(0),
        )
        .expect("count still-synced rows");
    assert_eq!(still_synced, 2);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v10_drops_inclusive_zcode_rows_and_stages_cloud_purge() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v10_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "INSERT INTO token_logs
            (tool, model, input_tokens, output_tokens, cached_tokens, timestamp,
             session_id, unique_key, cost_usd, machine_id, sync_status)
         VALUES
            ('zcode', 'glm-5.2', 126005, 275, 125568, '2026-08-18 20:00:00',
             's1', 'zcode-old-inclusive', 0.01, 'm', 1),
            ('codex', 'gpt-5.5', 100, 10, 0, '2026-08-18 20:00:00',
             's2', 'codex-untouched', 0.02, 'm', 1);
         PRAGMA user_version = 9;",
    )
    .expect("seed v9 data");

    run_schema_upgrades(&conn).expect("run v10 upgrade");

    let zcode_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE tool = 'zcode'",
            [],
            |row| row.get(0),
        )
        .expect("count zcode rows");
    let codex_rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE unique_key = 'codex-untouched'",
            [],
            |row| row.get(0),
        )
        .expect("count codex row");
    // init_db already staged one under the device id; v10 stages its
    // purge under the hostname the old rows were uploaded with.
    let purges: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_cloud_purges WHERE tool = 'zcode' AND machine_id = ?1",
            [crate::device_identity::legacy_machine_id()],
            |row| row.get(0),
        )
        .expect("count zcode purge");
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read user version");

    assert_eq!(zcode_rows, 0, "inclusive-input zcode rows must be dropped");
    assert_eq!(codex_rows, 1, "other tools must be untouched");
    assert_eq!(purges, 1, "cloud purge must be staged for zcode");
    assert_eq!(version, LATEST_SCHEMA_VERSION);

    // Re-running the migration chain must stay idempotent.
    run_schema_upgrades(&conn).expect("rerun upgrades");
    let purges_again: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_cloud_purges WHERE tool = 'zcode' AND machine_id = ?1",
            [crate::device_identity::legacy_machine_id()],
            |row| row.get(0),
        )
        .expect("count zcode purge after rerun");
    assert_eq!(purges_again, 1);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn v12_rebuilds_legacy_gemini_rows_and_checkpoints() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v12_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_db(&path).expect("initialize test db");

    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "INSERT INTO token_logs
            (tool, model, input_tokens, output_tokens, cached_tokens, timestamp,
             session_id, unique_key, cost_usd, machine_id, sync_status)
         VALUES ('gemini', 'gemini-3.5-flash', 100, 10, 20,
                 '2026-08-18 20:00:00', 's1', 'gemini-old', NULL, 'm', 1);
         INSERT INTO scan_checkpoints
            (source_kind, source_path, source_identity, size_bytes,
             modified_ns, processed_offset)
         VALUES ('gemini-cli-chats-v1', '/tmp/session.jsonl', 'id', 10, 1, 10);
         PRAGMA user_version = 11;",
    )
    .expect("seed legacy Gemini state");

    run_schema_upgrades(&conn).expect("run v12 upgrade");
    let rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE tool = 'gemini'",
            [],
            |row| row.get(0),
        )
        .expect("count Gemini rows");
    let checkpoints: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM scan_checkpoints WHERE source_kind LIKE 'gemini-cli-chats-%'",
            [],
            |row| row.get(0),
        )
        .expect("count Gemini checkpoints");
    let purges: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_cloud_purges WHERE tool = 'gemini'",
            [],
            |row| row.get(0),
        )
        .expect("count Gemini purge");
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read user version");
    assert_eq!(rows, 0);
    assert_eq!(checkpoints, 0);
    assert_eq!(purges, 1);
    assert_eq!(version, LATEST_SCHEMA_VERSION);

    run_schema_upgrades(&conn).expect("rerun v12 upgrade");
    let purges_again: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_cloud_purges WHERE tool = 'gemini'",
            [],
            |row| row.get(0),
        )
        .expect("count Gemini purge after rerun");
    assert_eq!(purges_again, 1);
    drop(conn);
    let _ = fs::remove_file(path);
}

/// Every row of the ledger-side tables, to prove a migration left them
/// untouched.
fn ledger_snapshot(conn: &Connection) -> Vec<String> {
    let mut snapshot = Vec::new();
    for sql in [
        "SELECT * FROM token_logs ORDER BY id",
        "SELECT * FROM scan_checkpoints ORDER BY source_kind, source_path",
        "SELECT * FROM scan_source_cursors ORDER BY source_kind, source_path",
        "SELECT * FROM pending_cloud_purges ORDER BY id",
    ] {
        let mut statement = conn.prepare(sql).expect("prepare snapshot");
        let columns = statement.column_count();
        let mut rows = statement.query([]).expect("query snapshot");
        while let Some(row) = rows.next().expect("snapshot row") {
            let values: Vec<String> = (0..columns)
                .map(|index| {
                    format!(
                        "{:?}",
                        row.get::<_, rusqlite::types::Value>(index)
                            .expect("snapshot value")
                    )
                })
                .collect();
            snapshot.push(values.join("|"));
        }
        snapshot.push(format!("-- {sql}"));
    }
    snapshot
}

fn table_rows(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .expect("count table rows")
}

fn user_version(conn: &Connection) -> i64 {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("read user version")
}

#[test]
fn v13_adds_empty_project_index_tables_without_touching_the_ledger() {
    assert_eq!(PROJECT_INDEX_SCHEMA_VERSION, 13);
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v13_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    init_test_db(&path).expect("initialize test db");

    // Turn it back into a populated v12 database.
    let conn = Connection::open(&path).expect("open test db");
    conn.execute_batch(
        "DROP TABLE local_session_projects;
         DROP TABLE local_project_index_state;
         INSERT INTO token_logs
            (tool, model, input_tokens, output_tokens, cached_tokens, cache_write_tokens,
             timestamp, session_id, unique_key, cost_usd, machine_id, sync_status,
             cloud_user_id, synced_at)
         VALUES ('claude', 'claude-sonnet-4', 100, 10, 30, 5, '2026-09-24 10:00:00',
                 'session-a', 'claude_msg_a', 0.02, 'm', 1, 'user-1', '2026-09-24 10:05:00'),
                ('codex', 'gpt-5', 50, 5, 0, 0, '2026-09-24 11:00:00',
                 'session-b', 'codex_v2_b', NULL, 'm', 0, NULL, NULL);
         INSERT INTO scan_checkpoints
            (source_kind, source_path, source_identity, size_bytes, modified_ns,
             processed_offset)
         VALUES ('claude-jsonl-v2', '/fixture/session-a.jsonl', 'id', 10, 1, 10);
         PRAGMA user_version = 12;",
    )
    .expect("seed v12 database");
    let before = ledger_snapshot(&conn);

    run_schema_upgrades(&conn).expect("upgrade to v13");
    assert_eq!(user_version(&conn), LATEST_SCHEMA_VERSION);
    assert_eq!(table_rows(&conn, "local_session_projects"), 0);
    assert_eq!(table_rows(&conn, "local_project_index_state"), 0);
    assert_eq!(
        ledger_snapshot(&conn),
        before,
        "v13 must not touch the ledger"
    );
    let state_columns: Vec<String> = conn
        .prepare("SELECT name FROM pragma_table_info('local_project_index_state')")
        .expect("prepare state columns")
        .query_map([], |row| row.get(0))
        .expect("query state columns")
        .collect::<Result<Vec<_>>>()
        .expect("collect state columns");
    assert!(state_columns.iter().any(|column| column == "enabled"));
    assert!(!state_columns
        .iter()
        .any(|column| column.contains("path") || column.contains("label")));

    // Idempotent: re-running the chain and a full re-init keep the tables,
    // their rows and the ledger exactly as they are.
    conn.execute_batch(
        "INSERT INTO local_project_index_state (id, enabled, consent_version, generation)
         VALUES (1, 1, 1, 1);
         INSERT INTO local_session_projects
            (tool, session_id, source_family, project_kind, project_key, project_label,
             resolution, generation, resolver_version)
         VALUES ('claude', 'session-a', 'claude', 'named', 'n:fixture', 'Fixture',
                 'folder', 1, 2);",
    )
    .expect("seed project index rows");
    run_schema_upgrades(&conn).expect("rerun upgrades");
    drop(conn);
    init_test_db(&path).expect("re-initialize test db");
    let conn = Connection::open(&path).expect("reopen test db");
    assert_eq!(user_version(&conn), LATEST_SCHEMA_VERSION);
    assert_eq!(table_rows(&conn, "local_session_projects"), 1);
    assert_eq!(table_rows(&conn, "local_project_index_state"), 1);
    assert_eq!(ledger_snapshot(&conn), before);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn legacy_databases_reach_v13_through_the_whole_chain() {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_schema_v13_chain_{}_{}.db",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    let legacy = Connection::open(&path).expect("open legacy database");
    legacy
        .execute_batch(
            "CREATE TABLE token_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tool TEXT NOT NULL,
                model TEXT NOT NULL,
                input_tokens INTEGER NOT NULL,
                output_tokens INTEGER NOT NULL,
                cached_tokens INTEGER DEFAULT 0,
                timestamp TEXT NOT NULL,
                session_id TEXT NOT NULL,
                unique_key TEXT UNIQUE NOT NULL
             );
             INSERT INTO token_logs (
                tool, model, input_tokens, output_tokens, cached_tokens,
                timestamp, session_id, unique_key
             ) VALUES (
                'opencode', 'legacy-model', 1, 2, 0,
                '2026-07-15 00:00:00', 'legacy-session', 'opencode_legacy_row'
             );
             PRAGMA user_version = 11;",
        )
        .expect("seed legacy database");
    drop(legacy);

    init_test_db(&path).expect("migrate legacy database");
    let conn = Connection::open(&path).expect("reopen migrated database");
    assert_eq!(user_version(&conn), LATEST_SCHEMA_VERSION);
    assert_eq!(table_rows(&conn, "local_session_projects"), 0);
    assert_eq!(table_rows(&conn, "local_project_index_state"), 0);
    let preserved: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE unique_key = 'opencode_legacy_row'",
            [],
            |row| row.get(0),
        )
        .expect("count preserved legacy row");
    assert_eq!(preserved, 1);

    drop(conn);
    let _ = fs::remove_file(path);
}
