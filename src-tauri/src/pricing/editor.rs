//! 价格表的编辑与持久化：用户覆盖、备份往返、原子替换与重算恢复。
//!
//! 这一层的输入是**用户改过的价格表**，输出是落盘后的新表
//! 与重算报告；读取（`get_prices_impl`）与备份（`price_overrides_for_backup`）也在这里，
//! 因为它们和写入共享同一条「哪些字段允许被覆盖」的规则。
//!
//! 四条不变式：
//!
//! - **只落用户覆盖项**，内置默认值随版本走（`price_overrides_*`），否则升级后价格表会被
//!   旧快照钉死；
//! - **先写临时文件再原子替换**，中途崩溃不会留下半张表；
//! - **改价必须触发重算**（`repricing`），并把警告原样带回给界面，不能只报「已保存」；
//! - **旧价留不留由用户定**（`effective_from`）：没选就先问，不替用户改历史金额。

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::cache;
use crate::language::Text;
use crate::pricing::effective_from::{schedule_edit, EffectiveFrom, PriceDay};
use crate::pricing::legacy::price_values_equal;
use crate::pricing::migration::{
    read_price_overrides, undismissed_price_migration_notice, PriceMigrationNoticeView,
};
use crate::pricing::overrides::{
    apply_price_overrides, history_edited, lock_price_overrides, price_overrides_from_edit,
    store_price_overrides,
};
use crate::pricing::rates::{merge_discovered_prices, DiscoveredModelPrice};
use crate::pricing::saved::{load_discovered_model_prices, load_prices, load_saved_prices};
use crate::pricing::{feed, repricing, schedule};

pub fn get_prices_impl(app: &AppContext) -> Result<Value, String> {
    Ok(load_prices(app))
}

/// Only what the user changed in the price editor, for a local backup
/// (`local-backup-v1`): the defaults (online table, else bundled) are left
/// out so a restore never pins older defaults over newer ones.
pub(crate) fn price_overrides_for_backup(app: &AppContext) -> Map<String, Value> {
    let _guard = lock_price_overrides();
    price_overrides_locked(app)
}

fn price_overrides_locked(app: &AppContext) -> Map<String, Value> {
    read_price_overrides(
        app.app_data_dir(),
        &feed::effective_defaults(app.app_data_dir()),
    )
    .0
    .unwrap_or_default()
}

/// Replaces the user's price overrides with `merge(current)`, old-price
/// segments included, so a restored price takes effect on the dates it had.
/// Reading, merging and saving share the lock an online update takes to
/// install a new table: the defaults cannot change in between. Returns whether
/// anything changed.
pub(crate) fn restore_price_overrides(
    app: &AppContext,
    merge: impl FnOnce(&Map<String, Value>) -> Map<String, Value>,
) -> Result<bool, String> {
    let _guard = lock_price_overrides();
    let local = price_overrides_locked(app);
    let merged = merge(&local);
    if merged == local {
        return Ok(false);
    }
    commit(app, &SAVE, |current| {
        let table = current.table_with(&merged);
        let overrides = price_overrides_from_edit(&current.defaults, &merged, &table, &table)?;
        Ok(Commit::Write {
            overrides,
            since: None,
            from_today: false,
        })
    })?;
    Ok(true)
}

/// Writes `prices` as a downloaded table newer than the bundled one.
#[cfg(test)]
pub(crate) fn install_test_price_feed(app: &AppContext, prices: Value) {
    feed::install_for_test(app.app_data_dir(), prices);
}

pub(super) fn price_rate_snapshot(prices: &Value) -> Value {
    let mut snapshot = Map::new();
    let Some(models) = prices.as_object() else {
        return Value::Object(snapshot);
    };
    for (model, config) in models {
        let Some(config) = config.as_object() else {
            continue;
        };
        let mut rates = Map::new();
        for field in ["input", "output", "cache_input", "cache_write"] {
            if let Some(value) = config.get(field).and_then(Value::as_f64) {
                rates.insert(field.to_string(), json!(value));
            }
        }
        // Old-price segments, long-context tiers and off-peak discounts change
        // what a record costs as much as the rates do (price table schema 2).
        for field in ["history", "tiers", "off_peak"] {
            if let Some(value) = config.get(field) {
                rates.insert(field.to_string(), value.clone());
            }
        }
        snapshot.insert(model.clone(), Value::Object(rates));
    }
    Value::Object(snapshot)
}

