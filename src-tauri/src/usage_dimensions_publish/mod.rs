//! Uploads three per-day usage dimensions (sessions, gateway accounts, average
//! context composition) for the Android read-only views
//! (docs/contracts/usage-dimensions-cloud-v1.md).
//!
//! Every number comes from the same local functions the desktop views use: the
//! Stats v2 aggregates (`providers`, `contextComposition`) and the behaviour analysis
//! (`sessions`), grouped by local day for this machine only. Only sizes,
//! counts and the whitelisted account names leave this computer; session IDs are
//! replaced by an HMAC keyed with a secret that never leaves the OS keychain.
//!
//! Each dimension has its own switch, off by default. Turning one off deletes that
//! dimension's cloud rows (`clear_usage_dimension_v1`) and stops uploading it; a
//! marker file per dimension lets that clear resume after a restart. Uploads ride
//! the existing cloud sync cycle (a nudge after each successful sync) and never
//! touch `token_logs` sync.
//!
//! The tray's background-sync pause (`background_sync_paused`) holds every automatic
//! upload: the launch backfill, failure retries and nudges from background syncs. A
//! manual sync still uploads, and pending clears still run (they delete data).

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use chrono::{Local, NaiveDate, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::gateway::SecretStore;
use crate::poisoned_lock;
use crate::settings::AppSettings;
use crate::usage::LocalStatsQuery;

const TICK: Duration = Duration::from_secs(5);
const SIGNED_OUT_RETRY: Duration = Duration::from_secs(30);
/// Contract §5: a missing RPC is retried after five minutes.
const NOT_DEPLOYED_RETRY: Duration = Duration::from_secs(300);
const MAX_BACKOFF: Duration = Duration::from_secs(300);
const MAX_RESPONSE_BYTES: usize = 8 * 1024;
const RPC_TIMEOUT: Duration = Duration::from_secs(30);

/// Days kept in the cloud (contract §1) and backfilled on first enable.
pub const WINDOW_DAYS: i64 = 90;
/// One day of margin under the server's `UTC date − 90` floor: a batch with a single
/// day out of range is rejected as a whole.
const OLDEST_SAFE_UTC_OFFSET: i64 = WINDOW_DAYS - 1;
/// Chunk limits, well inside contract §3.1 (92 dates per dimension, 10000 rows,
/// 2 MiB of `jsonb::text`).
const MAX_DATES_PER_CALL: usize = 31;
const MAX_ROWS_PER_CALL: usize = 2000;
const MAX_PAYLOAD_BYTES: usize = 1024 * 1024;
const _: () = assert!(
    MAX_DATES_PER_CALL <= 92 && MAX_ROWS_PER_CALL <= 10_000 && MAX_PAYLOAD_BYTES <= 2 * 1024 * 1024
);
/// Contract §3.1: at most 500 session rows per day.
pub(crate) const MAX_SESSION_ROWS_PER_DAY: usize = 500;
const MAX_LABEL_CHARS: usize = 128;

const STATE_FILE: &str = "usage-dimensions-publish-v1.json";
const SESSION_SECRET_ACCOUNT: &str = "usage-dimensions-session-key-v1";

mod days;
mod payload;

pub(crate) use payload::{context_day, provider_day, session_day};
#[cfg(test)]
pub(crate) use payload::{hh_mm, provider_bucket, session_key, OTHER_PROVIDER};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Dimension {
    Sessions,
    Providers,
    Context,
}

impl Dimension {
    pub const ALL: [Dimension; 3] = [
        Dimension::Sessions,
        Dimension::Providers,
        Dimension::Context,
    ];

    /// The payload key and the `clear_usage_dimension_v1` argument.
    pub fn as_str(self) -> &'static str {
        match self {
            Dimension::Sessions => "sessions",
            Dimension::Providers => "providers",
            Dimension::Context => "context",
        }
    }

    fn index(self) -> usize {
        match self {
            Dimension::Sessions => 0,
            Dimension::Providers => 1,
            Dimension::Context => 2,
        }
    }

    fn marker_file(self) -> String {
        format!("usage-dimension-{}-clear-pending", self.as_str())
    }
}

/// Which switches are on, indexed by [`Dimension::index`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Mask([bool; 3]);

impl Mask {
    pub fn from_settings(settings: &AppSettings) -> Self {
        Mask([
            settings.usage_dimension_sessions_enabled,
            settings.usage_dimension_providers_enabled,
            settings.usage_dimension_context_enabled,
        ])
    }

    pub fn has(self, dimension: Dimension) -> bool {
        self.0[dimension.index()]
    }

    fn any(self) -> bool {
        self.0.iter().any(|on| *on)
    }

    fn enabled(self) -> impl Iterator<Item = Dimension> {
        Dimension::ALL.into_iter().filter(move |d| self.has(*d))
    }

    /// True when every dimension on in `self` is still on in `now`.
    fn still_covered_by(self, now: Mask) -> bool {
        self.enabled().all(|d| now.has(d))
    }
}

// ---------------------------------------------------------------------------
// Status for the settings page

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DimensionStatus {
    /// `off` | `clearing` | `signed-out` | `not-deployed` | `ok` | `error` | `starting`
    pub state: &'static str,
    pub last_uploaded_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageDimensionsStatus {
    pub sessions: DimensionStatus,
    pub providers: DimensionStatus,
    pub context: DimensionStatus,
}

impl UsageDimensionsStatus {
    fn get_mut(&mut self, dimension: Dimension) -> &mut DimensionStatus {
        match dimension {
            Dimension::Sessions => &mut self.sessions,
            Dimension::Providers => &mut self.providers,
            Dimension::Context => &mut self.context,
        }
    }
}

fn off_status() -> DimensionStatus {
    DimensionStatus {
        state: "off",
        ..Default::default()
    }
}

fn status_cell() -> &'static Mutex<UsageDimensionsStatus> {
    static STATUS: OnceLock<Mutex<UsageDimensionsStatus>> = OnceLock::new();
    STATUS.get_or_init(|| {
        Mutex::new(UsageDimensionsStatus {
            sessions: off_status(),
            providers: off_status(),
            context: off_status(),
        })
    })
}

