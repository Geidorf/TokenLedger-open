//! 价格条目的生效日历史与长上下文分档（价格表 schema 2）。
//!
//! 一个条目顶层的四项单价是**现价**。三个可选字段让同一型号在不同记录上取不同单价：
//!
//! - `history`：调价前的旧价，按 `until`（RFC 3339，UTC）升序排列。时间早于某段
//!   `until` 的记录取最早一段覆盖它的旧价，其余记录取现价。段里写了的单价字段覆盖现价，
//!   没写的沿用现价（缺省字段照旧按兜底估算）。调价时把旧价写进 `history`，历史记录的
//!   口径就不会因为新价而改变；更正（原值本来就错）直接改现价，作用于全部历史。
//! - `tiers`：长上下文加价，按 `above_prompt_tokens` 升序排列。一条记录的提示长度
//!   （新鲜输入 + 缓存读 + 缓存写）超过某档阈值时，取阈值最高的那一档，把这条记录的四项
//!   单价分别乘以该档 `multipliers` 里的倍率（没写的项为 × 1）。倍率作用于生效的那一段
//!   单价，所以用户覆盖的单价同样带长上下文加价。分档只对逐请求记账的工具生效
//!   （`scanner/catalog.rs` 的 `per_request`）：别的工具一行可能是多次请求的合计，按合计长度判档会高估。
//! - `off_peak`：空闲时段折扣，规则见 `off_peak.rs`。用户改过单价的型号不带这项折扣：他填的价
//!   全天一样；改价之前的旧价段照旧带着。
//!
//! 用户改价时选「从今天起」，旧价同样写成 `history` 段存进覆盖文件（见 `effective_from`）；选「全部
//! 历史」就不写，覆盖值对该型号全部时间生效。两种都由 `overridden_history` 接上默认表以后的调价，
//! 分档倍率保留。

use std::borrow::Cow;

use chrono::{DateTime, Local, NaiveDateTime, TimeZone, Utc};
use serde_json::{json, Map, Value};

use crate::pricing::off_peak::{self, OFF_PEAK};
use crate::scanner::catalog::ledger_tool;

/// 一条价格里的四个单价字段。
pub(super) const PRICE_RATE_FIELDS: [&str; 4] = ["input", "output", "cache_input", "cache_write"];

/// 分档倍率的上限；超过就当作写错的表，不接受。
const MAX_TIER_MULTIPLIER: f64 = 100.0;
/// 单价上限（美元 / 百万 Token）；超过就当作写错的表，不接受。
const MAX_RATE: f64 = 10_000.0;

/// 记录时间：账本存本机时区的 `YYYY-MM-DD HH:MM:SS`，也接受 RFC 3339。解析不了时为
/// `None`，这条记录按现价计。
fn record_instant(timestamp: &str) -> Option<DateTime<Utc>> {
    let trimmed = timestamp.trim();
    if let Ok(parsed) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(parsed.with_timezone(&Utc));
    }
    let head = trimmed.get(..19).unwrap_or(trimmed).replace('T', " ");
    let naive = NaiveDateTime::parse_from_str(&head, "%Y-%m-%d %H:%M:%S").ok()?;
    Local
        .from_local_datetime(&naive)
        .earliest()
        .map(|local| local.with_timezone(&Utc))
}

