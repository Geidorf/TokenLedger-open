//! 云端汇总：总览、明细、实体看板的 RPC，以及「本机 / 云端」统一入口。

mod cached;
mod queries;
mod response;
mod rpc;
mod scoped;

pub(crate) use cached::*;
pub(crate) use queries::*;
pub(crate) use response::*;
pub(crate) use rpc::*;
pub(crate) use scoped::*;

#[cfg(test)]
#[path = "tests/cloud_detail_cache_semantics_tests.rs"]
mod cloud_detail_cache_semantics_tests;
#[cfg(test)]
#[path = "tests/cloud_stats_v2_tests.rs"]
mod cloud_stats_v2_tests;
