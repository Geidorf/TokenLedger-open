//! `quota_sync` 的测试（原文件内联的 `mod tests`，3,300 行）。
//!
//! 与生产代码分开，是因为这段测试比被测代码还长：编辑传输层或本地状态机时，不该先滚过
//! 三千行用例。`use super::*` 仍指向 `quota_sync`（模块层级未变）。

use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicU64;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use super::*;
use crate::quota::QuotaUnit;
use crate::quota::{QuotaCapability, QuotaMode, QuotaSource, QuotaWindowSnapshot};

static TEMP_COUNTER: AtomicUsize = AtomicUsize::new(0);
const PENDING_LOCK_WORKER_ROOT: &str = "TOKENLEDGER_PENDING_LOCK_WORKER_ROOT";
const PENDING_LOCK_WORKER_ROLE: &str = "TOKENLEDGER_PENDING_LOCK_WORKER_ROLE";
const LOCAL_STATE_WORKER_ROOT: &str = "TOKENLEDGER_LOCAL_STATE_WORKER_ROOT";
const LOCAL_STATE_WORKER_ROLE: &str = "TOKENLEDGER_LOCAL_STATE_WORKER_ROLE";
/// Cap on a holder worker's wait for its release marker. It must outlast
/// the parent's whole check (up to `WORKER_MARKER_TIMEOUT` for the second
/// worker to start, then 100 ms), so a slow machine can never make the
/// holder give up, and so drop the lock, while the parent still counts on
/// it. The marker ends the wait at once, so passing runs never sleep this.
const WORKER_RELEASE_TIMEOUT: Duration = Duration::from_secs(60);
/// Cap on the parent's wait for a worker's marker or exit. The wait ends
/// on the marker, or as soon as the worker that should write it exits.
const WORKER_MARKER_TIMEOUT: Duration = Duration::from_secs(30);
/// How long `WorkerProcesses` lets released workers leave on their own
/// before it kills them.
const WORKER_EXIT_GRACE: Duration = Duration::from_secs(5);
const MARKER_POLL_INTERVAL: Duration = Duration::from_millis(10);

const COMPLETE: &str = include_str!("../../../fixtures/quota-provider-v1/complete-v1.json");
const CUSTOM_OPENAPI: &str =
    include_str!("../../../fixtures/quota-provider-v1/custom-openapi-v1.json");
const STATES: &str = include_str!("../../../fixtures/quota-provider-v1/states-v1.json");
const INVALID: &str = include_str!("../../../fixtures/quota-provider-v1/invalid-v1.json");
const TRANSPORT: &str = include_str!("../../../fixtures/quota-provider-v1/transport-v2.json");
const CURRENCY: &str = include_str!("../../../fixtures/quota-provider-v1/currency-v1.json");
const TRANSPORT_V3: &str = include_str!("../../../fixtures/quota-provider-v1/transport-v3.json");
const BALANCE: &str = include_str!("../../../fixtures/quota-provider-v1/balance-v1.json");
const CAPACITY: &str =
    include_str!("../../../fixtures/quota-provider-v1/transport-capacity-v1.json");

fn test_app() -> (AppContext, std::path::PathBuf) {
    let root = std::env::temp_dir().join(format!(
        "tokenledger-quota-sync-{}-{}",
        std::process::id(),
        TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&root);
    (AppContext::for_test(root.clone()), root)
}

fn test_now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-07-15T00:00:00Z")
        .expect("fixed time")
        .with_timezone(&Utc)
}

fn test_identity(name: &str) -> CloudIdentity {
    CloudIdentity {
        origin: format!("https://{name}.supabase.co"),
        user_id: format!("user-{name}"),
    }
}

fn claude_test_provider(
    prefix: &str,
    short_used: f64,
    weekly_used: f64,
    observed_at: &str,
) -> QuotaProviderEnvelope {
    let (short_id, weekly_id) = match prefix {
        "native" => ("native-cli-five-hour", "native-cli-seven-day"),
        "codexbar" => ("codexbar-primary", "codexbar-secondary"),
        _ => panic!("unknown test source"),
    };
    let window = |window_id: &str, label: &str, minutes: u64, used: f64| QuotaWindowSnapshot {
        provider_id: quota::CLAUDE_PROVIDER_ID.to_string(),
        window_id: window_id.to_string(),
        window_label: label.to_string(),
        account_label: None,
        scope: QuotaScope::ConsumerSubscription,
        source: QuotaSource::LocalAuthorized,
        status: QuotaWindowStatus::Ok,
        used: Some(used),
        limit: Some(100.0),
        remaining: Some(100.0 - used),
        unit: QuotaUnit::Percent,
        currency: None,
        window_minutes: Some(minutes),
        resets_at: None,
        observed_at: observed_at.to_string(),
        fetched_at: observed_at.to_string(),
        stale_after_seconds: 900,
        reason_code: None,
    };
    QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: quota::CLAUDE_PROVIDER_ID.to_string(),
        display_name: "Claude consumer usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Experimental,
        status: QuotaStatus::Ok,
        windows: vec![
            window(short_id, "5-hour", 300, short_used),
            window(weekly_id, "7-day", 10080, weekly_used),
        ],
        reason_code: None,
        action: None,
    }
}

/// Waits for a marker file that another process writes. The marker ends
/// the wait at once; `timeout` only caps a peer that never gets there, and
/// reaching it fails with the marker's name instead of carrying on as if
/// the peer had arrived.
fn wait_for_path(path: &Path, timeout: Duration) {
    let started = Instant::now();
    while !path.exists() {
        assert!(
            started.elapsed() < timeout,
            "marker {} did not appear within {timeout:?} ({})",
            marker_name(path),
            path.display()
        );
        std::thread::sleep(MARKER_POLL_INTERVAL);
    }
}

fn marker_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned()
}

/// Worker processes started by one cross-process lock test.
///
/// Dropping it, on success or while a failed assertion unwinds, first
/// writes the release marker so a holder leaves its wait at once, then
/// reaps every worker and kills any that is still running after
/// `WORKER_EXIT_GRACE`. A failing test therefore never leaves a worker
/// waiting out `WORKER_RELEASE_TIMEOUT`. Each worker's stderr goes to
/// `<root>/<role>.stderr.log`, which failure messages quote.
struct WorkerProcesses {
    root: std::path::PathBuf,
    release_marker: std::path::PathBuf,
    workers: Vec<(String, std::process::Child)>,
}

impl WorkerProcesses {
    fn new(root: &Path, release_marker: &str) -> Self {
        Self {
            root: root.to_path_buf(),
            release_marker: root.join(release_marker),
            workers: Vec::new(),
        }
    }

    fn spawn(&mut self, role: &str, mut command: Command) {
        let stderr = fs::File::create(self.stderr_log(role)).expect("worker stderr log");
        let child = command
            .stdout(Stdio::null())
            .stderr(Stdio::from(stderr))
            .spawn()
            .unwrap_or_else(|error| panic!("spawn worker {role}: {error}"));
        self.workers.push((role.to_string(), child));
    }

    fn stderr_log(&self, role: &str) -> std::path::PathBuf {
        self.root.join(format!("{role}.stderr.log"))
    }

    /// `None` while the worker runs; otherwise whether it succeeded and a
    /// report with its exit status and stderr.
    fn poll(&mut self, role: &str) -> Option<(bool, String)> {
        let (succeeded, status) = match self.worker(role).try_wait() {
            Ok(None) => return None,
            Ok(Some(status)) => (status.success(), status.to_string()),
            Err(error) => (false, format!("an unpollable state ({error})")),
        };
        let stderr = fs::read(self.stderr_log(role))
            .map(|bytes| String::from_utf8_lossy(&bytes).trim().to_string())
            .unwrap_or_default();
        Some((
            succeeded,
            format!("worker {role} ended with {status}; its stderr: {stderr}"),
        ))
    }

    fn worker(&mut self, role: &str) -> &mut std::process::Child {
        self.workers
            .iter_mut()
            .find(|(name, _)| name == role)
            .map(|(_, child)| child)
            .unwrap_or_else(|| panic!("no worker {role}"))
    }

    /// Waits until `marker` exists. Fails at once, with the worker's
    /// report, when the worker that should write it has already exited.
    fn wait_for_marker(&mut self, role: &str, marker: &Path) {
        let started = Instant::now();
        while !marker.exists() {
            if let Some((_, report)) = self.poll(role) {
                // The worker may have written the marker just before exiting.
                assert!(
                    marker.exists(),
                    "marker {} never appeared: {report}",
                    marker_name(marker)
                );
                return;
            }
            assert!(
                started.elapsed() < WORKER_MARKER_TIMEOUT,
                "marker {} did not appear within {WORKER_MARKER_TIMEOUT:?}; worker {role} is still running",
                marker_name(marker)
            );
            std::thread::sleep(MARKER_POLL_INTERVAL);
        }
    }

    /// Asserts that `entered`, which the second worker writes once it holds
    /// the lock, is still missing while `holder` runs. The marker is read
    /// before the holder is polled, so the lock is blamed only when the
    /// holder was still running afterwards; a holder that already exited
    /// (for example after its own wait timed out) is reported instead.
    fn assert_blocked_by(&mut self, holder: &str, entered: &Path) {
        let entered_early = entered.exists();
        if let Some((_, report)) = self.poll(holder) {
            panic!("{holder} exited before its release marker was written: {report}");
        }
        assert!(
            !entered_early,
            "{} appeared while {holder} still held the lock: the lock did not keep the two processes apart",
            marker_name(entered)
        );
    }

    fn release(&self) {
        fs::write(&self.release_marker, b"release").expect("write release marker");
    }

    /// Waits, with a cap, for a worker to exit and asserts that it succeeded.
    fn wait_success(&mut self, role: &str) {
        let started = Instant::now();
        loop {
            if let Some((succeeded, report)) = self.poll(role) {
                assert!(succeeded, "{report}");
                return;
            }
            assert!(
                started.elapsed() < WORKER_MARKER_TIMEOUT,
                "worker {role} did not exit within {WORKER_MARKER_TIMEOUT:?}"
            );
            std::thread::sleep(MARKER_POLL_INTERVAL);
        }
    }
}

impl Drop for WorkerProcesses {
    fn drop(&mut self) {
        // Must not panic: this also runs while a failed assertion unwinds.
        let _ = fs::write(&self.release_marker, b"release");
        let deadline = Instant::now() + WORKER_EXIT_GRACE;
        for (_, child) in &mut self.workers {
            while matches!(child.try_wait(), Ok(None)) && Instant::now() < deadline {
                std::thread::sleep(MARKER_POLL_INTERVAL);
            }
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
            }
            let _ = child.wait();
        }
    }
}

#[test]
fn local_state_cross_process_worker() {
    let Ok(root) = std::env::var(LOCAL_STATE_WORKER_ROOT) else {
        return;
    };
    let role = std::env::var(LOCAL_STATE_WORKER_ROLE).expect("worker role");
    let root = std::path::PathBuf::from(root);
    fs::create_dir_all(&root).expect("worker root");
    fs::write(root.join(format!("{role}.started")), b"started").expect("worker started");
    let app = AppContext::for_test(root.clone());

    match role.as_str() {
        "enable-holder" => {
            with_local_state_lock(&app, || {
                write_local_stop_store_unlocked(&app, true).expect("enable intent");
                fs::write(root.join("enable-holder.entered"), b"entered").expect("holder entered");
                wait_for_path(&root.join("release-enable"), WORKER_RELEASE_TIMEOUT);
                write_local_stop_store_unlocked(&app, false).expect("holder release intent");
            })
            .expect("holder local-state lock");
        }
        "stop" => {
            let preparation =
                prepare_and_apply_stop_with_observer(&app, None, None, false, test_now(), || {
                    fs::write(root.join("stop.entered"), b"entered").expect("stop entered");
                });
            assert!(preparation.intent_error.is_none());
            assert!(!preparation.local_cleanup_pending);
        }
        "crash-enable" => {
            let identity = test_identity("crash-local-state");
            let _ = with_local_state_lock(&app, || {
                write_local_stop_store_unlocked(&app, true).expect("crash enable intent");
                save_binding(&app, &test_binding(&identity, 1)).expect("crash binding");
                settings::update_quota_snapshot_sync_enabled(&app, true)
                    .expect("crash enabled settings");
                fs::write(root.join("crash-enable.published"), b"published")
                    .expect("published marker");
                std::process::exit(0);
            });
            panic!("crash worker unexpectedly returned");
        }
        _ => panic!("unknown worker role"),
    }
}

fn local_state_worker_command(executable: &Path, root: &Path, role: &str) -> Command {
    let mut command = Command::new(executable);
    command
        .args([
            "--exact",
            "quota_sync::tests::local_state_cross_process_worker",
            "--nocapture",
        ])
        .env(LOCAL_STATE_WORKER_ROOT, root)
        .env(LOCAL_STATE_WORKER_ROLE, role);
    command
}

fn spawn_local_state_worker(executable: &Path, root: &Path, role: &str) -> std::process::Child {
    local_state_worker_command(executable, root, role)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn local-state worker")
}

