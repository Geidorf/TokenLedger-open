//! Codex 本地会话扫描：读 `sessions/**/*.jsonl` 的有界尾巴，取出最新的 `rate_limits` 事件。
//!
//! 从 `quota/mod.rs` 搬出的第五块。这是本项目「不碰私有接口」原则的落点：Codex 把用量写在
//! 自己的会话文件里，我们只在用户开启本地额度读取时，读取**有界尾部**、做字节级预筛
//! （`contains_bytes` 先找 `rate_limits` 再反序列化），只保留归一化后的窗口数字，
//! 从不返回或记录会话路径、原始 JSON、提示词、响应或凭据。
//!
//! 安全约束集中在这里，也是它该独立成模块的理由：
//!
//! - 目录与文件身份校验（拒绝符号链接、拒绝 `nlink > 1`、读前读后 `same_object_identity`）；
//! - 每条记录的字节上限、文件数与深度上限；
//! - 时间戳与窗口数值的合理性校验（不接受未来时钟、不接受超长窗口）。

use std::cmp::{min, Ordering};
use std::collections::BinaryHeap;
use std::fs::{self, File, Metadata};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer};
use serde_json::Value;

use super::codex_app_server::NormalizedCredits;
use super::{
    same_object_identity, ScanLimits, CODEX_MAX_RESET_SECONDS, CODEX_MAX_WINDOW_MINUTES,
    MAX_FUTURE_CLOCK_SKEW_SECONDS,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ScanFailure {
    AppServerUnavailable,
    AppServerTimeout,
    AppServerAuthRequired,
    SourceNotFound,
    PermissionDenied,
    SourceSchemaUnsupported,
    SourceScanTruncated,
    SourceTemporarilyUnavailable,
    ProviderWorkerFailed,
}

impl ScanFailure {
    pub(super) fn reason_code(&self) -> &'static str {
        match self {
            Self::AppServerUnavailable => "app_server_unavailable",
            Self::AppServerTimeout => "app_server_timeout",
            Self::AppServerAuthRequired => "app_server_auth_required",
            Self::SourceNotFound => "source_not_found",
            Self::PermissionDenied => "permission_denied",
            Self::SourceSchemaUnsupported => "source_schema_unsupported",
            Self::SourceScanTruncated => "source_scan_truncated",
            Self::SourceTemporarilyUnavailable => "source_temporarily_unavailable",
            Self::ProviderWorkerFailed => "provider_worker_failed",
        }
    }
}

pub(super) fn root_io_failure(error: &io::Error) -> ScanFailure {
    if error.kind() == io::ErrorKind::PermissionDenied {
        ScanFailure::PermissionDenied
    } else {
        ScanFailure::SourceNotFound
    }
}

