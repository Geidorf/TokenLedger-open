//! Migration of old override files, and the notice for the settings page (T10.189, U-5 and U-6).
//!
//! A migration that takes prices out of the override file leaves one notice:
//! how many models and prices it cleared, which of them are now priced
//! differently, and where the backup is. The settings page shows it until the
//! user dismisses it; a dismissed migration never shows again, a later one
//! does. None of this changes which prices apply.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::app_paths::AppContext;
use crate::poisoned_lock;
use crate::pricing::{
    apply_price_overrides, discovered_fallback_rates, estimate_cost_with_price,
    has_legacy_override_traits, is_discovered_price_override, load_saved_prices,
    lock_price_overrides, matching_model_price, migrate_legacy_price_overrides,
    price_numbers_equal, price_override_fallback_key, price_overrides_digest,
    record_price_overrides_digest, recorded_price_overrides_digest, store_price_overrides,
    write_price_file, PriceOverridesRead, PRICE_MIGRATION_DISMISSED_LIMIT,
    PRICE_MIGRATION_NOTICE_FILE, PRICE_MIGRATION_NOTICE_FORMAT, PRICE_OVERRIDES_FILE,
    PRICE_RATE_FIELDS,
};

/// The override files whose migration this run postponed because their
/// original could not be backed up, by app data directory and SHA-256. The
/// next start tries again. Retrying within the run could switch the prices,
/// and the table open in the settings editor, to the migrated ones midway.
static POSTPONED_PRICE_MIGRATIONS: Mutex<Vec<(PathBuf, String)>> = Mutex::new(Vec::new());

pub(super) fn postponed_price_migrations() -> std::sync::MutexGuard<'static, Vec<(PathBuf, String)>>
{
    poisoned_lock::lock(&POSTPONED_PRICE_MIGRATIONS)
}

/// Set once a failure to save the migration, the state record or the
/// migration notice has been logged: prices load on every stats query, and
/// the failure repeats.
static PRICE_OVERRIDES_MIGRATION_UNSAVED: AtomicBool = AtomicBool::new(false);

static PRICE_OVERRIDES_STATE_UNSAVED: AtomicBool = AtomicBool::new(false);

static PRICE_MIGRATION_NOTICE_UNSAVED: AtomicBool = AtomicBool::new(false);

