//! Antigravity provenance v16 迁移的定点断言。

use super::*;
struct TestDb {
    root: PathBuf,
    path: PathBuf,
}
impl TestDb {
    fn new() -> Self {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "tokenledger-antigravity-v16-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("isolated.db");
        Self { root, path }
    }
}
impl Drop for TestDb {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
fn legacy() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE token_logs (
        id INTEGER PRIMARY KEY, tool TEXT NOT NULL, model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cached_tokens INTEGER,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0, timestamp TEXT NOT NULL, session_id TEXT,
        unique_key TEXT UNIQUE, cost_usd REAL, machine_id TEXT, sync_status INTEGER,
        cloud_user_id TEXT, synced_at TEXT, sync_revision INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE local_stats_cache (key TEXT); INSERT INTO local_stats_cache VALUES ('stale');
        INSERT INTO token_logs VALUES (1,'antigravity','legacy-placeholder',900,50,0,0,'2026-10-08 00:00:00','session','antigravity_session_1',0.5,'fixture',1,'user','ack',7);
        INSERT INTO token_logs VALUES (2,'claude','other',100,20,0,0,'2026-10-08 00:00:00','other','other',0.5,'fixture',1,'user','ack',3);
        PRAGMA user_version=15;").unwrap();
    conn.execute_batch(SYNC_REVISION_TRIGGER_V14_SQL).unwrap();
    conn
}
#[test]
fn antigravity_v16_preserves_keys_and_requeues_only_legacy_estimates() {
    let conn = legacy();
    migrate_antigravity_provenance(&conn).unwrap();
    let row:(i64,String,i64,String,bool,i64,i64) = conn.query_row("SELECT id,unique_key,input_tokens,usage_provenance,cache_write_known,sync_revision,sync_status FROM token_logs WHERE id=1",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?))).unwrap();
    assert_eq!(
        row,
        (
            1,
            "antigravity_session_1".into(),
            900,
            "estimated".into(),
            false,
            8,
            0
        )
    );
    let other:(Option<String>,Option<bool>,i64,i64)=conn.query_row("SELECT usage_provenance,cache_write_known,sync_revision,sync_status FROM token_logs WHERE id=2",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
    assert_eq!(other, (None, None, 3, 1));
    assert_eq!(
        conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        16
    );
    assert_eq!(
        conn.query_row("SELECT count(*) FROM local_stats_cache", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    migrate_antigravity_provenance(&conn).unwrap();
    assert_eq!(
        conn.query_row("SELECT sync_revision FROM token_logs WHERE id=1", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        8
    );
    assert!(conn
        .execute("UPDATE token_logs SET cache_write_known=2 WHERE id=1", [])
        .is_err());
    assert!(conn
        .execute(
            "UPDATE token_logs SET usage_provenance='invented' WHERE id=1",
            []
        )
        .is_err());
}
#[test]
fn antigravity_v16_failure_rolls_back_columns_rows_and_marker() {
    let conn = legacy();
    conn.execute_batch("CREATE TRIGGER fail_antigravity BEFORE UPDATE ON token_logs WHEN OLD.tool='antigravity' BEGIN SELECT RAISE(ABORT,'fixture failure'); END;").unwrap();
    assert!(migrate_antigravity_provenance(&conn).is_err());
    assert_eq!(
        conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        15
    );
    assert_eq!(conn.query_row("SELECT count(*) FROM pragma_table_info('token_logs') WHERE name IN ('usage_provenance','cache_write_known')",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    assert_eq!(
        conn.query_row("SELECT sync_revision FROM token_logs WHERE id=1", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        7
    );
    conn.execute_batch("DROP TRIGGER fail_antigravity").unwrap();
    migrate_antigravity_provenance(&conn).unwrap();
}

#[test]
fn antigravity_v16_fresh_init_creates_cache_after_migration() {
    let db = TestDb::new();
    // Exercise init_db's shared path without looking for real legacy user databases.
    init_test_db(&db.path).unwrap();
    let conn = get_connection(&db.path).unwrap();
    assert_eq!(
        conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        16
    );
    assert_eq!(
        conn.query_row("SELECT count(*) FROM token_logs", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(
        conn.query_row("SELECT count(*) FROM local_stats_cache", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(conn.query_row("SELECT count(*) FROM pragma_table_info('token_logs') WHERE name IN ('usage_provenance','cache_write_known')", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    drop(conn);
    init_test_db(&db.path).unwrap();
}

#[test]
fn antigravity_v16_full_init_upgrades_v15_with_or_without_cache() {
    for cache_exists in [false, true] {
        let db = TestDb::new();
        init_test_db(&db.path).unwrap();
        let conn = get_connection(&db.path).unwrap();
        // Restore the complete v15 shape, rather than a miniature schema
        // that silently assumes the cache table was already initialized.
        conn.execute_batch("ALTER TABLE token_logs DROP COLUMN usage_provenance;
            ALTER TABLE token_logs DROP COLUMN cache_write_known;
            PRAGMA user_version=15;
            INSERT INTO token_logs(tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,timestamp,session_id,unique_key,machine_id,sync_status,sync_revision) VALUES
            ('antigravity','legacy-label',900,50,0,0,'2026-10-08 00:00:00','s','legacy-ag','fixture',1,7),
            ('claude','unchanged',100,20,0,0,'2026-10-08 00:00:00','other','legacy-other','fixture',1,3);").unwrap();
        if cache_exists {
            conn.execute("INSERT INTO local_stats_cache(scope,range_key,device_filter,data_json,updated_at) VALUES('local','all','all','{}',1)", []).unwrap();
        } else {
            conn.execute_batch("DROP TABLE local_stats_cache").unwrap();
        }
        drop(conn);
        init_test_db(&db.path).unwrap();
        let conn = get_connection(&db.path).unwrap();
        let ag: (i64, String, bool, i64, i64) = conn.query_row("SELECT input_tokens,usage_provenance,cache_write_known,sync_status,sync_revision FROM token_logs WHERE unique_key='legacy-ag'", [], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).unwrap();
        assert_eq!(ag, (900, "estimated".into(), false, 0, 8));
        let other: (Option<String>, Option<bool>, i64, i64) = conn.query_row("SELECT usage_provenance,cache_write_known,sync_status,sync_revision FROM token_logs WHERE unique_key='legacy-other'", [], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
        assert_eq!(other, (None, None, 1, 3));
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            16
        );
        assert_eq!(
            conn.query_row("SELECT count(*) FROM local_stats_cache", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        drop(conn);
        init_test_db(&db.path).unwrap();
        let conn = get_connection(&db.path).unwrap();
        assert_eq!(
            conn.query_row(
                "SELECT sync_revision FROM token_logs WHERE unique_key='legacy-ag'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            8
        );
    }
}

#[test]
fn antigravity_v16_cache_delete_failure_rolls_back_and_retry_clears_cache() {
    let conn = legacy();
    conn.execute_batch("CREATE TRIGGER fail_cache BEFORE DELETE ON local_stats_cache BEGIN SELECT RAISE(ABORT,'cache failure'); END;").unwrap();
    assert!(migrate_antigravity_provenance(&conn).is_err());
    assert_eq!(
        conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        15
    );
    assert_eq!(conn.query_row("SELECT count(*) FROM pragma_table_info('token_logs') WHERE name IN ('usage_provenance','cache_write_known')", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    assert_eq!(
        conn.query_row("SELECT sync_revision FROM token_logs WHERE id=1", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        7
    );
    assert_eq!(
        conn.query_row("SELECT count(*) FROM local_stats_cache", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        1
    );
    conn.execute_batch("DROP TRIGGER fail_cache").unwrap();
    migrate_antigravity_provenance(&conn).unwrap();
    assert_eq!(
        conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        16
    );
    assert_eq!(
        conn.query_row("SELECT count(*) FROM local_stats_cache", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}
