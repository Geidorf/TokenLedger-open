//! 上传载荷的构造规则：白名单、匿名化、聚合。
//!
//! 从 `usage_dimensions_publish.rs` 切出的第一块，也是这个模块**唯一会把用户数据送出门**的地方。
//! 规则集中在这里，便于逐条核对：
//!
//! - **只认白名单**（`PROVIDER_WHITELIST`）：不在表里的供应商一律归入 `other`，
//!   绝不把原始 provider 字符串上传；
//! - **会话标识必须打码**（`session_key`）：用会话密钥对 `tool + session_id` 做 HMAC，
//!   上传的是摘要而不是 id；密钥只在本机钥匙串里；
//! - **只上传计数与结构**（`count`/`cost`、维度枚举）：不传提示词、响应、文件路径、模型原话；
//! - **日切以当地日期为准**（`session_day` / `provider_day` / `context_day` 都接 `date`）。

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use super::{MAX_LABEL_CHARS, MAX_SESSION_ROWS_PER_DAY};

/// Contract §2.1, `other` excluded (it is the catch-all).
pub const PROVIDER_WHITELIST: &[&str] = &[
    "anthropic",
    "ark",
    "deepseek",
    "gemini",
    "glm",
    "groq",
    "kimi",
    "lmstudio",
    "mistral",
    "ollama",
    "openai",
    "openrouter",
    "qwen",
    "siliconflow",
    "xai",
];
pub const OTHER_PROVIDER: &str = "other";

/// Contract §2.1: trim, lowercase, exact whitelist match; everything else is `other`.
pub fn provider_bucket(raw: &str) -> &'static str {
    let name = raw.trim().to_lowercase();
    PROVIDER_WHITELIST
        .iter()
        .find(|allowed| **allowed == name)
        .copied()
        .unwrap_or(OTHER_PROVIDER)
}