pub(super) fn runtime_io_failure(error: &io::Error) -> ScanFailure {
    if error.kind() == io::ErrorKind::PermissionDenied {
        ScanFailure::PermissionDenied
    } else {
        ScanFailure::SourceTemporarilyUnavailable
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct FileIdentity {
    pub(super) length: u64,
    pub(super) modified: SystemTime,
    #[cfg(unix)]
    pub(super) device: u64,
    #[cfg(unix)]
    pub(super) inode: u64,
}

impl FileIdentity {
    fn from_metadata(metadata: &Metadata) -> Self {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;

        Self {
            length: metadata.len(),
            modified: metadata.modified().unwrap_or(UNIX_EPOCH),
            #[cfg(unix)]
            device: metadata.dev(),
            #[cfg(unix)]
            inode: metadata.ino(),
        }
    }
}

#[derive(Debug, Eq, PartialEq)]
pub(super) struct SessionFile {
    pub(super) path: PathBuf,
    pub(super) canonical_path: PathBuf,
    pub(super) identity: FileIdentity,
    pub(super) modified: SystemTime,
}

impl Ord for SessionFile {
    fn cmp(&self, other: &Self) -> Ordering {
        // Reverse the desired newest-first ordering so BinaryHeap::pop removes
        // the oldest retained candidate when the bounded heap overflows.
        other
            .modified
            .cmp(&self.modified)
            .then_with(|| other.canonical_path.cmp(&self.canonical_path))
    }
}

impl PartialOrd for SessionFile {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Eq, PartialEq)]
pub(super) struct DirectoryCandidate {
    pub(super) path: PathBuf,
    pub(super) depth: usize,
    pub(super) modified: SystemTime,
}

impl Ord for DirectoryCandidate {
    fn cmp(&self, other: &Self) -> Ordering {
        self.modified
            .cmp(&other.modified)
            .then_with(|| self.path.cmp(&other.path))
    }
}

impl PartialOrd for DirectoryCandidate {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

pub(super) fn canonical_sessions_root(root: &Path) -> Result<PathBuf, ScanFailure> {
    let root = fs::canonicalize(root).map_err(|error| root_io_failure(&error))?;
    let root_metadata = fs::metadata(&root).map_err(|error| root_io_failure(&error))?;
    if !root_metadata.is_dir() {
        return Err(ScanFailure::SourceNotFound);
    }

    let sessions_path = root.join("sessions");
    let sessions_link_metadata =
        fs::symlink_metadata(&sessions_path).map_err(|error| root_io_failure(&error))?;
    if sessions_link_metadata.file_type().is_symlink() || !sessions_link_metadata.is_dir() {
        return Err(ScanFailure::SourceNotFound);
    }

    let sessions = fs::canonicalize(&sessions_path).map_err(|error| root_io_failure(&error))?;
    if !sessions.starts_with(&root) {
        return Err(ScanFailure::SourceNotFound);
    }
    let canonical_metadata =
        fs::symlink_metadata(&sessions).map_err(|error| root_io_failure(&error))?;
    if canonical_metadata.file_type().is_symlink()
        || !canonical_metadata.is_dir()
        || !same_object_identity(&sessions_link_metadata, &canonical_metadata)
    {
        return Err(ScanFailure::SourceNotFound);
    }
    Ok(sessions)
}

pub(super) fn checked_directory_entries(
    directory: &Path,
    sessions_root: &Path,
) -> Result<fs::ReadDir, ScanFailure> {
    let before = fs::symlink_metadata(directory).map_err(|error| runtime_io_failure(&error))?;
    if before.file_type().is_symlink() || !before.is_dir() {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }
    let canonical = fs::canonicalize(directory).map_err(|error| runtime_io_failure(&error))?;
    if canonical != directory || !canonical.starts_with(sessions_root) {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }

    let entries = fs::read_dir(directory).map_err(|error| runtime_io_failure(&error))?;

    let after = fs::symlink_metadata(directory).map_err(|error| runtime_io_failure(&error))?;
    let canonical_after =
        fs::canonicalize(directory).map_err(|error| runtime_io_failure(&error))?;
    if after.file_type().is_symlink()
        || !after.is_dir()
        || !same_object_identity(&before, &after)
        || canonical_after != canonical
        || !canonical_after.starts_with(sessions_root)
    {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }
    Ok(entries)
}

pub(super) fn collect_session_files(
    sessions_root: &Path,
    limits: ScanLimits,
    started_at: Instant,
) -> Result<Vec<SessionFile>, ScanFailure> {
    let root_metadata =
        fs::symlink_metadata(sessions_root).map_err(|error| runtime_io_failure(&error))?;
    let mut directories = BinaryHeap::new();
    directories.push(DirectoryCandidate {
        path: sessions_root.to_path_buf(),
        depth: 0,
        modified: root_metadata.modified().unwrap_or(UNIX_EPOCH),
    });

    let mut files = BinaryHeap::new();
    let mut entries_seen = 0usize;

    while let Some(directory) = directories.pop() {
        if started_at.elapsed() >= limits.max_scan_duration {
            return Err(ScanFailure::SourceScanTruncated);
        }
        let entries = checked_directory_entries(&directory.path, sessions_root)?;
        for entry in entries {
            if started_at.elapsed() >= limits.max_scan_duration
                || entries_seen >= limits.max_directory_entries
            {
                return Err(ScanFailure::SourceScanTruncated);
            }
            entries_seen += 1;

            let entry = entry.map_err(|error| runtime_io_failure(&error))?;
            let file_type = entry
                .file_type()
                .map_err(|error| runtime_io_failure(&error))?;
            if file_type.is_symlink() {
                continue;
            }

            let path = entry.path();
            let before = fs::symlink_metadata(&path).map_err(|error| runtime_io_failure(&error))?;
            if before.file_type().is_symlink() {
                continue;
            }

            if file_type.is_dir() {
                if !before.is_dir() {
                    return Err(ScanFailure::SourceTemporarilyUnavailable);
                }
                if directory.depth >= limits.max_directory_depth {
                    return Err(ScanFailure::SourceScanTruncated);
                }
                let canonical =
                    fs::canonicalize(&path).map_err(|error| runtime_io_failure(&error))?;
                if !canonical.starts_with(sessions_root) {
                    return Err(ScanFailure::SourceTemporarilyUnavailable);
                }
                let after =
                    fs::symlink_metadata(&path).map_err(|error| runtime_io_failure(&error))?;
                let canonical_after =
                    fs::canonicalize(&path).map_err(|error| runtime_io_failure(&error))?;
                if after.file_type().is_symlink()
                    || !after.is_dir()
                    || !same_object_identity(&before, &after)
                    || canonical_after != canonical
                {
                    return Err(ScanFailure::SourceTemporarilyUnavailable);
                }
                directories.push(DirectoryCandidate {
                    path: canonical,
                    depth: directory.depth + 1,
                    modified: after.modified().unwrap_or(UNIX_EPOCH),
                });
                continue;
            }

            if !file_type.is_file()
                || !path
                    .extension()
                    .and_then(|extension| extension.to_str())
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("jsonl"))
            {
                continue;
            }
            if !before.is_file() {
                return Err(ScanFailure::SourceTemporarilyUnavailable);
            }

            let canonical = fs::canonicalize(&path).map_err(|error| runtime_io_failure(&error))?;
            if !canonical.starts_with(sessions_root) {
                return Err(ScanFailure::SourceTemporarilyUnavailable);
            }
            let after = fs::symlink_metadata(&path).map_err(|error| runtime_io_failure(&error))?;
            let canonical_after =
                fs::canonicalize(&path).map_err(|error| runtime_io_failure(&error))?;
            if after.file_type().is_symlink()
                || !after.is_file()
                || !same_object_identity(&before, &after)
                || canonical_after != canonical
            {
                return Err(ScanFailure::SourceTemporarilyUnavailable);
            }

            let identity = FileIdentity::from_metadata(&after);
            files.push(SessionFile {
                path,
                canonical_path: canonical,
                modified: identity.modified,
                identity,
            });
            if files.len() > limits.max_session_files {
                files.pop();
            }
        }
    }

    let mut files = files.into_vec();
    files.sort_by(|left, right| {
        right
            .modified
            .cmp(&left.modified)
            .then_with(|| right.canonical_path.cmp(&left.canonical_path))
    });
    Ok(files)
}

pub(super) struct TailRead {
    pub(super) bytes: Vec<u8>,
    pub(super) parse_start: usize,
}

pub(super) fn validate_session_file(
    session_file: &SessionFile,
    sessions_root: &Path,
) -> Result<Metadata, ScanFailure> {
    let metadata =
        fs::symlink_metadata(&session_file.path).map_err(|error| runtime_io_failure(&error))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }
    let canonical =
        fs::canonicalize(&session_file.path).map_err(|error| runtime_io_failure(&error))?;
    if canonical != session_file.canonical_path || !canonical.starts_with(sessions_root) {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }
    if FileIdentity::from_metadata(&metadata) != session_file.identity {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }
    Ok(metadata)
}

