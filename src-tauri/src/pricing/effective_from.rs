//! 改价从哪天起算：把一次保存里换下来的旧价写成 `history` 旧价段，历史金额才不会跟着变。
//!
//! 保存、恢复默认、删除自定义价都从这里过，规则只有一份：
//!
//! - 用户核过的旧价要保留还是连历史一起换，由用户选（[`EffectiveFrom`]）；没选就先问；
//! - 从没核过的价（待核价，或只填了几格、其余仍是估算）没有旧价可留，填上就用于全部历史，不问；
//! - 还没到生效日的价格段，改的是那一段，仍按原定日期生效，不问；
//! - 用户亲手改了 `history` 的型号照他写的存。

use std::collections::{BTreeMap, BTreeSet, HashSet};

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::pricing::legacy::{price_numbers_equal, price_values_equal};
use crate::pricing::off_peak::OFF_PEAK;
use crate::pricing::overrides::{discovered_fallback_entry, is_discovered_price_override};
use crate::pricing::rates::{effective_price_rate, matching_model_price, price_override_status};
use crate::pricing::schedule::{
    entry_at, history, off_peak_of, segment_index, segment_until, tiers_of, PricePosition,
    PRICE_RATE_FIELDS,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EffectiveFrom {
    Today,
    All,
}

/// 用户的「今天」（跟随他设置的一天起始时刻）。计价不认识账本口径，由调用方算好传进来。
#[derive(Debug, Clone, Copy)]
pub(crate) struct PriceDay {
    pub date: NaiveDate,
    pub began: DateTime<Utc>,
    pub now: DateTime<Utc>,
}

#[cfg(test)]
impl PriceDay {
    pub(crate) fn beginning_now() -> Self {
        let now = Utc::now();
        Self {
            date: now.date_naive(),
            began: now,
            now,
        }
    }
}

/// 一次改价排好日期后的结果。
#[derive(Debug, Default)]
pub(super) struct Scheduled {
    pub overrides: Map<String, Value>,
    /// 有旧价要保留、需要用户选的型号。
    pub needs_choice: Vec<String>,
    /// 有型号留住了旧价，从今天起换新价。
    pub from_today: bool,
    /// 有型号的历史金额也会变。
    pub rewrites_history: bool,
}

/// 旧价段里还没核过的字段；以后第一次填上时，这一段也跟着用新值。
const ESTIMATED_FIELDS: &str = "estimated_fields";

fn field_list(value: Option<&Value>) -> Option<BTreeSet<&'static str>> {
    let names = value?.as_array()?;
    Some(
        PRICE_RATE_FIELDS
            .into_iter()
            .filter(|field| names.iter().any(|name| name.as_str() == Some(*field)))
            .collect(),
    )
}

/// 这一行里仍是估算、用户没核过的单价。
fn estimated_fields(entry: &Value, stored: Option<&Value>) -> BTreeSet<&'static str> {
    match price_override_status(entry) {
        Some("auto_discovered") => PRICE_RATE_FIELDS.into(),
        Some("user_edited" | "models_dev_imported") => {
            if let Some(listed) = field_list(entry.pointer("/_meta/estimated_fields")) {
                return listed;
            }
            // 旧版本没记哪几格是估算：没存进覆盖文件的就是。一格都没存，表示用户整行确认过。
            let missing: BTreeSet<_> = PRICE_RATE_FIELDS
                .into_iter()
                .filter(|field| stored.is_none_or(|stored| stored.get(*field).is_none()))
                .collect();
            if missing.len() == PRICE_RATE_FIELDS.len() {
                BTreeSet::new()
            } else {
                missing
            }
        }
        _ => BTreeSet::new(),
    }
}

fn rate(entry: &Value, field: &str) -> f64 {
    effective_price_rate(entry, field).unwrap_or_default()
}

fn same_rate(left: &Value, right: &Value, field: &str) -> bool {
    price_numbers_equal(rate(left, field), rate(right, field))
}

/// 现价的长上下文分档与空闲时段折扣都一样。
fn same_terms(left: &Value, right: &Value) -> bool {
    price_values_equal(&json!(tiers_of(left, 0)), &json!(tiers_of(right, 0)))
        && price_values_equal(&json!(off_peak_of(left, 0)), &json!(off_peak_of(right, 0)))
}

