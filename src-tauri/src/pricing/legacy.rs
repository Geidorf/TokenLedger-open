use std::collections::HashMap;
use std::sync::OnceLock;

use serde_json::{Map, Value};

use crate::pricing::rates::price_override_status;
use crate::pricing::schedule::PRICE_RATE_FIELDS;

/// Every value each model's rate fields had in the bundled price table of a
/// released build, plus the table this release ships (T10.168, 2504f5d9). A
/// released build is taken to be each commit that set a new version in
/// `src-tauri/tauri.conf.json`: 60 version bumps from 0.1.0 to 1.2.77, which
/// used 7 distinct tables (`src-tauri/prices.json`, earlier
/// `legacy/prices.json` and `prices.json`). Values that only ever existed
/// between two releases are left out: no override file can hold them as a
/// byproduct. One line per model: `model|field=value,value;field=value`.
///
/// Older versions saved the editor's whole table. JavaScript writes `3.0` as
/// `3`, which serde_json never equals to the bundled `3.0`, so every integral
/// bundled value was pinned in the override file; before 2026-06-13 the file
/// was a full copy of the table. A legacy override equal to one of these
/// values is such a byproduct, not a user edit. The list is frozen: the
/// current format never writes byproducts, so later price changes need not be
/// added.
const LEGACY_BUNDLED_PRICE_HISTORY: &str = "\
aliyun-imageseg|input=0;output=0.014
claude-3-5-haiku|input=0.8;output=4
claude-3-5-sonnet|input=3;output=15
claude-3-7-sonnet|input=3;output=15
claude-3-opus|input=15;output=75
claude-fable-5|input=10;output=50;cache_input=1;cache_write=12.5
claude-fable-5-1|input=10;output=50;cache_input=0.25,1;cache_write=12.5
claude-haiku-4-5|input=1;output=5;cache_input=0.1;cache_write=1.25
claude-mythos-5|input=10;output=50;cache_input=1;cache_write=12.5
claude-mythos-5-1|input=10;output=50;cache_input=0.25;cache_write=12.5
claude-opus-4|input=15;output=75;cache_input=1.5;cache_write=18.75
claude-opus-4-1|input=15;output=75;cache_input=1.5;cache_write=18.75
claude-opus-4-5|input=5;output=25;cache_input=0.5;cache_write=6.25
claude-opus-4-6|input=5;output=25;cache_input=0.5;cache_write=6.25
claude-opus-4-7|input=5;output=25;cache_input=0.5;cache_write=6.25
claude-opus-4-8|input=5,10;output=25,50;cache_input=0.5;cache_write=6.25
claude-opus-5|input=5;output=25;cache_input=0.5;cache_write=6.25
claude-opus-5-5|input=4;output=20;cache_input=0.2;cache_write=5
claude-sonnet-4|input=3;output=15;cache_input=0.3;cache_write=3.75
claude-sonnet-4-2|input=3;output=15
claude-sonnet-4-5|input=3;output=15;cache_input=0.3;cache_write=3.75
claude-sonnet-4-6|input=3;output=15;cache_input=0.3;cache_write=3.75
claude-sonnet-5|input=2,3;output=10,15;cache_input=0.2,0.3;cache_write=2.5,3.75
claude-unknown|input=3;output=15;cache_input=0.3;cache_write=3.75
codex-agent|input=1.5;output=2
codex-mini-latest|input=1.5;output=6;cache_input=0.375;cache_write=1.5
deepseek|input=0.14,0.27;output=0.28,1.1
deepseek-chat|input=0.27;output=1.1
deepseek-flash|input=0.28;output=1.11;cache_input=0.0056
deepseek-r1|input=0.55;output=2.19
deepseek-v3.1|input=0.27;output=1.1
deepseek-v3.2-exp|input=0.27;output=1.1
deepseek-v3.2-speciale|input=0.27;output=1.1
deepseek-v4-flash|input=0.14,0.28;output=0.28,1.11;cache_input=0.0028,0.0056
deepseek-v4-flash-ali|input=0.14;output=0.28;cache_input=0.014
deepseek-v4-pro|input=0.42,1.25,1.74;output=0.83,3.48,3.75;cache_input=0.0042,0.042
deepseek-v4-pro-ali|input=1.67;output=3.33;cache_input=0.14
default|input=1;output=3
doubao-embedding|input=0.07;output=0
doubao-embedding-large|input=0.1;output=0
doubao-embedding-vision|input=0.25;output=0
doubao-seed-2.0-code|input=0.44,0.67;output=2.22,3.33;cache_input=0.09,0.13
doubao-seed-2.0-lite|input=0.08,0.125;output=0.5,0.75;cache_input=0.017,0.025
doubao-seed-2.0-mini|input=0.03,0.056;output=0.28,0.56;cache_input=0.006,0.011
doubao-seed-2.0-pro|input=0.44,0.67;output=2.22,3.33;cache_input=0.09,0.13
doubao-seed-2.1-lite|input=0.11;output=0.375;cache_input=0.022
doubao-seed-2.1-pro|input=0.83;output=4.17;cache_input=0.17
ernie-4.5|input=0.07;output=0.28;cache_input=0
ernie-5.0|input=0.14,1.39;output=0.56,5.56;cache_input=0
ernie-5.1|input=0.83;output=3.06;cache_input=0
ernie-x1.1|input=0.14;output=0.56;cache_input=0
gemini-1.5-pro|input=1.25;output=5
gemini-2.0-flash|input=0.1;output=0.4
gemini-2.5-flash|input=0.3;output=2.5
gemini-2.5-flash-lite|input=0.1;output=0.4
gemini-2.5-pro|input=1.25;output=10;cache_input=0.125
gemini-3-flash-preview|input=0.5;output=3;cache_input=0.05
gemini-3.1-flash|input=0.5;output=3
gemini-3.1-flash-lite|input=0.25;output=1.5;cache_input=0.025,0.05
gemini-3.1-pro|input=2;output=12;cache_input=0.2
gemini-3.1-pro-preview|input=2;output=12;cache_input=0.2
gemini-3.5-flash|input=1.5;output=9;cache_input=0.15
gemini-3.5-flash-agent|input=0.075,1.5;output=0.3,9
gemini-3.5-flash-lite|input=0.3;output=2.5;cache_input=0.03
gemini-3.5-pro|input=2;output=12
gemini-3.6-flash|input=0.75;output=3.75;cache_input=0.075
gemini-3.7-flash|input=0.75;output=3.75;cache_input=0.075
gemini-3.8-flash|input=0.75;output=3.75;cache_input=0.075
glm-5|input=0.83;output=3.06;cache_input=0.21
glm-5-turbo|input=0.97;output=3.61;cache_input=0.25
glm-5.1|input=1.11;output=3.89;cache_input=0.28
glm-5.2|input=1.11;output=3.89;cache_input=0.28;cache_write=0.28
gpt-4.1|input=2;output=8;cache_input=0.5;cache_write=2
gpt-4.1-mini|input=0.4;output=1.6;cache_input=0.1;cache_write=0.4
gpt-4.1-nano|input=0.1;output=0.4;cache_input=0.025;cache_write=0.1
gpt-4.5|input=75;output=150
gpt-4o|input=2.5;output=10;cache_input=1.25;cache_write=2.5
gpt-4o-mini|input=0.15;output=0.6;cache_input=0.075;cache_write=0.15
gpt-5|input=1.25;output=10;cache_input=0.125;cache_write=1.25
gpt-5-codex|input=1.25;output=10;cache_input=0.125;cache_write=1.25
gpt-5-mini|input=0.25;output=2;cache_input=0.025;cache_write=0.25
gpt-5-nano|input=0.05;output=0.4;cache_input=0.005;cache_write=0.05
gpt-5.1|input=1.25;output=10;cache_input=0.125;cache_write=1.25
gpt-5.1-codex|input=1.25;output=10;cache_input=0.125;cache_write=1.25
gpt-5.1-codex-max|input=1.25;output=10;cache_input=0.125;cache_write=1.25
gpt-5.1-codex-mini|input=0.25;output=2;cache_input=0.025;cache_write=0.25
gpt-5.2|input=1.75;output=14;cache_input=0.175;cache_write=1.75
gpt-5.2-codex|input=1.75;output=14;cache_input=0.175;cache_write=1.75
gpt-5.2-pro|input=21;output=168;cache_input=21;cache_write=21
gpt-5.3-codex|input=1.75,2.5;output=14,15;cache_input=0.175;cache_write=1.75
gpt-5.4|input=2.5;output=15;cache_input=0.25;cache_write=2.5
gpt-5.4-mini|input=0.75;output=4.5;cache_input=0.075;cache_write=0.75
gpt-5.4-nano|input=0.2;output=1.25;cache_input=0.02;cache_write=0.2
gpt-5.4-pro|input=30;output=180;cache_input=30;cache_write=30
gpt-5.5|input=5;output=30;cache_input=0.5;cache_write=5
gpt-5.5-pro|input=30;output=180;cache_input=30;cache_write=30
gpt-5.6|input=4,5;output=20,30;cache_input=0.4,0.5;cache_write=5,6.25
gpt-5.6-luna|input=0.2,1;output=1.2,6;cache_input=0.02,0.1;cache_write=0.25,1.25
gpt-5.6-sol|input=4,5;output=20,30;cache_input=0.4,0.5;cache_write=5,6.25
gpt-5.6-terra|input=2,2.5;output=12,15;cache_input=0.2,0.25;cache_write=2.5,3.125
gpt-6-astra|input=10;output=50;cache_input=1;cache_write=12.5
gpt-6-luna|input=0.1;output=0.5;cache_input=0.01;cache_write=0.125
gpt-6-sol|input=2;output=10;cache_input=0.2;cache_write=2.5
grok-4.3|input=1.25;output=2.5;cache_input=0,0.2
grok-4.5|input=2;output=6;cache_input=0.3
grok-4.6|input=2;output=6;cache_input=0.5
grok-4.7|input=2;output=6;cache_input=0.5
grok-build-0.1|input=1;output=2;cache_input=0.2
hunyuan-2.0-instruct|input=0.11;output=0.28;cache_input=0
hunyuan-2.0-thinking|input=0.14;output=0.56;cache_input=0
kimi-k2.6|input=0.9;output=3.75;cache_input=0.15
kimi-k2.7-code|input=0.9;output=3.75;cache_input=0.18
kimi-k2.7-code-highspeed|input=1.81;output=7.5;cache_input=0.36
kimi-k3|input=2.78;output=13.89;cache_input=0.28;cache_write=2.78
mimo-7b|input=0;output=0
mimo-v2-flash|input=0.1;output=0.3
mimo-v2-pro|input=0.3;output=0.9
mimo-v2.5|input=0.14,0.3,0.78;output=0.28,0.9,3.89;cache_input=0.0028,0.16
mimo-v2.5-pro|input=0.3,0.42,1.94;output=0.83,0.9,5.83;cache_input=0.0035,0.39
mimo-v2.6-flash|input=0.14;output=0.28;cache_input=0.0028
mimo-v2.6-pro|input=0.42;output=0.83;cache_input=0.0035
mimo-v2.6-pro-ultraspeed|input=4.17;output=8.33;cache_input=0.035
minimax|input=0.15,0.29,0.3;output=0.2,1.17,1.2
minimax-m2|input=0.29;output=1.17
minimax-m2-her|input=0.29,0.3;output=1.17,1.2
minimax-m2.1|input=0.29,0.3;output=1.17,1.2
minimax-m2.1-highspeed|input=0.58;output=2.33;cache_input=0.029;cache_write=0.36
minimax-m2.5|input=0.29,0.3;output=1.17,1.2
minimax-m2.5-highspeed|input=0.58;output=2.33;cache_input=0.029;cache_write=0.36
minimax-m2.7|input=0.29,0.3;output=1.17,1.2;cache_input=0,0.058;cache_write=0.36
minimax-m2.7-highspeed|input=0.58;output=2.33;cache_input=0.058;cache_write=0.36
minimax-m3|input=0.29,0.58,0.88;output=1.17,2.33,3.5;cache_input=0.058,0.12
minimax-model|input=0.15,0.29,0.3;output=0.2,1.17,1.2
minimax/minimax-m2.7|input=0.15,0.29,0.3;output=0.2,1.17,1.2;cache_input=0.058;cache_write=0.36
nano-banana-2|input=0.5;output=3;cache_input=0
o1-mini|input=3;output=12
o3|input=2,10;output=8,40;cache_input=0.5;cache_write=2
o3-mini|input=1.1;output=4.4;cache_input=0.55;cache_write=1.1
o4-mini|input=1.1;output=4.4;cache_input=0.275;cache_write=1.1
qwen-deep-research|input=7.5;output=22.64;cache_input=0
qwen3-flash|input=0.05;output=0.4
qwen3-max|input=0.56,1.2;output=2.22,6;cache_input=0.11
qwen3-plus|input=0.11;output=0.44
qwen3.5-max|input=1.2;output=6
qwen3.5-plus|input=0.11;output=0.44
qwen3.6-flash|input=0.17,0.67;output=1,4;cache_input=0.033,0.07
qwen3.6-plus|input=0.28,1.11;output=1.67,6.67;cache_input=0.056,0.11
qwen3.7-flash|input=0.1;output=0.4
qwen3.7-max|input=1.67;output=5;cache_input=0.17,0.33
qwen3.7-plus|input=0.28,0.3,0.83;output=1.11,1.2,3.33;cache_input=0.056,0.08
reasonix-agent|input=0.17;output=1
text-embedding-3-large|input=0.13;output=0
text-embedding-3-small|input=0.02;output=0
text-embedding-v4|input=0.07;output=0
";

