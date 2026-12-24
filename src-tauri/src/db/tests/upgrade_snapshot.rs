//! 升级前快照：有旧账本才留、内容与升级前一致、只留两份、失败即停。

use super::*;
use crate::db::upgrade_snapshot::{
    disk_full_message_for_test, existing_snapshots, snapshot_before_upgrade, snapshot_path,
    KEEP_SNAPSHOTS,
};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::SystemTime;

static TEST_COUNTER: AtomicUsize = AtomicUsize::new(0);

/// 每个测试一个独立目录，账本文件名与正式环境一致。
fn test_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "tokenledger_upgrade_snapshot_{name}_{}_{}",
        std::process::id(),
        TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// 一份 schema v11 的旧账本：Gemini 行会被 v12 删掉，其余行保留。
/// 返回的连接保持打开，让最后写入的行留在 WAL 里不回写主文件。
fn seed_v11(db_path: &Path) -> Connection {
    let conn = Connection::open(db_path).unwrap();
    let _: String = conn
        .query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))
        .unwrap();
    conn.execute_batch(
        "PRAGMA wal_autocheckpoint = 0;
         CREATE TABLE token_logs (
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
         PRAGMA user_version = 11;
         PRAGMA wal_checkpoint(TRUNCATE);
         INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                                 timestamp, session_id, unique_key)
         VALUES ('gemini', 'gemini-old', 100, 20, 5, '2026-01-02 03:04:05', 's1', 'gemini-row'),
                ('codex', 'codex-model', 7, 3, 0, '2026-01-03 03:04:05', 's2', 'codex-row');",
    )
    .unwrap();
    conn
}

fn ledger_rows(path: &Path) -> Vec<(String, String, i64, i64, String)> {
    let conn =
        Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT tool, model, input_tokens, output_tokens, unique_key
             FROM token_logs ORDER BY unique_key",
        )
        .unwrap();
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>>>()
        .unwrap();
    rows
}

fn version_of(path: &Path) -> i64 {
    Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .unwrap()
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap()
}

fn snapshot_names(db_path: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(db_path.parent().unwrap())
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.contains(".bak"))
        .collect();
    names.sort();
    names
}

