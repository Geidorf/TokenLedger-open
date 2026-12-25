//! Local backup and migration (contract `local-backup-v1`).
//!
//! One passphrase-sealed file carries what a user set up and recorded on a
//! computer: the scanned ledger, the gateway's request accounting, settings,
//! budgets, gateway providers and routing groups, the price table and quota
//! alert choices. It is sealed like the external gateway's sync files
//! (PBKDF2-HMAC-SHA256 + AES-256-GCM, `peer_sync::backup`), under its own
//! format name so neither app mistakes one for the other.
//!
//! - No secret goes into a backup: provider API keys, the gateway's local
//!   token, WebDAV and cloud credentials stay in this computer's keychain. A
//!   restored provider that needs a key says so.
//! - Restoring always previews first and merges: ledger rows by the scanner's
//!   `unique_key`, gateway rows by their accounting identity, providers,
//!   routing groups and budget rules by id, settings one by one. Rows already
//!   here always win; for the rest the user picks which side wins.
//! - Before anything is written, the current data is copied to a local
//!   snapshot folder, so a restore can be undone by hand.

pub mod auto;
pub mod health;
mod rotation;
mod setup;

use crate::poisoned_lock;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Local};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

mod bundle;

use bundle::*;
pub use bundle::{Bundle, LedgerTable};
use setup::SettingsPolicy;
pub use setup::{SettingChanges, SettingDiffs};

use crate::app_paths::AppContext;
use crate::budget::{self, BudgetRule, BudgetSettings};
use crate::gateway::{
    accounting, AuthMode, Gateway, LedgerRecord, ProviderRecord, RoutingGroup, SetProviderKeyInput,
};
use crate::quota::alerts::{self, QuotaAlertSettings};
use crate::settings::{self, AppSettings};
use crate::{cache, db};

/// The sealed envelope's `format`.
pub const FORMAT: &str = "tokenledger-backup";
/// File name extension of a backup.
pub const EXTENSION: &str = "tlbackup";
const KIND: &str = "tokenledger-backup-bundle";
const SCHEMA: u32 = 1;
/// PBKDF2 rounds for files this build seals.
pub const ITERATIONS: u32 = 600_000;
const MAX_SEALED_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_PLAIN_BYTES: u64 = 1024 * 1024 * 1024;
pub const MIN_PASSPHRASE_CHARS: usize = 8;
const MAX_PASSPHRASE_BYTES: usize = 1024;
const SNAPSHOT_DIR: &str = "backups";
const SNAPSHOT_PREFIX: &str = "pre-restore-";
const SNAPSHOTS_KEPT: usize = 3;
const LEDGER_TABLE: &str = "token_logs";
/// Where the scanner keeps each cumulative source's baseline and reset
/// generation; without it a restored ledger would re-derive both from the rows
/// and reuse dedupe keys after the next reset.
const CUMULATIVE_TABLE: &str = "scan_cumulative_state";
/// Config files copied into a pre-restore snapshot, relative to the app dir.
const SNAPSHOT_FILES: [&str; 7] = [
    "app_settings.json",
    "budget_settings.json",
    "quota_alert_settings.json",
    "prices.json",
    "prices.overrides-state.json",
    "gateway/providers-v1.json",
    "gateway/routing-v1.json",
];

/// Serialises exports, restores and repairs: two of them at once would
/// snapshot or seal a half-written state.
static BUSY: Mutex<()> = Mutex::new(());

pub(crate) fn busy_lock() -> std::sync::MutexGuard<'static, ()> {
    poisoned_lock::lock(&BUSY)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub bytes: u64,
    pub ledger_rows: usize,
    pub gateway_requests: usize,
    pub providers: usize,
    pub routing_groups: usize,
}