type LegacyPriceHistory = HashMap<&'static str, HashMap<&'static str, Vec<f64>>>;

fn legacy_bundled_price_history() -> &'static LegacyPriceHistory {
    static HISTORY: OnceLock<LegacyPriceHistory> = OnceLock::new();
    HISTORY.get_or_init(|| {
        LEGACY_BUNDLED_PRICE_HISTORY
            .lines()
            .filter_map(|line| line.split_once('|'))
            .map(|(model, fields)| {
                let fields = fields
                    .split(';')
                    .filter_map(|field| field.split_once('='))
                    .map(|(field, values)| {
                        let values = values
                            .split(',')
                            .filter_map(|value| value.parse::<f64>().ok())
                            .collect();
                        (field, values)
                    })
                    .collect();
                (model, fields)
            })
            .collect()
    })
}

/// Price equality up to the last bits of an f64. A fallback estimate such as
/// `0.29 * 0.1` prints as `0.028999999999999998`; serde_json without
/// `float_roundtrip` reads that text back as `0.029`, so the table the editor
/// sends back differs from what `get_prices` returned in the last bit. Prices
/// carry at most six significant digits, so a relative tolerance of 1e-12
/// never makes two different prices equal.
pub(super) fn price_numbers_equal(left: f64, right: f64) -> bool {
    left == right || (left - right).abs() <= 1e-12 * left.abs().max(right.abs())
}