#[test]
fn upgrade_keeps_a_snapshot_identical_to_the_old_ledger() {
    let dir = test_dir("content");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let wal = fs::metadata(dir.join("tokenboard.db-wal")).expect("rows are still in the WAL");
    assert!(wal.len() > 0);
    let before = ledger_rows(&db_path);
    assert_eq!(before.len(), 2);

    init_test_db(&db_path).expect("upgrade old ledger");
    drop(seed);

    let snapshot = dir.join("tokenboard.v11.bak");
    assert_eq!(snapshot_names(&db_path), vec!["tokenboard.v11.bak"]);
    assert_eq!(version_of(&snapshot), 11);
    assert_eq!(ledger_rows(&snapshot), before);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&snapshot).unwrap().permissions().mode();
        assert_eq!(mode & 0o077, 0, "snapshot must be owner-only");
    }

    // v12 删掉了旧口径的 Gemini 行；快照里还在。
    assert_eq!(version_of(&db_path), LATEST_SCHEMA_VERSION);
    let after = ledger_rows(&db_path);
    assert_eq!(after.len(), 1);
    assert_eq!(after[0].4, "codex-row");

    // 已是最新版本的库再次初始化，不再留新的快照。
    init_test_db(&db_path).expect("reopen current ledger");
    assert_eq!(snapshot_names(&db_path), vec!["tokenboard.v11.bak"]);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_new_ledger_leaves_no_snapshot() {
    let dir = test_dir("fresh");
    let db_path = dir.join("tokenboard.db");
    init_test_db(&db_path).expect("create ledger");
    init_test_db(&db_path).expect("reopen ledger");
    assert_eq!(version_of(&db_path), LATEST_SCHEMA_VERSION);
    assert!(snapshot_names(&db_path).is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_ledger_from_a_newer_version_is_left_alone() {
    let dir = test_dir("newer");
    let db_path = dir.join("tokenboard.db");
    init_test_db(&db_path).expect("create ledger");
    let conn = Connection::open(&db_path).unwrap();
    conn.pragma_update(None, "user_version", LATEST_SCHEMA_VERSION + 1)
        .unwrap();
    assert_eq!(
        snapshot_before_upgrade(&conn, &db_path, LATEST_SCHEMA_VERSION).unwrap(),
        None
    );
    assert!(snapshot_names(&db_path).is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn only_the_two_most_recent_snapshots_are_kept() {
    let dir = test_dir("retention");
    let db_path = dir.join("tokenboard.db");
    let now = SystemTime::now();
    for (version, age_secs) in [(3_i64, 3_000_u64), (5, 2_000), (8, 1_000)] {
        let path = snapshot_path(&db_path, version).unwrap();
        fs::write(&path, b"old snapshot").unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(now - Duration::from_secs(age_secs))
            .unwrap();
    }
    // 名字相近但不是升级快照的文件不受清理影响。
    fs::write(dir.join("tokenboard.vX.bak"), b"not ours").unwrap();
    fs::write(dir.join("other.v1.bak"), b"not ours").unwrap();
    let seed = seed_v11(&db_path);

    init_test_db(&db_path).expect("upgrade old ledger");
    drop(seed);

    assert_eq!(KEEP_SNAPSHOTS, 2);
    assert_eq!(
        existing_snapshots(&db_path),
        vec![
            dir.join("tokenboard.v11.bak"),
            dir.join("tokenboard.v8.bak")
        ]
    );
    assert_eq!(
        snapshot_names(&db_path),
        vec![
            "other.v1.bak",
            "tokenboard.v11.bak",
            "tokenboard.v8.bak",
            "tokenboard.vX.bak"
        ]
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_failed_snapshot_stops_the_upgrade_before_any_change() {
    let dir = test_dir("fail_closed");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let before = ledger_rows(&db_path);
    // 快照的落点被一个非空目录占着：复制完成后改名失败。
    let blocked = dir.join("tokenboard.v11.bak");
    fs::create_dir_all(blocked.join("occupied")).unwrap();

    let error = init_test_db(&db_path).expect_err("upgrade must not continue");
    drop(seed);

    let message = error.to_string();
    assert!(message.contains("保存快照失败"), "{message}");
    assert!(message.contains("账本未改动"), "{message}");
    assert!(
        !message.contains(&*dir.to_string_lossy()),
        "error must not carry the full path: {message}"
    );
    assert!(!crate::local_backup::health::is_corruption(&error));

    assert_eq!(version_of(&db_path), 11);
    assert_eq!(ledger_rows(&db_path), before);
    let conn = Connection::open(&db_path).unwrap();
    let columns: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('token_logs')",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        columns, 9,
        "no column may be added before the snapshot exists"
    );
    let tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(tables, 1);
    drop(conn);
    // 没留下半成品。
    assert!(blocked.is_dir());
    assert_eq!(snapshot_names(&db_path), vec!["tokenboard.v11.bak"]);

    // 障碍排除后，下一次启动照常留快照并升级。
    fs::remove_dir_all(&blocked).unwrap();
    init_test_db(&db_path).expect("upgrade after the obstacle is gone");
    assert_eq!(ledger_rows(&blocked), before);
    assert_eq!(version_of(&db_path), LATEST_SCHEMA_VERSION);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_retried_upgrade_keeps_the_first_snapshot() {
    let dir = test_dir("retry");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let before = ledger_rows(&db_path);
    let snapshot = snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION)
        .unwrap()
        .expect("first attempt leaves a snapshot");
    // 模拟升级改了一半就退出：行已删，版本号还没推进。
    seed.execute("DELETE FROM token_logs WHERE tool = 'gemini'", [])
        .unwrap();

    init_test_db(&db_path).expect("retry the upgrade");
    drop(seed);

    assert_eq!(ledger_rows(&snapshot), before);
    assert_eq!(snapshot_names(&db_path), vec!["tokenboard.v11.bak"]);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_full_disk_is_reported_in_plain_words_without_the_raw_error() {
    let dir = test_dir("disk_full");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let message = disk_full_message_for_test(&seed);
    assert!(message.contains("磁盘空间不足"), "{message}");
    assert!(message.contains("MB"), "{message}");
    assert!(message.contains("v7.bak"), "{message}");
    assert!(!message.contains("/private/path"), "{message}");
    drop(seed);
    let _ = fs::remove_dir_all(dir);
}
