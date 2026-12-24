//! 升级前快照：有旧账本才留、内容与升级前一致、只留两份、失败即停；
//! 同名文件验证过归属才沿用，证明不了就另存并重取，取不到就不删行。

use super::*;
use crate::db::upgrade_snapshot::{
    copy_and_publish_for_test, disk_full_message_for_test, existing_snapshots,
    fail_next_copy_for_test, forge_proof_for_test, proof_state_for_test, snapshot_before_upgrade,
    snapshot_path, Published, KEEP_SNAPSHOTS,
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

fn names_where(db_path: &Path, keep: impl Fn(&str) -> bool) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(db_path.parent().unwrap())
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| keep(name))
        .collect();
    names.sort();
    names
}

/// 叫快照名（`*.bak`）的条目。
fn snapshot_names(db_path: &Path) -> Vec<String> {
    names_where(db_path, |name| name.ends_with(".bak"))
}

/// 被改名另存的同名文件。
fn kept_names(db_path: &Path) -> Vec<String> {
    names_where(db_path, |name| name.contains(".bak.kept-"))
}

/// 重试时另存的补充副本。
fn retry_names(db_path: &Path) -> Vec<String> {
    names_where(db_path, |name| name.contains(".bak.retry-"))
}

/// 完成标记。
fn proof_names(db_path: &Path) -> Vec<String> {
    names_where(db_path, |name| name.ends_with(".ok"))
}

/// 目录里除了账本、快照、另存文件和完成标记之外不该有别的（没用上的副本、半成品）。
fn assert_no_leftovers(db_path: &Path) {
    let leftovers = names_where(db_path, |name| name.contains(".tmp"));
    assert!(leftovers.is_empty(), "temporary files left: {leftovers:?}");
}

/// 一份别的 schema v11 账本：没有会被 v12 删掉的那一行。
fn other_v11_ledger(path: &Path) {
    let conn = Connection::open(path).unwrap();
    conn.execute_batch(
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
         PRAGMA user_version = 11;
         INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                                 timestamp, session_id, unique_key)
         VALUES ('codex', 'someone-else', 1, 1, 0, '2025-01-01 00:00:00', 'x', 'other-row');",
    )
    .unwrap();
}

/// 评审给的四个反例：快照名上事先放着的不是本次升级的快照。
fn plant_impostor(kind: &str, path: &Path) {
    match kind {
        "empty file" => fs::write(path, b"").unwrap(),
        "corrupt file" => fs::write(path, b"SQLite format 3\0 but the rest is garbage").unwrap(),
        "schema v4 ledger" => {
            let conn = Connection::open(path).unwrap();
            conn.execute_batch("CREATE TABLE token_logs (id INTEGER); PRAGMA user_version = 4;")
                .unwrap();
        }
        "another v11 ledger" => other_v11_ledger(path),
        other => panic!("unknown impostor {other}"),
    }
}

