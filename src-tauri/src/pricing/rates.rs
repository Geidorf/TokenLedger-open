use std::collections::HashSet;
use std::fs;

use rusqlite::Connection;
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::pricing::{
    apply_price_overrides, feed, load_saved_prices, schedule, PRICE_OVERRIDES_FILE,
};
use crate::scanner;

pub(super) const DEFAULT_PRICES_JSON: &str = include_str!("../../prices.json");

pub(crate) fn default_prices() -> Value {
    serde_json::from_str(DEFAULT_PRICES_JSON).unwrap_or(Value::Null)
}

#[derive(Debug)]
pub(crate) struct DiscoveredModelPrice {
    pub(crate) model_key: String,
    pub(crate) model: String,
    pub(crate) tools: Vec<String>,
    pub(crate) first_seen_at: String,
    pub(crate) last_seen_at: String,
}

pub(super) fn load_discovered_model_prices(app: &AppContext) -> Vec<DiscoveredModelPrice> {
    let db_path = app.existing_db_path();
    if !db_path.exists() {
        return Vec::new();
    }
    let Ok(conn) = Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return Vec::new();
    };
    discovered_model_prices_on(&conn)
}

fn discovered_model_prices_on(conn: &Connection) -> Vec<DiscoveredModelPrice> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT model_key, MIN(model),
                GROUP_CONCAT(DISTINCT tool), MIN(first_seen_at), MAX(last_seen_at)
         FROM discovered_models
         GROUP BY model_key
         ORDER BY MIN(first_seen_at), model_key",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |row| {
        let tools: String = row.get(2)?;
        let mut tools = tools.split(',').map(str::to_string).collect::<Vec<_>>();
        tools.sort_unstable();
        Ok(DiscoveredModelPrice {
            model_key: row.get(0)?,
            model: row.get(1)?,
            tools,
            first_seen_at: row.get(3)?,
            last_seen_at: row.get(4)?,
        })
    }) else {
        return Vec::new();
    };

    rows.filter_map(Result::ok).collect()
}

fn is_snapshot_suffix(suffix: &str) -> bool {
    let s = suffix.trim().to_ascii_lowercase();
    if s == "latest" || s.starts_with("snapshot") {
        return true;
    }
    // Check YYYY-MM-DD (e.g. 2026-07-09, 2024-08-06)
    let parts: Vec<&str> = s.split('-').collect();
    if parts.len() == 3
        && parts[0].len() == 4
        && parts[0].chars().all(|c| c.is_ascii_digit())
        && parts[1].len() == 2
        && parts[1].chars().all(|c| c.is_ascii_digit())
        && parts[2].len() == 2
        && parts[2].chars().all(|c| c.is_ascii_digit())
    {
        return true;
    }
    // Check YYYYMMDD (8 digits) or MMDD (4 digits)
    if (s.len() == 8 || s.len() == 4) && s.chars().all(|c| c.is_ascii_digit()) {
        return true;
    }
    // Check e.g. YYYYMMDD-vX or YYYY-MM-DD-vX
    if let Some((date_part, ver_part)) = s.rsplit_once('-') {
        if ver_part.starts_with('v')
            && !ver_part[1..].is_empty()
            && ver_part[1..].chars().all(|c| c.is_ascii_digit())
        {
            return is_snapshot_suffix(date_part);
        }
    }
    false
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum MatchQuality {
    Snapshot = 1,
    PathStripped = 2,
    Exact = 3,
}

fn evaluate_model_match(raw_model: &str, key: &str) -> Option<MatchQuality> {
    let clean_raw = raw_model.trim().to_ascii_lowercase();
    let clean_key = key.trim().to_ascii_lowercase();
    if clean_raw.is_empty() || clean_key.is_empty() || clean_key == "default" {
        return None;
    }

    if clean_raw == clean_key {
        return Some(MatchQuality::Exact);
    }

    let stripped_raw = crate::ledger_identity::clean_model_name(&clean_raw).to_ascii_lowercase();
    if stripped_raw != clean_raw && stripped_raw == clean_key {
        return Some(MatchQuality::PathStripped);
    }

    for candidate_base in [&clean_raw, &stripped_raw] {
        if let Some(remainder) = candidate_base.strip_prefix(&clean_key) {
            if let Some(first_char) = remainder.chars().next() {
                if matches!(first_char, '-' | ':' | '@') {
                    let suffix = &remainder[first_char.len_utf8()..];
                    if is_snapshot_suffix(suffix) {
                        return Some(MatchQuality::Snapshot);
                    }
                }
            }
        }
    }

    None
}

pub(super) fn matching_model_price<'a>(
    prices: &'a Value,
    model: &str,
) -> Option<(&'a str, &'a Value)> {
    prices.as_object().and_then(|obj| {
        obj.iter()
            .filter_map(|(key, value)| {
                evaluate_model_match(model, key)
                    .map(|quality| (quality, key.len(), key.as_str(), value))
            })
            // Ties go to the greatest key, independent of the table's key order.
            .max_by_key(|(quality, len, key, _)| (*quality, *len, *key))
            .map(|(_, _, key, value)| (key, value))
    })
}

