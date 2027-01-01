//! 统计聚合与读行：把库里的行按窗口汇总成看板要的形状，以及所有 `token_logs` 读取的入口。
//!
//! 这一层是全仓库**口径最敏感**的地方，三条规则写在这里而不是散在调用方：
//!
//! - **有效 Token = 输入 + 输出**；缓存读与缓存写单列，不并入有效 Token（README 与
//!   Rust scanner 同一口径，Android 与云端都按这个读）；
//! - **窗口内按天补齐**（`initial_trends_at`）：没有数据的那天也要有 0 值，否则曲线会把
//!   间隔两天的点连成一条斜线，看起来像"这两天一直在用"；
//! - **读行走同一个连接**（`read_local_rows_on`）：桌面、CLI、云端聚合都从这一处取数，
//!   快照复用与 overlay 合并因此只有一种实现。

use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::{DateTime, Datelike, Duration, NaiveDateTime};
use chrono_tz::Tz;
use rusqlite::types::Value as SqlValue;
use rusqlite::{params_from_iter, Connection};
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::pricing::CacheSavingsParts;
use crate::stats_query::{EntityKind, NormalizedEntitySelector};
use crate::usage::price_memo::{PriceMemo, RowPrice};
use crate::usage::{
    days_in_month, effective_tokens, gateway_overlay, midnight, storage_boundary,
    storage_timestamp, DayStart, NormalizedStatsQuery, StatRow, StatsRange,
};

pub(crate) fn initial_trends_at(
    range: StatsRange,
    now: NaiveDateTime,
    window_start: Option<NaiveDateTime>,
) -> HashMap<String, Value> {
    let mut trends_map = HashMap::new();

    match range {
        StatsRange::Today => {
            for h in 0..24 {
                let key = format!("{:02}:00", h);
                trends_map.insert(key.clone(), json!({ "date": key }));
            }
        }
        StatsRange::Week => {
            // 周一的起始时刻之前仍是上一周：轴跟着窗口走，并多画出此刻所在的这一天。
            let first = window_start.unwrap_or(now).date();
            let monday = first - Duration::days(first.weekday().num_days_from_monday().into());
            let last = now.date().max(monday + Duration::days(6));
            for day in monday.iter_days().take_while(|day| *day <= last) {
                let key = day.format("%Y-%m-%d").to_string();
                trends_map.insert(key.clone(), json!({ "date": key }));
            }
        }
        StatsRange::Month => {
            let last_day = days_in_month(now.year(), now.month());
            for day in 1..=last_day {
                let key = format!("{}-{:02}-{:02}", now.year(), now.month(), day);
                trends_map.insert(key.clone(), json!({ "date": key }));
            }
        }
        StatsRange::Year => {
            for m in 1..=12 {
                let key = format!("{}-{:02}", now.year(), m);
                trends_map.insert(key.clone(), json!({ "date": key }));
            }
        }
        StatsRange::All => {
            let start = now - Duration::days(30);
            for i in 0..=30 {
                let day = start + Duration::days(i);
                let key = day.format("%Y-%m-%d").to_string();
                trends_map.insert(key.clone(), json!({ "date": key }));
            }
        }
        StatsRange::Custom { start, end, .. } => {
            if start == end {
                for h in 0..24 {
                    let key = format!("{:02}:00", h);
                    trends_map.insert(key.clone(), json!({ "date": key }));
                }
            } else {
                let mut day = start;
                while day <= end {
                    let key = day.format("%Y-%m-%d").to_string();
                    trends_map.insert(key.clone(), json!({ "date": key }));
                    day += Duration::days(1);
                }
            }
        }
    }

    trends_map
}

pub(crate) fn trend_key(range: StatsRange, timestamp: &str, clean_date: &str) -> String {
    if range.uses_hour_buckets() {
        return timestamp
            .get(11..13)
            .map(|h| format!("{}:00", h))
            .unwrap_or_default();
    }
    match range {
        StatsRange::Year => timestamp.get(0..7).unwrap_or_default().to_string(),
        _ => clean_date.to_string(),
    }
}

