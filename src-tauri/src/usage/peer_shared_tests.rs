use crate::db;
use chrono::Local;
use serde_json::json;

use super::*;
use crate::usage::gateway_overlay;
use crate::usage::import_store::store_dir;
use crate::usage::overlay_test_support::{insert_scan, local_ts, test_app};

pub(crate) fn shared(
    computer: &str,
    at: DateTime<Local>,
    session: &str,
    input: i64,
    output: i64,
) -> SharedCall {
    parse_call(
        computer,
        &json!({
            "t": at.with_timezone(&Utc).to_rfc3339(), "agent": "claude", "provider": "anthropic",
            "model": "claude-sonnet-5", "in": input, "out": output, "ms": 2000,
            "status": 200, "session": session, "rid": format!("req-{input}"), "source": "gateway"
        }),
    )
    .expect("counted call")
}

pub(super) fn merged(db_path: &Path) -> Vec<(i64, String)> {
    let conn = gateway_overlay::open_stats_connection(db_path).unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT input_tokens, machine_id FROM token_logs ORDER BY input_tokens, machine_id",
        )
        .unwrap();
    let rows = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    rows
}

#[test]
fn shared_calls_are_counted_under_their_computer_and_never_replace_a_scan() {
    let (app, root) = test_app("peer_shared");
    let db_path = app.db_path();
    let conn = db::get_connection(&db_path).unwrap();
    insert_scan(
        &conn,
        "a",
        "sess-1",
        &local_ts(10, 0, 1).format("%Y-%m-%d %H:%M:%S").to_string(),
        100,
        20,
    );
    drop(conn);
    assert!(gateway_overlay::ledger_signature(&db_path).is_none());

    // The same session and fingerprint as the scan: still another computer's call.
    let calls = vec![
        shared("aa", local_ts(10, 0, 2), "sess-1", 100, 20),
        shared("aa", local_ts(10, 0, 2), "sess-1", 100, 20),
        shared("bb", local_ts(11, 0, 0), "", 40, 2),
    ];
    let meta = write_store(
        &db_path,
        &calls,
        vec![SharedComputer {
            id: "aa".into(),
            name: "studio".into(),
            days: 1,
            calls: 2,
        }],
    )
    .unwrap();
    assert_eq!(read_meta(&db_path), Some(meta));
    assert!(signature(&db_path).is_some());
    assert!(gateway_overlay::ledger_signature(&db_path).is_some());

    assert_eq!(
        merged(&db_path),
        vec![
            (40, "peer:bb".to_string()),
            (100, "mac".to_string()),
            (100, "peer:aa".to_string()),
        ]
    );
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
            source: "shared-peer".to_string(),
            provider: "anthropic".to_string(),
            latency_ms: Some(2000),
            context: None,
        })
    );
    drop(conn);

    // The local merge cannot include remote rows in this computer's cloud totals.
    assert!(
        crate::cloud_sync::gateway_cloud::collect_hours(&db_path, "user-a", "mac")
            .unwrap()
            .is_empty()
    );

    clear(&db_path).unwrap();
    assert!(signature(&db_path).is_none() && read_meta(&db_path).is_none());
    assert_eq!(merged(&db_path), vec![(100, "mac".to_string())]);
    clear(&db_path).unwrap();
    let _ = fs::remove_dir_all(root);
}

#[test]
fn rows_keep_session_tool_and_tokens() {
    let call = shared("aa", local_ts(9, 30, 0), "", 7, 3);
    let row = call_to_row(&call, &crate::usage::stats_model::local_storage_time).unwrap();
    assert_eq!(row.source, RowSource::SharedPeer);
    assert_eq!(row.machine_id.as_deref(), Some("peer:aa"));
    assert!(!row.real_session);
    assert!(crate::usage::overlay_row::is_synthetic_session(
        &row.session_id
    ));
    assert!(row.session_id.ends_with(&row.request_id));
    assert_eq!((row.input_tokens, row.output_tokens), (7, 3));
    assert_eq!(row.timestamp, "2026-10-20 09:30:00");
    assert_eq!(row.start_timestamp, "2026-10-20 09:29:58");
}

