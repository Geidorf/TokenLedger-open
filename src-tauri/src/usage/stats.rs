use chrono::{DateTime, Duration, Local, NaiveDateTime};
use chrono_tz::Tz;
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::pricing::load_prices;
use crate::pricing::CacheSavingsParts;
use crate::stats_query::NormalizedEntitySelector;
use crate::usage::price_memo::{PriceMemo, RowPrice};
use crate::usage::{
    aggregate_context_composition, aggregate_provider_split, aggregate_rows_for_window,
    effective_tokens, entity_json, gateway_overlay, query_bounds_with_rollover, read_local_rows_on,
    rows_in_timezone, singular_compat_value, storage_timestamp, ComparisonBucket, ComparisonWindow,
    LocalStatsQuery, NormalizedStatsQuery, QueryBounds, QueryLedger, StatRow,
};
use crate::{db, settings};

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

pub(super) fn comparison_period(
    rows: &[StatRow],
    start: NaiveDateTime,
    end: NaiveDateTime,
    bucket: ComparisonBucket,
    slot_count: usize,
    memo: &mut PriceMemo<'_>,
) -> (SummaryAccumulator, Vec<Value>) {
    let mut slots = vec![SummaryAccumulator::default(); slot_count];
    let mut summary = SummaryAccumulator::default();
    // 窗口边界按存储格式只格式化一次；此前每行都重新格式化两次（T10.167）。
    let window_start = storage_timestamp(start);
    let window_end = storage_timestamp(end);

    for row in rows {
        if row.timestamp < window_start || row.timestamp > window_end {
            continue;
        }
        let Ok(timestamp) = NaiveDateTime::parse_from_str(&row.timestamp, "%Y-%m-%d %H:%M:%S")
        else {
            continue;
        };
        let index = match bucket {
            ComparisonBucket::Hour => (timestamp - start).num_hours(),
            ComparisonBucket::Day => (timestamp.date() - start.date()).num_days(),
        };
        if index < 0 || index as usize >= slots.len() {
            continue;
        }
        let price = memo.row_price(row);
        summary.add_row(row, price);
        slots[index as usize].add_row(row, price);
    }

    let series = slots
        .into_iter()
        .enumerate()
        .map(|(index, slot)| {
            let bucket_label = match bucket {
                ComparisonBucket::Hour => (start + Duration::hours(index as i64))
                    .format("%H:00")
                    .to_string(),
                ComparisonBucket::Day => (start + Duration::days(index as i64))
                    .format("%Y-%m-%d")
                    .to_string(),
            };
            json!({
                "bucket": bucket_label,
                "tokens": slot.effective_tokens(),
                "requests": slot.requests,
                "cost": slot.cost
            })
        })
        .collect();

    (summary, series)
}

pub(crate) fn comparison_slot_count(
    start: NaiveDateTime,
    end: NaiveDateTime,
    bucket: ComparisonBucket,
) -> usize {
    match bucket {
        ComparisonBucket::Hour => (end - start).num_hours().max(0) as usize + 1,
        ComparisonBucket::Day => (end.date() - start.date()).num_days().max(0) as usize + 1,
    }
}

fn delta_direction(current: f64, previous: f64) -> &'static str {
    if previous == 0.0 && current > 0.0 {
        "new"
    } else if (current - previous).abs() < f64::EPSILON {
        "flat"
    } else if current > previous {
        "up"
    } else {
        "down"
    }
}

pub(super) fn delta_value(current: f64, previous: f64, integer: bool) -> Value {
    let percent = if previous == 0.0 {
        Value::Null
    } else {
        json!(((current - previous) / previous) * 100.0)
    };
    let absolute = current - previous;
    json!({
        "absolute": if integer { json!(absolute as i64) } else { json!(absolute) },
        "percent": percent,
        "direction": delta_direction(current, previous)
    })
}

