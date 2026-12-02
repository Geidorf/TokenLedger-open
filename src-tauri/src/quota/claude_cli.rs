//! 找到 Claude CLI 并把它跑起来，拿到原始输出。
//!
//! 从 `claude.rs` 切出。这里是**与操作系统打交道的那一半**：候选路径（PATH、桌面端自带、
//! Windows 的 `\?\` 前缀）、版本排序（同目录多个版本取新的）、PTY 启动与超时、探针目录。
//!
//! 另一半（`claude.rs`）只做「给定一段文本，解析出额度窗口」——纯函数。分开的理由：
//! 这一半的错误表现是「找不到 / 起不来 / 卡住」，那一半的错误表现是「读出来的数不对」，
//! 排查路径完全不同。

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering as AtomicOrdering;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use chrono::Utc;
use portable_pty::{native_pty_system, CommandBuilder as PtyCommandBuilder, PtySize};
use serde_json::Value;

use super::claude::{
    classify_claude_cli_output, claude_cli_plain_text, parse_claude_cli_usage, ClaudeNativeFailure,
};
#[cfg(all(test, unix))]
use super::CLAUDE_NATIVE_CLI_TIMEOUT;
use super::{
    atomic_replace, canonical_executable, ATOMIC_FILE_COUNTER, CLAUDE_NATIVE_ATTEMPT_TIMEOUT,
    CLAUDE_NATIVE_CLI_SETTLE, CLAUDE_NATIVE_MAX_OUTPUT_BYTES, CLAUDE_NATIVE_STARTUP_GRACE,
    CLAUDE_PROBE_SETTINGS_MAX_BYTES,
};

/// `fs::canonicalize` 在 Windows 上返回扩展长度路径前缀，展示前去掉。
pub(super) const WINDOWS_EXTENDED_PATH_PREFIX: &str = r"\\?\";

/// 设置页要显示「探针实际会用哪些 CLI」，否则用户看到失败也无从判断是没找到
/// CLI 还是找到了但读不出来。
pub(crate) fn claude_cli_candidate_paths() -> Vec<String> {
    resolve_claude_cli_executables()
        .into_iter()
        // Windows 的 canonicalize 会带上 UNC 扩展长度前缀，直接显示给用户很难读。
        .map(|path| {
            let text = path.to_string_lossy().to_string();
            match text.strip_prefix(WINDOWS_EXTENDED_PATH_PREFIX) {
                Some(trimmed) => trimmed.to_string(),
                None => text,
            }
        })
        .collect()
}

pub(super) fn resolve_claude_cli_executables() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(home) = dirs::home_dir() {
        candidates.extend(claude_desktop_cli_candidates(&home));
        #[cfg(not(windows))]
        candidates.extend([
            home.join(".local/bin/claude"),
            home.join(".claude/local/claude"),
        ]);
        #[cfg(windows)]
        candidates.extend([
            home.join(".local/bin/claude.exe"),
            home.join(".local/bin/claude.cmd"),
            home.join(".claude/local/claude.exe"),
            home.join(".claude/local/claude.cmd"),
        ]);
    }
    if let Some(search_path) = env::var_os("PATH") {
        // Windows 上 npm 安装的 Claude Code 只生成 `claude`（sh 脚本）、
        // `claude.cmd` 和 `claude.ps1`，**没有 `claude.exe`**。此前这里只找
        // `claude.exe`，等于把用户 PATH 里那个真正在用的 CLI 整个跳过，只能
        // 落到桌面版内置的旧版本上，`/usage` 输出对不上就报 response_invalid。
        //
        // 顺序即优先级：原生可执行文件不需要再套一层 shell，放最前；.cmd 次之；
        // .ps1 最后（要绕过执行策略，代价最大）。
        let executables: &[&str] = if cfg!(windows) {
            &["claude.exe", "claude.cmd", "claude.bat", "claude.ps1"]
        } else {
            &["claude"]
        };
        for executable in executables {
            candidates.extend(
                env::split_paths(&search_path)
                    .filter(|directory| directory.is_absolute())
                    .map(|directory| directory.join(executable)),
            );
        }
    }
    #[cfg(not(windows))]
    candidates.extend([
        PathBuf::from("/opt/homebrew/bin/claude"),
        PathBuf::from("/usr/local/bin/claude"),
    ]);
    let mut resolved = Vec::new();
    for candidate in candidates {
        let Some(candidate) = canonical_executable(&candidate) else {
            continue;
        };
        if !resolved.contains(&candidate) {
            resolved.push(candidate);
        }
    }
    resolved
}