#[derive(Debug, Clone)]
pub(super) struct SummaryAccumulator {
    pub(super) input: i64,
    pub(super) output: i64,
    pub(super) cached: i64,
    pub(super) cache_read: i64,
    pub(super) cache_write: i64,
    /// 缓存读取节省（即 `cacheSavedUsd`）、写入溢价与兜底计数（T10.183）。
    cache_savings: CacheSavingsParts,
    pub(super) cost: f64,
    pub(super) requests: i64,
    pub(super) cache_split_proven: bool,
}

impl Default for SummaryAccumulator {
    fn default() -> Self {
        Self {
            input: 0,
            output: 0,
            cached: 0,
            cache_read: 0,
            cache_write: 0,
            cache_savings: CacheSavingsParts::default(),
            cost: 0.0,
            requests: 0,
            cache_split_proven: true,
        }
    }
}

impl SummaryAccumulator {
    /// `price` 来自本次调用的 `PriceMemo::row_price`，与逐行 `estimate_cost` /
    /// `estimate_cache_savings_parts` 结果逐位一致（T10.167、T10.183）。
    pub(super) fn add_row(&mut self, row: &StatRow, price: RowPrice) {
        self.input += row.input_tokens;
        self.output += row.output_tokens;
        self.cached += row.cached_tokens;
        self.cache_read += row.cache_read_tokens();
        self.cache_write += row.cache_write_tokens;
        self.cache_savings.add(price.cache);
        self.cache_split_proven &= row.cache_split_is_proven();
        self.cost += price.cost;
        self.requests += 1;
    }

    pub(super) fn effective_tokens(&self) -> i64 {
        effective_tokens(self.input, self.output)
    }

    pub(super) fn as_json(&self) -> Value {
        let effective = self.effective_tokens();
        let average = if self.requests > 0 {
            (effective as f64 / self.requests as f64).round() as i64
        } else {
            0
        };
        let mut summary = json!({
            "totalTokens": effective,
            "inputTokens": self.input,
            "outputTokens": self.output,
            "cachedTokens": self.cached,
            "totalCost": self.cost,
            "totalRequests": self.requests,
            "avgTokensPerReq": average
        });
        if self.cache_split_proven {
            let object = summary
                .as_object_mut()
                .expect("summary accumulator JSON is an object");
            object.insert("cacheReadTokens".to_string(), json!(self.cache_read));
            object.insert("cacheWriteTokens".to_string(), json!(self.cache_write));
            object.insert(
                "cacheSavedUsd".to_string(),
                json!(self.cache_savings.read_saved),
            );
            // 契约 §2.4：与读写拆分同一门槛，缺失即不可得（T10.183）。
            object.insert(
                "cacheSavings".to_string(),
                self.cache_savings.local_prices_json(),
            );
        }
        summary
    }
}

fn sort_entity_distribution(items: &mut [Value]) {
    items.sort_by(|left, right| {
        let left_tokens = left.get("tokens").and_then(Value::as_i64).unwrap_or(0);
        let right_tokens = right.get("tokens").and_then(Value::as_i64).unwrap_or(0);
        right_tokens.cmp(&left_tokens).then_with(|| {
            left.get("value")
                .and_then(Value::as_str)
                .cmp(&right.get("value").and_then(Value::as_str))
        })
    });
}

/// 一维实体分布（工具 / 模型 / 设备）的统一形状；维度只体现在调用方给的键上。
pub(super) fn local_distribution(source: HashMap<&str, SummaryAccumulator>) -> Vec<Value> {
    let mut items = source
        .into_iter()
        .map(|(value, summary)| {
            let mut item = json!({
                "value": value,
                "tokens": summary.effective_tokens(),
                "inputTokens": summary.input,
                "outputTokens": summary.output,
                "cachedTokens": summary.cached,
                "requests": summary.requests,
                "cost": summary.cost
            });
            // 刚构造出来的对象字面量一定是对象：用 `if let` 而不是 `expect`，
            // 这样这里没有一条「不可能发生但要写文案」的分支。
            if summary.cache_split_proven {
                if let Some(object) = item.as_object_mut() {
                    object.insert("cacheWriteTokens".to_string(), json!(summary.cache_write));
                }
            }
            item
        })
        .collect::<Vec<_>>();
    sort_entity_distribution(&mut items);
    items
}

