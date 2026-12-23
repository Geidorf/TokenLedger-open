//! 本机用量口径：账本行怎么读、怎么归并、怎么算成看板、明细、行为与实体。
//!
//! 界面、命令行、MCP、报表、提醒与壁纸都从这里取数，不各自查账本。
//! - `day_start`：某一刻属于哪一天、哪个周期；
//! - `query` / `stats_model` / `stats_rows`：查询条件与账本行；
//! - `overlay_row`：并入的一行用量；`gateway_overlay`：它们与扫描账本怎么合成一份；
//! - `stats` / `behavior` / `details` / `entity`：四种视图；
//! - `external_ledger_import` / `imported_ledger` / `peer_shared` / `import_store`：并入的外部用量；
//! - `ledger_export`：导出。

mod behavior;
mod day_start;
mod details;
mod entity;
pub mod external_ledger_import;
pub(crate) mod gateway_overlay;
pub(crate) mod import_store;
mod imported_ledger;
mod ledger;
mod ledger_export;
pub(crate) mod overlay_row;
pub(crate) mod peer_shared;
pub(crate) mod price_memo;
mod query;
mod stats;
pub(crate) mod stats_model;
mod stats_rows;

pub(crate) use behavior::{
    behavior_session_id, build_local_behavior_analysis_with_limit,
    get_local_behavior_analysis_impl, BehaviorPricer, BehaviorProjectScope, BehaviorWindow,
};
pub(crate) use day_start::DayStart;
use details::get_usage_details_normalized_at;
pub(crate) use details::{get_usage_details_impl, is_legacy_detail_cursor};
pub(crate) use entity::{
    get_local_entity_dashboard_impl, normalize_entity_query, NormalizedEntityRequest,
};
use entity::{local_distribution, owned_keys, STAT_ROW_SELECT};
pub(crate) use gateway_overlay::refresh_query_snapshot;
pub(crate) use ledger::QueryLedger;
pub(crate) use ledger_export::{
    csv_field, export_db_csv_impl, export_ledger_impl, export_usage_csv_impl, get_db_info_impl,
    LedgerExportFormat,
};
use query::MAX_CUSTOM_RANGE_DAYS;
pub(crate) use query::{
    cache_split_is_proven, effective_tokens, EntityDashboardQuery, LocalStatsQuery, StatRow,
    UsageDetailsQuery, CUSTOM_RANGE_CLOUD_UNSUPPORTED,
};
pub(crate) use stats::{
    get_local_stats_v2_impl, get_local_stats_v2_snapshot_at, get_stats_impl, get_stats_impl_at,
};
use stats::{
    get_local_stats_v2_snapshot_with_entity_at, get_local_stats_v2_snapshot_with_entity_at_mode,
    SummaryAccumulator,
};
use stats_model::{
    days_in_month, local_storage_time, midnight, resolve_wall_time, storage_boundary,
    storage_timestamp, timestamp_in_timezone, BoundarySide,
};
pub(crate) use stats_model::{
    entity_json, query_bounds, rows_in_timezone, singular_compat_value, ComparisonBucket,
    ComparisonWindow, NormalizedStatsQuery, QueryBounds, StatsRange, StatsScope,
};
pub(crate) use stats_rows::{
    aggregate_context_composition, aggregate_provider_split, append_stats_filters_with_entity,
    local_token_history, map_stat_row, read_local_rows_on,
};
use stats_rows::{aggregate_rows_for_window, read_local_rows_filtered};

#[cfg(test)]
use behavior::{
    add_behavior_cost, build_local_behavior_analysis, build_request_size_bins,
    get_local_behavior_analysis_impl_at, local_behavior_analysis_at,
};
#[cfg(test)]
use details::{
    decode_detail_cursor, encode_detail_cursor, get_usage_details_impl_at, query_detail_facet,
    query_detail_facet_with_entity, query_detail_items, query_detail_items_with_entity,
    query_filtered_summary, query_filtered_summary_with_entity, DetailFacet,
};
#[cfg(test)]
pub(crate) use entity::{build_local_entity_dashboard, build_local_entity_metrics};
#[cfg(test)]
use entity::{get_local_entity_dashboard_impl_at, query_local_entity_heatmap};
#[cfg(test)]
pub(crate) use stats::comparison_slot_count;
#[cfg(test)]
use stats::{
    build_comparison, delta_value, earliest_query_start, get_local_stats_v2_impl_at,
    insert_stats_v2_fields,
};
#[cfg(test)]
pub(crate) use stats_rows::{initial_trends_at, trend_key};

#[cfg(test)]
#[path = "tests/behavior_analysis_tests.rs"]
mod behavior_analysis_tests;
#[cfg(test)]
#[path = "tests/cache_savings_tests.rs"]
mod cache_savings_tests;
#[cfg(test)]
#[path = "tests/day_start_tests.rs"]
mod day_start_tests;
#[cfg(test)]
#[path = "tests/details_summary_matches_overview_tests.rs"]
mod details_summary_matches_overview_tests;
#[cfg(test)]
#[path = "tests/local_stats_v2_tests.rs"]
mod local_stats_v2_tests;
#[cfg(test)]
#[path = "tests/overlay_test_support.rs"]
pub(crate) mod overlay_test_support;
#[cfg(test)]
#[path = "tests/project_dimension_guard_tests.rs"]
mod project_dimension_guard_tests;
#[cfg(test)]
#[path = "tests/scan_scale_gate_tests.rs"]
mod scan_scale_gate_tests;
#[cfg(test)]
#[path = "tests/stats_perf_tests.rs"]
pub(crate) mod stats_perf_tests;