fn set_status(dimension: Dimension, update: impl FnOnce(&mut DimensionStatus)) {
    let mut guard = poisoned_lock::lock(status_cell());
    update(guard.get_mut(dimension));
}

fn set_status_for(mask: Mask, update: impl Fn(&mut DimensionStatus)) {
    for dimension in mask.enabled() {
        set_status(dimension, &update);
    }
}

/// What the settings page shows next to the three switches.
#[tauri::command]
pub fn usage_dimensions_publish_status(
    window: tauri::WebviewWindow,
) -> Result<UsageDimensionsStatus, String> {
    crate::app_windows::require_main(
        window.label(),
        pick!(
            "用量维度同步状态只允许主窗口读取。",
            "Only the main window can read the usage dimension sync status."
        ),
    )?;
    Ok(poisoned_lock::lock(status_cell()).clone())
}

// ---------------------------------------------------------------------------
// Sync-cycle hook

/// Which kind of cloud sync asked for the next pass; a manual one wins over a
/// background one waiting in the same slot.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Nudge {
    None = 0,
    Background = 1,
    Manual = 2,
}

impl Nudge {
    fn from_u8(value: u8) -> Self {
        match value {
            2 => Nudge::Manual,
            1 => Nudge::Background,
            _ => Nudge::None,
        }
    }
}

static SYNC_NUDGE: AtomicU8 = AtomicU8::new(Nudge::None as u8);

/// Called after each successful cloud sync: the next pass re-sends today, yesterday
/// and changed days. Only sets a flag, so `token_logs` sync never waits on this.
/// `manual` marks the user's explicit sync, which uploads even while the tray's
/// background sync is paused.
pub fn nudge_after_cloud_sync(manual: bool) {
    record_nudge(&SYNC_NUDGE, manual);
}

fn record_nudge(slot: &AtomicU8, manual: bool) {
    let nudge = if manual {
        Nudge::Manual
    } else {
        Nudge::Background
    };
    slot.fetch_max(nudge as u8, Ordering::SeqCst);
}

// ---------------------------------------------------------------------------
// Pure mapping (contract §2.1, §2.2, §3.1)

/// Rows a day entry adds toward the per-call row limit.
fn entry_rows(entry: &Value) -> usize {
    match entry.get("rows") {
        Some(rows) => rows.as_array().map_or(0, Vec::len),
        None => usize::from(!entry["row"].is_null()),
    }
}

fn stored_counts(payload: &Value) -> Value {
    let mut counts = Map::new();
    for dimension in Dimension::ALL {
        let rows: usize = payload[dimension.as_str()]["days"]
            .as_array()
            .into_iter()
            .flatten()
            .map(entry_rows)
            .sum();
        counts.insert(dimension.as_str().to_string(), json!(rows));
    }
    Value::Object(counts)
}

/// One local day's entries for the dimensions being sent that day.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DayParts {
    pub date: String,
    /// Indexed by [`Dimension::index`].
    pub entries: [Option<Value>; 3],
}

/// One RPC call: its payload and the (dimension, date) pairs it stores.
#[derive(Clone, Debug, PartialEq)]
pub struct Chunk {
    pub payload: Value,
    pub covers: Vec<(Dimension, String)>,
}

fn payload_of(machine: &str, days: &[&DayParts]) -> Value {
    let mut payload = Map::new();
    payload.insert("v".to_string(), json!(1));
    payload.insert("machine".to_string(), json!(machine));
    for dimension in Dimension::ALL {
        let entries: Vec<&Value> = days
            .iter()
            .filter_map(|day| day.entries[dimension.index()].as_ref())
            .collect();
        if !entries.is_empty() {
            payload.insert(dimension.as_str().to_string(), json!({ "days": entries }));
        }
    }
    Value::Object(payload)
}

/// Packs whole days into calls that stay inside the chunk limits. A dimension with no
/// entries in a call is omitted from it, so the server leaves it untouched.
pub fn build_chunks(machine: &str, days: &[DayParts]) -> Vec<Chunk> {
    let mut chunks = Vec::new();
    let mut current: Vec<&DayParts> = Vec::new();
    let mut rows = 0;
    let flush = |current: &mut Vec<&DayParts>, chunks: &mut Vec<Chunk>| {
        if current.is_empty() {
            return;
        }
        let covers = current
            .iter()
            .flat_map(|day| {
                Dimension::ALL
                    .into_iter()
                    .filter(|d| day.entries[d.index()].is_some())
                    .map(|d| (d, day.date.clone()))
            })
            .collect();
        chunks.push(Chunk {
            payload: payload_of(machine, current),
            covers,
        });
        current.clear();
    };
    for day in days
        .iter()
        .filter(|day| day.entries.iter().any(Option::is_some))
    {
        let day_rows: usize = day.entries.iter().flatten().map(entry_rows).sum();
        let fits = current.len() < MAX_DATES_PER_CALL && rows + day_rows <= MAX_ROWS_PER_CALL && {
            let mut trial = current.clone();
            trial.push(day);
            crate::cloud_snapshot::server_text_len(&payload_of(machine, &trial))
                <= MAX_PAYLOAD_BYTES
        };
        if !fits {
            flush(&mut current, &mut chunks);
            rows = 0;
        }
        current.push(day);
        rows += day_rows;
    }
    flush(&mut current, &mut chunks);
    chunks
}

