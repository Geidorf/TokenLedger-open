use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Datelike, Local, NaiveDate};
use chrono_tz::Tz;
use rusqlite::params_from_iter;
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::stats_query::{normalize_filters, EntityKind, NormalizedEntitySelector};
use crate::usage::price_memo::PriceMemo;
use crate::usage::{
    append_stats_filters_with_entity, effective_tokens, gateway_overlay,
    get_local_stats_v2_snapshot_with_entity_at, get_usage_details_normalized_at, midnight,
    resolve_wall_time, storage_timestamp, timestamp_in_timezone, BoundarySide,
    EntityDashboardQuery, LocalStatsQuery, NormalizedStatsQuery, QueryBounds, StatRow, StatsScope,
    SummaryAccumulator,
};

#[derive(Debug, Clone)]
pub(crate) struct NormalizedEntityRequest {
    pub(crate) query: NormalizedStatsQuery,
    pub(crate) entity: NormalizedEntitySelector,
}

impl NormalizedEntityRequest {
    /// T10.185: same structural exclusion as `legacy_dashboard_representable` —
    /// the legacy entity RPC has no `start`/`end` parameters, so custom ranges
    /// never fall back to it.
    pub(crate) fn legacy_representable(&self) -> bool {
        if self.query.range.custom_bounds().is_some() {
            return false;
        }
        if self.query.machines.len() > 1 || self.query.search.is_some() {
            return false;
        }
        match self.entity.kind {
            EntityKind::Model => self.query.tools.len() <= 1 && self.query.models.is_empty(),
            EntityKind::Tool => self.query.tools.is_empty() && self.query.models.is_empty(),
        }
    }
}

pub(crate) fn normalize_entity_query(
    raw: &EntityDashboardQuery,
) -> Result<NormalizedEntityRequest, String> {
    let (entity, query_tools, query_models, query_tool, query_model) = if let Some(entity) =
        raw.entity.clone()
    {
        (
            NormalizedEntitySelector::from_input(entity)?,
            raw.tools.clone(),
            raw.models.clone(),
            raw.tool.clone(),
            raw.model.clone(),
        )
    } else {
        let legacy = normalize_filters(
            None,
            None,
            None,
            raw.tool.clone(),
            None,
            raw.model.clone(),
            None,
        )?;
        if raw.tools.as_ref().is_some_and(|values| !values.is_empty())
            || raw.models.as_ref().is_some_and(|values| !values.is_empty())
        {
            return Err(
                    "entity-selector-required: plural tool/model filters require entity.kind + entity.id"
                        .to_string(),
                );
        }
        let entity = if let Some(model) = legacy.models.first() {
            NormalizedEntitySelector {
                kind: EntityKind::Model,
                id: model.clone(),
            }
        } else if let Some(tool) = legacy.tools.first() {
            NormalizedEntitySelector {
                kind: EntityKind::Tool,
                id: tool.clone(),
            }
        } else {
            return Err(
                "entity-selector-required: entity dashboard requires a tool or model".to_string(),
            );
        };
        let tools = (entity.kind == EntityKind::Model).then(|| legacy.tools.clone());
        (entity, tools, Some(Vec::new()), None, None)
    };

    let query = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: raw.range.clone(),
        timezone: raw.timezone.clone(),
        machines: raw.machines.clone(),
        machine: raw.machine.clone(),
        tools: query_tools,
        tool: query_tool,
        models: query_models,
        model: query_model,
        search: raw.search.clone(),
        token_mode: raw.token_mode.clone(),
        start: raw.start.clone(),
        end: raw.end.clone(),
    })?;
    match entity.kind {
        EntityKind::Tool if !query.tools.is_empty() => {
            return Err("entity-query-conflict: tools must be empty for a tool entity".to_string())
        }
        EntityKind::Model if !query.models.is_empty() => {
            return Err(
                "entity-query-conflict: models must be empty for a model entity".to_string(),
            )
        }
        _ => {}
    }
    Ok(NormalizedEntityRequest { query, entity })
}

pub(crate) struct LocalEntityMetrics {
    pub(crate) composition: Value,
    pub(crate) heatmap: Value,
    pub(crate) peak: Value,
    pub(crate) activity: Value,
}