pub(super) fn read_bounded_tail(
    session_file: &SessionFile,
    sessions_root: &Path,
    limits: ScanLimits,
) -> Result<TailRead, ScanFailure> {
    let before = validate_session_file(session_file, sessions_root)?;
    let mut file = File::open(&session_file.path).map_err(|error| runtime_io_failure(&error))?;
    let opened = file
        .metadata()
        .map_err(|error| runtime_io_failure(&error))?;
    if !same_object_identity(&before, &opened)
        || FileIdentity::from_metadata(&opened) != session_file.identity
    {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }
    let after_open = validate_session_file(session_file, sessions_root)?;
    if !same_object_identity(&opened, &after_open) {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }

    let file_length = opened.len();
    let read_length = min(file_length, limits.max_file_tail_bytes as u64);
    let offset = file_length.saturating_sub(read_length);
    file.seek(SeekFrom::Start(offset))
        .map_err(|error| runtime_io_failure(&error))?;

    let mut bytes = Vec::with_capacity(read_length as usize);
    Read::by_ref(&mut file)
        .take(read_length)
        .read_to_end(&mut bytes)
        .map_err(|error| runtime_io_failure(&error))?;

    let after_read = file
        .metadata()
        .map_err(|error| runtime_io_failure(&error))?;
    if FileIdentity::from_metadata(&after_read) != session_file.identity {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }
    let final_path_metadata = validate_session_file(session_file, sessions_root)?;
    if !same_object_identity(&after_read, &final_path_metadata) {
        return Err(ScanFailure::SourceTemporarilyUnavailable);
    }

    let parse_start = if offset == 0 {
        0
    } else {
        bytes
            .iter()
            .position(|byte| *byte == b'\n')
            .map_or(bytes.len(), |index| index + 1)
    };
    Ok(TailRead { bytes, parse_start })
}