pub(super) fn tool_fallback_price_key(tool: &str) -> &'static str {
    match tool.to_lowercase().as_str() {
        "claude" => "claude-unknown",
        "codex" => "codex-agent",
        "antigravity" => "gemini-3.5-flash-agent",
        "minimax" | "marvis" | "trae" | "opencode" | "kilo" => "minimax-model",
        "reasonix" => "reasonix-agent",
        "deepseek" => "deepseek",
        "kimi" | "kimidesktop" => "kimi-k2.6",
        "grok" => "grok-4.3",
        "gemini" => "gemini-3.5-flash",
        // Pi is a multi-provider harness: a discovered model can belong to any
        // vendor, so the honest fallback is the generic default price, not a
        // specific model from one provider.
        "pi" => "default",
        _ => "default",
    }
}

fn discovered_fallback_price_key(entry: &DiscoveredModelPrice) -> &'static str {
    let mut tool_keys = entry.tools.iter().map(|tool| tool_fallback_price_key(tool));
    let first_key = tool_keys.next().unwrap_or("default");
    if entry.tools.len() < 2 {
        return first_key;
    }

    // One pending price serves all observations of the model. A known family
    // gets its own estimate, and ambiguous families use a shared or generic rate.
    let family = entry.model_key.split_once('-').map(|(family, _)| family);
    match family {
        Some("gpt") => tool_fallback_price_key("codex"),
        Some(family @ ("claude" | "gemini" | "grok" | "deepseek" | "kimi" | "minimax")) => {
            tool_fallback_price_key(family)
        }
        _ if tool_keys.all(|key| key == first_key) => first_key,
        _ => "default",
    }
}

pub(super) fn materialize_discovered_price(
    fallback: &Value,
    fallback_key: &str,
    discovered: &DiscoveredModelPrice,
) -> Value {
    let input = fallback.get("input").and_then(Value::as_f64).unwrap_or(1.0);
    let output = fallback
        .get("output")
        .and_then(Value::as_f64)
        .unwrap_or(3.0);
    let cache_input = fallback
        .get("cache_input")
        .and_then(Value::as_f64)
        .unwrap_or(input * 0.1);
    let default_cache_write = if fallback_key.starts_with("claude") {
        input * 1.25
    } else {
        input
    };
    let cache_write = fallback
        .get("cache_write")
        .and_then(Value::as_f64)
        .unwrap_or(default_cache_write);

    json!({
        "input": input,
        "output": output,
        "cache_input": cache_input,
        "cache_write": cache_write,
        "_meta": {
            "status": "auto_discovered",
            "price_source": "tool_fallback",
            "fallback_key": fallback_key,
            "observed_model": discovered.model,
            "tools": discovered.tools,
            "first_seen_at": discovered.first_seen_at,
            "last_seen_at": discovered.last_seen_at
        }
    })
}

