//! 云端同步：把本机账本按日汇总推上去，并清掉该退役的云端行。

mod device_cloud_move;
pub(crate) mod gateway_cloud;
mod peer_shared_cloud;
mod pipeline;
mod purge;
mod scanner_sync;
mod session;
mod sync_history_guard;

#[cfg(test)]
pub(crate) use pipeline::{
    acquire_cloud_sync_singleflight, PENDING_SYNC_WORK_SQL, RAW_SYNC_LOGS_SQL,
};
pub(crate) use pipeline::{background_sync_to_supabase_impl, sync_to_supabase_impl};

#[cfg(test)]
#[path = "tests/cloud_local_rows_http_tests.rs"]
mod cloud_local_rows_http_tests;
#[cfg(test)]
#[path = "tests/codex_rebuild_sync_gate_tests.rs"]
mod codex_rebuild_sync_gate_tests;
#[cfg(test)]
#[path = "tests/sync_revision_tests.rs"]
mod sync_revision_tests;
