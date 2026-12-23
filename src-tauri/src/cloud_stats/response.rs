use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_stats::rpc::query_context_json;
use crate::pricing::CacheSavingsParts;
use crate::pricing::{estimate_cache_savings_parts, load_prices};
use crate::stats_query::{EntityKind, NormalizedEntitySelector};
use crate::usage::{
    entity_json, singular_compat_value, NormalizedEntityRequest, NormalizedStatsQuery, StatsScope,
};

#[derive(Debug, Clone, Copy)]
struct BridgeCapabilities {
    comparison: bool,
    detail_pagination: bool,
    entity_dashboard: bool,
    multi_filter_search: bool,
}

fn set_bridge_meta(
    response: &mut Value,
    scope: StatsScope,
    capabilities: BridgeCapabilities,
    contract_v2: bool,
    query: Option<&NormalizedStatsQuery>,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<(), String> {
    let root = response
        .as_object_mut()
        .ok_or_else(|| "cloud RPC returned a non-object response".to_string())?;
    let meta_value = root.entry("meta".to_string()).or_insert_with(|| json!({}));
    if !meta_value.is_object() {
        *meta_value = json!({});
    }
    let meta = meta_value.as_object_mut().expect("meta was normalized");
    let quota_snapshots = meta
        .get("capabilities")
        .and_then(Value::as_object)
        .and_then(|value| value.get("quotaSnapshots"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    // 契约 §2.4：RPC 声明按缓存净节省口径计算时原样转告；没有声明（旧云端）就不补这一位，
    // 桌面桥接出的对象由 `priceBasis: local-prices` 标明来源（T10.183）。
    let rpc_cache_savings = meta
        .get("capabilities")
        .and_then(Value::as_object)
        .and_then(|value| value.get("cacheSavings"))
        .and_then(Value::as_bool)
        == Some(true);
    if contract_v2 {
        meta.insert("contractVersion".to_string(), json!(2));
    }
    if let Some(query) = query {
        meta.insert("query".to_string(), query_context_json(query));
        if let Some(machine) = singular_compat_value(&query.machines) {
            meta.insert("machine".to_string(), machine);
        } else {
            meta.remove("machine");
        }
    }
    if let Some(entity) = entity {
        meta.insert("entity".to_string(), entity_json(entity));
    } else {
        meta.remove("entity");
    }
    meta.insert("scope".to_string(), json!(scope.as_str()));
    let mut bridged_capabilities = json!({
        "comparison": capabilities.comparison,
        "detailPagination": capabilities.detail_pagination,
        "entityDashboard": capabilities.entity_dashboard,
        "multiFilterSearch": capabilities.multi_filter_search,
        "quotaSnapshots": quota_snapshots
    });
    if rpc_cache_savings {
        bridged_capabilities["cacheSavings"] = json!(true);
    }
    meta.insert("capabilities".to_string(), bridged_capabilities);
    Ok(())
}

pub(super) fn advertises_multi_filter_search(response: &Value) -> bool {
    response
        .pointer("/meta/capabilities/multiFilterSearch")
        .and_then(Value::as_bool)
        == Some(true)
}

pub(crate) fn merge_cloud_dashboard(
    mut dashboard: Value,
    comparison: Option<Value>,
    extended_available: bool,
    multi_filter_search: bool,
    contract_v2: bool,
    query: &NormalizedStatsQuery,
) -> Result<Value, String> {
    let comparison_available = comparison.as_ref().is_some_and(|value| !value.is_null());
    if let Some(comparison) = comparison.filter(|value| !value.is_null()) {
        dashboard
            .as_object_mut()
            .ok_or_else(|| "cloud dashboard response is invalid".to_string())?
            .insert("comparison".to_string(), comparison);
    }
    set_bridge_meta(
        &mut dashboard,
        StatsScope::Cloud,
        BridgeCapabilities {
            comparison: comparison_available,
            detail_pagination: extended_available,
            entity_dashboard: extended_available,
            multi_filter_search,
        },
        contract_v2,
        Some(query),
        None,
    )?;
    Ok(dashboard)
}

pub(super) fn mark_cloud_v2_response(
    mut response: Value,
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    multi_filter_search: bool,
) -> Result<Value, String> {
    let comparison = response
        .get("comparison")
        .is_some_and(|value| !value.is_null());
    set_bridge_meta(
        &mut response,
        StatsScope::Cloud,
        BridgeCapabilities {
            comparison,
            detail_pagination: true,
            entity_dashboard: true,
            multi_filter_search,
        },
        true,
        Some(query),
        entity,
    )?;
    Ok(response)
}

pub(super) fn enrich_cloud_detail_items(response: &mut Value) {
    let Some(items) = response.get_mut("items").and_then(Value::as_array_mut) else {
        return;
    };
    for item in items {
        let Some(item) = item.as_object_mut() else {
            continue;
        };
        if !item.contains_key("cacheReadTokens") {
            // A legacy response may expose only combined cachedTokens. That
            // value cannot be relabelled as cache reads. Derive the split only
            // when the source explicitly supplies a numeric write component.
            if let (Some(cached), Some(cache_write)) = (
                item.get("cachedTokens").and_then(Value::as_i64),
                item.get("cacheWriteTokens").and_then(Value::as_i64),
            ) {
                item.insert(
                    "cacheReadTokens".to_string(),
                    json!((cached - cache_write).max(0)),
                );
            }
        }
        item.entry("granularity".to_string())
            .or_insert_with(|| json!("hour"));
    }
}

pub(super) fn post_process_cloud_details(
    mut response: Value,
    query: &NormalizedStatsQuery,
    multi_filter_search: bool,
) -> Result<Value, String> {
    let multi_filter_search = multi_filter_search && advertises_multi_filter_search(&response);
    enrich_cloud_detail_items(&mut response);
    mark_cloud_v2_response(response, query, None, multi_filter_search)
}

pub(super) fn post_process_cloud_entity(
    mut response: Value,
    request: &NormalizedEntityRequest,
    multi_filter_search: bool,
) -> Result<Value, String> {
    let multi_filter_search = multi_filter_search && advertises_multi_filter_search(&response);
    if let Some(history_page) = response.get_mut("historyPage") {
        enrich_cloud_detail_items(history_page);
    }
    mark_cloud_v2_response(
        response,
        &request.query,
        Some(&request.entity),
        multi_filter_search,
    )
}

fn unavailable_meta(
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
) -> Value {
    let mut meta = json!({
        "contractVersion": 2,
        "scope": StatsScope::Cloud.as_str(),
        "timezone": query.timezone,
        "range": query.range.as_str(),
        "query": query_context_json(query),
        "capabilities": {
            "comparison": false,
            "detailPagination": false,
            "entityDashboard": false,
            "multiFilterSearch": false,
            "quotaSnapshots": false
        }
    });
    let meta_object = meta.as_object_mut().expect("unavailable meta is an object");
    if let Some(machine) = singular_compat_value(&query.machines) {
        meta_object.insert("machine".to_string(), machine);
    }
    if let Some(entity) = entity {
        meta_object.insert("entity".to_string(), entity_json(entity));
    }
    meta
}

pub(super) fn cloud_details_unavailable(
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
) -> Value {
    json!({
        "status": "unavailable",
        "unavailable": {
            "code": "cloud-stats-v2-rpc-unavailable",
            "message": "Cloud detail pagination is unavailable until Stats v2 is deployed."
        },
        "items": [],
        "nextCursor": Value::Null,
        "hasMore": Value::Null,
        "totalCount": Value::Null,
        "filteredSummary": Value::Null,
        "availableFilters": Value::Null,
        "granularity": Value::Null,
        "meta": unavailable_meta(query, entity)
    })
}

pub(super) fn cloud_entity_unavailable(request: &NormalizedEntityRequest) -> Value {
    let compatibility_tool = match request.entity.kind {
        EntityKind::Tool => Some(request.entity.id.as_str()),
        EntityKind::Model => request.query.single_tool(),
    };
    let compatibility_model =
        (request.entity.kind == EntityKind::Model).then_some(request.entity.id.as_str());
    json!({
        "status": "unavailable",
        "unavailable": {
            "code": "cloud-stats-v2-rpc-unavailable",
            "message": "Cloud entity dashboards are unavailable until Stats v2 is deployed."
        },
        "entity": {
            "kind": request.entity.kind.as_str(),
            "id": request.entity.id,
            "tool": compatibility_tool,
            "model": compatibility_model
        },
        "summary": Value::Null,
        "comparison": Value::Null,
        "composition": Value::Null,
        "heatmap": Value::Null,
        "peak": Value::Null,
        "activity": Value::Null,
        "historyPage": cloud_details_unavailable(&request.query, Some(&request.entity)),
        "granularity": Value::Null,
        "meta": unavailable_meta(&request.query, Some(&request.entity))
    })
}

pub(crate) fn post_process_cloud_stats(app: &AppContext, mut aggregated: Value) -> Value {
    let prices = load_prices(app);
    // 契约 §2.4：RPC 已声明按缓存净节省口径计算（B 期）时直接采用它的节省字段，
    // 缺失即该范围不可得，不再用本机价格表桥接；没有声明（旧云端）才桥接（T10.183）。
    let rpc_cache_savings = aggregated
        .pointer("/meta/capabilities/cacheSavings")
        .and_then(Value::as_bool)
        == Some(true);
    let bridged_cache_savings = (|| {
        let summary = aggregated.get("summary")?.as_object()?;
        let summary_cached = summary.get("cachedTokens")?.as_i64()?;
        let summary_read = summary.get("cacheReadTokens")?.as_i64()?;
        let summary_write = summary.get("cacheWriteTokens")?.as_i64()?;
        if summary_cached < 0
            || summary_read < 0
            || summary_write < 0
            || summary_read.checked_add(summary_write) != Some(summary_cached)
        {
            return None;
        }

        let models = aggregated.get("models")?.as_object()?;
        let mut model_cached_total = 0i64;
        let mut model_read_total = 0i64;
        let mut model_write_total = 0i64;
        let mut estimated = CacheSavingsParts::default();
        for (model_name, model_val) in models {
            let cached = model_val.get("cached")?.as_i64()?;
            let cache_read = model_val.get("cacheRead")?.as_i64()?;
            let cache_write = model_val.get("cacheWrite")?.as_i64()?;
            if cached < 0
                || cache_read < 0
                || cache_write < 0
                || cache_read.checked_add(cache_write) != Some(cached)
            {
                return None;
            }
            model_cached_total = model_cached_total.checked_add(cached)?;
            model_read_total = model_read_total.checked_add(cache_read)?;
            model_write_total = model_write_total.checked_add(cache_write)?;
            let tool = model_val
                .get("tool")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    let m = model_name.to_lowercase();
                    if m.contains("gpt") || m.contains("o1-") {
                        "codex".to_string()
                    } else if m.contains("claude") {
                        "claude".to_string()
                    } else if m.contains("gemini") {
                        "antigravity".to_string()
                    } else if m.contains("deepseek") {
                        "deepseek".to_string()
                    } else if m.contains("minimax") || m.contains("marvis") {
                        "minimax".to_string()
                    } else {
                        "default".to_string()
                    }
                });
            estimated.add(estimate_cache_savings_parts(
                &prices,
                &tool,
                model_name,
                cache_read,
                cache_write,
            ));
        }
        if model_cached_total != summary_cached
            || model_read_total != summary_read
            || model_write_total != summary_write
        {
            return None;
        }
        Some(estimated)
    })();

    if let Some(summary) = aggregated
        .get_mut("summary")
        .and_then(|s| s.as_object_mut())
    {
        match bridged_cache_savings {
            Some(parts) if !rpc_cache_savings => {
                summary.insert("cacheSavedUsd".to_string(), json!(parts.read_saved));
                summary.insert("cacheSavings".to_string(), parts.local_prices_json());
            }
            // RPC 自己产出节省字段：原样保留，不把本机价格混进云端按上传价冻结的数。
            Some(_) => {}
            None => {
                // Older/partial cloud RPCs can synthesize a summary split from a
                // coalesced cache-write value while model rows carry no matching
                // cache-read provenance. Do not let that bridge artifact reach the
                // desktop as a proven read/write split, nor any savings built on it.
                summary.remove("cacheReadTokens");
                summary.remove("cacheWriteTokens");
                summary.remove("cacheSavedUsd");
                summary.remove("cacheSavings");
            }
        }
    }
    aggregated
}