/// Seals a backup of this computer into `dir` under `prefix<time>.tlbackup`.
pub fn export_to(
    app: &AppContext,
    gateway: &Gateway,
    dir: &Path,
    prefix: &str,
    passphrase: &str,
    iterations: u32,
) -> Result<ExportResult, String> {
    check_passphrase(passphrase)?;
    let _guard = busy_lock();
    let bundle = collect(app, gateway)?;
    let sealed = seal_bundle(&bundle, passphrase, iterations)?;
    fs::create_dir_all(dir).map_err(|error| {
        msg!(
            "创建备份文件夹失败：{error}",
            "Could not create the backup folder: {error}"
        )
    })?;
    let mut path = dir.join(file_name(prefix, Local::now()));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!(
            "{}-{n}.{EXTENSION}",
            file_name(prefix, Local::now()).trim_end_matches(&format!(".{EXTENSION}"))
        ));
        n += 1;
    }
    write_private(&path, &sealed)?;
    Ok(ExportResult {
        path: path.to_string_lossy().to_string(),
        bytes: sealed.len() as u64,
        ledger_rows: bundle.ledger.rows.len(),
        gateway_requests: bundle.gateway_requests.len(),
        providers: bundle.providers.len(),
        routing_groups: bundle.routing_groups.len(),
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub path: String,
    pub name: String,
    pub bytes: u64,
    /// Local RFC 3339 modification time.
    pub modified: String,
}

/// Backups in `dir`, newest first.
pub fn list_files(dir: &Path) -> Result<Vec<BackupFile>, String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(msg!(
                "读取备份文件夹失败：{error}",
                "Could not read the backup folder: {error}"
            ))
        }
    };
    let mut files: Vec<(std::time::SystemTime, BackupFile)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some(EXTENSION) {
                return None;
            }
            let metadata = entry.metadata().ok().filter(|meta| meta.is_file())?;
            let modified = metadata.modified().ok()?;
            Some((
                modified,
                BackupFile {
                    path: path.to_string_lossy().to_string(),
                    name: entry.file_name().to_string_lossy().to_string(),
                    bytes: metadata.len(),
                    modified: DateTime::<Local>::from(modified)
                        .to_rfc3339_opts(chrono::SecondsFormat::Secs, false),
                },
            ))
        })
        .collect();
    files.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
    Ok(files.into_iter().map(|(_, file)| file).collect())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemStatus {
    /// Not on this computer.
    New,
    /// The same here.
    Same,
    /// On this computer with other content.
    Differs,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDiff {
    pub id: String,
    pub name: String,
    pub status: ItemStatus,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowCounts {
    pub total: usize,
    /// Rows this computer does not have yet.
    pub new: usize,
    /// Rows already here (the same `unique_key` or accounting identity).
    pub known: usize,
    /// 原设备尚未上传的行。它们只恢复到本机账本，仍归原设备，不由本机
    /// 代为上传。
    pub other_computer_pending: usize,
    /// New rows from before the last clean-up here; restoring brings them back.
    pub cleaned_up: usize,
    pub first: Option<String>,
    pub last: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    /// SHA-256 of the sealed file read; restoring hands it back so a file
    /// swapped after the preview is refused.
    pub digest: String,
    pub created: String,
    pub app_version: String,
    pub machine: String,
    pub same_machine: bool,
    pub ledger: RowCounts,
    /// Gateway requests only restore onto the computer that made them: the
    /// cloud counts them under this computer's id, so another computer's
    /// requests would be uploaded a second time as its own.
    pub gateway_requests_restorable: bool,
    pub gateway_requests: RowCounts,
    pub providers: Vec<ItemDiff>,
    /// Providers the backup would add or change that have no API key here.
    pub providers_without_key: Vec<String>,
    pub routing_groups: Vec<ItemDiff>,
    pub budgets: Vec<ItemDiff>,
    pub settings: Option<ItemStatus>,
    pub setting_diffs: SettingDiffs,
    pub prices: Option<ItemStatus>,
    pub quota_alerts: Option<ItemStatus>,
    pub quota_alert_diffs: SettingDiffs,
    /// Whether settings still at their default should take the backup's values
    /// unless the user says otherwise: not on a computer already in use.
    pub fill_untouched: bool,
}

fn status_of<T: PartialEq>(local: Option<&T>, incoming: &T) -> ItemStatus {
    match local {
        None => ItemStatus::New,
        Some(local) if local == incoming => ItemStatus::Same,
        Some(_) => ItemStatus::Differs,
    }
}

fn unique_key_index(columns: &[String]) -> Result<usize, String> {
    columns
        .iter()
        .position(|column| column == "unique_key")
        .ok_or_else(|| {
            msg!(
                "备份里的账本缺少去重键。",
                "The ledger in the backup has no deduplication key."
            )
        })
}

/// 恢复行最终归属的设备。本机旧别名统一归到当前随机设备 ID；外机显式 ID
/// 保持不变；缺失、null 或空 ID 按备份所属设备补齐。原设备尚未上传的行
/// 只恢复到本机账本，仍归原设备，不会由本机代为上传。
struct Provenance {
    machine: Option<usize>,
    sync_status: Option<usize>,
    cloud_user: Option<usize>,
    /// This computer's ids: its device id and the host names its rows
    /// carried before it had one.
    local: Vec<String>,
    /// 当前随机设备 ID，`local` 的第一项。
    current: String,
    /// 备份所属设备；本机旧别名会解析为当前设备 ID。
    bundle_owner: String,
}

impl Provenance {
    fn new(conn: &Connection, columns: &[String], bundle_machine: &str) -> Result<Self, String> {
        let at = |name: &str| columns.iter().position(|column| column == name);
        let local = own_machine_ids(conn)?;
        let current = local
            .first()
            .cloned()
            .ok_or_else(|| msg!("无法识别当前设备。", "This device is not recognized."))?;
        let bundle_owner = if bundle_machine.is_empty() {
            String::new()
        } else if local.iter().any(|id| id == bundle_machine) {
            current.clone()
        } else {
            bundle_machine.to_string()
        };
        Ok(Self {
            machine: at("machine_id"),
            sync_status: at("sync_status"),
            cloud_user: at("cloud_user_id"),
            local,
            current,
            bundle_owner,
        })
    }

    /// 恢复行应写入的设备 ID。
    fn machine_id(&self, row: &[Value]) -> String {
        match self
            .machine
            .and_then(|at| row.get(at))
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
        {
            Some(id) if self.local.iter().any(|own| own == id) => self.current.clone(),
            Some(id) => id.to_string(),
            None => self.bundle_owner.clone(),
        }
    }

    /// The machine a row counts under, when it is not this computer.
    fn foreign_machine(&self, row: &[Value]) -> Option<String> {
        let own = self
            .machine
            .and_then(|at| row.get(at))
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty());
        match own {
            Some(id) if !self.local.iter().any(|own| own == id) => Some(id.to_string()),
            Some(_) => None,
            None if self.bundle_owner.is_empty() || self.bundle_owner == self.current => None,
            None => Some(self.bundle_owner.clone()),
        }
    }

    fn pending(&self, row: &[Value]) -> bool {
        let status = self
            .sync_status
            .and_then(|at| row.get(at))
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let user = self
            .cloud_user
            .and_then(|at| row.get(at))
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty());
        status == 0 || user.is_none()
    }

    /// Whether a row is another computer's and not uploaded yet.
    fn other_pending(&self, row: &[Value]) -> bool {
        self.foreign_machine(row).is_some() && self.pending(row)
    }
}

/// The cumulative source a ledger row belongs to: its key before any
/// `#<totals>` delta suffix.
fn source_key(unique_key: &str) -> &str {
    unique_key.split('#').next().unwrap_or(unique_key)
}