pub(super) fn sort_entity_distribution(items: &mut [Value]) {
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

/// 聚合时用借用的键，出结果前再转成分布函数需要的 `String` 键（条目数很少）。
pub(super) fn owned_keys(
    source: HashMap<&str, SummaryAccumulator>,
) -> HashMap<String, SummaryAccumulator> {
    source
        .into_iter()
        .map(|(key, summary)| (key.to_string(), summary))
        .collect()
}

/// 一维实体分布（工具 / 模型 / 设备…）的统一形状。
///
/// 此前有两个函数 `local_token_distribution` 与 `local_machine_distribution`，
/// 除了 `.expect()` 里那句 panic 文案外**逐字相同**。分布形状不随维度变化，
/// 维度只体现在调用方给的键上，所以这里只需要一个实现。
/// 明细行查询的列清单——也是 SQL 与 `map_stat_row` 之间的契约。
///
/// 这份清单此前在两处查询里逐字重复。加一个列而只改一处，另一处会静默少读一个字段，
/// 而 `map_stat_row` 的索引是按顺序取的，错位不会编译失败。
pub(super) const STAT_ROW_SELECT: &str = "SELECT id, tool, model, input_tokens, output_tokens, cached_tokens, \
     cache_write_tokens, timestamp, session_id, cost_usd, machine_id, cache_write_known, usage_provenance \
     FROM token_logs WHERE 1 = 1";

pub(super) fn local_distribution(source: HashMap<String, SummaryAccumulator>) -> Vec<Value> {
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

pub(super) fn query_local_entity_heatmap(
    app: &AppContext,
    query: &NormalizedStatsQuery,
    entity: &NormalizedEntitySelector,
    now: &DateTime<Tz>,
) -> Result<Value, String> {
    let year_start = resolve_wall_time(
        query.tz,
        midnight(NaiveDate::from_ymd_opt(now.year(), 1, 1).expect("year start is a valid date")),
        BoundarySide::Start,
    )?;
    let db_path = app.db_path();
    let conn = gateway_overlay::open_stats_connection(&db_path)?;
    let mut sql = "SELECT timestamp, input_tokens, output_tokens \
                   FROM token_logs WHERE 1 = 1"
        .to_string();
    let mut values = Vec::new();
    append_stats_filters_with_entity(
        &mut sql,
        &mut values,
        Some(&year_start),
        now,
        query,
        Some(entity),
    );
    let mut stmt = conn.prepare(&sql).map_err(|error| error.to_string())?;
    let mut rows = stmt
        .query(params_from_iter(values.iter()))
        .map_err(|error| error.to_string())?;
    let mut heatmap = Map::new();
    while let Some(row) = rows.next().map_err(|error| error.to_string())? {
        let timestamp: String = row.get(0).map_err(|error| error.to_string())?;
        let input: i64 = row.get(1).map_err(|error| error.to_string())?;
        let output: i64 = row.get(2).map_err(|error| error.to_string())?;
        let date = timestamp_in_timezone(&timestamp, query.tz)?
            .date_naive()
            .to_string();
        let total = heatmap.get(&date).and_then(Value::as_i64).unwrap_or(0)
            + effective_tokens(input, output);
        heatmap.insert(date, json!(total));
    }
    Ok(Value::Object(heatmap))
}

pub(crate) fn build_local_entity_metrics(
    rows: &[StatRow],
    bounds: &QueryBounds,
    query: &NormalizedStatsQuery,
    prices: &Value,
    heatmap: Value,
) -> LocalEntityMetrics {
    let current_start = bounds
        .current_start
        .as_ref()
        .map(|value| storage_timestamp(value.naive_local()));
    let current_end = storage_timestamp(bounds.current_end.naive_local());
    // 键直接借用行里的字符串，行内不再为每个桶克隆一次（T10.167）。
    let mut tools = HashMap::<&str, SummaryAccumulator>::new();
    let mut models = HashMap::<&str, SummaryAccumulator>::new();
    let mut machines = HashMap::<&str, SummaryAccumulator>::new();
    // 小时桶以两字节的 "HH" 为键、输出时再补 ":00"：前缀等长，比较顺序与 "HH:00" 相同。
    let mut peaks = HashMap::<&str, SummaryAccumulator>::new();
    let hour_buckets = query.range.uses_hour_buckets();
    let mut active_days = HashSet::<&str>::new();
    let mut first_seen_at: Option<&str> = None;
    let mut last_seen_at: Option<&str> = None;
    // 同一行计入工具、模型、设备与峰值四个桶，价格只算一次（T10.167）。
    let mut memo = PriceMemo::new(prices);

    for row in rows {
        if current_start
            .as_ref()
            .is_some_and(|start| row.timestamp < *start)
            || row.timestamp > current_end
        {
            continue;
        }
        let Some(date) = row.timestamp.get(..10) else {
            continue;
        };
        let price = memo.row_price(row);
        tools
            .entry(row.tool.as_str())
            .or_default()
            .add_row(row, price);
        models
            .entry(row.model.as_str())
            .or_default()
            .add_row(row, price);
        if !row.machine_id.trim().is_empty() {
            machines
                .entry(row.machine_id.as_str())
                .or_default()
                .add_row(row, price);
        }
        let bucket = if hour_buckets {
            row.timestamp.get(11..13)
        } else {
            Some(date)
        };
        if let Some(bucket) = bucket {
            peaks.entry(bucket).or_default().add_row(row, price);
        }
        active_days.insert(date);
        let timestamp = row.timestamp.as_str();
        if first_seen_at.is_none_or(|first| timestamp < first) {
            first_seen_at = Some(timestamp);
        }
        if last_seen_at.is_none_or(|last| timestamp > last) {
            last_seen_at = Some(timestamp);
        }
    }

    let peak = peaks
        .into_iter()
        .max_by(|(left_bucket, left), (right_bucket, right)| {
            left.effective_tokens()
                .cmp(&right.effective_tokens())
                .then_with(|| right_bucket.cmp(left_bucket))
        })
        .map(|(bucket, summary)| {
            let bucket = if hour_buckets {
                format!("{bucket}:00")
            } else {
                bucket.to_string()
            };
            json!({
                "bucket": bucket,
                "tokens": summary.effective_tokens(),
                "requests": summary.requests,
                "cost": summary.cost
            })
        })
        .unwrap_or_else(|| json!({}));

    LocalEntityMetrics {
        composition: json!({
            "tools": local_distribution(owned_keys(tools)),
            "models": local_distribution(owned_keys(models)),
            "machines": local_distribution(owned_keys(machines))
        }),
        heatmap,
        peak,
        activity: json!({
            "activeDays": active_days.len(),
            "firstSeenAt": first_seen_at,
            "lastSeenAt": last_seen_at
        }),
    }
}

pub(crate) fn build_local_entity_dashboard(
    stats: Value,
    details: Value,
    request: &NormalizedEntityRequest,
    metrics: LocalEntityMetrics,
) -> Result<Value, String> {
    let summary = stats
        .get("summary")
        .cloned()
        .ok_or_else(|| "local entity stats response is missing summary".to_string())?;
    let comparison = stats.get("comparison").cloned().unwrap_or(Value::Null);
    let mut meta = stats.get("meta").cloned().unwrap_or_else(|| json!({}));
    let meta_object = meta
        .as_object_mut()
        .ok_or_else(|| "local entity stats meta is invalid".to_string())?;
    meta_object.insert("scope".to_string(), json!(StatsScope::Local.as_str()));
    meta_object.insert(
        "capabilities".to_string(),
        json!({
            "comparison": !comparison.is_null(),
            "detailPagination": true,
            "entityDashboard": true,
            "multiFilterSearch": true,
            "quotaSnapshots": false,
            "cacheSavings": true
        }),
    );

    let compatibility_tool = match request.entity.kind {
        EntityKind::Tool => Some(request.entity.id.as_str()),
        EntityKind::Model => request.query.single_tool(),
    };
    let compatibility_model =
        (request.entity.kind == EntityKind::Model).then_some(request.entity.id.as_str());

    Ok(json!({
        "entity": {
            "kind": request.entity.kind.as_str(),
            "id": request.entity.id,
            "tool": compatibility_tool,
            "model": compatibility_model
        },
        "summary": summary,
        "comparison": comparison,
        "composition": metrics.composition,
        "heatmap": metrics.heatmap,
        "peak": metrics.peak,
        "activity": metrics.activity,
        "historyPage": details,
        "granularity": "request",
        "meta": meta
    }))
}

pub(super) fn get_local_entity_dashboard_impl_at(
    app: &AppContext,
    query: EntityDashboardQuery,
    now: DateTime<Local>,
) -> Result<Value, String> {
    let request = normalize_entity_query(&query)?;
    let snapshot = get_local_stats_v2_snapshot_with_entity_at(
        app,
        request.query.clone(),
        Some(&request.entity),
        now,
    )?;
    let heatmap =
        query_local_entity_heatmap(app, &snapshot.query, &request.entity, &snapshot.zoned_now)?;
    let metrics = build_local_entity_metrics(
        &snapshot.rows,
        &snapshot.bounds,
        &snapshot.query,
        &snapshot.prices,
        heatmap,
    );
    let details = get_usage_details_normalized_at(
        app,
        snapshot.query.clone(),
        Some(&request.entity),
        None,
        20,
        now,
    )?;
    build_local_entity_dashboard(snapshot.stats, details, &request, metrics)
}

pub fn get_local_entity_dashboard_impl(
    app: &AppContext,
    query: EntityDashboardQuery,
) -> Result<Value, String> {
    get_local_entity_dashboard_impl_at(app, query, Local::now())
}
