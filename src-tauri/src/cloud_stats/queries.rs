use serde_json::Value;

use crate::app_paths::AppContext;
use crate::cloud_stats::response::{
    advertises_multi_filter_search, cloud_details_unavailable, cloud_entity_unavailable,
    merge_cloud_dashboard, post_process_cloud_details, post_process_cloud_entity,
    post_process_cloud_stats,
};
use crate::cloud_stats::rpc::{
    comparison_legacy_rpc_payload, dashboard_legacy_rpc_payload, details_legacy_rpc_payload,
    details_v2_rpc_payload, entity_legacy_rpc_payload, entity_v2_rpc_payload,
    normalize_details_request, query_v2_rpc_payload, validate_cloud_v2_echoes, CloudDetailsRequest,
    CloudRpcContext, CloudRpcFailure, RPC_DASHBOARD_STATS, RPC_DASHBOARD_STATS_V2,
    RPC_ENTITY_DASHBOARD, RPC_ENTITY_DASHBOARD_V2, RPC_USAGE_COMPARISON, RPC_USAGE_COMPARISON_V2,
    RPC_USAGE_DETAILS, RPC_USAGE_DETAILS_V2,
};
use crate::usage::{
    is_legacy_detail_cursor, normalize_entity_query, EntityDashboardQuery, NormalizedEntityRequest,
    NormalizedStatsQuery, UsageDetailsQuery, CUSTOM_RANGE_CLOUD_UNSUPPORTED,
};

pub(crate) async fn get_cloud_stats_for_query_impl(
    app: &AppContext,
    query: NormalizedStatsQuery,
) -> Result<Value, String> {
    let context = CloudRpcContext::for_app(app).await?;
    let modern_payload = query_v2_rpc_payload(&context.session.user_id, &query);
    let dashboard_result = context.call(RPC_DASHBOARD_STATS_V2, &modern_payload).await;
    let (dashboard, dashboard_v2) =
        resolve_cloud_dashboard_v2_result(&context, &query, dashboard_result).await?;
    let dashboard_multi_filter_search = dashboard_v2 && advertises_multi_filter_search(&dashboard);
    let dashboard = post_process_cloud_stats(app, dashboard);

    let comparison_payload = query_v2_rpc_payload(&context.session.user_id, &query);
    let (comparison, extended_available, comparison_v2) = match context
        .call(RPC_USAGE_COMPARISON_V2, &comparison_payload)
        .await
    {
        Ok(comparison) => {
            if !comparison.is_null() {
                validate_cloud_v2_echoes(&comparison, &query, None, &[])?;
            }
            (Some(comparison), true, true)
        }
        Err(error) if error.is_missing_signature() && query.legacy_filter_representable() => {
            let legacy_payload = comparison_legacy_rpc_payload(&context.session.user_id, &query);
            match context.call(RPC_USAGE_COMPARISON, &legacy_payload).await {
                Ok(comparison) => (Some(comparison), true, false),
                Err(error) if error.is_missing_signature() => (None, false, false),
                Err(error) => {
                    log::warn!("{}", error.safe_message());
                    (None, false, false)
                }
            }
        }
        Err(error) if error.is_missing_signature() => (None, false, false),
        Err(error) => {
            log::warn!("{}", error.safe_message());
            (None, false, false)
        }
    };
    merge_cloud_dashboard(
        dashboard,
        comparison,
        extended_available,
        dashboard_multi_filter_search && comparison_v2,
        dashboard_v2,
        &query,
    )
}

/// v2 RPC 直接汇总 `token_logs`，读到的就是当前数据；服务端却把物化视图的全局刷新进度写进
/// `meta.stale` 与 `meta.lastRefreshedAt`，别的账号上传也会影响它们。只有 v1 真的读物化视图，才沿用
/// 服务端的值；v2 与本机统计一样把刷新时间留空，读者自会改用 `generatedAt`。
fn mark_live_aggregate(dashboard: &mut Value) {
    if let Some(stale) = dashboard.pointer_mut("/meta/stale") {
        *stale = Value::Bool(false);
    }
    if let Some(refreshed_at) = dashboard.pointer_mut("/meta/lastRefreshedAt") {
        *refreshed_at = Value::Null;
    }
}

/// T10.185 review P2-1/FI-3b: extracted from `get_cloud_stats_for_query_impl`
/// so the "v2 signature entirely missing" decision (in particular the
/// custom-range short-circuit, which must never degrade to the generic
/// capability-missing text) is driven by a synthetic `Result` in a direct
/// unit test rather than requiring a live cloud round-trip. This is the
/// exact code the production caller runs — it receives the real
/// `context.call(...).await` result — not a parallel copy of the decision.
pub(crate) async fn resolve_cloud_dashboard_v2_result(
    context: &CloudRpcContext,
    query: &NormalizedStatsQuery,
    result: Result<Value, CloudRpcFailure>,
) -> Result<(Value, bool), String> {
    match result {
        Ok(mut dashboard) => {
            validate_cloud_v2_echoes(&dashboard, query, None, &["comparison", "historyPage"])?;
            mark_live_aggregate(&mut dashboard);
            Ok((dashboard, true))
        }
        Err(error) if error.is_missing_signature() && query.range.custom_bounds().is_some() => {
            // T10.185: no legacy (`_v1`/timezone) dashboard signature has
            // start/end parameters, so a custom range can never fall back to
            // one; say so plainly instead of the generic multi-filter message.
            Err(CUSTOM_RANGE_CLOUD_UNSUPPORTED.to_string())
        }
        Err(error) if error.is_missing_signature() => {
            if !query.legacy_dashboard_representable() {
                return Err(format!(
                    "Cloud dashboard does not support the requested multi-filter/search query: {}",
                    error.safe_message()
                ));
            }
            log::warn!(
                "Cloud dashboard v2 unavailable; retrying the representable legacy signature."
            );
            let timezone_payload =
                dashboard_legacy_rpc_payload(&context.session.user_id, query, true);
            match context.call(RPC_DASHBOARD_STATS, &timezone_payload).await {
                Ok(dashboard) => Ok((dashboard, false)),
                Err(error) if error.is_missing_signature() => {
                    log::warn!(
                        "Cloud dashboard timezone signature unavailable; retrying the oldest signature."
                    );
                    let legacy_payload =
                        dashboard_legacy_rpc_payload(&context.session.user_id, query, false);
                    Ok((
                        context
                            .call(RPC_DASHBOARD_STATS, &legacy_payload)
                            .await
                            .map_err(CloudRpcFailure::safe_message)?,
                        false,
                    ))
                }
                Err(error) => Err(error.safe_message()),
            }
        }
        Err(error) => Err(error.safe_message()),
    }
}