pub(super) fn claude_desktop_cli_candidates(home: &Path) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    #[cfg(windows)]
    let _ = home;
    #[cfg(target_os = "macos")]
    roots.extend([
        home.join("Library/Application Support/Claude/claude-code"),
        home.join("Library/Application Support/Claude-3p/claude-code"),
    ]);
    #[cfg(windows)]
    {
        if let Some(app_data) = env::var_os("APPDATA").map(PathBuf::from) {
            roots.extend([
                app_data.join("Claude/claude-code"),
                app_data.join("Claude-3p/claude-code"),
            ]);
        }
        if let Some(local_app_data) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            roots.extend([
                local_app_data.join("Claude/claude-code"),
                local_app_data.join("Claude-3p/claude-code"),
                local_app_data
                    .join("Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/claude-code"),
                local_app_data
                    .join("Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude-3p/claude-code"),
            ]);
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    roots.extend([
        home.join(".config/Claude/claude-code"),
        home.join(".config/Claude-3p/claude-code"),
    ]);

    let mut versioned = Vec::new();
    for root in roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.take(64).flatten() {
            let name = entry.file_name();
            let key = claude_cli_version_key(&name);
            let base = entry.path();
            #[cfg(target_os = "macos")]
            let candidate = base.join("claude.app/Contents/MacOS/claude");
            #[cfg(windows)]
            let candidate = base.join("claude.exe");
            #[cfg(not(any(target_os = "macos", windows)))]
            let candidate = base.join("claude");
            versioned.push((key, candidate));
        }
    }
    versioned.sort_by_key(|item| std::cmp::Reverse(item.0));
    versioned
        .into_iter()
        .map(|(_, candidate)| candidate)
        .collect()
}

pub(super) fn claude_cli_version_key(name: &OsStr) -> [u64; 4] {
    let mut key = [0_u64; 4];
    if let Some(name) = name.to_str() {
        for (index, value) in name
            .split(|character: char| !character.is_ascii_digit())
            .filter(|value| !value.is_empty())
            .take(4)
            .enumerate()
        {
            key[index] = value.parse().unwrap_or_default();
        }
    }
    key
}

// Only `#[cfg(unix)]` tests call this (Unix shell-script fake Claude CLI);
// see the note on `resolve_codex_launch_plan_from` above (T10.203).
#[cfg(all(test, unix))]
pub(super) fn capture_claude_cli_usage(
    program: &Path,
    app_data_dir: &Path,
) -> Result<Vec<u8>, ClaudeNativeFailure> {
    capture_claude_cli_usage_with_timeout(program, app_data_dir, CLAUDE_NATIVE_CLI_TIMEOUT)
}

pub(super) fn capture_claude_cli_usage_from_candidates(
    candidates: &[PathBuf],
    app_data_dir: &Path,
    total_timeout: Duration,
) -> Result<Vec<u8>, ClaudeNativeFailure> {
    capture_claude_cli_usage_from_candidates_with(candidates, total_timeout, |program, timeout| {
        capture_claude_cli_usage_with_timeout(program, app_data_dir, timeout)
    })
}

pub(super) fn capture_claude_cli_usage_from_candidates_with<F>(
    candidates: &[PathBuf],
    total_timeout: Duration,
    mut capture: F,
) -> Result<Vec<u8>, ClaudeNativeFailure>
where
    F: FnMut(&Path, Duration) -> Result<Vec<u8>, ClaudeNativeFailure>,
{
    if candidates.is_empty() {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }
    let deadline = Instant::now()
        .checked_add(total_timeout)
        .ok_or(ClaudeNativeFailure::Timeout)?;
    let mut best_failure = ClaudeNativeFailure::CliUnavailable;
    let mut retry_candidates = Vec::new();

    for candidate in candidates {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            return Err(prefer_claude_native_failure(
                best_failure,
                ClaudeNativeFailure::Timeout,
            ));
        };
        match capture(candidate, remaining.min(CLAUDE_NATIVE_ATTEMPT_TIMEOUT)) {
            Ok(output) => return Ok(output),
            Err(failure) => {
                best_failure = prefer_claude_native_failure(best_failure, failure);
                if matches!(
                    failure,
                    ClaudeNativeFailure::Timeout
                        | ClaudeNativeFailure::UsageUnavailable
                        | ClaudeNativeFailure::ResponseInvalid
                ) {
                    retry_candidates.push(candidate);
                }
            }
        }
    }

    // CodexBar retries a startup-looking or unavailable capture from a fresh
    // session. Do the same only after every distinct local Claude candidate
    // has had one chance, and keep the entire recovery sequence time-bounded.
    for candidate in retry_candidates {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            break;
        };
        if remaining.is_zero() {
            break;
        }
        match capture(candidate, remaining.min(CLAUDE_NATIVE_ATTEMPT_TIMEOUT)) {
            Ok(output) => return Ok(output),
            Err(failure) => {
                best_failure = prefer_claude_native_failure(best_failure, failure);
            }
        }
    }

    Err(best_failure)
}