pub(super) fn scan_latest_rate_limit_event(
    root: &Path,
    scan_started_at: DateTime<Utc>,
    limits: ScanLimits,
) -> Result<NormalizedEvent, ScanFailure> {
    let started_at = Instant::now();
    let sessions_root = canonical_sessions_root(root)?;
    let files = collect_session_files(&sessions_root, limits, started_at)?;
    if files.is_empty() {
        return Err(ScanFailure::SourceNotFound);
    }

    let latest_allowed = scan_started_at
        .checked_add_signed(chrono::Duration::seconds(MAX_FUTURE_CLOCK_SKEW_SECONDS))
        .unwrap_or(scan_started_at);
    let mut total_read = 0usize;
    let mut filtered_lines = 0usize;
    let mut saw_rate_limits = false;
    let mut latest: Option<NormalizedEvent> = None;

    for session_file in files {
        if started_at.elapsed() >= limits.max_scan_duration {
            return Err(ScanFailure::SourceScanTruncated);
        }
        let planned_read = usize::try_from(session_file.identity.length)
            .map(|length| min(length, limits.max_file_tail_bytes))
            .unwrap_or(limits.max_file_tail_bytes);
        if total_read
            .checked_add(planned_read)
            .is_none_or(|total| total > limits.max_total_read_bytes)
        {
            return Err(ScanFailure::SourceScanTruncated);
        }

        let tail = read_bounded_tail(&session_file, &sessions_root, limits)?;
        total_read += tail.bytes.len();

        for line in tail.bytes[tail.parse_start..]
            .split(|byte| *byte == b'\n')
            .rev()
        {
            if started_at.elapsed() >= limits.max_scan_duration {
                return Err(ScanFailure::SourceScanTruncated);
            }
            let line = line.strip_suffix(b"\r").unwrap_or(line);
            if line.is_empty()
                || line.len() > limits.max_line_bytes
                || !contains_bytes(line, b"\"rate_limits\"")
            {
                continue;
            }
            if filtered_lines >= limits.max_filtered_lines {
                return Err(ScanFailure::SourceScanTruncated);
            }

            saw_rate_limits = true;
            filtered_lines += 1;
            let Some(event) = parse_rate_limit_event(line, scan_started_at) else {
                continue;
            };
            if event.observed_at > latest_allowed {
                continue;
            }
            if latest
                .as_ref()
                .is_none_or(|current| event.observed_at > current.observed_at)
            {
                latest = Some(event);
            }
        }
    }

    if started_at.elapsed() >= limits.max_scan_duration {
        return Err(ScanFailure::SourceScanTruncated);
    }
    latest.ok_or(if saw_rate_limits {
        ScanFailure::SourceSchemaUnsupported
    } else {
        ScanFailure::SourceNotFound
    })
}

pub(super) fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty()
        && haystack
            .windows(needle.len())
            .any(|window| window == needle)
}

#[derive(Clone, Debug)]
pub(super) struct NormalizedWindow {
    pub(super) used_percent: f64,
    pub(super) window_minutes: Option<u64>,
    pub(super) resets_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug)]
pub(super) struct NormalizedEvent {
    pub(super) observed_at: DateTime<Utc>,
    pub(super) plan_type: Option<String>,
    pub(super) primary: Option<NormalizedWindow>,
    pub(super) secondary: Option<NormalizedWindow>,
    pub(super) credits: Option<NormalizedCredits>,
}

#[derive(Deserialize)]
pub(super) struct RawSessionEvent {
    pub(super) timestamp: Option<RawTimestamp>,
    #[serde(default, deserialize_with = "deserialize_optional_string")]
    pub(super) plan_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_rate_limits")]
    pub(super) rate_limits: Option<RawRateLimits>,
    #[serde(default, deserialize_with = "deserialize_optional_payload")]
    pub(super) payload: Option<RawPayload>,
}