/// 工具或模型在统计窗口内的累计。聚合时只做整数/浮点加法，结束后一次性生成与旧实现
/// 同形的 JSON；此前每行要改写十几个 JSON 字段并为每个字段名分配字符串（T10.167）。
struct WindowTotals<'a> {
    input: i64,
    output: i64,
    cached: i64,
    cache_read: i64,
    cache_write: i64,
    total: i64,
    cost: f64,
    requests: i64,
    cache_split_proven: bool,
    heatmap: HashMap<&'a str, i64>,
    /// 与 `heatmap` 同日期键的逐日记录数与预估费用（契约 §2.6 本机可选扩展）。
    heatmap_requests: HashMap<&'a str, i64>,
    heatmap_cost: HashMap<&'a str, f64>,
    /// 只有工具使用：该工具下各模型的有效 Token。
    models: HashMap<&'a str, i64>,
}

impl<'a> WindowTotals<'a> {
    fn new() -> Self {
        Self {
            input: 0,
            output: 0,
            cached: 0,
            cache_read: 0,
            cache_write: 0,
            total: 0,
            cost: 0.0,
            requests: 0,
            cache_split_proven: true,
            heatmap: HashMap::new(),
            heatmap_requests: HashMap::new(),
            heatmap_cost: HashMap::new(),
            models: HashMap::new(),
        }
    }

    fn add(
        &mut self,
        row: &StatRow,
        total: i64,
        cost: f64,
        cache_split_proven: bool,
        heatmap_date: Option<&'a str>,
    ) {
        self.input += row.input_tokens;
        self.output += row.output_tokens;
        self.cached += row.cached_tokens;
        self.cache_read += row.cache_read_tokens();
        self.cache_write += row.cache_write_tokens;
        self.total += total;
        self.cost += cost;
        self.requests += 1;
        self.cache_split_proven &= cache_split_proven;
        if let Some(date) = heatmap_date {
            *self.heatmap.entry(date).or_insert(0) += total;
            *self.heatmap_requests.entry(date).or_insert(0) += 1;
            *self.heatmap_cost.entry(date).or_insert(0.0) += cost;
        }
    }

    /// 读写拆分不能被每一行证明时，不输出 `cacheRead`/`cacheWrite`（与旧实现一致）。
    fn into_json(self, name: &str, include_models: bool) -> Value {
        let mut object = Map::new();
        object.insert("name".to_string(), json!(name));
        object.insert("input".to_string(), json!(self.input));
        object.insert("output".to_string(), json!(self.output));
        object.insert("cached".to_string(), json!(self.cached));
        if self.cache_split_proven {
            object.insert("cacheRead".to_string(), json!(self.cache_read));
            object.insert("cacheWrite".to_string(), json!(self.cache_write));
        }
        object.insert("total".to_string(), json!(self.total));
        object.insert("cost".to_string(), json!(self.cost));
        object.insert("requests".to_string(), json!(self.requests));
        object.insert("heatmap".to_string(), json_counts(self.heatmap));
        object.insert(
            "heatmapRequests".to_string(),
            json_counts(self.heatmap_requests),
        );
        object.insert("heatmapCost".to_string(), json_amounts(self.heatmap_cost));
        if include_models {
            object.insert("models".to_string(), json_counts(self.models));
        }
        Value::Object(object)
    }
}

fn json_amounts(amounts: HashMap<&str, f64>) -> Value {
    Value::Object(
        amounts
            .into_iter()
            .map(|(key, value)| (key.to_string(), json!((value * 1e6).round() / 1e6)))
            .collect(),
    )
}