pub(crate) fn merge_discovered_prices(
    mut prices: Value,
    discovered: &[DiscoveredModelPrice],
) -> Value {
    // Resolve every candidate against the same pre-discovery snapshot. This
    // prevents a newly added short key such as `model-1` from suppressing a
    // distinct `model-10` discovered in the same scan.
    let explicit_prices = prices.clone();
    let Some(price_obj) = prices.as_object_mut() else {
        return prices;
    };

    for entry in discovered {
        if scanner::model_discovery_key(&entry.model).as_deref() != Some(entry.model_key.as_str())
            || matching_model_price(&explicit_prices, &entry.model).is_some()
        {
            continue;
        }
        let fallback_key = discovered_fallback_price_key(entry);
        let fallback = explicit_prices
            .get(fallback_key)
            .or_else(|| explicit_prices.get("default"))
            .unwrap_or(&Value::Null);
        price_obj.insert(
            entry.model_key.clone(),
            materialize_discovered_price(fallback, fallback_key, entry),
        );
    }

    prices
}

pub(crate) fn load_prices(app: &AppContext) -> Value {
    let prices = load_saved_prices(app);
    let discovered = load_discovered_model_prices(app);
    merge_discovered_prices(prices, &discovered)
}

pub(crate) fn load_prices_read_only(app: &AppContext, conn: &Connection) -> Value {
    let defaults = feed::effective_defaults(app.app_data_dir());
    let prices = fs::read(app.app_data_dir().join(PRICE_OVERRIDES_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Map<String, Value>>(&bytes).ok())
        .map_or_else(
            || defaults.clone(),
            |overrides| apply_price_overrides(&defaults, &overrides),
        );
    merge_discovered_prices(prices, &discovered_model_prices_on(conn))
}

pub(crate) fn auto_discovered_price_keys(app: &AppContext) -> HashSet<String> {
    load_prices(app)
        .as_object()
        .into_iter()
        .flat_map(|prices| prices.iter())
        .filter(|(_, config)| {
            config.pointer("/_meta/status").and_then(Value::as_str) == Some("auto_discovered")
        })
        .map(|(model, _)| model.clone())
        .collect()
}

/// Longest-substring model match against the price table, with per-tool
/// fallback keys when no model key matches.
pub(crate) fn lookup_model_prices<'a>(prices: &'a Value, tool: &str, model: &str) -> &'a Value {
    lookup_model_price_with_source(prices, tool, model).0
}

/// 单价从哪里来（T10.162 方案 §3.1「兜底计数」，T10.183）。只有 `Listed` 算列价；
/// 其余来源（以及列价条目里缺省的字段）都算兜底，缓存节省据此统计兜底读写量。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PriceSource {
    /// 按型号命中价格表的显式条目，含用户覆盖与用户改过的自动发现项
    /// （`_meta.status` 不再是 `auto_discovered`）。
    Listed,
    /// 按型号命中自动发现的「待核价」条目，单价抄自某个工具的兜底键。
    AutoDiscovered,
    /// 型号未命中，按调用工具的兜底键计价。
    ToolFallback,
    /// 型号与工具兜底键都未命中，按 `default` 计价。
    Default,
    /// 价格表里连 `default` 都没有，单价全部取内置缺省。
    Missing,
}

/// `lookup_model_prices` 的同一解析顺序，另外给出价格来源。
pub(crate) fn lookup_model_price_with_source<'a>(
    prices: &'a Value,
    tool: &str,
    model: &str,
) -> (&'a Value, PriceSource) {
    if let Some((_, value)) = matching_model_price(prices, model) {
        let source =
            if value.pointer("/_meta/status").and_then(Value::as_str) == Some("auto_discovered") {
                PriceSource::AutoDiscovered
            } else {
                PriceSource::Listed
            };
        return (value, source);
    }
    let fallback_key = tool_fallback_price_key(tool);
    if let Some(value) = prices.get(fallback_key) {
        let source = if fallback_key == "default" {
            PriceSource::Default
        } else {
            PriceSource::ToolFallback
        };
        return (value, source);
    }
    match prices.get("default") {
        Some(value) => (value, PriceSource::Default),
        None => (&Value::Null, PriceSource::Missing),
    }
}

