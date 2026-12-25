//! 云端汇总：总览、明细、实体看板的 RPC，以及「本机 / 云端」统一入口。

mod cached;
mod export;
mod queries;
mod response;
mod rpc;
mod scoped;

pub(crate) use cached::{
    cloud_cache_partition, get_cached_stats_impl, get_cached_stats_query_impl,
    request_refresh_summaries_impl,
};
pub(crate) use queries::{get_cloud_entity_dashboard_impl, get_cloud_usage_details_impl};
pub(crate) use rpc::CloudRpcContext;
pub(crate) use scoped::{
    export_usage_csv_for_scope, get_entity_dashboard_for_scope, get_usage_details_for_scope,
};

// 小组件与缓存节省的测试直接核对请求体、归类与后处理。
#[cfg(test)]
pub(crate) use cached::{cloud_cache_identity, get_cached_stats_query_at};
#[cfg(test)]
pub(crate) use queries::{
    get_cloud_stats_for_query_impl, resolve_cloud_dashboard_v2_result,
    resolve_cloud_details_v2_result, resolve_cloud_entity_v2_result,
};
#[cfg(test)]
pub(crate) use response::{merge_cloud_dashboard, post_process_cloud_stats};
#[cfg(test)]
pub(crate) use rpc::{
    classify_cloud_rpc_failure, comparison_legacy_rpc_payload, dashboard_legacy_rpc_payload,
    details_legacy_rpc_payload, details_v2_rpc_payload, entity_legacy_rpc_payload,
    entity_v2_rpc_payload, query_v2_rpc_payload, CloudDetailsRequest, CloudRpcFailure,
    CloudRpcFailureKind, RPC_DASHBOARD_STATS_V2, RPC_ENTITY_DASHBOARD_V2, RPC_USAGE_DETAILS_V2,
};

#[cfg(test)]
#[path = "tests/cloud_detail_cache_semantics_tests.rs"]
mod cloud_detail_cache_semantics_tests;
#[cfg(test)]
#[path = "tests/cloud_stats_v2_tests.rs"]
mod cloud_stats_v2_tests;
