use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Helper to get the home directory on Windows and macOS.
pub fn get_home_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("C:\\Users\\default"))
    } else {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/home/default"))
    }
}

/// `$XDG_DATA_HOME`, else `~/.local/share`. Relative values are ignored, as
/// the XDG base-directory spec requires. Tools built on xdg-basedir (opencode,
/// kilo) use this on every platform; Linux desktop apps use it for app data.
pub fn xdg_data_home() -> PathBuf {
    xdg_dir("XDG_DATA_HOME").unwrap_or_else(|| get_home_dir().join(".local/share"))
}

/// `$XDG_CONFIG_HOME`, else `~/.config`, with the same relative-path rule.
/// Electron apps keep their `userData` here on Linux.
pub fn xdg_config_home() -> PathBuf {
    xdg_dir("XDG_CONFIG_HOME").unwrap_or_else(|| get_home_dir().join(".config"))
}

fn xdg_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

/// The SQLite database of an opencode-style CLI (`opencode`, `kilo`):
/// `<data home>/<tool>/<tool>.db`.
pub fn opencode_like_db_path(tool_name: &str) -> PathBuf {
    xdg_data_home()
        .join(tool_name)
        .join(format!("{tool_name}.db"))
}

pub(crate) fn codex_home_session_roots(codex_home: &Path) -> [PathBuf; 2] {
    [
        codex_home.join("sessions"),
        codex_home.join("archived_sessions"),
    ]
}

/// Parses a timestamp into "YYYY-MM-DD HH:MM:SS" local time.
///
/// `None` means the value cannot be parsed. Callers skip the row instead of
/// substituting the current wall-clock time: corrupt or unknown-format rows
/// stamped "now" land in today's totals and corrupt daily usage, budget
/// alerts and anomaly detection, and a key built from "now" changes on every
/// scan so the same record is re-inserted each time.
pub(crate) fn parse_timestamp(ts_val: &Value) -> Option<String> {
    match ts_val {
        Value::Number(num) => {
            if let Some(val) = num.as_f64() {
                // If it looks like milliseconds, scale down to seconds
                let secs = if val > 1e11 { val / 1000.0 } else { val };
                if let Some(dt) = Local.timestamp_opt(secs as i64, 0).single() {
                    return Some(dt.format("%Y-%m-%d %H:%M:%S").to_string());
                }
            }
            None
        }
        Value::String(s) => {
            let s = s.trim();
            // Check if string is representing a numeric epoch (milliseconds or seconds)
            if s.chars().all(|c| c.is_ascii_digit() || c == '.') {
                if let Ok(val) = s.parse::<f64>() {
                    let secs = if val > 1e11 { val / 1000.0 } else { val };
                    if let Some(dt) = Local.timestamp_opt(secs as i64, 0).single() {
                        return Some(dt.format("%Y-%m-%d %H:%M:%S").to_string());
                    }
                }
            }

            // ISO 8601 or similar formats
            // Try parsing with timezone offset first (e.g. 2026-04-13T10:30:26.211Z -> RFC 3339)
            if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
                let local_dt: DateTime<Local> = dt.with_timezone(&Local);
                return Some(local_dt.format("%Y-%m-%d %H:%M:%S").to_string());
            }

            // Try parsing as ISO format without offset or custom format.
            // A trailing `Z` marks UTC; with a space instead of `T` the value
            // is not RFC 3339, so it gets here unparsed. Reading it as local
            // time would shift every row by the zone offset and can move it
            // into the wrong day bucket. No suffix keeps the legacy local
            // reading.
            let s_t = s.replace('T', " ");
            let (s_without_suffix, is_utc) = match s_t.strip_suffix('Z') {
                Some(rest) => (rest, true),
                None => (s_t.as_str(), false),
            };
            let s_no_frac = s_without_suffix
                .split('.')
                .next()
                .unwrap_or(s_without_suffix);

            // Try naive datetime parse
            if let Ok(dt) = NaiveDateTime::parse_from_str(s_no_frac, "%Y-%m-%d %H:%M:%S") {
                if is_utc {
                    return Some(
                        dt.and_utc()
                            .with_timezone(&Local)
                            .format("%Y-%m-%d %H:%M:%S")
                            .to_string(),
                    );
                }
                return Some(dt.format("%Y-%m-%d %H:%M:%S").to_string());
            }

            None
        }
        _ => None,
    }
}

