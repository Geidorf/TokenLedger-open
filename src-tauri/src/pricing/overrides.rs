//! User price overrides (T10.171).
//!
//! `<app_data_dir>/prices.json` holds only what the user changed: for a bundled
//! model the rate fields that differ from the bundled table, for a model found
//! by auto-discovery ("待核价") the fields that differ from the tool fallback it
//! is estimated with, except that a models.dev import keeps every price it
//! imported. Everything else follows the bundled table on load, so a bundled
//! price correction reaches every model the user never edited.

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::poisoned_lock;
use crate::pricing::legacy::{
    is_legacy_bundled_price, is_legacy_whole_table_pin, legacy_fallback_price_candidates,
    price_number_in, price_values_equal,
};
use crate::pricing::rates::{
    materialize_discovered_price, price_override_status, tool_fallback_price_key,
    DiscoveredModelPrice,
};
use crate::pricing::schedule;
use crate::pricing::schedule::PRICE_RATE_FIELDS;
use crate::private_app_data::write_atomic;

pub(super) fn merge_price_overrides(base: &Value, overrides: &Value) -> Value {
    match (base, overrides) {
        (Value::Object(base_obj), Value::Object(override_obj)) => {
            let mut merged = base_obj.clone();
            for (key, override_value) in override_obj {
                let merged_value = match merged.get(key) {
                    Some(base_value) => merge_price_overrides(base_value, override_value),
                    None => override_value.clone(),
                };
                merged.insert(key.clone(), merged_value);
            }
            Value::Object(merged)
        }
        (_, override_value) => override_value.clone(),
    }
}

pub(super) const PRICE_OVERRIDES_FILE: &str = "prices.json";

/// SHA-256 of the override file as the current format last wrote it. With the
/// record missing or another hash, a file with the traits of an older version
/// (`has_legacy_override_traits`) is migrated once; any other file is taken as
/// this format's and its hash recorded.
pub(super) const PRICE_OVERRIDES_STATE_FILE: &str = "prices.overrides-state.json";

const PRICE_OVERRIDES_FORMAT: u64 = 2;

/// The result of the last migration for the settings page and the ids of
/// the notices the user dismissed (T10.189). "恢复默认" keeps it, like the
/// backups it points to.
pub(super) const PRICE_MIGRATION_NOTICE_FILE: &str = "prices.migration-notice.json";

pub(super) const PRICE_MIGRATION_NOTICE_FORMAT: u64 = 1;

/// Dismissed notice ids kept; older ones are dropped first.
pub(super) const PRICE_MIGRATION_DISMISSED_LIMIT: usize = 32;

/// Serialises every read, migration and rewrite of the override file.
static PRICE_OVERRIDES_LOCK: Mutex<()> = Mutex::new(());

/// Rows that started as an auto-discovered model. The visual editor marks an
/// edited row `user_edited`, a models.dev import `models_dev_imported`.
pub(super) fn is_discovered_price_override(entry: &Value) -> bool {
    matches!(
        price_override_status(entry),
        Some("auto_discovered" | "user_edited" | "models_dev_imported")
    )
}

/// The fallback key an auto-discovered row is estimated with. Imports saved by
/// older versions dropped `fallback_key`; like auto-discovery, derive it from
/// the alphabetically first tool.
pub(super) fn price_override_fallback_key(entry: &Value) -> String {
    if let Some(key) = entry
        .pointer("/_meta/fallback_key")
        .and_then(Value::as_str)
        .filter(|key| !key.trim().is_empty())
    {
        return key.to_string();
    }
    let tool = entry
        .pointer("/_meta/tools")
        .and_then(Value::as_array)
        .and_then(|tools| tools.iter().filter_map(Value::as_str).min())
        .unwrap_or_default();
    tool_fallback_price_key(tool).to_string()
}

/// The row auto-discovery gives a model estimated with `fallback_key`,
/// computed by the same code as `merge_discovered_prices`.
pub(super) fn discovered_fallback_entry(explicit: &Value, fallback_key: &str) -> Value {
    let fallback = explicit
        .get(fallback_key)
        .or_else(|| explicit.get("default"))
        .unwrap_or(&Value::Null);
    let placeholder = DiscoveredModelPrice {
        model_key: String::new(),
        model: String::new(),
        tools: Vec::new(),
        first_seen_at: String::new(),
        last_seen_at: String::new(),
    };
    materialize_discovered_price(fallback, fallback_key, &placeholder)
}