#[derive(Deserialize)]
pub(super) struct RawPayload {
    #[serde(default, deserialize_with = "deserialize_optional_string")]
    pub(super) plan_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_rate_limits")]
    pub(super) rate_limits: Option<RawRateLimits>,
}

#[derive(Deserialize)]
pub(super) struct RawRateLimits {
    #[serde(default, deserialize_with = "deserialize_optional_string")]
    pub(super) plan_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_window")]
    pub(super) primary: Option<RawWindow>,
    #[serde(default, deserialize_with = "deserialize_optional_window")]
    pub(super) secondary: Option<RawWindow>,
    #[serde(default, deserialize_with = "deserialize_optional_jsonl_credits")]
    pub(super) credits: Option<RawJsonlCredits>,
}

#[derive(Deserialize)]
pub(super) struct RawJsonlCredits {
    #[serde(default)]
    pub(super) balance: Option<RawCreditBalance>,
    #[serde(default)]
    pub(super) has_credits: Option<bool>,
    #[serde(default)]
    pub(super) unlimited: Option<bool>,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(super) enum RawCreditBalance {
    Text(String),
    Number(f64),
}

#[derive(Deserialize)]
pub(super) struct RawWindow {
    #[serde(default, deserialize_with = "deserialize_optional_f64")]
    pub(super) used_percent: Option<f64>,
    #[serde(default, deserialize_with = "deserialize_optional_f64")]
    pub(super) window_minutes: Option<f64>,
    #[serde(default, deserialize_with = "deserialize_optional_timestamp")]
    pub(super) resets_at: Option<RawTimestamp>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub(super) enum RawTimestamp {
    Text(String),
    Signed(i64),
    Unsigned(u64),
    Float(f64),
}

pub(super) fn deserialize_optional_string<'de, D>(
    deserializer: D,
) -> Result<Option<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(value.as_str().map(str::to_string))
}

pub(super) fn deserialize_optional_f64<'de, D>(deserializer: D) -> Result<Option<f64>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(value.as_f64())
}

pub(super) fn deserialize_optional_window<'de, D>(
    deserializer: D,
) -> Result<Option<RawWindow>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(None);
    }
    Ok(serde_json::from_value(value).ok())
}

pub(super) fn deserialize_optional_payload<'de, D>(
    deserializer: D,
) -> Result<Option<RawPayload>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).ok())
}

pub(super) fn deserialize_optional_rate_limits<'de, D>(
    deserializer: D,
) -> Result<Option<RawRateLimits>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).ok())
}

pub(super) fn deserialize_optional_jsonl_credits<'de, D>(
    deserializer: D,
) -> Result<Option<RawJsonlCredits>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).ok())
}

pub(super) fn deserialize_optional_timestamp<'de, D>(
    deserializer: D,
) -> Result<Option<RawTimestamp>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).ok())
}

pub(super) fn parse_rate_limit_event(
    line: &[u8],
    validation_at: DateTime<Utc>,
) -> Option<NormalizedEvent> {
    let raw: RawSessionEvent = serde_json::from_slice(line).ok()?;
    let observed_at = parse_timestamp(raw.timestamp.as_ref()?)?;
    let root_plan_type = raw.plan_type.as_deref();
    let payload_plan_type = raw
        .payload
        .as_ref()
        .and_then(|payload| payload.plan_type.as_deref());

    let candidates = [
        raw.rate_limits.as_ref(),
        raw.payload
            .as_ref()
            .and_then(|payload| payload.rate_limits.as_ref()),
    ];
    for limits in candidates.into_iter().flatten() {
        let primary = normalize_window(limits.primary.as_ref(), observed_at, validation_at);
        let secondary = normalize_window(limits.secondary.as_ref(), observed_at, validation_at);
        let credits = limits.credits.as_ref().and_then(normalize_jsonl_credits);
        if primary.is_none() && secondary.is_none() && credits.is_none() {
            continue;
        }
        let plan_type = sanitize_plan_type(
            limits
                .plan_type
                .as_deref()
                .or(payload_plan_type)
                .or(root_plan_type),
        );
        return Some(NormalizedEvent {
            observed_at,
            plan_type,
            primary,
            secondary,
            credits,
        });
    }
    None
}