/// Reads the override file. A file an older version wrote is migrated first;
/// the first price load after launch (the background scan) runs it, so this
/// is the startup migration. Unreadable or malformed files are ignored.
///
/// `stale` says whether this read migrated the overrides to something else.
/// When the migrated overrides cannot be stored, the migration runs again in
/// memory on every read; that counts once per run, like its warning. When
/// the original cannot be backed up, nothing is migrated: the file is read
/// as it is until the next start (`migration_postponed`). A migration that
/// took prices out also leaves a notice for the settings page (T10.189).
pub(super) fn read_price_overrides(
    app_dir: &Path,
    defaults: &Value,
) -> (Option<Map<String, Value>>, PriceOverridesRead) {
    let Ok(bytes) = fs::read(app_dir.join(PRICE_OVERRIDES_FILE)) else {
        return (None, PriceOverridesRead::default());
    };
    let Ok(Value::Object(overrides)) = serde_json::from_slice::<Value>(&bytes) else {
        return (None, PriceOverridesRead::default());
    };
    let digest = price_overrides_digest(&bytes);
    if recorded_price_overrides_digest(app_dir).as_deref() == Some(digest.as_str()) {
        return (Some(overrides), PriceOverridesRead::default());
    }
    if !has_legacy_override_traits(defaults, &overrides) {
        // This format wrote it, but the hash record is missing or stale:
        // restored or synced without the state file, or edited by hand.
        // Every value in it is the user's, so it is only re-recorded.
        if let Err(error) = record_price_overrides_digest(app_dir, &digest) {
            if !PRICE_OVERRIDES_STATE_UNSAVED.swap(true, Ordering::Relaxed) {
                log::warn!("price override state was not recorded: {error}");
            }
        }
        return (Some(overrides), PriceOverridesRead::default());
    }
    let postponed = PriceOverridesRead {
        stale: false,
        migration_postponed: true,
    };
    if postponed_price_migrations()
        .iter()
        .any(|(dir, file_digest)| dir == app_dir && *file_digest == digest)
    {
        return (Some(overrides), postponed);
    }
    let migrated = migrate_legacy_price_overrides(defaults, &overrides);
    let stale =
        match persist_price_override_migration(app_dir, &bytes, &digest, &overrides, &migrated) {
            Ok(None) => false,
            Ok(Some(backup_file)) => {
                record_price_migration_notice(
                    app_dir,
                    defaults,
                    &overrides,
                    &migrated,
                    &digest,
                    &backup_file,
                );
                true
            }
            Err(PriceMigrationNotSaved::StateNotRecorded(error)) => {
                // Nothing was migrated after all: only the hash record is
                // missing, as in the branch above (review P3-c).
                if !PRICE_OVERRIDES_STATE_UNSAVED.swap(true, Ordering::Relaxed) {
                    log::warn!("price override state was not recorded: {error}");
                }
                false
            }
            Err(unsaved @ PriceMigrationNotSaved::NoBackup(_)) => {
                // Without a backup the migrated prices must not apply: a
                // save would store them over the original, and its values
                // would be gone (T10.189 review P3-3). Warned once per file.
                log::warn!("price override migration postponed to the next start: {unsaved}");
                postponed_price_migrations().push((app_dir.to_path_buf(), digest));
                return (Some(overrides), postponed);
            }
            Err(unsaved) => {
                if let PriceMigrationNotSaved::NotStored { backup_file, .. } = &unsaved {
                    // Prices load migrated and the backup is there, so the
                    // settings page tells the user all the same.
                    record_price_migration_notice(
                        app_dir,
                        defaults,
                        &overrides,
                        &migrated,
                        &digest,
                        backup_file,
                    );
                }
                // Prices still load migrated; the file is migrated again next time.
                let first = !PRICE_OVERRIDES_MIGRATION_UNSAVED.swap(true, Ordering::Relaxed);
                if first {
                    log::warn!("price override migration was not saved: {unsaved}");
                }
                first
            }
        };
    (
        (!migrated.is_empty()).then_some(migrated),
        PriceOverridesRead {
            stale,
            migration_postponed: false,
        },
    )
}

/// Why `persist_price_override_migration` saved no migration.
#[derive(Debug)]
pub(super) enum PriceMigrationNotSaved {
    /// The migration changed nothing and only the file's hash record could
    /// not be written: no migration is lost (review P3-c).
    StateNotRecorded(String),
    /// No backup could be written, so the file was left as it was.
    NoBackup(String),
    /// The backup is kept, but the migrated overrides could not be stored.
    NotStored { backup_file: String, error: String },
}

impl std::fmt::Display for PriceMigrationNotSaved {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::StateNotRecorded(error) => {
                write!(formatter, "the state record was not written: {error}")
            }
            Self::NoBackup(error) => {
                write!(formatter, "the original could not be backed up: {error}")
            }
            Self::NotStored { backup_file, error } => write!(
                formatter,
                "the original is kept as {backup_file}, but the migration was not stored: {error}"
            ),
        }
    }
}