/// Cumulative sources (keys of the backup's `scanCumulative`) that this
/// computer has also scanned. Their rows split the same usage at other
/// checkpoints (a backup scanned at 100 then 200 holds `k` = 100 and a delta
/// of 100; a fresh scan at 200 holds `k` = 200), so merging row by row would
/// count it twice. Such a source keeps this computer's rows and state.
fn shared_cumulative_sources(
    conn: &Connection,
    cumulative: &LedgerTable,
) -> Result<BTreeSet<String>, String> {
    let Some(key) = cumulative
        .columns
        .iter()
        .position(|column| column == "unique_key")
    else {
        return Ok(BTreeSet::new());
    };
    let mut stmt = conn
        .prepare(&format!(
            "SELECT 1 FROM {LEDGER_TABLE}
              WHERE unique_key = ?1 OR (unique_key >= ?1 || '#' AND unique_key < ?1 || '$')
              LIMIT 1"
        ))
        .map_err(|error| error.to_string())?;
    let mut shared = BTreeSet::new();
    for row in &cumulative.rows {
        let Some(Value::String(source)) = row.get(key) else {
            continue;
        };
        if stmt.exists([source]).map_err(|error| error.to_string())? {
            shared.insert(source.clone());
        }
    }
    Ok(shared)
}

fn ledger_counts(
    db_path: &Path,
    table: &LedgerTable,
    cumulative: &LedgerTable,
    bundle_machine: &str,
) -> Result<RowCounts, String> {
    let mut counts = RowCounts {
        total: table.rows.len(),
        ..RowCounts::default()
    };
    if table.rows.is_empty() {
        return Ok(counts);
    }
    let key = unique_key_index(&table.columns)?;
    let conn = db::get_connection(db_path).map_err(|error| error.to_string())?;
    let shared = shared_cumulative_sources(&conn, cumulative)?;
    let provenance = Provenance::new(&conn, &table.columns, bundle_machine)?;
    // An unreadable clean-up date only leaves this note out of the preview.
    let retention = crate::ledger_retention::load(db_path).ok().flatten();
    let time = table
        .columns
        .iter()
        .position(|column| column == "timestamp");
    let mut stmt = conn
        .prepare(&format!(
            "SELECT 1 FROM {LEDGER_TABLE} WHERE unique_key = ?1"
        ))
        .map_err(|error| error.to_string())?;
    for row in &table.rows {
        let Some(Value::String(unique_key)) = row.get(key) else {
            continue;
        };
        if provenance.other_pending(row) {
            counts.other_computer_pending += 1;
        }
        if shared.contains(source_key(unique_key))
            || stmt
                .exists([unique_key])
                .map_err(|error| error.to_string())?
        {
            counts.known += 1;
        } else if let (Some(retention), Some(timestamp)) = (
            &retention,
            time.and_then(|at| row.get(at)).and_then(Value::as_str),
        ) {
            counts.cleaned_up += usize::from(retention.drops(timestamp));
        }
    }
    counts.new = counts.total - counts.known;
    if let Some(at) = time {
        let times = table
            .rows
            .iter()
            .filter_map(|row| row.get(at).and_then(Value::as_str));
        counts.first = times.clone().min().map(str::to_string);
        counts.last = times.max().map(str::to_string);
    }
    Ok(counts)
}

fn gateway_counts(gateway: &Gateway, records: &[LedgerRecord]) -> Result<RowCounts, String> {
    let known = accounting::count_known(gateway.dir(), records)?;
    Ok(RowCounts {
        total: records.len(),
        new: records.len().saturating_sub(known),
        known,
        other_computer_pending: 0,
        cleaned_up: 0,
        first: records.iter().map(|record| record.ts.clone()).min(),
        last: records.iter().map(|record| record.ts.clone()).max(),
    })
}

/// The backup's settings as this computer would take them over, next to its own.
fn settings_sides(
    app: &AppContext,
    incoming: &Value,
) -> Result<(AppSettings, AppSettings), String> {
    let current = settings::load_settings_result(app)?;
    let incoming = serde_json::from_value(incoming.clone()).map_err(|_| {
        msg!(
            "备份里的设置无法识别。",
            "The settings in the backup are not recognized."
        )
    })?;
    let restored = settings::restored_settings(&current, incoming);
    Ok((current, restored))
}

fn default_settings() -> AppSettings {
    AppSettings::default().sanitized()
}

fn status_of_diffs(diffs: SettingDiffs) -> ItemStatus {
    if diffs == SettingDiffs::default() {
        ItemStatus::Same
    } else {
        ItemStatus::Differs
    }
}

fn provider_needs_key(gateway: &Gateway, record: &ProviderRecord) -> Result<bool, String> {
    if record.auth_mode == AuthMode::None {
        return Ok(false);
    }
    Ok(!gateway
        .list_providers()?
        .iter()
        .any(|view| view.record.id == record.id && view.has_key))
}

/// The user's price overrides after restoring `incoming`, model by model.
fn merged_overrides(
    local: &serde_json::Map<String, Value>,
    incoming: &serde_json::Map<String, Value>,
    conflict: Conflict,
) -> serde_json::Map<String, Value> {
    let mut merged = local.clone();
    for (model, entry) in incoming {
        if conflict == Conflict::KeepLocal && merged.contains_key(model) {
            continue;
        }
        merged.insert(model.clone(), entry.clone());
    }
    merged
}

/// The ids rows of this computer carry: its device id, then the host names
/// it migrated from (backups made before the device id name the host).
fn own_machine_ids(conn: &Connection) -> Result<Vec<String>, String> {
    let device = crate::device_identity::for_connection(conn).map_err(|error| {
        msg!(
            "无法识别当前设备：{error}",
            "This device is not recognized: {error}"
        )
    })?;
    let mut ids = crate::device_identity::legacy_machine_ids(conn, &device).map_err(|error| {
        msg!(
            "读取设备迁移记录失败：{error}",
            "Could not read the device move record: {error}"
        )
    })?;
    ids.insert(0, device);
    Ok(ids)
}

fn same_machine(db_path: &Path, bundle: &Bundle) -> Result<bool, String> {
    if bundle.machine.is_empty() {
        return Ok(false);
    }
    let conn = db::get_connection(db_path).map_err(|error| error.to_string())?;
    Ok(own_machine_ids(&conn)?
        .iter()
        .any(|id| id == &bundle.machine))
}