#[test]
fn identity_is_stable_and_model_falls_back() {
    let value = json!({"t": "2026-10-20T01:00:00+08:00", "provider": "p", "req": "p/m-1", "in": 1});
    let first = parse_call("aa", &value).unwrap();
    assert_eq!(first.model, "m-1");
    assert_eq!(first.t, "2026-10-19T17:00:00+00:00");
    assert_eq!(first, parse_call("aa", &value).unwrap());
    let served = json!({"t": "2026-10-20T01:00:00+08:00", "provider": "p", "served": "s", "req": "p/m-1", "in": 1});
    assert_eq!(parse_call("aa", &served).unwrap().model, "s");
}

#[test]
fn corrupt_store_is_an_error_not_dropped() {
    let (app, root) = test_app("peer_shared");
    let db_path = app.db_path();
    fs::create_dir_all(store_dir(&db_path)).unwrap();
    fs::write(store_path(&db_path), "not json\n").unwrap();
    assert!(read_rows(&db_path).is_err());
    assert!(gateway_overlay::open_stats_connection(&db_path).is_err());
    let _ = fs::remove_dir_all(root);
}

/// `(input, cache split is proven)` of every row, as the dashboard decides it.
fn proven_splits(conn: &rusqlite::Connection) -> Vec<(i64, bool)> {
    conn.prepare(
        "SELECT input_tokens, cached_tokens, cache_write_tokens, cache_write_known
           FROM token_logs ORDER BY input_tokens",
    )
    .unwrap()
    .query_map([], |row| {
        Ok((
            row.get(0)?,
            crate::usage::cache_split_is_proven(row.get(1)?, row.get(2)?, row.get(3)?),
        ))
    })
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

#[test]
fn stated_cache_writes_survive_the_store_the_live_view_and_the_snapshot() {
    let (app, root) = test_app("peer_shared_cache_known");
    let db_path = app.db_path();
    drop(db::get_connection(&db_path).unwrap());
    let call = |input: i64, cache_write: Option<i64>| {
        let mut value = json!({
            "t": local_ts(10, 0, 0).to_rfc3339(), "agent": "claude", "provider": "p",
            "model": "m", "in": input, "out": 3, "cache_read": 7
        });
        if let Some(tokens) = cache_write {
            value["cache_write"] = json!(tokens);
        }
        parse_call("aa", &value).unwrap()
    };
    let calls = [
        call(1, Some(0)),
        call(2, None),
        call(3, Some(2)),
        // The same call twice, stated only in the later copy.
        call(4, None),
        call(4, Some(0)),
    ];
    write_store(&db_path, &calls, vec![]).unwrap();
    let stated = vec![(1, true), (2, false), (3, true), (4, true)];

    let live = gateway_overlay::open_stats_connection(&db_path).unwrap();
    assert_eq!(proven_splits(&live), stated);
    drop(live);

    gateway_overlay::publish_query_snapshot(&app).unwrap();
    let (snapshot, ..) = gateway_overlay::open_query_connection(&db_path).unwrap();
    assert_eq!(proven_splits(&snapshot), stated);
    drop(snapshot);

    // A snapshot an older version wrote stays readable, inferred as before.
    let file = app.app_data_dir().join("query-ledger-v1.sqlite3");
    let old = rusqlite::Connection::open(&file).unwrap();
    old.execute_batch("ALTER TABLE gateway_rows DROP COLUMN cache_write_known")
        .unwrap();
    drop(old);
    let (snapshot, ..) = gateway_overlay::open_query_connection(&db_path).unwrap();
    assert_eq!(
        proven_splits(&snapshot),
        vec![(1, false), (2, false), (3, true), (4, false)]
    );
    drop(snapshot);
    let _ = fs::remove_dir_all(root);
}