/// Cache reads and writes are priced separately: reads at `cache_input`
/// (fallback 0.1x input, the common read multiplier), writes at `cache_write`
/// (fallback 1.25x input, the common 5-minute-TTL write multiplier).
/// Legacy rows that predate the cache_write_tokens column pass write=0 and
/// are priced as pure reads, matching the old behaviour. This flat form
/// ignores old-price segments and tiers, so only tests use it; app code prices
/// a record with `estimate_cost_at`.
#[cfg(test)]
pub(crate) fn estimate_cost(
    prices: &Value,
    tool: &str,
    model: &str,
    input: i64,
    output: i64,
    cache_read: i64,
    cache_write: i64,
) -> f64 {
    estimate_cost_with_price(
        lookup_model_prices(prices, tool, model),
        input,
        output,
        cache_read,
        cache_write,
    )
}

/// `estimate_cost` for one ledger record: the price in effect at `timestamp`
/// (`history`) and, for per-request tools, the long-context tier its prompt
/// falls in (`tiers`); see `price_schedule`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn estimate_cost_at(
    prices: &Value,
    tool: &str,
    model: &str,
    timestamp: &str,
    input: i64,
    output: i64,
    cache_read: i64,
    cache_write: i64,
) -> f64 {
    let entry = schedule::entry_for_record(
        lookup_model_prices(prices, tool, model),
        tool,
        timestamp,
        prompt_tokens(input, cache_read, cache_write),
    );
    estimate_cost_with_price(&entry, input, output, cache_read, cache_write)
}

/// The prompt length a long-context tier is judged by: fresh input plus
/// cache reads and writes, negative counts ignored.
pub(crate) fn prompt_tokens(input: i64, cache_read: i64, cache_write: i64) -> i64 {
    input
        .max(0)
        .saturating_add(cache_read.max(0))
        .saturating_add(cache_write.max(0))
}

/// `estimate_cost` for a price entry already resolved by `lookup_model_prices`.
/// The lookup depends only on the table, the tool and the model, so a caller
/// pricing many rows can resolve each (tool, model) once and still get the
/// same result bit for bit.
pub(crate) fn estimate_cost_with_price(
    p: &Value,
    input: i64,
    output: i64,
    cache_read: i64,
    cache_write: i64,
) -> f64 {
    let p_input = p.get("input").and_then(|v| v.as_f64()).unwrap_or(1.0);
    let p_output = p.get("output").and_then(|v| v.as_f64()).unwrap_or(3.0);

    // Scanners normalize inclusive provider inputs (Zcode included since
    // schema v10) before storage: input contains only fresh tokens and cache
    // volume is carried separately.
    let read_price = p
        .get("cache_input")
        .and_then(|v| v.as_f64())
        .unwrap_or(p_input * 0.1);
    let write_price = p
        .get("cache_write")
        .and_then(|v| v.as_f64())
        .unwrap_or(p_input * 1.25);
    let input_cost = (input as f64 / 1_000_000.0) * p_input;
    let cached_cost = (cache_read as f64 / 1_000_000.0) * read_price
        + (cache_write as f64 / 1_000_000.0) * write_price;

    input_cost + (output as f64 / 1_000_000.0) * p_output + cached_cost
}

/// API-equivalent money saved by cache hits: what the read volume would have
/// cost as fresh input, minus what it actually costs at the read price.
///
/// T10.183 起只保留给测试：这是 T10.183 之前的毛值公式原文，`stats_perf_oracle`
/// 与逐位测试用它确认 `cacheSavedUsd`（缓存读取节省）逐位不变；生产路径改用
/// `estimate_cache_savings_parts` 与 `PriceRates::cache_parts`。
#[cfg(test)]
pub(crate) fn estimate_cache_savings(
    prices: &Value,
    tool: &str,
    model: &str,
    cache_read: i64,
) -> f64 {
    if cache_read <= 0 {
        return 0.0;
    }
    let p = lookup_model_prices(prices, tool, model);
    let p_input = p.get("input").and_then(|v| v.as_f64()).unwrap_or(1.0);
    let read_price = p
        .get("cache_input")
        .and_then(|v| v.as_f64())
        .unwrap_or(p_input * 0.1);
    ((cache_read as f64) / 1_000_000.0) * (p_input - read_price).max(0.0)
}

