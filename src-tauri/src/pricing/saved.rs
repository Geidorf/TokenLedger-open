//! 当前生效的价格表：内置或联网默认价 + 用户改动 + 自动发现的待核价型号。
//!
//! 读取时可能先跑一次旧文件迁移（`migration`）和未完成的重算（`repricing`），
//! 所以它在那两者之上；`rates` 只对给定的表做匹配与估算。

use std::collections::HashSet;
use std::fs;

use rusqlite::Connection;
use serde_json::{Map, Value};

use crate::app_paths::AppContext;
use crate::cache;
use crate::pricing::migration::read_price_overrides;
use crate::pricing::overrides::{
    apply_price_overrides, lock_price_overrides, PriceOverridesRead, PRICE_OVERRIDES_FILE,
};
use crate::pricing::rates::{merge_discovered_prices, DiscoveredModelPrice};
use crate::pricing::{feed, repricing};

pub(crate) fn load_prices(app: &AppContext) -> Value {
    let prices = load_saved_prices(app);
    let discovered = load_discovered_model_prices(app);
    merge_discovered_prices(prices, &discovered)
}

pub(crate) fn load_prices_read_only(app: &AppContext, conn: &Connection) -> Value {
    let defaults = feed::effective_defaults(app.app_data_dir());
    let prices = fs::read(app.app_data_dir().join(PRICE_OVERRIDES_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Map<String, Value>>(&bytes).ok())
        .map_or_else(
            || defaults.clone(),
            |overrides| apply_price_overrides(&defaults, &overrides),
        );
    merge_discovered_prices(prices, &discovered_model_prices_on(conn))
}

pub(crate) fn auto_discovered_price_keys(app: &AppContext) -> HashSet<String> {
    load_prices(app)
        .as_object()
        .into_iter()
        .flat_map(|prices| prices.iter())
        .filter(|(_, config)| {
            config.pointer("/_meta/status").and_then(Value::as_str) == Some("auto_discovered")
        })
        .map(|(model, _)| model.clone())
        .collect()
}

pub(super) fn load_saved_prices(app: &AppContext) -> Value {
    let (prices, read) = {
        let _guard = lock_price_overrides();
        let recovery = repricing::recover(app);
        if let Some(warning) = recovery.warning {
            log::warn!("{warning}");
        }
        load_saved_prices_locked(app)
    };
    if read.stale {
        // Stats cached with the prices from before the migration are stale
        // (review P3-3). Dropped outside the lock: stats code loads prices.
        cache::invalidate_all(&app.db_path());
    }
    prices
}

/// `load_saved_prices` for callers that already hold `PRICE_OVERRIDES_LOCK`.
/// Also says what the read found (`PriceOverridesRead`): after a migration
/// the caller drops cached stats once the lock is released.
pub(super) fn load_saved_prices_locked(app: &AppContext) -> (Value, PriceOverridesRead) {
    let defaults = feed::effective_defaults(app.app_data_dir());
    let (overrides, read) = read_price_overrides(app.app_data_dir(), &defaults);
    let prices = match overrides {
        Some(overrides) => apply_price_overrides(&defaults, &overrides),
        None => defaults,
    };
    (prices, read)
}

pub(super) fn load_discovered_model_prices(app: &AppContext) -> Vec<DiscoveredModelPrice> {
    let db_path = app.existing_db_path();
    if !db_path.exists() {
        return Vec::new();
    }
    let Ok(conn) = Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return Vec::new();
    };
    discovered_model_prices_on(&conn)
}

fn discovered_model_prices_on(conn: &Connection) -> Vec<DiscoveredModelPrice> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT model_key, MIN(model),
                GROUP_CONCAT(DISTINCT tool), MIN(first_seen_at), MAX(last_seen_at)
         FROM discovered_models
         GROUP BY model_key
         ORDER BY MIN(first_seen_at), model_key",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |row| {
        let tools: String = row.get(2)?;
        let mut tools = tools.split(',').map(str::to_string).collect::<Vec<_>>();
        tools.sort_unstable();
        Ok(DiscoveredModelPrice {
            model_key: row.get(0)?,
            model: row.get(1)?,
            tools,
            first_seen_at: row.get(3)?,
            last_seen_at: row.get(4)?,
        })
    }) else {
        return Vec::new();
    };

    rows.filter_map(Result::ok).collect()
}