const IMPOSTORS: [&str; 4] = [
    "empty file",
    "corrupt file",
    "schema v4 ledger",
    "another v11 ledger",
];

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
    // 升级走完：完成标记只有一份，已经改成「已完成」，没有另存文件和半成品。
    assert_eq!(proof_names(&db_path).len(), 1);
    assert_eq!(
        proof_state_for_test(&snapshot).as_deref(),
        Some("completed")
    );
    assert!(kept_names(&db_path).is_empty());
    assert_no_leftovers(&db_path);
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
    // 被清理的快照的完成标记一并清理，留下的那份的标记留着。
    // v5 没有标记：可能是用户自己另存的备份，不计数也不清理。
    forge_proof_for_test(&snapshot_path(&db_path, 3).unwrap(), 3);
    forge_proof_for_test(&snapshot_path(&db_path, 8).unwrap(), 8);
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
            dir.join("tokenboard.v8.bak"),
            dir.join("tokenboard.v5.bak")
        ]
    );
    assert_eq!(
        snapshot_names(&db_path),
        vec![
            "other.v1.bak",
            "tokenboard.v11.bak",
            "tokenboard.v5.bak",
            "tokenboard.v8.bak",
            "tokenboard.vX.bak"
        ]
    );
    assert_eq!(
        fs::read(dir.join("tokenboard.v5.bak")).unwrap(),
        b"old snapshot"
    );
    let proofs = proof_names(&db_path);
    assert_eq!(proofs.len(), 2, "{proofs:?}");
    assert!(proofs
        .iter()
        .any(|name| name.starts_with("tokenboard.v8.bak.")));
    assert!(proofs
        .iter()
        .any(|name| name.starts_with("tokenboard.v11.bak.")));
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
    assert_eq!(
        proof_state_for_test(&snapshot).as_deref(),
        Some("in_progress")
    );
    // 模拟升级改了一半就退出：行已删，版本号还没推进。
    seed.execute("DELETE FROM token_logs WHERE tool = 'gemini'", [])
        .unwrap();
    let first_bytes = fs::read(&snapshot).unwrap();

    init_test_db(&db_path).expect("retry the upgrade");
    drop(seed);

    // 沿用的是第一份：字节没变，被删的那一行还在里面；没有另存、没有重取。
    assert_eq!(fs::read(&snapshot).unwrap(), first_bytes);
    assert_eq!(ledger_rows(&snapshot), before);
    assert_eq!(snapshot_names(&db_path), vec!["tokenboard.v11.bak"]);
    assert!(kept_names(&db_path).is_empty());
    assert!(retry_names(&db_path).is_empty());
    assert_eq!(proof_names(&db_path).len(), 1);
    assert_eq!(
        proof_state_for_test(&snapshot).as_deref(),
        Some("completed")
    );
    assert_eq!(version_of(&db_path), LATEST_SCHEMA_VERSION);
    assert_no_leftovers(&db_path);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn rows_written_after_the_first_snapshot_are_saved_before_a_retry_deletes_them() {
    let dir = test_dir("retry_new_rows");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let before = ledger_rows(&db_path);
    let snapshot = snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION)
        .unwrap()
        .expect("first attempt leaves a snapshot");
    let first_bytes = fs::read(&snapshot).unwrap();
    // 第一次取完快照就退出；同一个 v11 库之后又写进一条 v12 会删的行。
    seed.execute(
        "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                                 timestamp, session_id, unique_key)
         VALUES ('gemini', 'gemini-old', 9, 1, 0, '2026-01-04 03:04:05', 's3', 'gemini-late')",
        [],
    )
    .unwrap();
    let late = ledger_rows(&db_path);
    assert_eq!(late.len(), before.len() + 1);

    // 再次进入升级入口：首份不动，现在的库另存一份补充副本。
    assert_eq!(
        snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION).unwrap(),
        Some(snapshot.clone())
    );
    let copies = retry_names(&db_path);
    assert_eq!(copies.len(), 1, "{copies:?}");
    // 补充副本已经盖得住现在的行：再来一次不再另存。
    snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION).unwrap();
    assert_eq!(retry_names(&db_path), copies);

    init_test_db(&db_path).expect("retry the upgrade");
    drop(seed);

    // 两条待删的行都找得回来：先到的在首份里，后到的在补充副本里。
    assert_eq!(fs::read(&snapshot).unwrap(), first_bytes);
    assert_eq!(ledger_rows(&snapshot), before);
    assert_eq!(ledger_rows(&dir.join(&copies[0])), late);
    assert!(ledger_rows(&db_path).iter().all(|row| row.0 != "gemini"));
    assert_eq!(retry_names(&db_path), copies);
    assert_eq!(version_of(&db_path), LATEST_SCHEMA_VERSION);
    assert_no_leftovers(&db_path);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_retry_that_cannot_save_the_new_rows_stops_before_deleting_them() {
    let dir = test_dir("retry_new_rows_fail");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION)
        .unwrap()
        .expect("first attempt leaves a snapshot");
    seed.execute(
        "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                                 timestamp, session_id, unique_key)
         VALUES ('gemini', 'gemini-old', 9, 1, 0, '2026-01-04 03:04:05', 's3', 'gemini-late')",
        [],
    )
    .unwrap();
    let late = ledger_rows(&db_path);

    fail_next_copy_for_test();
    assert!(init_test_db(&db_path).is_err());

    assert_eq!(ledger_rows(&db_path), late);
    assert_eq!(version_of(&db_path), 11);
    assert!(retry_names(&db_path).is_empty());
    assert_no_leftovers(&db_path);
    drop(seed);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_same_named_file_that_is_not_this_upgrades_snapshot_is_kept_aside_and_replaced() {
    for kind in IMPOSTORS {
        let dir = test_dir("impostor");
        let db_path = dir.join("tokenboard.db");
        let seed = seed_v11(&db_path);
        let before = ledger_rows(&db_path);
        let snapshot = dir.join("tokenboard.v11.bak");
        plant_impostor(kind, &snapshot);
        let impostor_bytes = fs::read(&snapshot).unwrap();

        init_test_db(&db_path).unwrap_or_else(|error| panic!("{kind}: {error}"));
        drop(seed);

        // 快照是重新取的那份：升级前的两行都在，v12 要删的那一行也在。
        assert_eq!(version_of(&snapshot), 11, "{kind}");
        assert_eq!(ledger_rows(&snapshot), before, "{kind}");
        assert_eq!(
            snapshot_names(&db_path),
            vec!["tokenboard.v11.bak"],
            "{kind}"
        );
        // 原来那个文件改名另存，一个字节没动。
        let kept = kept_names(&db_path);
        assert_eq!(kept.len(), 1, "{kind}: {kept:?}");
        assert_eq!(
            fs::read(dir.join(&kept[0])).unwrap(),
            impostor_bytes,
            "{kind}"
        );
        // 有了有效快照才删行。
        assert_eq!(version_of(&db_path), LATEST_SCHEMA_VERSION, "{kind}");
        assert_eq!(ledger_rows(&db_path).len(), 1, "{kind}");
        assert_eq!(proof_names(&db_path).len(), 1, "{kind}");
        assert_no_leftovers(&db_path);
        let _ = fs::remove_dir_all(dir);
    }
}