/// The backfill window, newest first: up to 90 local days ending today, never older
/// than the server's retention floor minus a day of margin.
pub fn window_dates(local_today: NaiveDate, utc_today: NaiveDate) -> Vec<NaiveDate> {
    let floor = utc_today - chrono::Duration::days(OLDEST_SAFE_UTC_OFFSET);
    (0..WINDOW_DAYS)
        .map(|back| local_today - chrono::Duration::days(back))
        .filter(|date| *date >= floor)
        .collect()
}

/// Days to send for one dimension: today and yesterday always, and every other day in
/// the window whose local fingerprint differs from the one last stored in the cloud
/// (never-uploaded days with data on first enable, days whose records changed, and
/// days whose records were deleted locally).
pub fn due_dates(
    window: &[NaiveDate],
    current: &BTreeMap<String, String>,
    uploaded: &BTreeMap<String, String>,
) -> Vec<String> {
    window
        .iter()
        .enumerate()
        .filter_map(|(position, date)| {
            let date = date.format("%Y-%m-%d").to_string();
            let changed = current.get(&date) != uploaded.get(&date);
            (position < 2 || changed).then_some(date)
        })
        .collect()
}

fn day_fingerprint(day: &DayParts) -> String {
    let bytes = serde_json::to_vec(&day.entries).expect("JSON usage aggregates are serializable");
    crate::stable_hash::sha256_hex(&bytes)
}

// ---------------------------------------------------------------------------
// Session secret (contract §2.2)

