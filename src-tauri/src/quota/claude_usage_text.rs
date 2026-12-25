//! Claude CLI `/usage` 屏幕文本的解析：给定一段终端输出，得到额度窗口或失败原因。
//!
//! 纯函数。`claude_cli` 靠它判断画面是否已经完整，`claude` 靠它生成信封；单独成文件，
//! 两边就不必互相引用。

use std::sync::OnceLock;

use chrono::{DateTime, Utc};

use super::codex_sessions::valid_codex_reset_time;
use super::types::{
    QuotaCapability, QuotaMode, QuotaProviderEnvelope, QuotaScope, QuotaSource, QuotaStatus,
    QuotaUnit, QuotaWindowSnapshot, QuotaWindowStatus,
};
use super::{
    format_timestamp, CLAUDE_NATIVE_MAX_OUTPUT_BYTES, CLAUDE_NATIVE_MAX_WINDOWS,
    CLAUDE_PROVIDER_ID, CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS, STALE_AFTER_SECONDS,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ClaudeNativeFailure {
    AuthorizationRequired,
    CliUnavailable,
    Timeout,
    UsageUnavailable,
    SubscriptionUnavailable,
    ResponseInvalid,
}

impl ClaudeNativeFailure {
    pub(super) fn reason_code(self) -> &'static str {
        match self {
            Self::AuthorizationRequired => "claude_native_authorization_required",
            Self::CliUnavailable => "claude_native_cli_unavailable",
            Self::Timeout => "claude_native_timeout",
            Self::UsageUnavailable => "claude_native_usage_unavailable",
            Self::SubscriptionUnavailable => "claude_native_subscription_unavailable",
            Self::ResponseInvalid => "claude_native_response_invalid",
        }
    }

    pub(super) fn user_message(self) -> &'static str {
        match self {
            Self::AuthorizationRequired => {
                pick!(
                    "Claude 本地登录已失效，请在 Claude 桌面版或 Claude Code 中重新登录",
                    "Your local Claude sign-in has expired. Sign in again in Claude for desktop or Claude Code"
                )
            }
            Self::CliUnavailable => {
                pick!(
                    "未找到 Claude 桌面版内置代理或 Claude Code，请先安装并登录 Claude",
                    "Neither the agent built into Claude for desktop nor Claude Code was found. Install and sign in to Claude first"
                )
            }
            Self::Timeout => pick!(
                "Claude 本地 /usage 读取超时，请稍后重试",
                "Reading Claude’s local /usage timed out. Try again later"
            ),
            Self::UsageUnavailable => {
                pick!(
                    "Claude Desktop 额度页可能正常，但本机 Claude CLI 的 /usage 通道当前加载失败；请稍后重试或在 Claude Code 中重新登录",
                    "The usage page in Claude Desktop may work, but the /usage channel of the local Claude CLI is failing to load. Try again later or sign in again in Claude Code"
                )
            }
            Self::SubscriptionUnavailable => pick!(
                "当前 Claude 订阅没有返回可量化的 5 小时或每周额度",
                "Your current Claude subscription returned no measurable 5-hour or weekly quota"
            ),
            Self::ResponseInvalid => pick!(
                "Claude 本地 /usage 返回了无法验证的额度内容",
                "Claude’s local /usage returned quota content that cannot be verified"
            ),
        }
    }
}

pub(super) fn claude_native_failure_from_reason(reason_code: &str) -> Option<ClaudeNativeFailure> {
    match reason_code {
        "claude_native_authorization_required" => Some(ClaudeNativeFailure::AuthorizationRequired),
        "claude_native_cli_unavailable" => Some(ClaudeNativeFailure::CliUnavailable),
        "claude_native_timeout" => Some(ClaudeNativeFailure::Timeout),
        "claude_native_usage_unavailable" => Some(ClaudeNativeFailure::UsageUnavailable),
        "claude_native_subscription_unavailable" => {
            Some(ClaudeNativeFailure::SubscriptionUnavailable)
        }
        "claude_native_response_invalid" => Some(ClaudeNativeFailure::ResponseInvalid),
        _ => None,
    }
}

pub(super) fn classify_claude_cli_output(bytes: &[u8]) -> ClaudeNativeFailure {
    let lower = claude_cli_plain_text(bytes).to_ascii_lowercase();
    if lower.contains("token expired")
        || lower.contains("authentication")
        || lower.contains("please run") && lower.contains("login")
    {
        ClaudeNativeFailure::AuthorizationRequired
    } else if lower.contains("currently using your subscription")
        || lower.contains("subscription notice")
    {
        ClaudeNativeFailure::SubscriptionUnavailable
    } else if lower.contains("failed to load usage data")
        || lower.contains("could not load usage data")
    {
        ClaudeNativeFailure::UsageUnavailable
    } else {
        ClaudeNativeFailure::ResponseInvalid
    }
}

