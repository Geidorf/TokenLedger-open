//! 价格表的编辑与持久化：用户覆盖、备份往返、原子替换与重算恢复。
//!
//! 这一层的输入是**用户改过的价格表**，输出是落盘后的新表
//! 与重算报告；读取（`get_prices_impl`）与备份（`price_overrides_for_backup`）也在这里，
//! 因为它们和写入共享同一条「哪些字段允许被覆盖」的规则。
//!
//! 三条不变式：
//!
//! - **只落用户覆盖项**，内置默认值随版本走（`price_overrides_*`），否则升级后价格表会被
//!   旧快照钉死；
//! - **先写临时文件再原子替换**，中途崩溃不会留下半张表；
//! - **改价必须触发重算**（`price_repricing`），并把警告原样带回给界面，不能只报「已保存」。

use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::cache;
use crate::pricing::legacy::price_values_equal;
use crate::pricing::migration::{
    read_price_overrides, undismissed_price_migration_notice, PriceMigrationNoticeView,
};
use crate::pricing::overrides::{
    apply_price_overrides, lock_price_overrides, price_overrides_from_edit, remove_price_overrides,
    store_price_overrides,
};
use crate::pricing::rates::merge_discovered_prices;
use crate::pricing::saved::{
    load_discovered_model_prices, load_prices, load_saved_prices, load_saved_prices_locked,
};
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

