//! 协调器测试：缓存、单飞、最近结果复用、陈旧判定与命令入口。
//!
//! 原先内联在 `quota/mod.rs`（1,845 行），比协调器本身还长；拆开后编辑协调器不必先滚过测试。

use super::*;
use crate::poisoned_lock;
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::sync::Barrier;

struct TestAppData {
    path: PathBuf,
}

impl TestAppData {
    fn new(label: &str) -> Self {
        let counter = ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let path = env::temp_dir().join(format!(
            "tokenledger-quota-unit-{label}-{}-{counter}",
            std::process::id()
        ));
        fs::create_dir_all(&path).expect("create quota unit-test appdata");
        Self { path }
    }
}

impl Drop for TestAppData {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn synthetic_event(observed_at: DateTime<Utc>, used_percent: f64) -> NormalizedEvent {
    NormalizedEvent {
        observed_at,
        plan_type: Some("test-plan".to_string()),
        primary: Some(NormalizedWindow {
            used_percent,
            window_minutes: Some(300),
            resets_at: None,
        }),
        secondary: None,
        credits: None,
    }
}

fn expire_recent(coordinator: &QuotaCoordinator, root: &Path) {
    let mut state = coordinator.lock_state();
    if let Some(root_state) = state.roots.get_mut(root) {
        root_state.recent = None;
    }
}

#[test]
fn concurrent_refreshes_share_one_in_flight_scan_and_recent_result() {
    let coordinator = Arc::new(QuotaCoordinator::default());
    let barrier = Arc::new(Barrier::new(3));
    let scans = Arc::new(AtomicUsize::new(0));
    let root = PathBuf::from("synthetic-single-flight-root");
    let observed_at = Utc::now() - chrono::Duration::minutes(1);

    let mut threads = Vec::new();
    for _ in 0..2 {
        let coordinator = coordinator.clone();
        let barrier = barrier.clone();
        let scans = scans.clone();
        let root = root.clone();
        threads.push(std::thread::spawn(move || {
            barrier.wait();
            coordinator.refresh_with(root, || {
                scans.fetch_add(1, AtomicOrdering::SeqCst);
                std::thread::sleep(Duration::from_millis(75));
                Ok(synthetic_event(observed_at, 37.0))
            })
        }));
    }

    barrier.wait();
    let first = threads.remove(0).join().expect("first refresh thread");
    let second = threads.remove(0).join().expect("second refresh thread");
    assert_eq!(scans.load(AtomicOrdering::SeqCst), 1);
    assert_eq!(first, second);

    let reused = coordinator.refresh_with(root, || {
        scans.fetch_add(1, AtomicOrdering::SeqCst);
        Ok(synthetic_event(observed_at, 88.0))
    });
    assert_eq!(scans.load(AtomicOrdering::SeqCst), 1);
    assert_eq!(reused.windows[0].used, Some(37.0));
}

#[test]
fn permission_failure_keeps_root_scoped_last_good_as_stale() {
    let coordinator = QuotaCoordinator::default();
    let root_a = PathBuf::from("synthetic-cache-root-a");
    let root_b = PathBuf::from("synthetic-cache-root-b");
    let observed_at = Utc::now() - chrono::Duration::minutes(1);

    let first = coordinator.refresh_with(root_a.clone(), || Ok(synthetic_event(observed_at, 41.0)));
    assert_eq!(first.status, QuotaStatus::Ok);
    expire_recent(&coordinator, &root_a);

    let unrelated = coordinator.refresh_with(root_b, || Err(ScanFailure::PermissionDenied));
    assert_eq!(unrelated.status, QuotaStatus::Error);
    assert!(unrelated.windows.is_empty());

    let fallback = coordinator.refresh_with(root_a.clone(), || Err(ScanFailure::PermissionDenied));
    assert_eq!(fallback.status, QuotaStatus::Stale);
    assert_eq!(fallback.windows[0].status, QuotaWindowStatus::Stale);
    assert_eq!(fallback.windows[0].used, Some(41.0));
    assert_eq!(fallback.reason_code.as_deref(), Some("permission_denied"));
    assert_eq!(
        fallback.windows[0].reason_code.as_deref(),
        Some("permission_denied")
    );

    expire_recent(&coordinator, &root_a);
    let temporary = coordinator.refresh_with(root_a.clone(), || {
        Err(ScanFailure::SourceTemporarilyUnavailable)
    });
    assert_eq!(temporary.status, QuotaStatus::Stale);
    assert_eq!(temporary.windows[0].used, Some(41.0));
    assert_eq!(
        temporary.reason_code.as_deref(),
        Some("source_temporarily_unavailable")
    );

    expire_recent(&coordinator, &root_a);
    let truncated = coordinator.refresh_with(root_a, || Err(ScanFailure::SourceScanTruncated));
    assert_eq!(truncated.status, QuotaStatus::Stale);
    assert_eq!(truncated.windows[0].used, Some(41.0));
    assert_eq!(
        truncated.reason_code.as_deref(),
        Some("source_scan_truncated")
    );
}

#[test]
fn fetched_at_is_captured_after_the_scan_finishes() {
    let coordinator = QuotaCoordinator::default();
    let root = PathBuf::from("synthetic-completion-clock-root");
    let scan_completed_at = Arc::new(Mutex::new(None));
    let completed_for_scan = scan_completed_at.clone();
    let observed_at = Utc::now() - chrono::Duration::minutes(1);

    let envelope = coordinator.refresh_with(root, move || {
        std::thread::sleep(Duration::from_millis(10));
        let mut completed = poisoned_lock::lock(&completed_for_scan);
        *completed = Some(Utc::now());
        Ok(synthetic_event(observed_at, 29.0))
    });

    let completed_at = match scan_completed_at.lock() {
        Ok(completed) => *completed,
        Err(poisoned) => *poisoned.into_inner(),
    }
    .expect("scan completion timestamp");
    let fetched_at = DateTime::parse_from_rfc3339(&envelope.windows[0].fetched_at)
        .expect("fetchedAt timestamp")
        .with_timezone(&Utc);
    assert!(fetched_at.timestamp_millis() >= completed_at.timestamp_millis());
}

#[test]
fn clearing_authorization_removes_all_last_good_snapshots() {
    let coordinator = QuotaCoordinator::default();
    let root = PathBuf::from("synthetic-cleared-cache-root");
    let observed_at = Utc::now() - chrono::Duration::minutes(1);
    let first = coordinator.refresh_with(root.clone(), || Ok(synthetic_event(observed_at, 34.0)));
    assert_eq!(first.status, QuotaStatus::Ok);

    coordinator.clear();
    let after_clear =
        coordinator.refresh_with(root, || Err(ScanFailure::SourceTemporarilyUnavailable));
    assert_eq!(after_clear.status, QuotaStatus::Error);
    assert!(after_clear.windows.is_empty());
}

#[test]
fn clearing_authorization_during_refresh_discards_the_result() {
    let coordinator = Arc::new(QuotaCoordinator::default());
    let root = PathBuf::from("synthetic-in-flight-revocation-root");
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let coordinator_for_refresh = coordinator.clone();
    let root_for_refresh = root.clone();
    let observed_at = Utc::now() - chrono::Duration::minutes(1);

    let refresh = std::thread::spawn(move || {
        coordinator_for_refresh.refresh_with(root_for_refresh, || {
            started_tx.send(()).expect("signal refresh start");
            release_rx.recv().expect("release refresh");
            Ok(synthetic_event(observed_at, 52.0))
        })
    });

    started_rx.recv().expect("refresh started");
    coordinator.clear();
    release_tx.send(()).expect("release scanner");
    let discarded = refresh.join().expect("join revoked refresh");
    assert_eq!(discarded.status, QuotaStatus::AuthRequired);
    assert!(discarded.windows.is_empty());

    let after_clear =
        coordinator.refresh_with(root, || Err(ScanFailure::SourceTemporarilyUnavailable));
    assert_eq!(after_clear.status, QuotaStatus::Error);
    assert!(after_clear.windows.is_empty());
}

#[test]
fn permission_denied_has_a_distinct_high_priority_failure() {
    let permission = io::Error::from(io::ErrorKind::PermissionDenied);
    let other = io::Error::from(io::ErrorKind::Other);
    assert_eq!(
        runtime_io_failure(&permission),
        ScanFailure::PermissionDenied
    );
    assert_eq!(
        runtime_io_failure(&other),
        ScanFailure::SourceTemporarilyUnavailable
    );
}

#[test]
fn quota_app_server_requests_use_stable_protocol_without_experimental_opt_in() {
    let initialize = app_server_initialize_message();
    assert_eq!(initialize["method"], "initialize");
    assert_eq!(initialize["params"]["capabilities"], serde_json::json!({}));
    assert!(initialize["params"]["capabilities"]
        .get("experimentalApi")
        .is_none());
    assert_eq!(app_server_initialized_message()["method"], "initialized");
    let rate_limits = app_server_rate_limits_message();
    assert_eq!(rate_limits["method"], "account/rateLimits/read");
    assert!(rate_limits["params"].is_null());
}

#[test]
fn quota_app_server_only_classifies_structured_auth_errors_as_auth_required() {
    assert_eq!(
        classify_app_server_error(
            2,
            &serde_json::json!({
                "code": -32000,
                "message": "redacted",
                "data": { "reason": "auth_required" }
            }),
        ),
        AppServerFailure::AuthRequired
    );
    assert_eq!(
        classify_app_server_error(
            2,
            &serde_json::json!({
                "code": -32001,
                "message": "Server overloaded; retry later."
            }),
        ),
        AppServerFailure::Unavailable
    );
    assert_eq!(
        classify_app_server_error(
            2,
            &serde_json::json!({
                "code": -32603,
                "message": "auth_required"
            }),
        ),
        AppServerFailure::Unavailable
    );
    assert_eq!(
        classify_app_server_error(2, &Value::Null),
        AppServerFailure::SchemaUnsupported
    );
}

#[test]
fn quota_app_server_prefers_sorted_multi_bucket_data_and_whitelists_fields() {
    let result = serde_json::json!({
        "rateLimits": {
            "planType": "ignored-legacy",
            "primary": { "usedPercent": 99, "windowDurationMins": 300, "resetsAt": 2_000_000_000 }
        },
        "rateLimitsByLimitId": {
            "zeta": {
                "planType": "test-plan",
                "secondary": { "usedPercent": 20, "windowDurationMins": 10080, "resetsAt": 2_000_000_200 },
                "credits": { "balance": "12.5", "hasCredits": true, "unlimited": false },
                "accessToken": "SENSITIVE_APP_SERVER_TOKEN"
            },
            "alpha": {
                "planType": "test-plan",
                "primary": { "usedPercent": 10, "windowDurationMins": 300, "resetsAt": 2_000_000_100 }
            }
        },
        "privateAccount": "SENSITIVE_ACCOUNT"
    });

    let observation = parse_app_server_observation(result).expect("parse app-server result");
    assert_eq!(observation.buckets[0].id, "alpha");
    assert_eq!(observation.buckets[1].id, "zeta");
    let envelope = codex_envelope_from_app_server(
        observation,
        DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test time"),
    );
    assert_eq!(envelope.capability, QuotaCapability::Stable);
    assert!(envelope
        .windows
        .iter()
        .any(|window| window.window_id == "alpha:primary" && window.used == Some(10.0)));
    assert!(envelope.windows.iter().any(|window| {
        window.window_id == "zeta:credits"
            && window.unit == QuotaUnit::Credits
            && window.remaining == Some(12.5)
            && window.used.is_none()
    }));
    assert!(!envelope
        .windows
        .iter()
        .any(|window| window.used == Some(99.0)));
    let serialized = serde_json::to_string(&envelope).expect("serialize app-server envelope");
    assert!(!serialized.contains("SENSITIVE_APP_SERVER_TOKEN"));
    assert!(!serialized.contains("SENSITIVE_ACCOUNT"));
    assert!(!serialized.contains("ignored-legacy"));
}

#[test]
fn quota_app_server_rejects_oversized_live_bucket_or_window_sets() {
    let mut too_many_buckets = serde_json::Map::new();
    for index in 0..=APP_SERVER_MAX_BUCKETS {
        too_many_buckets.insert(
            format!("bucket-{index:02}"),
            serde_json::json!({
                "primary": { "usedPercent": 10, "windowDurationMins": 300 }
            }),
        );
    }
    assert_eq!(
        parse_app_server_observation(serde_json::json!({
            "rateLimitsByLimitId": too_many_buckets
        }))
        .expect_err("oversized bucket set must fail"),
        AppServerFailure::SchemaUnsupported
    );

    let mut too_many_windows = serde_json::Map::new();
    for index in 0..17 {
        too_many_windows.insert(
            format!("bucket-{index:02}"),
            serde_json::json!({
                "primary": { "usedPercent": 10, "windowDurationMins": 300 },
                "secondary": { "usedPercent": 20, "windowDurationMins": 10080 }
            }),
        );
    }
    assert_eq!(
        parse_app_server_observation(serde_json::json!({
            "rateLimitsByLimitId": too_many_windows
        }))
        .expect_err("oversized live window set must fail"),
        AppServerFailure::SchemaUnsupported
    );
}

#[test]
fn quota_app_server_accepts_backward_compatible_single_bucket() {
    let observation = parse_app_server_observation(serde_json::json!({
        "rateLimits": {
            "planType": "test-plan",
            "primary": { "usedPercent": 31, "windowDurationMins": 300, "resetsAt": 2_000_000_000 }
        },
        "rateLimitsByLimitId": null
    }))
    .expect("parse legacy rateLimits view");
    let envelope = codex_envelope_from_app_server(
        observation,
        DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test time"),
    );
    assert_eq!(envelope.windows[0].window_id, "primary");
    assert_eq!(envelope.windows[0].used, Some(31.0));
}

#[test]
fn quota_app_server_drops_unreasonable_reset_times_and_window_durations() {
    let now = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test time");
    let observation = parse_app_server_observation(serde_json::json!({
        "rateLimits": {
            "planType": "test-plan",
            "primary": {
                "usedPercent": 12,
                "windowDurationMins": CODEX_MAX_WINDOW_MINUTES + 1,
                "resetsAt": now.timestamp() - MAX_FUTURE_CLOCK_SKEW_SECONDS - 1
            },
            "secondary": {
                "usedPercent": 34,
                "windowDurationMins": 10080,
                "resetsAt": now.timestamp() + CODEX_MAX_RESET_SECONDS
                    + MAX_FUTURE_CLOCK_SKEW_SECONDS + 1
            }
        }
    }))
    .expect("parse app-server windows with invalid timing metadata");
    let envelope = codex_envelope_from_app_server(observation, now);
    assert_eq!(envelope.windows.len(), 2);
    let primary = envelope
        .windows
        .iter()
        .find(|window| window.window_id == "primary")
        .expect("primary window");
    assert_eq!(primary.window_minutes, None);
    assert_eq!(primary.resets_at, None);
    let secondary = envelope
        .windows
        .iter()
        .find(|window| window.window_id == "secondary")
        .expect("secondary window");
    assert_eq!(secondary.window_minutes, Some(10080));
    assert_eq!(secondary.resets_at, None);
}

#[test]
fn quota_jsonl_fallback_normalizes_credits_without_source_fields() {
    let line = serde_json::json!({
        "timestamp": "2030-03-17T17:46:40Z",
        "payload": {
            "rate_limits": {
                "plan_type": "test-plan",
                "primary": { "used_percent": 25, "window_minutes": 300 },
                "credits": {
                    "balance": "8.75",
                    "has_credits": true,
                    "unlimited": false,
                    "private": "SENSITIVE_JSONL_CREDITS"
                }
            }
        }
    })
    .to_string();
    let validation_at = DateTime::parse_from_rfc3339("2030-03-17T17:47:00Z")
        .expect("test validation time")
        .with_timezone(&Utc);
    let event =
        parse_rate_limit_event(line.as_bytes(), validation_at).expect("parse JSONL credits");
    let envelope = codex_envelope_from_event(event, validation_at);
    let credits = envelope
        .windows
        .iter()
        .find(|window| window.window_id == "credits")
        .expect("credits window");
    assert_eq!(credits.remaining, Some(8.75));
    assert!(credits.used.is_none());
    assert!(!serde_json::to_string(&envelope)
        .expect("serialize JSONL fallback")
        .contains("SENSITIVE_JSONL_CREDITS"));
}

#[test]
fn quota_jsonl_rejects_unreasonable_timing_and_marks_expired_reset_stale() {
    let directory = TestAppData::new("jsonl-window-timing-bounds");
    let root = directory.path.join("codex-home");
    let sessions = root.join("sessions");
    fs::create_dir_all(&sessions).expect("create JSONL timing sessions directory");
    let observed_at = DateTime::parse_from_rfc3339("2030-03-17T17:50:00Z")
        .expect("test observation time")
        .with_timezone(&Utc);
    let validation_at = observed_at + chrono::Duration::minutes(10);
    let events = [
        serde_json::json!({
            "timestamp": format_timestamp(observed_at),
            "rate_limits": {
                "primary": {
                    "used_percent": 10,
                    "window_minutes": CODEX_MAX_WINDOW_MINUTES + 1
                }
            }
        }),
        serde_json::json!({
            "timestamp": format_timestamp(observed_at),
            "rate_limits": {
                "primary": {
                    "used_percent": 20,
                    "window_minutes": 300,
                    "resets_at": (observed_at + chrono::Duration::days(9)).timestamp()
                }
            }
        }),
    ];
    let source = events
        .iter()
        .map(Value::to_string)
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    fs::write(sessions.join("invalid-timing.jsonl"), source)
        .expect("write invalid JSONL timing events");

    let error = scan_latest_rate_limit_event(&root, validation_at, DEFAULT_SCAN_LIMITS)
        .expect_err("invalid timing-only source must fail honestly");
    assert_eq!(error, ScanFailure::SourceSchemaUnsupported);

    let expired = serde_json::json!({
        "timestamp": format_timestamp(observed_at),
        "rate_limits": {
            "primary": {
                "used_percent": 30,
                "window_minutes": 300,
                "resets_at": (observed_at + chrono::Duration::minutes(1)).timestamp()
            }
        }
    })
    .to_string();
    let event = parse_rate_limit_event(expired.as_bytes(), validation_at)
        .expect("expired reset remains a valid historical observation");
    let envelope = codex_envelope_from_event(event, validation_at);
    assert_eq!(envelope.status, QuotaStatus::Stale);
    assert_eq!(envelope.windows[0].status, QuotaWindowStatus::Stale);
    assert_eq!(envelope.reason_code.as_deref(), Some("observation_stale"));
}

/// 仅用于「验证成功快照后子进程/进程树被及时回收」的非超时边界测试。
/// 生产路径 `APP_SERVER_TIMEOUT`（3s）保持不变；这里远小于 fake 脚本的 `sleep 30`，
/// 仍严格证明子进程在返回后即被终止，同时避免并发满负载门禁下进程调度抖动导致偶发超时。
#[cfg(unix)]
const APP_SERVER_PROCESS_CLEANUP_TEST_TIMEOUT: Duration = Duration::from_secs(15);

#[cfg(unix)]
#[test]
fn quota_app_server_child_is_terminated_after_a_successful_snapshot() {
    use std::os::unix::fs::PermissionsExt;

    let directory = TestAppData::new("app-server-success");
    let script = directory.path.join("fake-codex");
    fs::write(
        &script,
        r#"#!/bin/sh
IFS= read -r initialize
printf '%s\n' '{"id":1,"result":{"userAgent":"test"}}'
IFS= read -r initialized
IFS= read -r request
printf '%s\n' '{"id":2,"result":{"rateLimits":{"planType":"test-plan","primary":{"usedPercent":22,"windowDurationMins":300,"resetsAt":2000000000}},"rateLimitsByLimitId":null}}'
sleep 30
"#,
    )
    .expect("write fake Codex app-server");
    let mut permissions = fs::metadata(&script)
        .expect("script metadata")
        .permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(&script, permissions).expect("make fake Codex executable");

    let timeout = APP_SERVER_PROCESS_CLEANUP_TEST_TIMEOUT;
    let started = Instant::now();
    let observation =
        query_codex_app_server(script.as_os_str(), timeout).expect("query fake Codex app-server");
    assert_eq!(observation.buckets.len(), 1);
    assert!(started.elapsed() < timeout);
}

#[cfg(unix)]
#[test]
fn quota_app_server_kills_wrapper_descendants_that_hold_stdout_open() {
    use std::os::unix::fs::PermissionsExt;

    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }

    let directory = TestAppData::new("app-server-process-tree");
    let script = directory.path.join("fake-codex");
    let marker = directory.path.join("processes.txt");
    let source = format!(
        r#"#!/bin/sh
(
  trap '' HUP TERM
  while :; do :; done
) &
grandchild=$!
printf '%s %s\n' "$$" "$grandchild" > '{}'
IFS= read -r initialize
printf '%s\n' '{{"id":1,"result":{{"userAgent":"test"}}}}'
IFS= read -r initialized
IFS= read -r request
printf '%s\n' '{{"id":2,"result":{{"rateLimits":{{"planType":"test-plan","primary":{{"usedPercent":22,"windowDurationMins":300,"resetsAt":2000000000}}}},"rateLimitsByLimitId":null}}}}'
exit 0
"#,
        marker.display()
    );
    fs::write(&script, source).expect("write process-tree fake Codex");
    let mut permissions = fs::metadata(&script)
        .expect("script metadata")
        .permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(&script, permissions).expect("make process-tree fake executable");

    let timeout = APP_SERVER_PROCESS_CLEANUP_TEST_TIMEOUT;
    let started = Instant::now();
    let observation =
        query_codex_app_server(script.as_os_str(), timeout).expect("query process-tree fake Codex");
    assert_eq!(observation.buckets.len(), 1);
    assert!(started.elapsed() < timeout);