fn json_counts(counts: HashMap<&str, i64>) -> Value {
    Value::Object(
        counts
            .into_iter()
            .map(|(key, value)| (key.to_string(), json!(value)))
            .collect(),
    )
}

/// 契约 §2.7：按网关供应商（账号）拆分本期用量。只有网关与导入行带供应商，
/// 扫描行不计入任何账号；口径与 `tools[*]` 相同（逐行估价、同一窗口）。
pub(crate) fn aggregate_provider_split(
    rows: &[StatRow],
    providers: &HashMap<i64, String>,
    prices: &Value,
    filter_start: Option<NaiveDateTime>,
    filter_end: NaiveDateTime,
) -> Value {
    let filter_start = filter_start.map(storage_timestamp);
    let filter_end = storage_timestamp(filter_end);
    let mut memo = PriceMemo::new(prices);
    let mut totals: HashMap<&str, WindowTotals> = HashMap::new();
    for row in rows {
        let Some(provider) = providers
            .get(&row.id)
            .filter(|provider| !provider.is_empty())
        else {
            continue;
        };
        if filter_start
            .as_ref()
            .is_some_and(|start| row.timestamp < *start)
            || row.timestamp > filter_end
        {
            continue;
        }
        let clean_date = row.timestamp.split_whitespace().next().unwrap_or("");
        let price = memo.row_price(row);
        totals
            .entry(provider.as_str())
            .or_insert_with(WindowTotals::new)
            .add(
                row,
                effective_tokens(row.input_tokens, row.output_tokens),
                price.cost,
                row.cache_split_is_proven(),
                (clean_date.len() == 10).then_some(clean_date),
            );
    }
    Value::Object(
        totals
            .into_iter()
            .map(|(name, totals)| (name.to_string(), totals.into_json(name, false)))
            .collect(),
    )
}

/// 契约 §2.8：本期带 Context 构成的网关行的构成合计与输入合计，读者据此求平均构成。
/// 没有这样的行时为 `None`，不输出空对象。
pub(crate) fn aggregate_context_composition(
    rows: &[StatRow],
    contexts: &HashMap<i64, crate::gateway::ContextSize>,
    filter_start: Option<NaiveDateTime>,
    filter_end: NaiveDateTime,
) -> Option<Value> {
    let filter_start = filter_start.map(storage_timestamp);
    let filter_end = storage_timestamp(filter_end);
    let mut sum = crate::gateway::ContextSize::default();
    let (mut requests, mut prompt_tokens) = (0_i64, 0_i64);
    for row in rows {
        let Some(context) = contexts.get(&row.id) else {
            continue;
        };
        if filter_start
            .as_ref()
            .is_some_and(|start| row.timestamp < *start)
            || row.timestamp > filter_end
        {
            continue;
        }
        requests += 1;
        prompt_tokens += row.input_tokens.max(0) + row.cached_tokens.max(0);
        sum.system_bytes += context.system_bytes;
        sum.tools_bytes += context.tools_bytes;
        sum.history_bytes += context.history_bytes;
        sum.tool_results_bytes += context.tool_results_bytes;
        sum.attachments_bytes += context.attachments_bytes;
        sum.messages += context.messages;
        sum.tool_results += context.tool_results;
        sum.attachments += context.attachments;
    }
    if requests == 0 {
        return None;
    }
    let mut value = json!(sum);
    value["requests"] = json!(requests);
    value["promptTokens"] = json!(prompt_tokens);
    Some(value)
}