pub(crate) async fn get_cloud_usage_details_impl(
    app: &AppContext,
    query: UsageDetailsQuery,
) -> Result<Value, String> {
    if query
        .providers
        .as_ref()
        .is_some_and(|values| !values.is_empty())
    {
        return Err("providers filter is only available for local usage details".to_string());
    }
    let request = normalize_details_request(&query)?;
    let context = CloudRpcContext::for_app(app).await?;
    let payload = details_v2_rpc_payload(&context.session.user_id, &request);
    let result = context.call(RPC_USAGE_DETAILS_V2, &payload).await;
    resolve_cloud_details_v2_result(&context, &request, result).await
}

/// T10.185 review P2-1/FI-3b: see `resolve_cloud_dashboard_v2_result` for why
/// this is extracted (same custom-range-must-not-degrade invariant, for the
/// usage-details RPC).
pub(crate) async fn resolve_cloud_details_v2_result(
    context: &CloudRpcContext,
    request: &CloudDetailsRequest,
    result: Result<Value, CloudRpcFailure>,
) -> Result<Value, String> {
    match result {
        Ok(response) => {
            validate_cloud_v2_echoes(&response, &request.query, None, &[])?;
            post_process_cloud_details(response, &request.query, true)
        }
        Err(error)
            if error.is_missing_signature() && request.query.range.custom_bounds().is_some() =>
        {
            // T10.185: same structural exclusion as the dashboard path — the
            // legacy details RPC has no start/end parameters.
            Err(CUSTOM_RANGE_CLOUD_UNSUPPORTED.to_string())
        }
        Err(error)
            if error.is_missing_signature()
                && request.query.legacy_filter_representable()
                && request
                    .cursor
                    .as_deref()
                    .is_none_or(is_legacy_detail_cursor) =>
        {
            let legacy_payload = details_legacy_rpc_payload(&context.session.user_id, request);
            match context.call(RPC_USAGE_DETAILS, &legacy_payload).await {
                Ok(response) => post_process_cloud_details(response, &request.query, false),
                Err(error) if error.is_missing_signature() => {
                    Ok(cloud_details_unavailable(&request.query, None))
                }
                Err(error) => Err(error.safe_message()),
            }
        }
        Err(error) if error.is_missing_signature() => {
            Ok(cloud_details_unavailable(&request.query, None))
        }
        Err(error) => Err(error.safe_message()),
    }
}

pub(crate) async fn get_cloud_entity_dashboard_impl(
    app: &AppContext,
    query: EntityDashboardQuery,
) -> Result<Value, String> {
    let normalized = normalize_entity_query(&query)?;
    let context = CloudRpcContext::for_app(app).await?;
    let payload = entity_v2_rpc_payload(&context.session.user_id, &normalized);
    let result = context.call(RPC_ENTITY_DASHBOARD_V2, &payload).await;
    resolve_cloud_entity_v2_result(&context, &normalized, result).await
}

/// T10.185 review P2-1/FI-3b: see `resolve_cloud_dashboard_v2_result` for why
/// this is extracted (same custom-range-must-not-degrade invariant, for the
/// entity dashboard RPC).
pub(crate) async fn resolve_cloud_entity_v2_result(
    context: &CloudRpcContext,
    normalized: &NormalizedEntityRequest,
    result: Result<Value, CloudRpcFailure>,
) -> Result<Value, String> {
    match result {
        Ok(response) => {
            validate_cloud_v2_echoes(
                &response,
                &normalized.query,
                Some(&normalized.entity),
                &["historyPage"],
            )?;
            post_process_cloud_entity(response, normalized, true)
        }
        Err(error)
            if error.is_missing_signature() && normalized.query.range.custom_bounds().is_some() =>
        {
            // T10.185: same structural exclusion as the dashboard path — the
            // legacy entity RPC has no start/end parameters.
            Err(CUSTOM_RANGE_CLOUD_UNSUPPORTED.to_string())
        }
        Err(error) if error.is_missing_signature() && normalized.legacy_representable() => {
            let legacy_payload = entity_legacy_rpc_payload(&context.session.user_id, normalized);
            match context.call(RPC_ENTITY_DASHBOARD, &legacy_payload).await {
                Ok(response) => post_process_cloud_entity(response, normalized, false),
                Err(error) if error.is_missing_signature() => {
                    Ok(cloud_entity_unavailable(normalized))
                }
                Err(error) => Err(error.safe_message()),
            }
        }
        Err(error) if error.is_missing_signature() => Ok(cloud_entity_unavailable(normalized)),
        Err(error) => Err(error.safe_message()),
    }
}