/// Saves a migration: the original file is first kept as a backup
/// (`write_legacy_price_backup`), then the migrated overrides are stored.
/// Returns the backup's name, or `None` when the migration left the file as
/// it was and only its hash was recorded.
pub(super) fn persist_price_override_migration(
    app_dir: &Path,
    original_bytes: &[u8],
    digest: &str,
    original: &Map<String, Value>,
    migrated: &Map<String, Value>,
) -> Result<Option<String>, PriceMigrationNotSaved> {
    if migrated == original {
        return record_price_overrides_digest(app_dir, digest)
            .map(|()| None)
            .map_err(PriceMigrationNotSaved::StateNotRecorded);
    }
    let backup_file = write_legacy_price_backup(app_dir, original_bytes, digest)
        .map_err(PriceMigrationNotSaved::NoBackup)?;
    if let Err(error) = store_price_overrides(app_dir, migrated) {
        return Err(PriceMigrationNotSaved::NotStored { backup_file, error });
    }
    log::info!(
        "migrated legacy price overrides: kept {} of {} models, original kept as {backup_file}",
        migrated.len(),
        original.len()
    );
    Ok(Some(backup_file))
}

/// Keeps the file an older version wrote as
/// `prices.legacy-backup-<first 12 hex of its SHA-256>.json`, once per
/// content. A file of that name with other content (cut short by an earlier
/// crash, say) is left alone and the backup gets a `-2`, `-3`… suffix
/// instead (review P3-2). Returns the backup's file name.
fn write_legacy_price_backup(app_dir: &Path, bytes: &[u8], digest: &str) -> Result<String, String> {
    let stem = format!("prices.legacy-backup-{}", &digest[..12]);
    for attempt in 1..=100 {
        let name = if attempt == 1 {
            format!("{stem}.json")
        } else {
            format!("{stem}-{attempt}.json")
        };
        let path = app_dir.join(&name);
        match fs::read(&path) {
            Ok(existing) if price_overrides_digest(&existing) == digest => return Ok(name),
            Ok(_) => continue,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                write_price_file(&path, bytes)?;
                return Ok(name);
            }
            Err(error) => return Err(format!("{name}: {error}")),
        }
    }
    Err(format!("no free name for the price override backup {stem}"))
}

/// A price a migration took out whose rate is now different. `current` is
/// the rate the model is priced at from now on (`effective_price_rate`);
/// `None` when the model has no price of its own any more and is priced by
/// its tool's fallback, which depends on the tool.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceMigrationChange {
    pub model: String,
    pub field: String,
    pub previous: f64,
    pub current: Option<f64>,
}

/// The rate fields a migration took out for one model; `whole_model` when
/// the model left the override file altogether.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceMigrationClearedModel {
    pub model: String,
    pub fields: Vec<String>,
    pub whole_model: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceMigrationNotice {
    /// SHA-256 of the file the migration read. A file always migrates the
    /// same way, so this names the migration: the same file read again (a
    /// migration that cannot be saved runs on every read) is the same
    /// migration, and one dismissal covers it.
    pub id: String,
    /// When the migration first ran, RFC 3339 in UTC.
    pub migrated_at: String,
    /// The original file's backup in the app data directory.
    pub backup_file: String,
    pub models_cleared: usize,
    pub fields_cleared: usize,
    pub cleared: Vec<PriceMigrationClearedModel>,
    /// The cleared prices whose rate is now different; every other cleared
    /// price equals the rate that applies now.
    pub changed: Vec<PriceMigrationChange>,
}

/// What `get_price_migration_notice` returns: the notice, and the directory
/// that holds the backup as this device names it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceMigrationNoticeView {
    #[serde(flatten)]
    pub notice: PriceMigrationNotice,
    pub backup_dir: String,
}

/// `PRICE_MIGRATION_NOTICE_FILE`: the last migration's notice and the ids of
/// the notices the user dismissed.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PriceMigrationNoticeRecord {
    #[serde(default)]
    pub(super) format: u64,
    #[serde(default)]
    notice: Option<PriceMigrationNotice>,
    #[serde(default)]
    pub(super) dismissed_ids: Vec<String>,
}