/// Contract §2.2: the first 16 bytes of `HMAC-SHA256(secret, tool + "\n" + id)`, hex.
pub fn session_key(secret: &[u8; 32], tool: &str, session_id: &str) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret);
    let tag = ring::hmac::sign(&key, format!("{tool}\n{session_id}").as_bytes());
    tag.as_ref()[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Local wall clock `YYYY-MM-DD HH:MM[:SS]` (or with `T`) → `HH:MM`.
pub fn hh_mm(timestamp: &str) -> Option<String> {
    let time = timestamp.trim().get(11..16)?;
    let bytes = time.as_bytes();
    let digits = |range: std::ops::Range<usize>| bytes[range].iter().all(u8::is_ascii_digit);
    if bytes[2] != b':' || !digits(0..2) || !digits(3..5) {
        return None;
    }
    let hour: u8 = time[..2].parse().ok()?;
    let minute: u8 = time[3..].parse().ok()?;
    (hour < 24 && minute < 60).then(|| time.to_string())
}

pub(super) fn clip(value: &str, max: usize) -> String {
    value.trim().chars().take(max).collect()
}

pub(super) fn count(value: &Value) -> i64 {
    value
        .as_i64()
        .or_else(|| value.as_f64().map(|f| f as i64))
        .unwrap_or(0)
        .max(0)
}

/// `None` when unknown: null, missing or not a finite non-negative number.
pub(super) fn cost(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .filter(|cost| cost.is_finite() && *cost >= 0.0)
}

/// The machine's day of sessions from the local behaviour analysis.
pub fn session_day(date: &str, behavior: &Value, secret: &[u8; 32]) -> Value {
    let mut rows = Vec::new();
    let mut dropped = false;
    for session in behavior["sessions"].as_array().into_iter().flatten() {
        let id = session["id"].as_str().unwrap_or("").trim();
        let tool = clip(session["tool"].as_str().unwrap_or(""), MAX_LABEL_CHARS);
        let requests = count(&session["requests"]);
        let (Some(first_at), Some(last_at)) = (
            session["firstAt"].as_str().and_then(hh_mm),
            session["lastAt"].as_str().and_then(hh_mm),
        ) else {
            dropped = true;
            continue;
        };
        if id.is_empty() || id == "unknown_session" || tool.is_empty() || requests < 1 {
            dropped = true;
            continue;
        }
        let (first_at, last_at) = if first_at <= last_at {
            (first_at, last_at)
        } else {
            (last_at, first_at)
        };
        let top_model = session["topModel"]
            .as_str()
            .map(|model| clip(model, MAX_LABEL_CHARS))
            .filter(|model| !model.is_empty());
        rows.push(json!({
            "key": session_key(secret, &tool, id),
            "tool": tool,
            "tokens": count(&session["tokens"]),
            "requests": requests,
            "cost": cost(&session["cost"]),
            "firstAt": first_at,
            "lastAt": last_at,
            "topModel": top_model,
        }));
    }
    if rows.len() > MAX_SESSION_ROWS_PER_DAY {
        rows.sort_by(|a, b| count(&b["tokens"]).cmp(&count(&a["tokens"])));
        rows.truncate(MAX_SESSION_ROWS_PER_DAY);
        dropped = true;
    }
    let truncated = dropped || behavior["meta"]["sessionsTruncated"].as_bool() == Some(true);
    json!({ "date": date, "truncated": truncated, "rows": rows })
}

#[derive(Default)]
pub(super) struct ProviderSum {
    input: i64,
    output: i64,
    cached: i64,
    cache_write: i64,
    requests: i64,
    cost: Option<f64>,
}

/// The machine's day of gateway accounts from the local Stats v2 `providers` object,
/// mapped onto the whitelist with everything else merged into `other`.
pub fn provider_day(date: &str, stats: &Value) -> Value {
    let mut sums: BTreeMap<&'static str, ProviderSum> = BTreeMap::new();
    if let Some(providers) = stats["providers"].as_object() {
        for (name, entry) in providers {
            let bucket = provider_bucket(entry["name"].as_str().unwrap_or(name));
            let first = !sums.contains_key(bucket);
            let sum = sums.entry(bucket).or_default();
            if first {
                sum.cost = Some(0.0);
            }
            sum.input += count(&entry["input"]);
            sum.output += count(&entry["output"]);
            sum.cached += count(&entry["cached"]);
            sum.cache_write += count(&entry["cacheWrite"]);
            sum.requests += count(&entry["requests"]);
            sum.cost = match (sum.cost, cost(&entry["cost"])) {
                (Some(total), Some(part)) => Some(total + part),
                _ => None,
            };
        }
    }
    let mut rows: Vec<Value> = sums
        .into_iter()
        .filter(|(_, sum)| sum.requests >= 1)
        .map(|(provider, sum)| {
            json!({
                "provider": provider,
                "input": sum.input,
                "output": sum.output,
                "cached": sum.cached,
                "cacheWrite": sum.cache_write,
                "requests": sum.requests,
                "cost": sum.cost.map(|cost| (cost * 1e6).round() / 1e6),
            })
        })
        .collect();
    // `other` last, the rest by name.
    rows.sort_by_key(|row| row["provider"] == OTHER_PROVIDER);
    json!({ "date": date, "rows": rows })
}

/// The machine's day of context composition, `row: null` when the day has none.
pub fn context_day(date: &str, stats: &Value) -> Value {
    let composition = &stats["contextComposition"];
    let row = composition
        .as_object()
        .filter(|_| count(&composition["requests"]) >= 1)
        .map(|_| {
            let mut row = Map::new();
            for field in [
                "requests",
                "promptTokens",
                "systemBytes",
                "toolsBytes",
                "historyBytes",
                "toolResultsBytes",
                "attachmentsBytes",
                "messages",
                "toolResults",
                "attachments",
            ] {
                row.insert(field.to_string(), json!(count(&composition[field])));
            }
            Value::Object(row)
        });
    json!({ "date": date, "row": row })
}