/// `record_instant` 的反向：某一刻在账本里写成什么。
pub(super) fn ledger_time(at: DateTime<Utc>) -> String {
    at.with_timezone(&Local)
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

pub(super) fn segment_until(segment: &Value) -> Option<DateTime<Utc>> {
    segment
        .get("until")
        .and_then(Value::as_str)
        .and_then(|until| DateTime::parse_from_rfc3339(until).ok())
        .map(|until| until.with_timezone(&Utc))
}

pub(super) fn history(entry: &Value) -> &[Value] {
    entry
        .get("history")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// 条目的单价随记录时间变：没有时不必解析记录时间。
fn depends_on_time(entry: &Value) -> bool {
    !history(entry).is_empty() || off_peak_of(entry, 0).is_some()
}

/// 一条记录用条目里的哪一格价。默认值是现价、标准档、不打折。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub(crate) struct PricePosition {
    /// 0 是现价，`i + 1` 是 `history[i]`。
    segment: usize,
    /// 0 是标准档，`i + 1` 是该段的第 `i` 档。
    tier: usize,
    off_peak: bool,
}

impl PricePosition {
    /// 第 `segment` 段的列价。
    pub(super) fn listed(segment: usize) -> Self {
        Self {
            segment,
            ..Self::default()
        }
    }
}

/// 记录落在哪一段：0 是现价，`i + 1` 是 `history[i]`。时间未知时取现价。
pub(super) fn segment_index(entry: &Value, at: Option<DateTime<Utc>>) -> usize {
    let Some(at) = at else {
        return 0;
    };
    history(entry)
        .iter()
        .position(|segment| segment_until(segment).is_some_and(|until| at < until))
        .map_or(0, |index| index + 1)
}

/// 第 `segment` 段的 `field`：段里写了用段里的，否则用条目的。
fn segment_field<'a>(entry: &'a Value, segment: usize, field: &str) -> Option<&'a Value> {
    segment
        .checked_sub(1)
        .and_then(|index| history(entry).get(index))
        .and_then(|segment| segment.get(field))
        .or_else(|| entry.get(field))
}

/// 第 `segment` 段的空闲时段折扣；段里写 `null` 表示那一段没有。
pub(super) fn off_peak_of(entry: &Value, segment: usize) -> Option<&Value> {
    segment_field(entry, segment, OFF_PEAK).filter(|rule| !rule.is_null())
}

/// 第 `segment` 段的分档。
pub(super) fn tiers_of(entry: &Value, segment: usize) -> &[Value] {
    segment_field(entry, segment, "tiers")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn tier_threshold(tier: &Value) -> Option<i64> {
    tier.get("above_prompt_tokens").and_then(Value::as_i64)
}

/// 提示长度命中哪一档：0 是标准档，`i + 1` 是 `tiers[i]`。
fn tier_index(entry: &Value, segment: usize, prompt_tokens: i64) -> usize {
    tiers_of(entry, segment)
        .iter()
        .enumerate()
        .filter(|(_, tier)| tier_threshold(tier).is_some_and(|above| prompt_tokens > above))
        .max_by_key(|(_, tier)| tier_threshold(tier))
        .map_or(0, |(index, _)| index + 1)
}

/// 这个工具的记录是否按提示长度判档。
pub(super) fn tool_uses_tiers(tool: &str) -> bool {
    ledger_tool(tool).is_some_and(|tool| tool.per_request)
}

/// `position` 那一格的生效条目：只含四项单价与 `_meta`，供
/// `estimate_cost_with_price` / `PriceRates::from_price` 照常读取。现价标准档原样借用。
pub(crate) fn entry_at(entry: &Value, position: PricePosition) -> Cow<'_, Value> {
    if position == PricePosition::default() {
        return Cow::Borrowed(entry);
    }
    let PricePosition {
        segment,
        tier,
        off_peak,
    } = position;
    let Some(base) = entry.as_object() else {
        return Cow::Borrowed(entry);
    };
    let mut effective: Map<String, Value> = base
        .iter()
        .filter(|(field, _)| !["history", "tiers", OFF_PEAK].contains(&field.as_str()))
        .map(|(field, value)| (field.clone(), value.clone()))
        .collect();
    if let Some(old) = segment
        .checked_sub(1)
        .and_then(|index| history(entry).get(index))
        .and_then(Value::as_object)
    {
        for field in PRICE_RATE_FIELDS {
            if let Some(value) = old.get(field) {
                effective.insert(field.to_string(), value.clone());
            }
        }
    }
    if let Some(multipliers) = tier
        .checked_sub(1)
        .and_then(|index| tiers_of(entry, segment).get(index))
        .and_then(|tier| tier.get("multipliers"))
        .and_then(Value::as_object)
    {
        // 只乘写了的单价。缺省的缓存单价照旧按（已乘过倍率的）输入价兜底，仍记作兜底估算。
        for field in PRICE_RATE_FIELDS {
            let factor = multipliers.get(field).and_then(Value::as_f64);
            let rate = effective.get(field).and_then(Value::as_f64);
            if let (Some(factor), Some(rate)) = (factor, rate) {
                effective.insert(field.to_string(), Value::from(rate * factor));
            }
        }
    }
    let discount = off_peak_of(entry, segment)
        .filter(|_| off_peak)
        .and_then(off_peak::multiplier);
    if let Some(factor) = discount {
        for field in PRICE_RATE_FIELDS {
            if let Some(rate) = effective.get(field).and_then(Value::as_f64) {
                effective.insert(field.to_string(), Value::from(rate * factor));
            }
        }
    }
    Cow::Owned(Value::Object(effective))
}