pub(super) fn normalize_jsonl_credits(raw: &RawJsonlCredits) -> Option<NormalizedCredits> {
    let remaining = raw.balance.as_ref().and_then(|balance| {
        let balance = match balance {
            RawCreditBalance::Text(value) => value.parse::<f64>().ok()?,
            RawCreditBalance::Number(value) => *value,
        };
        (balance.is_finite() && balance >= 0.0).then_some(balance)
    });
    let unlimited = raw.unlimited.unwrap_or(false);
    if !raw.has_credits.unwrap_or(false) && !unlimited && remaining.is_none() {
        return None;
    }
    Some(NormalizedCredits {
        remaining,
        unlimited,
    })
}

pub(super) fn normalize_window(
    raw: Option<&RawWindow>,
    observed_at: DateTime<Utc>,
    validation_at: DateTime<Utc>,
) -> Option<NormalizedWindow> {
    let raw = raw?;
    let used_percent = raw.used_percent?;
    if !used_percent.is_finite() || !(0.0..=100.0).contains(&used_percent) {
        return None;
    }
    let window_minutes = match raw.window_minutes {
        Some(minutes) => Some(normalize_window_minutes(minutes)?),
        None => None,
    };
    let resets_at = match raw.resets_at.as_ref() {
        Some(timestamp) => Some(parse_timestamp(timestamp)?),
        None => None,
    };
    if resets_at.is_some_and(|resets_at| {
        !valid_codex_reset_time(resets_at, observed_at)
            || !codex_reset_within_future_bound(resets_at, validation_at)
    }) {
        return None;
    }

    Some(NormalizedWindow {
        used_percent,
        window_minutes,
        resets_at,
    })
}

pub(super) fn normalize_window_minutes(value: f64) -> Option<u64> {
    if !value.is_finite()
        || value <= 0.0
        || value.fract() != 0.0
        || value > CODEX_MAX_WINDOW_MINUTES as f64
    {
        return None;
    }
    Some(value as u64)
}

pub(super) fn valid_codex_reset_time(
    resets_at: DateTime<Utc>,
    reference_at: DateTime<Utc>,
) -> bool {
    let earliest =
        reference_at.checked_sub_signed(chrono::Duration::seconds(MAX_FUTURE_CLOCK_SKEW_SECONDS));
    let latest = reference_at.checked_add_signed(chrono::Duration::seconds(
        CODEX_MAX_RESET_SECONDS + MAX_FUTURE_CLOCK_SKEW_SECONDS,
    ));
    earliest.is_some_and(|earliest| resets_at >= earliest)
        && latest.is_some_and(|latest| resets_at <= latest)
}

pub(super) fn codex_reset_within_future_bound(
    resets_at: DateTime<Utc>,
    reference_at: DateTime<Utc>,
) -> bool {
    reference_at
        .checked_add_signed(chrono::Duration::seconds(
            CODEX_MAX_RESET_SECONDS + MAX_FUTURE_CLOCK_SKEW_SECONDS,
        ))
        .is_some_and(|latest| resets_at <= latest)
}

pub(super) fn sanitize_plan_type(plan_type: Option<&str>) -> Option<String> {
    let plan_type = plan_type?.trim();
    if plan_type.is_empty()
        || plan_type.len() > 32
        || !plan_type
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-_.".contains(character))
    {
        return None;
    }
    Some(plan_type.to_string())
}

pub(super) fn parse_timestamp(raw: &RawTimestamp) -> Option<DateTime<Utc>> {
    match raw {
        RawTimestamp::Text(value) => DateTime::parse_from_rfc3339(value)
            .ok()
            .map(|timestamp| timestamp.with_timezone(&Utc))
            .or_else(|| value.parse::<i64>().ok().and_then(timestamp_from_seconds)),
        RawTimestamp::Signed(value) => timestamp_from_seconds(*value),
        RawTimestamp::Unsigned(value) => {
            i64::try_from(*value).ok().and_then(timestamp_from_seconds)
        }
        RawTimestamp::Float(value) => {
            if !value.is_finite() || *value < 0.0 || *value > i64::MAX as f64 {
                return None;
            }
            let seconds = value.trunc() as i64;
            let nanos = (value.fract() * 1_000_000_000.0).round() as u32;
            DateTime::<Utc>::from_timestamp(seconds, nanos.min(999_999_999))
        }
    }
}

pub(super) fn timestamp_from_seconds(seconds: i64) -> Option<DateTime<Utc>> {
    if seconds < 0 {
        return None;
    }
    DateTime::<Utc>::from_timestamp(seconds, 0)
}