/// What restoring `bundle` here would do, item by item.
pub fn preview(
    app: &AppContext,
    gateway: &Gateway,
    bundle: &Bundle,
    digest: String,
) -> Result<Preview, String> {
    let db_path = app.db_path();
    let local_providers: BTreeMap<String, ProviderRecord> = gateway
        .list_providers()?
        .into_iter()
        .map(|view| (view.record.id.clone(), view.record))
        .collect();
    let local_groups: BTreeMap<String, RoutingGroup> = gateway
        .list_routing_groups()
        .into_iter()
        .map(|group| (group.id.clone(), group))
        .collect();
    let local_budgets: BTreeMap<String, BudgetRule> = budget::load_settings(app.app_data_dir())
        .rules
        .into_iter()
        .map(|rule| (rule.id.clone(), rule))
        .collect();
    let providers: Vec<ItemDiff> = bundle
        .providers
        .iter()
        .map(|record| ItemDiff {
            id: record.id.clone(),
            name: record.name.clone(),
            status: status_of(local_providers.get(&record.id), record),
        })
        .collect();
    let mut providers_without_key = Vec::new();
    for (record, diff) in bundle.providers.iter().zip(&providers) {
        if diff.status != ItemStatus::Same && provider_needs_key(gateway, record)? {
            providers_without_key.push(record.id.clone());
        }
    }
    let prices = bundle
        .price_overrides
        .as_ref()
        .filter(|incoming| !incoming.is_empty())
        .map(|incoming| {
            let local = crate::pricing::price_overrides_for_backup(app);
            if merged_overrides(&local, incoming, Conflict::UseBackup) == local {
                ItemStatus::Same
            } else {
                ItemStatus::Differs
            }
        });
    let same_machine = same_machine(&db_path, bundle)?;
    let setting_diffs = bundle
        .settings
        .as_ref()
        .map(|incoming| {
            let (current, restored) = settings_sides(app, incoming)?;
            setup::diffs(&current, &restored, &default_settings())
        })
        .transpose()?;
    let quota_alert_diffs = bundle
        .quota_alerts
        .as_ref()
        .map(|incoming| {
            setup::diffs(
                &alerts::load_settings(app.app_data_dir()),
                &incoming.clone().sanitized(),
                &QuotaAlertSettings::default(),
            )
        })
        .transpose()?;
    let own_history = {
        let conn = db::get_connection(&db_path).map_err(|error| error.to_string())?;
        setup::has_own_history(&conn, &bundle.ledger)?
    };
    Ok(Preview {
        digest,
        created: bundle.created.clone(),
        app_version: bundle.app_version.clone(),
        machine: bundle.machine.clone(),
        same_machine,
        ledger: ledger_counts(
            &db_path,
            &bundle.ledger,
            &bundle.scan_cumulative,
            &bundle.machine,
        )?,
        gateway_requests_restorable: same_machine,
        gateway_requests: gateway_counts(gateway, &bundle.gateway_requests)?,
        providers,
        providers_without_key,
        routing_groups: bundle
            .routing_groups
            .iter()
            .map(|group| ItemDiff {
                id: group.id.clone(),
                name: group.name.clone(),
                status: status_of(local_groups.get(&group.id), group),
            })
            .collect(),
        budgets: bundle
            .budgets
            .iter()
            .flat_map(|budgets| budgets.rules.iter())
            .map(|rule| ItemDiff {
                id: rule.id.clone(),
                name: rule.id.clone(),
                status: status_of(local_budgets.get(&rule.id), rule),
            })
            .collect(),
        settings: setting_diffs.map(status_of_diffs),
        setting_diffs: setting_diffs.unwrap_or_default(),
        prices,
        quota_alerts: quota_alert_diffs.map(status_of_diffs),
        quota_alert_diffs: quota_alert_diffs.unwrap_or_default(),
        fill_untouched: !own_history,
    })
}

/// Which parts of a backup to restore.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Sections {
    pub ledger: bool,
    pub gateway_requests: bool,
    pub settings: bool,
    pub budgets: bool,
    pub providers: bool,
    pub routing_groups: bool,
    pub prices: bool,
    pub quota_alerts: bool,
}

/// Which side wins for a provider, routing group, budget rule, price override
/// or setting that differs. Ledger rows already here always win.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Conflict {
    #[default]
    KeepLocal,
    UseBackup,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    /// The pre-restore snapshot folder.
    pub snapshot: String,
    pub ledger_added: usize,
    pub gateway_added: usize,
    pub providers_added: usize,
    pub providers_replaced: usize,
    /// Restored providers that need their API key entered on this computer.
    pub providers_need_key: Vec<String>,
    pub groups_added: usize,
    pub groups_replaced: usize,
    /// Groups the gateway refused, with the reason.
    pub groups_skipped: Vec<String>,
    pub budgets_added: usize,
    pub budgets_replaced: usize,
    /// `None` when the settings were not picked.
    pub settings: Option<SettingChanges>,
    pub prices_restored: bool,
    pub quota_alerts: Option<SettingChanges>,
    /// Settings were written; some only take effect after a restart.
    pub restart_suggested: bool,
}

/// Creates `dir` (and missing parents) readable by this user only.
fn private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