fn parse_secret(hex: &str) -> Option<[u8; 32]> {
    let hex = hex.trim();
    if hex.len() != 64 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mut out = [0u8; 32];
    for (index, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// Reads the 32-byte session secret from the keychain, creating it on first use.
pub fn load_or_create_session_secret(store: &dyn SecretStore) -> Result<[u8; 32], String> {
    if let Some(stored) = store.get(SESSION_SECRET_ACCOUNT)? {
        return parse_secret(&stored).ok_or_else(|| {
            msg!(
                "本机会话密钥格式无效",
                "This computer’s session key has an invalid format"
            )
        });
    }
    let mut secret = [0u8; 32];
    getrandom::fill(&mut secret).map_err(|error| {
        msg!(
            "生成会话密钥失败：{error}",
            "Could not create a session key: {error}"
        )
    })?;
    store.set(SESSION_SECRET_ACCOUNT, &crate::stable_hash::hex(&secret))?;
    Ok(secret)
}

// ---------------------------------------------------------------------------
// Persistent upload state

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
struct UploadState {
    #[serde(default)]
    user: String,
    #[serde(default)]
    machine: String,
    /// dimension → date → fingerprint stored in the cloud.
    #[serde(default)]
    uploaded: BTreeMap<String, BTreeMap<String, String>>,
}

impl UploadState {
    fn dimension(&self, dimension: Dimension) -> BTreeMap<String, String> {
        self.uploaded
            .get(dimension.as_str())
            .cloned()
            .unwrap_or_default()
    }

    fn forget(&mut self, dimension: Dimension) {
        self.uploaded.remove(dimension.as_str());
    }

    fn record(&mut self, dimension: Dimension, date: &str, fingerprint: Option<&String>) {
        let days = self
            .uploaded
            .entry(dimension.as_str().to_string())
            .or_default();
        match fingerprint {
            Some(fingerprint) => {
                days.insert(date.to_string(), fingerprint.clone());
            }
            None => {
                days.remove(date);
            }
        }
    }

    fn prune(&mut self, oldest: &str) {
        for days in self.uploaded.values_mut() {
            days.retain(|date, _| date.as_str() >= oldest);
        }
    }
}

// ---------------------------------------------------------------------------
// Cloud calls

use crate::cloud_rpc::RpcError;

/// 本 RPC 认得的那组服务端错误码；别的文本一律折叠成 `HTTP {status}`。
fn classify_failure(status: u16, body: &[u8]) -> RpcError {
    crate::cloud_rpc::classify_failure(status, body, |message| {
        matches!(
            message,
            "usage_dimensions_invalid_payload"
                | "usage_dimensions_payload_too_large"
                | "usage_dimensions_date_out_of_range"
                | "usage_dimensions_provider_not_allowed"
                | "usage_dimensions_identity_required"
        )
    })
}

async fn call_rpc(
    app: &AppContext,
    expected_user: &str,
    function: &str,
    body: Value,
    still_wanted: &(dyn Fn() -> bool + Send + Sync),
) -> Result<RpcReply<crate::cloud_session::CloudSessionUseLease>, RpcError> {
    let (config, lease) = crate::cloud_session::acquire_current_cloud_session(app)
        .await
        .map_err(|_| {
            RpcError::Failed(msg!("读取云端会话失败", "Could not read the cloud session"))
        })?;
    let session = config
        .session
        .as_ref()
        .filter(|session| session.user_id == expected_user)
        .ok_or(RpcError::AccountChanged)?;
    let client = crate::cloud_session::cloud_client_builder(RPC_TIMEOUT)
        .build()
        .map_err(|_| {
            RpcError::Failed(msg!(
                "创建云端连接失败",
                "Could not create a cloud connection"
            ))
        })?;
    lease
        .ensure_current(app)
        .map_err(|_| RpcError::AccountChanged)?;
    if !still_wanted() {
        return Err(RpcError::Cancelled);
    }
    let response = crate::cloud_session::rpc_request(
        &client,
        &config.supabase_url,
        &config.supabase_key,
        &session.access_token,
        function,
        &body,
    )
    .send()
    .await
    .map_err(|_| RpcError::Failed(msg!("连接云端失败", "Could not connect to the cloud")))?;
    let status = response.status().as_u16();
    let bytes = crate::cloud_rpc::read_bounded(response, MAX_RESPONSE_BYTES).await?;
    lease
        .ensure_current(app)
        .map_err(|_| RpcError::AccountChanged)?;
    if function != "clear_usage_dimension_v1" && !still_wanted() {
        return Err(RpcError::Cancelled);
    }
    if !(200..300).contains(&status) {
        return Err(classify_failure(status, &bytes));
    }
    Ok(RpcReply {
        value: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        fence: lease,
    })
}

struct RpcReply<Fence> {
    value: Value,
    fence: Fence,
}

// ---------------------------------------------------------------------------
// The upload loop

/// One local day of source data; each part only when a dimension needs it.
#[derive(Clone, Debug, Default)]
pub(crate) struct DayData {
    pub(crate) stats: Option<Value>,
    pub(crate) behavior: Option<Value>,
}

/// Everything the loop touches outside itself, so it can be driven by a fake in tests.
trait PublishIo: Sync {
    type Fence;

    fn mask(&self) -> Mask;
    /// The account in the local cloud config; `None` only when it cannot be read,
    /// signed out reads as an empty user.
    fn stored_user(&self) -> Option<String>;
    /// Accounts a clear is still owed to, per dimension.
    fn owners(&self, dimension: Dimension) -> Result<BTreeSet<String>, String>;
    fn save_owners(&self, dimension: Dimension, owners: &BTreeSet<String>) -> Result<(), String>;
    fn load_state(&self) -> Result<UploadState, String>;
    fn save_state(&self, state: &UploadState) -> Result<(), String>;
    fn session_secret(&self) -> Result<[u8; 32], String>;
    fn take_nudge(&self) -> Nudge;
    fn nudge_pending(&self) -> bool;
    /// The tray's background-sync pause, read fresh each time.
    fn background_paused(&self) -> bool;
    fn today(&self) -> (NaiveDate, NaiveDate);
    fn commit(
        &self,
        fence: &Self::Fence,
        wanted: Option<Mask>,
        mutation: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), RpcError>;
    async fn fingerprints(
        &self,
        oldest: &str,
        newest: &str,
    ) -> Result<BTreeMap<String, String>, String>;
    async fn day(&self, date: &str, stats: bool, behavior: bool) -> Result<DayData, String>;
    async fn rpc(
        &self,
        user: &str,
        function: &str,
        body: Value,
        still_wanted: &(dyn Fn() -> bool + Send + Sync),
    ) -> Result<RpcReply<Self::Fence>, RpcError>;
    async fn sleep(&self, duration: Duration);
}

struct AppIo {
    app: Arc<AppContext>,
    settings: Arc<Mutex<AppSettings>>,
    machine: String,
    data_dir: PathBuf,
    secret: Mutex<Option<[u8; 32]>>,
    days: Mutex<BTreeMap<String, DayData>>,
}

fn stats_query(machine: &str, start: &str, end: &str) -> LocalStatsQuery {
    LocalStatsQuery {
        range: "custom".to_string(),
        timezone: "local".to_string(),
        machines: Some(vec![machine.to_string()]),
        start: Some(start.to_string()),
        end: Some(end.to_string()),
        ..Default::default()
    }
}

fn parse_marker_owners(text: &str) -> Result<BTreeSet<String>, String> {
    let text = text.trim();
    let owners: BTreeSet<String> = if text.starts_with('[') {
        serde_json::from_str(text).map_err(|_| {
            msg!(
                "读取用量维度清理标记失败",
                "Could not read the cleanup marker for usage dimensions"
            )
        })?
    } else {
        // Accept the single-account marker written by earlier builds.
        BTreeSet::from([text.to_string()])
    };
    if owners.is_empty() || owners.iter().any(|owner| owner.trim().is_empty()) {
        return Err(msg!(
            "读取用量维度清理标记失败",
            "Could not read the cleanup marker for usage dimensions"
        ));
    }
    Ok(owners)
}

impl PublishIo for AppIo {
    type Fence = crate::cloud_session::CloudSessionUseLease;

    fn commit(
        &self,
        fence: &Self::Fence,
        wanted: Option<Mask>,
        mutation: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), RpcError> {
        fence
            .commit_if_current(&self.app, || {
                let Ok(settings) = self.settings.lock() else {
                    return Ok(Err(RpcError::Failed(msg!(
                        "读取用量维度设置失败",
                        "Could not read the usage dimension settings"
                    ))));
                };
                if wanted.is_some_and(|mask| !mask.still_covered_by(Mask::from_settings(&settings)))
                {
                    return Ok(Err(RpcError::Cancelled));
                }
                // Keep consent and the original account generation stable through
                // the durable receipt and its visible success state.
                Ok(mutation().map_err(RpcError::Failed))
            })
            .map_err(|_| RpcError::AccountChanged)?
    }

    fn mask(&self) -> Mask {
        self.settings
            .lock()
            .map(|guard| Mask::from_settings(&guard))
            .unwrap_or_default()
    }

    fn stored_user(&self) -> Option<String> {
        crate::cloud_rpc::stored_user(&self.app)
    }

    fn owners(&self, dimension: Dimension) -> Result<BTreeSet<String>, String> {
        match std::fs::read_to_string(self.data_dir.join(dimension.marker_file())) {
            Ok(text) => parse_marker_owners(&text),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BTreeSet::new()),
            _ => Err(msg!(
                "读取用量维度清理标记失败",
                "Could not read the cleanup marker for usage dimensions"
            )),
        }
    }

    fn save_owners(&self, dimension: Dimension, owners: &BTreeSet<String>) -> Result<(), String> {
        let path = self.data_dir.join(dimension.marker_file());
        if owners.is_empty() {
            match std::fs::remove_file(path) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(_) => Err(msg!(
                    "保存用量维度清理标记失败",
                    "Could not save the cleanup marker for usage dimensions"
                )),
            }
        } else {
            let bytes = serde_json::to_vec(owners).map_err(|_| {
                msg!(
                    "保存用量维度清理标记失败",
                    "Could not save the cleanup marker for usage dimensions"
                )
            })?;
            crate::private_app_data::write_private_app_data_file(
                &self.data_dir,
                &dimension.marker_file(),
                &bytes,
            )
        }
        .map_err(|_| {
            msg!(
                "保存用量维度清理标记失败",
                "Could not save the cleanup marker for usage dimensions"
            )
        })
    }

    fn load_state(&self) -> Result<UploadState, String> {
        match std::fs::read(self.data_dir.join(STATE_FILE)) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| {
                msg!(
                    "读取用量维度同步状态失败",
                    "Could not read the usage dimension sync state"
                )
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                Ok(UploadState::default())
            }
            Err(_) => Err(msg!(
                "读取用量维度同步状态失败",
                "Could not read the usage dimension sync state"
            )),
        }
    }

    fn save_state(&self, state: &UploadState) -> Result<(), String> {
        let bytes = serde_json::to_vec(state).map_err(|_| {
            msg!(
                "保存用量维度同步状态失败",
                "Could not save the usage dimension sync state"
            )
        })?;
        crate::private_app_data::write_private_app_data_file(&self.data_dir, STATE_FILE, &bytes)
            .map_err(|_| {
                msg!(
                    "保存用量维度同步状态失败",
                    "Could not save the usage dimension sync state"
                )
            })
    }

    fn session_secret(&self) -> Result<[u8; 32], String> {
        let mut cached = poisoned_lock::lock(&self.secret);
        if let Some(secret) = *cached {
            return Ok(secret);
        }
        let secret = load_or_create_session_secret(&crate::gateway::KeyringSecrets)?;
        *cached = Some(secret);
        Ok(secret)
    }

    fn take_nudge(&self) -> Nudge {
        Nudge::from_u8(SYNC_NUDGE.swap(Nudge::None as u8, Ordering::SeqCst))
    }

    fn nudge_pending(&self) -> bool {
        SYNC_NUDGE.load(Ordering::SeqCst) != Nudge::None as u8
    }

    fn background_paused(&self) -> bool {
        crate::settings::background_sync_paused_now(&self.app)
    }

    fn today(&self) -> (NaiveDate, NaiveDate) {
        (Local::now().date_naive(), Utc::now().date_naive())
    }

    async fn fingerprints(
        &self,
        oldest: &str,
        newest: &str,
    ) -> Result<BTreeMap<String, String>, String> {
        let mask = self.mask();
        let secret = mask
            .has(Dimension::Sessions)
            .then(|| self.session_secret())
            .transpose()?;
        let app = self.app.clone();
        let query = stats_query(&self.machine, oldest, newest);
        let days = tauri::async_runtime::spawn_blocking(move || {
            crate::usage_dimensions_publish::days::local_usage_dimension_days(
                &app,
                query,
                mask.has(Dimension::Providers) || mask.has(Dimension::Context),
                mask.has(Dimension::Sessions),
                Local::now(),
            )
        })
        .await
        .map_err(|_| {
            msg!(
                "读取本机用量维度失败",
                "Could not read this computer’s usage dimensions"
            )
        })??;
        let prints = days
            .iter()
            .map(|(date, data)| {
                (
                    date.clone(),
                    day_fingerprint(&day_parts(date, mask, data, secret.as_ref())),
                )
            })
            .collect();
        *self.days.lock().map_err(|_| {
            msg!(
                "读取本机用量维度失败",
                "Could not read this computer’s usage dimensions"
            )
        })? = days;
        Ok(prints)
    }

    async fn day(&self, date: &str, stats: bool, behavior: bool) -> Result<DayData, String> {
        let days = self.days.lock().map_err(|_| {
            msg!(
                "读取本机用量维度失败",
                "Could not read this computer’s usage dimensions"
            )
        })?;
        let data = days.get(date);
        Ok(DayData {
            stats: stats.then(|| {
                data.and_then(|day| day.stats.clone())
                    .unwrap_or_else(|| json!({}))
            }),
            behavior: behavior.then(|| {
                data.and_then(|day| day.behavior.clone())
                    .unwrap_or_else(|| json!({ "sessions": [] }))
            }),
        })
    }

    async fn rpc(
        &self,
        user: &str,
        function: &str,
        body: Value,
        still_wanted: &(dyn Fn() -> bool + Send + Sync),
    ) -> Result<RpcReply<Self::Fence>, RpcError> {
        call_rpc(&self.app, user, function, body, still_wanted).await
    }

    async fn sleep(&self, duration: Duration) {
        tokio::time::sleep(duration).await;
    }
}

