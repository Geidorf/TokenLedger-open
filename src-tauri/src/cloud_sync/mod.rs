//! 云端同步：把本机账本按日汇总推上去，并清掉该退役的云端行。

mod device_cloud_move;
pub(crate) mod gateway_cloud;
mod peer_shared_cloud;
mod pipeline;
mod purge;
mod scanner_sync;
mod sync_history_guard;

pub(crate) use pipeline::*;
use purge::*;

#[cfg(test)]
#[path = "tests/cloud_local_rows_http_tests.rs"]
mod cloud_local_rows_http_tests;
#[cfg(test)]
#[path = "tests/codex_rebuild_sync_gate_tests.rs"]
mod codex_rebuild_sync_gate_tests;
#[cfg(test)]
#[path = "tests/sync_revision_tests.rs"]
mod sync_revision_tests;