#[test]
fn stop_cannot_clear_an_enable_intent_held_by_another_process() {
    let (app, root) = test_app();
    fs::create_dir_all(&root).expect("app data");
    let executable = std::env::current_exe().expect("current test executable");
    let mut workers = WorkerProcesses::new(&root, "release-enable");
    workers.spawn(
        "enable-holder",
        local_state_worker_command(&executable, &root, "enable-holder"),
    );
    workers.wait_for_marker("enable-holder", &root.join("enable-holder.entered"));

    workers.spawn(
        "stop",
        local_state_worker_command(&executable, &root, "stop"),
    );
    workers.wait_for_marker("stop", &root.join("stop.started"));
    std::thread::sleep(Duration::from_millis(100));
    workers.assert_blocked_by("enable-holder", &root.join("stop.entered"));
    assert!(load_local_stop_active_unlocked(&app).unwrap());

    workers.release();
    workers.wait_success("enable-holder");
    workers.wait_success("stop");
    assert!(
        root.join("stop.entered").exists(),
        "stop never entered the local-state lock after release-enable"
    );
    assert!(!has_local_stop_pending(&app));
    let lock_metadata =
        fs::symlink_metadata(root.join(LOCAL_STATE_LOCK_FILE)).expect("local-state lock metadata");
    assert!(lock_metadata.is_file());
    assert!(!lock_metadata.file_type().is_symlink());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(lock_metadata.permissions().mode() & 0o777, 0o600);
    }
    drop(workers);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn background_quota_upload_honors_a_pause_set_during_the_internal_read() {
    let (app, root) = test_app();
    settings::save_settings_file(&app, &AppSettings::default()).expect("initial settings");
    assert!(!background_quota_upload_paused(
        &app,
        QuotaSyncTrigger::Background
    ));
    // 内部读取期间用户在托盘面板关了后台同步：只改磁盘上的暂停字段。
    let paused = AppSettings {
        background_sync_paused: true,
        ..AppSettings::default()
    };
    settings::save_settings_file(&app, &paused).expect("paused settings");
    assert!(background_quota_upload_paused(
        &app,
        QuotaSyncTrigger::Background
    ));
    assert!(!background_quota_upload_paused(
        &app,
        QuotaSyncTrigger::Explicit
    ));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn background_pause_is_rechecked_after_the_reads_and_before_the_upsert() {
    let source = include_str!("mod.rs");
    let body_start = source
        .find("async fn sync_quota_snapshots_impl_with_retry(")
        .expect("sync body");
    let body = &source[body_start..];
    let local_read = body
        .find("get_local_quota_providers_impl_with_retry_flag")
        .expect("local provider read");
    let pause_check = body
        .find("background_quota_upload_paused(app, trigger)")
        .expect("pause re-check");
    let upsert = body.find("upsert_function_name(").expect("upsert call");
    assert!(local_read < pause_check && pause_check < upsert);
}

#[test]
fn crashed_enable_keeps_restart_blocked_after_publishable_writes() {
    let (app, root) = test_app();
    let settings = AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    };
    settings::save_settings_file(&app, &settings).expect("initial settings");
    let executable = std::env::current_exe().expect("current test executable");
    let mut worker = spawn_local_state_worker(&executable, &root, "crash-enable");
    assert!(worker.wait().expect("crash worker status").success());
    assert!(root.join("crash-enable.published").exists());

    let identity = test_identity("crash-local-state");
    assert_eq!(
        load_binding_result(&app).unwrap(),
        Some(test_binding(&identity, 1))
    );
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(has_local_stop_pending(&app));
    let restarted = QuotaSyncCoordinator::default();
    assert!(has_any_cleanup_pending_at(&app, &restarted, test_now()));

    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("test runtime");
    let status = runtime
        .block_on(sync_quota_snapshots_impl(&app))
        .expect("restart remains locally blocked");
    assert_eq!(status.state, QuotaSyncState::Error);
    assert_eq!(
        status.reason_code.as_deref(),
        Some("quota_sync_local_stop_incomplete")
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn v2_enable_does_not_consume_legacy_remote_clear_markers() {
    let (app, root) = test_app();
    let identity = test_identity("pending-cas-race");
    let settings_state = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &settings_state.lock().expect("settings"))
        .expect("initial settings");
    persist_remote_clear_pending_at(&app, &identity, Utc::now()).expect("old pending intent");
    commit_enable_local_state(&app, &settings_state, &test_binding(&identity, 1))
        .expect("v2 enable");
    assert_eq!(
        load_remote_clear_pending_at(&app, Utc::now())
            .expect("legacy marker preserved")
            .len(),
        1
    );
    assert!(!has_local_stop_pending(&app));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn pending_cross_process_lock_worker() {
    let Ok(root) = std::env::var(PENDING_LOCK_WORKER_ROOT) else {
        return;
    };
    let role = std::env::var(PENDING_LOCK_WORKER_ROLE).expect("worker role");
    let root = std::path::PathBuf::from(root);
    fs::create_dir_all(&root).expect("worker root");
    fs::write(root.join(format!("{role}.started")), b"started").expect("worker started");
    let app = AppContext::for_test(root.clone());
    with_remote_clear_pending_cross_process_lock(&app, || {
        fs::write(root.join(format!("{role}.entered")), b"entered")
            .map_err(|error| error.to_string())?;
        if role == "holder" {
            wait_for_path(&root.join("release"), WORKER_RELEASE_TIMEOUT);
        }
        Ok(())
    })
    .expect("cross-process pending lock");
}

fn pending_lock_worker_command(executable: &Path, root: &Path, role: &str) -> Command {
    let mut command = Command::new(executable);
    command
        .args([
            "--exact",
            "quota_sync::tests::pending_cross_process_lock_worker",
            "--nocapture",
        ])
        .env(PENDING_LOCK_WORKER_ROOT, root)
        .env(PENDING_LOCK_WORKER_ROLE, role);
    command
}

#[test]
fn pending_rmw_lock_serializes_distinct_processes() {
    let (app, root) = test_app();
    fs::create_dir_all(&root).expect("app data");
    let executable = std::env::current_exe().expect("current test executable");
    let mut workers = WorkerProcesses::new(&root, "release");
    workers.spawn(
        "holder",
        pending_lock_worker_command(&executable, app.app_data_dir(), "holder"),
    );
    workers.wait_for_marker("holder", &root.join("holder.entered"));
    workers.spawn(
        "waiter",
        pending_lock_worker_command(&executable, app.app_data_dir(), "waiter"),
    );
    workers.wait_for_marker("waiter", &root.join("waiter.started"));
    std::thread::sleep(Duration::from_millis(100));
    workers.assert_blocked_by("holder", &root.join("waiter.entered"));

    workers.release();
    workers.wait_success("holder");
    workers.wait_success("waiter");
    assert!(
        root.join("waiter.entered").exists(),
        "waiter never entered the pending lock after the release"
    );
    drop(workers);
    let _ = fs::remove_dir_all(root);
}

struct ClearRecoveryServer {
    origin: String,
    requests: Arc<Mutex<Vec<(String, Value)>>>,
    stop: Arc<AtomicBool>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl ClearRecoveryServer {
    fn new(replies: Vec<(u16, String)>, on_request: impl Fn(usize) + Send + 'static) -> Self {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = requests.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        let worker = std::thread::spawn(move || {
            let started = Instant::now();
            while !stopped.load(Ordering::SeqCst) && started.elapsed() < Duration::from_secs(10) {
                let (mut stream, _) = match listener.accept() {
                    Ok(connection) => connection,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(2));
                        continue;
                    }
                    Err(error) => panic!("accept: {error}"),
                };
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut buffer = [0; 2048];
                let header_end = loop {
                    let count = stream.read(&mut buffer).unwrap();
                    assert!(count > 0);
                    bytes.extend_from_slice(&buffer[..count]);
                    if let Some(index) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
                        break index + 4;
                    }
                };
                let headers = String::from_utf8(bytes[..header_end].to_vec()).unwrap();
                let length: usize = headers
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|value| value.trim().parse().unwrap())
                    })
                    .unwrap_or(0);
                while bytes.len() < header_end + length {
                    let count = stream.read(&mut buffer).unwrap();
                    assert!(count > 0);
                    bytes.extend_from_slice(&buffer[..count]);
                }
                let path = headers
                    .lines()
                    .next()
                    .unwrap()
                    .split_whitespace()
                    .nth(1)
                    .unwrap()
                    .to_string();
                let payload =
                    serde_json::from_slice(&bytes[header_end..header_end + length]).unwrap();
                let index = {
                    let mut seen = seen.lock().unwrap();
                    let index = seen.len();
                    seen.push((path, payload));
                    index
                };
                on_request(index);
                if let Some((status, body)) = replies.get(index) {
                    let response = if body.starts_with("@chunked:") {
                        let body = body.strip_prefix("@chunked:").unwrap();
                        format!("HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n", body.len())
                    } else {
                        format!("HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                    };
                    let _ = stream.write_all(response.as_bytes());
                }
                // No reply intentionally models a lost destructive response.
            }
        });
        Self {
            origin,
            requests,
            stop,
            worker: Some(worker),
        }
    }

    fn context(&self) -> QuotaRpcContext {
        QuotaRpcContext {
            identity: CloudIdentity {
                origin: self.origin.clone(),
                user_id: "recovery-owner".to_string(),
            },
            supabase_key: "sb_publishable_test".to_string(),
            access_token: "synthetic-token".to_string(),
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(2))
                .build()
                .unwrap(),
            session_fence: None,
            test_session_generation: None,
            before_clear_authorization: None,
        }
    }

    fn paths(&self) -> Vec<String> {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .map(|(path, _)| path.clone())
            .collect()
    }
}

impl Drop for ClearRecoveryServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Err(error) = self.worker.take().unwrap().join() {
            if !std::thread::panicking() {
                std::panic::resume_unwind(error);
            }
        }
    }
}

fn recovery_metadata() -> Value {
    json!({"status":"ok", "transportVersion":2, "epoch":7, "revision":12,
        "generatedAt":"2026-07-15T08:30:00+08:00"})
}

fn recovery_reply(status: u16, value: Value) -> (u16, String) {
    (status, value.to_string())
}

fn recovery_state(app: &AppContext, identity: &CloudIdentity) -> Arc<Mutex<AppSettings>> {
    let settings = AppSettings {
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };
    settings::save_settings_file(app, &settings).unwrap();
    save_binding(app, &test_binding(identity, 12)).unwrap();
    Arc::new(Mutex::new(settings))
}

fn recovery_run(future: impl std::future::Future<Output = ()>) {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(future);
}

#[test]
fn clear_recovery_metadata_bypasses_invalid_envelopes_without_relaxing_get() {
    recovery_run(async {
        let capacity: Value = serde_json::from_str(CAPACITY).unwrap();
        let transport: Value = serde_json::from_str(TRANSPORT).unwrap();
        let overflow = capacity["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|case| case["name"] == "nine-active-v3")
            .unwrap()["response"]
            .clone();
        let mut bad = transport["readResponse"].clone();
        bad["transportVersion"] = json!(3);
        bad["providers"][0]["windows"][0]["observedAt"] = json!("invalid-time");
        let mut future_field = transport["readResponse"].clone();
        future_field["transportVersion"] = json!(3);
        future_field["providers"][0]["futurePrivateField"] = json!("must-not-read");
        for invalid in [overflow, bad, future_field] {
            let clear = capacity["historicalOverflowClearResponse"].clone();
            let mut empty = clear.clone();
            empty
                .as_object_mut()
                .unwrap()
                .remove("clearedProviderCount");
            empty["transportVersion"] = json!(3);
            let server = ClearRecoveryServer::new(
                vec![
                    recovery_reply(200, invalid),
                    recovery_reply(200, recovery_metadata()),
                    recovery_reply(200, clear),
                    recovery_reply(200, empty),
                ],
                |_| {},
            );
            let context = server.context();
            let (app, root) = test_app();
            let settings = recovery_state(&app, &context.identity);
            let coordinator = QuotaSyncCoordinator::default();
            assert!(matches!(
                fetch_remote_snapshots(&context).await,
                Err(QuotaRpcError::InvalidResponse)
            ));
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context,
            )
            .await
            .unwrap();
            assert!(fetch_remote_snapshots(&context)
                .await
                .unwrap()
                .providers
                .is_empty());
            assert!(!settings.lock().unwrap().quota_snapshot_sync_enabled);
            assert!(load_binding(&app).is_none());
            assert!(coordinator.sync_is_blocked());
            let requests = server.requests.lock().unwrap();
            assert!(requests[1]
                .0
                .ends_with("get_quota_snapshot_clear_metadata_v2"));
            assert_eq!(requests[2].1, json!({"p_transport_version":2,"p_epoch":7}));
            drop(requests);
            fs::remove_dir_all(root).unwrap();
        }
    });
}

#[test]
fn clear_recovery_old_server_only_falls_back_to_valid_complete_reads() {
    recovery_run(async {
        let transport: Value = serde_json::from_str(TRANSPORT).unwrap();
        for valid in [true, false] {
            let mut read = transport["readResponse"].clone();
            if !valid {
                read["providers"][0]["privateField"] = json!(true);
            }
            let server = ClearRecoveryServer::new(
                vec![
                    recovery_reply(
                        404,
                        json!({"code":"PGRST202","message":"Could not find the function public.get_quota_snapshot_clear_metadata_v2 in the schema cache","details":"Searched for the function public.get_quota_snapshot_clear_metadata_v2 without parameters, but no matches were found in the schema cache.","hint":"Perhaps you meant to call the function public.get_quota_snapshots_v2"}),
                    ),
                    recovery_reply(
                        400,
                        json!({"code":"PGRST202","message":"missing","details":null,"hint":null}),
                    ),
                    recovery_reply(200, read),
                    recovery_reply(200, transport["clearResponse"].clone()),
                ],
                |_| {},
            );
            let context = server.context();
            let (app, root) = test_app();
            let settings = recovery_state(&app, &context.identity);
            let coordinator = QuotaSyncCoordinator::default();
            let result = clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context,
            )
            .await;
            assert_eq!(result.is_ok(), valid);
            assert_eq!(server.paths().len(), if valid { 4 } else { 3 });
            assert!(!server
                .paths()
                .iter()
                .any(|path| path.ends_with("clear_quota_snapshots_v1")));
            fs::remove_dir_all(root).unwrap();
        }
    });
}

#[test]
fn clear_recovery_invalid_metadata_never_sends_clear_or_falls_back() {
    recovery_run(async {
        let mut unknown = recovery_metadata();
        unknown["providers"] = json!([]);
        let mut backwards = recovery_metadata();
        backwards["revision"] = json!(11);
        let mut bad_epoch = recovery_metadata();
        bad_epoch["epoch"] = json!(7.5);
        let mut bad_time = recovery_metadata();
        bad_time["generatedAt"] = json!("invalid");
        let mut wrong_transport = recovery_metadata();
        wrong_transport["transportVersion"] = json!(3);
        let mut oversize = recovery_metadata();
        oversize["padding"] = json!("x".repeat(MAX_CLEAR_METADATA_BYTES));
        for metadata in [
            unknown,
            backwards,
            bad_epoch,
            bad_time,
            wrong_transport,
            oversize,
        ] {
            let server = ClearRecoveryServer::new(vec![recovery_reply(200, metadata)], |_| {});
            let context = server.context();
            let (app, root) = test_app();
            let settings = recovery_state(&app, &context.identity);
            let coordinator = QuotaSyncCoordinator::default();
            assert_eq!(
                clear_quota_snapshots_with_context(
                    &app,
                    &settings,
                    &coordinator,
                    coordinator.begin().unwrap(),
                    &context
                )
                .await,
                Err(QuotaRpcError::InvalidResponse)
            );
            assert_eq!(server.paths().len(), 1);
            assert!(settings.lock().unwrap().quota_snapshot_sync_enabled);
            fs::remove_dir_all(root).unwrap();
        }
    });
}

