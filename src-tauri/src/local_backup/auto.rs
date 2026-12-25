//! Scheduled backups to a local folder (contract `local-backup-v1` §5).
//!
//! The folder, interval and how many to keep live in `local-backup-v1.json`;
//! the passphrase only in the keychain. Off by default. Only files this
//! schedule wrote (`TokenLedger-auto-*.tlbackup`) are ever pruned, and none
//! from before the ledger lost rows until that is settled (`rotation`).

use std::fs;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use chrono::{DateTime, Duration, Local, Utc};
use serde::{Deserialize, Serialize};

use super::rotation::{self, Hold, Rotation};
use super::{backup_dir, check_passphrase, default_dir, export_to, EXTENSION, PASSPHRASE_ACCOUNT};
use crate::app_paths::AppContext;
use crate::gateway::{Gateway, SecretStore};
use crate::poisoned_lock;

const CONFIG_FILE: &str = "local-backup-v1.json";
pub const AUTO_PREFIX: &str = "TokenLedger-auto-";
const INTERVALS: [u32; 3] = [24, 72, 168];
const DEFAULT_INTERVAL: u32 = 24;
const DEFAULT_KEEP: u32 = 7;
const MAX_KEEP: u32 = 60;

/// Serialises writes of the config file: a run records its outcome on the
/// latest settings, never on the copy it read before a long export.
static CONFIG_LOCK: Mutex<()> = Mutex::new(());

fn config_lock() -> MutexGuard<'static, ()> {
    poisoned_lock::lock(&CONFIG_LOCK)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AutoConfig {
    pub enabled: bool,
    pub dir: String,
    pub interval_hours: u32,
    pub keep: u32,
    pub last_run_at: Option<String>,
    pub last_file: Option<String>,
    pub last_error: Option<String>,
    #[serde(flatten)]
    pub rotation: Rotation,
}

impl Default for AutoConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            dir: String::new(),
            interval_hours: DEFAULT_INTERVAL,
            keep: DEFAULT_KEEP,
            last_run_at: None,
            last_file: None,
            last_error: None,
            rotation: Rotation::default(),
        }
    }
}

impl AutoConfig {
    fn sanitized(mut self) -> Self {
        if !INTERVALS.contains(&self.interval_hours) {
            self.interval_hours = DEFAULT_INTERVAL;
        }
        self.keep = self.keep.clamp(1, MAX_KEEP);
        self
    }
}

/// What the page sees: never the passphrase.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoView {
    #[serde(flatten)]
    pub config: AutoConfig,
    pub has_passphrase: bool,
    /// When the next backup is due, local RFC 3339; `None` while off.
    pub next_due: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAutoInput {
    pub enabled: bool,
    pub dir: String,
    pub interval_hours: u32,
    pub keep: u32,
    /// `None` keeps the saved one; `Some("")` removes it.
    pub passphrase: Option<String>,
}

pub fn load(app: &AppContext) -> AutoConfig {
    fs::read(app.app_data_dir().join(CONFIG_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<AutoConfig>(&bytes).ok())
        .unwrap_or_default()
        .sanitized()
}

fn store(app: &AppContext, config: &AutoConfig) -> Result<(), String> {
    let body = serde_json::to_vec_pretty(config).map_err(|error| error.to_string())?;
    crate::private_app_data::write_private_app_data_file(app.app_data_dir(), CONFIG_FILE, &body)
}

fn due_at(config: &AutoConfig) -> Option<DateTime<Utc>> {
    if !config.enabled {
        return None;
    }
    let last = config
        .last_run_at
        .as_deref()
        .and_then(|at| DateTime::parse_from_rfc3339(at).ok())
        .map(|at| at.with_timezone(&Utc));
    // A failed run (a folder on a drive that is not plugged in) is retried
    // within the hour instead of waiting a whole interval.
    let hours = if config.last_error.is_some() {
        1
    } else {
        i64::from(config.interval_hours)
    };
    Some(match last {
        Some(last) => last + Duration::hours(hours),
        None => Utc::now(),
    })
}

pub fn view(app: &AppContext, secrets: &dyn SecretStore) -> Result<AutoView, String> {
    let mut config = load(app);
    if config.dir.is_empty() {
        config.dir = default_dir(app).to_string_lossy().to_string();
    }
    let next_due = due_at(&config).map(|at| {
        at.with_timezone(&Local)
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
    });
    Ok(AutoView {
        has_passphrase: secrets.get(PASSPHRASE_ACCOUNT)?.is_some(),
        config,
        next_due,
    })
}

pub fn save(
    app: &AppContext,
    secrets: &dyn SecretStore,
    input: SaveAutoInput,
) -> Result<AutoView, String> {
    let dir = backup_dir(&input.dir)?;
    match input.passphrase.as_deref() {
        None => {}
        Some("") => secrets.delete(PASSPHRASE_ACCOUNT)?,
        Some(passphrase) => {
            check_passphrase(passphrase)?;
            secrets.set(PASSPHRASE_ACCOUNT, passphrase)?;
        }
    }
    if input.enabled && secrets.get(PASSPHRASE_ACCOUNT)?.is_none() {
        return Err(msg!(
            "开启自动备份前请先设置备份密码。",
            "Set a backup passphrase before turning on automatic backups."
        ));
    }
    let _guard = config_lock();
    let previous = load(app);
    let config = AutoConfig {
        enabled: input.enabled,
        dir: dir.to_string_lossy().to_string(),
        interval_hours: input.interval_hours,
        keep: input.keep,
        ..previous
    }
    .sanitized();
    store(app, &config)?;
    view(app, secrets)
}

/// This computer's scheduled-backup prefix. Computers sharing one folder
/// (a synced drive) each keep and prune only their own files: another
/// computer's backups are the only ones that carry its gateway history.
pub fn computer_prefix(app: &AppContext) -> String {
    let tag = crate::stable_hash::sha256_hex_prefix(
        crate::device_identity::local_machine_id(app).as_bytes(),
        4,
    );
    format!("{AUTO_PREFIX}{tag}-")
}

fn prune_order(prefix: &str, name: &str) -> (String, u32) {
    let stem = name
        .trim_start_matches(prefix)
        .trim_end_matches(&format!(".{EXTENSION}"));
    // `YYYYMMDD-HHMMSS` is 15 characters.
    let (stamp, rest) = stem.split_at(stem.len().min(15));
    let suffix = rest
        .strip_prefix('-')
        .and_then(|n| n.parse().ok())
        .unwrap_or(1);
    (stamp.to_string(), suffix)
}

/// This computer's scheduled backups in `dir`, oldest first.
fn scheduled_files(dir: &Path, prefix: &str) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_file())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| {
            name.strip_prefix(prefix)
                .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
                && name.ends_with(&format!(".{EXTENSION}"))
        })
        .collect();
    // Time stamp first, then the `-2`, `-3` suffix of a file written in the
    // same second; plain name order would put `-2` before the original.
    names.sort_by_key(|name| prune_order(prefix, name));
    names
}