pub(super) fn price_number_in(values: &[f64], value: f64) -> bool {
    values
        .iter()
        .any(|candidate| price_numbers_equal(*candidate, value))
}

/// Whether the bundled table ever had `value` for `model`'s `field`.
pub(super) fn is_legacy_bundled_price(model: &str, field: &str, value: &Value) -> bool {
    let Some(value) = value.as_f64() else {
        return false;
    };
    legacy_bundled_price_history()
        .get(model)
        .and_then(|fields| fields.get(field))
        .is_some_and(|values| price_number_in(values, value))
}

/// Every rate an older version could have shown for a model estimated with
/// `fallback_key` (see `materialize_discovered_price`): the fallback's values
/// in any bundled table, cache reads at 10% of its input, and cache writes at
/// 125% of its input (every fallback before T10.93) or at its input
/// (non-Claude fallbacks since). Older saves wrote these next to the field the
/// user edited, and the fallback may have changed since.
pub(super) fn legacy_fallback_price_candidates(
    fallback_key: &str,
) -> HashMap<&'static str, Vec<f64>> {
    let history = legacy_bundled_price_history();
    let Some(fields) = history.get(fallback_key).or_else(|| history.get("default")) else {
        return HashMap::new();
    };
    let mut candidates: HashMap<&'static str, Vec<f64>> = PRICE_RATE_FIELDS
        .iter()
        .map(|field| (*field, fields.get(field).cloned().unwrap_or_default()))
        .collect();
    for input in fields.get("input").into_iter().flatten() {
        candidates
            .entry("cache_input")
            .or_default()
            .push(input * 0.1);
        let cache_write = candidates.entry("cache_write").or_default();
        cache_write.push(input * 1.25);
        if !fallback_key.starts_with("claude") {
            cache_write.push(*input);
        }
    }
    candidates
}