pub(super) fn aggregate_rows_for_window(
    rows: &[StatRow],
    range: StatsRange,
    prices: &Value,
    now: NaiveDateTime,
    filter_start: Option<NaiveDateTime>,
    filter_end: NaiveDateTime,
) -> Value {
    let mut trends_map = initial_trends_at(range, now, filter_start);
    let filter_start = filter_start.map(storage_timestamp);
    let filter_end = storage_timestamp(filter_end);
    // 与 `trends_map` 同键：每个趋势桶里各工具的有效 Token。
    let mut trend_tokens: HashMap<String, HashMap<&str, i64>> = trends_map
        .keys()
        .map(|key| (key.clone(), HashMap::new()))
        .collect();
    // 同一批桶里各工具的预估费用（契约 §2.1 `trendCosts`），与汇总费用用同一次估价。
    let mut trend_costs: HashMap<String, HashMap<&str, f64>> = HashMap::new();

    let mut summary_input = 0;
    let mut summary_output = 0;
    let mut summary_cached = 0;
    let mut summary_cache_read = 0;
    let mut summary_cache_write = 0;
    // 缓存读取节省（即 `cacheSavedUsd`）、写入溢价与兜底计数（T10.183）。
    let mut summary_cache_savings = CacheSavingsParts::default();
    let mut summary_cache_split_proven = true;
    let mut summary_cost = 0.0;
    let mut summary_requests = 0;
    let mut summary_tokens = 0;

    let mut tools: HashMap<&str, WindowTotals> = HashMap::new();
    let mut models: HashMap<&str, WindowTotals> = HashMap::new();
    let mut heatmap_map: HashMap<&str, i64> = HashMap::new();
    let mut heatmap_requests: HashMap<&str, i64> = HashMap::new();
    let mut heatmap_cost: HashMap<&str, f64> = HashMap::new();
    let mut history_list = Vec::new();
    let mut active_tools: HashSet<&str> = HashSet::new();
    let mut machine_stats: HashMap<&str, SummaryAccumulator> = HashMap::new();
    // 每个 (工具, 模型) 只做一次价格匹配；此前每行最多匹配 4 次（T10.167）。
    let mut memo = PriceMemo::new(prices);

    for row in rows {
        let row_total = effective_tokens(row.input_tokens, row.output_tokens);
        let clean_date = row.timestamp.split_whitespace().next().unwrap_or("");

        let passed_filter = filter_start
            .as_ref()
            .map(|start| row.timestamp >= *start)
            .unwrap_or(true)
            && row.timestamp <= filter_end;

        if !passed_filter {
            continue;
        }
        // 只给窗口内的行估价：窗口外（同期对比的上一期）的行此前也会被估价后丢弃。
        let price = memo.row_price(row);
        let row_cost = price.cost;
        let row_cache_split_proven = row.cache_split_is_proven();
        let heatmap_date = (clean_date.len() == 10).then_some(clean_date);

        active_tools.insert(row.tool.as_str());
        if !row.machine_id.is_empty() {
            machine_stats
                .entry(row.machine_id.as_str())
                .or_default()
                .add_row(row, price);
        }

        if let Some(date) = heatmap_date {
            *heatmap_map.entry(date).or_insert(0) += row_total;
            *heatmap_requests.entry(date).or_insert(0) += 1;
            *heatmap_cost.entry(date).or_insert(0.0) += row_cost;
        }

        let tool = tools
            .entry(row.tool.as_str())
            .or_insert_with(WindowTotals::new);
        tool.add(
            row,
            row_total,
            row_cost,
            row_cache_split_proven,
            heatmap_date,
        );
        // Keep the model distribution in the same period as the tool's
        // input/output/total values. Previously this ran before the range
        // filter and silently mixed all-time models into period cards.
        *tool.models.entry(row.model.as_str()).or_insert(0) += row_total;
        models
            .entry(row.model.as_str())
            .or_insert_with(WindowTotals::new)
            .add(
                row,
                row_total,
                row_cost,
                row_cache_split_proven,
                heatmap_date,
            );

        summary_input += row.input_tokens;
        summary_output += row.output_tokens;
        summary_cached += row.cached_tokens;
        summary_cache_read += row.cache_read_tokens();
        summary_cache_write += row.cache_write_tokens;
        summary_cache_savings.add(price.cache);
        summary_cache_split_proven &= row_cache_split_proven;
        summary_cost += row_cost;
        summary_requests += 1;
        summary_tokens += row_total;

        let key = trend_key(range, &row.timestamp, clean_date);
        if let Some(bucket) = trend_tokens.get_mut(&key) {
            *bucket.entry(row.tool.as_str()).or_insert(0) += row_total;
            *trend_costs
                .entry(key)
                .or_default()
                .entry(row.tool.as_str())
                .or_insert(0.0) += row_cost;
        }

        if history_list.len() < 200 {
            let mut history_item = json!({
                "id": row.id,
                "tool": row.tool,
                "model": row.model,
                "inputTokens": row.input_tokens,
                "outputTokens": row.output_tokens,
                "cachedTokens": row.cached_tokens,
                "cost": row_cost,
                "timestamp": row.timestamp,
                "sessionId": row.session_id,
                "machineId": row.machine_id
            });
            if row_cache_split_proven {
                let item = history_item
                    .as_object_mut()
                    .expect("local history item is an object");
                item.insert(
                    "cacheReadTokens".to_string(),
                    json!(row.cache_read_tokens()),
                );
                item.insert(
                    "cacheWriteTokens".to_string(),
                    json!(row.cache_write_tokens),
                );
            }
            if let Some(provenance) = &row.usage_provenance {
                history_item["usageProvenance"] = json!(provenance);
            }
            history_list.push(history_item);
        }
    }

    let tools_stats: Map<String, Value> = tools
        .into_iter()
        .map(|(name, totals)| (name.to_string(), totals.into_json(name, true)))
        .collect();
    let models_stats: Map<String, Value> = models
        .into_iter()
        .map(|(name, totals)| (name.to_string(), totals.into_json(name, false)))
        .collect();

    let mut trends_list = Vec::new();
    let mut trend_costs_list = Vec::new();
    let mut sorted_keys: Vec<String> = trends_map.keys().cloned().collect();
    sorted_keys.sort();
    for key in sorted_keys {
        let mut trend_val = trends_map.remove(&key).unwrap();
        let trend_obj = trend_val.as_object_mut().unwrap();
        for (tool, tokens) in trend_tokens.remove(&key).unwrap_or_default() {
            trend_obj.insert(tool.to_string(), json!(tokens));
        }
        for tool in &active_tools {
            if !trend_obj.contains_key(*tool) {
                trend_obj.insert(tool.to_string(), json!(0));
            }
        }
        trends_list.push(trend_val);
        let mut costs = json_amounts(trend_costs.remove(&key).unwrap_or_default());
        costs["date"] = json!(key);
        trend_costs_list.push(costs);
    }

    let avg_tokens = if summary_requests > 0 {
        (summary_tokens as f64 / summary_requests as f64).round() as i64
    } else {
        0
    };

    let mut machine_list: Vec<String> = machine_stats
        .keys()
        .map(|machine| machine.to_string())
        .collect();
    machine_list.sort();
    let machine_distribution = local_distribution(machine_stats);

    let mut summary = json!({
        // totalTokens is the effective volume (input + output); cache remains
        // combined unless every cached row proves the read/write split.
        "totalTokens": summary_tokens,
        "inputTokens": summary_input,
        "outputTokens": summary_output,
        "cachedTokens": summary_cached,
        "totalCost": summary_cost,
        "totalRequests": summary_requests,
        "avgTokensPerReq": avg_tokens
    });
    if summary_cache_split_proven {
        let object = summary.as_object_mut().expect("local summary is an object");
        object.insert("cacheReadTokens".to_string(), json!(summary_cache_read));
        object.insert("cacheWriteTokens".to_string(), json!(summary_cache_write));
        object.insert(
            "cacheSavedUsd".to_string(),
            json!(summary_cache_savings.read_saved),
        );
        // 契约 §2.4：与读写拆分同一门槛，缺失即不可得（T10.183）。
        object.insert(
            "cacheSavings".to_string(),
            summary_cache_savings.local_prices_json(),
        );
    }

    // 逐个移入，不经 `json!` 宏对大对象再深拷贝一遍。
    let mut stats = Map::new();
    stats.insert("summary".to_string(), summary);
    stats.insert("tools".to_string(), Value::Object(tools_stats));
    stats.insert("models".to_string(), Value::Object(models_stats));
    stats.insert("trends".to_string(), Value::Array(trends_list));
    stats.insert("trendCosts".to_string(), Value::Array(trend_costs_list));
    stats.insert("heatmap".to_string(), json_counts(heatmap_map));
    stats.insert("heatmapRequests".to_string(), json_counts(heatmap_requests));
    stats.insert("heatmapCost".to_string(), json_amounts(heatmap_cost));
    stats.insert("history".to_string(), Value::Array(history_list));
    stats.insert("machines".to_string(), json!(machine_list));
    stats.insert(
        "machineDistribution".to_string(),
        Value::Array(machine_distribution),
    );
    Value::Object(stats)
}