/// Why a save or reset left a price file alone whose migration waits for a
/// backup (`PriceOverridesRead::migration_postponed`). The settings page
/// shows them after 「保存价格表失败: 」 or 「重置价格表失败: 」.
pub(super) const PRICE_SAVE_WAITS_FOR_BACKUP: Text = Text::new(
    "价格文件需要按新版规则整理，但原文件没能备份。为了不丢掉你原来的价格，这次没有保存，价格文件也没有改动。请确认应用数据目录可以写入、磁盘还有空间，然后重新启动 TokenLedger：启动时会先备份再整理，之后再改价格。编辑框里还没保存的修改，需要的话先复制下来。",
    "The price file needs to be reorganized for the new version, but the original could not be backed up. To keep your prices safe, nothing was saved and the price file was not changed. Check that the app data folder is writable and the disk has space, then restart TokenLedger: it backs up and reorganizes the file at startup, and then you can edit prices. Copy any unsaved edits first if you need them."
);
pub(super) const PRICE_RESET_WAITS_FOR_BACKUP: Text = Text::new(
    "价格文件需要按新版规则整理，但原文件没能备份。为了不丢掉你原来的价格，这次没有恢复默认，价格文件也没有改动。请确认应用数据目录可以写入、磁盘还有空间，然后重新启动 TokenLedger：启动时会先备份再整理，之后再恢复默认。",
    "The price file needs to be reorganized for the new version, but the original could not be backed up. To keep your prices safe, the defaults were not restored and the price file was not changed. Check that the app data folder is writable and the disk has space, then restart TokenLedger: it backs up and reorganizes the file at startup, and then you can restore the defaults."
);

/// `save_prices_for_editor` for tests that care about the saved rates only:
/// no revision check, and a new price applies to all history.
#[cfg(test)]
pub fn save_prices_impl(app: &AppContext, prices: Value) -> Result<Value, String> {
    let day = PriceDay::beginning_now();
    save_prices_for_editor(app, prices, None, Some(EffectiveFrom::All), day)
}

/// Saves the editor's whole table. Only real edits reach the override file
/// (see `price_overrides_from_edit`); `schedule_edit` decides from when a new
/// price applies. When an old price would have to be kept or dropped and
/// `effective` does not say which, nothing is saved and the result lists the
/// models to ask about (`effective_choice`).
///
/// The table revision the editor loaded is checked under the same lock an
/// online update takes to install a new table, so an update cannot land
/// between the check and the save.
pub fn save_prices_for_editor(
    app: &AppContext,
    prices: Value,
    editor_revision: Option<u64>,
    effective: Option<EffectiveFrom>,
    day: PriceDay,
) -> Result<Value, String> {
    let _guard = lock_price_overrides();
    feed::ensure_editor_revision(app.app_data_dir(), editor_revision)?;
    commit(app, &SAVE, |current| {
        let overrides =
            price_overrides_from_edit(&current.defaults, &current.stored, &current.table, &prices)?;
        let by_hand = prices
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(model, entry)| history_edited(&current.table, model, entry))
            .map(|(model, _)| model.clone())
            .collect();
        let commit = current.schedule(overrides, &by_hand, effective, day);
        // Entries edited in this save pass the same checks as the bundled and
        // downloaded tables, so a negative multiplier never prices a record. An
        // older override left unchanged is not re-checked, so it cannot block
        // saving other models.
        if let Commit::Write { overrides, .. } = &commit {
            for (model, entry) in overrides {
                if entry.is_object() && current.stored.get(model) != Some(entry) {
                    schedule::validate_entry(model, entry)?;
                }
            }
        }
        Ok(commit)
    })
}

/// Puts every model back on the default prices, from today or for all history.
pub fn reset_prices_impl(
    app: &AppContext,
    effective: EffectiveFrom,
    day: PriceDay,
) -> Result<Value, String> {
    let _guard = lock_price_overrides();
    commit(app, &RESET, |current| {
        Ok(current.schedule(Map::new(), &HashSet::new(), Some(effective), day))
    })
}

/// What the user is told by the two ways to change the override file.
struct Wording {
    done: Text,
    waits_for_backup: Text,
    still_repricing: Text,
    not_durable: Text,
}

const SAVE: Wording = Wording {
    done: Text::new("价格已保存。", "Prices saved."),
    waits_for_backup: PRICE_SAVE_WAITS_FOR_BACKUP,
    still_repricing: Text::new(
        "上次价格已经保存，但统计重算尚未完成；请先再次保存相同价格或重启应用重试，再修改价格。",
        "The last prices were saved, but the totals are not recalculated yet. Save the same prices again or restart the app before changing prices.",
    ),
    not_durable: Text::new(
        "价格文件已更新，但持久化确认失败；请检查磁盘状态。",
        "The price file was updated, but writing it to disk could not be confirmed. Check your disk. ",
    ),
};
const RESET: Wording = Wording {
    done: Text::new("已恢复默认价格。", "Default prices restored."),
    waits_for_backup: PRICE_RESET_WAITS_FOR_BACKUP,
    still_repricing: Text::new(
        "上次价格已经保存，但统计重算尚未完成；请先再次保存相同价格或重启应用重试，再恢复默认。",
        "The last prices were saved, but the totals are not recalculated yet. Save the same prices again or restart the app before restoring the defaults.",
    ),
    not_durable: Text::new(
        "默认价格已恢复，但持久化确认失败；请检查磁盘状态。",
        "Default prices were restored, but writing them to disk could not be confirmed. Check your disk. ",
    ),
};

/// The prices in effect before a change, read under `PRICE_OVERRIDES_LOCK`.
struct Current {
    defaults: Value,
    stored: Map<String, Value>,
    discovered: Vec<DiscoveredModelPrice>,
    table: Value,
}

