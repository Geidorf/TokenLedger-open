//! `cloud_sync::codex_rebuild_sync_gate_tests` 的测试。

use std::fs;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use rusqlite::{params, Connection};

use crate::cloud_sync::pipeline::{
    acquire_cloud_sync_singleflight, PENDING_SYNC_WORK_SQL, RAW_SYNC_LOGS_SQL,
};
use crate::cloud_sync::purge::{complete_local_cloud_purge, load_ready_cloud_purges};
use crate::db;

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn test_db(name: &str) -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_{name}_{}_{}.db",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_file(&path);
    db::init_test_db(&path).expect("initialize sync-gate test database");
    path
}

#[test]
fn cloud_sync_singleflight_blocks_a_second_purge_upload_lifecycle() {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_time()
        .build()
        .expect("build sync singleflight runtime");
    runtime.block_on(async {
        let first_flight = acquire_cloud_sync_singleflight().await;
        let second_attempted = Arc::new(tokio::sync::Notify::new());
        let second_entered = Arc::new(AtomicBool::new(false));
        let attempted_signal = Arc::clone(&second_attempted);
        let entered_signal = Arc::clone(&second_entered);
        let second = tokio::spawn(async move {
            attempted_signal.notify_one();
            let _second_flight = acquire_cloud_sync_singleflight().await;
            entered_signal.store(true, Ordering::SeqCst);
        });

        second_attempted.notified().await;
        tokio::time::sleep(Duration::from_millis(25)).await;
        assert!(
            !second_entered.load(Ordering::SeqCst),
            "a second sync must not enter while the first owns purge plus upload"
        );

        drop(first_flight);
        tokio::time::timeout(Duration::from_secs(1), second)
            .await
            .expect("second sync acquires the released flight")
            .expect("second sync task completes");
        assert!(second_entered.load(Ordering::SeqCst));
    });
}