/// JSON equality that compares numbers by value (`price_numbers_equal`): the
/// editor sends `3` for the bundled `3.0`, which serde_json keeps apart, and a
/// computed estimate comes back a bit off after its trip through JSON text.
pub(super) fn price_values_equal(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(left), Value::Number(right)) => match (left.as_f64(), right.as_f64()) {
            (Some(left), Some(right)) => price_numbers_equal(left, right),
            _ => false,
        },
        (Value::Array(left), Value::Array(right)) => {
            left.len() == right.len()
                && left
                    .iter()
                    .zip(right)
                    .all(|(left, right)| price_values_equal(left, right))
        }
        (Value::Object(left), Value::Object(right)) => {
            left.len() == right.len()
                && left.iter().all(|(key, left)| {
                    right
                        .get(key)
                        .is_some_and(|right| price_values_equal(left, right))
                })
        }
        _ => left == right,
    }
}

/// A model the bundled table has dropped since, whose override holds nothing
/// but values that table once had: what an old whole-table save left behind.
pub(super) fn is_legacy_whole_table_pin(model: &str, fields: &Map<String, Value>) -> bool {
    !fields.is_empty()
        && fields.iter().all(|(field, value)| {
            PRICE_RATE_FIELDS.contains(&field.as_str())
                && is_legacy_bundled_price(model, field, value)
        })
}