/// Replaces the user's price overrides with `merge(current)` through the
/// editor's save path, so costs are recalculated where rates change. Reading,
/// merging and saving share the lock an online update takes to install a new
/// table: the defaults cannot change in between. Returns whether anything
/// changed.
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
    let table = merge_discovered_prices(
        apply_price_overrides(&feed::effective_defaults(app.app_data_dir()), &merged),
        &load_discovered_model_prices(app),
    );
    save_prices_locked(app, table)?;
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
        // Old-price segments and long-context tiers change what a record
        // costs as much as the rates do (price table schema 2).
        for field in ["history", "tiers"] {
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
pub(super) const PRICE_SAVE_WAITS_FOR_BACKUP: &str = "价格文件需要按新版规则整理，但原文件没能备份。为了不丢掉你原来的价格，这次没有保存，价格文件也没有改动。请确认应用数据目录可以写入、磁盘还有空间，然后重新启动 TokenLedger：启动时会先备份再整理，之后再改价格。编辑框里还没保存的修改，需要的话先复制下来。";
pub(super) const PRICE_RESET_WAITS_FOR_BACKUP: &str = "价格文件需要按新版规则整理，但原文件没能备份。为了不丢掉你原来的价格，这次没有恢复默认，价格文件也没有改动。请确认应用数据目录可以写入、磁盘还有空间，然后重新启动 TokenLedger：启动时会先备份再整理，之后再恢复默认。";

/// Saves the editor's whole table. Only real edits reach the override file
/// (see `price_overrides_from_edit`); repricing runs when the effective rates
/// actually change, compared like prices (`price_values_equal`). This entry
/// checks no editor revision: it is for callers that hand over a whole table
/// of their own, such as restoring a backup, and for tests. The settings
/// editor goes through `save_prices_for_editor`.
#[cfg(test)]
pub fn save_prices_impl(app: &AppContext, prices: Value) -> Result<Value, String> {
    let _guard = lock_price_overrides();
    save_prices_locked(app, prices)
}

/// `save_prices_impl` for the editor: the table revision it loaded is checked
/// under the same lock an online update takes to install a new table, so an
/// update cannot land between the check and the save.
pub fn save_prices_for_editor(
    app: &AppContext,
    prices: Value,
    editor_revision: Option<u64>,
) -> Result<Value, String> {
    let _guard = lock_price_overrides();
    feed::ensure_editor_revision(app.app_data_dir(), editor_revision)?;
    save_prices_locked(app, prices)
}

fn save_prices_locked(app: &AppContext, prices: Value) -> Result<Value, String> {
    let previous_recovery = repricing::recover(app);
    let defaults = feed::effective_defaults(app.app_data_dir());
    let (previous, read) = load_saved_prices_locked(app);
    if read.migration_postponed {
        return Err(PRICE_SAVE_WAITS_FOR_BACKUP.to_string());
    }
    let discovered = load_discovered_model_prices(app);
    let previous_rates =
        price_rate_snapshot(&merge_discovered_prices(previous.clone(), &discovered));
    let overrides = price_overrides_from_edit(&defaults, &previous, &prices)?;
    let next = merge_discovered_prices(apply_price_overrides(&defaults, &overrides), &discovered);
    // Entries edited in this save pass the same checks as the bundled and
    // downloaded tables, so a negative multiplier never prices a record. An
    // older override left unchanged is not re-checked, so it cannot block
    // saving other models.
    for (model, entry) in &overrides {
        let edited_now = !next
            .get(model)
            .zip(previous.get(model))
            .is_some_and(|(next, previous)| price_values_equal(next, previous));
        if entry.is_object() && edited_now {
            schedule::validate_entry(model, entry)?;
        }
    }
    let prices_changed = !price_values_equal(&previous_rates, &price_rate_snapshot(&next));
    let bytes = if overrides.is_empty() {
        None
    } else {
        Some(serde_json::to_vec_pretty(&overrides).map_err(|e| e.to_string())?)
    };
    if previous_recovery.pending {
        // An editor can resend 12.0 as 12 or reorder fields. Preserve the
        // intent's exact digest, but accept an unchanged effective table.
        if !price_values_equal(&next, &merge_discovered_prices(previous, &discovered)) {
            return Err("上次价格已经保存，但统计重算尚未完成；请先再次保存相同价格或重启应用重试，再修改价格。".into());
        }
        return Ok(price_save_result("价格已保存。", &previous_recovery));
    }
    let intent = if prices_changed {
        Some(repricing::prepare(app.app_data_dir(), bytes.as_deref())?)
    } else {
        None
    };
    if let Err(error) = store_price_overrides(app.app_data_dir(), &overrides) {
        if !intent
            .as_ref()
            .is_some_and(|i| repricing::matches_current(app.app_data_dir(), i).unwrap_or(false))
        {
            let _ = repricing::recover(app);
            return Err(error);
        }
        // Rename may have succeeded before a durability confirmation failed.
        let mut recovery = repricing::recover(app);
        recovery.warning = Some(format!(
            "价格文件已更新，但持久化确认失败；请检查磁盘状态。{}",
            recovery.warning.unwrap_or_default()
        ));
        return Ok(price_save_result("价格文件已更新。", &recovery));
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
    Ok(price_save_result(
        if overrides.is_empty() {
            "Using bundled default prices."
        } else {
            "Saved price overrides."
        },
        &recovery,
    ))
}

fn price_save_result(message: &str, recovery: &repricing::Recovery) -> Value {
    json!({"saved":true,"message":if recovery.repriced>0 {format!("{} 已标记 {} 条估算记录重新计价。",message,recovery.repriced)} else {message.to_string()},
        "repriced":recovery.repriced,"repricing_pending":recovery.pending,"warning":recovery.warning})
}

pub fn reset_prices_impl(app: &AppContext) -> Result<Value, String> {
    let _guard = lock_price_overrides();
    let previous_recovery = repricing::recover(app);
    let discovered = load_discovered_model_prices(app);
    let (previous, read) = load_saved_prices_locked(app);
    if read.migration_postponed {
        return Err(PRICE_RESET_WAITS_FOR_BACKUP.to_string());
    }
    let previous_rates = price_rate_snapshot(&merge_discovered_prices(previous, &discovered));
    let prices = merge_discovered_prices(feed::effective_defaults(app.app_data_dir()), &discovered);
    if previous_recovery.pending {
        if repricing::file_digest(app.app_data_dir())?.is_some() {
            return Err("上次价格已经保存，但统计重算尚未完成；请先再次保存相同价格或重启应用重试，再恢复默认。".into());
        }
        let mut result = price_save_result("已恢复默认价格。", &previous_recovery);
        result["prices"] = prices;
        return Ok(result);
    }
    let changed = !price_values_equal(&previous_rates, &price_rate_snapshot(&prices));
    let intent = if changed {
        Some(repricing::prepare(app.app_data_dir(), None)?)
    } else {
        None
    };
    if let Err(error) = remove_price_overrides(app.app_data_dir()) {
        if !intent
            .as_ref()
            .is_some_and(|i| repricing::matches_current(app.app_data_dir(), i).unwrap_or(false))
        {
            let _ = repricing::recover(app);
            return Err(error);
        }
        let mut recovery = repricing::recover(app);
        recovery.warning = Some(format!(
            "默认价格已恢复，但持久化确认失败；请检查磁盘状态。{}",
            recovery.warning.unwrap_or_default()
        ));
        let mut result = price_save_result("已恢复默认价格。", &recovery);
        result["prices"] = prices;
        return Ok(result);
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
    let mut result = price_save_result("已恢复默认价格。", &recovery);
    result["prices"] = prices;
    Ok(result)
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