    let process_ids = fs::read_to_string(&marker).expect("read fake process IDs");
    let mut process_ids = process_ids
        .split_whitespace()
        .map(|value| value.parse::<i32>().expect("numeric fake process ID"));
    let wrapper = process_ids.next().expect("wrapper PID");
    let grandchild = process_ids.next().expect("grandchild PID");
    let mut grandchild_alive = unsafe { kill(grandchild, 0) == 0 };
    for _ in 0..50 {
        if !grandchild_alive {
            break;
        }
        thread::sleep(Duration::from_millis(10));
        grandchild_alive = unsafe { kill(grandchild, 0) == 0 };
    }
    if grandchild_alive {
        let _ = unsafe { kill(grandchild, 9) };
        let _ = unsafe { kill(-wrapper, 9) };
    }
    assert!(
        !grandchild_alive,
        "app-server grandchild survived tree kill"
    );
}

#[cfg(unix)]
#[test]
fn quota_app_server_reader_shutdown_is_bounded_with_an_open_writer() {
    use std::os::unix::net::UnixStream;
    use std::sync::mpsc;

    let (read_end, write_end) = UnixStream::pair().expect("create reader test pipe");
    let mut reader = spawn_app_server_reader(read_end);
    let (done_tx, done_rx) = mpsc::channel();
    // 写端保持打开时，读线程会停在阻塞读取上。关闭必须在超时后返回，
    // 不能一直等对端关掉。用单独线程等待，阻塞时测试失败而不是挂死整组用例。
    let worker = thread::spawn(move || {
        reader.shutdown(Duration::from_millis(25));
        let _ = done_tx.send(());
        reader
    });
    done_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("reader shutdown stayed blocked while the writer was still open");
    let reader = worker.join().expect("shutdown worker");
    drop(write_end);
    drop(reader);
}

#[cfg(unix)]
#[test]
fn quota_codex_executable_resolution_prefers_explicit_then_path_then_fallback() {
    use std::os::unix::fs::PermissionsExt;

    let directory = TestAppData::new("codex-resolution");
    let explicit = directory.path.join("explicit-codex");
    let path_directory = directory.path.join("path-bin");
    let fallback = directory.path.join("fallback-codex");
    fs::create_dir_all(&path_directory).expect("create synthetic PATH directory");
    let path_codex = path_directory.join("codex");
    for executable in [&explicit, &path_codex, &fallback] {
        fs::write(executable, "#!/bin/sh\nexit 0\n").expect("write synthetic executable");
        let mut permissions = fs::metadata(executable)
            .expect("synthetic executable metadata")
            .permissions();
        permissions.set_mode(0o700);
        fs::set_permissions(executable, permissions).expect("set synthetic executable permissions");
    }
    let search_path = env::join_paths([&path_directory]).expect("join synthetic PATH");

    assert_eq!(
        resolve_codex_launch_plan_from(
            Some(explicit.as_os_str()),
            Some(search_path.as_os_str()),
            std::slice::from_ref(&fallback),
        )
        .map(|plan| plan.program),
        fs::canonicalize(&explicit).ok()
    );
    assert_eq!(
        resolve_codex_launch_plan_from(
            Some(OsStr::new("relative-codex")),
            Some(search_path.as_os_str()),
            std::slice::from_ref(&fallback),
        )
        .map(|plan| plan.program),
        fs::canonicalize(&path_codex).ok()
    );
    assert_eq!(
        resolve_codex_launch_plan_from(None, None, std::slice::from_ref(&fallback))
            .map(|plan| plan.program),
        fs::canonicalize(&fallback).ok()
    );

    let plans = resolve_codex_launch_plans_from(
        None,
        Some(search_path.as_os_str()),
        std::slice::from_ref(&fallback),
    );
    assert_eq!(plans.len(), 2);
    assert_eq!(plans[0].program, fs::canonicalize(&path_codex).unwrap());
    assert_eq!(plans[1].program, fs::canonicalize(&fallback).unwrap());
}

#[cfg(unix)]
#[test]
fn quota_codex_npm_wrapper_resolves_bundled_native_without_node_on_path() {
    use std::os::unix::fs::PermissionsExt;

    let directory = TestAppData::new("codex-npm-native-resolution");
    let package_root = directory.path.join("node_modules/@openai/codex");
    let script = package_root.join("bin/codex.js");
    let (native_package, native_triple) =
        codex_native_package_layout().expect("supported test target");
    let native = package_root
        .join("node_modules/@openai")
        .join(native_package)
        .join("vendor")
        .join(native_triple)
        .join("bin/codex");
    fs::create_dir_all(script.parent().expect("script parent"))
        .expect("create synthetic npm script directory");
    fs::create_dir_all(native.parent().expect("native parent"))
        .expect("create synthetic native directory");
    for (path, source) in [
        (&script, "#!/usr/bin/env node\nprocess.exit(0)\n"),
        (&native, "#!/bin/sh\nexit 0\n"),
    ] {
        fs::write(path, source).expect("write synthetic npm executable");
        let mut permissions = fs::metadata(path)
            .expect("synthetic npm executable metadata")
            .permissions();
        permissions.set_mode(0o700);
        fs::set_permissions(path, permissions).expect("set synthetic npm executable permissions");
    }
    let finder_path = env::join_paths([Path::new("/usr/bin"), Path::new("/bin")])
        .expect("build Finder-like PATH");

    let plan = resolve_codex_launch_plan_from(
        Some(script.as_os_str()),
        Some(finder_path.as_os_str()),
        &[],
    )
    .expect("resolve native Codex launch plan");
    assert_eq!(
        plan.program,
        fs::canonicalize(&native).expect("canonical native")
    );
    assert!(plan.prefix_args.is_empty());
}

#[cfg(unix)]
#[test]
fn quota_app_server_timeout_kills_and_waits_for_the_child() {
    use std::os::unix::fs::PermissionsExt;

    let directory = TestAppData::new("app-server-timeout");
    let script = directory.path.join("fake-codex");
    fs::write(&script, "#!/bin/sh\nwhile :; do :; done\n").expect("write timeout fake Codex");
    let mut permissions = fs::metadata(&script)
        .expect("script metadata")
        .permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(&script, permissions).expect("make timeout fake executable");

    let started = Instant::now();
    let error = query_codex_app_server(script.as_os_str(), Duration::from_millis(50))
        .expect_err("fake Codex must time out");
    assert_eq!(error, AppServerFailure::Timeout);
    assert!(started.elapsed() < Duration::from_secs(1));
}