/// 把第 `segment` 段（0 是现价）写成一段不依赖现价的旧价：四项单价与分档都写全。
fn pinned(
    entry: &Value,
    segment: usize,
    until: DateTime<Utc>,
    estimated: &BTreeSet<&'static str>,
) -> Value {
    let rates = entry_at(entry, PricePosition::listed(segment));
    let mut pin = Map::new();
    pin.insert(
        "until".to_string(),
        json!(until.to_rfc3339_opts(SecondsFormat::AutoSi, true)),
    );
    for field in PRICE_RATE_FIELDS {
        pin.insert(field.to_string(), json!(rate(&rates, field)));
    }
    pin.insert("tiers".to_string(), json!(tiers_of(entry, segment)));
    if let Some(rule) = off_peak_of(entry, segment) {
        pin.insert(OFF_PEAK.to_string(), rule.clone());
    }
    let source = segment
        .checked_sub(1)
        .and_then(|index| history(entry).get(index));
    if let Some(set_by) = source.and_then(|source| source.get("set_by")) {
        pin.insert("set_by".to_string(), set_by.clone());
    }
    if is_discovered_price_override(entry) {
        let own = field_list(source.and_then(|source| source.get(ESTIMATED_FIELDS)));
        pin.insert(
            ESTIMATED_FIELDS.to_string(),
            json!(own.as_ref().unwrap_or(estimated)),
        );
    }
    Value::Object(pin)
}

/// 一个型号到 `cut` 为止的全部旧价段；不给 `cut` 时照抄已有的各段。
fn pinned_history(
    entry: &Value,
    cut: Option<DateTime<Utc>>,
    estimated: &BTreeSet<&'static str>,
) -> Vec<Value> {
    let mut pins = Vec::new();
    for (index, segment) in history(entry).iter().enumerate() {
        let Some(until) = segment_until(segment) else {
            continue;
        };
        if cut.is_some_and(|cut| until >= cut) {
            break;
        }
        pins.push(pinned(entry, index + 1, until, estimated));
    }
    if let Some(cut) = cut {
        // `cut` 前一刻在用的那一段，截到 `cut`。
        let before = segment_index(entry, Some(cut - chrono::Duration::nanoseconds(1)));
        let mut last = pinned(entry, before, cut, estimated);
        last["set_by"] = json!("user");
        pins.push(last);
    }
    pins
}

/// 旧价段里没核过的字段这次填上了：那一段没有旧价可留，跟着用新值。
fn fill_estimates(segments: &mut [Value], changed: &BTreeSet<&'static str>, next: &Value) -> bool {
    let mut filled = false;
    for segment in segments {
        let Some(estimated) = field_list(segment.get(ESTIMATED_FIELDS)) else {
            continue;
        };
        for field in estimated.intersection(changed) {
            segment[*field] = json!(rate(next, field));
            filled = true;
        }
        segment[ESTIMATED_FIELDS] = json!(estimated.difference(changed).collect::<Vec<_>>());
    }
    filled
}

/// 与现价一样的末尾几段不必留。
fn drop_segments_equal_to(segments: &mut Vec<Value>, next: &Value) {
    while segments.last().is_some_and(|last| {
        PRICE_RATE_FIELDS
            .iter()
            .all(|field| same_rate(last, next, field))
            && same_terms(last, next)
    }) {
        segments.pop();
    }
}

/// 整条删掉、但要留住旧价的型号：现价部分写什么。
fn entry_after_removal(
    defaults: &Value,
    next_table: &Value,
    model: &str,
    successor: Option<&str>,
) -> Map<String, Value> {
    if defaults.get(model).is_some() {
        return Map::new();
    }
    // 自动发现会重新接管的型号沿用那一行的说明；其余的改由别的条目或通用兜底估算。
    let meta = next_table
        .get(model)
        .and_then(|entry| entry.get("_meta"))
        .cloned()
        .unwrap_or_else(|| {
            let status = successor.map_or("auto_discovered", |_| "user_edited");
            json!({
                "status": status,
                "price_source": "tool_fallback",
                "fallback_key": successor.unwrap_or("default"),
            })
        });
    Map::from_iter([("_meta".to_string(), meta)])
}

/// 覆盖里没有单价、旧价段又和默认表的一样：等于没改，不存。
fn normalized(defaults: &Value, model: &str, mut entry: Map<String, Value>) -> Option<Value> {
    let default_history = defaults
        .get(model)
        .map(|default| pinned_history(default, None, &BTreeSet::new()))
        .unwrap_or_default();
    let has_rate = PRICE_RATE_FIELDS
        .iter()
        .any(|field| entry.contains_key(*field));
    if let Some(own) = entry.get("history").and_then(Value::as_array) {
        let redundant = if has_rate {
            own.is_empty()
        } else {
            price_values_equal(&json!(own), &json!(default_history))
        };
        if redundant {
            entry.remove("history");
        }
    }
    (!entry.is_empty()).then_some(Value::Object(entry))
}