/// 缓存节省分量的逐行参考实现（T10.162 方案 §3.1，契约 dashboard-stats-v2 §2.4）：
///
/// - 缓存读取节省 = 读取量 × max(输入价 − 缓存读价, 0)，缺读价按输入价 × 0.1；
/// - 缓存写入溢价 = 写入量 × max(缓存写价 − 输入价, 0)，缺写价按输入价 × 1.25
///   （与预估费用同一兜底，用户决定 Q4）；
/// - 单价不是列价（见 `PriceSource`）的读取量、写入量分别计入兜底计数。
///
/// 单价解析与兜底和 `estimate_cost` 相同；`PriceRates::cache_parts` 是同一公式的按
/// (工具, 模型) 缓存版本，二者由 `price_memo_matches_per_row_estimates_bit_for_bit`
/// 逐位对照（T10.167 评审 F2：改公式须两处同改）。
pub(crate) fn estimate_cache_savings_parts(
    prices: &Value,
    tool: &str,
    model: &str,
    cache_read: i64,
    cache_write: i64,
) -> CacheSavingsParts {
    let (p, source) = lookup_model_price_with_source(prices, tool, model);
    let listed_input = p.get("input").and_then(|v| v.as_f64());
    let p_input = listed_input.unwrap_or(1.0);
    let listed_read_price = p.get("cache_input").and_then(|v| v.as_f64());
    let listed_write_price = p.get("cache_write").and_then(|v| v.as_f64());
    let listed_entry = source == PriceSource::Listed && listed_input.is_some();
    let mut parts = CacheSavingsParts::default();
    if cache_read > 0 {
        let read_price = listed_read_price.unwrap_or(p_input * 0.1);
        parts.read_saved = ((cache_read as f64) / 1_000_000.0) * (p_input - read_price).max(0.0);
        if !(listed_entry && listed_read_price.is_some()) {
            parts.fallback_read_tokens = cache_read;
        }
    }
    if cache_write > 0 {
        let write_price = listed_write_price.unwrap_or(p_input * 1.25);
        parts.write_premium =
            ((cache_write as f64) / 1_000_000.0) * (write_price - p_input).max(0.0);
        if !(listed_entry && listed_write_price.is_some()) {
            parts.fallback_write_tokens = cache_write;
        }
    }
    parts
}

/// 缓存节省的分量（契约 dashboard-stats-v2 §2.4）。逐行求出后按行序相加，不做中间舍入。
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub(crate) struct CacheSavingsParts {
    /// 缓存读取节省：读取量 × max(输入价 − 缓存读价, 0)，即 `cacheSavedUsd`。
    pub read_saved: f64,
    /// 缓存写入溢价：写入量 × max(缓存写价 − 输入价, 0)。
    pub write_premium: f64,
    /// 单价来自兜底（缺列价、工具兜底键、`default` 或自动发现的待核价条目）的读取量。
    pub fallback_read_tokens: i64,
    /// 单价来自兜底的写入量；缺写价时写价按输入价 × 1.25 估算。
    pub fallback_write_tokens: i64,
}

impl CacheSavingsParts {
    pub(crate) fn add(&mut self, other: CacheSavingsParts) {
        self.read_saved += other.read_saved;
        self.write_premium += other.write_premium;
        self.fallback_read_tokens += other.fallback_read_tokens;
        self.fallback_write_tokens += other.fallback_write_tokens;
    }

    /// 缓存净节省 = 缓存读取节省 − 缓存写入溢价，可为负。
    pub(crate) fn net_saved(&self) -> f64 {
        self.read_saved - self.write_premium
    }

    /// `summary.cacheSavings`，按本机当前价格表估算（本机统计与桌面对云端的桥接）。
    /// 只能在缓存读写拆分可证明、输出 `cacheReadTokens/cacheWriteTokens` 的同一分支里调用。
    pub(crate) fn local_prices_json(&self) -> Value {
        json!({
            "readSavedUsd": self.read_saved,
            "writePremiumUsd": self.write_premium,
            "netSavedUsd": self.net_saved(),
            "fallbackPricedReadTokens": self.fallback_read_tokens,
            "fallbackPricedWriteTokens": self.fallback_write_tokens,
            "priceBasis": "local-prices"
        })
    }
}
