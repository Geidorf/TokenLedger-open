//! 空闲时段折扣：条目的可选字段 `off_peak`。
//!
//! 顶层单价是高峰价。`since` 起，落在高峰时段以外的记录把四项单价都乘以 `multiplier`：
//!
//! ```json
//! "off_peak": {
//!   "since": "2026-08-16T16:00:00Z", "multiplier": 0.5,
//!   "peak_hours_utc": [[1, 4], [6, 10]],
//!   "holidays": [["2026-10-01", "2026-10-07"]]
//! }
//! ```
//!
//! 高峰时段是周一至周五的 `peak_hours_utc`（含起点、不含终点），`holidays` 里的日期（首尾都含）
//! 除外；星期与日期都按 UTC 算。不认识这个字段的旧版应用全天按高峰价计，与加字段之前相同，
//! 所以它不提升价格表的 `schema`。规则的 JS 版本在 `scripts/check-price-table.mjs`，两边同改。

use chrono::{DateTime, Datelike, NaiveDate, Timelike, Utc};
use serde_json::Value;

pub(super) const OFF_PEAK: &str = "off_peak";

fn instant(value: Option<&Value>) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value?.as_str()?)
        .ok()
        .map(|at| at.with_timezone(&Utc))
}

fn pairs(rule: &Value, field: &str) -> impl Iterator<Item = (Value, Value)> {
    rule.get(field)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|pair| (pair[0].clone(), pair[1].clone()))
}

fn day(value: &Value) -> Option<NaiveDate> {
    value
        .as_str()
        .filter(|text| text.len() == 10)
        .and_then(|text| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok())
}

/// 这一刻是否按空闲时段计。
pub(super) fn applies(rule: &Value, at: DateTime<Utc>) -> bool {
    if instant(rule.get("since")).is_none_or(|since| at < since) {
        return false;
    }
    let (date, hour) = (at.date_naive(), u64::from(at.hour()));
    let peak_hour = pairs(rule, "peak_hours_utc").any(|(from, to)| {
        from.as_u64().is_some_and(|from| hour >= from) && to.as_u64().is_some_and(|to| hour < to)
    });
    if !peak_hour || at.weekday().number_from_monday() > 5 {
        return true;
    }
    pairs(rule, "holidays").any(|(first, last)| {
        day(&first).is_some_and(|first| date >= first)
            && day(&last).is_some_and(|last| date <= last)
    })
}

pub(super) fn multiplier(rule: &Value) -> Option<f64> {
    rule.get("multiplier").and_then(Value::as_f64)
}

fn is_pair_list(rule: &Value, field: &str, valid: impl Fn(&Value, &Value) -> bool) -> bool {
    rule.get(field)
        .and_then(Value::as_array)
        .is_some_and(|items| {
            items.iter().all(|item| {
                item.as_array()
                    .is_some_and(|pair| pair.len() == 2 && valid(&pair[0], &pair[1]))
            })
        })
}

/// `null` 表示这一段没有空闲时段折扣。
pub(super) fn validate(path: &str, rule: &Value) -> Result<(), String> {
    if rule.is_null() {
        return Ok(());
    }
    let hours = is_pair_list(
        rule,
        "peak_hours_utc",
        |from, to| matches!((from.as_u64(), to.as_u64()), (Some(from), Some(to)) if from < to && to <= 24),
    ) && rule["peak_hours_utc"] != serde_json::json!([]);
    let holidays = is_pair_list(
        rule,
        "holidays",
        |first, last| matches!((day(first), day(last)), (Some(first), Some(last)) if first <= last),
    );
    let factor = multiplier(rule).is_some_and(|factor| factor > 0.0 && factor <= 1.0);
    if instant(rule.get("since")).is_some() && hours && holidays && factor {
        return Ok(());
    }
    Err(msg!(
        "{path}.off_peak: 需要 since（RFC 3339）、multiplier（大于 0、不超过 1）、peak_hours_utc 与 holidays",
        "{path}.off_peak: needs since (RFC 3339), multiplier (above 0, at most 1), peak_hours_utc and holidays"
    ))
}