#[test]
fn no_row_is_deleted_when_a_valid_snapshot_cannot_be_taken() {
    for kind in IMPOSTORS {
        let dir = test_dir("impostor_fail");
        let db_path = dir.join("tokenboard.db");
        let seed = seed_v11(&db_path);
        let before = ledger_rows(&db_path);
        let snapshot = dir.join("tokenboard.v11.bak");
        plant_impostor(kind, &snapshot);
        let impostor_bytes = fs::read(&snapshot).unwrap();

        // 同名文件证明不了归属，重新取又取不到：停在这里。
        fail_next_copy_for_test();
        let error = init_test_db(&db_path).expect_err("upgrade must not continue");
        assert!(
            error.to_string().contains("保存快照失败"),
            "{kind}: {error}"
        );

        // 账本一行没少、版本没动、没有新增的列。
        assert_eq!(version_of(&db_path), 11, "{kind}");
        assert_eq!(ledger_rows(&db_path), before, "{kind}");
        let columns: i64 = seed
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('token_logs')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(columns, 9, "{kind}");
        // 那个文件原样留在原处：没被删、没被覆盖，也没有被当成快照。
        assert_eq!(fs::read(&snapshot).unwrap(), impostor_bytes, "{kind}");
        assert!(kept_names(&db_path).is_empty(), "{kind}");
        assert!(proof_names(&db_path).is_empty(), "{kind}");
        assert_no_leftovers(&db_path);

        // 下一次启动取得到快照了：照常另存、重取、升级。
        init_test_db(&db_path).expect("upgrade once a snapshot can be taken");
        drop(seed);
        assert_eq!(ledger_rows(&snapshot), before, "{kind}");
        assert_eq!(kept_names(&db_path).len(), 1, "{kind}");
        let _ = fs::remove_dir_all(dir);
    }
}