#[cfg(unix)]
#[test]
fn quota_app_server_skips_a_broken_candidate_before_a_working_installation() {
    use std::os::unix::fs::PermissionsExt;

    let directory = TestAppData::new("app-server-candidate-fallback");
    let broken = directory.path.join("broken-codex");
    let working = directory.path.join("working-codex");
    fs::write(&broken, "#!/bin/sh\nexit 1\n").expect("write broken Codex candidate");
    fs::write(
        &working,
        r#"#!/bin/sh
IFS= read -r initialize
printf '%s\n' '{"id":1,"result":{"userAgent":"test"}}'
IFS= read -r initialized
IFS= read -r request
printf '%s\n' '{"id":2,"result":{"rateLimits":{"planType":"test-plan","primary":{"usedPercent":17,"windowDurationMins":300,"resetsAt":2000000000}},"rateLimitsByLimitId":null}}'
"#,
    )
    .expect("write working Codex candidate");
    for executable in [&broken, &working] {
        let mut permissions = fs::metadata(executable)
            .expect("candidate metadata")
            .permissions();
        permissions.set_mode(0o700);
        fs::set_permissions(executable, permissions).expect("make candidate executable");
    }

    let plans = [&broken, &working]
        .into_iter()
        .map(|candidate| {
            codex_launch_plan_for_candidate(candidate, None).expect("candidate launch plan")
        })
        .collect();
    let observation = query_codex_app_server_from_candidates(plans, Duration::from_secs(3))
        .expect("working candidate should recover the probe");
    assert_eq!(observation.buckets.len(), 1);
    assert_eq!(
        observation.buckets[0]
            .primary
            .as_ref()
            .unwrap()
            .used_percent,
        17.0
    );
}

#[test]
fn quota_claude_helper_persists_only_whitelisted_normalized_fields() {
    let directory = TestAppData::new("claude-whitelist");
    let observed_at =
        DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test observed time");
    let input = serde_json::json!({
        "cwd": "/SENSITIVE/WORKTREE",
        "session_id": "SENSITIVE_SESSION",
        "transcript_path": "/SENSITIVE/TRANSCRIPT",
        "rate_limits": {
            "five_hour": {
                "used_percentage": 24.0,
                "resets_at": 1_900_010_000,
                "private": "SENSITIVE_WINDOW"
            },
            "seven_day": {
                "used_percentage": 41.0,
                "resets_at": 1_900_600_000
            }
        }
    });
    let display =
        process_claude_statusline_input(input.to_string().as_bytes(), &directory.path, observed_at)
            .expect("write normalized Claude snapshot");
    assert_eq!(display, "Claude 5h 24% · 7d 41%");

    let snapshot = fs::read_to_string(directory.path.join(CLAUDE_STATUSLINE_FILE))
        .expect("read normalized Claude snapshot");
    for sensitive in [
        "SENSITIVE/WORKTREE",
        "SENSITIVE_SESSION",
        "SENSITIVE/TRANSCRIPT",
        "SENSITIVE_WINDOW",
        "cwd",
        "session_id",
        "transcript_path",
    ] {
        assert!(!snapshot.contains(sensitive));
    }
    let envelope =
        claude_envelope_from_app_data(&directory.path, observed_at + chrono::Duration::minutes(1));
    assert_eq!(envelope.status, QuotaStatus::Ok);
    assert_eq!(envelope.capability, QuotaCapability::PlanDependent);
    assert_eq!(envelope.windows.len(), 2);
    assert_eq!(envelope.windows[0].used, Some(24.0));
}

#[test]
fn quota_fallback_cli_bridge_accepts_bounded_claude_windows_and_discards_identity() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let payload = serde_json::json!([{
        "provider": "claude",
        "source": "claude-web",
        "usage": {
            "updatedAt": "2030-03-17T17:46:40Z",
            "accountEmail": "sensitive@example.com",
            "primary": {
                "usedPercent": 27.5,
                "windowMinutes": 300,
                "resetsAt": "2030-03-17T19:46:40Z"
            },
            "secondary": {
                "usedPercent": 52.0,
                "windowMinutes": 10080,
                "resetsAt": "2030-03-20T17:46:40Z"
            },
            "extraRateWindows": [{
                "id": "sonnet",
                "title": "Sonnet window",
                "window": {
                    "usedPercent": 18.0,
                    "windowMinutes": 1440,
                    "resetsAt": "2030-03-18T17:46:40Z"
                }
            }]
        }
    }]);

    let envelope = parse_fallback_cli_claude_output(payload.to_string().as_bytes(), fetched_at)
        .expect("parse normalized fallback CLI Claude output");
    assert_eq!(envelope.status, QuotaStatus::Ok);
    assert_eq!(envelope.capability, QuotaCapability::Experimental);
    assert_eq!(envelope.windows.len(), 3);
    assert_eq!(envelope.windows[0].used, Some(27.5));
    assert_eq!(envelope.windows[2].window_id, "codexbar-sonnet");
    assert!(envelope
        .windows
        .iter()
        .all(|window| window.account_label.is_none()));
    let serialized = serde_json::to_string(&envelope).expect("serialize envelope");
    assert!(!serialized.contains("sensitive@example.com"));
    assert!(!serialized.contains("claude-web"));
}

#[test]
fn quota_fallback_cli_bridge_rejects_unbounded_or_non_claude_payloads() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    for payload in [
        serde_json::json!([{"provider": "codex", "usage": {}}]),
        serde_json::json!([{
            "provider": "claude",
            "source": "web",
            "usage": {"primary": {"usedPercent": 101, "windowMinutes": 300}}
        }]),
        serde_json::json!([{
            "provider": "claude",
            "source": "api",
            "usage": {
                "updatedAt": "2030-03-17T17:46:40Z",
                "primary": {"usedPercent": 10, "windowMinutes": 300}
            }
        }]),
    ] {
        assert_eq!(
            parse_fallback_cli_claude_output(payload.to_string().as_bytes(), fetched_at),
            Err(FallbackCliFailure::ResponseInvalid)
        );
    }
}

#[cfg(unix)]
#[test]
fn quota_fallback_cli_bridge_runs_only_the_fixed_claude_json_command() {
    use std::os::unix::fs::PermissionsExt;

    let directory = TestAppData::new("claude-fallback-cli-command");
    let program = directory.path.join("fake-fallback-cli");
    fs::write(
        &program,
        concat!(
            "#!/bin/sh\n",
            "expected='--provider claude --source auto --format json --no-color --json-only --web-timeout 15'\n",
            "[ \"$*\" = \"$expected\" ] || exit 9\n",
            "printf '[]'\n",
        ),
    )
    .expect("write fake fallback CLI");
    let mut permissions = fs::metadata(&program)
        .expect("fake fallback CLI metadata")
        .permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(&program, permissions).expect("mark fake fallback CLI executable");

    let output =
        capture_fallback_cli_claude_output(&program, &directory.path, CLAUDE_FALLBACK_CLI_TIMEOUT)
            .expect("capture fixed fallback CLI command");
    assert_eq!(output, b"[]");
}

#[test]
fn claude_cli_candidates_cover_windows_npm_shims() {
    // npm 在 Windows 上只生成 claude / claude.cmd / claude.ps1，没有 .exe。
    // 此前只找 .exe，等于把用户 PATH 里真正在用的那个 CLI 整个跳过。
    let resolved = resolve_claude_cli_executables();
    let extensions = resolved
        .iter()
        .filter_map(|path| path.extension())
        .map(|value| value.to_string_lossy().to_ascii_lowercase())
        .collect::<Vec<_>>();
    if cfg!(windows) {
        // 本机可能只装了其中一种，所以只断言「不会因为扩展名被排除」，
        // 而不是断言某个具体文件一定存在。
        assert!(
            resolved.iter().all(|path| path.is_absolute()),
            "候选必须是绝对路径"
        );
        assert!(
            extensions
                .iter()
                .all(|ext| matches!(ext.as_str(), "exe" | "cmd" | "bat" | "ps1")),
            "出现了预期之外的候选扩展名：{extensions:?}"
        );
    }
}

#[test]
fn claude_pty_launch_wraps_windows_script_shims_but_not_native_binaries() {
    // 批处理与 PowerShell 脚本不能直接 CreateProcess，必须由解释器调起；
    // 原生可执行文件不该被多套一层 shell。
    let native = if cfg!(windows) {
        PathBuf::from(r"C:\Users\demo\AppData\Local\Claude-3p\claude-code\2.1.219\claude.exe")
    } else {
        PathBuf::from("/usr/local/bin/claude")
    };
    let (program, args) = claude_pty_launch(&native);
    assert_eq!(program, native);
    assert!(args.is_empty(), "原生可执行文件不应被包一层 shell");

    #[cfg(windows)]
    {
        let cmd_shim = PathBuf::from(r"C:\Users\demo\AppData\Roaming\npm\claude.cmd");
        let (program, args) = claude_pty_launch(&cmd_shim);
        assert_eq!(
            program
                .file_name()
                .map(|name| name.to_string_lossy().to_ascii_lowercase()),
            Some("cmd.exe".to_string())
        );
        assert_eq!(args, vec![OsString::from("/c"), cmd_shim.into()]);

        let ps_shim = PathBuf::from(r"C:\Users\demo\AppData\Roaming\npm\claude.ps1");
        let (program, args) = claude_pty_launch(&ps_shim);
        assert_eq!(
            program
                .file_name()
                .map(|name| name.to_string_lossy().to_ascii_lowercase()),
            Some("powershell.exe".to_string())
        );
        assert!(args.contains(&OsString::from("-NoProfile")));
        assert!(args.contains(&OsString::from("-File")));
        assert_eq!(args.last(), Some(&OsString::from(ps_shim)));
    }
}