pub(super) fn build_comparison(
    rows: &[StatRow],
    window: &ComparisonWindow,
    query: &NormalizedStatsQuery,
    prices: &Value,
) -> Value {
    // Resolved DateTimes remain the SQL envelope and response boundaries.
    // Bucket aggregation uses the originally requested wall-clock progress so
    // a spring gap resolving to 03:00 does not add a fourth bucket to only one
    // period. A fall fold likewise remains one shared wall-clock hour bucket.
    let current_start = window.current_start.naive_local();
    let current_end = window
        .current_end
        .date_naive()
        .and_time(window.aligned_time);
    let previous_start = window.previous_start.naive_local();
    let previous_end = window
        .previous_end
        .date_naive()
        .and_time(window.aligned_time);
    let slot_count = comparison_slot_count(current_start, current_end, window.bucket);
    let mut memo = PriceMemo::new(prices);
    let (current, current_series) = comparison_period(
        rows,
        current_start,
        current_end,
        window.bucket,
        slot_count,
        &mut memo,
    );
    let (previous, previous_series) = comparison_period(
        rows,
        previous_start,
        previous_end,
        window.bucket,
        slot_count,
        &mut memo,
    );
    let current_tokens = current.effective_tokens();
    let previous_tokens = previous.effective_tokens();

    json!({
        "window": {
            "kind": window.kind,
            "timezone": query.timezone,
            "bucket": window.bucket.as_str(),
            "currentStart": window.current_start.to_rfc3339(),
            "currentEnd": window.current_end.to_rfc3339(),
            "previousStart": window.previous_start.to_rfc3339(),
            "previousEnd": window.previous_end.to_rfc3339(),
            "alignedThrough": current_end.format("%Y-%m-%d %H:%M").to_string()
        },
        "current": {
            "summary": current.as_json(),
            "series": current_series
        },
        "previous": {
            "summary": previous.as_json(),
            "series": previous_series
        },
        "delta": {
            "tokens": delta_value(current_tokens as f64, previous_tokens as f64, true),
            "requests": delta_value(current.requests as f64, previous.requests as f64, true),
            "cost": delta_value(current.cost, previous.cost, false)
        }
    })
}

pub(super) fn insert_stats_v2_fields(
    stats: &mut Value,
    rows: &[StatRow],
    bounds: &QueryBounds,
    query: &NormalizedStatsQuery,
    prices: &Value,
    now: DateTime<Tz>,
    entity: Option<&NormalizedEntitySelector>,
) {
    let Some(root) = stats.as_object_mut() else {
        return;
    };
    if let Some(window) = &bounds.comparison {
        root.insert(
            "comparison".to_string(),
            build_comparison(rows, window, query, prices),
        );
    }
    let mut meta = json!({
        "contractVersion": 2,
        "generatedAt": now.to_rfc3339(),
        "lastRefreshedAt": Value::Null,
        "timezone": query.timezone,
        "range": query.range.as_str(),
        "stale": false,
        "query": query.echo_json(),
        "capabilities": {
            "comparison": bounds.comparison.is_some(),
            "detailPagination": true,
            "entityDashboard": true,
            "multiFilterSearch": true,
            "quotaSnapshots": false,
            // 契约 §2.4：本机按缓存净节省口径计算（T10.183）。
            "cacheSavings": true
        }
    });
    let meta_object = meta.as_object_mut().expect("local stats meta is an object");
    if let Some(machine) = singular_compat_value(&query.machines) {
        meta_object.insert("machine".to_string(), machine);
    }
    if let Some(entity) = entity {
        meta_object.insert("entity".to_string(), entity_json(entity));
    }
    root.insert("meta".to_string(), meta);
}

pub(super) fn earliest_query_start(bounds: &QueryBounds) -> Option<&DateTime<Tz>> {
    bounds
        .comparison
        .as_ref()
        .map(|window| &window.previous_start)
        .or(bounds.current_start.as_ref())
}

pub(super) fn get_local_stats_v2_impl_at(
    app: &AppContext,
    query: LocalStatsQuery,
    now: DateTime<Local>,
) -> Result<Value, String> {
    let query = NormalizedStatsQuery::from_query(query)?;
    Ok(get_local_stats_v2_snapshot_at(app, query, now)?.stats)
}

pub(crate) struct LocalStatsSnapshot {
    pub(crate) stats: Value,
    pub(super) rows: Vec<StatRow>,
    pub(super) bounds: QueryBounds,
    pub(super) query: NormalizedStatsQuery,
    pub(super) prices: Value,
    pub(super) zoned_now: DateTime<Tz>,
}

pub(crate) fn get_local_stats_v2_snapshot_at(
    app: &AppContext,
    query: NormalizedStatsQuery,
    now: DateTime<Local>,
) -> Result<LocalStatsSnapshot, String> {
    get_local_stats_v2_snapshot_with_entity_at(app, query, None, now)
}

pub(super) fn get_local_stats_v2_snapshot_with_entity_at(
    app: &AppContext,
    query: NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    now: DateTime<Local>,
) -> Result<LocalStatsSnapshot, String> {
    get_local_stats_v2_snapshot_with_entity_at_mode(app, query, entity, now, None)
}