/// 型号由哪一行计价。先按行名精确找：`default` 不参与型号匹配，却是没有别的价可用时的兜底。
fn priced_by<'a>(prices: &'a Value, model: &str) -> Option<(&'a str, &'a Value)> {
    prices
        .as_object()
        .and_then(|rows| rows.get_key_value(model))
        .map(|(key, entry)| (key.as_str(), entry))
        .or_else(|| matching_model_price(prices, model))
}

/// 给这次改动排日期。`stored` / `previous` 是改动前的覆盖与生效表，`edited` / `next` 是改动后的；
/// `by_hand` 是用户亲手改了 `history` 的型号。
#[allow(clippy::too_many_arguments)]
pub(super) fn schedule_edit(
    defaults: &Value,
    stored: &Map<String, Value>,
    previous: &Value,
    edited: Map<String, Value>,
    next: &Value,
    by_hand: &HashSet<String>,
    effective: Option<EffectiveFrom>,
    day: PriceDay,
) -> Scheduled {
    let mut result = Scheduled::default();
    let models: BTreeSet<String> = stored.keys().chain(edited.keys()).cloned().collect();
    let mut entries: BTreeMap<String, Option<Value>> = BTreeMap::new();
    for model in &models {
        let (old, new) = (stored.get(model), edited.get(model));
        entries.insert(model.clone(), new.cloned());
        if old == new {
            continue;
        }
        let Some(new_fields) = new.map_or(Some(Map::new()), |new| new.as_object().cloned()) else {
            continue;
        };
        let before = priced_by(previous, model);
        let successor = priced_by(next, model);
        let fallback;
        let after = match successor {
            Some((_, after)) => after,
            None => {
                fallback = discovered_fallback_entry(next, "default");
                &fallback
            }
        };
        let Some((before_key, before)) = before else {
            // 这个型号此前没有价：没有旧价可留。
            result.rewrites_history = true;
            continue;
        };
        if by_hand.contains(model) {
            result.rewrites_history = true;
            entries.insert(model.clone(), normalized(defaults, model, new_fields));
            continue;
        }
        let estimated = estimated_fields(before, old.filter(|_| before_key == model));
        let changed: BTreeSet<&'static str> = PRICE_RATE_FIELDS
            .into_iter()
            .filter(|field| !same_rate(before, after, field))
            .collect();
        let confirmed: Vec<_> = changed.difference(&estimated).copied().collect();
        let terms_changed = !same_terms(before, after) && estimated.len() < PRICE_RATE_FIELDS.len();
        let loses_history = new.is_none() && old.is_some_and(|old| !history(old).is_empty());

        let current_segment = segment_index(before, Some(day.now));
        let upcoming =
            current_segment > 0 && !confirmed.is_empty() && !terms_changed && new.is_some() && {
                let current = entry_at(before, PricePosition::listed(current_segment));
                confirmed
                    .iter()
                    .all(|field| !same_rate(before, &current, field))
            };
        let mut entry = new_fields;
        if confirmed.is_empty() && !terms_changed && !loses_history {
            // 只填了从没核过的价：用于全部历史，已有的旧价段里没核过的字段也一起补上。
            if let Some(Value::Array(segments)) = entry.get_mut("history") {
                fill_estimates(segments, &changed, after);
            }
            result.rewrites_history |= !changed.is_empty();
            entries.insert(model.clone(), normalized(defaults, model, entry));
            continue;
        }
        let keep_until = if upcoming {
            None
        } else {
            match effective {
                None => {
                    result.needs_choice.push(model.clone());
                    continue;
                }
                Some(EffectiveFrom::All) => {
                    result.rewrites_history = true;
                    entry.remove("history");
                    entries.insert(model.clone(), normalized(defaults, model, entry));
                    continue;
                }
                Some(EffectiveFrom::Today) => {
                    result.from_today = true;
                    Some(day.began)
                }
            }
        };
        if new.is_none() {
            entry = entry_after_removal(defaults, next, model, successor.map(|(key, _)| key));
        }
        let mut segments = pinned_history(before, keep_until, &estimated);
        result.rewrites_history |= fill_estimates(&mut segments, &changed, after);
        if !upcoming {
            drop_segments_equal_to(&mut segments, after);
        }
        entry.insert("history".to_string(), Value::Array(segments));
        entries.insert(model.clone(), normalized(defaults, model, entry));
    }
    // 沿用编辑器给出的顺序不重要：JSON 对象按键排序写盘。
    result.overrides = entries
        .into_iter()
        .filter_map(|(model, entry)| entry.map(|entry| (model, entry)))
        .collect();
    result
}