fn vacuum_into(source: &Path, target: &Path) -> Result<(), String> {
    // VACUUM INTO accepts an empty file; creating it first keeps the copy
    // owner-only instead of following the umask.
    crate::private_app_data::create_private_temp_file(target).map_err(|error| error.to_string())?;
    let conn = Connection::open_with_flags(source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| error.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    conn.execute("VACUUM INTO ?1", [target.to_string_lossy().as_ref()])
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Copies the data a restore may change into
/// `<app dir>/backups/pre-restore-<time>/` and keeps the newest few.
pub fn snapshot(app: &AppContext, gateway_dir: &Path) -> Result<PathBuf, String> {
    let root = app.app_data_dir().join(SNAPSHOT_DIR);
    let dir = root.join(format!(
        "{SNAPSHOT_PREFIX}{}",
        Local::now().format("%Y%m%d-%H%M%S-%3f")
    ));
    private_dir(&root)
        .and_then(|_| private_dir(&dir.join("gateway")))
        .map_err(|error| {
            msg!(
                "创建恢复前快照失败：{error}",
                "Could not create a snapshot before restoring: {error}"
            )
        })?;
    let db_path = app.db_path();
    if db_path.exists() {
        vacuum_into(&db_path, &dir.join("tokenboard.db")).map_err(|error| {
            msg!(
                "保存恢复前的账本快照失败：{error}",
                "Could not save the ledger snapshot before restoring: {error}"
            )
        })?;
    }
    let accounting_file = gateway_dir.join(accounting::FILE);
    if accounting_file.exists() {
        vacuum_into(
            &accounting_file,
            &dir.join("gateway").join(accounting::FILE),
        )
        .map_err(|error| {
            msg!(
                "保存恢复前的网关记账快照失败：{error}",
                "Could not save the gateway ledger snapshot before restoring: {error}"
            )
        })?;
    }
    for name in SNAPSHOT_FILES {
        let source = match name.strip_prefix("gateway/") {
            Some(rest) => gateway_dir.join(rest),
            None => app.app_data_dir().join(name),
        };
        if source.is_file() {
            fs::copy(&source, dir.join(name)).map_err(|error| {
                msg!(
                    "保存恢复前快照失败：{error}",
                    "Could not save a snapshot before restoring: {error}"
                )
            })?;
        }
    }
    prune_snapshots(&root);
    Ok(dir)
}

fn prune_snapshots(root: &Path) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| name.starts_with(SNAPSHOT_PREFIX))
        .collect();
    names.sort();
    let excess = names.len().saturating_sub(SNAPSHOTS_KEPT);
    for name in names.into_iter().take(excess) {
        let _ = fs::remove_dir_all(root.join(name));
    }
}

/// Restores ledger rows and the cumulative-source state in one write
/// transaction: a scan between the two would measure its delta against the
/// old baseline with the restored rows already in, and count them twice.
fn restore_ledger(
    db_path: &Path,
    ledger: &LedgerTable,
    cumulative: &LedgerTable,
    bundle_machine: &str,
) -> Result<usize, String> {
    let mut conn = db::get_connection(db_path).map_err(|error| error.to_string())?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| {
            msg!(
                "写入账本失败：{error}",
                "Could not write the ledger: {error}"
            )
        })?;
    let shared = shared_cumulative_sources(&tx, cumulative)?;
    let added = import_ledger(&tx, ledger, &shared, bundle_machine)?;
    import_cumulative(&tx, cumulative, &shared)?;
    tx.commit().map_err(|error| {
        msg!(
            "写入账本失败：{error}",
            "Could not write the ledger: {error}"
        )
    })?;
    Ok(added)
}

fn import_ledger(
    tx: &rusqlite::Transaction,
    table: &LedgerTable,
    shared: &BTreeSet<String>,
    bundle_machine: &str,
) -> Result<usize, String> {
    let provenance = Provenance::new(tx, &table.columns, bundle_machine)?;
    if table.rows.is_empty() {
        return Ok(0);
    }
    let key = unique_key_index(&table.columns)?;
    let local: BTreeSet<String> = table_columns(tx, LEDGER_TABLE)
        .map_err(|error| error.to_string())?
        .into_iter()
        .collect();
    // Columns this build does not have are dropped; `id` is never carried.
    // machine_id is appended below even when an old backup lacks the column,
    // so every inserted row gets its resolved owner explicitly.
    let mut picked: Vec<(Option<usize>, String)> = table
        .columns
        .iter()
        .enumerate()
        .filter(|(_, column)| {
            !matches!(column.as_str(), "id" | "machine_id") && local.contains(column.as_str())
        })
        .map(|(index, column)| (Some(index), column.clone()))
        .collect();
    picked.push((None, "machine_id".to_string()));
    let names: Vec<String> = picked.iter().map(|(_, name)| name.clone()).collect();
    let placeholders = vec!["?"; names.len()].join(",");
    let mut added = 0;
    {
        let mut stmt = tx
            .prepare(&format!(
                "INSERT OR IGNORE INTO {LEDGER_TABLE} ({}) VALUES ({placeholders})",
                quoted(&names)
            ))
            .map_err(|error| error.to_string())?;
        for row in &table.rows {
            if let Some(Value::String(unique_key)) = row.get(key) {
                if shared.contains(source_key(unique_key)) {
                    continue;
                }
            }
            let values: Vec<SqlValue> = picked
                .iter()
                .map(|(index, name)| match (index, name.as_str()) {
                    (None, "machine_id") => SqlValue::Text(provenance.machine_id(row)),
                    (Some(index), _) => row.get(*index).map_or(SqlValue::Null, json_to_sql),
                    (None, _) => SqlValue::Null,
                })
                .collect();
            match stmt.execute(params_from_iter(values)) {
                Ok(changed) => added += changed,
                // A row the schema rejects (a NOT NULL column missing from an
                // older backup) is skipped; the rest still comes in.
                Err(rusqlite::Error::SqliteFailure(error, _))
                    if error.code == rusqlite::ErrorCode::ConstraintViolation => {}
                Err(error) => {
                    return Err(msg!(
                        "写入账本失败：{error}",
                        "Could not write the ledger: {error}"
                    ))
                }
            }
        }
    }
    Ok(added)
}