/// SHA-256 的前 12 字节，24 位十六进制。它是 `unique_key` 的一部分，改了算法已入账的记录会重复入账。
pub(crate) fn record_key_hash(value: impl AsRef<[u8]>) -> String {
    crate::stable_hash::sha256_hex_prefix(value.as_ref(), 12)
}

pub(crate) fn to_int(v: &Value) -> i64 {
    v.as_i64()
        .or_else(|| v.as_f64().map(|f| f as i64))
        .or_else(|| {
            v.as_str()
                .and_then(|s| s.parse::<f64>().ok().map(|f| f as i64))
        })
        .unwrap_or(0)
}

pub(crate) fn to_float(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_i64().map(|i| i as f64))
        .or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok()))
}

const MAX_TOKEN_COUNTER: i64 = 1_000_000_000;

/// Strict integer token count: malformed, fractional, negative or out-of-range
/// values are `None`, never a fabricated zero.
pub(crate) fn token_counter(value: &Value) -> Option<i64> {
    let parsed = match value {
        Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_u64().and_then(|value| i64::try_from(value).ok())),
        Value::String(raw) => raw.trim().parse::<i64>().ok(),
        _ => None,
    }?;
    (0..=MAX_TOKEN_COUNTER).contains(&parsed).then_some(parsed)
}

/// Unlike [`parse_timestamp`], rejects malformed fractions and out-of-range
/// epochs instead of letting a broken message be assigned a guessed time.
/// Formatting is done here directly so a value accepted by validation can never
/// be normalized into something else.
pub(crate) fn strict_timestamp(value: &Value) -> Option<String> {
    strict_timestamp_in(value, &chrono::Local)
}

fn strict_timestamp_in<Tz>(value: &Value, timezone: &Tz) -> Option<String>
where
    Tz: chrono::TimeZone,
    Tz::Offset: std::fmt::Display,
{
    match value {
        Value::Number(number) => number
            .as_f64()
            .and_then(|seconds| epoch_seconds(seconds, timezone))
            .and_then(|seconds| format_epoch(seconds, timezone)),
        Value::String(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(trimmed) {
                Some(
                    parsed
                        .with_timezone(timezone)
                        .format("%Y-%m-%d %H:%M:%S")
                        .to_string(),
                )
            } else {
                let spaced = trimmed.replace('T', " ");
                // A trailing `Z` marks UTC; the wall-clock digits must be
                // converted to local time rather than read as local directly.
                let (naive_text, is_utc) = match spaced.strip_suffix('Z') {
                    Some(stripped) => (stripped, true),
                    None => (spaced.as_str(), false),
                };
                let (without_fraction, fraction_valid) = match naive_text.split_once('.') {
                    Some((base, fraction)) => (
                        base,
                        !fraction.is_empty() && fraction.chars().all(|ch| ch.is_ascii_digit()),
                    ),
                    None => (naive_text, true),
                };
                if fraction_valid {
                    if let Ok(parsed) =
                        chrono::NaiveDateTime::parse_from_str(without_fraction, "%Y-%m-%d %H:%M:%S")
                    {
                        return Some(if is_utc {
                            parsed
                                .and_utc()
                                .with_timezone(timezone)
                                .format("%Y-%m-%d %H:%M:%S")
                                .to_string()
                        } else {
                            parsed.format("%Y-%m-%d %H:%M:%S").to_string()
                        });
                    }
                }
                trimmed
                    .parse::<f64>()
                    .ok()
                    .and_then(|seconds| epoch_seconds(seconds, timezone))
                    .and_then(|seconds| format_epoch(seconds, timezone))
            }
        }
        _ => None,
    }
}

fn epoch_seconds<Tz: chrono::TimeZone>(value: f64, timezone: &Tz) -> Option<f64> {
    if !value.is_finite() || value < 0.0 {
        return None;
    }
    let seconds = if value > 1e11 { value / 1000.0 } else { value };
    if seconds < i64::MIN as f64 || seconds > i64::MAX as f64 {
        return None;
    }
    timezone
        .timestamp_opt(seconds as i64, 0)
        .single()
        .map(|_| seconds)
}