/// The current rates of `discovered_fallback_entry`.
pub(super) fn discovered_fallback_rates(
    explicit: &Value,
    fallback_key: &str,
) -> Map<String, Value> {
    let entry = discovered_fallback_entry(explicit, fallback_key);
    PRICE_RATE_FIELDS
        .iter()
        .filter_map(|field| {
            entry
                .get(*field)
                .map(|value| ((*field).to_string(), value.clone()))
        })
        .collect()
}

/// Writes the old-price segments in effect for one overridden model.
fn set_overridden_history(entry: &mut Map<String, Value>, base: &Value, own: &Map<String, Value>) {
    if !schedule::overrides_schedule(own) {
        return;
    }
    let history = schedule::overridden_history(base, own);
    if history.is_empty() {
        entry.remove("history");
    } else {
        entry.insert("history".to_string(), Value::Array(history));
    }
    if schedule::drops_off_peak(own) {
        entry.remove("off_peak");
    }
}

/// The bundled table with the user's overrides applied. A bundled model merges
/// field by field; an auto-discovered model stores only the fields the user
/// changed, so the rest comes from its tool fallback, as auto-discovery would
/// estimate it. Old-price segments: `schedule::overridden_history`.
pub(super) fn apply_price_overrides(defaults: &Value, overrides: &Map<String, Value>) -> Value {
    let mut explicit = merge_price_overrides(defaults, &Value::Object(overrides.clone()));
    let mut estimated = Vec::new();
    for (model, own) in overrides {
        let Some(own) = own.as_object() else {
            continue;
        };
        if let Some(bundled) = defaults.get(model) {
            if let Some(Value::Object(entry)) = explicit.get_mut(model) {
                set_overridden_history(entry, bundled, own);
                if price_override_status(&overrides[model]) == Some("auto_discovered") {
                    // Kept for its old prices; the table lists the model now.
                    entry.remove("_meta");
                }
            }
        } else if is_discovered_price_override(&overrides[model]) {
            estimated.push((model, own, price_override_fallback_key(&overrides[model])));
        }
    }
    let fallbacks: Vec<Value> = estimated
        .iter()
        .map(|(_, _, fallback_key)| discovered_fallback_entry(&explicit, fallback_key))
        .collect();
    for ((model, own, _), fallback) in estimated.into_iter().zip(fallbacks) {
        let Some(Value::Object(entry)) = explicit.get_mut(model) else {
            continue;
        };
        for field in PRICE_RATE_FIELDS {
            entry
                .entry(field)
                .or_insert_with(|| fallback[field].clone());
        }
        if schedule::overrides_schedule(own) {
            set_overridden_history(entry, &fallback, own);
        } else if let Some(history) = fallback.get("history") {
            entry.insert("history".to_string(), history.clone());
        }
    }
    explicit
}

/// The rate fields a models.dev import took from models.dev: those not listed
/// in `_meta.estimated_fields`, which the import filled from the row's
/// fallback estimate. `None` for other rows, and for an import row without
/// that list (the import feature always writes it), whose fields can then
/// only be told apart by comparing them with the fallback.
pub(super) fn imported_price_fields(entry: &Value) -> Option<Vec<&'static str>> {
    if price_override_status(entry) != Some("models_dev_imported") {
        return None;
    }
    let estimated = entry.pointer("/_meta/estimated_fields")?.as_array()?;
    Some(
        PRICE_RATE_FIELDS
            .iter()
            .copied()
            .filter(|field| !estimated.iter().any(|name| name.as_str() == Some(*field)))
            .collect(),
    )
}