/// 一条记录生效的条目：按记录时间选段并判空闲时段，逐请求工具再按提示长度选档。
pub(crate) fn entry_for_record<'a>(
    entry: &'a Value,
    tool: &str,
    timestamp: &str,
    prompt_tokens: i64,
) -> Cow<'a, Value> {
    entry_at(
        entry,
        record_position(entry, tool, timestamp, prompt_tokens),
    )
}

/// `entry_for_record` 选中的那一格，供按 (工具, 模型, 格) 记忆单价的调用方使用。
pub(crate) fn record_position(
    entry: &Value,
    tool: &str,
    timestamp: &str,
    prompt_tokens: i64,
) -> PricePosition {
    let at = depends_on_time(entry)
        .then(|| record_instant(timestamp))
        .flatten();
    let segment = segment_index(entry, at);
    let off_peak = at
        .zip(off_peak_of(entry, segment))
        .is_some_and(|(at, rule)| off_peak::applies(rule, at));
    let tier = if tool_uses_tiers(tool) {
        tier_index(entry, segment, prompt_tokens)
    } else {
        0
    };
    PricePosition {
        segment,
        tier,
        off_peak,
    }
}

/// 自定义价格从这一刻起按日期叠加默认表的调价：在它之后生效的调价，没改过的字段在生效日之前
/// 仍按旧价。更早的调价照旧只看现价，这样已有自定义价格算出来的金额不变。
const COMPOSED_SINCE: &str = "2026-12-25T00:00:00Z";

/// 用户覆盖了单价或自己写了 `history` 的型号，生效的旧价段由两部分接成：
/// 用户自己的段，再接上默认价（`base`）在那之后的调价——只管用户没改的字段。
pub(super) fn overridden_history(base: &Value, own: &Map<String, Value>) -> Vec<Value> {
    let mut segments = own
        .get("history")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if off_peak_of(base, 0).is_some() {
        // 用户自己的旧价段没写折扣就是没有，不从默认条目继承。
        for segment in segments.iter_mut().filter_map(Value::as_object_mut) {
            segment.entry(OFF_PEAK).or_insert(Value::Null);
        }
    }
    let flat = drops_off_peak(own);
    let since = segments
        .last()
        .and_then(segment_until)
        .max(segment_until(&json!({ "until": COMPOSED_SINCE })));
    let later: Vec<Value> = history(base)
        .iter()
        .filter(|segment| segment_until(segment) > since)
        .map(|segment| {
            let mut segment = segment.clone();
            if let Some(fields) = segment.as_object_mut() {
                fields.retain(|field, _| {
                    !(PRICE_RATE_FIELDS.contains(&field.as_str()) || field == "tiers")
                        || !own.contains_key(field)
                });
                if flat {
                    fields.remove(OFF_PEAK);
                }
            }
            segment
        })
        .collect();
    let still_matters = |segment: &Value| {
        segment.get("tiers").is_some()
            || segment.get(OFF_PEAK).is_some()
            || PRICE_RATE_FIELDS
                .iter()
                .any(|field| segment.get(field).is_some())
    };
    if later.iter().any(still_matters) {
        segments.extend(later);
    }
    segments
}

fn overrides_rate(own: &Map<String, Value>) -> bool {
    PRICE_RATE_FIELDS
        .iter()
        .any(|field| own.contains_key(*field))
}

/// 用户改过单价、又没自己写 `off_peak`：他填的价全天一样。
pub(super) fn drops_off_peak(own: &Map<String, Value>) -> bool {
    overrides_rate(own) && !own.contains_key(OFF_PEAK)
}

