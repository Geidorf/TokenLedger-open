//! 存储读写测试：记录的写入、查询与排序。

use super::*;

fn scratch_db_path(tag: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "tokenledger_{tag}_{}_{}.db",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ))
}

fn insert_scratch_rows(conn: &Connection, count: usize) {
    for index in 0..count {
        conn.execute(
            "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens, cache_write_tokens, timestamp, session_id, unique_key, cost_usd, machine_id)
             VALUES ('codex', 'gpt-5', 1000, 500, 0, 0, '2026-09-01 10:00:00', 'session', ?1, 0.01, 'm1')",
            params![format!("vacuum-test-{index}-{}", "x".repeat(200))],
        )
        .expect("insert scratch row");
    }
}

fn index_names(conn: &Connection) -> Vec<String> {
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'token_logs'")
        .expect("prepare");
    let names = stmt
        .query_map([], |row| row.get(0))
        .expect("query")
        .collect::<Result<Vec<String>>>()
        .expect("collect");
    names
}

#[test]
fn covered_legacy_indexes_are_dropped_on_init() {
    let path = scratch_db_path("legacy_index");
    init_test_db(&path).expect("init");
    {
        let conn = get_connection(&path).expect("open");
        conn.execute(
            "CREATE INDEX IF NOT EXISTS token_logs_timestamp_idx ON token_logs (timestamp)",
            [],
        )
        .expect("legacy index");
        conn.execute(
            "CREATE INDEX IF NOT EXISTS token_logs_tool_timestamp_idx ON token_logs (tool, timestamp)",
            [],
        )
        .expect("legacy index");
    }
    init_test_db(&path).expect("re-init");
    let names = {
        let conn = get_connection(&path).expect("open");
        index_names(&conn)
    };
    assert!(
        !names.iter().any(|n| n == "token_logs_timestamp_idx"),
        "{names:?}"
    );
    assert!(
        !names.iter().any(|n| n == "token_logs_tool_timestamp_idx"),
        "{names:?}"
    );
    assert!(
        names.iter().any(|n| n == "token_logs_timestamp_id_idx"),
        "{names:?}"
    );
    assert!(
        names
            .iter()
            .any(|n| n == "token_logs_tool_timestamp_id_idx"),
        "{names:?}"
    );
    let _ = std::fs::remove_file(&path);
}

#[test]
fn reclaim_space_returns_freelist_pages_after_deletes() {
    let path = scratch_db_path("vacuum");
    init_test_db(&path).expect("init");
    let footprint = {
        let conn = get_connection(&path).expect("open");
        insert_scratch_rows(&conn, 3000);
        conn.execute("DELETE FROM token_logs", []).expect("delete");
        storage_footprint(&conn).expect("footprint")
    };
    assert!(
        footprint.freelist_pages > 0,
        "deletes must leave free pages: {footprint:?}"
    );
    assert!(footprint.reclaimable_bytes() > 0);
    assert!(footprint.free_ratio() > 0.0 && footprint.free_ratio() <= 1.0);

    // A threshold above the real free ratio must not rewrite the file.
    assert!(reclaim_space_if_fragmented(&path, 1.01)
        .expect("threshold")
        .is_none());

    let reclaimed = reclaim_space(&path).expect("vacuum");
    assert!(
        reclaimed.after_bytes < reclaimed.before_bytes,
        "{reclaimed:?}"
    );
    assert_eq!(
        reclaimed.freed_bytes(),
        reclaimed.before_bytes - reclaimed.after_bytes
    );
    {
        let conn = get_connection(&path).expect("open");
        assert_eq!(
            storage_footprint(&conn).expect("footprint").freelist_pages,
            0
        );
    }
    assert!(reclaim_space_if_fragmented(&path, 0.10)
        .expect("no-op")
        .is_none());
    let _ = std::fs::remove_file(&path);
}