/// Restores the scanner's cumulative-source state: a key this computer lacks
/// is added, and one it has is replaced by a later reset generation, or within
/// the same generation by a higher baseline. Totals only grow within a
/// generation and the restored ledger holds the rows up to the higher one, so
/// the next scan continues from there instead of counting them again or
/// reusing a dedupe key.
fn import_cumulative(
    tx: &rusqlite::Transaction,
    table: &LedgerTable,
    shared: &BTreeSet<String>,
) -> Result<(), String> {
    let Some(key) = table
        .columns
        .iter()
        .position(|column| column == "unique_key")
    else {
        return Ok(());
    };
    if table.rows.is_empty() {
        return Ok(());
    }
    let local: BTreeSet<String> = table_columns(tx, CUMULATIVE_TABLE)
        .map_err(|error| error.to_string())?
        .into_iter()
        .collect();
    let picked: Vec<(usize, String)> = table
        .columns
        .iter()
        .enumerate()
        .filter(|(_, column)| local.contains(column.as_str()))
        .map(|(index, column)| (index, column.clone()))
        .collect();
    let names: Vec<String> = picked.iter().map(|(_, name)| name.clone()).collect();
    let newer = if names.iter().any(|name| name == "generation") {
        let updates = names
            .iter()
            .filter(|name| name.as_str() != "unique_key")
            .map(|name| format!("\"{name}\"=excluded.\"{name}\""))
            .collect::<Vec<_>>()
            .join(",");
        let totals = [
            "input_tokens",
            "output_tokens",
            "cached_tokens",
            "cache_write_tokens",
        ];
        let same_generation = if totals
            .iter()
            .all(|total| names.iter().any(|name| name == total))
        {
            let sum = |side: &str| {
                totals
                    .iter()
                    .map(|total| format!("{side}.{total}"))
                    .collect::<Vec<_>>()
                    .join("+")
            };
            format!(
                " OR (excluded.generation = {CUMULATIVE_TABLE}.generation AND {} > {})",
                sum("excluded"),
                sum(CUMULATIVE_TABLE)
            )
        } else {
            String::new()
        };
        format!(
            " ON CONFLICT(unique_key) DO UPDATE SET {updates}
              WHERE excluded.generation > {CUMULATIVE_TABLE}.generation{same_generation}"
        )
    } else {
        " ON CONFLICT(unique_key) DO NOTHING".to_string()
    };
    let sql = format!(
        "INSERT INTO {CUMULATIVE_TABLE} ({}) VALUES ({}){newer}",
        quoted(&names),
        vec!["?"; names.len()].join(",")
    );
    let mut stmt = tx.prepare(&sql).map_err(|error| error.to_string())?;
    {
        for row in &table.rows {
            if matches!(row.get(key), Some(Value::String(source)) if shared.contains(source)) {
                continue;
            }
            let values: Vec<SqlValue> = picked
                .iter()
                .map(|(index, _)| row.get(*index).map_or(SqlValue::Null, json_to_sql))
                .collect();
            match stmt.execute(params_from_iter(values)) {
                Ok(_) => {}
                Err(rusqlite::Error::SqliteFailure(error, _))
                    if error.code == rusqlite::ErrorCode::ConstraintViolation => {}
                Err(error) => {
                    return Err(msg!(
                        "写入扫描状态失败：{error}",
                        "Could not write the scan state: {error}"
                    ))
                }
            }
        }
    }
    Ok(())
}

fn restore_providers(
    gateway: &Gateway,
    incoming: &[ProviderRecord],
    conflict: Conflict,
    result: &mut ApplyResult,
) -> Result<(), String> {
    let before: BTreeMap<String, ProviderRecord> = gateway
        .list_providers()?
        .into_iter()
        .map(|view| (view.record.id.clone(), view.record))
        .collect();
    for record in incoming {
        let previous = before.get(&record.id);
        match previous {
            Some(previous) if previous == record => continue,
            Some(_) if conflict == Conflict::KeepLocal => continue,
            _ => {}
        }
        if let Some(previous) = previous {
            if !crate::peer_sync::same_origin(&previous.base_url, &record.base_url) {
                // A key set for the old host must not follow the restored
                // address to a host it was never meant for. It goes before
                // the new address is published, so no request in between
                // pairs the two, and a failure leaves the old address.
                gateway.set_provider_key(SetProviderKeyInput {
                    id: record.id.clone(),
                    key: String::new(),
                })?;
            }
        }
        gateway.upsert_provider(record.clone())?;
        if previous.is_some() {
            result.providers_replaced += 1;
        } else {
            result.providers_added += 1;
        }
        if provider_needs_key(gateway, record)? {
            result.providers_need_key.push(record.id.clone());
        }
    }
    Ok(())
}

fn restore_groups(
    gateway: &Gateway,
    incoming: &[RoutingGroup],
    conflict: Conflict,
    result: &mut ApplyResult,
) {
    let before: BTreeMap<String, RoutingGroup> = gateway
        .list_routing_groups()
        .into_iter()
        .map(|group| (group.id.clone(), group))
        .collect();
    let mut pending: Vec<&RoutingGroup> = incoming
        .iter()
        .filter(|group| match before.get(&group.id) {
            Some(local) if local == *group => false,
            Some(_) => conflict == Conflict::UseBackup,
            None => true,
        })
        .collect();
    // A group may name another group as a member; retry until a pass makes
    // no progress, so the order inside the backup does not matter.
    loop {
        let mut failed = Vec::new();
        let mut errors = Vec::new();
        for group in &pending {
            match gateway.upsert_routing_group((*group).clone()) {
                Ok(_) if before.contains_key(&group.id) => result.groups_replaced += 1,
                Ok(_) => result.groups_added += 1,
                Err(error) => {
                    failed.push(*group);
                    errors.push(msg!("{}：{error}", "{}: {error}", group.id));
                }
            }
        }
        if failed.is_empty() || failed.len() == pending.len() {
            result.groups_skipped = errors;
            break;
        }
        pending = failed;
    }
}