pub(super) fn get_local_stats_v2_snapshot_with_entity_at_mode(
    app: &AppContext,
    query: NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    now: DateTime<Local>,
    snapshot: Option<&QueryLedger>,
) -> Result<LocalStatsSnapshot, String> {
    let zoned_now = now.with_timezone(&query.tz);
    // 合并说明：两侧改动互不冲突，只是恰好落在同一段。
    // - 分支侧引入「日切小时」（用户可配置一天从几点开始），只影响**区间计算**；
    // - 主线侧引入「查询快照」（复用同一份只读连接与价目表），只影响**怎么读行**。
    // 两者正交：区间仍按日切小时算，行仍走快照连接。分支侧的 `read_local_rows_filtered`
    // 是主线 `read_local_rows_on` 重构前的同义内联版本（内部实现逐字相同），故取主线版本。
    let rollover_hour = settings::load_settings(app).day_rollover_hour;
    let bounds = query_bounds_with_rollover(query.range, zoned_now, rollover_hour)?;
    let db_path = app.existing_db_path();
    let desktop_connection;
    let (conn, prices) = if let Some(snapshot) = snapshot {
        (&snapshot.connection, snapshot.prices.clone())
    } else {
        db::init_db(&app.db_path()).map_err(|error| error.to_string())?;
        desktop_connection = gateway_overlay::open_stats_connection(&db_path)?;
        (&desktop_connection, load_prices(app))
    };
    let storage_rows = read_local_rows_on(
        conn,
        &query,
        earliest_query_start(&bounds),
        &bounds.current_end,
        entity,
    )?;
    let rows = rows_in_timezone(&storage_rows, query.tz)?;
    let mut stats = aggregate_rows_for_window(
        &rows,
        query.range,
        &prices,
        zoned_now.naive_local(),
        bounds.current_start.as_ref().map(DateTime::naive_local),
        bounds.current_end.naive_local(),
    );
    insert_stats_v2_fields(
        &mut stats, &rows, &bounds, &query, &prices, zoned_now, entity,
    );
    if let Some(freshness) = snapshot.map(|snapshot| &snapshot.freshness) {
        stats["meta"]["snapshot"] = json!(freshness);
        stats["meta"]["snapshotMessage"] = json!(freshness.text());
    }
    if snapshot.is_some_and(|snapshot| snapshot.gateway) {
        stats["meta"]["capabilities"]["gatewayLedger"] = json!(true);
        let bounded_rows = bounds
            .current_start
            .is_some()
            .then_some(storage_rows.as_slice());
        let (providers, contexts) =
            gateway_overlay::query_provider_and_context(conn, bounded_rows)?;
        stats["providers"] = aggregate_provider_split(
            &rows,
            &providers,
            &prices,
            bounds.current_start.as_ref().map(DateTime::naive_local),
            bounds.current_end.naive_local(),
        );
        if let Some(composition) = aggregate_context_composition(
            &rows,
            &contexts,
            bounds.current_start.as_ref().map(DateTime::naive_local),
            bounds.current_end.naive_local(),
        ) {
            stats["contextComposition"] = composition;
        }
    } else if snapshot.is_none() {
        if let Some(signature) = gateway_overlay::ledger_signature(&db_path) {
            stats["meta"]["capabilities"]["gatewayLedger"] = json!(true);
            if entity.is_none() {
                let providers = gateway_overlay::row_providers(&db_path, &signature)?;
                stats["providers"] = aggregate_provider_split(
                    &rows,
                    &providers,
                    &prices,
                    bounds.current_start.as_ref().map(DateTime::naive_local),
                    bounds.current_end.naive_local(),
                );
                let contexts = gateway_overlay::row_contexts(&db_path, &signature)?;
                if let Some(composition) = aggregate_context_composition(
                    &rows,
                    &contexts,
                    bounds.current_start.as_ref().map(DateTime::naive_local),
                    bounds.current_end.naive_local(),
                ) {
                    stats["contextComposition"] = composition;
                }
            }
        }
    }
    Ok(LocalStatsSnapshot {
        stats,
        rows,
        bounds,
        query,
        prices,
        zoned_now,
    })
}

pub fn get_local_stats_v2_impl(app: &AppContext, query: LocalStatsQuery) -> Result<Value, String> {
    get_local_stats_v2_impl_at(app, query, Local::now())
}

pub fn get_stats_impl(app: &AppContext, range: String) -> Result<Value, String> {
    get_local_stats_v2_impl(
        app,
        LocalStatsQuery {
            range,
            timezone: "local".to_string(),
            token_mode: Some("effective".to_string()),
            ..Default::default()
        },
    )
}