/// How long to wait, the switches the pass acted on, and whether a sync nudge may cut
/// the wait short (not while backing off: the contract's retry delays hold).
struct Next {
    delay: Duration,
    acted_on: Mask,
    wake_on_nudge: bool,
}

struct Publisher {
    machine: String,
    /// Accounts a clear is owed to, per dimension; mirrors the marker files.
    markers: [BTreeSet<String>; 3],
    state: UploadState,
    last_mask: Mask,
    /// A failed clear is retried at this instant.
    clear_at: Option<Instant>,
    /// A cycle runs at this instant, or on the next nudge when `None`.
    cycle_at: Option<Instant>,
    /// Set while retrying a failure; nudges do not shorten the retry delay.
    failing: bool,
    backoff: Duration,
}

impl Publisher {
    /// Only the marker files and the small state file are read here: people who never
    /// turned a switch on do not touch the session store or the keychain.
    fn new(machine: String, io: &impl PublishIo) -> Result<Self, String> {
        Ok(Self {
            machine,
            markers: [
                io.owners(Dimension::Sessions)?,
                io.owners(Dimension::Providers)?,
                io.owners(Dimension::Context)?,
            ],
            state: io.load_state()?,
            last_mask: Mask::default(),
            clear_at: None,
            cycle_at: None,
            failing: false,
            backoff: TICK,
        })
    }