#[test]
fn clear_recovery_claim_cancelled_before_send_emits_no_clear() {
    recovery_run(async {
        let coordinator = Arc::new(QuotaSyncCoordinator::default());
        let cancel = coordinator.clone();
        let server =
            ClearRecoveryServer::new(vec![recovery_reply(200, recovery_metadata())], move |_| {
                cancel.invalidate(Some("cancelled"));
            });
        let context = server.context();
        let (app, root) = test_app();
        let settings = recovery_state(&app, &context.identity);
        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::Superseded)
        );
        assert_eq!(server.paths().len(), 1);
        assert!(settings.lock().unwrap().quota_snapshot_sync_enabled);
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_inflight_session_switch_never_stops_new_account() {
    recovery_run(async {
        let session = Arc::new(AtomicU64::new(1));
        let switch = session.clone();
        let (app, root) = test_app();
        let app_for_switch = app.clone();
        let settings = Arc::new(Mutex::new(AppSettings {
            quota_snapshot_sync_enabled: true,
            ..Default::default()
        }));
        let settings_for_switch = settings.clone();
        let new_identity = test_identity("new-account");
        let new_binding = test_binding(&new_identity, 40);
        let expected_binding = new_binding.clone();
        let new_cache = b"new-account-cache".to_vec();
        let cache_for_switch = new_cache.clone();
        let transport: Value = serde_json::from_str(TRANSPORT).unwrap();
        let server = ClearRecoveryServer::new(
            vec![
                recovery_reply(200, recovery_metadata()),
                recovery_reply(200, transport["clearResponse"].clone()),
            ],
            move |index| {
                if index == 1 {
                    switch.store(2, Ordering::SeqCst);
                    save_binding(&app_for_switch, &new_binding).unwrap();
                    settings_for_switch
                        .lock()
                        .unwrap()
                        .quota_snapshot_sync_enabled = true;
                    settings::save_settings_file(
                        &app_for_switch,
                        &settings_for_switch.lock().unwrap(),
                    )
                    .unwrap();
                    fs::write(
                        app_for_switch.app_data_dir().join(REMOTE_CACHE_FILE),
                        &cache_for_switch,
                    )
                    .unwrap();
                }
            },
        );
        let mut context = server.context();
        context.test_session_generation = Some((session, 1));
        save_binding(&app, &test_binding(&context.identity, 12)).unwrap();
        settings::save_settings_file(&app, &settings.lock().unwrap()).unwrap();
        let coordinator = QuotaSyncCoordinator::default();
        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::ClearOutcomeUnknown)
        );
        assert_eq!(load_binding(&app), Some(expected_binding));
        assert_eq!(fs::read(root.join(REMOTE_CACHE_FILE)).unwrap(), new_cache);
        assert!(settings.lock().unwrap().quota_snapshot_sync_enabled);
        assert_eq!(server.paths().len(), 2);
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_lost_or_invalid_receipt_stops_same_owner_without_retry() {
    recovery_run(async {
        for reply in [
            None,
            Some(json!({"status":"not-confirmed"})),
            Some(json!({"oversize":"x".repeat(MAX_RPC_RESPONSE_BYTES)})),
        ] {
            let mut replies = vec![recovery_reply(200, recovery_metadata())];
            if let Some(reply) = reply {
                replies.push(recovery_reply(200, reply));
            }
            let server = ClearRecoveryServer::new(replies, |_| {});
            let context = server.context();
            let (app, root) = test_app();
            let settings = recovery_state(&app, &context.identity);
            let coordinator = QuotaSyncCoordinator::default();
            assert_eq!(
                clear_quota_snapshots_with_context(
                    &app,
                    &settings,
                    &coordinator,
                    coordinator.begin().unwrap(),
                    &context
                )
                .await,
                Err(QuotaRpcError::ClearOutcomeUnknown)
            );
            assert!(coordinator.sync_is_blocked());
            assert_eq!(
                coordinator.runtime_snapshot().1.as_deref(),
                Some("quota_sync_clear_outcome_unknown")
            );
            assert!(!settings.lock().unwrap().quota_snapshot_sync_enabled);
            assert!(load_binding(&app).is_none());
            assert_eq!(server.paths().len(), 2);
            fs::remove_dir_all(root).unwrap();
        }
    });
}

#[test]
fn clear_recovery_stale_epoch_and_capacity_errors_are_not_retried() {
    recovery_run(async {
        for message in ["stale_epoch", "capacity_exceeded"] {
            let server = ClearRecoveryServer::new(
                vec![
                    recovery_reply(200, recovery_metadata()),
                    recovery_reply(
                        400,
                        json!({"code":"22023","message":format!("quota_snapshot_{message}"),
                "details":null,"hint":null}),
                    ),
                ],
                |_| {},
            );
            let context = server.context();
            let (app, root) = test_app();
            let settings = recovery_state(&app, &context.identity);
            let coordinator = QuotaSyncCoordinator::default();
            assert_eq!(
                clear_quota_snapshots_with_context(
                    &app,
                    &settings,
                    &coordinator,
                    coordinator.begin().unwrap(),
                    &context
                )
                .await,
                Err(QuotaRpcError::ClearRejectedDeviceStopped)
            );
            assert!(!settings.lock().unwrap().quota_snapshot_sync_enabled);
            assert!(load_binding(&app).is_none());

            assert_eq!(server.paths().len(), 2);
            fs::remove_dir_all(root).unwrap();
        }
        assert_eq!(
            QuotaRpcError::CapacityExceeded.reason_code(),
            "quota_sync_capacity_exceeded"
        );
    });
}

#[test]
fn clear_recovery_unknown_and_local_stop_failure_remain_distinct() {
    recovery_run(async {
        let (app, root) = test_app();
        let app_for_failure = app.clone();
        let server = ClearRecoveryServer::new(
            vec![
                recovery_reply(200, recovery_metadata()),
                recovery_reply(200, json!({"bad":"receipt"})),
            ],
            move |index| {
                if index == 1 {
                    fs::remove_file(app_for_failure.app_data_dir().join(LOCAL_STOP_FILE)).unwrap();
                    fs::create_dir(app_for_failure.app_data_dir().join(LOCAL_STOP_FILE)).unwrap();
                }
            },
        );
        let mut context = server.context();
        // Slow durable preparation must not spend the network timeout before dispatch.
        context.before_clear_authorization = Some(Arc::new(|| {
            std::thread::sleep(Duration::from_millis(2_100));
        }));
        let settings = recovery_state(&app, &context.identity);

        let coordinator = QuotaSyncCoordinator::default();
        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::ClearOutcomeUnknownLocalStopIncomplete)
        );
        assert!(coordinator.sync_is_blocked());
        assert!(has_local_stop_pending(&app));
        assert_eq!(server.paths().len(), 2);
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_chunked_metadata_budget_and_safe_error_tokens() {
    recovery_run(async {
        let body = format!(
            "@chunked:{}",
            json!({"padding":"x".repeat(MAX_CLEAR_METADATA_BYTES)})
        );
        let server = ClearRecoveryServer::new(vec![(200, body)], |_| {});
        let context = server.context();
        let (app, root) = test_app();
        let settings = recovery_state(&app, &context.identity);
        let coordinator = QuotaSyncCoordinator::default();
        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::InvalidResponse)
        );
        assert_eq!(server.paths().len(), 1);
        for error in [
            QuotaRpcError::ClearOutcomeUnknown,
            QuotaRpcError::ClearOutcomeUnknownLocalStopIncomplete,
            QuotaRpcError::ClearLocalStopIncomplete,
        ] {
            assert!(error
                .safe_message()
                .starts_with(&format!("{}:", error.reason_code())));
        }
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_inflight_claim_cancel_never_stops_superseding_state() {
    recovery_run(async {
        let coordinator = Arc::new(QuotaSyncCoordinator::default());
        let cancel = coordinator.clone();
        let transport: Value = serde_json::from_str(TRANSPORT).unwrap();
        let server = ClearRecoveryServer::new(
            vec![
                recovery_reply(200, recovery_metadata()),
                recovery_reply(200, transport["clearResponse"].clone()),
            ],
            move |index| {
                if index == 1 {
                    cancel.invalidate(Some("new-operation"));
                }
            },
        );
        let context = server.context();
        let (app, root) = test_app();
        let settings = recovery_state(&app, &context.identity);

        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::ClearOutcomeUnknown)
        );
        assert!(load_binding(&app).is_none());
        assert!(!settings.lock().unwrap().quota_snapshot_sync_enabled);
        assert_eq!(
            coordinator.runtime_snapshot().1.as_deref(),
            Some("new-operation")
        );
        assert_eq!(server.paths().len(), 2);
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_confirmed_remote_and_failed_local_stop_are_distinct() {
    recovery_run(async {
        let (app, root) = test_app();
        let app_for_failure = app.clone();
        let transport: Value = serde_json::from_str(TRANSPORT).unwrap();
        let server = ClearRecoveryServer::new(
            vec![
                recovery_reply(200, recovery_metadata()),
                recovery_reply(200, transport["clearResponse"].clone()),
            ],
            move |index| {
                if index == 1 {
                    fs::remove_file(app_for_failure.app_data_dir().join(LOCAL_STOP_FILE)).unwrap();
                    fs::create_dir(app_for_failure.app_data_dir().join(LOCAL_STOP_FILE)).unwrap();
                }
            },
        );
        let context = server.context();
        let settings = recovery_state(&app, &context.identity);

        let coordinator = QuotaSyncCoordinator::default();
        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::ClearLocalStopIncomplete)
        );
        assert!(coordinator.sync_is_blocked());
        assert!(has_local_stop_pending(&app));
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_session_cancelled_during_metadata_never_sends_clear() {
    recovery_run(async {
        let session = Arc::new(AtomicU64::new(1));
        let revoke = session.clone();
        let server =
            ClearRecoveryServer::new(vec![recovery_reply(200, recovery_metadata())], move |_| {
                revoke.store(2, Ordering::SeqCst);
            });
        let mut context = server.context();
        context.test_session_generation = Some((session, 1));
        let (app, root) = test_app();
        let settings = recovery_state(&app, &context.identity);
        let coordinator = QuotaSyncCoordinator::default();
        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::Superseded)
        );
        assert_eq!(server.paths().len(), 1);
        assert!(settings.lock().unwrap().quota_snapshot_sync_enabled);
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_last_authorization_window_rechecks_session_and_claim() {
    recovery_run(async {
        for cancel_session in [true, false] {
            let coordinator = Arc::new(QuotaSyncCoordinator::default());
            let session = Arc::new(AtomicU64::new(1));
            let server =
                ClearRecoveryServer::new(vec![recovery_reply(200, recovery_metadata())], |_| {});
            let mut context = server.context();
            context.test_session_generation = Some((session.clone(), 1));
            let invalidate = coordinator.clone();
            context.before_clear_authorization = Some(Arc::new(move || {
                if cancel_session {
                    session.store(2, Ordering::SeqCst);
                } else {
                    invalidate.invalidate(Some("last-window-cancel"));
                }
            }));
            let (app, root) = test_app();
            let settings = recovery_state(&app, &context.identity);
            let binding = fs::read(root.join(BINDING_FILE)).unwrap();
            assert_eq!(
                clear_quota_snapshots_with_context(
                    &app,
                    &settings,
                    &coordinator,
                    coordinator.begin().unwrap(),
                    &context
                )
                .await,
                Err(QuotaRpcError::Superseded)
            );
            assert_eq!(server.paths().len(), 1);
            assert_eq!(fs::read(root.join(BINDING_FILE)).unwrap(), binding);
            assert!(settings.lock().unwrap().quota_snapshot_sync_enabled);
            fs::remove_dir_all(root).unwrap();
        }
    });
}

#[test]
fn clear_recovery_stop_failure_before_permission_never_dispatches() {
    recovery_run(async {
        let server =
            ClearRecoveryServer::new(vec![recovery_reply(200, recovery_metadata())], |_| {});
        let context = server.context();
        let (app, root) = test_app();
        let settings = recovery_state(&app, &context.identity);
        fs::create_dir(root.join(LOCAL_STOP_FILE)).unwrap();
        let coordinator = QuotaSyncCoordinator::default();
        assert_eq!(
            clear_quota_snapshots_with_context(
                &app,
                &settings,
                &coordinator,
                coordinator.begin().unwrap(),
                &context
            )
            .await,
            Err(QuotaRpcError::ClearDispatchStopIncomplete)
        );
        assert_eq!(server.paths().len(), 1);
        assert!(coordinator.sync_is_blocked());
        assert!(has_local_stop_pending(&app));
        fs::remove_dir_all(root).unwrap();
    });
}

#[test]
fn clear_recovery_metadata_arbitrary_404_never_falls_back() {
    recovery_run(async {
        for body in [
            json!({}),
            json!({"code":"PGRST205","message":"Table not found",
            "details":"No table matches the request", "hint":"Check the endpoint"}),
        ] {
            let server = ClearRecoveryServer::new(vec![recovery_reply(404, body)], |_| {});
            let context = server.context();
            let (app, root) = test_app();
            let settings = recovery_state(&app, &context.identity);
            let coordinator = QuotaSyncCoordinator::default();
            assert_eq!(
                clear_quota_snapshots_with_context(
                    &app,
                    &settings,
                    &coordinator,
                    coordinator.begin().unwrap(),
                    &context
                )
                .await,
                Err(QuotaRpcError::Http(404))
            );
            assert_eq!(server.paths().len(), 1);
            assert!(settings.lock().unwrap().quota_snapshot_sync_enabled);
            fs::remove_dir_all(root).unwrap();
        }
    });
}

#[test]
fn clear_recovery_capacity_error_remains_actionable_on_ordinary_sync_transport() {
    recovery_run(async {
        let server = ClearRecoveryServer::new(
            vec![recovery_reply(
                400,
                json!({"code":"22023","message":"quota_snapshot_capacity_exceeded","details":null,"hint":null}),
            )],
            |_| {},
        );
        assert_eq!(
            server
                .context()
                .call("upsert_quota_snapshots_v3", &json!({}))
                .await,
            Err(QuotaRpcError::CapacityExceeded)
        );
    });
}

#[test]
fn clear_recovery_crash_worker() {
    let Ok(root) = std::env::var("TOKENLEDGER_CLEAR_CRASH_WORKER_ROOT") else {
        return;
    };
    let app = AppContext::for_test(root.into());
    let context = QuotaRpcContext {
        identity: CloudIdentity {
            origin: std::env::var("TOKENLEDGER_CLEAR_CRASH_WORKER_ORIGIN").unwrap(),
            user_id: "recovery-owner".to_string(),
        },
        supabase_key: "sb_publishable_test".to_string(),
        access_token: "fixture-token".to_string(),
        client: reqwest::Client::builder()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap(),
        session_fence: None,
        test_session_generation: None,
        before_clear_authorization: None,
    };
    let settings = recovery_state(&app, &context.identity);
    let coordinator = QuotaSyncCoordinator::default();
    recovery_run(async {
        let _ = clear_quota_snapshots_with_context(
            &app,
            &settings,
            &coordinator,
            coordinator.begin().unwrap(),
            &context,
        )
        .await;
    });
    panic!("worker must be killed before clear receipt");
}

#[test]
fn clear_recovery_process_crash_after_server_clear_keeps_restart_stopped() {
    let (app, root) = test_app();
    let reached = Arc::new(AtomicBool::new(false));
    let signal = reached.clone();
    let gate = Arc::new(AtomicBool::new(false));
    let release = gate.clone();
    let server = ClearRecoveryServer::new(
        vec![recovery_reply(200, recovery_metadata())],
        move |index| {
            if index == 1 {
                signal.store(true, Ordering::SeqCst);
                let started = Instant::now();
                while !release.load(Ordering::SeqCst) && started.elapsed() < Duration::from_secs(5)
                {
                    std::thread::sleep(Duration::from_millis(2));
                }
            }
        },
    );
    let mut child = Command::new(std::env::current_exe().unwrap())
        .arg("--exact")
        .arg("quota_sync::tests::clear_recovery_crash_worker")
        .env("TOKENLEDGER_CLEAR_CRASH_WORKER_ROOT", &root)
        .env("TOKENLEDGER_CLEAR_CRASH_WORKER_ORIGIN", &server.origin)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let started = Instant::now();
    while !reached.load(Ordering::SeqCst) && started.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(2));
    }
    if !reached.load(Ordering::SeqCst) {
        let _ = child.kill();
        let _ = child.wait();
        gate.store(true, Ordering::SeqCst);
        panic!("worker did not reach simulated server clear");
    }
    child.kill().unwrap();
    child.wait().unwrap();
    gate.store(true, Ordering::SeqCst);
    let restarted = QuotaSyncCoordinator::default();
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(load_binding(&app).is_none());
    assert!(!root.join(REMOTE_CACHE_FILE).exists());
    assert!(!root.join(REMOTE_CLEAR_PENDING_FILE).exists());
    assert!(!restarted.sync_is_blocked());
    // The ordinary producer checks this persisted setting before get; a
    // fresh process cannot rebind automatically even with a newer epoch.
    assert_eq!(server.paths().len(), 2);
    let settings = Arc::new(Mutex::new(settings::load_settings(&app)));
    let new_binding = QuotaSyncBinding {
        epoch: 8,
        revision: 13,
        ..test_binding(&server.context().identity, 13)
    };
    commit_enable_local_state(&app, &settings, &new_binding).unwrap();
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert_eq!(load_binding(&app), Some(new_binding));
    fs::remove_dir_all(root).unwrap();
}

fn test_binding(identity: &CloudIdentity, revision: u64) -> QuotaSyncBinding {
    QuotaSyncBinding {
        schema_version: BINDING_SCHEMA_VERSION,
        transport_version: TRANSPORT_VERSION,
        supabase_origin: identity.origin.clone(),
        user_id: identity.user_id.clone(),
        epoch: 7,
        revision,
        last_synced_at: None,
    }
}

#[test]
fn complete_fixture_projects_all_contract_fields_without_local_only_fields() {
    let fixture: Value = serde_json::from_str(COMPLETE).expect("complete fixture");
    let providers =
        serde_json::from_value::<Vec<QuotaProviderEnvelope>>(fixture["providers"].clone())
            .expect("local providers");
    let settings = AppSettings {
        quota_codex_local_enabled: true,
        quota_claude_statusline_enabled: true,
        quota_antigravity_local_enabled: true,
        ..AppSettings::default()
    };
    let (projected, compact) =
        build_projection(&providers, &settings, &HashSet::new(), TRANSPORT_VERSION)
            .expect("projection");
    assert_eq!(projected.len(), 3);
    assert_eq!(
        projected
            .iter()
            .map(|provider| provider.windows.len())
            .sum::<usize>(),
        9
    );
    let text = String::from_utf8(compact).expect("utf8");
    assert!(!text.contains("accountLabel"));
    assert!(!text.contains("\"action\""));

    let unknown = &providers[3];
    assert!(!provider_is_authorized(
        &unknown.provider_id,
        &settings,
        &HashSet::new()
    ));
}

#[test]
fn verified_custom_openapi_provider_enters_owner_bound_projection() {
    let fixture: Value = serde_json::from_str(CUSTOM_OPENAPI).expect("custom fixture");
    let providers =
        serde_json::from_value::<Vec<QuotaProviderEnvelope>>(fixture["providers"].clone())
            .expect("custom providers");
    let settings = AppSettings {
        quota_custom_endpoints: vec![crate::settings::CustomQuotaEndpointConfig {
            id: "0123456789abcdef01234567".to_string(),
            display_name: "研发账号额度".to_string(),
            url: "https://gateway.example.com/v1/me/quota".to_string(),
            enabled: true,
            api_key_configured: None,
        }],
        ..AppSettings::default()
    };
    let (projected, compact) =
        build_projection(&providers, &settings, &HashSet::new(), TRANSPORT_VERSION)
            .expect("projection");
    assert_eq!(projected.len(), 1);
    assert_eq!(projected[0].windows.len(), 3);
    let text = String::from_utf8(compact).expect("utf8");
    assert!(!text.contains("apiKey"));
    assert!(!text.contains("gateway.example.com"));
    assert!(text.contains(&providers[0].provider_id));

    let mut disabled = settings;
    disabled.quota_custom_endpoints[0].enabled = false;
    assert!(
        build_projection(&providers, &disabled, &HashSet::new(), TRANSPORT_VERSION)
            .expect("disabled projection")
            .0
            .is_empty()
    );
}

#[test]
fn states_fixture_is_forward_compatible_locally_but_strict_for_sync() {
    let fixture: Value = serde_json::from_str(STATES).expect("states fixture");
    let cases = fixture["envelopeCases"].as_array().expect("cases");
    for case in cases {
        let sync_outcome = case["syncOutcome"].as_str().expect("sync outcome");
        let parsed = serde_json::from_value::<SyncedQuotaProvider>(case["provider"].clone());
        assert_eq!(parsed.is_ok(), sync_outcome == "valid", "{}", case["name"]);
    }
    assert_eq!(fixture["absenceCase"]["outcome"], "unavailable-not-zero");
}

#[test]
fn invalid_fixture_drives_strict_sync_rejections() {
    let fixture: Value = serde_json::from_str(INVALID).expect("invalid fixture");
    for case in fixture["cases"].as_array().expect("cases") {
        let providers =
            serde_json::from_value::<Vec<SyncedQuotaProvider>>(case["providers"].clone());
        let accepted = providers.as_ref().ok().is_some_and(|providers| {
            validate_synced_providers(providers, CURRENCY_TRANSPORT_VERSION).is_ok()
        });
        assert!(!accepted, "{} must fail closed", case["name"]);
    }

    for name in [
        "unsafe-arbitrary-url-action",
        "sync-account-label-disallowed",
    ] {
        let case = fixture["cases"]
            .as_array()
            .expect("cases")
            .iter()
            .find(|case| case["name"] == name)
            .expect("projection case");
        let local = serde_json::from_value::<QuotaProviderEnvelope>(case["providers"][0].clone())
            .expect("valid local envelope");
        let projected = project_provider(&local);
        let text = serde_json::to_string(&projected).expect("projection json");
        assert!(!text.contains("accountLabel"));
        assert!(!text.contains("\"action\""));
    }
}

#[test]
fn transport_fixture_freezes_rpc_keys_and_success_shapes() {
    let fixture: Value = serde_json::from_str(TRANSPORT).expect("transport fixture");
    let request = &fixture["upsertRequest"];
    assert_eq!(request["p_transport_version"], 2);
    assert_eq!(request["p_epoch"], 7);
    let providers = request["p_providers"]
        .as_array()
        .expect("entries")
        .iter()
        .map(|entry| {
            serde_json::from_value::<SyncedQuotaProvider>(entry["envelope"].clone())
                .expect("strict provider")
        })
        .collect::<Vec<_>>();
    validate_synced_providers(&providers, TRANSPORT_VERSION).expect("valid transport projection");
    let response = parse_get_response(fixture["readResponse"].clone(), TRANSPORT_VERSION)
        .expect("read response");
    assert_eq!(response.epoch, 7);
    assert_eq!(response.revision, 12);
    let clear =
        parse_clear_response(fixture["clearResponse"].clone(), None).expect("clear response");
    assert_eq!(clear.epoch, 8);
    assert_eq!(clear.revision, 13);
    assert_eq!(clear.cleared_provider_count, 1);

    let mut unsafe_integer = fixture["readResponse"].clone();
    unsafe_integer["epoch"] = json!(MAX_SAFE_INTEGER + 1);
    assert!(parse_get_response(unsafe_integer, TRANSPORT_VERSION).is_err());

    let mut orphan_active_state = fixture["readResponse"].clone();
    orphan_active_state["providerStates"]
        .as_array_mut()
        .expect("provider states")
        .push(json!({
            "providerId": "orphan-provider",
            "scope": "consumer-subscription",
            "generation": 0,
            "deleted": false,
            "sourceObservedAt": "2026-07-15T00:31:00Z",
            "receivedAt": "2026-07-15T00:31:01Z"
        }));
    assert!(parse_get_response(orphan_active_state, TRANSPORT_VERSION).is_err());
}

#[test]
fn capacity_fixture_keeps_tombstones_and_enforces_active_states_on_both_transports() {
    let fixture: Value = serde_json::from_str(CAPACITY).expect("capacity fixture");
    let (app, root) = test_app();
    for case in fixture["cases"].as_array().expect("cases") {
        let value = case["response"].clone();
        let version = value["transportVersion"].as_u64().expect("version") as u8;
        let response = parse_get_response(value, version);
        assert_eq!(
            response.is_ok(),
            case["accepted"].as_bool().expect("accepted"),
            "{}",
            case["name"]
        );
        if let Ok(response) = response {
            assert_eq!(
                response.providers.len() as u64,
                case["expectedProviderCount"].as_u64().unwrap(),
                "{}",
                case["name"]
            );
            assert_eq!(
                response.provider_states.len() as u64,
                case["expectedStateCount"].as_u64().unwrap()
            );
            assert_eq!(
                response
                    .provider_states
                    .iter()
                    .filter(|state| !state.deleted)
                    .count() as u64,
                case["expectedActiveCount"].as_u64().unwrap()
            );
            let cache = remote_cache_from_get(&test_identity("capacity"), &response);
            save_remote_cache(&app, &cache).expect("cache with tombstones");
            let bytes = crate::private_app_data::read_private_app_data_file(
                app.app_data_dir(),
                REMOTE_CACHE_FILE,
                MAX_REMOTE_CACHE_BYTES,
            )
            .unwrap()
            .unwrap();
            let roundtrip: RemoteQuotaCache = serde_json::from_slice(&bytes).unwrap();
            validate_remote_cache(&roundtrip).expect("valid roundtrip");
            assert_eq!(roundtrip.provider_states, response.provider_states);
        }
    }
    let _ = fs::remove_dir_all(root);
}

#[test]
fn capacity_fixture_retains_tombstone_generation_and_blocks_old_local_observations() {
    let fixture: Value = serde_json::from_str(CAPACITY).expect("capacity fixture");
    let provider: SyncedQuotaProvider =
        serde_json::from_value(fixture["uploadProvider"].clone()).unwrap();
    let tombstone: QuotaProviderState =
        serde_json::from_value(fixture["uploadTombstone"].clone()).unwrap();
    assert!(
        build_upsert_entries(vec![provider.clone()], std::slice::from_ref(&tombstone))
            .unwrap()
            .is_empty()
    );
    let mut fresh = provider;
    fresh.windows[0].observed_at = "2026-07-15T00:05:01Z".to_string();
    fresh.windows[0].fetched_at = "2026-07-15T00:05:02Z".to_string();
    let entries = build_upsert_entries(vec![fresh], std::slice::from_ref(&tombstone)).unwrap();
    assert_eq!(entries[0].generation, tombstone.generation);
}

#[test]
fn capacity_fixture_clear_confirms_historical_overflow_and_rejects_partial_receipts() {
    let fixture: Value = serde_json::from_str(CAPACITY).unwrap();
    let clear = fixture["historicalOverflowClearResponse"].clone();
    let previous = QuotaSyncBinding {
        epoch: 7,
        ..test_binding(&test_identity("historical-capacity-clear"), 12)
    };
    let response = parse_clear_response(clear.clone(), Some(&previous)).unwrap();
    assert_eq!(response.cleared_provider_count, 9);
    assert_eq!(response.provider_states.len(), 9);
    for field in ["epoch", "revision"] {
        let mut stale = clear.clone();
        stale[field] = if field == "epoch" {
            json!(previous.epoch)
        } else {
            json!(previous.revision)
        };
        assert!(parse_clear_response(stale, Some(&previous)).is_err());
    }
    let mut invalid_count = clear.clone();
    invalid_count["clearedProviderCount"] = json!(10);
    assert!(parse_clear_response(invalid_count, Some(&previous)).is_err());
    let active = fixture["cases"][0]["response"].clone();
    let mut partial = clear.clone();
    partial["providers"] = active["providers"].clone();
    assert!(parse_clear_response(partial, Some(&previous)).is_err());
    let mut active_state = clear;
    active_state["providerStates"][0] = active["providerStates"][0].clone();
    assert!(parse_clear_response(active_state, Some(&previous)).is_err());
}

#[test]
fn capacity_fixture_local_projection_rejects_nine_sources_without_selecting_eight() {
    let fixture: Value = serde_json::from_str(CAPACITY).unwrap();
    let case = fixture["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|case| case["name"] == "nine-active-v2")
        .unwrap();
    let mut providers: Vec<QuotaProviderEnvelope> =
        serde_json::from_value(case["response"]["providers"].clone()).unwrap();
    let enabled_balances = providers
        .iter_mut()
        .map(|provider| {
            provider.provider_id = format!("balance-{}", provider.provider_id);
            for window in &mut provider.windows {
                window.provider_id.clone_from(&provider.provider_id);
            }
            provider.provider_id.clone()
        })
        .collect::<HashSet<_>>();
    for version in [TRANSPORT_VERSION, CURRENCY_TRANSPORT_VERSION] {
        assert_eq!(
            build_projection(
                &providers,
                &AppSettings::default(),
                &enabled_balances,
                version
            ),
            Err("quota_sync_invalid_provider_count".to_string())
        );
    }
    assert_eq!(
        QuotaRpcError::InvalidProviderCount.reason_code(),
        "quota_sync_invalid_provider_count"
    );
    let message = QuotaRpcError::InvalidProviderCount.safe_message();
    assert!(message.contains("8 个活跃来源"));
    assert!(message.contains("关闭部分本机来源后重试"));
}

#[test]
fn capacity_fixture_cache_keeps_the_existing_byte_budget() {
    let fixture: Value = serde_json::from_str(CAPACITY).unwrap();
    let response =
        parse_get_response(fixture["cases"][0]["response"].clone(), TRANSPORT_VERSION).unwrap();
    let mut cache = remote_cache_from_get(&test_identity("capacity-budget"), &response);
    let tombstone: QuotaProviderState =
        serde_json::from_value(fixture["uploadTombstone"].clone()).unwrap();
    for index in 0..1000 {
        let mut state = tombstone.clone();
        state.provider_id = format!("deleted-{index}-{}", "x".repeat(100));
        cache.provider_states.push(state);
    }
    validate_remote_cache(&cache).expect("tombstones do not consume active capacity");
    let (app, root) = test_app();
    assert_eq!(
        save_remote_cache(&app, &cache),
        Err("quota_sync_remote_cache_too_large".to_string())
    );
    assert!(crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        REMOTE_CACHE_FILE,
        MAX_REMOTE_CACHE_BYTES
    )
    .unwrap()
    .is_none());
    let _ = fs::remove_dir_all(root);
}

fn fixture_synced_providers(value: &Value) -> Vec<SyncedQuotaProvider> {
    serde_json::from_value::<Vec<SyncedQuotaProvider>>(value.clone()).expect("providers")
}

#[test]
fn currency_fixture_syncs_only_through_transport_v3() {
    let fixture: Value = serde_json::from_str(CURRENCY).expect("currency fixture");
    let providers = fixture_synced_providers(&fixture["validProviders"]);
    validate_synced_providers(&providers, CURRENCY_TRANSPORT_VERSION)
        .expect("currency windows are valid on v3");
    assert_eq!(
        validate_synced_providers(&providers, TRANSPORT_VERSION),
        Err("quota_sync_invalid_window")
    );
    let local =
        serde_json::from_value::<Vec<QuotaProviderEnvelope>>(fixture["validProviders"].clone())
            .expect("local envelopes accept currency");
    for provider in &local {
        let expected = &fixture["expected"][&provider.provider_id]["windows"];
        for window in &provider.windows {
            assert_eq!(window.unit, QuotaUnit::Currency);
            assert_eq!(
                window.currency.as_deref(),
                expected[&window.window_id]["currency"].as_str()
            );
            assert_eq!(
                window.remaining,
                expected[&window.window_id]["remaining"].as_f64()
            );
        }
    }
    let projected = local.iter().map(project_provider).collect::<Vec<_>>();
    assert_eq!(projected, providers);
    assert!(strip_currency_providers(projected).is_empty());
}

#[test]
fn currency_fixture_invalid_windows_fail_closed_on_every_transport() {
    let fixture: Value = serde_json::from_str(CURRENCY).expect("currency fixture");
    for case in fixture["cases"].as_array().expect("cases") {
        let accepted =
            serde_json::from_value::<Vec<SyncedQuotaProvider>>(case["providers"].clone())
                .ok()
                .is_some_and(|providers| {
                    validate_synced_providers(&providers, CURRENCY_TRANSPORT_VERSION).is_ok()
                });
        assert!(!accepted, "{} must fail closed", case["name"]);
    }
}

#[test]
fn v3_reader_drops_only_windows_with_unknown_units() {
    let fixture: Value = serde_json::from_str(CURRENCY).expect("currency fixture");
    for case in fixture["unknownUnitCases"].as_array().expect("cases") {
        let provider = case["provider"].clone();
        let observed = provider["windows"]
            .as_array()
            .expect("windows")
            .iter()
            .filter_map(|window| window["observedAt"].as_str())
            .filter_map(|value| DateTime::parse_from_rfc3339(value).ok())
            .max()
            .expect("observedAt");
        let response = json!({
            "status": "ok",
            "transportVersion": 3,
            "epoch": 1,
            "revision": 1,
            "generatedAt": "2026-10-04T12:00:00+08:00",
            "providers": [provider.clone()],
            "providerStates": [{
                "providerId": provider["providerId"],
                "scope": provider["scope"],
                "generation": 0,
                "deleted": false,
                "sourceObservedAt": observed.to_rfc3339(),
                "receivedAt": "2026-10-04T12:00:00+08:00"
            }]
        });
        assert!(
            parse_get_response(response.clone(), TRANSPORT_VERSION).is_err(),
            "{}: v2 readers stay strict",
            case["name"]
        );
        let parsed = parse_get_response(response, CURRENCY_TRANSPORT_VERSION)
            .unwrap_or_else(|_| panic!("{} must not fail the whole read", case["name"]));
        let expected = &case["expected"];
        if expected["kept"] == json!(false) {
            assert!(parsed.providers.is_empty(), "{}", case["name"]);
            continue;
        }
        let kept = &parsed.providers[0];
        assert_eq!(
            serde_json::to_value(kept.status).expect("status"),
            expected["status"],
            "{}",
            case["name"]
        );
        let window_ids = kept
            .windows
            .iter()
            .map(|window| window.window_id.as_str())
            .collect::<Vec<_>>();
        assert_eq!(json!(window_ids), expected["windowIds"], "{}", case["name"]);
    }
}

#[test]
fn transport_v3_fixture_freezes_projection_and_rejections() {
    let fixture: Value = serde_json::from_str(TRANSPORT_V3).expect("transport v3 fixture");
    assert_eq!(fixture["functions"]["read"], get_function_name(3));
    assert_eq!(fixture["functions"]["write"], upsert_function_name(3));
    assert_eq!(get_function_name(2), "get_quota_snapshots_v2");
    assert_eq!(upsert_function_name(2), "upsert_quota_snapshots_v2");

    let v3 = parse_get_response(
        fixture["v3ReadResponse"].clone(),
        CURRENCY_TRANSPORT_VERSION,
    )
    .expect("v3 read");
    assert_eq!(v3.providers.len(), 2);
    assert!(v3.providers.iter().any(provider_has_currency));
    let v2 = parse_get_response(fixture["v2ReadResponse"].clone(), TRANSPORT_VERSION)
        .expect("v2 projection read");
    assert_eq!(v2.providers.len(), 1);
    assert!(!v2.providers.iter().any(provider_has_currency));
    assert_eq!(v2.provider_states.len(), 1);
    assert_eq!((v2.epoch, v2.revision), (v3.epoch, v3.revision));

    assert!(
        parse_get_response(fixture["v3ReadResponse"].clone(), TRANSPORT_VERSION).is_err(),
        "a v3 body is never accepted by the v2 parser"
    );
    let mut leaked = fixture["v3ReadResponse"].clone();
    leaked["transportVersion"] = json!(2);
    assert!(
        parse_get_response(leaked, TRANSPORT_VERSION).is_err(),
        "currency in a v2 body fails closed"
    );

    let request = &fixture["v3UpsertRequest"];
    assert_eq!(request["p_transport_version"], 3);
    let entries = request["p_providers"]
        .as_array()
        .expect("entries")
        .iter()
        .map(|entry| entry["envelope"].clone())
        .collect::<Vec<_>>();
    let envelopes = fixture_synced_providers(&json!(entries));
    validate_synced_providers(&envelopes, CURRENCY_TRANSPORT_VERSION).expect("v3 upsert");
    assert!(validate_synced_providers(&envelopes, TRANSPORT_VERSION).is_err());
    assert_eq!(
        fixture["v2UpsertRejected"]["error"]["message"],
        "quota_snapshot_invalid_payload"
    );
}

#[test]
fn new_client_on_legacy_cloud_strips_currency_before_v2_upload() {
    let fixture: Value = serde_json::from_str(TRANSPORT_V3).expect("transport v3 fixture");
    let fallback = &fixture["legacyCloudFallback"];
    assert_eq!(fallback["missingV3Response"]["status"], 404);
    assert_eq!(fallback["missingV3Response"]["body"]["code"], "PGRST202");
    let local =
        serde_json::from_value::<Vec<QuotaProviderEnvelope>>(fallback["localProviders"].clone())
            .expect("local providers");
    let projected = local.iter().map(project_provider).collect::<Vec<_>>();
    let uploaded = strip_currency_providers(projected.clone());
    let uploaded_ids = uploaded
        .iter()
        .map(|provider| provider.provider_id.as_str())
        .collect::<Vec<_>>();
    assert_eq!(json!(uploaded_ids), fallback["expectedV2UploadProviderIds"]);
    let bytes = encode_projection(&uploaded, TRANSPORT_VERSION).expect("v2 upload");
    assert!(!String::from_utf8(bytes).expect("utf8").contains("currency"));
    assert!(encode_projection(&projected, TRANSPORT_VERSION).is_err());
    encode_projection(&projected, CURRENCY_TRANSPORT_VERSION).expect("v3 upload");

    let displayed = merge_provider_sets(local, Vec::new());
    let displayed_ids = displayed
        .iter()
        .map(|provider| provider.provider_id.as_str())
        .collect::<Vec<_>>();
    assert_eq!(
        json!(displayed_ids),
        fallback["expectedLocalDisplayProviderIds"]
    );
}

fn balance_fixture_envelopes() -> Vec<QuotaProviderEnvelope> {
    let fixture: Value = serde_json::from_str(BALANCE).expect("balance fixture");
    fixture["providers"]
        .as_array()
        .expect("providers")
        .iter()
        .map(|entry| {
            serde_json::from_value::<QuotaProviderEnvelope>(entry["envelope"].clone())
                .expect("balance envelope")
        })
        .collect()
}

fn projected_ids(projected: &[SyncedQuotaProvider]) -> Vec<&str> {
    projected
        .iter()
        .map(|provider| provider.provider_id.as_str())
        .collect()
}

#[test]
fn enabled_balance_sources_upload_through_v3_and_disabled_ones_stay_local() {
    let providers = balance_fixture_envelopes();
    let settings = AppSettings::default();
    let enabled = HashSet::from([
        "balance-moonshot".to_string(),
        "balance-deepseek".to_string(),
    ]);
    let (projected, compact) =
        build_projection(&providers, &settings, &enabled, CURRENCY_TRANSPORT_VERSION)
            .expect("v3 projection");
    assert_eq!(
        projected_ids(&projected),
        vec!["balance-moonshot", "balance-deepseek"]
    );
    let text = String::from_utf8(compact).expect("utf8");
    assert!(text.contains("\"currency\":\"CNY\""));
    assert!(!text.contains("balance-openrouter"));

    let (none, _) = build_projection(
        &providers,
        &settings,
        &HashSet::new(),
        CURRENCY_TRANSPORT_VERSION,
    )
    .expect("nothing enabled");
    assert!(none.is_empty());
    assert!(!provider_is_authorized(
        "balance-moonshot",
        &settings,
        &HashSet::from(["balance-deepseek".to_string()])
    ));
}

#[test]
fn enabled_balance_sources_are_stripped_when_falling_back_to_legacy_v2_cloud() {
    let complete: Value = serde_json::from_str(COMPLETE).expect("complete fixture");
    let mut providers =
        serde_json::from_value::<Vec<QuotaProviderEnvelope>>(complete["providers"].clone())
            .expect("local providers");
    providers.extend(balance_fixture_envelopes());
    let settings = AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    };
    let enabled = HashSet::from(["balance-deepseek".to_string()]);
    let (legacy, compact) = build_projection(&providers, &settings, &enabled, TRANSPORT_VERSION)
        .expect("v2 projection");
    assert_eq!(projected_ids(&legacy), vec![quota::CODEX_PROVIDER_ID]);
    assert!(!String::from_utf8(compact)
        .expect("utf8")
        .contains("currency"));
    let (current, _) =
        build_projection(&providers, &settings, &enabled, CURRENCY_TRANSPORT_VERSION)
            .expect("v3 projection");
    assert_eq!(
        projected_ids(&current),
        vec![quota::CODEX_PROVIDER_ID, "balance-deepseek"]
    );
}

#[test]
fn stale_balance_reasons_are_registered_for_sync() {
    let mut deepseek = balance_fixture_envelopes()
        .into_iter()
        .find(|provider| {
            provider.provider_id == "balance-deepseek" && provider.status == QuotaStatus::Ok
        })
        .expect("deepseek ok envelope");
    deepseek.status = QuotaStatus::Stale;
    let enabled = HashSet::from(["balance-deepseek".to_string()]);
    for reason in quota::BALANCE_REASON_CODES {
        assert!(reason_code_registered(reason), "{reason}");
        let mut stale = deepseek.clone();
        for window in &mut stale.windows {
            window.status = QuotaWindowStatus::Stale;
            window.reason_code = Some(reason.to_string());
        }
        stale.reason_code = Some(reason.to_string());
        let (projected, _) = build_projection(
            &[stale],
            &AppSettings::default(),
            &enabled,
            CURRENCY_TRANSPORT_VERSION,
        )
        .unwrap_or_else(|error| panic!("{reason}: {error}"));
        assert_eq!(projected.len(), 1, "{reason}");
    }
    assert!(!reason_code_registered("experimental_consent_required_x"));
}

// quota-provider-v1 §4: these codes ride on LKG `stale` envelopes. They
// stay off the wire, so older readers keep parsing the cloud snapshot.
#[test]
fn native_lkg_stale_reasons_upload_as_generic_code() {
    for reason in [
        "claude_native_authorization_required",
        "claude_native_cli_unavailable",
        "claude_native_timeout",
        "claude_native_usage_unavailable",
        "claude_native_subscription_unavailable",
        "claude_native_response_invalid",
        "antigravity_native_authorization_required",
        "antigravity_native_source_not_found",
        "antigravity_native_port_unavailable",
        "antigravity_native_timeout",
        "antigravity_native_response_invalid",
        "antigravity_codexbar_unavailable",
        "antigravity_codexbar_timeout",
        "antigravity_codexbar_response_invalid",
    ] {
        assert!(!reason_code_registered(reason), "{reason}");
        assert_eq!(
            cloud_reason_code(&Some(reason.to_string())).as_deref(),
            Some("source_temporarily_unavailable"),
            "{reason}"
        );
    }
    assert_eq!(
        cloud_reason_code(&Some("claude_codexbar_timeout".to_string())).as_deref(),
        Some("claude_codexbar_timeout")
    );
    assert_eq!(
        cloud_reason_code(&Some("experimental_consent_required".to_string())).as_deref(),
        Some("experimental_consent_required")
    );
    for unknown in [
        "claude_native_timeout_x",
        "antigravity_native_",
        "antigravity_codexbar_unknown",
    ] {
        assert!(!reason_code_registered(unknown), "{unknown}");
        assert!(!local_only_stale_reason(unknown), "{unknown}");
        assert_eq!(
            cloud_reason_code(&Some(unknown.to_string())).as_deref(),
            Some(unknown),
            "unknown local code must not be rewritten: {unknown}"
        );
    }

    let settings = AppSettings {
        quota_claude_codexbar_enabled: true,
        ..AppSettings::default()
    };
    for reason in [
        "claude_native_timeout",
        "claude_native_authorization_required",
    ] {
        let mut stale = claude_test_provider("native", 40.0, 60.0, "2026-10-17T00:00:00Z");
        stale.status = QuotaStatus::Stale;
        stale.reason_code = Some(reason.to_string());
        for window in &mut stale.windows {
            window.status = QuotaWindowStatus::Stale;
            window.reason_code = Some(reason.to_string());
        }
        let (projected, _) = build_projection(
            &[stale],
            &settings,
            &HashSet::new(),
            CURRENCY_TRANSPORT_VERSION,
        )
        .unwrap_or_else(|error| panic!("{reason}: {error}"));
        assert_eq!(projected.len(), 1, "{reason}");
        assert_eq!(
            projected[0].reason_code.as_deref(),
            Some("source_temporarily_unavailable"),
            "{reason}"
        );
        assert!(projected[0].windows.iter().all(|window| {
            window.reason_code.as_deref() == Some("source_temporarily_unavailable")
        }));
    }

    let unknown = "claude_native_timeout_x";
    let mut illegal_envelope = claude_test_provider("native", 40.0, 60.0, "2026-10-17T00:00:00Z");
    illegal_envelope.status = QuotaStatus::Stale;
    illegal_envelope.reason_code = Some(unknown.to_string());
    for window in &mut illegal_envelope.windows {
        window.status = QuotaWindowStatus::Stale;
        window.reason_code = Some("source_temporarily_unavailable".to_string());
    }
    assert_eq!(
        build_projection(
            &[illegal_envelope],
            &settings,
            &HashSet::new(),
            CURRENCY_TRANSPORT_VERSION,
        )
        .unwrap_err(),
        "quota_sync_invalid_provider"
    );

    let mut illegal_window = claude_test_provider("native", 40.0, 60.0, "2026-10-17T00:00:00Z");
    illegal_window.status = QuotaStatus::Stale;
    illegal_window.reason_code = Some("source_temporarily_unavailable".to_string());
    for window in &mut illegal_window.windows {
        window.status = QuotaWindowStatus::Stale;
        window.reason_code = Some(unknown.to_string());
    }
    assert_eq!(
        build_projection(
            &[illegal_window],
            &settings,
            &HashSet::new(),
            CURRENCY_TRANSPORT_VERSION,
        )
        .unwrap_err(),
        "quota_sync_invalid_window"
    );
}

#[test]
fn delete_through_v2_keeps_cached_currency_providers_from_v3_read() {
    let fixture: Value = serde_json::from_str(TRANSPORT_V3).expect("transport v3 fixture");
    let before = parse_get_response(
        fixture["v3ReadResponse"].clone(),
        CURRENCY_TRANSPORT_VERSION,
    )
    .expect("v3 read");
    let delete = serde_json::from_value::<DeleteQuotaProviderResponse>(json!({
        "status": "ok",
        "transportVersion": 2,
        "epoch": 7,
        "revision": 14,
        "generatedAt": "2026-10-04T12:01:00+08:00",
        "providers": [],
        "providerStates": [{
            "providerId": "openai-codex-local",
            "scope": "consumer-subscription",
            "generation": 4,
            "deleted": true,
            "receivedAt": "2026-10-04T12:01:00+08:00"
        }],
        "deletedProviderId": "openai-codex-local",
        "deletedScope": "consumer-subscription",
        "providerGeneration": 4
    }))
    .expect("delete response");
    let identity = test_identity("delete-v3");
    let cache = remote_cache_from_delete(&identity, &delete, &before);
    assert_eq!(cache.transport_version, CURRENCY_TRANSPORT_VERSION);
    assert_eq!(cache.providers.len(), 1);
    assert_eq!(cache.providers[0].provider_id, "balance-deepseek");
    assert_eq!(cache.provider_states.len(), 2);
    validate_remote_cache(&cache).expect("merged cache stays valid");

    let legacy_before =
        parse_get_response(fixture["v2ReadResponse"].clone(), TRANSPORT_VERSION).expect("v2 read");
    let legacy = remote_cache_from_delete(&identity, &delete, &legacy_before);
    assert_eq!(legacy.transport_version, TRANSPORT_VERSION);
    assert!(legacy.providers.is_empty());
}

#[test]
fn display_merge_uses_source_time_and_keeps_arbitrarily_old_cloud_lkg() {
    let fixture: Value = serde_json::from_str(TRANSPORT).expect("transport fixture");
    let synced = serde_json::from_value::<SyncedQuotaProvider>(
        fixture["readResponse"]["providers"][0].clone(),
    )
    .expect("synced provider");
    let remote_old = synced_provider_into_display(
        &synced,
        DateTime::parse_from_rfc3339("2036-07-15T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc),
    );
    assert_eq!(remote_old.status, QuotaStatus::Stale);
    assert_eq!(remote_old.windows[0].status, QuotaWindowStatus::Stale);

    let local_error = QuotaProviderEnvelope {
        status: QuotaStatus::Error,
        windows: Vec::new(),
        reason_code: Some("source_temporarily_unavailable".to_string()),
        ..remote_old.clone()
    };
    let merged = merge_provider_sets(vec![local_error], vec![remote_old.clone()]);
    assert_eq!(merged, vec![remote_old.clone()]);

    let mut local_tie = remote_old.clone();
    local_tie.windows[0].used = Some(99.0);
    local_tie.windows[0].remaining = Some(1.0);
    let merged = merge_provider_sets(vec![local_tie.clone()], vec![remote_old]);
    assert_eq!(merged, vec![local_tie], "local wins an observedAt tie");
}

#[test]
fn claude_display_and_upload_prefer_fresh_complete_roles_over_stale_source_priority() {
    let local_native = claude_test_provider("native", 0.0, 0.0, "2026-07-15T00:10:00Z");
    let mut remote_bridge =
        claude_test_provider(concat!("codex", "bar"), 0.0, 38.0, "2026-07-15T00:05:00Z");
    remote_bridge.status = QuotaStatus::Stale;
    for window in &mut remote_bridge.windows {
        window.status = QuotaWindowStatus::Stale;
        window.reason_code = Some("observation_stale".to_string());
    }

    let merged = merge_provider_sets(vec![local_native.clone()], vec![remote_bridge.clone()]);
    let weekly = merged[0]
        .windows
        .iter()
        .find(|window| window.window_id == "native-cli-seven-day")
        .expect("fresh local weekly window");
    assert_eq!(weekly.remaining, Some(100.0));
    assert_eq!(weekly.status, QuotaWindowStatus::Ok);

    let publishable =
        retain_publishable_local_providers(vec![local_native], &[remote_bridge.clone()]);
    assert_eq!(
        publishable.len(),
        1,
        "a fresh complete provider may replace stale data regardless of source priority"
    );

    let mut partial_native = claude_test_provider("native", 0.0, 0.0, "2026-07-15T00:10:00Z");
    partial_native.windows.truncate(1);
    assert!(
        retain_publishable_local_providers(vec![partial_native], &[remote_bridge.clone()])
            .is_empty(),
        "a partial native provider must not delete the remote weekly role"
    );

    let trusted_local = claude_test_provider("codexbar", 0.0, 38.0, "2026-07-15T00:15:00Z");
    let remote_native = claude_test_provider("native", 0.0, 0.0, "2026-07-15T00:10:00Z");
    assert_eq!(
        retain_publishable_local_providers(vec![trusted_local], &[remote_native]).len(),
        1,
        "a later independently normalized observation can recover cloud sync"
    );
}

#[test]
fn upload_entries_skip_errors_and_pre_delete_observations() {
    let fixture: Value = serde_json::from_str(TRANSPORT).expect("transport fixture");
    let synced = serde_json::from_value::<SyncedQuotaProvider>(
        fixture["readResponse"]["providers"][0].clone(),
    )
    .expect("synced provider");
    let tombstone = QuotaProviderState {
        provider_id: synced.provider_id.clone(),
        scope: synced.scope,
        generation: 4,
        deleted: true,
        source_observed_at: None,
        received_at: "2026-07-15T08:31:00+08:00".to_string(),
    };
    assert!(
        build_upsert_entries(vec![synced.clone()], std::slice::from_ref(&tombstone))
            .expect("entries")
            .is_empty()
    );

    let mut fresh = synced;
    fresh.windows[0].observed_at = "2026-07-15T08:32:00+08:00".to_string();
    fresh.windows[0].fetched_at = "2026-07-15T08:32:01+08:00".to_string();
    let entries = build_upsert_entries(vec![fresh], &[tombstone]).expect("fresh entry");
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].generation, 4);
}

#[test]
fn byte_and_count_limits_fail_closed_without_truncation() {
    let fixture: Value = serde_json::from_str(TRANSPORT).expect("transport fixture");
    let mut providers = vec![serde_json::from_value::<SyncedQuotaProvider>(
        fixture["upsertRequest"]["p_providers"][0]["envelope"].clone(),
    )
    .expect("provider")];
    let template = providers[0].clone();
    while providers.len() <= MAX_PROVIDERS {
        let mut provider = template.clone();
        provider.provider_id = format!("provider-{}", providers.len());
        for window in &mut provider.windows {
            window.provider_id.clone_from(&provider.provider_id);
        }
        providers.push(provider);
    }
    assert_eq!(
        validate_synced_providers(&providers, TRANSPORT_VERSION),
        Err("quota_sync_invalid_provider_count")
    );

    let mut oversized = template;
    oversized.display_name = "x".repeat(MAX_STRING_BYTES + 1);
    assert!(validate_synced_providers(&[oversized], TRANSPORT_VERSION).is_err());

    let mut max_batch = Vec::new();
    let base = serde_json::from_value::<SyncedQuotaProvider>(
        fixture["upsertRequest"]["p_providers"][0]["envelope"].clone(),
    )
    .expect("provider");
    for provider_index in 0..MAX_PROVIDERS {
        let mut provider = base.clone();
        provider.provider_id = format!("provider-{provider_index}");
        provider.display_name = "x".repeat(MAX_STRING_BYTES);
        provider.windows.clear();
        for window_index in 0..MAX_WINDOWS_PER_PROVIDER {
            let mut window = base.windows[0].clone();
            window.provider_id.clone_from(&provider.provider_id);
            window.window_id = format!("window-{window_index}");
            window.window_label = "y".repeat(MAX_STRING_BYTES);
            provider.windows.push(window);
        }
        max_batch.push(provider);
    }
    validate_synced_providers(&max_batch, TRANSPORT_VERSION).expect("semantic limits still valid");
    assert_eq!(
        encode_projection(&max_batch, TRANSPORT_VERSION),
        Err("quota_sync_payload_too_large".to_string())
    );

    let mut too_many_windows = max_batch[0].clone();
    let mut extra = too_many_windows.windows[0].clone();
    extra.window_id = "window-extra".to_string();
    too_many_windows.windows.push(extra);
    assert!(validate_synced_providers(&[too_many_windows], TRANSPORT_VERSION).is_err());

    let mut utf8_id = max_batch[0].clone();
    utf8_id.provider_id = "额".repeat(43);
    assert!(utf8_id.provider_id.chars().count() < MAX_STABLE_ID_BYTES);
    assert!(utf8_id.provider_id.len() > MAX_STABLE_ID_BYTES);
    assert!(validate_synced_providers(&[utf8_id], TRANSPORT_VERSION).is_err());
    assert_eq!(PRODUCER_MAX_BYTES, 61_440);
}

#[test]
fn service_role_keys_are_rejected_without_new_dependencies() {
    assert!(crate::cloud_session::is_forbidden_supabase_service_role_key("sb_secret_example"));
    assert!(
        crate::cloud_session::is_forbidden_supabase_service_role_key(
            "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature"
        )
    );
    assert!(
        !crate::cloud_session::is_forbidden_supabase_service_role_key("sb_publishable_example")
    );
}

#[test]
fn invalid_generation_cannot_finish_a_newer_operation() {
    let coordinator = QuotaSyncCoordinator::default();
    let first = coordinator.begin().expect("first claim");
    coordinator.invalidate(Some("revoked"));
    let second = coordinator.begin().expect("second claim");
    coordinator.finish(first, None);
    assert!(coordinator.is_current(second));
}

#[test]
fn remote_clear_warning_survives_restart_and_is_identity_scoped() {
    let (app, root) = test_app();
    let now = test_now();
    let first = QuotaSyncCoordinator::default();
    let identity_a = test_identity("project-a");
    let identity_b = test_identity("project-b");
    first.record_remote_clear_failure(&app, Some(&identity_a), now);
    first.record_remote_clear_failure(&app, Some(&identity_b), now);
    assert!(has_remote_clear_pending_at(&app, &first, now));

    let persisted =
        fs::read_to_string(root.join(REMOTE_CLEAR_PENDING_FILE)).expect("private pending state");
    assert!(persisted.contains("pendingSince"));
    assert!(persisted.contains("expiresAt"));
    assert!(!persisted.contains("access_token"));
    assert!(!persisted.contains("refresh_token"));

    let restarted = QuotaSyncCoordinator::default();
    assert!(has_remote_clear_pending_at(&app, &restarted, now));
    let claim_b = restarted.begin().expect("B reauthorization claim");
    let old_b_intent = with_local_state_lock(&app, || {
        remote_clear_pending_intent_id_under_local_state(&app, &identity_b, now)
    })
    .expect("B local-state lock")
    .expect("B pending intent");
    with_local_state_lock(&app, || {
        remove_remote_clear_pending_if_intent_matches_under_local_state(
            &app,
            &identity_b,
            old_b_intent.as_deref(),
            now,
        )
    })
    .expect("B local-state cleanup lock")
    .expect("B pending cleanup");
    restarted
        .commit_reauthorized(&app, claim_b, &identity_b, now, || Ok(()))
        .expect("B reauthorization");
    assert!(has_remote_clear_pending_at(&app, &restarted, now));
    let entries_after_b = load_remote_clear_pending_at(&app, now).expect("pending after B");
    assert_eq!(entries_after_b.len(), 1);
    assert_eq!(entries_after_b[0].user_id, identity_a.user_id);

    restarted.record_remote_clear_failure(&app, Some(&identity_b), now);
    restarted.resolve_remote_clear(&app, &identity_a, now);
    assert!(has_remote_clear_pending_at(&app, &restarted, now));
    let entries_after_a_clear =
        load_remote_clear_pending_at(&app, now).expect("pending after A clear");
    assert_eq!(entries_after_a_clear.len(), 1);
    assert_eq!(entries_after_a_clear[0].user_id, identity_b.user_id);
    restarted.resolve_remote_clear(&app, &identity_b, now);
    assert!(!has_remote_clear_pending_at(&app, &restarted, now));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn corrupt_or_unsupported_pending_store_fails_closed_without_replacement() {
    let (app, root) = test_app();
    fs::create_dir_all(&root).expect("app data");
    let path = root.join(REMOTE_CLEAR_PENDING_FILE);
    let identity = test_identity("corrupt");

    for bytes in [
        b"{not-json".as_slice(),
        br#"{"schemaVersion":2,"entries":[]}"#.as_slice(),
    ] {
        fs::write(&path, bytes).expect("write invalid pending store");
        let restarted = QuotaSyncCoordinator::default();
        assert!(has_remote_clear_pending_at(&app, &restarted, test_now()));
        assert!(load_remote_clear_pending_at(&app, test_now()).is_err());
        assert!(persist_remote_clear_pending_at(&app, &identity, test_now()).is_err());
        assert!(remove_remote_clear_pending_at(&app, &identity, test_now()).is_err());
        assert_eq!(fs::read(&path).expect("invalid store retained"), bytes);
    }
    let _ = fs::remove_dir_all(root);
}

#[test]
fn clearing_last_pending_identity_atomically_commits_valid_empty_store() {
    let (app, root) = test_app();
    let identity = test_identity("empty-store");
    persist_remote_clear_pending_at(&app, &identity, test_now()).expect("persist pending");
    remove_remote_clear_pending_at(&app, &identity, test_now()).expect("clear pending");

    let path = root.join(REMOTE_CLEAR_PENDING_FILE);
    let bytes = fs::read(&path).expect("empty store remains as committed state");
    let store: RemoteClearPendingStore = serde_json::from_slice(&bytes).expect("valid empty store");
    assert_eq!(store.schema_version, REMOTE_CLEAR_PENDING_SCHEMA_VERSION);
    assert!(store.entries.is_empty());
    assert!(load_remote_clear_pending_at(&app, test_now())
        .expect("load empty store")
        .is_empty());
    let lock_metadata =
        fs::symlink_metadata(root.join(REMOTE_CLEAR_PENDING_LOCK_FILE)).expect("lock metadata");
    assert!(lock_metadata.is_file());
    assert!(!lock_metadata.file_type().is_symlink());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(lock_metadata.permissions().mode() & 0o777, 0o600);
    }
    let _ = fs::remove_dir_all(root);
}

#[test]
fn pending_store_rmw_uses_a_non_reentrant_process_mutex() {
    let guard = remote_clear_pending_store_lock();
    let mutex = REMOTE_CLEAR_PENDING_STORE_LOCK
        .get()
        .expect("pending store mutex initialized");
    assert!(mutex.try_lock().is_err());
    drop(guard);
}

#[test]
fn remote_clear_warning_expires_after_25_hours() {
    let (app, root) = test_app();
    let now = test_now();
    let identity = test_identity("expiry");
    QuotaSyncCoordinator::default().record_remote_clear_failure(&app, Some(&identity), now);
    let restarted = QuotaSyncCoordinator::default();
    assert!(has_remote_clear_pending_at(
        &app,
        &restarted,
        now + ChronoDuration::hours(24)
    ));
    assert!(!has_remote_clear_pending_at(
        &app,
        &restarted,
        now + ChronoDuration::hours(25) + ChronoDuration::seconds(1)
    ));
    let store: RemoteClearPendingStore = serde_json::from_slice(
        &fs::read(root.join(REMOTE_CLEAR_PENDING_FILE)).expect("expired empty store"),
    )
    .expect("valid expired empty store");
    assert!(store.entries.is_empty());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn local_stop_failure_remains_blocked_after_remote_ttl_expires() {
    let (app, root) = test_app();
    let now = test_now();
    let identity = test_identity("permanent-local-stop");
    set_local_stop_active(&app, true).expect("persist permanent local stop");
    persist_remote_clear_pending_at(&app, &identity, now).expect("persist remote warning");

    let restarted = QuotaSyncCoordinator::default();
    let after_ttl = now + ChronoDuration::hours(26);
    assert!(!has_remote_clear_pending_at(&app, &restarted, after_ttl));
    assert!(has_local_stop_pending(&app));
    assert!(has_any_cleanup_pending_at(&app, &restarted, after_ttl));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn confirmed_remote_clear_does_not_turn_local_stop_failure_into_ttl_only_state() {
    let (app, root) = test_app();
    let now = test_now();
    let identity = test_identity("local-only-stop");
    set_local_stop_active(&app, true).expect("persist permanent local stop");
    persist_remote_clear_pending_at(&app, &identity, now).expect("persist remote intent");
    let coordinator = QuotaSyncCoordinator::default();
    let (claim, ()) = coordinator.begin_tombstone("local-stop-failed", || ());

    coordinator
        .finish_tombstone(&app, claim, Some(&identity), false, now, || {
            ((), false, true)
        })
        .expect("remote clear completion");

    assert!(load_remote_clear_pending_at(&app, now)
        .expect("load cleared remote marker")
        .is_empty());
    assert!(has_local_stop_pending(&app));
    let (claim, blocked) = coordinator.begin_sync();
    assert!(claim.is_none());
    assert!(blocked);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn failed_pending_marker_removal_keeps_permanent_local_stop() {
    let (app, root) = test_app();
    let identity = test_identity("failed-marker-removal");
    fs::write(root.join(REMOTE_CLEAR_PENDING_FILE), b"{corrupt").expect("corrupt pending store");
    let coordinator = QuotaSyncCoordinator::default();
    let (claim, ()) = coordinator.begin_tombstone("remote-clear-confirmed", || ());

    assert_eq!(
        coordinator.finish_tombstone(&app, claim, Some(&identity), false, test_now(), || (
            (),
            false,
            false
        ),),
        Err(QuotaRpcError::InvalidResponse)
    );
    assert!(has_local_stop_pending(&app));
    let (claim, blocked) = coordinator.begin_sync();
    assert!(claim.is_none());
    assert!(blocked);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn stop_intents_are_durable_before_binding_or_settings_mutation() {
    let (app, root) = test_app();
    let now = test_now();
    let identity = test_identity("ordered-stop");
    let managed = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &managed.lock().expect("settings")).unwrap();
    save_binding(&app, &test_binding(&identity, 12)).expect("save binding");
    let mut observed = false;

    let preparation =
        prepare_and_apply_stop_with_observer(&app, Some(&managed), None, true, now, || {
            observed = true;
            assert!(load_local_stop_active_unlocked(&app).unwrap());
            assert!(has_remote_clear_pending_at(
                &app,
                &QuotaSyncCoordinator::default(),
                now
            ));
            assert_eq!(
                load_binding_result(&app).unwrap(),
                Some(test_binding(&identity, 12))
            );
            assert!(
                settings::load_settings_result(&app)
                    .unwrap()
                    .quota_snapshot_sync_enabled
            );
        });
    assert!(observed);
    assert!(preparation.intent_error.is_none());
    assert!(!preparation.local_cleanup_pending);
    assert!(load_binding_result(&app).unwrap().is_none());
    assert!(
        !settings::load_settings_result(&app)
            .unwrap()
            .quota_snapshot_sync_enabled
    );
    assert!(!has_local_stop_pending(&app));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn failed_remote_intent_prevents_local_stop_mutation() {
    let (app, root) = test_app();
    let now = test_now();
    let identity = test_identity("intent-failure");
    let managed = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &managed.lock().expect("settings")).unwrap();
    save_binding(&app, &test_binding(&identity, 12)).expect("save binding");
    fs::write(root.join(REMOTE_CLEAR_PENDING_FILE), b"{corrupt").expect("corrupt pending store");
    let mut local_mutation_started = false;

    let preparation =
        prepare_and_apply_stop_with_observer(&app, Some(&managed), None, true, now, || {
            local_mutation_started = true
        });
    assert!(preparation.intent_error.is_some());
    assert!(!local_mutation_started);
    assert_eq!(
        load_binding_result(&app).unwrap(),
        Some(test_binding(&identity, 12))
    );
    assert!(
        settings::load_settings_result(&app)
            .unwrap()
            .quota_snapshot_sync_enabled
    );
    assert!(has_local_stop_pending(&app));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn tombstone_captured_binding_preserves_clear_monotonicity_check() {
    let fixture: Value = serde_json::from_str(TRANSPORT).expect("transport fixture");
    let identity = test_identity("captured-binding");
    let previous = test_binding(&identity, 12);
    let selected = select_clear_previous_binding(None, Some(&previous))
        .expect("captured binding selected after local clear");
    assert_eq!(selected.as_ref(), Some(&previous));

    parse_clear_response(fixture["clearResponse"].clone(), selected.as_ref())
        .expect("newer clear response");
    let mut stale = fixture["clearResponse"].clone();
    stale["epoch"] = json!(previous.epoch);
    stale["revision"] = json!(previous.revision);
    assert!(matches!(
        parse_clear_response(stale, selected.as_ref()),
        Err(QuotaRpcError::InvalidResponse)
    ));
}

#[test]
fn unconfirmed_binding_deletion_is_detected() {
    let (app, root) = test_app();
    fs::create_dir_all(root.join(BINDING_FILE)).expect("blocking binding directory");
    assert_eq!(
        clear_binding_checked(&app),
        Err("quota_sync_binding_clear_unconfirmed".to_string())
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn corrupt_binding_blocks_stop_mutation_and_clear_transport() {
    let (app, root) = test_app();
    let identity = test_identity("corrupt-binding");
    let binding_path = root.join(BINDING_FILE);
    fs::write(&binding_path, b"{corrupt-binding").expect("corrupt binding");
    let mut mutation_started = false;
    let preparation = prepare_and_apply_stop_with_observer(
        &app,
        None,
        Some(identity.clone()),
        true,
        test_now(),
        || mutation_started = true,
    );
    assert!(preparation.intent_error.is_some());
    assert!(!mutation_started);
    assert_eq!(fs::read(&binding_path).unwrap(), b"{corrupt-binding");
    assert!(has_local_stop_pending(&app));

    let context = QuotaRpcContext {
        identity: identity.clone(),
        supabase_key: "sb_publishable_test".to_string(),
        access_token: "test-access-token".to_string(),
        client: reqwest::Client::builder().build().expect("client"),
        session_fence: None,
        test_session_generation: None,
        before_clear_authorization: None,
    };
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("test runtime");
    assert!(matches!(
        runtime.block_on(clear_remote_with_context(
            &app,
            context,
            Some(&identity),
            None
        )),
        Err(QuotaRpcError::InvalidResponse)
    ));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn provider_revocation_preserves_cloud_binding_without_delete_intent() {
    let (app, root) = test_app();
    let identity = test_identity("provider-revoke");
    save_binding(&app, &test_binding(&identity, 12)).expect("save binding");
    let previous = AppSettings {
        quota_codex_local_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };
    let current = AppSettings {
        quota_codex_local_enabled: false,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };

    settings::save_settings_file(&app, &previous).expect("save authorized settings");
    let managed = Arc::new(Mutex::new(previous));
    let (_, saved) = crate::commands::persist_general_settings_change(&app, &managed, current)
        .expect("provider revocation is local-only");
    assert!(!saved.quota_codex_local_enabled);
    let restarted = QuotaSyncCoordinator::default();
    assert!(!has_remote_clear_pending_at(&app, &restarted, Utc::now()));
    assert_eq!(load_binding(&app), Some(test_binding(&identity, 12)));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn legacy_remote_clear_marker_does_not_block_v2_status() {
    let (app, root) = test_app();
    let identity = test_identity("restart-worker");
    let settings = AppSettings {
        quota_codex_local_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };
    settings::save_settings_file(&app, &settings).expect("save enabled settings");
    save_binding(&app, &test_binding(&identity, 12)).expect("save binding");
    persist_remote_clear_pending_at(&app, &identity, Utc::now()).expect("persist cleanup intent");

    assert!(!has_local_stop_pending(&app));
    assert!(!QuotaSyncCoordinator::default().sync_is_blocked());
    assert_eq!(load_binding(&app), Some(test_binding(&identity, 12)));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn failed_settings_write_updates_managed_state_fail_closed() {
    let (app, root) = test_app();
    fs::remove_dir_all(&root).expect("replace app data directory with a file");
    fs::write(&root, b"not-a-directory").expect("block app data directory");
    let managed = Arc::new(Mutex::new(AppSettings {
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    }));

    assert!(update_sync_setting(&app, Some(&managed), false).is_err());
    assert!(
        !managed
            .lock()
            .expect("managed settings")
            .quota_snapshot_sync_enabled
    );
    let _ = fs::remove_file(root);
}

#[test]
fn enable_intent_is_durable_before_publishable_local_state() {
    let (app, root) = test_app();
    let identity = test_identity("enable-intent-order");
    let binding = test_binding(&identity, 1);
    let settings_state = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &settings_state.lock().expect("settings")).unwrap();
    let mut observed = false;

    commit_enable_local_state_with_observer(&app, &settings_state, &binding, || {
        observed = true;
        assert!(load_local_stop_active_unlocked(&app).unwrap());
        assert!(load_binding_result(&app).unwrap().is_none());
        assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    })
    .expect("commit enable state");

    assert!(observed);
    assert!(!has_local_stop_pending(&app));
    assert_eq!(load_binding_result(&app).unwrap(), Some(binding));
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn failed_enable_intent_writes_no_publishable_state() {
    let (app, root) = test_app();
    let identity = test_identity("enable-intent-failure");
    let binding = test_binding(&identity, 1);
    let settings_state = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &settings_state.lock().expect("settings")).unwrap();
    fs::create_dir(root.join(LOCAL_STOP_FILE)).expect("block local-stop intent file");

    assert_eq!(
        commit_enable_local_state(&app, &settings_state, &binding),
        Err(QuotaRpcError::InvalidResponse)
    );
    assert!(load_binding_result(&app).unwrap().is_none());
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn failed_reauthorization_rollback_blocks_runtime_and_restart() {
    let (app, root) = test_app();
    let identity = test_identity("failed-rollback");
    let settings = AppSettings {
        quota_codex_local_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };
    settings::save_settings_file(&app, &settings).expect("persist partial enabled settings");
    save_binding(&app, &test_binding(&identity, 4)).expect("persist partial binding");
    assert!(!has_local_stop_pending(&app));

    let coordinator = QuotaSyncCoordinator::default();
    let claim = coordinator.begin().expect("reauthorization claim");
    assert_eq!(
        coordinator.commit_reauthorized(&app, claim, &identity, test_now(), || {
            Err::<(), _>(ReauthorizationFailure {
                error: QuotaRpcError::InvalidResponse,
                rollback_failed: true,
            })
        }),
        Err(QuotaRpcError::InvalidResponse)
    );

    assert!(coordinator.sync_is_blocked());
    assert!(has_local_stop_pending(&app));
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(load_binding_result(&app).unwrap().is_some());

    let restarted = QuotaSyncCoordinator::default();
    assert!(has_any_cleanup_pending_at(&app, &restarted, test_now()));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn stale_precommit_enable_failure_preserves_newer_enabled_state() {
    let (app, root) = test_app();
    let coordinator = QuotaSyncCoordinator::default();
    let old_identity = test_identity("old-enable");
    let new_identity = test_identity("new-enable");
    let settings_state = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &settings_state.lock().expect("settings")).unwrap();
    commit_enable_local_state(&app, &settings_state, &test_binding(&old_identity, 1))
        .expect("initial enabled state");

    let old_claim = coordinator.begin().expect("E1 awaiting remote response");
    let (disable_claim, preparation) = coordinator.begin_tombstone("quota_sync_disabled", || {
        prepare_and_apply_stop(&app, Some(&settings_state), None, false, test_now())
    });
    assert!(preparation.intent_error.is_none());
    assert!(!preparation.local_cleanup_pending);
    coordinator
        .finish_device_stop(disable_claim, false, "quota_sync_disabled")
        .expect("disable releases E1");

    let new_claim = coordinator.begin().expect("E2 enable claim");
    let new_binding = test_binding(&new_identity, 2);
    coordinator
        .commit_reauthorized(&app, new_claim, &new_identity, test_now(), || {
            commit_enable_local_state(&app, &settings_state, &new_binding)
                .map_err(|error| rollback_enable_failure(&app, &settings_state, error))
        })
        .expect("E2 commits its real local state");
    assert_eq!(
        load_binding_result(&app).unwrap(),
        Some(new_binding.clone())
    );
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(!has_local_stop_pending(&app));

    let files = [BINDING_FILE, "app_settings.json", LOCAL_STOP_FILE];
    let before: Vec<_> = files
        .iter()
        .map(|file| fs::read(root.join(file)).expect("E2 persisted file"))
        .collect();
    let managed_before = serde_json::to_value(&*settings_state.lock().expect("settings")).unwrap();
    let (sync_claim, blocked) = coordinator.begin_sync();
    assert!(!blocked);
    let sync_claim = sync_claim.expect("new enabled state can sync");
    let runtime_before = coordinator.runtime_snapshot();

    assert_eq!(
        coordinator.finish_failed_reauthorization(
            &app,
            &settings_state,
            old_claim,
            QuotaRpcError::Transport,
        ),
        Err(QuotaRpcError::Superseded)
    );

    for (file, bytes) in files.iter().zip(before) {
        assert_eq!(fs::read(root.join(file)).unwrap(), bytes, "changed {file}");
    }
    assert_eq!(
        serde_json::to_value(&*settings_state.lock().expect("settings")).unwrap(),
        managed_before
    );
    assert_eq!(load_binding_result(&app).unwrap(), Some(new_binding));
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(!has_local_stop_pending(&app));
    assert!(!coordinator.sync_is_blocked());
    assert_eq!(coordinator.runtime_snapshot(), runtime_before);
    assert!(coordinator.is_current(sync_claim));
    coordinator.finish(sync_claim, None);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn current_precommit_enable_failure_stops_local_state() {
    let (app, root) = test_app();
    let coordinator = QuotaSyncCoordinator::default();
    let identity = test_identity("current-enable-failure");
    let settings_state = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &settings_state.lock().expect("settings")).unwrap();
    commit_enable_local_state(&app, &settings_state, &test_binding(&identity, 1))
        .expect("initial enabled state");
    let claim = coordinator.begin().expect("current enable claim");

    assert_eq!(
        coordinator.finish_failed_reauthorization(
            &app,
            &settings_state,
            claim,
            QuotaRpcError::AuthRequired,
        ),
        Err(QuotaRpcError::AuthRequired)
    );

    assert!(load_binding_result(&app).unwrap().is_none());
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(
        !settings_state
            .lock()
            .expect("settings")
            .quota_snapshot_sync_enabled
    );
    assert!(!has_local_stop_pending(&app));
    assert_eq!(
        coordinator.runtime_snapshot(),
        (
            false,
            Some(QuotaRpcError::AuthRequired.reason_code().to_string())
        )
    );
    assert!(coordinator.background_sync_is_suppressed());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn precommit_enable_failure_propagates_failed_rollback_block() {
    let (app, root) = test_app();
    let coordinator = QuotaSyncCoordinator::default();
    let settings_state = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &settings_state.lock().expect("settings")).unwrap();
    fs::create_dir(root.join(BINDING_FILE)).expect("prevent binding cleanup");
    let claim = coordinator.begin().expect("enable claim");
    assert_eq!(
        coordinator.finish_failed_reauthorization(
            &app,
            &settings_state,
            claim,
            QuotaRpcError::Transport,
        ),
        Err(QuotaRpcError::Transport)
    );
    assert!(coordinator.sync_is_blocked());
    assert!(has_local_stop_pending(&app));
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(
        !settings_state
            .lock()
            .expect("settings")
            .quota_snapshot_sync_enabled
    );
    assert_eq!(
        coordinator.runtime_snapshot(),
        (false, Some(REMOTE_CLEAR_INCOMPLETE.to_string()))
    );
    assert!(has_any_cleanup_pending_at(
        &app,
        &QuotaSyncCoordinator::default(),
        test_now()
    ));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn remote_clear_warning_is_sticky_across_invalidate_and_failed_enable() {
    let (app, root) = test_app();
    let now = test_now();
    let coordinator = QuotaSyncCoordinator::default();
    let identity = test_identity("sticky");
    coordinator.record_remote_clear_failure(&app, Some(&identity), now);
    coordinator.invalidate(Some("quota_sync_auth_required"));
    let failed_enable = coordinator.begin().expect("failed enable claim");
    coordinator.finish(failed_enable, Some("quota_sync_transport_error"));
    assert!(has_remote_clear_pending_at(&app, &coordinator, now));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn auth_failure_pauses_only_background_retry_until_explicit_sync_attempt() {
    let coordinator = QuotaSyncCoordinator::default();
    assert!(!coordinator.background_sync_is_suppressed());

    let (claim, blocked) = coordinator.begin_sync();
    assert!(!blocked);
    coordinator.finish(
        claim.expect("background attempt claim"),
        Some("quota_sync_auth_required"),
    );
    assert!(coordinator.background_sync_is_suppressed());

    // An explicit settings retry owns the next attempt and clears the
    // background-only marker before it can read the secure session.
    let (claim, blocked) = coordinator.begin_sync();
    assert!(!blocked);
    assert!(claim.is_some());
    assert!(!coordinator.background_sync_is_suppressed());
    coordinator.finish(claim.expect("explicit retry claim"), None);

    let (claim, blocked) = coordinator.begin_sync();
    assert!(!blocked);
    coordinator.finish(
        claim.expect("transport retry claim"),
        Some("quota_sync_transport_error"),
    );
    assert!(!coordinator.background_sync_is_suppressed());
}

#[test]
fn tombstones_prevent_late_enable_and_replace_commits() {
    let (app, root) = test_app();
    let coordinator = QuotaSyncCoordinator::default();
    let identity = test_identity("stale");
    let settings_state = Arc::new(Mutex::new(AppSettings {
        quota_codex_local_enabled: true,
        ..AppSettings::default()
    }));
    settings::save_settings_file(&app, &settings_state.lock().expect("settings")).unwrap();

    let enable_claim = coordinator.begin().expect("enable claim");
    let (sign_out_claim, ()) = coordinator.begin_tombstone("signed_out", || {
        clear_binding(&app);
        update_sync_setting(&app, Some(&settings_state), false).unwrap();
    });
    assert_eq!(
        coordinator.commit_reauthorized(&app, enable_claim, &identity, test_now(), || {
            save_binding(&app, &test_binding(&identity, 1))
                .map_err(|_| QuotaRpcError::InvalidResponse)?;
            enable_sync_setting_if_authorized(&app, &settings_state)?;
            Ok(())
        }),
        Err(QuotaRpcError::Superseded)
    );
    assert!(load_binding(&app).is_none());
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    coordinator
        .finish_tombstone(&app, sign_out_claim, None, false, test_now(), || {
            ((), false, false)
        })
        .expect("finish sign-out tombstone");

    let active_claim = coordinator.begin().expect("fresh enable claim");
    coordinator
        .commit_reauthorized(&app, active_claim, &identity, test_now(), || {
            save_binding(&app, &test_binding(&identity, 1))
                .map_err(|_| QuotaRpcError::InvalidResponse)?;
            enable_sync_setting_if_authorized(&app, &settings_state)?;
            Ok(())
        })
        .expect("fresh enable commit");

    let (replace_claim, blocked) = coordinator.begin_sync();
    assert!(!blocked);
    let replace_claim = replace_claim.expect("replace claim");
    let (disable_claim, ()) = coordinator.begin_tombstone("disabled", || {
        clear_binding(&app);
        update_sync_setting(&app, Some(&settings_state), false).unwrap();
    });
    assert_eq!(
        coordinator.commit_current(replace_claim, || {
            save_binding(&app, &test_binding(&identity, 2))
                .map_err(|_| QuotaRpcError::InvalidResponse)?;
            Ok(())
        }),
        Err(QuotaRpcError::Superseded)
    );
    assert!(load_binding(&app).is_none());
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    coordinator
        .finish_tombstone(&app, disable_claim, None, true, test_now(), || {
            ((), false, false)
        })
        .expect("finish disable tombstone");
    let (blocked_claim, blocked) = coordinator.begin_sync();
    assert!(blocked_claim.is_none());
    assert!(blocked);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn response_accumulator_rejects_content_past_each_hard_cap() {
    assert!(!content_length_exceeds_cap(
        Some(MAX_RPC_RESPONSE_BYTES as u64),
        MAX_RPC_RESPONSE_BYTES
    ));
    assert!(content_length_exceeds_cap(
        Some(MAX_RPC_RESPONSE_BYTES as u64 + 1),
        MAX_RPC_RESPONSE_BYTES
    ));
    assert!(!content_length_exceeds_cap(None, MAX_RPC_RESPONSE_BYTES));
    let mut success = Vec::new();
    append_bounded(
        &mut success,
        &vec![b'a'; MAX_RPC_RESPONSE_BYTES],
        MAX_RPC_RESPONSE_BYTES,
    )
    .expect("exact success cap");
    assert_eq!(success.len(), MAX_RPC_RESPONSE_BYTES);
    assert_eq!(
        append_bounded(&mut success, b"x", MAX_RPC_RESPONSE_BYTES),
        Err(BoundedReadError::TooLarge)
    );

    let mut error = Vec::new();
    append_bounded(
        &mut error,
        &vec![b'a'; MAX_ERROR_RESPONSE_BYTES - 1],
        MAX_ERROR_RESPONSE_BYTES,
    )
    .expect("first error chunk");
    append_bounded(&mut error, b"x", MAX_ERROR_RESPONSE_BYTES).expect("exact error cap");
    assert_eq!(
        append_bounded(&mut error, b"x", MAX_ERROR_RESPONSE_BYTES),
        Err(BoundedReadError::TooLarge)
    );
}
