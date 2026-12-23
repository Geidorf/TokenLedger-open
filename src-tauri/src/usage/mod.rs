//! 本机用量口径：账本行怎么读、怎么归并、怎么算成看板、明细、行为与实体。
//!
//! 界面、命令行、MCP、报表、提醒与壁纸都从这里取数，不各自查账本。
//! - `day_start`：某一刻属于哪一天、哪个周期；
//! - `query` / `stats_model` / `stats_rows`：查询条件与账本行；
//! - `gateway_overlay`：扫描账本与网关账本怎么合成一份；
//! - `stats` / `behavior` / `details` / `entity`：四种视图；
//! - `external_ledger_import` / `peer_shared` / `import_store`：并入的外部用量；
//! - `ledger_export`：导出。

mod behavior;
mod day_start;
mod details;
mod entity;
pub mod external_ledger_import;
pub(crate) mod gateway_overlay;
mod import_store;
mod ledger;
mod ledger_export;
pub(crate) mod peer_shared;
pub(crate) mod price_memo;
mod query;
mod stats;
pub(crate) mod stats_model;
mod stats_rows;

pub(crate) use behavior::*;
pub(crate) use day_start::DayStart;
pub(crate) use details::*;
pub(crate) use entity::*;
pub(crate) use gateway_overlay::refresh_query_snapshot;
pub(crate) use ledger::*;
pub(crate) use ledger_export::*;
pub(crate) use query::*;
pub(crate) use stats::*;
pub(crate) use stats_model::*;
pub(crate) use stats_rows::*;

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