    fn back_off(&mut self) -> Duration {
        let delay = self.backoff;
        self.backoff = (self.backoff * 2).min(MAX_BACKOFF);
        delay
    }

    fn retry_in(&mut self, delay: Duration) -> Duration {
        self.failing = true;
        self.cycle_at = Some(Instant::now() + delay);
        delay
    }

    fn set_marker(
        &mut self,
        io: &impl PublishIo,
        dimension: Dimension,
        user: &str,
        pending: bool,
    ) -> Result<(), String> {
        let mut owners = self.markers[dimension.index()].clone();
        let changed = if pending {
            owners.insert(user.to_string())
        } else {
            owners.remove(user)
        };
        if changed {
            io.save_owners(dimension, &owners)?;
            self.markers[dimension.index()] = owners;
        }
        Ok(())
    }

    async fn run(mut self, io: impl PublishIo) {
        let mut next = Next {
            delay: TICK,
            acted_on: io.mask(),
            wake_on_nudge: false,
        };
        loop {
            wait(&io, &next).await;
            next = self.tick(&io).await;
        }
    }

    async fn tick(&mut self, io: &impl PublishIo) -> Next {
        let mask = io.mask();
        // Clears first: a switched-off dimension never uploads again.
        if self.clear_at.is_none_or(|at| Instant::now() >= at) {
            self.clear_at = self
                .clear_disabled(io, mask)
                .await
                .map(|delay| Instant::now() + delay);
        }
        for dimension in Dimension::ALL.into_iter().filter(|d| !mask.has(*d)) {
            set_status(dimension, |status| {
                if self.markers[dimension.index()].is_empty() {
                    *status = off_status();
                } else if !matches!(status.state, "error" | "not-deployed" | "signed-out") {
                    *status = DimensionStatus {
                        state: "clearing",
                        ..Default::default()
                    };
                }
            });
        }
        let gained = mask.enabled().any(|d| !self.last_mask.has(d));
        self.last_mask = mask;
        let idle = |publisher: &Self| Next {
            delay: TICK,
            acted_on: mask,
            wake_on_nudge: !publisher.failing,
        };
        if !mask.any() {
            self.cycle_at = None;
            self.failing = false;
            io.take_nudge();
            return idle(self);
        }
        if gained {
            // A newly enabled dimension starts its backfill right away.
            self.cycle_at = Some(Instant::now());
            self.failing = false;
            self.backoff = TICK;
            set_status_for(mask, |status| {
                if status.state == "off" {
                    status.state = "starting";
                }
            });
        }
        let nudge = io.take_nudge();
        let scheduled = self.cycle_at.is_some_and(|at| Instant::now() >= at);
        // While backing off a manual sync still waits for the retry to fall due, so a
        // pause cannot hold that retry past it.
        let manual = nudge == Nudge::Manual && (!self.failing || scheduled);
        let due = scheduled || (nudge != Nudge::None && !self.failing);
        if !due {
            return idle(self);
        }
        // Background sync paused: only a manual sync uploads. A due launch backfill or
        // retry stays scheduled and runs once the pause is lifted; a background nudge
        // is dropped, the next background sync nudges again.
        if !manual && io.background_paused() {
            if self.cycle_at.is_some() {
                set_status_for(mask, |status| {
                    status.state = "paused";
                    status.error = None;
                });
            }
            return idle(self);
        }
        let delay = self.cycle(io, mask, manual).await;
        Next {
            delay,
            ..idle(self)
        }
    }