pub(super) fn prefer_claude_native_failure(
    current: ClaudeNativeFailure,
    candidate: ClaudeNativeFailure,
) -> ClaudeNativeFailure {
    fn priority(failure: ClaudeNativeFailure) -> u8 {
        match failure {
            ClaudeNativeFailure::UsageUnavailable => 6,
            ClaudeNativeFailure::AuthorizationRequired => 5,
            ClaudeNativeFailure::SubscriptionUnavailable => 4,
            ClaudeNativeFailure::Timeout => 3,
            ClaudeNativeFailure::ResponseInvalid => 2,
            ClaudeNativeFailure::CliUnavailable => 1,
        }
    }
    if priority(candidate) > priority(current) {
        candidate
    } else {
        current
    }
}

pub(super) fn prepare_claude_probe_directory(
    app_data_dir: &Path,
) -> Result<PathBuf, ClaudeNativeFailure> {
    let probe_dir = app_data_dir.join("ClaudeProbe");
    fs::create_dir_all(&probe_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    let probe_metadata =
        fs::symlink_metadata(&probe_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    if probe_metadata.file_type().is_symlink() || !probe_metadata.is_dir() {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }
    let claude_dir = probe_dir.join(".claude");
    fs::create_dir_all(&claude_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    let claude_metadata =
        fs::symlink_metadata(&claude_dir).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    if claude_metadata.file_type().is_symlink() || !claude_metadata.is_dir() {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }
    let settings_path = claude_dir.join("settings.local.json");
    let mut settings = serde_json::Map::new();
    if let Ok(metadata) = fs::symlink_metadata(&settings_path) {
        if metadata.file_type().is_symlink()
            || !metadata.is_file()
            || metadata.len() > CLAUDE_PROBE_SETTINGS_MAX_BYTES as u64
        {
            return Err(ClaudeNativeFailure::CliUnavailable);
        }
        let bytes = fs::read(&settings_path).map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
        if let Ok(Value::Object(existing)) = serde_json::from_slice::<Value>(&bytes) {
            settings = existing;
        }
    }
    settings.insert(
        "disableDeepLinkRegistration".to_string(),
        Value::String("disable".to_string()),
    );
    let bytes = serde_json::to_vec_pretty(&Value::Object(settings))
        .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    if bytes.len() > CLAUDE_PROBE_SETTINGS_MAX_BYTES {
        return Err(ClaudeNativeFailure::CliUnavailable);
    }

    let temp_path = claude_dir.join(format!(
        ".settings.local.json.tmp.{}.{}",
        std::process::id(),
        ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed)
    ));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let write_result = (|| {
        let mut file = options
            .open(&temp_path)
            .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
        drop(file);
        atomic_replace(&temp_path, &settings_path).map_err(|_| ClaudeNativeFailure::CliUnavailable)
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    write_result?;
    Ok(probe_dir)
}

/// Windows 批处理与 PowerShell 脚本不能直接 `CreateProcess`，必须由对应解释器
/// 调起；原生可执行文件则直接执行，不额外套一层 shell。
///
/// 拆成独立函数是为了能在不真正拉起 CLI 的情况下对参数拼装做断言——真机探针
/// 本身依赖已登录的 Claude 订阅，进不了常规门禁。
pub(super) fn claude_pty_launch(program: &Path) -> (PathBuf, Vec<OsString>) {
    #[cfg(windows)]
    {
        let extension = program
            .extension()
            .map(|value| value.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        match extension.as_str() {
            "cmd" | "bat" => {
                let shell = env::var_os("COMSPEC")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("cmd.exe"));
                return (shell, vec![OsString::from("/c"), program.into()]);
            }
            "ps1" => {
                return (
                    PathBuf::from("powershell.exe"),
                    vec![
                        OsString::from("-NoProfile"),
                        OsString::from("-ExecutionPolicy"),
                        OsString::from("Bypass"),
                        OsString::from("-File"),
                        program.into(),
                    ],
                );
            }
            _ => {}
        }
    }
    (program.to_path_buf(), Vec::new())
}

pub(super) fn claude_pty_command(program: &Path) -> PtyCommandBuilder {
    let (executable, prefix_args) = claude_pty_launch(program);
    let mut command = PtyCommandBuilder::new(executable);
    for argument in prefix_args {
        command.arg(argument);
    }
    command
}

pub(super) fn capture_claude_cli_usage_with_timeout(
    program: &Path,
    app_data_dir: &Path,
    timeout: Duration,
) -> Result<Vec<u8>, ClaudeNativeFailure> {
    let probe_dir = prepare_claude_probe_directory(app_data_dir)?;

    let pty = native_pty_system()
        .openpty(PtySize {
            rows: 40,
            cols: 120,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    let mut command = claude_pty_command(program);
    command.args(["--allowed-tools", ""]);
    command.cwd(probe_dir.as_os_str());
    command.env("TERM", "xterm-256color");
    command.env("NO_COLOR", "1");
    command.env("DISABLE_AUTOUPDATER", "1");
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("ANTHROPIC_") {
            command.env_remove(key);
        }
    }
    let mut child = pty
        .slave
        .spawn_command(command)
        .map_err(|_| ClaudeNativeFailure::CliUnavailable)?;
    drop(pty.slave);

    // From here on the child is live: every failure must fall through to the
    // kill/wait/join cleanup below instead of returning early, or the spawned
    // CLI leaks as an orphan (broken-pipe writes are the common trigger).
    let mut reader = match pty.master.try_clone_reader() {
        Ok(reader) => reader,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ClaudeNativeFailure::CliUnavailable);
        }
    };
    let mut writer = match pty.master.take_writer() {
        Ok(writer) => writer,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ClaudeNativeFailure::CliUnavailable);
        }
    };
    let (sender, receiver) = mpsc::channel();
    let reader_handle = thread::spawn(move || {
        let mut buffer = [0_u8; 4096];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) if sender.send(buffer[..read].to_vec()).is_err() => break,
                Ok(_) => {}
                Err(_) => break,
            }
        }
    });

    let deadline = Instant::now().checked_add(timeout);
    let mut output = Vec::new();
    let launched_at = Instant::now();
    let mut trust_handled = false;
    let mut usage_sent = false;
    let mut last_enter = Instant::now();
    let mut parsed_at = None;
    let result = match deadline {
        None => Err(ClaudeNativeFailure::Timeout),
        Some(deadline) => loop {
            let remaining = match deadline.checked_duration_since(Instant::now()) {
                Some(remaining) => remaining.min(Duration::from_millis(100)),
                None => break Err(ClaudeNativeFailure::Timeout),
            };
            match receiver.recv_timeout(remaining) {
                Ok(chunk) => {
                    if output
                        .len()
                        .checked_add(chunk.len())
                        .is_none_or(|length| length > CLAUDE_NATIVE_MAX_OUTPUT_BYTES)
                    {
                        break Err(ClaudeNativeFailure::ResponseInvalid);
                    }
                    output.extend_from_slice(&chunk);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    if parse_claude_cli_usage(&output, Utc::now()).is_ok() {
                        break Ok(output);
                    }
                    break Err(classify_claude_cli_output(&output));
                }
            }

            let plain = claude_cli_plain_text(&output);
            let lower = plain.to_ascii_lowercase();
            if !trust_handled
                && (lower.contains("quick safety check")
                    || lower.contains("is this a project you created")
                    || lower.contains("yes, i trust this folder"))
            {
                if writer
                    .write_all(b"1\r")
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break Err(ClaudeNativeFailure::CliUnavailable);
                }
                trust_handled = true;
                continue;
            }
            if !usage_sent
                && (lower.contains("welcome back")
                    || lower.contains("claude quota waiting")
                    || lower.contains("tips for getting started")
                    || launched_at.elapsed() >= CLAUDE_NATIVE_STARTUP_GRACE)
            {
                if writer
                    .write_all(b"/usage\r")
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break Err(ClaudeNativeFailure::CliUnavailable);
                }
                usage_sent = true;
                last_enter = Instant::now();
                continue;
            }
            if lower.contains("failed to load usage data")
                || lower.contains("currently using your subscription")
                || lower.contains("token expired")
                || lower.contains("please run") && lower.contains("login")
            {
                break Err(classify_claude_cli_output(&output));
            }
            if parse_claude_cli_usage(&output, Utc::now()).is_ok() {
                let first_parsed = parsed_at.get_or_insert_with(Instant::now);
                if first_parsed.elapsed() >= CLAUDE_NATIVE_CLI_SETTLE {
                    break Ok(output);
                }
            } else if usage_sent && last_enter.elapsed() >= Duration::from_millis(800) {
                if writer
                    .write_all(b"\r")
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break Err(ClaudeNativeFailure::CliUnavailable);
                }
                last_enter = Instant::now();
            }
            match child.try_wait() {
                Ok(Some(_)) => break Err(classify_claude_cli_output(&output)),
                Ok(None) => {}
                Err(_) => break Err(ClaudeNativeFailure::CliUnavailable),
            }
        },
    };

    let _ = child.kill();
    let _ = child.wait();
    drop(writer);
    drop(pty.master);
    let _ = reader_handle.join();
    result
}