#[test]
#[ignore = "requires a logged-in local Claude subscription; prints the raw /usage capture"]
fn quota_claude_native_real_cli_capture_diagnostic() {
    // 诊断用：把每个候选 CLI 的原始 /usage 输出打出来，用于判断解析失败到底
    // 是「没找到 CLI」还是「输出格式变了」。用 `-- --ignored --nocapture` 跑。
    let directory = TestAppData::new("claude-native-real-capture");
    let candidates = resolve_claude_cli_executables();
    println!("解析到 {} 个 Claude CLI 候选：", candidates.len());
    for candidate in &candidates {
        println!("  {}", candidate.display());
    }
    assert!(!candidates.is_empty(), "本机没有可用的 Claude CLI 候选");

    for candidate in &candidates {
        println!("\n===== {} =====", candidate.display());
        match capture_claude_cli_usage_with_timeout(
            candidate,
            &directory.path,
            CLAUDE_NATIVE_CLI_TIMEOUT,
        ) {
            Ok(bytes) => {
                let plain = claude_cli_plain_text(&bytes);
                println!("--- 去掉转义后的输出（前 4000 字符）---");
                println!("{}", plain.chars().take(4000).collect::<String>());
                match parse_claude_cli_usage(&bytes, Utc::now()) {
                    Ok(envelope) => {
                        println!("--- 解析成功：{} 个窗口 ---", envelope.windows.len())
                    }
                    Err(failure) => {
                        println!("--- 解析失败：{} ---", failure.reason_code())
                    }
                }
            }
            Err(failure) => println!("捕获失败：{}", failure.reason_code()),
        }
    }
}

#[test]
#[ignore = "requires an installed, user-authorized fallback CLI Claude source"]
fn quota_fallback_cli_real_account_bridge_returns_normalized_windows() {
    let directory = TestAppData::new("claude-fallback-cli-real-account");
    let envelope = claude_fallback_cli_envelope(&directory.path, Utc::now())
        .expect("read real Claude quota through fallback CLI");
    assert_eq!(envelope.provider_id, CLAUDE_PROVIDER_ID);
    assert!(matches!(
        envelope.status,
        QuotaStatus::Ok | QuotaStatus::Stale
    ));
    assert!(!envelope.windows.is_empty());
    assert!(envelope.windows.iter().all(|window| {
        window.source == QuotaSource::LocalAuthorized
            && window.account_label.is_none()
            && window
                .used
                .is_some_and(|used| (0.0..=100.0).contains(&used))
    }));
}

#[test]
fn quota_claude_native_cli_maps_used_left_and_model_windows() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let output = concat!(
        "\u{1b}[2CSettings  Status  Config  Usage\r\n",
        "Current\u{1b}[1Csession\r\n",
        "93% left\r\n",
        "Resets in 2h 30m\r\n",
        "Current week (all models)\r\n",
        "40% used\r\n",
        "Resets in 4 days\r\n",
        "Current week (Sonnet only)\r\n",
        "5% used\r\n",
        "Account: SENSITIVE_ACCOUNT_SHOULD_NOT_LEAK\r\n",
    );

    let envelope =
        parse_claude_cli_usage(output.as_bytes(), fetched_at).expect("parse Claude CLI usage");
    assert_eq!(envelope.status, QuotaStatus::Ok);
    assert_eq!(envelope.capability, QuotaCapability::Experimental);
    assert_eq!(envelope.windows.len(), 3);
    assert_eq!(envelope.windows[0].window_id, "native-cli-five-hour");
    assert_eq!(envelope.windows[0].used, Some(7.0));
    assert_eq!(envelope.windows[1].used, Some(40.0));
    assert_eq!(envelope.windows[2].window_label, "Sonnet · weekly");
    assert_eq!(envelope.windows[2].used, Some(5.0));
    assert!(envelope.windows[0].resets_at.is_some());
    let serialized = serde_json::to_string(&envelope).expect("serialize normalized envelope");
    assert!(!serialized.contains("SENSITIVE_ACCOUNT_SHOULD_NOT_LEAK"));
    assert!(!serialized.contains("codexbar"));
}

#[test]
fn quota_claude_native_cli_handles_compact_terminal_spacing() {
    let output = concat!(
        "Current\u{1b}[1Csession\r\n",
        "12.5%\u{1b}[1Cused\r\n",
        "Current\u{1b}[1Cweek\u{1b}[1C(all\u{1b}[1Cmodels)\r\n",
        "79%\u{1b}[1Cleft\r\n",
    );
    let envelope =
        parse_claude_cli_usage(output.as_bytes(), Utc::now()).expect("parse compact TUI");
    assert_eq!(envelope.windows.len(), 2);
    assert_eq!(envelope.windows[0].used, Some(12.5));
    assert_eq!(envelope.windows[1].used, Some(21.0));
}

#[test]
fn quota_claude_native_cli_uses_latest_complete_redraw_sections() {
    let output = concat!(
        "Current session\r\n",
        "93% left\r\n",
        "Current week (all models)\r\n",
        "40% used\r\n",
        "Current session\r\n",
        "100% left\r\n",
        "Current week (all models)\r\n",
        "38% used\r\n",
    );
    let envelope = parse_claude_cli_usage(output.as_bytes(), Utc::now()).expect("parse redraws");
    assert_eq!(envelope.windows.len(), 2);
    assert_eq!(envelope.windows[0].used, Some(0.0));
    assert_eq!(envelope.windows[1].used, Some(38.0));
}

#[test]
fn quota_claude_native_cli_truncated_redraw_does_not_borrow_next_window_value() {
    let output = concat!(
        "Current session\r\n",
        "100% left\r\n",
        "Current week (all models)\r\n",
        "38% used\r\n",
        // The next weekly frame is incomplete. The following session
        // percentage must not be associated with that weekly heading.
        "Current week (all models)\r\n",
        "Current session\r\n",
        "100% left\r\n",
    );
    let envelope =
        parse_claude_cli_usage(output.as_bytes(), Utc::now()).expect("parse truncated redraw");
    assert_eq!(envelope.windows.len(), 2);
    assert_eq!(envelope.windows[0].used, Some(0.0));
    assert_eq!(envelope.windows[1].used, Some(38.0));
}

#[test]
fn quota_claude_role_arbitration_prefers_fallback_cli_week_over_native_hundred_percent() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let native = parse_claude_cli_usage(
        b"Current session\n100% left\nCurrent week (all models)\n100% left\n",
        fetched_at,
    )
    .expect("native");
    let fallback_cli = parse_fallback_cli_claude_output(
        serde_json::json!({
            "provider": "claude",
            "source": "web",
            "usage": {
                "updatedAt": format_timestamp(fetched_at),
                "primary": { "usedPercent": 0.0, "windowMinutes": 300 },
                "secondary": { "usedPercent": 38.0, "windowMinutes": 10080 }
            }
        })
        .to_string()
        .as_bytes(),
        fetched_at,
    )
    .expect("fallback cli");

    let merged = merge_claude_provider_envelopes(&[native.clone(), fallback_cli]).expect("merged");
    let weekly = merged
        .windows
        .iter()
        .find(|window| claude_core_window_role(window) == Some(ClaudeCoreWindowRole::SevenDay))
        .expect("weekly");
    assert_eq!(weekly.window_id, "codexbar-secondary");
    assert_eq!(weekly.used, Some(38.0));
    assert_eq!(weekly.remaining, Some(62.0));
    // 内置窗口完整时结果仍可能来自备用命令行，成功提示要照实说。
    assert!(CLAUDE_QUOTA_ENABLED_MESSAGE.get().contains("补齐或核对"));
    assert!(!CLAUDE_QUOTA_ENABLED_MESSAGE.get().contains("失败"));
}

#[test]
fn quota_claude_role_arbitration_fills_missing_native_week_from_fallback_cli() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let native =
        parse_claude_cli_usage(b"Current session\n100% left\n", fetched_at).expect("native");
    assert!(!claude_envelope_has_complete_core_roles(&native));
    let fallback_cli = parse_fallback_cli_claude_output(
        serde_json::json!({
            "provider": "claude",
            "source": "web",
            "usage": {
                "updatedAt": format_timestamp(fetched_at),
                "secondary": { "usedPercent": 38.0, "windowMinutes": 10080 }
            }
        })
        .to_string()
        .as_bytes(),
        fetched_at,
    )
    .expect("fallback cli");

    let merged = merge_claude_provider_envelopes(&[native, fallback_cli]).expect("merged");
    assert!(claude_envelope_has_complete_core_roles(&merged));
    assert_eq!(
        merged
            .windows
            .iter()
            .find(|window| {
                claude_core_window_role(window) == Some(ClaudeCoreWindowRole::FiveHour)
            })
            .map(|window| window.window_id.as_str()),
        Some("native-cli-five-hour")
    );
    assert_eq!(
        merged
            .windows
            .iter()
            .find(|window| {
                claude_core_window_role(window) == Some(ClaudeCoreWindowRole::SevenDay)
            })
            .map(|window| window.remaining),
        Some(Some(62.0))
    );
}