#[test]
fn staged_codex_rows_are_excluded_for_every_unsynced_condition() {
    let path = test_db("codex_sync_gate");
    let conn = Connection::open(&path).expect("open test database");
    conn.execute_batch(
        "DELETE FROM pending_cloud_purges;
             INSERT INTO pending_cloud_purges (tool, machine_id, ready)
                 VALUES ('codex', 'machine-a', 0);
             INSERT INTO token_logs (
                 tool, model, input_tokens, output_tokens, cached_tokens,
                 timestamp, session_id, unique_key, machine_id, sync_status,
                 cloud_user_id
             ) VALUES
                 ('codex', 'gpt-test', 1, 1, 0, '2026-08-01 00:00:00',
                  's1', 'blocked-status', 'machine-a', 0, 'cloud-user'),
                 ('codex', 'gpt-test', 1, 1, 0, '2026-08-01 01:00:00',
                  's2', 'blocked-null-user', '', 1, NULL),
                 ('codex', 'gpt-test', 1, 1, 0, '2026-08-01 02:00:00',
                  's3', 'blocked-other-user', 'machine-a', 1, 'other-user');",
    )
    .expect("seed all unsynced Codex shapes");

    let pending: bool = conn
        .query_row(
            PENDING_SYNC_WORK_SQL,
            params!["cloud-user", "machine-a"],
            |row| row.get(0),
        )
        .expect("query pending work");
    assert!(
        !pending,
        "ready=0 must block sync_status, NULL owner, and mismatched owner rows"
    );
    let blocked_ids = conn
        .prepare(RAW_SYNC_LOGS_SQL)
        .expect("prepare gated raw-log query")
        .query_map(params!["cloud-user", "machine-a"], |row| {
            row.get::<_, i64>(0)
        })
        .expect("query gated raw logs")
        .collect::<rusqlite::Result<Vec<_>>>()
        .expect("collect gated raw logs");
    assert!(blocked_ids.is_empty());

    conn.execute(
        "UPDATE pending_cloud_purges SET ready = 1
             WHERE tool = 'codex' AND machine_id = 'machine-a'",
        [],
    )
    .expect("make rebuild purge actionable");
    let pending_after_swap: bool = conn
        .query_row(
            PENDING_SYNC_WORK_SQL,
            params!["cloud-user", "machine-a"],
            |row| row.get(0),
        )
        .expect("query actionable work");
    assert!(pending_after_swap);
    let ready_ids = conn
        .prepare(RAW_SYNC_LOGS_SQL)
        .expect("prepare actionable raw-log query")
        .query_map(params!["cloud-user", "machine-a"], |row| {
            row.get::<_, i64>(0)
        })
        .expect("query actionable raw logs")
        .collect::<rusqlite::Result<Vec<_>>>()
        .expect("collect actionable raw logs");
    assert_eq!(ready_ids.len(), 3);

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn staged_codex_gate_preserves_local_tools_and_other_device_uploads() {
    let path = test_db("codex_sync_gate_scope");
    let conn = Connection::open(&path).expect("open test database");
    conn.execute_batch(
        "DELETE FROM pending_cloud_purges;
             INSERT INTO pending_cloud_purges (tool, machine_id, ready)
                 VALUES ('codex', 'machine-a', 0);
             INSERT INTO token_logs (
                 tool, model, input_tokens, output_tokens, cached_tokens,
                 timestamp, session_id, unique_key, machine_id, sync_status,
                 cloud_user_id
             ) VALUES
                 ('codex', 'gpt-test', 1, 1, 0, '2026-08-01 00:00:00',
                  's1', 'blocked-current', 'machine-a', 0, 'cloud-user'),
                 ('codex', 'gpt-test', 1, 1, 0, '2026-08-01 01:00:00',
                  's2', 'allowed-other-machine', 'machine-b', 0, 'cloud-user'),
                 ('opencode', 'provider', 1, 1, 0, '2026-08-01 02:00:00',
                  's3', 'allowed-other-tool', 'machine-a', 0, 'cloud-user');",
    )
    .expect("seed scoped sync gate");

    let mut keys = conn
        .prepare(RAW_SYNC_LOGS_SQL)
        .expect("prepare scoped raw-log query")
        .query_map(params!["cloud-user", "machine-a"], |row| {
            row.get::<_, i64>(0)
        })
        .expect("query scoped raw logs")
        .collect::<rusqlite::Result<Vec<_>>>()
        .expect("collect scoped raw logs");
    keys.sort_unstable();
    let other_tool_id: i64 = conn
        .query_row(
            "SELECT id FROM token_logs WHERE unique_key = 'allowed-other-tool'",
            [],
            |row| row.get(0),
        )
        .expect("read allowed local tool row id");
    assert_eq!(keys, vec![other_tool_id]);
    let blocked_id: i64 = conn
        .query_row(
            "SELECT id FROM token_logs WHERE unique_key = 'blocked-current'",
            [],
            |row| row.get(0),
        )
        .expect("read blocked row id");
    assert!(!keys.contains(&blocked_id));

    let other_machine_id: i64 = conn
        .query_row(
            "SELECT id FROM token_logs WHERE unique_key = 'allowed-other-machine'",
            [],
            |row| row.get(0),
        )
        .expect("read other device row id");
    let other_machine_keys = conn
        .prepare(RAW_SYNC_LOGS_SQL)
        .expect("prepare other device raw-log query")
        .query_map(params!["cloud-user", "machine-b"], |row| {
            row.get::<_, i64>(0)
        })
        .expect("query other device raw logs")
        .collect::<rusqlite::Result<Vec<_>>>()
        .expect("collect other device raw logs");
    assert_eq!(other_machine_keys, vec![other_machine_id]);

    conn.execute(
        "UPDATE token_logs SET sync_status = 1 WHERE id = ?1",
        [other_tool_id],
    )
    .expect("finish allowed local work");
    for (machine, expected) in [("machine-a", false), ("machine-b", true)] {
        let pending: bool = conn
            .query_row(
                PENDING_SYNC_WORK_SQL,
                params!["cloud-user", machine],
                |row| row.get(0),
            )
            .expect("read device-scoped pending work");
        assert_eq!(pending, expected);
    }

    drop(conn);
    let _ = fs::remove_file(path);
}

#[test]
fn only_ready_purges_run_and_success_clears_all_cloud_cache_scopes() {
    let path = test_db("codex_ready_purge");
    let conn = Connection::open(&path).expect("open test database");
    conn.execute_batch(
        "DELETE FROM pending_cloud_purges;
             INSERT INTO pending_cloud_purges (tool, machine_id, ready)
                 VALUES ('codex', 'machine-a', 0);
             INSERT INTO pending_cloud_purges (tool, machine_id, ready)
                 VALUES ('claude', 'machine-a', 1);
             INSERT INTO local_stats_cache
                 (scope, range_key, device_filter, data_json, updated_at)
             VALUES
                 ('local', 'today', 'all', '{}', 1),
                 ('cloud', 'today', 'all', '{}', 1),
                 ('cloud_yesterday', 'today', 'all', '{}', 1);",
    )
    .expect("seed purge queue and caches");
    let staged_id: i64 = conn
        .query_row(
            "SELECT id FROM pending_cloud_purges WHERE tool = 'codex'",
            [],
            |row| row.get(0),
        )
        .expect("read staged purge id");
    let ready_id: i64 = conn
        .query_row(
            "SELECT id FROM pending_cloud_purges WHERE tool = 'claude'",
            [],
            |row| row.get(0),
        )
        .expect("read ready purge id");
    drop(conn);

    let ready = load_ready_cloud_purges(&path, "machine-a").expect("load actionable purges");
    assert_eq!(
        ready,
        vec![(ready_id, "claude".to_string(), "machine-a".to_string())]
    );
    complete_local_cloud_purge(&path, ready_id).expect("complete local purge state");

    let conn = Connection::open(&path).expect("reopen test database");
    let staged_ready: i64 = conn
        .query_row(
            "SELECT ready FROM pending_cloud_purges WHERE id = ?1",
            [staged_id],
            |row| row.get(0),
        )
        .expect("read retained staged purge");
    assert_eq!(staged_ready, 0);
    let ready_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_cloud_purges WHERE id = ?1",
            [ready_id],
            |row| row.get(0),
        )
        .expect("count completed purge");
    assert_eq!(ready_count, 0);
    let scopes = conn
        .prepare("SELECT scope FROM local_stats_cache ORDER BY scope")
        .expect("prepare cache scope query")
        .query_map([], |row| row.get::<_, String>(0))
        .expect("query cache scopes")
        .collect::<rusqlite::Result<Vec<_>>>()
        .expect("collect cache scopes");
    assert_eq!(scopes, vec!["local".to_string()]);

    drop(conn);
    let _ = fs::remove_file(path);
}