fn append_dimension_filter(
    sql: &mut String,
    values: &mut Vec<SqlValue>,
    column: &str,
    selected: &[String],
) {
    if selected.is_empty() {
        return;
    }
    sql.push_str(" AND ");
    sql.push_str(column);
    sql.push_str(" IN (");
    sql.push_str(&vec!["?"; selected.len()].join(","));
    sql.push(')');
    values.extend(selected.iter().cloned().map(SqlValue::Text));
}

pub(super) fn append_search_filter(
    sql: &mut String,
    values: &mut Vec<SqlValue>,
    search: Option<&str>,
) {
    let Some(search) = search else {
        return;
    };
    let columns = ["tool", "model", "machine_id", "session_id"];
    sql.push_str(" AND (");
    for (index, column) in columns.iter().enumerate() {
        if index > 0 {
            sql.push_str(" OR ");
        }
        if search.is_ascii() {
            sql.push_str("instr(lower(");
            sql.push_str(column);
            sql.push_str("), lower(?)) > 0");
        } else {
            sql.push_str("instr(");
            sql.push_str(column);
            sql.push_str(", ?) > 0");
        }
        values.push(SqlValue::Text(search.to_string()));
    }
    sql.push(')');
}

pub(crate) fn append_stats_filters_with_entity(
    sql: &mut String,
    values: &mut Vec<SqlValue>,
    start: Option<&DateTime<Tz>>,
    end: &DateTime<Tz>,
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
) {
    if let Some(start) = start {
        sql.push_str(" AND timestamp >= ?");
        values.push(SqlValue::Text(storage_timestamp(storage_boundary(start))));
    }
    sql.push_str(" AND timestamp <= ?");
    values.push(SqlValue::Text(storage_timestamp(storage_boundary(end))));
    append_dimension_filter(sql, values, "machine_id", &query.machines);
    append_dimension_filter(sql, values, "tool", &query.tools);
    append_dimension_filter(sql, values, "model", &query.models);
    if let Some(entity) = entity {
        match entity.kind {
            EntityKind::Tool => sql.push_str(" AND tool = ?"),
            EntityKind::Model => sql.push_str(" AND model = ?"),
        }
        values.push(SqlValue::Text(entity.id.clone()));
    }
    if !query.providers.is_empty() {
        // 供应商只记在网关与导入行上，扫描行没有账号，按账号筛选时不出现。
        sql.push_str(" AND id IN (SELECT id FROM temp.gw_rows WHERE provider IN (");
        sql.push_str(&vec!["?"; query.providers.len()].join(","));
        sql.push_str("))");
        values.extend(query.providers.iter().cloned().map(SqlValue::Text));
    }
    append_search_filter(sql, values, query.search.as_deref());
}

