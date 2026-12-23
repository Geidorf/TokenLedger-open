//! 读 Codex 额度的两条路径共用的东西：失败原因、归一化后的窗口与额度，以及几个取值小函数。
//!
//! `codex_app_server` 问本机 app-server，`codex_sessions` 读会话文件；两者互不依赖。

use chrono::{DateTime, Utc};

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

#[derive(Clone, Debug)]
pub(super) struct NormalizedWindow {
    pub(super) used_percent: f64,
    pub(super) window_minutes: Option<u64>,
    pub(super) resets_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug)]
pub(super) struct NormalizedCredits {
    pub(super) remaining: Option<f64>,
    pub(super) unlimited: bool,
}

pub(super) fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty()
        && haystack
            .windows(needle.len())
            .any(|window| window == needle)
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

pub(super) fn timestamp_from_seconds(seconds: i64) -> Option<DateTime<Utc>> {
    if seconds < 0 {
        return None;
    }
    DateTime::<Utc>::from_timestamp(seconds, 0)
}