#[test]
fn quota_claude_role_arbitration_prefers_statusline_for_each_shared_role() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let native = parse_claude_cli_usage(
        b"Current session\n100% left\nCurrent week (all models)\n100% left\n",
        fetched_at,
    )
    .expect("native");
    let statusline_snapshot = ClaudeStatuslineSnapshot {
        schema_version: 1,
        observed_at: format_timestamp(fetched_at),
        windows: vec![
            ClaudeStatuslineWindow {
                window_id: "five-hour".to_string(),
                used_percent: 1.0,
                resets_at: format_timestamp(fetched_at + chrono::Duration::hours(1)),
            },
            ClaudeStatuslineWindow {
                window_id: "seven-day".to_string(),
                used_percent: 38.0,
                resets_at: format_timestamp(fetched_at + chrono::Duration::days(1)),
            },
        ],
    };
    let statusline = claude_envelope_from_snapshot(statusline_snapshot, fetched_at);

    let merged = merge_claude_provider_envelopes(&[native, statusline]).expect("merged statusline");
    assert_eq!(merged.windows[0].window_id, "five-hour");
    assert_eq!(merged.windows[0].remaining, Some(99.0));
    assert_eq!(merged.windows[1].window_id, "seven-day");
    assert_eq!(merged.windows[1].remaining, Some(62.0));
}

#[test]
fn quota_claude_role_arbitration_prefers_fresh_fallback_cli_over_stale_statusline() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let stale_observed_at = fetched_at - chrono::Duration::days(10);
    let statusline_snapshot = ClaudeStatuslineSnapshot {
        schema_version: 1,
        observed_at: format_timestamp(stale_observed_at),
        windows: vec![
            ClaudeStatuslineWindow {
                window_id: "five-hour".to_string(),
                used_percent: 2.0,
                resets_at: format_timestamp(fetched_at + chrono::Duration::hours(1)),
            },
            ClaudeStatuslineWindow {
                window_id: "seven-day".to_string(),
                used_percent: 9.0,
                resets_at: format_timestamp(fetched_at + chrono::Duration::days(1)),
            },
        ],
    };
    let stale_statusline = claude_envelope_from_snapshot(statusline_snapshot, fetched_at);
    assert_eq!(stale_statusline.status, QuotaStatus::Stale);
    let fresh_fallback_cli = parse_fallback_cli_claude_output(
        serde_json::json!({
            "provider": "claude",
            "source": "web",
            "usage": {
                "updatedAt": format_timestamp(fetched_at),
                "primary": { "usedPercent": 0.0, "windowMinutes": 300 },
                "secondary": { "usedPercent": 38.0, "windowMinutes": 10080 }
            }
        })
        .to_string()
        .as_bytes(),
        fetched_at,
    )
    .expect("fresh fallback cli");

    let merged = merge_claude_provider_envelopes(&[stale_statusline, fresh_fallback_cli])
        .expect("merged fresh observations");
    assert_eq!(merged.windows.len(), 2);
    assert_eq!(merged.windows[0].window_id, "codexbar-primary");
    assert_eq!(merged.windows[0].remaining, Some(100.0));
    assert_eq!(merged.windows[1].window_id, "codexbar-secondary");
    assert_eq!(merged.windows[1].remaining, Some(62.0));
}

#[test]
fn quota_claude_role_arbitration_normalizes_historical_all_models_week() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let mut fallback_cli = parse_fallback_cli_claude_output(
        serde_json::json!({
            "provider": "claude",
            "source": "web",
            "usage": {
                "updatedAt": format_timestamp(fetched_at),
                "primary": { "usedPercent": 0.0, "windowMinutes": 300 },
                "secondary": { "usedPercent": 38.0, "windowMinutes": 10080 }
            }
        })
        .to_string()
        .as_bytes(),
        fetched_at,
    )
    .expect("fallback cli");
    fallback_cli.windows[1].window_id = "codexbar-claude-weekly-scoped-ll-models".to_string();
    fallback_cli.windows[1].window_label = "ll models only".to_string();

    let merged = merge_claude_provider_envelopes(&[fallback_cli]).expect("merged historical week");
    assert_eq!(merged.windows.len(), 2);
    assert_eq!(merged.windows[1].window_id, "codexbar-secondary");
    assert_eq!(merged.windows[1].window_label, "Secondary window");
    assert_eq!(merged.windows[1].remaining, Some(62.0));
}

#[test]
fn quota_stale_only_observation_does_not_refresh_last_good_timestamp() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let stale = claude_envelope_from_snapshot(
        ClaudeStatuslineSnapshot {
            schema_version: 1,
            observed_at: format_timestamp(fetched_at - chrono::Duration::days(10)),
            windows: vec![ClaudeStatuslineWindow {
                window_id: "five-hour".to_string(),
                used_percent: 2.0,
                resets_at: format_timestamp(fetched_at + chrono::Duration::hours(1)),
            }],
        },
        fetched_at,
    );
    assert_eq!(stale.status, QuotaStatus::Stale);
    assert!(!is_direct_source_observation(&stale));

    let fresh = parse_fallback_cli_claude_output(
        serde_json::json!({
            "provider": "claude",
            "source": "web",
            "usage": {
                "updatedAt": format_timestamp(fetched_at),
                "primary": { "usedPercent": 0.0, "windowMinutes": 300 }
            }
        })
        .to_string()
        .as_bytes(),
        fetched_at,
    )
    .expect("fresh fallback cli");
    assert!(is_direct_source_observation(&fresh));
}

#[test]
fn quota_claude_native_tries_every_candidate_before_fresh_retry() {
    let candidates = vec![PathBuf::from("desktop"), PathBuf::from("standalone")];
    let mut calls = Vec::new();
    let output = capture_claude_cli_usage_from_candidates_with(
        &candidates,
        Duration::from_secs(1),
        |candidate, _| {
            calls.push(candidate.to_path_buf());
            if candidate == Path::new("desktop") {
                Err(ClaudeNativeFailure::UsageUnavailable)
            } else {
                Ok(b"Current session\n93% left".to_vec())
            }
        },
    )
    .expect("standalone fallback should succeed");

    assert_eq!(output, b"Current session\n93% left");
    assert_eq!(calls, candidates);
}

#[test]
fn quota_claude_native_retries_unavailable_capture_in_fresh_session() {
    let candidates = vec![PathBuf::from("desktop"), PathBuf::from("standalone")];
    let mut calls = Vec::new();
    let output = capture_claude_cli_usage_from_candidates_with(
        &candidates,
        Duration::from_secs(1),
        |candidate, _| {
            calls.push(candidate.to_path_buf());
            if calls.len() <= candidates.len() {
                Err(ClaudeNativeFailure::UsageUnavailable)
            } else {
                Ok(b"Current session\n93% left".to_vec())
            }
        },
    )
    .expect("fresh retry should succeed");

    assert_eq!(output, b"Current session\n93% left");
    assert_eq!(
        calls,
        vec![
            candidates[0].clone(),
            candidates[1].clone(),
            candidates[0].clone()
        ]
    );
}

#[test]
fn quota_claude_native_probe_disables_deep_link_registration() {
    let directory = TestAppData::new("claude-native-probe-settings");
    let claude_dir = directory.path.join("ClaudeProbe/.claude");
    fs::create_dir_all(&claude_dir).expect("create probe settings directory");
    fs::write(
        claude_dir.join("settings.local.json"),
        br#"{"preserved":true}"#,
    )
    .expect("write existing probe settings");

    let probe = prepare_claude_probe_directory(&directory.path)
        .expect("prepare isolated Claude probe directory");
    assert_eq!(probe, directory.path.join("ClaudeProbe"));
    let settings: Value = serde_json::from_slice(
        &fs::read(claude_dir.join("settings.local.json")).expect("read probe settings"),
    )
    .expect("parse probe settings");
    assert_eq!(settings["preserved"], Value::Bool(true));
    assert_eq!(settings["disableDeepLinkRegistration"], "disable");
}

#[cfg(unix)]
#[test]
fn quota_claude_native_probe_rejects_redirected_directory() {
    use std::os::unix::fs::symlink;

    let directory = TestAppData::new("claude-native-probe-symlink");
    let outside = directory.path.join("outside");
    fs::create_dir_all(&outside).expect("create outside directory");
    symlink(&outside, directory.path.join("ClaudeProbe")).expect("redirect probe directory");

    assert_eq!(
        prepare_claude_probe_directory(&directory.path),
        Err(ClaudeNativeFailure::CliUnavailable)
    );
    assert!(!outside.join(".claude/settings.local.json").exists());
}

#[test]
fn quota_claude_native_cli_fails_closed_for_unavailable_or_invalid_usage() {
    assert_eq!(
        parse_claude_cli_usage(b"Error: Failed to load usage data", Utc::now()),
        Err(ClaudeNativeFailure::UsageUnavailable)
    );
    assert_eq!(
        parse_claude_cli_usage(b"Current session\n101% used", Utc::now()),
        Err(ClaudeNativeFailure::ResponseInvalid)
    );
    assert_eq!(
        parse_claude_cli_usage(
            b"You are currently using your subscription for Claude Code usage",
            Utc::now(),
        ),
        Err(ClaudeNativeFailure::SubscriptionUnavailable)
    );
}

