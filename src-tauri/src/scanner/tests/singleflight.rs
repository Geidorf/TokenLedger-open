//! `scanner::tests` 的 singleflight 分片（原 `scanner/tests.rs` 里的 `scanner_singleflight_tests`）。
//!
//! 共享导入留在 `tests/mod.rs`；本文件经 `use super::*;` 取得它们，
//! 且 `super::super::` 仍指向 `scanner`（与拆分前的层级深度一致）。

use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;

#[test]
fn concurrent_callers_share_one_scan_result() {
    let key = std::env::temp_dir().join(format!(
        "tokenledger-singleflight-{}-{}.db",
        std::process::id(),
        Local::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    let starts = Arc::new(AtomicUsize::new(0));
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();

    let leader_key = key.clone();
    let leader_starts = Arc::clone(&starts);
    let leader = thread::spawn(move || {
        run_scan_singleflight_with(&leader_key, || {
            leader_starts.fetch_add(1, Ordering::SeqCst);
            started_tx.send(()).expect("signal leader start");
            release_rx.recv().expect("release leader");
            Ok(ScanOutcome {
                inserted: 7,
                discovered_models: vec!["shared-model".to_string()],
                ..ScanOutcome::default()
            })
        })
    });

    started_rx.recv().expect("leader started");
    let flight = {
        let active = active_scan_flights()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        Arc::clone(active.get(&key).expect("active scan flight"))
    };

    let follower_key = key.clone();
    let follower_starts = Arc::clone(&starts);
    let follower = thread::spawn(move || {
        run_scan_singleflight_with(&follower_key, || {
            follower_starts.fetch_add(1, Ordering::SeqCst);
            Ok(ScanOutcome {
                inserted: 99,
                discovered_models: vec!["duplicate".to_string()],
                ..ScanOutcome::default()
            })
        })
    });

    let follower_deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while Arc::strong_count(&flight) < 4 && std::time::Instant::now() < follower_deadline {
        thread::sleep(std::time::Duration::from_millis(1));
    }
    assert!(
        Arc::strong_count(&flight) >= 4,
        "follower did not join the active flight"
    );
    release_tx.send(()).expect("release scan");

    let (leader_result, leader_ran) = leader.join().expect("leader join");
    let (follower_result, follower_ran) = follower.join().expect("follower join");
    let leader_result = leader_result.expect("leader result");
    let follower_result = follower_result.expect("follower result");

    assert!(leader_ran);
    assert!(!follower_ran);
    assert_eq!(starts.load(Ordering::SeqCst), 1);
    assert_eq!(leader_result.inserted, 7);
    assert_eq!(follower_result.inserted, 7);
    assert_eq!(follower_result.discovered_models, vec!["shared-model"]);
}