/// 明细行查询的列清单——也是 SQL 与 `map_stat_row` 之间的契约。
///
/// `map_stat_row` 的索引按这里的顺序取，错位不会编译失败，所以列清单只写这一份。
pub(super) const STAT_ROW_SELECT: &str = "SELECT id, tool, model, input_tokens, output_tokens, cached_tokens, \
     cache_write_tokens, timestamp, session_id, cost_usd, machine_id, cache_write_known, usage_provenance \
     FROM token_logs WHERE 1 = 1";

pub(crate) fn map_stat_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<StatRow> {
    Ok(StatRow {
        pricing_timestamp: None,
        id: row.get(0)?,
        tool: row.get(1)?,
        model: row.get(2)?,
        input_tokens: row.get(3)?,
        output_tokens: row.get(4)?,
        cached_tokens: row.get(5)?,
        cache_write_tokens: row.get(6)?,
        cache_write_known: row.get(11)?,
        usage_provenance: row.get(12)?,
        timestamp: row.get(7)?,
        session_id: row.get(8)?,
        cost_usd: row.get(9)?,
        machine_id: row.get(10)?,
    })
}

pub(super) fn read_local_rows_filtered(
    db_path: &Path,
    query: &NormalizedStatsQuery,
    start: Option<&DateTime<Tz>>,
    end: &DateTime<Tz>,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<Vec<StatRow>, String> {
    let conn = gateway_overlay::open_stats_connection(db_path)?;
    read_local_rows_on(&conn, query, start, end, entity)
}

pub(crate) fn read_local_rows_on(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    start: Option<&DateTime<Tz>>,
    end: &DateTime<Tz>,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<Vec<StatRow>, String> {
    let mut sql = STAT_ROW_SELECT.to_string();
    let mut values = Vec::new();
    append_stats_filters_with_entity(&mut sql, &mut values, start, end, query, entity);
    sql.push_str(" ORDER BY timestamp DESC, id DESC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(values.iter()), map_stat_row)
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// 合并账本里 `[start, end)` 的有效 Token，按存储时间（本机钟面）的一段前缀分组。
fn sum_tokens_by(
    conn: &Connection,
    key: &str,
    start: NaiveDateTime,
    end: NaiveDateTime,
) -> rusqlite::Result<Vec<(String, i64)>> {
    conn.prepare(&format!(
        "SELECT {key}, SUM(input_tokens + output_tokens) FROM token_logs \
         WHERE timestamp >= ?1 AND timestamp < ?2 GROUP BY 1 ORDER BY 1"
    ))?
    .query_map([storage_timestamp(start), storage_timestamp(end)], |row| {
        Ok((row.get(0)?, row.get(1)?))
    })?
    .collect()
}

/// 今日统计之外、画背景要的历史：Stats v2 的今日范围不带这两样。
pub(crate) struct LocalTokenHistory {
    /// 前一整天的有效 Token，下标是钟面小时。
    pub(crate) previous_day_hours: Vec<i64>,
    /// 最近 52 周逐个日历日的有效 Token（日期键与看板热力图同一口径）。
    pub(crate) days: Vec<(String, i64)>,
}

pub(crate) fn local_token_history(
    app: &AppContext,
    now: NaiveDateTime,
    day_start: DayStart,
) -> Result<LocalTokenHistory, String> {
    let conn = gateway_overlay::open_stats_connection(&app.db_path())?;
    let today = day_start.day_of(now);
    let hours = sum_tokens_by(
        &conn,
        "substr(timestamp, 12, 2)",
        day_start.begins(today - Duration::days(1)),
        day_start.begins(today),
    )
    .map_err(|error| error.to_string())?;
    let mut previous_day_hours = vec![0; 24];
    for (hour, tokens) in hours {
        if let Some(slot) = hour
            .parse::<usize>()
            .ok()
            .and_then(|hour| previous_day_hours.get_mut(hour))
        {
            *slot = tokens;
        }
    }
    let days = sum_tokens_by(
        &conn,
        "substr(timestamp, 1, 10)",
        midnight(now.date() - Duration::weeks(52)),
        now + Duration::seconds(1),
    )
    .map_err(|error| error.to_string())?;
    Ok(LocalTokenHistory {
        previous_day_hours,
        days,
    })
}