/// Whether `overrides` carries a mark only an older version leaves behind
/// (review P2-1): a "待核价" row, a bundled model's rate equal to today's
/// bundled value (the old saves wrote every integral bundled price, `default`
/// 1 / 3 among them, and before 2026-06-13 the whole table), or a model the
/// bundled table has dropped whose override holds nothing but values that
/// table once had. The current format writes none of these, so a file
/// without them is taken as this version's even when its hash record is
/// missing or stale (restored or synced without the state file, or edited by
/// hand) and is left as it is.
pub(super) fn has_legacy_override_traits(defaults: &Value, overrides: &Map<String, Value>) -> bool {
    let bundled = defaults.as_object();
    overrides.iter().any(|(model, entry)| {
        let Some(fields) = entry.as_object() else {
            return false;
        };
        if price_override_status(entry) == Some("auto_discovered")
            && !fields.contains_key("history")
        {
            return true;
        }
        match bundled.and_then(|bundled| bundled.get(model)) {
            Some(bundled_entry) => fields.iter().any(|(field, value)| {
                PRICE_RATE_FIELDS.contains(&field.as_str())
                    && bundled_entry
                        .get(field)
                        .is_some_and(|bundled| price_values_equal(value, bundled))
            }),
            None => is_legacy_whole_table_pin(model, fields),
        }
    })
}
