use std::path::Path;

use chrono::{DateTime, Local, NaiveDateTime};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params_from_iter, Connection};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::db;
use crate::pricing::load_prices;
use crate::stats_query::{
    ascii_trim, fingerprint_json, NormalizedEntitySelector, MAX_CURSOR_BYTES,
};
use crate::usage::price_memo::PriceMemo;
use crate::usage::{
    append_stats_filters_with_entity, entity_json, gateway_overlay, map_stat_row, query_bounds,
    singular_compat_value, timestamp_in_timezone, DayStart, LocalStatsQuery, NormalizedStatsQuery,
    QueryBounds, StatRow, StatsScope, SummaryAccumulator, UsageDetailsQuery, STAT_ROW_SELECT,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct DetailCursor {
    timestamp: String,
    id: i64,
}

fn decode_hex(value: &str) -> Result<Vec<u8>, String> {
    if !value.len().is_multiple_of(2) {
        return Err("detail cursor has invalid hex length".to_string());
    }
    fn nibble(value: u8) -> Option<u8> {
        match value {
            b'0'..=b'9' => Some(value - b'0'),
            b'a'..=b'f' => Some(value - b'a' + 10),
            b'A'..=b'F' => Some(value - b'A' + 10),
            _ => None,
        }
    }
    value
        .as_bytes()
        .chunks_exact(2)
        .map(|pair| {
            let high = nibble(pair[0]).ok_or_else(|| "detail cursor is not hex".to_string())?;
            let low = nibble(pair[1]).ok_or_else(|| "detail cursor is not hex".to_string())?;
            Ok((high << 4) | low)
        })
        .collect()
}

/// 游标只在同一个时间窗里有效：起始时刻被改、或翻页途中跨过零点，窗口起点会移动，
/// 接着翻就会把两天的记录混在一起或提前结束。所以指纹除查询条件外还包含窗口起点；
/// 终点是「现在」，每页都在变，新增的行只会出现在已翻过的前面，不参与。
fn cursor_fingerprint(
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    bounds: &QueryBounds,
) -> String {
    let query_fingerprint = query.fingerprint(entity);
    match &bounds.current_start {
        Some(start) => fingerprint_json(&json!([query_fingerprint, start.to_rfc3339()])),
        None => query_fingerprint,
    }
}

pub(super) fn encode_detail_cursor(
    row: &StatRow,
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    bounds: &QueryBounds,
) -> String {
    format!(
        "v2.{}.{}.{}",
        cursor_fingerprint(query, entity, bounds),
        crate::stable_hash::hex(row.timestamp.as_bytes()),
        row.id
    )
}

pub(super) fn decode_detail_cursor(
    value: &str,
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    bounds: &QueryBounds,
) -> Result<DetailCursor, String> {
    if value.len() > MAX_CURSOR_BYTES {
        return Err("detail cursor is too long".to_string());
    }
    let mut parts = value.split('.');
    if parts.next() != Some("v2") {
        return Err("unsupported detail cursor version".to_string());
    }
    let fingerprint = parts
        .next()
        .ok_or_else(|| "detail cursor is missing query fingerprint".to_string())?;
    if fingerprint != cursor_fingerprint(query, entity, bounds) {
        return Err("detail cursor query fingerprint does not match".to_string());
    }
    let timestamp_hex = parts
        .next()
        .ok_or_else(|| "detail cursor is missing timestamp".to_string())?;
    let id = parts
        .next()
        .ok_or_else(|| "detail cursor is missing id".to_string())?
        .parse::<i64>()
        .map_err(|_| "detail cursor id is invalid".to_string())?;
    // 网关与导入行的 id 是负数，翻页可能停在这样的行上。
    if parts.next().is_some() || id == 0 {
        return Err("detail cursor is invalid".to_string());
    }
    let timestamp = String::from_utf8(decode_hex(timestamp_hex)?)
        .map_err(|_| "detail cursor timestamp is not UTF-8".to_string())?;
    NaiveDateTime::parse_from_str(&timestamp, "%Y-%m-%d %H:%M:%S")
        .map_err(|_| "detail cursor timestamp is invalid".to_string())?;
    Ok(DetailCursor { timestamp, id })
}

pub(crate) fn is_legacy_detail_cursor(value: &str) -> bool {
    value.len() <= MAX_CURSOR_BYTES && value.starts_with("v1.")
}

#[cfg(test)]
pub(super) fn query_filtered_summary(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    prices: &Value,
) -> Result<SummaryAccumulator, String> {
    query_filtered_summary_with_entity(conn, query, bounds, prices, None)
}

pub(super) fn query_filtered_summary_with_entity(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    prices: &Value,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<SummaryAccumulator, String> {
    // 逐行估价，与总览共用 `PriceMemo::row_price` 与 `SummaryAccumulator::add_row`
    // （T10.205，修正 T10.196 评审 O-2）。此前按 (工具, 模型) 分组，组内先把读写
    // 量各自求和、再统一取 max(合计 − 写入, 0) 估算这一组的缓存读量；同一组里有
    // 多行、其中缓存写入大于合计（拆分不可证明）时，`max` 不是线性的，分组算出的
    // 读量与逐行各自取 max 后相加不相等，明细合计因此会与总览 KPI（逐行相加）
    // 差一点。改成与总览同一逐行函数后不会再分叉，`PriceMemo` 仍按 (工具, 模型)
    // 缓存单价，逐行只多两次哈希查找与乘加，不逐行重新匹配价格表。
    let mut sql = STAT_ROW_SELECT.to_string();
    let mut values = Vec::new();
    append_stats_filters_with_entity(
        &mut sql,
        &mut values,
        bounds.current_start.as_ref(),
        &bounds.current_end,
        query,
        entity,
    );
    sql.push_str(" ORDER BY timestamp DESC, id DESC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(values.iter()), map_stat_row)
        .map_err(|e| e.to_string())?;

    let mut summary = SummaryAccumulator::default();
    let mut memo = PriceMemo::new(prices);
    for row in rows {
        let row = row.map_err(|e| e.to_string())?;
        let price = memo.row_price(&row);
        summary.add_row(&row, price);
    }
    Ok(summary)
}

/// 筛选范围内带耗时的网关与导入行：(行数, 输出 Token, 耗时毫秒)。没有这样的行时为 `None`。
fn query_timed_output_summary(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<Option<(i64, i64, i64)>, String> {
    let mut sql = "SELECT COUNT(*), COALESCE(SUM(output_tokens), 0), COALESCE(SUM(latency_ms), 0) \
                   FROM temp.gw_rows WHERE latency_ms > 0 AND output_tokens > 0 \
                   AND id IN (SELECT id FROM token_logs WHERE 1 = 1"
        .to_string();
    let mut values = Vec::new();
    append_stats_filters_with_entity(
        &mut sql,
        &mut values,
        bounds.current_start.as_ref(),
        &bounds.current_end,
        query,
        entity,
    );
    sql.push(')');
    let (requests, output, latency): (i64, i64, i64) = conn
        .query_row(&sql, params_from_iter(values.iter()), |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .map_err(|e| e.to_string())?;
    Ok((requests > 0).then_some((requests, output, latency)))
}

/// 契约 §2.5：有带耗时的行时，合计另带 `timedRequests` / `timedOutputTokens` / `timedLatencyMs`。
fn filtered_summary_json(summary: &SummaryAccumulator, timed: Option<(i64, i64, i64)>) -> Value {
    let mut value = summary.as_json();
    if let (Some((requests, output, latency)), Some(object)) = (timed, value.as_object_mut()) {
        object.insert("timedRequests".to_string(), json!(requests));
        object.insert("timedOutputTokens".to_string(), json!(output));
        object.insert("timedLatencyMs".to_string(), json!(latency));
    }
    value
}

#[cfg(test)]
pub(super) fn query_detail_items(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    cursor: Option<&DetailCursor>,
    limit: usize,
) -> Result<Vec<StatRow>, String> {
    query_detail_items_with_entity(conn, query, bounds, cursor, limit, None)
}

pub(super) fn query_detail_items_with_entity(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    cursor: Option<&DetailCursor>,
    limit: usize,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<Vec<StatRow>, String> {
    let mut sql = STAT_ROW_SELECT.to_string();
    let mut values = Vec::new();
    append_stats_filters_with_entity(
        &mut sql,
        &mut values,
        bounds.current_start.as_ref(),
        &bounds.current_end,
        query,
        entity,
    );
    if let Some(cursor) = cursor {
        sql.push_str(" AND (timestamp < ? OR (timestamp = ? AND id < ?))");
        values.push(SqlValue::Text(cursor.timestamp.clone()));
        values.push(SqlValue::Text(cursor.timestamp.clone()));
        values.push(SqlValue::Integer(cursor.id));
    }
    sql.push_str(" ORDER BY timestamp DESC, id DESC LIMIT ?");
    values.push(SqlValue::Integer((limit + 1) as i64));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(values.iter()), map_stat_row)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Copy)]
pub(super) enum DetailFacet {
    Tool,
    Model,
    Machine,
}

impl DetailFacet {
    fn column(self) -> &'static str {
        match self {
            Self::Tool => "tool",
            Self::Model => "model",
            Self::Machine => "machine_id",
        }
    }
}

#[cfg(test)]
pub(super) fn query_detail_facet(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    facet: DetailFacet,
) -> Result<Vec<Value>, String> {
    query_detail_facet_with_entity(conn, query, bounds, facet, None)
}

pub(super) fn query_detail_facet_with_entity(
    conn: &Connection,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    facet: DetailFacet,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<Vec<Value>, String> {
    let mut facet_query = query.clone();
    match facet {
        DetailFacet::Tool => facet_query.tools.clear(),
        DetailFacet::Model => facet_query.models.clear(),
        DetailFacet::Machine => facet_query.machines.clear(),
    }
    let column = facet.column();
    let mut sql = format!(
        "SELECT {column}, COUNT(*) FROM token_logs \
         WHERE 1 = 1 AND trim({column}) <> ''"
    );
    let mut values = Vec::new();
    append_stats_filters_with_entity(
        &mut sql,
        &mut values,
        bounds.current_start.as_ref(),
        &bounds.current_end,
        &facet_query,
        entity,
    );
    sql.push_str(&format!(
        " GROUP BY {column} ORDER BY COUNT(*) DESC, {column} ASC"
    ));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(values.iter()), |row| {
            let value: String = row.get(0)?;
            let count: i64 = row.get(1)?;
            Ok(json!({ "value": value, "count": count }))
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// 明细列表与导出共用的查询规范化，保证导出的就是列表能翻到的那些行。
pub(super) fn normalize_local_details_query(
    raw: UsageDetailsQuery,
) -> Result<NormalizedStatsQuery, String> {
    let mut query = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: raw.range,
        timezone: raw.timezone,
        machines: raw.machines,
        machine: raw.machine,
        tools: raw.tools,
        tool: raw.tool,
        models: raw.models,
        model: raw.model,
        search: raw.search,
        token_mode: raw.token_mode.or_else(|| Some("effective".to_string())),
        start: raw.start,
        end: raw.end,
        by_day_start: raw.by_day_start,
    })?;
    query.providers = crate::stats_query::normalize_providers(raw.providers)?;
    Ok(query)
}

/// 明细列表与导出共用的只读连接：合并网关行，并保证按账号筛选时要的表存在。
pub(super) fn open_details_connection(
    db_path: &Path,
    query: &NormalizedStatsQuery,
) -> Result<Connection, String> {
    let conn = gateway_overlay::open_stats_connection(db_path)?;
    if !query.providers.is_empty() {
        // 没有网关账本时没有任何账号行：给筛选一个空表，结果为空而不是报错。
        conn.execute_batch(
            "CREATE TEMP TABLE IF NOT EXISTS gw_rows (id INTEGER PRIMARY KEY, provider TEXT NOT NULL)",
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(conn)
}

pub(super) fn get_usage_details_impl_at(
    app: &AppContext,
    mut raw: UsageDetailsQuery,
    now: DateTime<Local>,
) -> Result<Value, String> {
    let (cursor, limit) = (raw.cursor.take(), raw.limit);
    let query = normalize_local_details_query(raw)?;
    get_usage_details_normalized_at(
        app,
        query,
        None,
        cursor.as_deref(),
        limit.unwrap_or(50),
        now,
    )
}

pub(super) fn get_usage_details_normalized_at(
    app: &AppContext,
    query: NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    raw_cursor: Option<&str>,
    requested_limit: usize,
    now: DateTime<Local>,
) -> Result<Value, String> {
    let limit = requested_limit.clamp(1, 100);
    let zoned_now = now.with_timezone(&query.tz);
    let bounds = query_bounds(query.range, zoned_now, DayStart::from_settings(app))?;
    let cursor = raw_cursor
        .map(ascii_trim)
        .filter(|value| !value.is_empty())
        .map(|value| decode_detail_cursor(value, &query, entity, &bounds))
        .transpose()?;
    let db_path = app.db_path();
    db::init_db(&db_path).map_err(|e| e.to_string())?;
    let prices = load_prices(app);

    let gateway_ledger = gateway_overlay::ledger_signature(&db_path).is_some();
    let mut conn = open_details_connection(&db_path, &query)?;
    let transaction = conn.transaction().map_err(|e| e.to_string())?;
    let summary =
        query_filtered_summary_with_entity(&transaction, &query, &bounds, &prices, entity)?;
    let timed = if gateway_ledger {
        query_timed_output_summary(&transaction, &query, &bounds, entity)?
    } else {
        None
    };
    let mut rows = query_detail_items_with_entity(
        &transaction,
        &query,
        &bounds,
        cursor.as_ref(),
        limit,
        entity,
    )?;
    let available_tools =
        query_detail_facet_with_entity(&transaction, &query, &bounds, DetailFacet::Tool, entity)?;
    let available_models =
        query_detail_facet_with_entity(&transaction, &query, &bounds, DetailFacet::Model, entity)?;
    let available_machines = query_detail_facet_with_entity(
        &transaction,
        &query,
        &bounds,
        DetailFacet::Machine,
        entity,
    )?;
    transaction.commit().map_err(|e| e.to_string())?;

    let has_more = rows.len() > limit;
    rows.truncate(limit);
    let next_cursor = has_more
        .then(|| {
            rows.last()
                .map(|row| encode_detail_cursor(row, &query, entity, &bounds))
        })
        .flatten();
    let mut memo = PriceMemo::new(&prices);
    let items: Vec<Value> = rows
        .iter()
        .map(|row| -> Result<Value, String> {
            let cost = memo.row_price(row).cost;
            let mut item = json!({
                "id": row.id,
                "tool": row.tool,
                "model": row.model,
                "inputTokens": row.input_tokens,
                "outputTokens": row.output_tokens,
                "cachedTokens": row.cached_tokens,
                "cost": cost,
                "timestamp": timestamp_in_timezone(&row.timestamp, query.tz)?.to_rfc3339(),
                "sessionId": row.session_id,
                "machineId": row.machine_id,
                "granularity": "request"
            });
            let object = item
                .as_object_mut()
                .expect("local detail item is an object");
            if gateway_ledger {
                match gateway_overlay::gateway_detail(&conn, row.id) {
                    Some(detail) => {
                        object.insert("source".to_string(), json!(detail.source));
                        object.insert("provider".to_string(), json!(detail.provider));
                        if let Some(latency_ms) = detail.latency_ms {
                            object.insert("latencyMs".to_string(), json!(latency_ms));
                        }
                        if let Some(context) = detail.context {
                            object.insert("context".to_string(), json!(context));
                        }
                    }
                    None => {
                        object.insert("source".to_string(), json!("scan"));
                    }
                }
            }
            if let Some(provenance) = &row.usage_provenance {
                object.insert("usageProvenance".to_string(), json!(provenance));
            }
            if row.cache_split_is_proven() {
                object.insert(
                    "cacheReadTokens".to_string(),
                    json!(row.cache_read_tokens()),
                );
                object.insert(
                    "cacheWriteTokens".to_string(),
                    json!(row.cache_write_tokens),
                );
            }
            Ok(item)
        })
        .collect::<Result<Vec<_>, _>>()?;

    let mut meta = json!({
        "contractVersion": 2,
        "scope": StatsScope::Local.as_str(),
        "generatedAt": zoned_now.to_rfc3339(),
        "timezone": query.timezone,
        "range": query.range.as_str(),
        "query": query.echo_json(),
        "capabilities": {
            "comparison": bounds.comparison.is_some(),
            "detailPagination": true,
            "entityDashboard": true,
            "multiFilterSearch": true,
            "quotaSnapshots": false,
            "cacheSavings": true
        }
    });
    let meta_object = meta
        .as_object_mut()
        .expect("local detail meta is an object");
    if gateway_ledger {
        meta_object["capabilities"]["gatewayLedger"] = json!(true);
    }
    if let Some(machine) = singular_compat_value(&query.machines) {
        meta_object.insert("machine".to_string(), machine);
    }
    if let Some(entity) = entity {
        meta_object.insert("entity".to_string(), entity_json(entity));
    }

    Ok(json!({
        "items": items,
        "nextCursor": next_cursor,
        "hasMore": has_more,
        "totalCount": summary.requests,
        "filteredSummary": filtered_summary_json(&summary, timed),
        "availableFilters": {
            "tools": available_tools,
            "models": available_models,
            "machines": available_machines
        },
        "granularity": "request",
        "meta": meta
    }))
}

pub fn get_usage_details_impl(app: &AppContext, query: UsageDetailsQuery) -> Result<Value, String> {
    get_usage_details_impl_at(app, query, Local::now())
}