/// 覆盖有没有动到按时间取价：写了任一单价，或自己写了 `history`。
pub(super) fn overrides_schedule(own: &Map<String, Value>) -> bool {
    own.contains_key("history") || overrides_rate(own)
}

fn valid_rate(value: &Value) -> bool {
    value
        .as_f64()
        .is_some_and(|rate| rate.is_finite() && (0.0..=MAX_RATE).contains(&rate))
}

/// 校验一个条目的单价、`history`、`tiers` 与 `off_peak`。内置表与在线更新的表都要通过。
pub(super) fn validate_entry(model: &str, entry: &Value) -> Result<(), String> {
    let Some(fields) = entry.as_object() else {
        return Err(msg!(
            "{model}: 条目不是对象",
            "{model}: the entry is not an object"
        ));
    };
    for field in PRICE_RATE_FIELDS {
        if let Some(value) = fields.get(field) {
            if !valid_rate(value) {
                return Err(msg!(
                    "{model}.{field}: 单价必须是 0 到 {MAX_RATE} 的数字",
                    "{model}.{field}: the price must be a number from 0 to {MAX_RATE}"
                ));
            }
        }
    }
    if let Some(history) = fields.get("history") {
        let Some(segments) = history.as_array() else {
            return Err(msg!(
                "{model}.history: 必须是数组",
                "{model}.history: must be an array"
            ));
        };
        let mut previous: Option<DateTime<Utc>> = None;
        for (index, segment) in segments.iter().enumerate() {
            let Some(until) = segment_until(segment) else {
                return Err(msg!(
                    "{model}.history[{index}].until: 必须是 RFC 3339 时间",
                    "{model}.history[{index}].until: must be an RFC 3339 time"
                ));
            };
            if previous.is_some_and(|previous| until <= previous) {
                return Err(msg!(
                    "{model}.history: until 必须严格升序",
                    "{model}.history: until must be in strictly ascending order"
                ));
            }
            previous = Some(until);
            for field in PRICE_RATE_FIELDS {
                if let Some(value) = segment.get(field) {
                    if !valid_rate(value) {
                        return Err(msg!(
                            "{model}.history[{index}].{field}: 单价无效",
                            "{model}.history[{index}].{field}: invalid price"
                        ));
                    }
                }
            }
            if let Some(tiers) = segment.get("tiers") {
                validate_tiers(&format!("{model}.history[{index}]"), tiers)?;
            }
            if let Some(rule) = segment.get(OFF_PEAK) {
                off_peak::validate(&format!("{model}.history[{index}]"), rule)?;
            }
        }
    }
    if let Some(tiers) = fields.get("tiers") {
        validate_tiers(model, tiers)?;
    }
    if let Some(rule) = fields.get(OFF_PEAK) {
        off_peak::validate(model, rule)?;
    }
    Ok(())
}