/// The rate `estimate_cost_with_price` charges per million tokens of `field`
/// with `entry`, its defaults included.
pub(super) fn effective_price_rate(entry: &Value, field: &str) -> Option<f64> {
    const MILLION: i64 = 1_000_000;
    let [input, output, cache_read, cache_write] = match field {
        "input" => [MILLION, 0, 0, 0],
        "output" => [0, MILLION, 0, 0],
        "cache_input" => [0, 0, MILLION, 0],
        "cache_write" => [0, 0, 0, MILLION],
        _ => return None,
    };
    Some(estimate_cost_with_price(
        entry,
        input,
        output,
        cache_read,
        cache_write,
    ))
}

/// The price entry `model` is priced with once a migration is in effect
/// (`after` is the table with the migrated overrides applied): its own row,
/// else the row its name matches, else, for a model auto-discovery found,
/// the estimate from its tool fallback as `merge_discovered_prices` gives it.
/// `None` when none applies: the model is priced by its tool's fallback.
pub(super) fn price_after_migration(
    after: &Value,
    model: &str,
    legacy_entry: &Value,
) -> Option<Value> {
    if let Some(entry) = after.get(model) {
        return Some(entry.clone());
    }
    if let Some((_, entry)) = matching_model_price(after, model) {
        return Some(entry.clone());
    }
    is_discovered_price_override(legacy_entry).then(|| {
        Value::Object(discovered_fallback_rates(
            after,
            &price_override_fallback_key(legacy_entry),
        ))
    })
}

/// Per model, the prices the migration from `legacy` to `migrated` took out,
/// and those of them whose rate is now different. A rate field whose value
/// is not a number was no price: it goes with its row but counts as neither,
/// so 「其余 K 项」 on the settings page counts prices only (T10.189 review
/// P3-5 b).
fn cleared_price_fields(
    defaults: &Value,
    legacy: &Map<String, Value>,
    migrated: &Map<String, Value>,
) -> (Vec<PriceMigrationClearedModel>, Vec<PriceMigrationChange>) {
    let after = apply_price_overrides(defaults, migrated);
    let mut cleared = Vec::new();
    let mut changed = Vec::new();
    for (model, entry) in legacy {
        let Some(fields) = entry.as_object() else {
            continue;
        };
        let kept = migrated.get(model).and_then(Value::as_object);
        let removed: Vec<(&str, f64)> = PRICE_RATE_FIELDS
            .iter()
            .copied()
            .filter(|field| !kept.is_some_and(|kept| kept.contains_key(*field)))
            .filter_map(|field| Some((field, fields.get(field)?.as_f64()?)))
            .collect();
        if removed.is_empty() {
            continue;
        }
        let now = price_after_migration(&after, model, entry);
        for &(field, previous) in &removed {
            let current = now
                .as_ref()
                .and_then(|entry| effective_price_rate(entry, field));
            if !current.is_some_and(|current| price_numbers_equal(previous, current)) {
                changed.push(PriceMigrationChange {
                    model: model.clone(),
                    field: field.to_string(),
                    previous,
                    current,
                });
            }
        }
        cleared.push(PriceMigrationClearedModel {
            model: model.clone(),
            fields: removed.iter().map(|(field, _)| field.to_string()).collect(),
            whole_model: kept.is_none(),
        });
    }
    cleared.sort_by(|left, right| left.model.cmp(&right.model));
    changed.sort_by(|left, right| left.model.cmp(&right.model));
    (cleared, changed)
}

/// The notice the migration from `legacy` to `migrated` leaves, or `None`
/// when it took out no price.
pub(super) fn price_migration_notice(
    defaults: &Value,
    legacy: &Map<String, Value>,
    migrated: &Map<String, Value>,
    id: &str,
    backup_file: &str,
    migrated_at: &str,
) -> Option<PriceMigrationNotice> {
    let (cleared, changed) = cleared_price_fields(defaults, legacy, migrated);
    let fields_cleared = cleared.iter().map(|model| model.fields.len()).sum();
    (fields_cleared > 0).then(|| PriceMigrationNotice {
        id: id.to_string(),
        migrated_at: migrated_at.to_string(),
        backup_file: backup_file.to_string(),
        models_cleared: cleared.len(),
        fields_cleared,
        cleared,
        changed,
    })
}