/// Rebuilds the override set from the editor's whole table (`edited`) and the
/// explicit table the editor was loaded from (`previous`). Only real edits are
/// kept: fields that differ from the bundled table and, for auto-discovered
/// rows, fields that differ from the fallback the editor was showing. An
/// untouched auto-discovered row stays with auto-discovery.
///
/// Two exceptions keep what the user did on an auto-discovered row even when
/// the price equals the estimate (review P2-2, U-7): a models.dev import keeps
/// every price it took from models.dev, and a row the user edited
/// (`user_edited`) whose prices all equal the estimate is kept as a `_meta`
/// row, so it stays marked as checked and follows the estimate.
///
/// `stored` is the override set `previous` came from. The old-price segments
/// the editor shows are partly the default table's (`overridden_history`), so
/// a model whose segments were not edited keeps exactly the ones it stored.
pub(super) fn price_overrides_from_edit(
    defaults: &Value,
    stored: &Map<String, Value>,
    previous: &Value,
    edited: &Value,
) -> Result<Map<String, Value>, String> {
    let Some(edited) = edited.as_object() else {
        return Err(msg!(
            "价格表必须是 JSON 对象",
            "The price table must be a JSON object"
        ));
    };
    let empty = Map::new();
    let bundled = defaults.as_object().unwrap_or(&empty);
    let mut overrides = Map::new();
    for (model, entry) in edited {
        let Some(fields) = entry.as_object() else {
            if !bundled
                .get(model)
                .is_some_and(|bundled| price_values_equal(entry, bundled))
            {
                overrides.insert(model.clone(), entry.clone());
            }
            continue;
        };
        let own_history = if history_edited(previous, model, entry) {
            fields.get("history")
        } else {
            stored.get(model).and_then(|stored| stored.get("history"))
        };
        if let Some(bundled_entry) = bundled.get(model) {
            let mut changed = Map::new();
            let mut changed_rate = false;
            for (field, value) in fields {
                if field == "_meta"
                    || field == "history"
                    || bundled_entry
                        .get(field)
                        .is_some_and(|bundled| price_values_equal(value, bundled))
                {
                    continue;
                }
                changed_rate |= PRICE_RATE_FIELDS.contains(&field.as_str());
                changed.insert(field.clone(), value.clone());
            }
            if let Some(history) = own_history {
                changed.insert("history".to_string(), history.clone());
            }
            if changed_rate && price_override_status(entry) != Some("auto_discovered") {
                if let Some(meta) = fields.get("_meta") {
                    changed.insert("_meta".to_string(), meta.clone());
                }
            }
            if !changed.is_empty() {
                overrides.insert(model.clone(), Value::Object(changed));
            }
        } else if is_discovered_price_override(entry) {
            let fallback_key = price_override_fallback_key(entry);
            let fallback = discovered_fallback_rates(previous, &fallback_key);
            let imported = imported_price_fields(entry).unwrap_or_default();
            let mut changed = Map::new();
            for (field, value) in fields {
                let unchanged_rate = PRICE_RATE_FIELDS.contains(&field.as_str())
                    && !imported.contains(&field.as_str())
                    && fallback
                        .get(field)
                        .is_some_and(|fallback| price_values_equal(value, fallback));
                if field != "_meta" && field != "history" && !unchanged_rate {
                    changed.insert(field.clone(), value.clone());
                }
            }
            let changed_rate = changed
                .keys()
                .any(|field| PRICE_RATE_FIELDS.contains(&field.as_str()));
            let pending = price_override_status(entry) == Some("auto_discovered");
            if let Some(history) = own_history {
                changed.insert("history".to_string(), history.clone());
            } else if !changed_rate && pending {
                // Untouched "待核价" row: auto-discovery keeps estimating it.
                continue;
            }
            let mut meta = fields
                .get("_meta")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            if changed_rate && pending {
                // Edited in the JSON view without touching `_meta`.
                meta.insert("status".to_string(), json!("user_edited"));
                meta.insert("price_source".to_string(), json!("user_override"));
                let unedited: Vec<_> = PRICE_RATE_FIELDS
                    .into_iter()
                    .filter(|field| !changed.contains_key(*field))
                    .collect();
                meta.insert("estimated_fields".to_string(), json!(unedited));
            }
            meta.entry("fallback_key")
                .or_insert_with(|| json!(fallback_key));
            changed.insert("_meta".to_string(), Value::Object(meta));
            overrides.insert(model.clone(), Value::Object(changed));
        } else {
            let mut kept = fields.clone();
            kept.remove("history");
            if let Some(history) = own_history {
                kept.insert("history".to_string(), history.clone());
            }
            overrides.insert(model.clone(), Value::Object(kept));
        }
    }
    Ok(overrides)
}

/// Whether the editor's `entry` carries other old-price segments than the
/// table it was loaded from: the user changed them by hand.
pub(super) fn history_edited(previous: &Value, model: &str, entry: &Value) -> bool {
    let loaded = previous.get(model).map_or(&[][..], schedule::history);
    !price_values_equal(&json!(loaded), &json!(schedule::history(entry)))
}