fn restore_budgets(
    app: &AppContext,
    incoming: &BudgetSettings,
    conflict: Conflict,
    result: &mut ApplyResult,
) -> Result<(), String> {
    let mut current = budget::load_settings(app.app_data_dir());
    // With budgets of its own, this computer has its own choice about reminders.
    if conflict == Conflict::UseBackup || current.rules.is_empty() {
        current.notify = incoming.notify;
    }
    for rule in &incoming.rules {
        match current.rules.iter_mut().find(|local| local.id == rule.id) {
            Some(local) if local == rule => {}
            Some(local) => {
                if conflict == Conflict::UseBackup {
                    *local = rule.clone();
                    result.budgets_replaced += 1;
                }
            }
            None => {
                current.rules.push(rule.clone());
                result.budgets_added += 1;
            }
        }
    }
    budget::save_settings(app.app_data_dir(), &current.sanitized())
}

/// Restores the picked `sections` of `bundle`, after a snapshot of what is
/// here now. `fill_untouched` is the user's answer to [`Preview::fill_untouched`].
pub fn apply(
    app: &AppContext,
    gateway: &Gateway,
    bundle: &Bundle,
    sections: &Sections,
    conflict: Conflict,
    fill_untouched: bool,
) -> Result<ApplyResult, String> {
    let policy = SettingsPolicy {
        conflict,
        fill_untouched,
    };
    let _guard = busy_lock();
    let mut result = ApplyResult {
        snapshot: snapshot(app, gateway.dir())?.to_string_lossy().to_string(),
        ..ApplyResult::default()
    };
    let db_path = app.db_path();
    if sections.ledger {
        result.ledger_added = restore_ledger(
            &db_path,
            &bundle.ledger,
            &bundle.scan_cumulative,
            &bundle.machine,
        )?;
        if same_machine(&db_path, bundle)? {
            auto::ledger_restored(app);
        }
    }
    if sections.gateway_requests && same_machine(&db_path, bundle)? {
        // The backup is a snapshot: this computer may have uploaded more for
        // an hour after it was made, so every restored hour stays protected
        // from overwriting cloud history. That is the later of the source's
        // own boundary and the time the backup was made.
        let boundary = (!bundle.gateway_requests.is_empty()).then(|| {
            match bundle
                .gateway_coverage
                .as_ref()
                .and_then(|coverage| coverage.complete_from_utc.as_deref())
            {
                Some(source) => {
                    accounting::later_boundary(Some(source.to_string()), &bundle.created)
                }
                None => bundle.created.clone(),
            }
        });
        result.gateway_added =
            accounting::import(gateway.dir(), &bundle.gateway_requests, boundary.as_deref())?;
    }
    // Providers before groups: a group's members must name known providers.
    if sections.providers {
        restore_providers(gateway, &bundle.providers, conflict, &mut result)?;
    }
    if sections.routing_groups {
        restore_groups(gateway, &bundle.routing_groups, conflict, &mut result);
    }
    if sections.budgets {
        if let Some(budgets) = &bundle.budgets {
            restore_budgets(app, budgets, conflict, &mut result)?;
        }
    }
    if sections.settings {
        if let Some(incoming) = &bundle.settings {
            let incoming: AppSettings = serde_json::from_value(incoming.clone()).map_err(|_| {
                msg!(
                    "备份里的设置无法识别。",
                    "The settings in the backup are not recognized."
                )
            })?;
            let changes = settings::restore_backup_settings(app, incoming, |current, restored| {
                setup::merge(current, restored, &default_settings(), policy)
            })?;
            result.restart_suggested = changes.changed > 0;
            result.settings = Some(changes);
        }
    }
    if sections.prices {
        if let Some(incoming) = &bundle.price_overrides {
            result.prices_restored = crate::pricing::restore_price_overrides(app, |local| {
                merged_overrides(local, incoming, conflict)
            })?;
        }
    }
    if sections.quota_alerts {
        if let Some(incoming) = &bundle.quota_alerts {
            let (merged, changes) = setup::merge(
                &alerts::load_settings(app.app_data_dir()),
                &incoming.clone().sanitized(),
                &QuotaAlertSettings::default(),
                policy,
            )?;
            if changes.changed > 0 {
                alerts::save_settings(app.app_data_dir(), &merged)?;
            }
            result.quota_alerts = Some(changes);
        }
    }
    if result.ledger_added > 0 || result.gateway_added > 0 || result.prices_restored {
        cache::invalidate_all(&db_path);
    }
    Ok(result)
}

// ---- Tauri commands ----

pub(crate) const PASSPHRASE_ACCOUNT: &str = "local-backup:passphrase";

fn secrets() -> crate::gateway::KeyringSecrets {
    crate::gateway::KeyringSecrets
}

fn ensure_main(window: &tauri::WebviewWindow) -> Result<(), String> {
    crate::app_windows::require_main(
        window.label(),
        pick!(
            "备份与恢复只允许主窗口调用。",
            "Only the main window can back up and restore."
        ),
    )
}

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    // 带原文：给用户看（ADR-ARCH-441）。
    crate::blocking_task::run_blocking(task, |error| {
        msg!(
            "备份任务异常结束：{error}",
            "The backup task ended unexpectedly: {error}"
        )
    })
    .await
}

fn emit_stats_updated(app_handle: &tauri::AppHandle) {
    use tauri::Emitter;
    let _ = app_handle.emit(
        "stats-updated",
        serde_json::json!({ "source": "local-backup" }),
    );
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub default_dir: String,
    pub auto: auto::AutoView,
}

