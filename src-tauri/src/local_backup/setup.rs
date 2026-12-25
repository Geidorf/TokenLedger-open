//! Which side's value each setting ends up with after a restore (contract
//! `local-backup-v1` §4).
//!
//! 「保留本机的」 means what it says: a setting changed on this computer is
//! never touched. A setting still at its default is ambiguous. On a new
//! computer it was never looked at, and bringing the old computer's value is
//! the point of restoring; on a computer in daily use the default is what its
//! user works with, such as days starting at midnight. No stored value tells
//! the two apart, so the user decides, with [`has_own_history`] picking the
//! starting answer.

use std::collections::BTreeSet;

use rusqlite::Connection;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

use super::bundle::LedgerTable;
use super::{own_machine_ids, unique_key_index, Conflict, LEDGER_TABLE};

/// Kept by the app itself; the user never sets it, so it is not counted.
const NOT_USER_SET: [&str; 1] = ["known_scan_tools"];

/// Usage of its own on this many days makes a computer one in use.
const OWN_HISTORY_DAYS: usize = 7;

/// Settings that differ between this computer and the backup.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingDiffs {
    /// Changed on this computer: 「保留本机的」 always keeps these.
    pub changed_here: usize,
    /// Still at their default on this computer.
    pub untouched_here: usize,
}

/// What a restore did to the settings that differed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingChanges {
    /// Now as in the backup.
    pub changed: usize,
    /// Left as they were here.
    pub kept: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct SettingsPolicy {
    pub conflict: Conflict,
    /// With 「保留本机的」: settings still at their default take the backup's.
    pub fill_untouched: bool,
}

fn fields<T: Serialize>(value: &T) -> Result<serde_json::Map<String, Value>, String> {
    match serde_json::to_value(value).map_err(|error| error.to_string())? {
        Value::Object(map) => Ok(map),
        _ => Err(msg!("设置无法识别。", "The settings are not recognized.")),
    }
}

pub(super) fn diffs<T: Serialize>(
    local: &T,
    backup: &T,
    defaults: &T,
) -> Result<SettingDiffs, String> {
    let (local, defaults) = (fields(local)?, fields(defaults)?);
    let mut diffs = SettingDiffs::default();
    for (key, value) in fields(backup)? {
        if NOT_USER_SET.contains(&key.as_str()) || local.get(&key) == Some(&value) {
            continue;
        }
        if local.get(&key) == defaults.get(&key) {
            diffs.untouched_here += 1;
        } else {
            diffs.changed_here += 1;
        }
    }
    Ok(diffs)
}

/// Merges `backup` into `local`, field by field.
pub(super) fn merge<T: Serialize + DeserializeOwned>(
    local: &T,
    backup: &T,
    defaults: &T,
    policy: SettingsPolicy,
) -> Result<(T, SettingChanges), String> {
    let (mut merged, defaults) = (fields(local)?, fields(defaults)?);
    let mut changes = SettingChanges::default();
    for (key, value) in fields(backup)? {
        if merged.get(&key) == Some(&value) {
            continue;
        }
        let take = match policy.conflict {
            Conflict::UseBackup => true,
            Conflict::KeepLocal => policy.fill_untouched && merged.get(&key) == defaults.get(&key),
        };
        if !NOT_USER_SET.contains(&key.as_str()) {
            if take {
                changes.changed += 1;
            } else {
                changes.kept += 1;
            }
        }
        if take {
            merged.insert(key, value);
        }
    }
    let merged = serde_json::from_value(Value::Object(merged)).map_err(|_| {
        msg!(
            "备份里的设置无法识别。",
            "The settings in the backup are not recognized."
        )
    })?;
    Ok((merged, changes))
}

/// Whether this computer has a week or more of usage the backup does not hold.
/// A new computer has at most a few days, and a reinstalled one finds in its
/// logs the very rows the backup came from.
pub(super) fn has_own_history(conn: &Connection, backup: &LedgerTable) -> Result<bool, String> {
    let own = own_machine_ids(conn)?;
    let backed_up: BTreeSet<&str> = if backup.rows.is_empty() {
        BTreeSet::new()
    } else {
        let key = unique_key_index(&backup.columns)?;
        backup
            .rows
            .iter()
            .filter_map(|row| row.get(key).and_then(Value::as_str))
            .collect()
    };
    let mut stmt = conn
        .prepare(&format!(
            "SELECT unique_key, machine_id, substr(timestamp, 1, 10) FROM {LEDGER_TABLE}"
        ))
        .map_err(|error| error.to_string())?;
    let mut rows = stmt.query([]).map_err(|error| error.to_string())?;
    let mut days = BTreeSet::new();
    while let Some(row) = rows.next().map_err(|error| error.to_string())? {
        let read = |index| {
            row.get::<_, String>(index)
                .map_err(|error| error.to_string())
        };
        let machine = read(1)?;
        if (machine.is_empty() || own.contains(&machine)) && !backed_up.contains(read(0)?.as_str())
        {
            days.insert(read(2)?);
            if days.len() >= OWN_HISTORY_DAYS {
                return Ok(true);
            }
        }
    }
    Ok(false)
}
