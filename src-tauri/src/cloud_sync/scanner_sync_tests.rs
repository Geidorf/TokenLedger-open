use std::path::PathBuf;

use super::*;
use crate::cloud_sync::pipeline::{
    mark_uploaded_revisions, PENDING_SYNC_WORK_SQL, RAW_SYNC_LOGS_SQL,
};
use crate::db;
pub(super) struct TestDir(PathBuf);
impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
pub(crate) fn ledger() -> (TestDir, PathBuf, Connection, i64) {
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let dir = TestDir(std::env::temp_dir().join(format!(
        "tokenledger-dirty-bucket-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
    )));
    std::fs::create_dir(&dir.0).unwrap();
    let path = dir.0.join("anonymous.db");
    db::init_test_db(&path).unwrap();
    let conn = db::get_connection(&path).unwrap();
    conn.execute("INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id,cost_usd)
        VALUES('claude','A',100,10,'2026-10-05 10:00:00','s','source','machine',1.0)",[]).unwrap();
    let id = conn.last_insert_rowid();
    (dir, path, conn, id)
}
pub(crate) fn revision(conn: &Connection, id: i64) -> i64 {
    conn.query_row(
        "SELECT sync_revision FROM token_logs WHERE id=?1",
        [id],
        |r| r.get(0),
    )
    .unwrap()
}
pub(crate) fn dirty(conn: &Connection) -> DirtySnapshot {
    dirty_snapshot(conn, "user-a", "machine", &HashSet::new()).unwrap()
}
pub(crate) fn bucket(model: &str, hour: &str) -> Bucket {
    Bucket {
        tool: "claude".into(),
        model: model.into(),
        hour_bucket: hour.into(),
        machine_id: "machine".into(),
    }
}

fn insert_log(
    conn: &Connection,
    key: &str,
    machine_id: &str,
    timestamp: &str,
    sync_status: i64,
    cloud_user_id: Option<&str>,
) -> i64 {
    conn.execute(
        "INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id,sync_status,cloud_user_id)
         VALUES('claude','A',10,1,?1,?2,?3,?4,?5,?6)",
        params![timestamp, key, key, machine_id, sync_status, cloud_user_id],
    )
    .unwrap();
    conn.last_insert_rowid()
}

pub(super) fn raw_ids(conn: &Connection, user: &str, fallback: &str) -> Vec<i64> {
    let mut statement = conn.prepare(RAW_SYNC_LOGS_SQL).unwrap();
    statement
        .query_map(params![user, fallback], |row| row.get(0))
        .unwrap()
        .collect::<Result<_>>()
        .unwrap()
}

fn pending_work(conn: &Connection, user: &str, fallback: &str) -> bool {
    conn.query_row(PENDING_SYNC_WORK_SQL, params![user, fallback], |row| {
        row.get(0)
    })
    .unwrap()
}

#[test]
fn local_and_empty_machine_rows_are_upload_work() {
    let (_dir, _path, conn, local_id) = ledger();
    let empty_id = insert_log(&conn, "empty-machine", "", "2026-10-05 10:00:00", 0, None);

    let ids = raw_ids(&conn, "user-a", "machine");
    assert!(ids.contains(&local_id));
    assert!(ids.contains(&empty_id));
    assert!(pending_work(&conn, "user-a", "machine"));
}

#[test]
fn external_pending_row_is_not_upload_work() {
    let (_dir, _path, conn, local_id) = ledger();
    conn.execute(
        "UPDATE token_logs SET sync_status=1,cloud_user_id='user-a' WHERE id=?1",
        [local_id],
    )
    .unwrap();
    insert_log(
        &conn,
        "external-pending",
        "other-machine",
        "2026-10-05 10:30:00",
        0,
        None,
    );

    assert!(!pending_work(&conn, "user-a", "machine"));
    assert!(raw_ids(&conn, "user-a", "machine").is_empty());
}

#[test]
fn external_row_synced_for_another_account_is_not_upload_work() {
    let (_dir, _path, conn, local_id) = ledger();
    conn.execute(
        "UPDATE token_logs SET sync_status=1,cloud_user_id='user-a' WHERE id=?1",
        [local_id],
    )
    .unwrap();
    insert_log(
        &conn,
        "external-other-user",
        "other-machine",
        "2026-10-05 10:30:00",
        1,
        Some("user-b"),
    );

    assert!(!pending_work(&conn, "user-a", "machine"));
    assert!(raw_ids(&conn, "user-a", "machine").is_empty());
}

#[test]
fn external_repriced_row_is_not_upload_work() {
    let (_dir, path, conn, local_id) = ledger();
    conn.execute(
        "UPDATE token_logs SET sync_status=1,cloud_user_id='user-a' WHERE id=?1",
        [local_id],
    )
    .unwrap();
    let external_id = insert_log(
        &conn,
        "external-repriced",
        "other-machine",
        "2026-10-05 10:30:00",
        1,
        Some("user-a"),
    );
    crate::cloud_sync::pipeline::backfill_null_costs(&path, &serde_json::json!({})).unwrap();
    assert_eq!(
        conn.query_row(
            "SELECT sync_status FROM token_logs WHERE id=?1",
            [external_id],
            |row| row.get::<_, i64>(0)
        )
        .unwrap(),
        0,
        "真实费用回填把外机行重新标记为待同步"
    );

    assert!(!pending_work(&conn, "user-a", "machine"));
    assert!(raw_ids(&conn, "user-a", "machine").is_empty());
}

/// 现状登记（评审 T1）：同步补写的金额写入后冻结。一次错价修订期间补写的金额，
/// 价格表回正后不会被纠正；没补写过的行仍按当时生效的表现算，所以会跟着回正。
/// 这条测试钉住的是当前行为与 MODEL_PRICING.md「内置价更新何时生效」的说明，
/// 改成能纠正时要同时改那份文档与云端重传口径。
#[test]
fn a_cost_backfilled_under_a_wrong_table_stays_after_the_table_is_corrected() {
    let (_dir, path, conn, _stored_id) = ledger();
    let insert = |key: &str| {
        conn.execute(
            "INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id)
             VALUES('claude','priced-model',1000000,0,'2026-10-05 11:00:00','s',?1,'machine')",
            [key],
        )
        .unwrap();
        conn.last_insert_rowid()
    };
    let cost = |id: i64| {
        conn.query_row("SELECT cost_usd FROM token_logs WHERE id=?1", [id], |row| {
            row.get::<_, Option<f64>>(0)
        })
        .unwrap()
    };
    let wrong = serde_json::json!({ "default": { "input": 1.0, "output": 3.0 }, "priced-model": { "input": 30.0, "output": 15.0 } });
    let corrected = serde_json::json!({ "default": { "input": 1.0, "output": 3.0 }, "priced-model": { "input": 3.0, "output": 15.0 } });

    let during_wrong_table = insert("during-wrong-table");
    crate::cloud_sync::pipeline::backfill_null_costs(&path, &wrong).unwrap();
    assert_eq!(cost(during_wrong_table), Some(30.0));

    let after_correction = insert("after-correction");
    crate::cloud_sync::pipeline::backfill_null_costs(&path, &corrected).unwrap();
    assert_eq!(cost(after_correction), Some(3.0));
    assert_eq!(
        cost(during_wrong_table),
        Some(30.0),
        "已补写的金额冻结，不随价格表回正"
    );
}

#[test]
fn account_reset_uploads_only_local_machine_rows() {
    let (_dir, _path, conn, local_id) = ledger();
    let empty_id = insert_log(&conn, "empty-machine", "", "2026-10-05 10:00:00", 0, None);
    let external_id = insert_log(
        &conn,
        "external-reset",
        "other-machine",
        "2026-10-05 10:30:00",
        1,
        Some("user-b"),
    );
    conn.execute(
        "UPDATE token_logs SET sync_status=0,cloud_user_id=NULL,synced_at=NULL",
        [],
    )
    .unwrap();

    let mut ids = raw_ids(&conn, "user-a", "machine");
    ids.sort_unstable();
    let mut expected = vec![local_id, empty_id];
    expected.sort_unstable();
    assert_eq!(ids, expected);
    assert!(!ids.contains(&external_id));
    assert!(pending_work(&conn, "user-a", "machine"));
}

#[test]
fn account_reset_with_only_external_rows_has_no_upload_work() {
    let (_dir, _path, conn, _id) = ledger();
    conn.execute(
        "UPDATE token_logs SET machine_id='other-machine',sync_status=1,cloud_user_id='user-b'",
        [],
    )
    .unwrap();
    conn.execute(
        "UPDATE token_logs SET sync_status=0,cloud_user_id=NULL,synced_at=NULL",
        [],
    )
    .unwrap();

    assert!(!pending_work(&conn, "user-a", "machine"));
    assert!(raw_ids(&conn, "user-a", "machine").is_empty());
}

#[test]
fn dirty_snapshot_ignores_external_machine_buckets() {
    let (_dir, _path, conn, _id) = ledger();
    conn.execute_batch(
        "INSERT INTO scan_cloud_dirty_buckets(user_id,tool,model,hour_bucket,machine_id)
         VALUES
             ('user-a','claude','A','2026-10-05 10:00:00','machine'),
             ('user-a','claude','A','2026-10-05 10:00:00','other-machine')",
    )
    .unwrap();

    let event = dirty(&conn);
    assert_eq!(
        event.buckets,
        HashSet::from([bucket("A", "2026-10-05 10:00:00")])
    );
    assert_eq!(event.ids.len(), 1);
}

#[test]
fn remember_sending_does_not_emit_external_machine_events() {
    let (_dir, _path, conn, local_id) = ledger();
    let external_id = insert_log(
        &conn,
        "external-sent",
        "other-machine",
        "2026-10-05 10:00:00",
        0,
        None,
    );
    remember_sending(&conn, "user-a", "machine", [local_id, external_id]).unwrap();
    assert_eq!(
        conn.query_row(
            "SELECT COUNT(*) FROM scan_cloud_sent_identities WHERE source_key='external-sent'",
            [],
            |row| row.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
    conn.execute(
        "UPDATE token_logs SET model='B' WHERE id=?1 OR id=?2",
        params![local_id, external_id],
    )
    .unwrap();

    let event = dirty(&conn);
    assert_eq!(
        event.buckets,
        HashSet::from([bucket("A", "2026-10-05 10:00:00")])
    );
}

#[test]
fn external_dirty_buckets_do_not_reupload_synced_local_rows() {
    let (_dir, _path, conn, local_id) = ledger();
    mark_uploaded_revisions(
        &conn,
        "user-a",
        "done",
        &[(local_id, revision(&conn, local_id))],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO scan_cloud_dirty_buckets(user_id,tool,model,hour_bucket,machine_id)
         VALUES ('user-a','claude','A','2026-10-05 10:00:00','other-machine')",
        [],
    )
    .unwrap();
    assert!(!pending_work(&conn, "user-a", "machine"));
    assert!(raw_ids(&conn, "user-a", "machine").is_empty());
    assert!(dirty(&conn).ids.is_empty());
}

#[test]
fn first_upload_in_flight_move_reopen_and_stale_receipt_preserve_old_identity() {
    let (_dir, path, conn, id) = ledger();
    let old = revision(&conn, id);
    let tx = conn.unchecked_transaction().unwrap();
    remember_sending(&tx, "user-a", "machine", [id]).unwrap();
    tx.commit().unwrap();
    conn.execute(
        "UPDATE token_logs SET model='B',timestamp='2026-10-05 11:00:00' WHERE id=?1",
        [id],
    )
    .unwrap();
    assert_eq!(
        mark_uploaded_revisions(&conn, "user-a", "stale", &[(id, old)]).unwrap(),
        0
    );
    drop(conn);
    let conn = db::get_connection(&path).unwrap();
    let event = dirty(&conn);
    assert!(event.buckets.contains(&bucket("A", "2026-10-05 10:00:00")));
    let mut payloads = Vec::new();
    let mut deletes = Vec::new();
    repair_payloads(
        &event,
        &BTreeMap::new(),
        false,
        "user-a",
        &mut payloads,
        &mut deletes,
        &|_| 1.0,
    );
    assert_eq!(
        deletes,
        vec![bucket("A", "2026-10-05 10:00:00").unique_key()]
    );
    // A failed cloud call does not acknowledge anything.
    assert_eq!(dirty(&conn).ids, event.ids);
    assert!(dirty_snapshot(&conn, "user-b", "machine", &HashSet::new())
        .unwrap()
        .ids
        .is_empty());
}

#[test]
fn old_bucket_upload_recomputes_remaining_synced_members() {
    let (_dir, _path, conn, id) = ledger();
    mark_uploaded_revisions(&conn, "user-a", "old", &[(id, revision(&conn, id))]).unwrap();
    conn.execute("INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id,cost_usd,sync_status,cloud_user_id)
        VALUES('claude','A',20,2,'2026-10-05 10:30:00','other','other','machine',0.2,1,'user-a')",[]).unwrap();
    conn.execute("UPDATE token_logs SET model='B' WHERE id=?1", [id])
        .unwrap();
    let rows: Vec<(String, i64, i64)> = conn
        .prepare(RAW_SYNC_LOGS_SQL)
        .unwrap()
        .query_map(params!["user-a", "machine"], |r| {
            Ok((r.get(2)?, r.get(3)?, r.get(10)?))
        })
        .unwrap()
        .collect::<Result<_>>()
        .unwrap();
    assert!(rows.iter().any(|r| r.0 == "A" && r.1 == 20));
    assert!(dirty(&conn)
        .buckets
        .contains(&bucket("A", "2026-10-05 10:00:00")));
}

#[test]
fn chained_moves_delete_recreate_and_ack_never_clear_new_events() {
    let (_dir, _path, conn, id) = ledger();
    remember_sending(&conn, "user-a", "machine", [id]).unwrap();
    conn.execute("UPDATE token_logs SET model='B'", []).unwrap();
    let first = dirty(&conn);
    remember_sending(&conn, "user-a", "machine", [id]).unwrap();
    conn.execute("UPDATE token_logs SET model='C'", []).unwrap();
    acknowledge_dirty(&conn, "user-a", &first.ids).unwrap();
    let second = dirty(&conn);
    assert!(second.buckets.contains(&bucket("B", "2026-10-05 10:00:00")));
    assert!(second.ids.iter().all(|id| *id > *first.ids.last().unwrap()));
    conn.execute("DELETE FROM token_logs WHERE id=?1", [id])
        .unwrap();
    conn.execute("INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id)
        VALUES('claude','A',7,1,'2026-10-05 10:00:00','s','source','machine')",[]).unwrap();
    acknowledge_dirty(&conn, "user-a", &second.ids).unwrap();
    let final_events = dirty(&conn);
    assert!(!final_events.ids.is_empty());
    let key = bucket("A", "2026-10-05 10:00:00").unique_key();
    let mut logs = vec![serde_json::json!({"unique_key":key})];
    let mut deletes = vec![key.clone()];
    repair_payloads(
        &final_events,
        &BTreeMap::new(),
        false,
        "user-a",
        &mut logs,
        &mut deletes,
        &|_| 0.0,
    );
    assert!(
        !deletes.contains(&key),
        "recreated live bucket must survive"
    );
    let tx = conn.unchecked_transaction().unwrap();
    acknowledge_dirty(&tx, "user-a", &final_events.ids).unwrap();
    drop(tx);
    assert_eq!(
        dirty(&conn).ids,
        final_events.ids,
        "local receipt rollback preserves events"
    );
}

#[test]
fn gateway_members_are_preserved_and_mixed_snapshot_is_rejected() {
    let (_dir, _path, conn, id) = ledger();
    let mut row = gateway_cloud::HourRow {
        timestamp: "2026-10-01 10:00:00".to_string(),
        id,
        sync_revision: revision(&conn, id),
        tool: "claude".into(),
        model: "A".into(),
        input_tokens: 100,
        output_tokens: 10,
        cached_tokens: 0,
        cache_write_tokens: 0,
        cache_write_known: None,
        cost_usd: Some(1.0),
        machine_id: "machine".into(),
        pending: false,
        gateway: false,
        superseded: false,
    };
    let mut gateway = row.clone();
    gateway.gateway = true;
    gateway.id = 0;
    gateway.input_tokens = 50;
    gateway.cost_usd = Some(2.0);
    let hours = BTreeMap::from([("2026-10-05 10:00:00".into(), vec![row.clone(), gateway])]);
    assert!(gateway_snapshot_matches(&conn, &hours, "machine").unwrap());
    let event = DirtySnapshot {
        ids: vec![],
        buckets: HashSet::from([bucket("A", "2026-10-05 10:00:00")]),
    };
    let mut logs = Vec::new();
    let mut deletes = vec![event.buckets.iter().next().unwrap().unique_key()];
    repair_payloads(
        &event,
        &hours,
        false,
        "user-a",
        &mut logs,
        &mut deletes,
        &|r| r.cost_usd.unwrap(),
    );
    assert!(deletes.is_empty());
    assert_eq!(logs[0]["input_tokens"], 150);
    assert_eq!(logs[0]["gateway_requests"], 1);
    assert_eq!(logs[0]["cost_usd"], 3.0);
    conn.execute("UPDATE token_logs SET output_tokens=20", [])
        .unwrap();
    assert!(!gateway_snapshot_matches(&conn, &hours, "machine").unwrap());
    row.sync_revision = revision(&conn, id);
    let fresh = BTreeMap::from([("2026-10-05 10:00:00".into(), vec![row])]);
    assert!(gateway_snapshot_matches(&conn, &fresh, "machine").unwrap());
    conn.execute("INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id)
        VALUES('claude','A',7,1,'2026-10-05 10:00:00','s2','new','machine')",[]).unwrap();
    assert!(!gateway_snapshot_matches(&conn, &fresh, "machine").unwrap());
}

#[test]
fn antigravity_ordinary_upload_projection_includes_all_members_and_nulls_unknown_bucket() {
    let (_dir, _path, conn, id) = ledger();
    conn.execute("UPDATE token_logs SET tool='antigravity',cached_tokens=0,cache_write_tokens=0,usage_provenance='reported',cache_write_known=0,sync_status=0 WHERE id=?1",[id]).unwrap();
    conn.execute("INSERT INTO token_logs(tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,timestamp,session_id,unique_key,machine_id,usage_provenance,cache_write_known,sync_status,cloud_user_id) VALUES('antigravity','A',10,2,20,5,'2026-10-05 10:00:00','s2','source2','machine','reported',1,1,'user-a')",[]).unwrap();
    let mut stmt = conn.prepare(RAW_SYNC_LOGS_SQL).unwrap();
    let members = stmt
        .query_map(params!["user-a", "machine"], |r| {
            Ok((
                r.get::<_, i64>(5)?,
                r.get::<_, i64>(6)?,
                r.get::<_, Option<bool>>(13)?,
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>>>()
        .unwrap();
    assert_eq!(members.len(), 2);
    assert_eq!(
        crate::cloud_sync::pipeline::scan_cache_write_projection(members),
        None
    );
    assert_eq!(
        crate::cloud_sync::pipeline::scan_cache_write_projection([
            (20, 0, Some(true)),
            (20, 5, Some(true))
        ]),
        Some(5)
    );
    assert_eq!(
        crate::cloud_sync::pipeline::scan_cache_write_projection([(0, 0, None)]),
        Some(0)
    );
    assert_eq!(
        crate::cloud_sync::pipeline::scan_cache_write_projection([
            (20, 0, None),
            (20, 5, Some(true))
        ]),
        None
    );
}

#[test]
fn antigravity_selected_label_move_repairs_old_bucket_with_null_write_and_deletes_empty() {
    let (_dir, _path, conn, id) = ledger();
    conn.execute("UPDATE token_logs SET tool='antigravity',usage_provenance='reported',cache_write_known=0,sync_status=0 WHERE id=?1",[id]).unwrap();
    remember_sending(&conn, "user-a", "machine", [id]).unwrap();
    let previous = revision(&conn, id);
    conn.execute(
        "UPDATE token_logs SET model='B',timestamp='2026-10-05 11:00:00',sync_status=0 WHERE id=?1",
        [id],
    )
    .unwrap();
    let event = dirty(&conn);
    let old = Bucket {
        tool: "antigravity".into(),
        ..bucket("A", "2026-10-05 10:00:00")
    };
    assert!(event.buckets.contains(&old));
    assert_eq!(
        mark_uploaded_revisions(&conn, "user-a", "stale", &[(id, previous)]).unwrap(),
        0
    );
    let mut payloads = Vec::new();
    let mut deletes = Vec::new();
    repair_payloads(
        &event,
        &BTreeMap::new(),
        false,
        "user-a",
        &mut payloads,
        &mut deletes,
        &|_| 1.0,
    );
    assert_eq!(deletes, vec![old.unique_key()]);
    let remaining = gateway_cloud::HourRow {
        timestamp: "2026-10-01 10:00:00".to_string(),
        id: 99,
        sync_revision: 0,
        tool: "antigravity".into(),
        model: "A".into(),
        input_tokens: 1,
        output_tokens: 1,
        cached_tokens: 0,
        cache_write_tokens: 0,
        cache_write_known: Some(false),
        cost_usd: None,
        machine_id: "machine".into(),
        pending: true,
        gateway: false,
        superseded: false,
    };
    let hours = BTreeMap::from([("2026-10-05 10:00:00".into(), vec![remaining])]);
    payloads.clear();
    deletes.clear();
    repair_payloads(
        &event,
        &hours,
        false,
        "user-a",
        &mut payloads,
        &mut deletes,
        &|_| 1.0,
    );
    assert!(deletes.is_empty());
    assert!(payloads[0]["cache_write_tokens"].is_null());
    assert_eq!(payloads[0]["unique_key"], old.unique_key());
}