#[test]
fn a_marker_alone_does_not_make_a_wrong_file_a_snapshot() {
    // 有完成标记、摘要也对得上，但文件本身不是这个版本的可用账本：照样不认。
    for kind in ["empty file", "corrupt file", "schema v4 ledger"] {
        let dir = test_dir("forged");
        let db_path = dir.join("tokenboard.db");
        let seed = seed_v11(&db_path);
        let before = ledger_rows(&db_path);
        let snapshot = dir.join("tokenboard.v11.bak");
        plant_impostor(kind, &snapshot);
        forge_proof_for_test(&snapshot, 11);

        init_test_db(&db_path).unwrap_or_else(|error| panic!("{kind}: {error}"));
        drop(seed);

        assert_eq!(ledger_rows(&snapshot), before, "{kind}");
        assert_eq!(kept_names(&db_path).len(), 1, "{kind}");
        // 假标记随新快照发布被清掉，只剩新快照自己的。
        assert_eq!(proof_names(&db_path).len(), 1, "{kind}");
        assert_eq!(
            proof_state_for_test(&snapshot).as_deref(),
            Some("completed")
        );
        let _ = fs::remove_dir_all(dir);
    }

    // 标记说的是别的版本：v11 的库配了一张 v4 的标记。
    let dir = test_dir("forged_version");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let before = ledger_rows(&db_path);
    let snapshot = dir.join("tokenboard.v11.bak");
    other_v11_ledger(&snapshot);
    forge_proof_for_test(&snapshot, 4);
    init_test_db(&db_path).expect("upgrade");
    drop(seed);
    assert_eq!(ledger_rows(&snapshot), before);
    assert_eq!(kept_names(&db_path).len(), 1);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_snapshot_of_an_upgrade_that_already_finished_is_not_reused() {
    let dir = test_dir("finished");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let first = ledger_rows(&db_path);
    init_test_db(&db_path).expect("first upgrade");
    drop(seed);
    let snapshot = dir.join("tokenboard.v11.bak");
    assert_eq!(
        proof_state_for_test(&snapshot).as_deref(),
        Some("completed")
    );
    let first_bytes = fs::read(&snapshot).unwrap();

    // 用户把另一份 v11 账本放回原处（比如从别处恢复），再次升级。
    fs::remove_file(&db_path).unwrap();
    for suffix in ["-wal", "-shm"] {
        let _ = fs::remove_file(dir.join(format!("tokenboard.db{suffix}")));
    }
    other_v11_ledger(&db_path);
    let second = ledger_rows(&db_path);
    assert_ne!(first, second);

    init_test_db(&db_path).expect("second upgrade");

    // 上一次升级的快照不属于这一次：另存，这一次的快照是这一次的升级前内容。
    assert_eq!(ledger_rows(&snapshot), second);
    let kept = kept_names(&db_path);
    assert_eq!(kept.len(), 1);
    assert_eq!(fs::read(dir.join(&kept[0])).unwrap(), first_bytes);
    assert_eq!(ledger_rows(&dir.join(&kept[0])), first);
    assert_eq!(proof_names(&db_path).len(), 1);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_marker_left_in_progress_is_closed_once_the_ledger_is_current() {
    let dir = test_dir("stale_marker");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let snapshot = snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION)
        .unwrap()
        .expect("snapshot");
    assert_eq!(
        proof_state_for_test(&snapshot).as_deref(),
        Some("in_progress")
    );
    // 进程在版本推进之后、改标记之前退出：下次启动看到版本已是最新，把标记收尾。
    seed.pragma_update(None, "user_version", LATEST_SCHEMA_VERSION)
        .unwrap();
    assert_eq!(
        snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION).unwrap(),
        None
    );
    assert_eq!(
        proof_state_for_test(&snapshot).as_deref(),
        Some("completed")
    );
    drop(seed);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_later_copy_never_replaces_the_first_snapshot() {
    let dir = test_dir("race");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let before = ledger_rows(&db_path);
    let snapshot = snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION)
        .unwrap()
        .expect("the first process publishes its snapshot");
    let first_bytes = fs::read(&snapshot).unwrap();
    // 第一个进程已经开始删行；第二个进程此前看到「还没有快照」，这时才复制完。
    seed.execute("DELETE FROM token_logs WHERE tool = 'gemini'", [])
        .unwrap();

    let late = copy_and_publish_for_test(&seed, &db_path).unwrap();

    assert_eq!(late, Published::LostRace);
    assert_eq!(fs::read(&snapshot).unwrap(), first_bytes);
    assert_eq!(ledger_rows(&snapshot), before);
    assert_no_leftovers(&db_path);
    // 输的一方回头验证并沿用先到的那份。
    assert_eq!(
        snapshot_before_upgrade(&seed, &db_path, LATEST_SCHEMA_VERSION).unwrap(),
        Some(snapshot.clone())
    );
    assert_eq!(fs::read(&snapshot).unwrap(), first_bytes);
    assert_eq!(proof_names(&db_path).len(), 1);
    assert!(kept_names(&db_path).is_empty());
    drop(seed);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn concurrent_upgrades_agree_on_one_snapshot() {
    let dir = test_dir("threads");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let before = ledger_rows(&db_path);
    let handles: Vec<_> = (0..4)
        .map(|_| {
            let db_path = db_path.clone();
            std::thread::spawn(move || {
                let conn = Connection::open(&db_path).unwrap();
                conn.busy_timeout(Duration::from_secs(10)).unwrap();
                snapshot_before_upgrade(&conn, &db_path, LATEST_SCHEMA_VERSION).unwrap()
            })
        })
        .collect();
    for handle in handles {
        assert_eq!(handle.join().unwrap(), Some(dir.join("tokenboard.v11.bak")));
    }
    assert_eq!(ledger_rows(&dir.join("tokenboard.v11.bak")), before);
    assert_eq!(snapshot_names(&db_path), vec!["tokenboard.v11.bak"]);
    assert!(kept_names(&db_path).is_empty());
    assert_eq!(proof_names(&db_path).len(), 1);
    assert_no_leftovers(&db_path);
    drop(seed);
    let _ = fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[test]
fn a_symlink_at_the_snapshot_name_stops_the_upgrade() {
    let dir = test_dir("symlink");
    let db_path = dir.join("tokenboard.db");
    let seed = seed_v11(&db_path);
    let before = ledger_rows(&db_path);
    let elsewhere = dir.join("elsewhere.sqlite");
    other_v11_ledger(&elsewhere);
    forge_proof_for_test(&elsewhere, 11);
    std::os::unix::fs::symlink(&elsewhere, dir.join("tokenboard.v11.bak")).unwrap();

    let error = init_test_db(&db_path).expect_err("upgrade must not continue");
    drop(seed);

    assert!(error.to_string().contains("保存快照失败"), "{error}");
    assert_eq!(version_of(&db_path), 11);
    assert_eq!(ledger_rows(&db_path), before);
    assert!(fs::symlink_metadata(dir.join("tokenboard.v11.bak"))
        .unwrap()
        .file_type()
        .is_symlink());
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