fn validate_tiers(path: &str, tiers: &Value) -> Result<(), String> {
    let Some(tiers) = tiers.as_array() else {
        return Err(msg!(
            "{path}.tiers: 必须是数组",
            "{path}.tiers: must be an array"
        ));
    };
    let mut previous = 0;
    for (index, tier) in tiers.iter().enumerate() {
        let Some(above) = tier_threshold(tier).filter(|above| *above > previous) else {
            return Err(msg!(
                "{path}.tiers[{index}].above_prompt_tokens: 必须是严格升序的正整数",
                "{path}.tiers[{index}].above_prompt_tokens: must be positive integers in strictly ascending order"
            ));
        };
        previous = above;
        let Some(multipliers) = tier.get("multipliers").and_then(Value::as_object) else {
            return Err(msg!(
                "{path}.tiers[{index}].multipliers: 必须是对象",
                "{path}.tiers[{index}].multipliers: must be an object"
            ));
        };
        for (field, factor) in multipliers {
            let known = PRICE_RATE_FIELDS.contains(&field.as_str());
            let valid = factor.as_f64().is_some_and(|factor| {
                factor.is_finite() && factor > 0.0 && factor <= MAX_TIER_MULTIPLIER
            });
            if !known || !valid {
                return Err(msg!(
                    "{path}.tiers[{index}].multipliers.{field}: 倍率无效",
                    "{path}.tiers[{index}].multipliers.{field}: invalid multiplier"
                ));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pricing::overrides::apply_price_overrides;

    fn terra() -> Value {
        json!({
            "input": 2.0, "output": 12.0, "cache_input": 0.2, "cache_write": 2.5,
            "history": [
                { "until": "2026-07-30T00:00:00Z", "input": 2.5, "output": 15.0, "cache_input": 0.25, "cache_write": 3.125 }
            ],
            "tiers": [
                { "above_prompt_tokens": 272000, "multipliers": { "input": 2.0, "cache_input": 2.0, "cache_write": 2.0, "output": 1.5 } }
            ]
        })
    }

    fn rate(entry: &Value, field: &str) -> f64 {
        entry.get(field).and_then(Value::as_f64).expect(field)
    }

    #[test]
    fn records_before_a_price_change_keep_the_old_price() {
        let entry = terra();
        let before = entry_for_record(&entry, "codex", "2026-07-20 10:00:00", 1_000);
        assert_eq!(rate(&before, "input"), 2.5);
        assert_eq!(rate(&before, "output"), 15.0);
        let after = entry_for_record(&entry, "codex", "2026-08-05 10:00:00", 1_000);
        assert_eq!(rate(&after, "input"), 2.0);
        assert_eq!(rate(&after, "output"), 12.0);
        assert!(after.get("history").is_some(), "现价标准档原样借用");
        assert!(before.get("history").is_none() && before.get("tiers").is_none());
    }

    #[test]
    fn unparseable_timestamps_use_the_current_price() {
        let entry = terra();
        let unknown = entry_for_record(&entry, "codex", "not a time", 1_000);
        assert_eq!(rate(&unknown, "input"), 2.0);
        assert_eq!(
            record_instant("2026-07-20T01:02:03Z").map(|t| t.to_rfc3339()),
            Some("2026-07-20T01:02:03+00:00".to_string())
        );
    }

    #[test]
    fn long_prompts_take_the_tier_multipliers_of_the_segment_in_effect() {
        let entry = terra();
        let long_new = entry_for_record(&entry, "codex", "2026-08-05 10:00:00", 300_000);
        assert_eq!(rate(&long_new, "input"), 4.0);
        assert_eq!(rate(&long_new, "cache_input"), 0.4);
        assert_eq!(rate(&long_new, "output"), 18.0);
        let long_old = entry_for_record(&entry, "codex", "2026-07-20 10:00:00", 300_000);
        assert_eq!(rate(&long_old, "input"), 5.0);
        assert_eq!(rate(&long_old, "output"), 22.5);
        // 阈值本身不算超过。
        let at_threshold = entry_for_record(&entry, "codex", "2026-08-05 10:00:00", 272_000);
        assert_eq!(rate(&at_threshold, "input"), 2.0);
    }

    #[test]
    fn tiers_apply_only_to_per_request_tools() {
        let entry = terra();
        let aggregated = entry_for_record(&entry, "opencode", "2026-08-05 10:00:00", 900_000);
        assert_eq!(rate(&aggregated, "input"), 2.0);
        assert!(tool_uses_tiers("Codex"));
    }

    #[test]
    fn tier_multipliers_leave_missing_cache_rates_to_the_fallback() {
        let entry = json!({
            "input": 2.0, "output": 6.0, "cache_input": 0.2,
            "tiers": [{ "above_prompt_tokens": 200000, "multipliers": { "input": 2.0, "cache_input": 2.0, "cache_write": 2.0, "output": 2.0 } }]
        });
        let long = entry_for_record(&entry, "grok", "2026-08-05 10:00:00", 250_000);
        assert_eq!(rate(&long, "input"), 4.0);
        assert_eq!(rate(&long, "cache_input"), 0.4);
        assert!(
            long.get("cache_write").is_none(),
            "缺省字段继续缺省，按加价后的输入价兜底"
        );
    }

    #[test]
    fn the_highest_tier_below_the_prompt_wins() {
        let entry = json!({
            "input": 1.0, "output": 1.0,
            "tiers": [
                { "above_prompt_tokens": 100, "multipliers": { "input": 2.0 } },
                { "above_prompt_tokens": 1000, "multipliers": { "input": 3.0 } }
            ]
        });
        assert_eq!(tier_index(&entry, 0, 50), 0);
        assert_eq!(tier_index(&entry, 0, 500), 1);
        assert_eq!(tier_index(&entry, 0, 5000), 2);
    }

    #[test]
    fn overriding_a_rate_drops_the_bundled_history() {
        let mut table = json!({ "gpt-5.6-terra": terra(), "other": terra() });
        let overrides = json!({ "gpt-5.6-terra": { "input": 1.0 } });
        table = apply_price_overrides(&table, overrides.as_object().unwrap());
        assert!(table["gpt-5.6-terra"].get("history").is_none());
        assert!(
            table["gpt-5.6-terra"].get("tiers").is_some(),
            "分档倍率保留"
        );
        assert!(table["other"].get("history").is_some());
    }

    #[test]
    fn validation_rejects_malformed_schedules() {
        assert!(validate_entry("ok", &terra()).is_ok());
        let rule = json!({
            "since": "2026-08-16T16:00:00Z", "multiplier": 0.5,
            "peak_hours_utc": [[1, 4]], "holidays": [["2026-10-01", "2026-10-07"]]
        });
        let check = |rule: &Value| validate_entry("m", &json!({ "input": 1.0, "off_peak": rule }));
        assert!(check(&rule).is_ok() && check(&Value::Null).is_ok());
        for (field, bad) in [
            ("since", json!("2026-08-16")),
            ("multiplier", json!(1.5)),
            ("multiplier", json!(0)),
            ("peak_hours_utc", json!([])),
            ("peak_hours_utc", json!([[4, 1]])),
            ("peak_hours_utc", json!([[1, 25]])),
            ("holidays", json!([["2026-10-07", "2026-10-01"]])),
            ("holidays", json!([["2026-10-1", "2026-10-07"]])),
        ] {
            let mut broken = rule.clone();
            broken[field] = bad;
            assert!(check(&broken).is_err(), "{broken}");
        }
        for bad in [
            json!({ "input": -1.0 }),
            json!({ "input": "3" }),
            json!({ "input": 1.0, "history": [{ "until": "yesterday" }] }),
            json!({ "input": 1.0, "history": [
                { "until": "2026-07-30T00:00:00Z" }, { "until": "2026-07-01T00:00:00Z" }
            ] }),
            json!({ "input": 1.0, "tiers": [{ "above_prompt_tokens": 0, "multipliers": {} }] }),
            json!({ "input": 1.0, "tiers": [{ "above_prompt_tokens": 10, "multipliers": { "input": 0.0 } }] }),
            json!({ "input": 1.0, "tiers": [{ "above_prompt_tokens": 10, "multipliers": { "speed": 2.0 } }] }),
        ] {
            assert!(validate_entry("bad", &bad).is_err(), "{bad}");
        }
    }

    /// 内置表接入计价链路：逐行估算、Stats v2 的记忆化与用户覆盖同一规则。
    mod pricing_chain {
        use super::super::entry_for_record;
        use crate::pricing::editor::price_rate_snapshot;
        use crate::pricing::legacy::price_values_equal;
        use crate::pricing::overrides::apply_price_overrides;
        use crate::pricing::rates::default_prices;
        use crate::pricing::rates::estimate_cost;
        use crate::pricing::rates::estimate_cost_at;
        use crate::usage::price_memo::PriceMemo;
        use crate::usage::StatRow;
        use serde_json::{json, Value};

        fn row(tool: &str, model: &str, timestamp: &str, input: i64, cached: i64) -> StatRow {
            StatRow {
                pricing_timestamp: None,
                id: 1,
                tool: tool.to_string(),
                model: model.to_string(),
                input_tokens: input,
                output_tokens: 1_000_000,
                cached_tokens: cached,
                cache_write_tokens: 0,
                cache_write_known: Some(true),
                usage_provenance: None,
                timestamp: timestamp.to_string(),
                session_id: "s".to_string(),
                cost_usd: None,
                machine_id: "m".to_string(),
            }
        }

        fn at(prices: &Value, row: &StatRow) -> f64 {
            estimate_cost_at(
                prices,
                &row.tool,
                &row.model,
                &row.timestamp,
                row.input_tokens,
                row.output_tokens,
                row.cache_read_tokens(),
                row.cache_write_tokens,
            )
        }

        fn assert_sol_rates(entry: &Value, expected: [f64; 4]) {
            for (field, want) in ["input", "output", "cache_input", "cache_write"]
                .into_iter()
                .zip(expected)
            {
                assert_eq!(super::rate(entry, field), want, "{field}");
            }
        }

        #[test]
        fn historical_sol_aliases_keep_old_rates_until_the_utc_boundary() {
            let prices = default_prices();
            let mut memo = PriceMemo::new(&prices);
            for alias in ["gpt-5.6-sol", "gpt-5.6"] {
                let entry = &prices[alias];
                let before = entry_for_record(entry, "codex", "2026-08-20T23:59:59Z", 1_000);
                assert_sol_rates(&before, [5.0, 30.0, 0.5, 6.25]);

                let boundary = entry_for_record(entry, "codex", "2026-08-21T00:00:00Z", 1_000);
                assert_sol_rates(&boundary, [4.0, 20.0, 0.4, 5.0]);

                let after = entry_for_record(entry, "codex", "2026-08-21T00:00:01Z", 1_000);
                assert_sol_rates(&after, [4.0, 20.0, 0.4, 5.0]);

                let before_row = row("codex", alias, "2026-08-20T23:59:59Z", 100_000, 0);
                assert!((at(&prices, &before_row) - 30.5).abs() < 1e-9);
                assert_eq!(memo.row_price(&before_row).cost, at(&prices, &before_row));

                let utc_boundary = row("codex", alias, "2026-08-21T00:00:00Z", 100_000, 0);
                let shanghai_boundary =
                    row("codex", alias, "2026-08-21T08:00:00+08:00", 100_000, 0);
                assert!((at(&prices, &utc_boundary) - 20.4).abs() < 1e-9);
                assert_eq!(at(&prices, &shanghai_boundary), at(&prices, &utc_boundary));
            }
        }

        #[test]
        fn historical_sol_long_context_and_custom_prices_use_the_same_rules() {
            let defaults = default_prices();
            let entry = &defaults["gpt-5.6-sol"];
            let before = entry_for_record(entry, "codex", "2026-08-20T23:59:59Z", 300_000);
            assert_sol_rates(&before, [10.0, 45.0, 1.0, 12.5]);
            let before_row = row(
                "codex",
                "gpt-5.6-sol",
                "2026-08-20T23:59:59Z",
                200_000,
                100_000,
            );
            assert!((at(&defaults, &before_row) - 47.1).abs() < 1e-9);
            let mut memo = PriceMemo::new(&defaults);
            assert_eq!(memo.row_price(&before_row).cost, at(&defaults, &before_row));

            let overrides = json!({
                "gpt-5.6-sol": { "input": 1.0 },
                "gpt-5.6": { "input": 1.0 }
            });
            let custom = apply_price_overrides(&defaults, overrides.as_object().unwrap());
            for alias in ["gpt-5.6-sol", "gpt-5.6"] {
                assert!(custom[alias].get("history").is_none());
                let old_record =
                    entry_for_record(&custom[alias], "codex", "2026-08-20T23:59:59Z", 1_000);
                assert_sol_rates(&old_record, [1.0, 20.0, 0.4, 5.0]);
            }
        }

        #[test]
        fn a_query_timezone_shift_keeps_the_price_of_the_original_instant() {
            let prices = default_prices();
            // 2026-07-29 23:00 UTC：调价（07-30 00:00 UTC）之前；换成上海时间是 07-30 07:00。
            let stored = chrono::DateTime::parse_from_rfc3339("2026-07-29T23:00:00Z")
                .unwrap()
                .with_timezone(&chrono::Local)
                .format("%Y-%m-%d %H:%M:%S")
                .to_string();
            let original = row("codex", "gpt-5.6-terra", &stored, 100_000, 0);
            let shifted = crate::usage::rows_in_timezone(
                std::slice::from_ref(&original),
                chrono_tz::Asia::Shanghai,
            )
            .unwrap()
            .remove(0);
            assert!(shifted.timestamp.starts_with("2026-07-30 07:00"));
            let mut memo = PriceMemo::new(&prices);
            assert_eq!(memo.row_price(&shifted).cost, at(&prices, &original));
            assert!((at(&prices, &original) - (0.25 + 15.0)).abs() < 1e-9);
        }

        #[test]
        fn a_price_cut_leaves_earlier_records_at_the_old_price() {
            let prices = default_prices();
            let july = row("codex", "gpt-5.6-terra", "2026-07-15 14:30:00", 100_000, 0);
            let august = row("codex", "gpt-5.6-terra", "2026-08-15 14:30:00", 100_000, 0);
            assert!((at(&prices, &july) - (0.25 + 15.0)).abs() < 1e-9);
            assert!((at(&prices, &august) - (0.2 + 12.0)).abs() < 1e-9);
            assert_eq!(
                estimate_cost(&prices, "codex", "gpt-5.6-terra", 100_000, 1_000_000, 0, 0),
                at(&prices, &august),
                "不带时间的估算取现价"
            );
            let mut memo = PriceMemo::new(&prices);
            assert_eq!(memo.row_price(&july).cost, at(&prices, &july));
            assert_eq!(memo.row_price(&august).cost, at(&prices, &august));
        }

        #[test]
        fn long_codex_prompts_are_priced_at_the_long_context_tier() {
            let prices = default_prices();
            // 20 万新鲜输入 + 10 万缓存读 = 30 万，超过 272K。
            let long = row(
                "codex",
                "gpt-5.6-sol",
                "2026-10-01 10:00:00",
                200_000,
                100_000,
            );
            let short = row(
                "codex",
                "gpt-5.6-sol",
                "2026-10-01 10:00:00",
                100_000,
                100_000,
            );
            let base = |row: &StatRow| {
                estimate_cost(
                    &prices,
                    "codex",
                    "gpt-5.6-sol",
                    row.input_tokens,
                    0,
                    row.cached_tokens,
                    0,
                )
            };
            assert!((at(&prices, &short) - (base(&short) + 20.0)).abs() < 1e-9);
            let long_cost = at(&prices, &long);
            assert!(
                (long_cost - (base(&long) * 2.0 + 30.0)).abs() < 1e-9,
                "{long_cost}"
            );
            let mut memo = PriceMemo::new(&prices);
            assert_eq!(memo.row_price(&long).cost, long_cost);
            // 合计行的工具不判档。
            let aggregated = row(
                "opencode",
                "gpt-5.6-sol",
                "2026-10-01 10:00:00",
                200_000,
                100_000,
            );
            let flat = estimate_cost(
                &prices,
                "opencode",
                "gpt-5.6-sol",
                200_000,
                1_000_000,
                100_000,
                0,
            );
            assert_eq!(at(&prices, &aggregated), flat);
        }

        #[test]
        fn a_user_price_applies_to_every_record_of_the_model() {
            let defaults = default_prices();
            let overrides = json!({ "gpt-5.6-terra": { "input": 1.0 } });
            let prices = apply_price_overrides(&defaults, overrides.as_object().unwrap());
            let july = row("codex", "gpt-5.6-terra", "2026-07-15 14:30:00", 100_000, 0);
            assert!((at(&prices, &july) - (0.1 + 12.0)).abs() < 1e-9);
        }

        #[test]
        fn editing_only_a_schedule_counts_as_a_price_change_for_repricing() {
            let before = default_prices();
            let mut after = before.clone();
            after["gpt-6-sol"]["tiers"][0]["multipliers"]["input"] = json!(3);
            assert!(!price_values_equal(
                &price_rate_snapshot(&before),
                &price_rate_snapshot(&after)
            ));
            let mut history = before.clone();
            history["gpt-5.6-terra"]
                .as_object_mut()
                .unwrap()
                .remove("history");
            assert!(!price_values_equal(
                &price_rate_snapshot(&before),
                &price_rate_snapshot(&history)
            ));
        }
    }
}