fn format_epoch<Tz>(seconds: f64, timezone: &Tz) -> Option<String>
where
    Tz: chrono::TimeZone,
    Tz::Offset: std::fmt::Display,
{
    timezone
        .timestamp_opt(seconds as i64, 0)
        .single()
        .map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string())
}

pub(crate) fn nested_get<'a>(val: &'a Value, path: &[&str]) -> &'a Value {
    let mut cur = val;
    for key in path {
        if let Some(next) = cur.get(key) {
            cur = next;
        } else {
            return &Value::Null;
        }
    }
    cur
}

pub(crate) fn sqlite_value_to_string(val: rusqlite::types::Value) -> Option<String> {
    match val {
        rusqlite::types::Value::Null => None,
        rusqlite::types::Value::Integer(i) => Some(i.to_string()),
        rusqlite::types::Value::Real(f) => Some(f.to_string()),
        rusqlite::types::Value::Text(s) => Some(s),
        rusqlite::types::Value::Blob(b) => Some(String::from_utf8_lossy(&b).to_string()),
    }
}

#[cfg(test)]
mod helper_tests {
    use super::*;
    use chrono::FixedOffset;
    use serde_json::json;

    #[test]
    fn record_key_hash_is_pinned() {
        assert_eq!(record_key_hash(""), "e3b0c44298fc1c149afbf4c8");
        assert_eq!(record_key_hash("session-1"), "84097828fc31a8c8d29210df");
        assert_eq!(
            record_key_hash(b"session-1".as_slice()),
            "84097828fc31a8c8d29210df"
        );
    }

    #[test]
    fn epoch_timestamp_validation_is_fail_closed_and_supports_numeric_strings() {
        assert!(strict_timestamp(&json!(-1)).is_none());
        assert!(strict_timestamp(&json!("-1")).is_none());
        assert!(strict_timestamp(&json!("1e9"))
            .as_deref()
            .is_some_and(|timestamp| timestamp.starts_with("2001-09-09 ")));
    }

    fn fixed_offset(seconds: i32) -> FixedOffset {
        FixedOffset::east_opt(seconds).expect("valid fixed offset")
    }

    #[test]
    fn non_rfc3339_utc_timestamp_uses_explicit_fixed_timezone() {
        assert_eq!(
            strict_timestamp_in(
                &json!("2026-8-19 00:40:03.421Z"),
                &fixed_offset(-8 * 60 * 60),
            ),
            Some("2026-08-18 16:40:03".to_string())
        );
        assert_eq!(
            strict_timestamp_in(&json!("2026-8-19 00:40:03"), &fixed_offset(14 * 60 * 60),),
            Some("2026-08-19 00:40:03".to_string())
        );
        assert_eq!(
            strict_timestamp_in(
                &json!("2026-8-19T00:40:03.421Z"),
                &fixed_offset(5 * 60 * 60 + 45 * 60),
            ),
            Some("2026-08-19 06:25:03".to_string())
        );
    }

    #[test]
    fn utc_timestamp_fixed_offsets_cover_dst_and_calendar_boundaries() {
        let cases = [
            ("2026-1-15 12:00:00Z", -8 * 60 * 60, "2026-01-15 04:00:00"),
            ("2026-7-15 12:00:00Z", -7 * 60 * 60, "2026-07-15 05:00:00"),
            ("2026-2-1 00:00:00Z", -8 * 60 * 60, "2026-01-31 16:00:00"),
            ("2028-3-1 00:00:00Z", -8 * 60 * 60, "2028-02-29 16:00:00"),
            ("2027-1-1 00:00:00Z", -8 * 60 * 60, "2026-12-31 16:00:00"),
            ("2026-12-31 10:00:00Z", 14 * 60 * 60, "2027-01-01 00:00:00"),
            (
                "2026-1-31 18:30:00Z",
                5 * 60 * 60 + 45 * 60,
                "2026-02-01 00:15:00",
            ),
        ];

        for (input, offset_seconds, expected) in cases {
            assert_eq!(
                strict_timestamp_in(&json!(input), &fixed_offset(offset_seconds)),
                Some(expected.to_string()),
                "failed for {input} at offset {offset_seconds}",
            );
        }
    }
}