#[cfg(unix)]
#[test]
fn quota_claude_native_pty_sends_usage_after_startup_without_running_fallback_cli() {
    use std::os::unix::fs::PermissionsExt;

    let directory = TestAppData::new("claude-native-pty");
    let program = directory.path.join("fake-claude");
    fs::write(
        &program,
        concat!(
            "#!/bin/sh\n",
            "printf 'Claude ready\\n'\n",
            "IFS= read -r command\n",
            "printf 'Current session\\n93%% left\\nCurrent week (all models)\\n79%% left\\n'\n",
            "sleep 3\n",
        ),
    )
    .expect("write fake Claude CLI");
    let mut permissions = fs::metadata(&program)
        .expect("fake CLI metadata")
        .permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(&program, permissions).expect("mark fake CLI executable");

    let output =
        capture_claude_cli_usage(&program, &directory.path).expect("capture fake Claude PTY usage");
    let envelope =
        parse_claude_cli_usage(&output, Utc::now()).expect("parse fake Claude PTY usage");
    assert_eq!(envelope.windows.len(), 2);
    assert_eq!(envelope.windows[0].used, Some(7.0));
    assert_eq!(envelope.windows[1].used, Some(21.0));
}

#[test]
fn quota_fallback_cli_last_good_failure_keeps_the_fallback_cli_settings_action() {
    let fetched_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test fetched time");
    let payload = serde_json::json!({
        "provider": "claude",
        "source": "web",
        "usage": {
            "updatedAt": "2030-03-17T17:46:40Z",
            "primary": {
                "usedPercent": 27.5,
                "windowMinutes": 300,
                "resetsAt": "2030-03-17T19:46:40Z"
            }
        }
    });
    let live = parse_fallback_cli_claude_output(payload.to_string().as_bytes(), fetched_at)
        .expect("parse fallback CLI Claude output");

    let reason_code = "claude_codexbar_timeout";
    let stale = stale_from_last_good(
        &live,
        reason_code,
        (CLAUDE.stale_action)(reason_code),
        fetched_at + chrono::Duration::minutes(1),
    );

    assert_eq!(stale.status, QuotaStatus::Stale);
    assert_eq!(
        stale.action.as_ref().map(|action| action.value.as_str()),
        Some("claude-local")
    );
    assert_eq!(
        stale
            .action
            .as_ref()
            .map(|action| action.label_key.as_str()),
        Some("quota.action.reviewClaudeCodexBar")
    );
}

#[test]
fn quota_claude_invalid_input_does_not_replace_the_last_valid_snapshot() {
    let directory = TestAppData::new("claude-atomic-reject");
    let observed_at =
        DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test observed time");
    let valid = serde_json::json!({
        "rate_limits": {
            "five_hour": { "used_percentage": 20.0, "resets_at": 1_900_010_000 }
        }
    });
    process_claude_statusline_input(valid.to_string().as_bytes(), &directory.path, observed_at)
        .expect("write valid Claude snapshot");
    let before =
        fs::read(directory.path.join(CLAUDE_STATUSLINE_FILE)).expect("read first Claude snapshot");
    let invalid = serde_json::json!({
        "rate_limits": {
            "five_hour": { "used_percentage": 101.0, "resets_at": 1_900_010_000 }
        },
        "secret": "MUST_NOT_PERSIST"
    });
    assert_eq!(
        process_claude_statusline_input(
            invalid.to_string().as_bytes(),
            &directory.path,
            observed_at,
        ),
        Err(SnapshotFailure::Invalid)
    );
    let after = fs::read(directory.path.join(CLAUDE_STATUSLINE_FILE))
        .expect("read unchanged Claude snapshot");
    assert_eq!(after, before);
    assert!(!String::from_utf8_lossy(&after).contains("MUST_NOT_PERSIST"));
}

#[test]
fn quota_claude_missing_and_stale_snapshots_degrade_honestly() {
    let directory = TestAppData::new("claude-degrade");
    let observed_at =
        DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test observed time");
    let missing = claude_envelope_from_app_data(&directory.path, observed_at);
    assert_eq!(missing.status, QuotaStatus::Error);
    assert_eq!(
        missing.reason_code.as_deref(),
        Some("claude_statusline_snapshot_missing")
    );

    let valid = serde_json::json!({
        "rate_limits": {
            "seven_day": { "used_percentage": 55.0, "resets_at": 1_900_600_000 }
        }
    });
    process_claude_statusline_input(valid.to_string().as_bytes(), &directory.path, observed_at)
        .expect("write stale-test snapshot");
    let stale =
        claude_envelope_from_app_data(&directory.path, observed_at + chrono::Duration::minutes(16));
    assert_eq!(stale.status, QuotaStatus::Stale);
    assert_eq!(stale.windows[0].status, QuotaWindowStatus::Stale);
    assert_eq!(stale.reason_code.as_deref(), Some("observation_stale"));
}

#[test]
fn quota_persisted_last_good_recovers_after_restart_without_raw_source() {
    let directory = TestAppData::new("lkg-restart");
    let now = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test time");
    let observation = parse_app_server_observation(serde_json::json!({
        "rateLimits": {
            "planType": "test-plan",
            "primary": { "usedPercent": 35, "windowDurationMins": 300, "resetsAt": 1_900_010_000 }
        }
    }))
    .expect("parse persisted test observation");
    let live = codex_envelope_from_app_server(observation, now);
    persist_last_good(&directory.path, CODEX_LAST_GOOD_FILE, &live, now)
        .expect("persist normalized LKG");

    let restored = finalize_with_persisted_last_good(
        &directory.path,
        CODEX_LAST_GOOD_FILE,
        CODEX_PROVIDER_ID,
        codex_error("app_server_timeout"),
        |reason_code| codex_error(reason_code).action,
        now + chrono::Duration::minutes(1),
    );
    assert_eq!(restored.status, QuotaStatus::Stale);
    assert_eq!(restored.capability, QuotaCapability::Stable);
    assert_eq!(restored.windows[0].used, Some(35.0));
    assert_eq!(restored.reason_code.as_deref(), Some("app_server_timeout"));
    let persisted = fs::read_to_string(directory.path.join(CODEX_LAST_GOOD_FILE))
        .expect("read persisted envelope");
    assert!(!persisted.contains("rateLimits"));
    assert!(!persisted.contains("app-server"));
}

#[test]
fn quota_persisted_last_good_rejects_expired_entries_and_disable_removes_them() {
    let directory = TestAppData::new("lkg-expired-disable");
    let now = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test time");
    let live = codex_envelope_from_event(synthetic_event(now, 45.0), now);
    let expired = PersistedEnvelope {
        schema_version: 1,
        stored_at: format_timestamp(now - chrono::Duration::days(31)),
        envelope: live,
    };
    atomic_write_private(
        &directory.path,
        CODEX_LAST_GOOD_FILE,
        &serde_json::to_vec(&expired).expect("serialize expired LKG"),
    )
    .expect("write expired LKG");
    let unavailable = codex_error("app_server_unavailable");
    let rejected = finalize_with_persisted_last_good(
        &directory.path,
        CODEX_LAST_GOOD_FILE,
        CODEX_PROVIDER_ID,
        unavailable.clone(),
        |_| None,
        now,
    );
    assert_eq!(rejected, unavailable);

    persist_last_good(
        &directory.path,
        CODEX_LAST_GOOD_FILE,
        &codex_envelope_from_event(synthetic_event(now, 50.0), now),
        now,
    )
    .expect("replace with active LKG");
    assert!(directory.path.join(CODEX_LAST_GOOD_FILE).is_file());
    remove_persisted_snapshot(&directory.path, CODEX_LAST_GOOD_FILE);
    assert!(!directory.path.join(CODEX_LAST_GOOD_FILE).exists());
}

#[test]
fn quota_session_file_limit_retains_the_newest_files_after_complete_enumeration() {
    let directory = TestAppData::new("newest-session-file-selection");
    let root = directory.path.join("codex-home");
    let sessions = root.join("sessions");
    fs::create_dir_all(&sessions).expect("create synthetic sessions directory");
    for index in 0..65 {
        fs::write(sessions.join(format!("old-{index:02}.jsonl")), b"{}\n")
            .expect("write old synthetic session");
    }
    thread::sleep(Duration::from_millis(25));
    let newest = sessions.join("newest.jsonl");
    fs::write(&newest, b"{}\n").expect("write newest synthetic session");

    let sessions_root = canonical_sessions_root(&root).expect("canonical sessions root");
    // R-55: this test only exercises the bounded newest-file selection
    // (`max_session_files`), not the product's 750 ms scan-duration
    // budget. Under machine load, 66 small files can occasionally take
    // longer than 750 ms to enumerate, which made this test flaky with
    // `SourceScanTruncated` — unrelated to the behavior under test. Use a
    // generous test-only duration so wall-clock load never trips it,
    // while keeping every other limit (including `max_session_files`)
    // identical to `DEFAULT_SCAN_LIMITS`; the product's own 750 ms limit
    // is unchanged.
    let generous_scan_limits = ScanLimits {
        max_scan_duration: Duration::from_secs(30),
        ..DEFAULT_SCAN_LIMITS
    };
    let files = collect_session_files(&sessions_root, generous_scan_limits, Instant::now())
        .expect("select bounded newest session files");
    assert_eq!(files.len(), generous_scan_limits.max_session_files);
    let newest = fs::canonicalize(newest).expect("canonical newest session");
    assert!(files.iter().any(|session| session.canonical_path == newest));
}