/// Converts an override file written before T10.171 into the current shape.
/// Old versions saved the editor's whole table, so the file mixes real edits
/// with byproducts. Per model:
/// - an `auto_discovered` row (the "待核价" marker) is dropped: the editor
///   marks every edited row `user_edited`, so this one was never touched;
/// - a rate field equal to the bundled value, to a value a released bundled
///   table had for that model (`LEGACY_BUNDLED_PRICE_HISTORY`), or, for a row
///   that started as auto-discovered, to its tool fallback before or after
///   this migration or to any estimate that fallback gave in an older version
///   (`legacy_fallback_price_candidates`) is dropped;
/// - except in a models.dev import, whose prices from models.dev (the rate
///   fields `_meta.estimated_fields` does not list) go only when equal to
///   today's bundled value. The listed fields held the estimate when the row
///   was imported and follow the rule above: the visual editor keeps the
///   import's status and list, so a cache price typed in later stays;
/// - a model left without rate fields is dropped together with its metadata;
/// - a model the bundled table has dropped since, whose override holds only
///   values that table once had, is dropped;
/// - everything else, including models the user added, is kept.
///
/// Applying it to its own output changes nothing, and its output has none of
/// the traits `has_legacy_override_traits` looks for.
pub(super) fn migrate_legacy_price_overrides(
    defaults: &Value,
    legacy: &Map<String, Value>,
) -> Map<String, Value> {
    let empty = Map::new();
    let bundled = defaults.as_object().unwrap_or(&empty);
    let before = merge_price_overrides(defaults, &Value::Object(legacy.clone()));
    let mut migrated = Map::new();
    let mut discovered = Vec::new();
    for (model, entry) in legacy {
        let Some(fields) = entry.as_object() else {
            migrated.insert(model.clone(), entry.clone());
            continue;
        };
        match price_override_status(entry) {
            // Kept for its old prices, which only this format writes.
            Some("auto_discovered") if fields.contains_key("history") => {
                migrated.insert(model.clone(), entry.clone());
                continue;
            }
            Some("auto_discovered") => continue,
            Some("user_edited" | "models_dev_imported") => {
                discovered.push((model, entry, fields));
                continue;
            }
            _ => {}
        }
        match bundled.get(model) {
            Some(bundled_entry) => {
                if let Some(kept) = keep_user_price_fields(
                    model,
                    fields,
                    Some(bundled_entry),
                    &[],
                    &HashMap::new(),
                    &[],
                ) {
                    migrated.insert(model.clone(), Value::Object(kept));
                }
            }
            None if is_legacy_whole_table_pin(model, fields) => {}
            None => {
                migrated.insert(model.clone(), entry.clone());
            }
        }
    }
    let after = merge_price_overrides(defaults, &Value::Object(migrated.clone()));
    for (model, entry, fields) in discovered {
        let fallback_key = price_override_fallback_key(entry);
        let bundled_entry = bundled.get(model);
        let fallbacks = [
            discovered_fallback_rates(&before, &fallback_key),
            discovered_fallback_rates(&after, &fallback_key),
        ];
        let earlier_fallbacks = legacy_fallback_price_candidates(&fallback_key);
        let imported_fields = imported_price_fields(entry).unwrap_or_default();
        let Some(mut kept) = keep_user_price_fields(
            model,
            fields,
            bundled_entry,
            &fallbacks,
            &earlier_fallbacks,
            &imported_fields,
        ) else {
            continue;
        };
        if bundled_entry.is_none() {
            if let Some(Value::Object(meta)) = kept.get_mut("_meta") {
                meta.entry("fallback_key")
                    .or_insert_with(|| json!(fallback_key));
            }
        }
        migrated.insert(model.clone(), Value::Object(kept));
    }
    migrated
}

/// Keeps the rate fields that are the user's own choice. A field in
/// `imported` (a price a models.dev import took from models.dev) goes only
/// when it equals the bundled value; any other goes when it equals the
/// bundled value, a value the bundled table once had, one of `fallbacks`, or
/// one of `earlier_fallbacks`. `None` when every rate field was dropped.
fn keep_user_price_fields(
    model: &str,
    fields: &Map<String, Value>,
    bundled_entry: Option<&Value>,
    fallbacks: &[Map<String, Value>],
    earlier_fallbacks: &HashMap<&'static str, Vec<f64>>,
    imported: &[&str],
) -> Option<Map<String, Value>> {
    let mut kept = Map::new();
    let mut dropped_rate = false;
    let mut kept_rate = false;
    for (field, value) in fields {
        if !PRICE_RATE_FIELDS.contains(&field.as_str()) {
            kept.insert(field.clone(), value.clone());
            continue;
        }
        let bundled = bundled_entry
            .and_then(|entry| entry.get(field))
            .is_some_and(|bundled| price_values_equal(value, bundled));
        let estimate_or_history = !imported.contains(&field.as_str()) && {
            let historical =
                bundled_entry.is_some() && is_legacy_bundled_price(model, field, value);
            let fallback = fallbacks.iter().any(|rates| {
                rates
                    .get(field)
                    .is_some_and(|rate| price_values_equal(value, rate))
            });
            let earlier_fallback = value.as_f64().is_some_and(|value| {
                earlier_fallbacks
                    .get(field.as_str())
                    .is_some_and(|values| price_number_in(values, value))
            });
            historical || fallback || earlier_fallback
        };
        if bundled || estimate_or_history {
            dropped_rate = true;
        } else {
            kept.insert(field.clone(), value.clone());
            kept_rate = true;
        }
    }
    (kept_rate || !dropped_rate).then_some(kept)
}