/// Removes the oldest scheduled backups under `prefix` beyond `keep`. While a
/// hold is on, backups from before it and backups since are counted apart, so
/// newer ones never push the older ones out and the folder still holds at most
/// twice `keep`.
pub fn prune(dir: &Path, prefix: &str, keep: usize, hold: Option<&Hold>) -> usize {
    let (held, since): (Vec<String>, Vec<String>) = scheduled_files(dir, prefix)
        .into_iter()
        .partition(|name| hold.is_some_and(|hold| prune_order(prefix, name).0 < hold.before));
    [held, since]
        .into_iter()
        .flat_map(|names| {
            let excess = names.len().saturating_sub(keep);
            names.into_iter().take(excess)
        })
        .filter(|name| fs::remove_file(dir.join(name)).is_ok())
        .count()
}

/// The time stamp in a scheduled backup's file name.
fn stamp_of(prefix: &str, path: &str) -> String {
    let name = Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    prune_order(prefix, &name).0
}

/// Lets the older backups go again: the user no longer needs them.
pub fn resume_pruning(app: &AppContext, secrets: &dyn SecretStore) -> Result<AutoView, String> {
    {
        let _guard = config_lock();
        let mut config = load(app);
        if config.rotation.hold.take().is_some() {
            // The next backup starts a new comparison from what is here now.
            config.rotation.baseline = None;
            store(app, &config)?;
        }
    }
    view(app, secrets)
}

/// The user brought ledger rows of this computer back from a backup. A hold
/// that the next backup can check by counting rows is left to it; one with
/// nothing to count against ends here.
pub(super) fn ledger_restored(app: &AppContext) {
    let _guard = config_lock();
    let mut config = load(app);
    if config.rotation.hold.is_some() && config.rotation.baseline.is_none() {
        config.rotation.hold = None;
        if let Err(error) = store(app, &config) {
            log::warn!("resuming backup pruning after a restore failed: {error}");
        }
    }
}

/// Backs up now with the saved settings, recording the outcome.
pub fn run_now(
    app: &AppContext,
    gateway: &Gateway,
    secrets: &dyn SecretStore,
    iterations: u32,
) -> Result<String, String> {
    let config = load(app);
    let dir = if config.dir.is_empty() {
        default_dir(app)
    } else {
        backup_dir(&config.dir)?
    };
    let prefix = computer_prefix(app);
    let outcome = secrets
        .get(PASSPHRASE_ACCOUNT)
        .and_then(|passphrase| {
            passphrase.ok_or_else(|| {
                msg!(
                    "还没有设置自动备份的密码。",
                    "No passphrase is set for automatic backups yet."
                )
            })
        })
        .and_then(|passphrase| export_to(app, gateway, &dir, &prefix, &passphrase, iterations));
    // Settings saved while the export ran win; only the outcome is recorded.
    let _guard = config_lock();
    let mut config = load(app);
    config.last_run_at = Some(Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    let result = match outcome {
        Ok(export) => {
            let stamp = stamp_of(&prefix, &export.path);
            let has_older = |before: &str| {
                scheduled_files(&dir, &prefix)
                    .iter()
                    .any(|name| prune_order(&prefix, name).0.as_str() < before)
            };
            match rotation::after_backup(app, &config.rotation, &stamp, has_older) {
                Ok(next) => {
                    config.rotation = next;
                    prune(
                        &dir,
                        &prefix,
                        config.keep as usize,
                        config.rotation.hold.as_ref(),
                    );
                }
                // Not knowing whether rows went missing, delete nothing.
                Err(error) => log::warn!("scheduled backups were not pruned: {error}"),
            }
            config.last_error = None;
            config.last_file = Some(export.path.clone());
            Ok(export.path)
        }
        Err(error) => {
            config.last_error = Some(error.clone());
            Err(error)
        }
    };
    store(app, &config)?;
    result
}

/// Called by the background scheduler: backs up when one is due.
pub fn run_if_due(app: &AppContext, gateway: &Gateway, secrets: &dyn SecretStore) {
    let config = load(app);
    let Some(due) = due_at(&config) else {
        return;
    };
    if Utc::now() < due {
        return;
    }
    match run_now(app, gateway, secrets, super::ITERATIONS) {
        Ok(_) => log::info!("scheduled local backup written"),
        Err(error) => log::warn!("scheduled local backup failed: {error}"),
    }
}
