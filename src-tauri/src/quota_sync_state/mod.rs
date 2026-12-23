//! 额度同步在本机的状态：绑定、远端镜像、待清除意图、停止标记，以及「能不能发」的协调器。
//!
//! 不发任何请求。登录模块失效会话时要在同一步里停掉额度同步（失败即封锁），
//! 所以这一半必须在 `cloud_session` 之下；真正的上传与拉取在 `quota_sync`。

use crate::app_paths::AppContext;
use crate::quota::{QuotaScope, QuotaUnit};
use crate::settings::AppSettings;
use crate::{poisoned_lock, quota, settings};
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

mod coordinator;
mod error;
mod local_state;
mod model;
mod persistence;
mod projection;
mod stop;
mod validation;

pub(crate) use coordinator::*;
pub(crate) use error::*;
pub(crate) use local_state::*;
pub(crate) use model::*;
pub(crate) use persistence::*;
pub(crate) use projection::*;
pub(crate) use stop::*;
pub(crate) use validation::*;

/// Epoch/generation stream shared by every transport. Binding, delete and
/// global clear always use the v2 functions (contract §6.1).
pub(crate) const TRANSPORT_VERSION: u8 = 2;

/// Read/write transport that additionally carries `unit='currency'`. Clouds
/// without it answer PGRST202/404 and the client falls back to v2.
pub(crate) const CURRENCY_TRANSPORT_VERSION: u8 = 3;

pub(crate) const BINDING_SCHEMA_VERSION: u8 = 2;

pub(crate) const BINDING_FILE: &str = "quota_sync_binding_v2.json";

pub(crate) const MAX_BINDING_BYTES: usize = 8 * 1024;

pub(crate) const REMOTE_CACHE_SCHEMA_VERSION: u8 = 2;

pub(crate) const REMOTE_CACHE_FILE: &str = "quota_remote_cache_v2.json";

pub(crate) const MAX_REMOTE_CACHE_BYTES: usize = 128 * 1024;

pub(crate) const REMOTE_CLEAR_PENDING_FILE: &str = "quota_remote_clear_pending_v1.json";

pub(crate) const REMOTE_CLEAR_PENDING_LOCK_FILE: &str =
    "quota_remote_clear_pending_v1.lock.sqlite3";

pub(crate) const REMOTE_CLEAR_PENDING_SCHEMA_VERSION: u8 = 1;

pub(crate) const MAX_REMOTE_CLEAR_PENDING_BYTES: usize = 32 * 1024;

pub(crate) const MAX_REMOTE_CLEAR_PENDING_ENTRIES: usize = 64;

pub(crate) const MAX_REMOTE_CLEAR_INTENT_ID_BYTES: usize = 128;

pub(crate) const REMOTE_CLEAR_PENDING_TTL_HOURS: i64 = 25;

pub(crate) const REMOTE_CLEAR_PENDING_LOCK_TIMEOUT_MILLIS: u64 = 2_000;

pub(crate) const LOCAL_STOP_FILE: &str = "quota_local_stop_v1.json";

pub(crate) const LOCAL_STATE_LOCK_FILE: &str = "quota_local_state.lock.sqlite3";

pub(crate) const LOCAL_STATE_LOCK_TIMEOUT_MILLIS: u64 = 2_000;

pub(crate) const LOCAL_STOP_SCHEMA_VERSION: u8 = 1;

pub(crate) const MAX_LOCAL_STOP_BYTES: usize = 1024;

pub(crate) const PRODUCER_MAX_BYTES: usize = 60 * 1024;

pub(crate) const MAX_RPC_RESPONSE_BYTES: usize = 128 * 1024;

pub(crate) const MAX_CLEAR_METADATA_BYTES: usize = 1024;

pub(crate) const MAX_ERROR_RESPONSE_BYTES: usize = 8 * 1024;

pub(crate) const MAX_PROVIDERS: usize = 8;

pub(crate) const MAX_WINDOWS_PER_PROVIDER: usize = 16;

pub(crate) const MAX_STRING_BYTES: usize = 512;

pub(crate) const MAX_STABLE_ID_BYTES: usize = 128;

pub(crate) const MAX_TIMELINE_INTEGER: u64 = i32::MAX as u64;

pub(crate) const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

pub(crate) const REMOTE_CLEAR_INCOMPLETE: &str = "quota_sync_remote_clear_incomplete";