/// The notice record, or an empty one when it is missing, unreadable or of
/// another format.
pub(super) fn read_price_migration_notice_record(app_dir: &Path) -> PriceMigrationNoticeRecord {
    fs::read(app_dir.join(PRICE_MIGRATION_NOTICE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<PriceMigrationNoticeRecord>(&bytes).ok())
        .filter(|record| record.format == PRICE_MIGRATION_NOTICE_FORMAT)
        .unwrap_or_default()
}

fn write_price_migration_notice_record(
    app_dir: &Path,
    record: &mut PriceMigrationNoticeRecord,
) -> Result<(), String> {
    record.format = PRICE_MIGRATION_NOTICE_FORMAT;
    let content = serde_json::to_string_pretty(record).map_err(|error| error.to_string())?;
    write_price_file(
        &app_dir.join(PRICE_MIGRATION_NOTICE_FILE),
        content.as_bytes(),
    )
}

/// Keeps the notice of the migration of the file with SHA-256 `digest` for
/// the settings page, when it took out any price. The same migration run
/// again (one that cannot be saved runs on every read) leaves the record as
/// it is, so its time and a dismissal stay. A failure only logs a warning
/// with the counts: the prices load all the same.
fn record_price_migration_notice(
    app_dir: &Path,
    defaults: &Value,
    legacy: &Map<String, Value>,
    migrated: &Map<String, Value>,
    digest: &str,
    backup_file: &str,
) {
    let mut record = read_price_migration_notice_record(app_dir);
    if record
        .notice
        .as_ref()
        .is_some_and(|notice| notice.id == digest)
    {
        return;
    }
    let migrated_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let Some(notice) = price_migration_notice(
        defaults,
        legacy,
        migrated,
        digest,
        backup_file,
        &migrated_at,
    ) else {
        return;
    };
    let (models, fields) = (notice.models_cleared, notice.fields_cleared);
    record.notice = Some(notice);
    if let Err(error) = write_price_migration_notice_record(app_dir, &mut record) {
        if !PRICE_MIGRATION_NOTICE_UNSAVED.swap(true, Ordering::Relaxed) {
            log::warn!(
                "price migration notice was not recorded ({models} models, {fields} prices cleared): {error}"
            );
        }
    }
}

/// The last migration's notice unless the user dismissed it. A migration no
/// price read has run yet runs first, so the notice never lags behind the
/// prices.
pub fn get_price_migration_notice_impl(
    app: &AppContext,
) -> Result<Option<PriceMigrationNoticeView>, String> {
    load_saved_prices(app);
    let _guard = lock_price_overrides();
    let app_dir = app.app_data_dir();
    let record = read_price_migration_notice_record(app_dir);
    Ok(record
        .notice
        .filter(|notice| !record.dismissed_ids.contains(&notice.id))
        .map(|notice| PriceMigrationNoticeView {
            notice,
            backup_dir: app_dir.to_string_lossy().into_owned(),
        }))
}

/// Dismisses the notice of migration `id` for good. The last
/// `PRICE_MIGRATION_DISMISSED_LIMIT` ids are kept.
pub fn dismiss_price_migration_notice_impl(app: &AppContext, id: &str) -> Result<(), String> {
    if id.len() != 64
        || !id
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err("价格整理提示的编号无效".to_string());
    }
    let _guard = lock_price_overrides();
    let app_dir = app.app_data_dir();
    let mut record = read_price_migration_notice_record(app_dir);
    if record.dismissed_ids.iter().any(|dismissed| dismissed == id) {
        return Ok(());
    }
    record.dismissed_ids.push(id.to_string());
    let overflow = record
        .dismissed_ids
        .len()
        .saturating_sub(PRICE_MIGRATION_DISMISSED_LIMIT);
    record.dismissed_ids.drain(..overflow);
    write_price_migration_notice_record(app_dir, &mut record)
}