#[test]
fn quota_final_authorization_gate_wins_writes_released_after_revocation() {
    let directory = TestAppData::new("revocation-write-race");
    let now = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("test time");
    let barrier = Arc::new(Barrier::new(3));
    let codex_app_data = directory.path.clone();
    let codex_barrier = barrier.clone();
    let codex_writer = thread::spawn(move || {
        codex_barrier.wait();
        finalize_with_persisted_last_good(
            &codex_app_data,
            CODEX_LAST_GOOD_FILE,
            CODEX_PROVIDER_ID,
            codex_envelope_from_event(synthetic_event(now, 47.0), now),
            |_| None,
            now,
        )
    });
    let claude_app_data = directory.path.clone();
    let claude_barrier = barrier.clone();
    let claude_writer = thread::spawn(move || {
        let input = serde_json::json!({
            "rate_limits": {
                "five_hour": {
                    "used_percentage": 29.0,
                    "resets_at": now.timestamp() + 3_600
                }
            }
        })
        .to_string();
        claude_barrier.wait();
        process_claude_statusline_input(input.as_bytes(), &claude_app_data, now)
            .expect("write late Claude status-line snapshot");
    });

    // Model the worst interleaving: revocation clears existing state, then
    // already-authorized workers finish their writes before the command's
    // final persisted-settings authorization check.
    clear_disabled_provider_data(&directory.path, &crate::settings::AppSettings::default());
    barrier.wait();
    let codex = codex_writer.join().expect("join late Codex writer");
    claude_writer.join().expect("join late Claude writer");
    let claude = claude_envelope_from_app_data(&directory.path, now);
    let mut providers = vec![codex, claude];
    enforce_current_authorization(
        &directory.path,
        &LocalQuotaSwitches::from_settings(&crate::settings::AppSettings::default()),
        &mut providers,
    );

    assert!(providers
        .iter()
        .all(|provider| provider.status == QuotaStatus::AuthRequired));
    assert!(providers.iter().all(|provider| provider.windows.is_empty()));
    for file_name in [
        CODEX_LAST_GOOD_FILE,
        CLAUDE_STATUSLINE_FILE,
        CLAUDE_LAST_GOOD_FILE,
        ANTIGRAVITY_LAST_GOOD_FILE,
    ] {
        assert!(!directory.path.join(file_name).exists());
    }
}

#[test]
fn disabling_providers_removes_every_normalized_quota_snapshot() {
    let directory = TestAppData::new("disable-all-snapshots");
    for file_name in [
        CODEX_LAST_GOOD_FILE,
        CLAUDE_STATUSLINE_FILE,
        CLAUDE_LAST_GOOD_FILE,
        ANTIGRAVITY_LAST_GOOD_FILE,
    ] {
        atomic_write_private(&directory.path, file_name, b"{}").expect("write disposable snapshot");
    }

    clear_disabled_provider_data(&directory.path, &crate::settings::AppSettings::default());

    for file_name in [
        CODEX_LAST_GOOD_FILE,
        CLAUDE_STATUSLINE_FILE,
        CLAUDE_LAST_GOOD_FILE,
        ANTIGRAVITY_LAST_GOOD_FILE,
    ] {
        assert!(!directory.path.join(file_name).exists());
    }
}

/// 模拟用户评审 N1：status line 66% 过期后，内置 `/usage` 读到 30%，下一次 `/usage` 失败。
mod claude_read_failure {
    use super::*;
    use crate::quota::local_providers::combine_claude_sources;

    fn at(minutes: i64) -> DateTime<Utc> {
        DateTime::<Utc>::from_timestamp(1_900_000_000 + minutes * 60, 0).expect("test time")
    }

    fn statusline(
        directory: &TestAppData,
        observed: i64,
        five_hour: f64,
        read_at: i64,
    ) -> QuotaProviderEnvelope {
        let input = serde_json::json!({ "rate_limits": {
            "five_hour": { "used_percentage": five_hour, "resets_at": 1_900_010_000 }
        } });
        process_claude_statusline_input(
            input.to_string().as_bytes(),
            &directory.path,
            at(observed),
        )
        .expect("write statusline snapshot");
        claude_envelope_from_app_data(&directory.path, at(read_at))
    }

    fn native(observed: i64, five_hour: f64, seven_day: f64) -> QuotaProviderEnvelope {
        let template =
            codex_envelope_from_event(synthetic_event(at(observed), five_hour), at(observed));
        let window = |id: &str, used: f64, minutes: u64| QuotaWindowSnapshot {
            provider_id: CLAUDE_PROVIDER_ID.to_string(),
            window_id: id.to_string(),
            used: Some(used),
            remaining: Some(100.0 - used),
            window_minutes: Some(minutes),
            ..template.windows[0].clone()
        };
        QuotaProviderEnvelope {
            provider_id: CLAUDE_PROVIDER_ID.to_string(),
            windows: vec![
                window("native-cli-five-hour", five_hour, 300),
                window("native-cli-seven-day", seven_day, 10_080),
            ],
            ..template
        }
    }

    fn remaining(envelope: &QuotaProviderEnvelope) -> Vec<(&str, Option<f64>, QuotaWindowStatus)> {
        envelope
            .windows
            .iter()
            .map(|window| (window.window_id.as_str(), window.remaining, window.status))
            .collect()
    }

    fn finalize(
        directory: &TestAppData,
        envelope: QuotaProviderEnvelope,
        minutes: i64,
    ) -> QuotaProviderEnvelope {
        CLAUDE.finalize(&directory.path, envelope, at(minutes))
    }

    #[test]
    fn a_failed_read_never_falls_back_past_the_last_saved_value() {
        for failure in [
            ClaudeNativeFailure::Timeout,
            ClaudeNativeFailure::AuthorizationRequired,
            ClaudeNativeFailure::UsageUnavailable,
        ] {
            let directory = TestAppData::new("claude-newest");
            let old = statusline(&directory, 0, 34.0, 20);
            let live = finalize(
                &directory,
                combine_claude_sources(native(20, 70.0, 40.0), old),
                20,
            );
            assert_eq!(live.status, QuotaStatus::Ok);
            assert_eq!(live.reason_code, None);

            let old = statusline(&directory, 0, 34.0, 21);
            let failed = finalize(
                &directory,
                combine_claude_sources(claude_native_error(failure), old),
                21,
            );
            assert_eq!(failed.status, QuotaStatus::Stale);
            assert_eq!(
                remaining(&failed),
                [
                    ("native-cli-five-hour", Some(30.0), QuotaWindowStatus::Stale),
                    ("native-cli-seven-day", Some(60.0), QuotaWindowStatus::Stale),
                ]
            );
            assert_eq!(failed.windows[0].observed_at, format_timestamp(at(20)));
            assert_eq!(failed.reason_code.as_deref(), Some(failure.reason_code()));
            assert_eq!(
                failed.windows[0].reason_code.as_deref(),
                Some(failure.reason_code())
            );
            assert_eq!(
                failed
                    .action
                    .as_ref()
                    .map(|action| action.label_key.as_str()),
                Some("quota.action.reviewClaudeNative")
            );
        }
    }

    #[test]
    fn a_newer_statusline_window_wins_and_the_missing_week_is_kept() {
        let directory = TestAppData::new("claude-newer-statusline");
        finalize(&directory, native(0, 40.0, 40.0), 0);
        let fresh = statusline(&directory, 5, 55.0, 6);
        let shown = finalize(
            &directory,
            combine_claude_sources(claude_native_error(ClaudeNativeFailure::Timeout), fresh),
            6,
        );
        // 5 小时由 status line 给出新值，整体可用，不把另一条来源的失败挂出去。
        assert_eq!(
            (shown.status, shown.reason_code.as_deref()),
            (QuotaStatus::Ok, None)
        );
        assert_eq!(
            remaining(&shown),
            [
                ("five-hour", Some(45.0), QuotaWindowStatus::Ok),
                ("native-cli-seven-day", Some(60.0), QuotaWindowStatus::Stale),
            ]
        );
    }

    #[test]
    fn a_still_fresh_but_older_statusline_does_not_replace_the_saved_value() {
        let directory = TestAppData::new("claude-fresh-older");
        finalize(&directory, native(10, 70.0, 40.0), 10);
        let older = statusline(&directory, 5, 34.0, 11);
        assert_eq!(older.status, QuotaStatus::Ok);
        let shown = finalize(
            &directory,
            combine_claude_sources(claude_native_error(ClaudeNativeFailure::Timeout), older),
            11,
        );
        assert_eq!(shown.status, QuotaStatus::Stale);
        assert_eq!(shown.windows[0].remaining, Some(30.0));
        assert_eq!(shown.reason_code.as_deref(), Some("claude_native_timeout"));
        let saved = read_persisted_last_good(
            &directory.path,
            CLAUDE_LAST_GOOD_FILE,
            CLAUDE_PROVIDER_ID,
            at(11),
        )
        .expect("saved value");
        assert_eq!(saved.windows[0].remaining, Some(30.0));
    }

    #[test]
    fn an_older_codex_session_event_does_not_replace_the_saved_value() {
        let directory = TestAppData::new("codex-older-event");
        let live = codex_envelope_from_event(synthetic_event(at(10), 70.0), at(10));
        persist_last_good(&directory.path, CODEX_LAST_GOOD_FILE, &live, at(10)).expect("save");
        let mut older = codex_envelope_from_event(synthetic_event(at(0), 34.0), at(20));
        older.reason_code = Some("app_server_timeout".to_string());
        let shown = finalize_with_persisted_last_good(
            &directory.path,
            CODEX_LAST_GOOD_FILE,
            CODEX_PROVIDER_ID,
            older,
            |code| codex_error(code).action,
            at(20),
        );
        assert_eq!(shown.windows.len(), 1);
        assert_eq!(shown.windows[0].remaining, Some(30.0));
        assert_eq!(shown.reason_code.as_deref(), Some("app_server_timeout"));
    }
}