pub(super) fn price_overrides_digest(bytes: &[u8]) -> String {
    crate::stable_hash::sha256_hex(bytes)
}

pub(super) fn recorded_price_overrides_digest(app_dir: &Path) -> Option<String> {
    let bytes = fs::read(app_dir.join(PRICE_OVERRIDES_STATE_FILE)).ok()?;
    let state = serde_json::from_slice::<Value>(&bytes).ok()?;
    if state.get("format").and_then(Value::as_u64) != Some(PRICE_OVERRIDES_FORMAT) {
        return None;
    }
    state
        .get("overrides_sha256")
        .and_then(Value::as_str)
        .map(str::to_string)
}

pub(super) fn record_price_overrides_digest(app_dir: &Path, digest: &str) -> Result<(), String> {
    let state = json!({ "format": PRICE_OVERRIDES_FORMAT, "overrides_sha256": digest });
    write_price_file(
        &app_dir.join(PRICE_OVERRIDES_STATE_FILE),
        state.to_string().as_bytes(),
    )
}

/// Replaces a price file atomically ([`write_atomic`]): a crash, a short write
/// or a refused rename leaves the existing file byte for byte. There is no
/// in-place overwrite, which could truncate a good `prices.json` when the disk
/// filled up (R-74). The rename itself is also made durable where a directory
/// can be synced.
pub(super) fn write_price_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    write_atomic(path, bytes).map_err(|error| error.to_string())?;
    #[cfg(not(windows))]
    fs::File::open(path.parent().unwrap_or_else(|| Path::new(".")))
        .and_then(|dir| dir.sync_all())
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Stores `overrides` in the current format and records the file's hash. An
/// empty set removes the file, so every model follows the bundled table.
///
/// A hash that cannot be recorded is only a warning (review P2-1): the
/// overrides are already saved, and a file in this format without its record
/// is read as it is (`has_legacy_override_traits`), which records the hash
/// then. Failing here would tell the user the save failed while it did not.
pub(super) fn store_price_overrides(
    app_dir: &Path,
    overrides: &Map<String, Value>,
) -> Result<(), String> {
    if overrides.is_empty() {
        return remove_price_overrides(app_dir);
    }
    let content = serde_json::to_string_pretty(overrides).map_err(|error| error.to_string())?;
    write_price_file(&app_dir.join(PRICE_OVERRIDES_FILE), content.as_bytes())?;
    if let Err(error) =
        record_price_overrides_digest(app_dir, &price_overrides_digest(content.as_bytes()))
    {
        log::warn!("price overrides saved, but their state record was not: {error}");
    }
    Ok(())
}

pub(super) fn remove_price_overrides(app_dir: &Path) -> Result<(), String> {
    match fs::remove_file(app_dir.join(PRICE_OVERRIDES_FILE)) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    let _ = fs::remove_file(app_dir.join(PRICE_OVERRIDES_STATE_FILE));
    #[cfg(not(windows))]
    fs::File::open(app_dir)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn lock_price_overrides() -> std::sync::MutexGuard<'static, ()> {
    poisoned_lock::lock(&PRICE_OVERRIDES_LOCK)
}

/// What a read of the override file found besides the overrides.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct PriceOverridesRead {
    /// The read migrated the overrides to something else, so stats cached
    /// with the old prices are stale.
    pub(super) stale: bool,
    /// The file needs the migration, but its original could not be backed
    /// up: it is priced as it is and left byte for byte, and saving or
    /// resetting prices is refused until a later start manages the backup
    /// (T10.189 review P3-3, T10.202).
    pub(super) migration_postponed: bool,
}