impl Current {
    fn table_with(&self, overrides: &Map<String, Value>) -> Value {
        merge_discovered_prices(
            apply_price_overrides(&self.defaults, overrides),
            &self.discovered,
        )
    }

    fn schedule(
        &self,
        edited: Map<String, Value>,
        by_hand: &HashSet<String>,
        effective: Option<EffectiveFrom>,
        day: PriceDay,
    ) -> Commit {
        let next = self.table_with(&edited);
        let scheduled = schedule_edit(
            &self.defaults,
            &self.stored,
            &self.table,
            edited,
            &next,
            by_hand,
            effective,
            day,
        );
        if !scheduled.needs_choice.is_empty() {
            return Commit::Ask(json!({
                "saved": false,
                "effective_choice": {
                    "models": scheduled.needs_choice,
                    "today": day.date.to_string(),
                },
            }));
        }
        let keeps_history = scheduled.from_today && !scheduled.rewrites_history;
        Commit::Write {
            overrides: scheduled.overrides,
            since: keeps_history.then_some(day.began),
            from_today: scheduled.from_today,
        }
    }
}

enum Commit {
    /// Nothing is saved; the user has to choose first.
    Ask(Value),
    Write {
        overrides: Map<String, Value>,
        /// Records before this keep the amounts they have.
        since: Option<DateTime<Utc>>,
        /// Some model kept its old price for records before today.
        from_today: bool,
    },
}

/// The one way to change the override file. Repricing runs when the effective
/// prices actually change, compared like prices (`price_values_equal`). The
/// caller holds `PRICE_OVERRIDES_LOCK`.
fn commit(
    app: &AppContext,
    wording: &Wording,
    build: impl FnOnce(&Current) -> Result<Commit, String>,
) -> Result<Value, String> {
    let dir = app.app_data_dir();
    let previous_recovery = repricing::recover(app);
    let defaults = feed::effective_defaults(dir);
    let (stored, read) = read_price_overrides(dir, &defaults);
    if read.migration_postponed {
        return Err(wording.waits_for_backup.to_string());
    }
    let mut current = Current {
        defaults,
        stored: stored.unwrap_or_default(),
        discovered: load_discovered_model_prices(app),
        table: Value::Null,
    };
    current.table = current.table_with(&current.stored);
    let (overrides, since, from_today) = match build(&current)? {
        Commit::Ask(answer) => return Ok(answer),
        Commit::Write {
            overrides,
            since,
            from_today,
        } => (overrides, since, from_today),
    };
    let next = current.table_with(&overrides);
    let result = |message: &str, recovery: &repricing::Recovery| {
        json!({
            "saved": true,
            "message": message,
            "repriced": recovery.repriced,
            "repricing_pending": recovery.pending,
            "warning": recovery.warning,
            "from_today": from_today,
            "prices": next,
        })
    };
    if previous_recovery.pending {
        // An editor can resend 12.0 as 12 or reorder fields. Preserve the
        // intent's exact digest, but accept an unchanged effective table.
        if !price_values_equal(&next, &current.table) {
            return Err(wording.still_repricing.to_string());
        }
        return Ok(result(wording.done.get(), &previous_recovery));
    }
    let prices_changed = !price_values_equal(
        &price_rate_snapshot(&current.table),
        &price_rate_snapshot(&next),
    );
    let bytes = if overrides.is_empty() {
        None
    } else {
        Some(serde_json::to_vec_pretty(&overrides).map_err(|e| e.to_string())?)
    };
    let intent = if prices_changed {
        Some(repricing::prepare(dir, bytes.as_deref(), since)?)
    } else {
        None
    };
    if let Err(error) = store_price_overrides(dir, &overrides) {
        if !intent
            .as_ref()
            .is_some_and(|i| repricing::matches_current(dir, i).unwrap_or(false))
        {
            let _ = repricing::recover(app);
            return Err(error);
        }
        // Rename may have succeeded before a durability confirmation failed.
        let mut recovery = repricing::recover(app);
        recovery.warning = Some(format!(
            "{}{}",
            wording.not_durable.get(),
            recovery.warning.unwrap_or_default()
        ));
        return Ok(result(wording.done.get(), &recovery));
    }
    cache::invalidate_all(&app.db_path());
    let mut recovery = if intent.is_some() {
        repricing::recover(app)
    } else {
        repricing::Recovery::default()
    };
    recovery.repriced += previous_recovery.repriced;
    if recovery.warning.is_none() {
        recovery.warning = previous_recovery.warning;
    }
    Ok(result(wording.done.get(), &recovery))
}

/// The last migration's notice unless the user dismissed it. A migration no
/// price read has run yet runs first, so the notice never lags behind the
/// prices.
pub fn get_price_migration_notice_impl(
    app: &AppContext,
) -> Result<Option<PriceMigrationNoticeView>, String> {
    load_saved_prices(app);
    let _guard = lock_price_overrides();
    Ok(undismissed_price_migration_notice(app.app_data_dir()))
}