pub(super) fn claude_cli_plain_text(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let mut plain = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        if character == '\u{1b}' {
            match characters.peek().copied() {
                Some('[') => {
                    characters.next();
                    let mut final_character = None;
                    for control in characters.by_ref() {
                        if ('@'..='~').contains(&control) {
                            final_character = Some(control);
                            break;
                        }
                    }
                    match final_character {
                        Some('C') | Some('G') => plain.push(' '),
                        Some('B') => plain.push('\n'),
                        _ => {}
                    }
                }
                Some(']') => {
                    characters.next();
                    while let Some(control) = characters.next() {
                        if control == '\u{7}' {
                            break;
                        }
                        if control == '\u{1b}' && characters.peek() == Some(&'\\') {
                            characters.next();
                            break;
                        }
                    }
                }
                Some(_) => {
                    characters.next();
                }
                None => {}
            }
            continue;
        }
        match character {
            '\r' | '\n' => plain.push('\n'),
            '\u{8}' => {
                plain.pop();
            }
            character if character.is_control() => {}
            character => plain.push(character),
        }
    }
    plain
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

pub(super) fn parse_claude_cli_usage(
    bytes: &[u8],
    fetched_at: DateTime<Utc>,
) -> Result<QuotaProviderEnvelope, ClaudeNativeFailure> {
    if bytes.is_empty() || bytes.len() > CLAUDE_NATIVE_MAX_OUTPUT_BYTES {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    let plain = claude_cli_plain_text(bytes);
    let lower = plain.to_ascii_lowercase();
    if lower.contains("failed to load usage data") || lower.contains("could not load usage data") {
        return Err(ClaudeNativeFailure::UsageUnavailable);
    }
    if lower.contains("token expired") || lower.contains("please run") && lower.contains("login") {
        return Err(ClaudeNativeFailure::AuthorizationRequired);
    }

    let mut windows = Vec::new();
    for (labels, id, label, minutes) in [
        (
            &["Current session"][..],
            "native-cli-five-hour",
            "5-hour",
            5 * 60,
        ),
        (
            &["Current week (all models)", "Current week"][..],
            "native-cli-seven-day",
            "7-day",
            7 * 24 * 60,
        ),
        (
            &["Current week (Sonnet only)", "Current week (Sonnet)"][..],
            "native-cli-seven-day-sonnet",
            "Sonnet · weekly",
            7 * 24 * 60,
        ),
        (
            &["Current week (Opus)"][..],
            "native-cli-seven-day-opus",
            "Opus · weekly",
            7 * 24 * 60,
        ),
    ] {
        if let Some((used, reset)) = extract_claude_cli_window(&plain, labels, fetched_at) {
            windows.push(claude_cli_window(
                id, label, used, reset, minutes, fetched_at,
            )?);
        }
    }
    windows.dedup_by(|left, right| left.window_id == right.window_id);
    if windows.is_empty() {
        return if lower.contains("currently using your subscription") {
            Err(ClaudeNativeFailure::SubscriptionUnavailable)
        } else {
            Err(ClaudeNativeFailure::ResponseInvalid)
        };
    }
    if windows.len() > CLAUDE_NATIVE_MAX_WINDOWS {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    Ok(QuotaProviderEnvelope {
        schema_version: 1,
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        display_name: "Claude consumer usage".to_string(),
        scope: QuotaScope::ConsumerSubscription,
        mode: QuotaMode::Automatic,
        capability: QuotaCapability::Experimental,
        status: QuotaStatus::Ok,
        windows,
        reason_code: None,
        action: None,
    })
}

fn extract_claude_cli_window(
    text: &str,
    labels: &[&str],
    fetched_at: DateTime<Utc>,
) -> Option<(f64, Option<String>)> {
    let lines = text.lines().collect::<Vec<_>>();
    let headings = lines
        .iter()
        .enumerate()
        .filter_map(|(index, line)| claude_cli_heading(line).map(|heading| (index, heading)))
        .collect::<Vec<_>>();
    let wanted = labels
        .iter()
        .filter_map(|label| claude_cli_heading(label))
        .collect::<Vec<_>>();

    // PTY output is an append-only stream of terminal redraws. Start with the
    // newest matching heading, but never scan beyond the next quota heading.
    // If the newest redraw is truncated, fall back to the preceding complete
    // frame instead of borrowing a percentage from the next frame.
    for (heading_index, heading) in headings.iter().rev() {
        if !wanted.contains(heading) {
            continue;
        }
        let section_end = headings
            .iter()
            .find(|(candidate, _)| candidate > heading_index)
            .map_or(lines.len(), |(candidate, _)| *candidate);
        let section = lines[*heading_index..section_end]
            .join("\n")
            .chars()
            .take(800)
            .collect::<String>();
        let Some(percent) = claude_cli_percent_regex().captures(&section) else {
            continue;
        };
        let value = percent.get(1)?.as_str().parse::<f64>().ok()?;
        if !value.is_finite() || !(0.0..=100.0).contains(&value) {
            continue;
        }
        let direction = percent.get(2)?.as_str().to_ascii_lowercase();
        let used = if direction == "left" {
            100.0 - value
        } else {
            value
        };
        return Some((used, claude_cli_relative_reset(&section, fetched_at)));
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ClaudeCliHeading {
    FiveHour,
    SevenDay,
    SevenDaySonnet,
    SevenDayOpus,
}

fn claude_cli_heading(text: &str) -> Option<ClaudeCliHeading> {
    let compact = text
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect::<String>();
    if compact.contains("currentsession") {
        return Some(ClaudeCliHeading::FiveHour);
    }
    if !compact.contains("currentweek") {
        return None;
    }
    if compact.contains("sonnet") {
        Some(ClaudeCliHeading::SevenDaySonnet)
    } else if compact.contains("opus") {
        Some(ClaudeCliHeading::SevenDayOpus)
    } else {
        Some(ClaudeCliHeading::SevenDay)
    }
}

fn claude_cli_percent_regex() -> &'static regex::Regex {
    static PERCENT: OnceLock<regex::Regex> = OnceLock::new();
    PERCENT.get_or_init(|| {
        regex::Regex::new(r"(?i)([0-9]{1,3}(?:\.[0-9]+)?)\s*%\s*(left|used)")
            .expect("fixed Claude CLI percentage regex")
    })
}

fn claude_cli_relative_reset(section: &str, fetched_at: DateTime<Utc>) -> Option<String> {
    static RESET: OnceLock<regex::Regex> = OnceLock::new();
    let captures = RESET
        .get_or_init(|| {
            regex::Regex::new(
                r"(?i)resets?\s+in\s+(?:(\d+)\s*(?:d|day|days))?\s*(?:(\d+)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes))?",
            )
            .expect("fixed Claude CLI reset regex")
        })
        .captures(section)?;
    let days = captures
        .get(1)
        .and_then(|value| value.as_str().parse::<i64>().ok())
        .unwrap_or_default();
    let hours = captures
        .get(2)
        .and_then(|value| value.as_str().parse::<i64>().ok())
        .unwrap_or_default();
    let minutes = captures
        .get(3)
        .and_then(|value| value.as_str().parse::<i64>().ok())
        .unwrap_or_default();
    let seconds = days
        .checked_mul(24 * 60 * 60)?
        .checked_add(hours.checked_mul(60 * 60)?)?
        .checked_add(minutes.checked_mul(60)?)?;
    if seconds <= 0 || seconds > CLAUDE_SEVEN_DAY_MAX_RESET_SECONDS {
        return None;
    }
    fetched_at
        .checked_add_signed(chrono::Duration::seconds(seconds))
        .map(format_timestamp)
}

fn claude_cli_window(
    window_id: &str,
    window_label: &str,
    used: f64,
    resets_at: Option<String>,
    window_minutes: u64,
    fetched_at: DateTime<Utc>,
) -> Result<QuotaWindowSnapshot, ClaudeNativeFailure> {
    if !used.is_finite() || !(0.0..=100.0).contains(&used) {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    if resets_at
        .as_deref()
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .is_some_and(|reset| !valid_codex_reset_time(reset.with_timezone(&Utc), fetched_at))
    {
        return Err(ClaudeNativeFailure::ResponseInvalid);
    }
    Ok(QuotaWindowSnapshot {
        provider_id: CLAUDE_PROVIDER_ID.to_string(),
        window_id: window_id.to_string(),
        window_label: window_label.to_string(),
        account_label: None,
        scope: QuotaScope::ConsumerSubscription,
        source: QuotaSource::LocalAuthorized,
        status: QuotaWindowStatus::Ok,
        used: Some(used),
        limit: Some(100.0),
        remaining: Some(100.0 - used),
        unit: QuotaUnit::Percent,
        currency: None,
        window_minutes: Some(window_minutes),
        resets_at,
        observed_at: format_timestamp(fetched_at),
        fetched_at: format_timestamp(fetched_at),
        stale_after_seconds: STALE_AFTER_SECONDS as u64,
        reason_code: None,
    })
}