#[tauri::command]
pub fn local_backup_status(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
) -> Result<Status, String> {
    ensure_main(&window)?;
    Ok(Status {
        default_dir: default_dir(&app).to_string_lossy().to_string(),
        auto: auto::view(&app, &secrets())?,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportInput {
    pub dir: String,
    pub passphrase: String,
}

#[tauri::command]
pub async fn local_backup_export(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
    input: ExportInput,
) -> Result<ExportResult, String> {
    ensure_main(&window)?;
    let dir = backup_dir(&input.dir)?;
    let app = app.inner().clone();
    let gateway = gateway.inner().clone();
    blocking(move || {
        export_to(
            &app,
            &gateway,
            &dir,
            "TokenLedger-",
            &input.passphrase,
            ITERATIONS,
        )
    })
    .await
}

#[tauri::command]
pub fn local_backup_list(
    window: tauri::WebviewWindow,
    dir: String,
) -> Result<Vec<BackupFile>, String> {
    ensure_main(&window)?;
    list_files(&backup_dir(&dir)?)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenInput {
    pub path: String,
    pub passphrase: String,
}

fn open_path(input: &OpenInput) -> Result<(Bundle, String), String> {
    let path = PathBuf::from(input.path.trim());
    if !path.is_absolute() {
        return Err(msg!(
            "请填写备份文件的完整路径。",
            "Enter the full path of the backup file."
        ));
    }
    let sealed = read_sealed(&path)?;
    let digest = digest(&sealed);
    Ok((open_bundle(&sealed, &input.passphrase)?, digest))
}

#[tauri::command]
pub async fn local_backup_preview(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
    input: OpenInput,
) -> Result<Preview, String> {
    ensure_main(&window)?;
    let app = app.inner().clone();
    let gateway = gateway.inner().clone();
    blocking(move || {
        let (bundle, digest) = open_path(&input)?;
        preview(&app, &gateway, &bundle, digest)
    })
    .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyInput {
    pub path: String,
    pub passphrase: String,
    pub digest: String,
    pub sections: Sections,
    #[serde(default)]
    pub conflict: Conflict,
    #[serde(default)]
    pub fill_untouched: bool,
}

fn changed(changes: Option<SettingChanges>) -> bool {
    changes.is_some_and(|changes| changes.changed > 0)
}

#[tauri::command]
pub async fn local_backup_apply(
    window: tauri::WebviewWindow,
    app_handle: tauri::AppHandle,
    app: tauri::State<'_, Arc<AppContext>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
    settings_state: tauri::State<'_, Arc<Mutex<AppSettings>>>,
    input: ApplyInput,
) -> Result<ApplyResult, String> {
    ensure_main(&window)?;
    let app = app.inner().clone();
    let gateway = gateway.inner().clone();
    let state = settings_state.inner().clone();
    let result = blocking(move || {
        let (bundle, digest) = open_path(&OpenInput {
            path: input.path,
            passphrase: input.passphrase,
        })?;
        if !digest.eq_ignore_ascii_case(input.digest.trim()) {
            return Err(msg!(
                "备份文件在预览之后变了，请重新预览再恢复。",
                "The backup file changed after the preview. Preview it again before restoring."
            ));
        }
        let result = apply(
            &app,
            &gateway,
            &bundle,
            &input.sections,
            input.conflict,
            input.fill_untouched,
        )?;
        if changed(result.settings) {
            if let Ok(restored) = settings::load_settings_result(&app) {
                *poisoned_lock::lock(&state) = restored;
            }
        }
        Ok(result)
    })
    .await?;
    emit_stats_updated(&app_handle);
    if result.prices_restored {
        // An open price editor reloads, so its next save does not write the
        // pre-restore table back.
        use tauri::Emitter;
        let _ = app_handle.emit(
            "prices-updated",
            serde_json::json!({ "source": "local-backup" }),
        );
    }
    if changed(result.settings) || changed(result.quota_alerts) {
        // Open settings pages (quota alerts included) reload, so a later edit does not save the
        // pre-restore values back over the restored ones.
        use tauri::Emitter;
        let _ = app_handle.emit(
            "settings-updated",
            serde_json::json!({ "source": "local-backup" }),
        );
    }
    Ok(result)
}

#[tauri::command]
pub fn local_backup_save_auto(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
    input: auto::SaveAutoInput,
) -> Result<auto::AutoView, String> {
    ensure_main(&window)?;
    auto::save(&app, &secrets(), input)
}

#[tauri::command]
pub async fn local_backup_run_auto_now(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<auto::AutoView, String> {
    ensure_main(&window)?;
    let app = app.inner().clone();
    let gateway = gateway.inner().clone();
    blocking(move || {
        auto::run_now(&app, &gateway, &secrets(), ITERATIONS)?;
        auto::view(&app, &secrets())
    })
    .await
}

#[tauri::command]
pub async fn local_backup_db_check(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<health::HealthReport, String> {
    ensure_main(&window)?;
    let app = app.inner().clone();
    let gateway_dir = gateway.dir().to_path_buf();
    blocking(move || Ok(health::check(&app, &gateway_dir))).await
}

#[tauri::command]
pub async fn local_backup_db_repair(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<health::RepairOutcome, String> {
    ensure_main(&window)?;
    let app = app.inner().clone();
    let gateway_dir = gateway.dir().to_path_buf();
    blocking(move || health::repair(&app, &gateway_dir)).await
}

/// The last ledger rebuild, until the user closes its notice.
#[tauri::command]
pub fn local_backup_repair_notice(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
) -> Result<Option<health::RepairNotice>, String> {
    ensure_main(&window)?;
    Ok(health::last_repair(&app).filter(|notice| !notice.dismissed))
}

#[tauri::command]
pub fn local_backup_dismiss_repair(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
    at: String,
) -> Result<(), String> {
    ensure_main(&window)?;
    health::dismiss_repair(&app, &at)
}

/// Older scheduled backups held after a loss may be pruned again.
#[tauri::command]
pub fn local_backup_resume_pruning(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<AppContext>>,
) -> Result<auto::AutoView, String> {
    ensure_main(&window)?;
    auto::resume_pruning(&app, &secrets())
}

/// Quits the app so a rebuild scheduled for the next start runs, or
/// restored settings take effect everywhere. The user opens it again; a
/// relaunch from here could race the single-instance check.
#[tauri::command]
pub fn local_backup_quit(
    window: tauri::WebviewWindow,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    ensure_main(&window)?;
    app_handle.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests;
