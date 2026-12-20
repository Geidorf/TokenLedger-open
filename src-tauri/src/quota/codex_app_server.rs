//! Codex app-server 子进程：起进程、走 JSON-RPC 握手、读额度快照。
//!
//! 从 `quota/mod.rs` 搬出来的第二块（第一块是 `codex_launch`）：这里是「怎么问 codex 要额度」——
//! 协议消息、有界读行、读线程与子进程守卫、跨平台结束进程树、握手超时、错误分类与响应归一化。
//!
//! 它与额度**语义**（envelope、窗口含义、状态码）无关，只负责「把一次查询安全地做完」：
//! 超时、取消、孤儿进程、读到半行 JSON 都是这里的事。独立成模块后，改额度语义不必再翻
//! 七百行进程管理代码。

use std::collections::BTreeMap;
use std::env;
#[cfg(all(test, unix))]
use std::ffi::OsStr;
use std::io::{BufRead, BufReader, Read, Write};
#[cfg(all(test, unix))]
use std::path::Path;
#[cfg(windows)]
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::Value;

#[cfg(all(test, unix))]
use super::codex_launch::codex_launch_plan_for_candidate;
use super::codex_launch::CodexLaunchPlan;
use super::{
    sanitize_plan_type, timestamp_from_seconds, NormalizedWindow, ScanFailure,
    APP_SERVER_MAX_BUCKETS, APP_SERVER_MAX_LINE_BYTES, APP_SERVER_MAX_MESSAGES,
    APP_SERVER_MAX_WINDOWS, APP_SERVER_READER_JOIN_TIMEOUT, APP_SERVER_TERMINATION_TIMEOUT,
    CODEX_MAX_WINDOW_MINUTES,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum AppServerFailure {
    Unavailable,
    Timeout,
    AuthRequired,
    SchemaUnsupported,
}

impl AppServerFailure {
    pub(super) fn into_scan_failure(self) -> ScanFailure {
        match self {
            Self::Unavailable => ScanFailure::AppServerUnavailable,
            Self::Timeout => ScanFailure::AppServerTimeout,
            Self::AuthRequired => ScanFailure::AppServerAuthRequired,
            Self::SchemaUnsupported => ScanFailure::SourceSchemaUnsupported,
        }
    }
}

#[derive(Debug)]
pub(super) struct AppServerObservation {
    pub(super) buckets: Vec<AppServerBucket>,
}

#[derive(Debug)]
pub(super) struct AppServerBucket {
    pub(super) id: String,
    pub(super) plan_type: Option<String>,
    pub(super) primary: Option<NormalizedWindow>,
    pub(super) secondary: Option<NormalizedWindow>,
    pub(super) credits: Option<NormalizedCredits>,
}

#[derive(Clone, Debug)]
pub(super) struct NormalizedCredits {
    pub(super) remaining: Option<f64>,
    pub(super) unlimited: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RawAppServerRateLimitsResponse {
    #[serde(default)]
    pub(super) rate_limits: Option<RawAppServerBucket>,
    #[serde(default)]
    pub(super) rate_limits_by_limit_id: Option<BTreeMap<String, RawAppServerBucket>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RawAppServerBucket {
    #[serde(default)]
    pub(super) plan_type: Option<String>,
    #[serde(default)]
    pub(super) primary: Option<RawAppServerWindow>,
    #[serde(default)]
    pub(super) secondary: Option<RawAppServerWindow>,
    #[serde(default)]
    pub(super) credits: Option<RawAppServerCredits>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RawAppServerWindow {
    pub(super) used_percent: f64,
    #[serde(default)]
    pub(super) window_duration_mins: Option<i64>,
    #[serde(default)]
    pub(super) resets_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RawAppServerCredits {
    #[serde(default)]
    pub(super) balance: Option<String>,
    pub(super) has_credits: bool,
    pub(super) unlimited: bool,
}

pub(super) fn app_server_initialize_message() -> Value {
    serde_json::json!({
        "id": 1,
        "method": "initialize",
        "params": {
            "clientInfo": {
                "name": "tokenledger",
                "title": "TokenLedger",
                "version": env!("CARGO_PKG_VERSION")
            },
            "capabilities": {}
        }
    })
}

pub(super) fn app_server_initialized_message() -> Value {
    serde_json::json!({ "method": "initialized" })
}

pub(super) fn app_server_rate_limits_message() -> Value {
    serde_json::json!({
        "id": 2,
        "method": "account/rateLimits/read",
        "params": null
    })
}

pub(super) fn write_protocol_message(
    stdin: &mut impl Write,
    message: &Value,
) -> Result<(), AppServerFailure> {
    serde_json::to_writer(&mut *stdin, message).map_err(|_| AppServerFailure::Unavailable)?;
    stdin
        .write_all(b"\n")
        .and_then(|_| stdin.flush())
        .map_err(|_| AppServerFailure::Unavailable)
}

pub(super) fn read_bounded_line(
    reader: &mut impl BufRead,
) -> Result<Option<Vec<u8>>, AppServerFailure> {
    let mut line = Vec::new();
    loop {
        let buffer = reader
            .fill_buf()
            .map_err(|_| AppServerFailure::Unavailable)?;
        if buffer.is_empty() {
            return if line.is_empty() {
                Ok(None)
            } else {
                Ok(Some(line))
            };
        }
        let newline = buffer.iter().position(|byte| *byte == b'\n');
        let take = newline.map_or(buffer.len(), |index| index + 1);
        if line
            .len()
            .checked_add(take)
            .is_none_or(|length| length > APP_SERVER_MAX_LINE_BYTES)
        {
            return Err(AppServerFailure::SchemaUnsupported);
        }
        line.extend_from_slice(&buffer[..take]);
        reader.consume(take);
        if newline.is_some() {
            while matches!(line.last(), Some(b'\n' | b'\r')) {
                line.pop();
            }
            return Ok(Some(line));
        }
    }
}

pub(super) struct AppServerReader {
    pub(super) messages: Option<Receiver<Result<Value, AppServerFailure>>>,
    pub(super) completed: Receiver<()>,
    pub(super) handle: Option<thread::JoinHandle<()>>,
}

impl AppServerReader {
    fn messages(&self) -> Result<&Receiver<Result<Value, AppServerFailure>>, AppServerFailure> {
        self.messages.as_ref().ok_or(AppServerFailure::Unavailable)
    }

    pub(super) fn shutdown(&mut self, timeout: Duration) {
        if self.handle.is_none() {
            self.messages.take();
            return;
        }
        self.messages.take();
        let completed = self.completed.recv_timeout(timeout);
        if matches!(
            completed,
            Ok(()) | Err(mpsc::RecvTimeoutError::Disconnected)
        ) {
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        } else {
            // A descendant may have escaped the process tree while retaining
            // stdout. Detach rather than block the Tauri command forever.
            self.handle.take();
        }
    }
}

impl Drop for AppServerReader {
    fn drop(&mut self) {
        self.shutdown(APP_SERVER_READER_JOIN_TIMEOUT);
    }
}

pub(super) fn spawn_app_server_reader(stdout: impl Read + Send + 'static) -> AppServerReader {
    let (sender, receiver) = mpsc::sync_channel(8);
    let (completed_sender, completed) = mpsc::channel();
    let handle = thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let message = match read_bounded_line(&mut reader) {
                Ok(Some(line)) if !line.is_empty() => serde_json::from_slice::<Value>(&line)
                    .map_err(|_| AppServerFailure::SchemaUnsupported),
                Ok(Some(_)) => continue,
                Ok(None) => break,
                Err(error) => Err(error),
            };
            if sender.send(message).is_err() {
                break;
            }
        }
        let _ = completed_sender.send(());
    });
    AppServerReader {
        messages: Some(receiver),
        completed,
        handle: Some(handle),
    }
}

pub(super) fn wait_for_app_server_response(
    receiver: &Receiver<Result<Value, AppServerFailure>>,
    request_id: u64,
    deadline: Instant,
) -> Result<Value, AppServerFailure> {
    for _ in 0..APP_SERVER_MAX_MESSAGES {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or(AppServerFailure::Timeout)?;
        let message = receiver
            .recv_timeout(remaining)
            .map_err(|error| match error {
                mpsc::RecvTimeoutError::Timeout => AppServerFailure::Timeout,
                mpsc::RecvTimeoutError::Disconnected => AppServerFailure::Unavailable,
            })??;
        if message.get("id").and_then(Value::as_u64) != Some(request_id) {
            continue;
        }
        if let Some(error) = message.get("error") {
            return Err(classify_app_server_error(request_id, error));
        }
        return message
            .get("result")
            .cloned()
            .ok_or(AppServerFailure::SchemaUnsupported);
    }
    Err(AppServerFailure::SchemaUnsupported)
}

pub(super) fn classify_app_server_error(request_id: u64, error: &Value) -> AppServerFailure {
    if !error.is_object() {
        return AppServerFailure::SchemaUnsupported;
    }
    if request_id == 2 && app_server_error_is_known_auth(error) {
        AppServerFailure::AuthRequired
    } else {
        // Do not inspect or forward free-form server messages. Overload,
        // upstream failure, and unknown protocol errors are not evidence that
        // the user's local Codex authentication was revoked.
        AppServerFailure::Unavailable
    }
}

pub(super) fn app_server_error_is_known_auth(error: &Value) -> bool {
    if error.get("code").and_then(Value::as_i64) == Some(401) {
        return true;
    }
    let Some(data) = error.get("data") else {
        return false;
    };
    if known_app_server_auth_marker(data) {
        return true;
    }
    let Some(data) = data.as_object() else {
        return false;
    };
    ["code", "reason", "type", "kind"]
        .iter()
        .filter_map(|field| data.get(*field))
        .any(known_app_server_auth_marker)
        || data
            .get("error")
            .and_then(Value::as_object)
            .is_some_and(|nested| {
                ["code", "reason", "type", "kind"]
                    .iter()
                    .filter_map(|field| nested.get(*field))
                    .any(known_app_server_auth_marker)
            })
}

pub(super) fn known_app_server_auth_marker(value: &Value) -> bool {
    matches!(
        value.as_str(),
        Some(
            "auth_required"
                | "authentication_required"
                | "login_required"
                | "not_authenticated"
                | "not_logged_in"
                | "unauthorized"
        )
    )
}

pub(super) struct ChildGuard {
    pub(super) child: Option<Child>,
    pub(super) tree_id: u32,
}

impl ChildGuard {
    fn new(child: Child) -> Self {
        let tree_id = child.id();
        Self {
            child: Some(child),
            tree_id,
        }
    }

    fn child_mut(&mut self) -> Result<&mut Child, AppServerFailure> {
        self.child.as_mut().ok_or(AppServerFailure::Unavailable)
    }

    fn terminate(&mut self) {
        if let Some(mut child) = self.child.take() {
            terminate_process_tree(self.tree_id);
            let _ = child.kill();
            if !wait_for_child_exit(&mut child, APP_SERVER_TERMINATION_TIMEOUT) {
                let _ = child.kill();
                let _ = child.try_wait();
            }
        }
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        self.terminate();
    }
}

pub(super) fn configure_app_server_command(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
}

pub(super) fn wait_for_child_exit(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now().checked_add(timeout);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Err(_) => return false,
            Ok(None) => {}
        }
        if deadline.is_none_or(|deadline| Instant::now() >= deadline) {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
}

#[cfg(unix)]
pub(super) fn terminate_process_tree(tree_id: u32) {
    const SIGKILL: i32 = 9;
    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }

    if let Ok(process_group) = i32::try_from(tree_id) {
        // process_group(0) makes the wrapper PID the new group ID, so a
        // negative PID targets the wrapper and every descendant that inherited
        // the group, including npm/node launch shims.
        let _ = unsafe { kill(-process_group, SIGKILL) };
    }
}

#[cfg(windows)]
pub(super) fn terminate_process_tree(tree_id: u32) {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let Some(system_root) = env::var_os("SystemRoot") else {
        return;
    };
    let system_root = PathBuf::from(system_root);
    if !system_root.is_absolute() {
        return;
    }
    let taskkill = system_root.join("System32").join("taskkill.exe");
    if !taskkill.is_file() {
        return;
    }
    let process_id = tree_id.to_string();
    let mut command = Command::new(taskkill);
    command
        .args(["/PID", process_id.as_str(), "/T", "/F"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    let Ok(mut taskkill) = command.spawn() else {
        return;
    };
    if !wait_for_child_exit(&mut taskkill, APP_SERVER_TERMINATION_TIMEOUT) {
        let _ = taskkill.kill();
        let _ = taskkill.try_wait();
    }
}

// Only `#[cfg(unix)]` tests call this (Unix shell-script fake app-servers);
// see the note on `resolve_codex_launch_plan_from` above (T10.203).
#[cfg(all(test, unix))]
pub(super) fn query_codex_app_server(
    executable: &OsStr,
    timeout: Duration,
) -> Result<AppServerObservation, AppServerFailure> {
    let plan =
        codex_launch_plan_for_candidate(Path::new(executable), env::var_os("PATH").as_deref())
            .ok_or(AppServerFailure::Unavailable)?;
    query_codex_app_server_with_plan(&plan, timeout)
}

pub(super) fn query_codex_app_server_with_plan(
    plan: &CodexLaunchPlan,
    timeout: Duration,
) -> Result<AppServerObservation, AppServerFailure> {
    let mut command = Command::new(&plan.program);
    command
        .args(&plan.prefix_args)
        .args(["app-server", "--stdio"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env("PATH", &plan.child_path);
    configure_app_server_command(&mut command);
    let child = command.spawn().map_err(|_| AppServerFailure::Unavailable)?;
    let mut child = ChildGuard::new(child);
    let stdout = child
        .child_mut()?
        .stdout
        .take()
        .ok_or(AppServerFailure::Unavailable)?;
    let mut stdin = child
        .child_mut()?
        .stdin
        .take()
        .ok_or(AppServerFailure::Unavailable)?;
    let mut reader = spawn_app_server_reader(stdout);
    let deadline = Instant::now()
        .checked_add(timeout)
        .ok_or(AppServerFailure::Timeout)?;

    let result = (|| {
        write_protocol_message(&mut stdin, &app_server_initialize_message())?;
        let _ = wait_for_app_server_response(reader.messages()?, 1, deadline)?;
        write_protocol_message(&mut stdin, &app_server_initialized_message())?;
        write_protocol_message(&mut stdin, &app_server_rate_limits_message())?;
        wait_for_app_server_response(reader.messages()?, 2, deadline)
    })();

    drop(stdin);
    child.terminate();
    reader.shutdown(APP_SERVER_READER_JOIN_TIMEOUT);
    parse_app_server_observation(result?)
}

pub(super) fn query_codex_app_server_from_candidates(
    plans: Vec<CodexLaunchPlan>,
    timeout: Duration,
) -> Result<AppServerObservation, AppServerFailure> {
    let deadline = Instant::now()
        .checked_add(timeout)
        .ok_or(AppServerFailure::Timeout)?;
    let mut best_failure = AppServerFailure::Unavailable;

    for plan in plans {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            break;
        };
        if remaining.is_zero() {
            break;
        }
        match query_codex_app_server_with_plan(&plan, remaining) {
            Ok(observation) => return Ok(observation),
            Err(AppServerFailure::AuthRequired) => return Err(AppServerFailure::AuthRequired),
            Err(AppServerFailure::Timeout) => best_failure = AppServerFailure::Timeout,
            Err(AppServerFailure::SchemaUnsupported)
                if best_failure == AppServerFailure::Unavailable =>
            {
                best_failure = AppServerFailure::SchemaUnsupported;
            }
            Err(AppServerFailure::SchemaUnsupported | AppServerFailure::Unavailable) => {}
        }
    }

    Err(best_failure)
}

pub(super) fn parse_app_server_observation(
    result: Value,
) -> Result<AppServerObservation, AppServerFailure> {
    let raw: RawAppServerRateLimitsResponse =
        serde_json::from_value(result).map_err(|_| AppServerFailure::SchemaUnsupported)?;
    let mut buckets = Vec::new();

    if let Some(by_limit_id) = raw
        .rate_limits_by_limit_id
        .filter(|buckets| !buckets.is_empty())
    {
        if by_limit_id.len() > APP_SERVER_MAX_BUCKETS {
            return Err(AppServerFailure::SchemaUnsupported);
        }
        for (id, bucket) in by_limit_id {
            if let Some(bucket) = normalize_app_server_bucket(&id, bucket) {
                buckets.push(bucket);
            }
        }
    } else if let Some(bucket) = raw.rate_limits {
        if let Some(bucket) = normalize_app_server_bucket("default", bucket) {
            buckets.push(bucket);
        }
    }

    if buckets.is_empty() {
        return Err(AppServerFailure::SchemaUnsupported);
    }
    let window_count = buckets.iter().try_fold(0usize, |count, bucket| {
        count.checked_add(
            usize::from(bucket.primary.is_some())
                + usize::from(bucket.secondary.is_some())
                + usize::from(bucket.credits.is_some()),
        )
    });
    if window_count.is_none_or(|count| count > APP_SERVER_MAX_WINDOWS) {
        return Err(AppServerFailure::SchemaUnsupported);
    }
    Ok(AppServerObservation { buckets })
}

pub(super) fn normalize_app_server_bucket(
    id: &str,
    raw: RawAppServerBucket,
) -> Option<AppServerBucket> {
    let id = sanitize_stable_id(id)?;
    let primary = raw.primary.as_ref().and_then(normalize_app_server_window);
    let secondary = raw.secondary.as_ref().and_then(normalize_app_server_window);
    let credits = raw.credits.as_ref().and_then(normalize_app_server_credits);
    if primary.is_none() && secondary.is_none() && credits.is_none() {
        return None;
    }
    Some(AppServerBucket {
        id,
        plan_type: sanitize_plan_type(raw.plan_type.as_deref()),
        primary,
        secondary,
        credits,
    })
}

pub(super) fn normalize_app_server_window(raw: &RawAppServerWindow) -> Option<NormalizedWindow> {
    if !raw.used_percent.is_finite() || !(0.0..=100.0).contains(&raw.used_percent) {
        return None;
    }
    Some(NormalizedWindow {
        used_percent: raw.used_percent,
        window_minutes: raw
            .window_duration_mins
            .and_then(|minutes| u64::try_from(minutes).ok())
            .filter(|minutes| (1..=CODEX_MAX_WINDOW_MINUTES).contains(minutes)),
        resets_at: raw.resets_at.and_then(timestamp_from_seconds),
    })
}

pub(super) fn normalize_app_server_credits(raw: &RawAppServerCredits) -> Option<NormalizedCredits> {
    let remaining = raw.balance.as_deref().and_then(|balance| {
        let balance = balance.parse::<f64>().ok()?;
        (balance.is_finite() && balance >= 0.0).then_some(balance)
    });
    if !raw.has_credits && !raw.unlimited && remaining.is_none() {
        return None;
    }
    Some(NormalizedCredits {
        remaining,
        unlimited: raw.unlimited,
    })
}

pub(super) fn sanitize_stable_id(value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty()
        || value.len() > 64
        || !value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-_.".contains(character))
    {
        return None;
    }
    Some(value.to_string())
}