    /// Deletes the cloud rows of every switched-off dimension still marked. Returns a
    /// longer wait when a clear has to be retried later.
    async fn clear_disabled(&mut self, io: &impl PublishIo, mask: Mask) -> Option<Duration> {
        let pending: Vec<Dimension> = Dimension::ALL
            .into_iter()
            .filter(|d| !mask.has(*d) && !self.markers[d.index()].is_empty())
            .collect();
        if pending.is_empty() {
            return None;
        }
        let user = io.stored_user()?;
        let mut wait = None;
        for dimension in pending {
            if user.is_empty() {
                // Signed out: the rows wait for the same account to come back. Reading
                // the local config each tick is cheap, so signing in clears promptly.
                set_status(dimension, |status| {
                    *status = DimensionStatus {
                        state: "signed-out",
                        ..Default::default()
                    };
                });
                continue;
            }
            if !self.markers[dimension.index()].contains(&user) {
                // Keep the original owner until it can authenticate again.
                set_status(dimension, |status| {
                    *status = DimensionStatus {
                        state: "signed-out",
                        ..Default::default()
                    };
                });
                continue;
            }
            // A lost clear reply may already have deleted the rows. Re-enabling
            // must backfill, including when the clear cannot be confirmed.
            if self.state.user == user || self.state.user.is_empty() {
                self.state.forget(dimension);
                if io.save_state(&self.state).is_err() {
                    wait = Some(self.back_off());
                    set_status(dimension, |status| {
                        status.state = "error";
                        status.error = Some(msg!(
                            "保存用量维度清理状态失败",
                            "Could not save the usage dimension cleanup state"
                        ));
                    });
                    continue;
                }
            }
            let switched_back_on = || !io.mask().has(dimension);
            set_status(dimension, |status| {
                *status = DimensionStatus {
                    state: "clearing",
                    ..Default::default()
                };
            });
            match io
                .rpc(
                    &user,
                    "clear_usage_dimension_v1",
                    json!({ "p_dimension": dimension.as_str() }),
                    &switched_back_on,
                )
                .await
            {
                Ok(_) if io.stored_user().as_deref() != Some(user.as_str()) => {}
                Ok(reply) if reply.value["deleted"].as_u64().is_some() => {
                    let mut next_state = self.state.clone();
                    next_state.forget(dimension);
                    let saved = io.commit(&reply.fence, None, || {
                        io.save_state(&next_state)?;
                        self.set_marker(io, dimension, &user, false)
                    });
                    if saved.is_ok() {
                        self.state = next_state;
                        self.backoff = TICK;
                    } else {
                        wait = Some(self.back_off());
                        set_status(dimension, |status| {
                            status.state = "error";
                            status.error = Some(msg!(
                                "保存用量维度清理状态失败",
                                "Could not save the usage dimension cleanup state"
                            ));
                        });
                    }
                }
                Ok(_) => {
                    wait = Some(self.back_off());
                    set_status(dimension, |status| {
                        status.state = "error";
                        status.error = Some(msg!(
                            "云端清理回应格式不符",
                            "The cloud cleanup reply has an unexpected format"
                        ));
                    });
                }
                Err(RpcError::NotDeployed) => {
                    wait = Some(NOT_DEPLOYED_RETRY);
                    set_status(dimension, |status| {
                        status.state = "not-deployed";
                        status.error = None;
                    });
                }
                Err(RpcError::AccountChanged) => {}
                // Turned back on: the next pass re-uploads and overwrites anyway.
                Err(RpcError::Cancelled) => {}
                Err(RpcError::Failed(error)) => {
                    log::warn!("usage dimension clear failed: {error}");
                    wait = Some(self.back_off());
                    set_status(dimension, |status| {
                        status.state = "error";
                        status.error = Some(msg!(
                            "云端清理尚未确认，将重试",
                            "The cloud cleanup is not confirmed yet and will be retried"
                        ));
                    });
                }
            }
        }
        wait
    }

    /// One upload cycle for every enabled dimension. Returns how long to wait.
    async fn cycle(&mut self, io: &impl PublishIo, mask: Mask, manual: bool) -> Duration {
        self.cycle_at = None;
        let user = match io.stored_user() {
            Some(user) if !user.is_empty() => user,
            Some(_) => {
                set_status_for(mask, |status| {
                    *status = DimensionStatus {
                        state: "signed-out",
                        ..Default::default()
                    }
                });
                // Not a failure: signing in should start the upload promptly.
                self.cycle_at = Some(Instant::now() + SIGNED_OUT_RETRY);
                return SIGNED_OUT_RETRY.min(TICK);
            }
            None => {
                let delay = self.back_off();
                set_status_for(mask, |status| {
                    status.state = "error";
                    status.error = Some(msg!(
                        "读取云端登录信息失败",
                        "Could not read the cloud sign-in information"
                    ));
                });
                return self.retry_in(delay).min(TICK);
            }
        };
        if self.state.user != user || self.state.machine != self.machine {
            self.state = UploadState {
                user: user.clone(),
                machine: self.machine.clone(),
                uploaded: BTreeMap::new(),
            };
        }
        // Marked before anything leaves, so a switch-off after a lost response still
        // clears.
        for dimension in mask.enabled() {
            if self.set_marker(io, dimension, &user, true).is_err() {
                set_status_for(mask, |status| {
                    status.state = "error";
                    status.error = Some(msg!(
                        "保存用量维度清理标记失败",
                        "Could not save the cleanup marker for usage dimensions"
                    ));
                });
                let delay = self.back_off();
                return self.retry_in(delay).min(TICK);
            }
        }

        match self.upload(io, mask, &user, manual).await {
            Ok(()) => {
                self.failing = false;
                self.backoff = TICK;
                TICK
            }
            Err(RpcError::Cancelled) => {
                self.cycle_at = Some(Instant::now());
                Duration::ZERO
            }
            Err(RpcError::AccountChanged) => {
                let state = match io.stored_user() {
                    Some(user) if user.is_empty() => "signed-out",
                    Some(_) => "starting",
                    None => "error",
                };
                set_status_for(mask, |status| {
                    *status = DimensionStatus {
                        state,
                        ..Default::default()
                    }
                });
                self.cycle_at = Some(Instant::now() + TICK);
                TICK
            }
            Err(RpcError::NotDeployed) => {
                set_status_for(mask, |status| {
                    status.state = "not-deployed";
                    status.error = None;
                });
                self.retry_in(NOT_DEPLOYED_RETRY).min(TICK)
            }
            Err(RpcError::Failed(error)) => {
                log::warn!("usage dimensions upload failed: {error}");
                let delay = self.back_off();
                set_status_for(mask, |status| {
                    status.state = "error";
                    status.error = Some(error.clone());
                });
                self.retry_in(delay).min(TICK)
            }
        }
    }

    async fn upload(
        &mut self,
        io: &impl PublishIo,
        mask: Mask,
        user: &str,
        manual: bool,
    ) -> Result<(), RpcError> {
        // A pause taken mid-pass stops an automatic pass before its next request.
        let allowed = || manual || !io.background_paused();
        let (local_today, utc_today) = io.today();
        let window = window_dates(local_today, utc_today);
        let (Some(newest), Some(oldest)) = (window.first(), window.last()) else {
            return Ok(());
        };
        let oldest = oldest.format("%Y-%m-%d").to_string();
        let newest = newest.format("%Y-%m-%d").to_string();
        let current = io.fingerprints(&oldest, &newest).await.map_err(|_| {
            RpcError::Failed(msg!(
                "读取本机统计失败",
                "Could not read this computer’s totals"
            ))
        })?;
        self.state.prune(&oldest);

        // date → dimensions due that day, newest first.
        let mut due: BTreeMap<String, Mask> = BTreeMap::new();
        for dimension in mask.enabled() {
            for date in due_dates(&window, &current, &self.state.dimension(dimension)) {
                due.entry(date).or_default().0[dimension.index()] = true;
            }
        }
        let secret = if mask.has(Dimension::Sessions) {
            Some(io.session_secret().map_err(|_| {
                RpcError::Failed(msg!("读取会话密钥失败", "Could not read the session key"))
            })?)
        } else {
            None
        };

        let mut days = Vec::with_capacity(due.len());
        for (date, wanted) in due.iter().rev() {
            if !wanted.still_covered_by(io.mask()) || !allowed() {
                return Err(RpcError::Cancelled);
            }
            let data = io
                .day(
                    date,
                    wanted.has(Dimension::Providers) || wanted.has(Dimension::Context),
                    wanted.has(Dimension::Sessions),
                )
                .await
                .map_err(|_| {
                    RpcError::Failed(msg!(
                        "读取本机统计失败",
                        "Could not read this computer’s totals"
                    ))
                })?;
            days.push(day_parts(date, *wanted, &data, secret.as_ref()));
        }

        let chunks = build_chunks(&self.machine, &days);
        let chunk_count = chunks.len();
        for (index, chunk) in chunks.into_iter().enumerate() {
            let dims = Mask(Dimension::ALL.map(|d| chunk.covers.iter().any(|(c, _)| *c == d)));
            let still_on = || dims.still_covered_by(io.mask()) && allowed();
            let expected_counts = stored_counts(&chunk.payload);
            let reply = io
                .rpc(
                    user,
                    "sync_usage_dimensions_v1",
                    json!({ "p_payload": chunk.payload }),
                    &still_on,
                )
                .await?;
            if io.stored_user().as_deref() != Some(user) {
                return Err(RpcError::AccountChanged);
            }
            if !still_on() {
                return Err(RpcError::Cancelled);
            }
            if reply.value["stored"] != expected_counts
                || reply.value["purged"].as_u64().is_none()
                || reply.value["retentionDays"].as_u64() != Some(WINDOW_DAYS as u64)
            {
                return Err(RpcError::Failed(msg!(
                    "云端回应格式不符",
                    "The cloud reply has an unexpected format"
                )));
            }
            let mut next_state = self.state.clone();
            for (dimension, date) in &chunk.covers {
                next_state.record(*dimension, date, current.get(date));
            }
            io.commit(&reply.fence, Some(mask), || {
                io.save_state(&next_state)?;
                if index + 1 == chunk_count {
                    let at = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
                    set_status_for(mask, |status| {
                        *status = DimensionStatus {
                            state: "ok",
                            last_uploaded_at: Some(at.clone()),
                            error: None,
                        }
                    });
                }
                Ok(())
            })?;
            self.state = next_state;
        }
        Ok(())
    }
}

/// Builds one day's entries for the dimensions due that day.
fn day_parts(date: &str, wanted: Mask, data: &DayData, secret: Option<&[u8; 32]>) -> DayParts {
    let empty = Value::Null;
    let stats = data.stats.as_ref().unwrap_or(&empty);
    let mut parts = DayParts {
        date: date.to_string(),
        ..Default::default()
    };
    if wanted.has(Dimension::Sessions) {
        if let (Some(behavior), Some(secret)) = (data.behavior.as_ref(), secret) {
            parts.entries[Dimension::Sessions.index()] = Some(session_day(date, behavior, secret));
        }
    }
    if wanted.has(Dimension::Providers) {
        parts.entries[Dimension::Providers.index()] = Some(provider_day(date, stats));
    }
    if wanted.has(Dimension::Context) {
        parts.entries[Dimension::Context.index()] = Some(context_day(date, stats));
    }
    parts
}

/// Waits in tick-sized slices and stops as soon as the switches differ from what the
/// last pass acted on, or a sync nudge arrives while not backing off.
async fn wait(io: &impl PublishIo, next: &Next) {
    let mut left = next.delay;
    while !left.is_zero()
        && io.mask() == next.acted_on
        && !(next.wake_on_nudge && io.nudge_pending())
    {
        let slice = left.min(TICK);
        io.sleep(slice).await;
        left -= slice;
    }
}

/// Runs for the life of the process. Every tick is cheap while all switches are off.
pub fn start(app: Arc<AppContext>, settings: Arc<Mutex<AppSettings>>) {
    tauri::async_runtime::spawn(async move {
        let machine = match crate::device_identity::for_data_dir(app.app_data_dir()) {
            Ok(machine) => machine,
            Err(_) => {
                set_status_for(Mask([true; 3]), |status| {
                    status.state = "error";
                    status.error = Some(msg!(
                        "读取本机设备标识失败",
                        "Could not read this computer’s device ID"
                    ));
                });
                return;
            }
        };
        let io = AppIo {
            data_dir: app.app_data_dir().to_path_buf(),
            app,
            settings,
            machine: machine.clone(),
            secret: Mutex::new(None),
            days: Mutex::new(BTreeMap::new()),
        };
        match Publisher::new(machine, &io) {
            Ok(publisher) => publisher.run(io).await,
            Err(_) => set_status_for(Mask([true; 3]), |status| {
                status.state = "error";
                status.error = Some(msg!(
                    "读取用量维度同步状态失败",
                    "Could not read the usage dimension sync state"
                ));
            }),
        }
    });
}
#[cfg(test)]
mod tests;
