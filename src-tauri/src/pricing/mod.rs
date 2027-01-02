//! 计价：内置价格表、用户改价、历史迁移、按记录时间取价。
//!
//! 只回答「这条记录值多少钱」与「价格表现在是什么」，不读账本口径、不认识云端。
//! - `rates`：匹配模型与估算费用，所有金额的唯一来源；
//! - `saved`：把默认价、用户改动与待核价型号合成当前生效的表；
//! - `overrides` / `legacy` / `migration`：用户改价的存储，以及旧版整表怎么瘦成改动；
//! - `feed`：联网价格表；`schedule`：历史价与分档；`off_peak`：空闲时段折扣；`repricing`：改价后哪些旧记录要重算；
//! - `effective_from`：新价从今天起还是连历史一起换；
//! - `editor`：设置页价格表的读写入口。

mod editor;
mod effective_from;
pub(crate) mod feed;
mod legacy;
mod migration;
mod off_peak;
mod overrides;
mod rates;
pub(crate) mod repricing;
mod saved;
pub(crate) mod schedule;

pub(crate) use editor::{
    get_price_migration_notice_impl, get_prices_impl, price_overrides_for_backup,
    reset_prices_impl, restore_price_overrides, save_prices_for_editor,
};
pub(crate) use effective_from::{EffectiveFrom, PriceDay};
pub(crate) use migration::{dismiss_price_migration_notice_impl, PriceMigrationNoticeView};
pub(crate) use rates::{
    estimate_cache_savings_parts, estimate_cost_at, estimate_cost_with_price,
    lookup_model_price_with_source, lookup_model_prices, prompt_tokens, CacheSavingsParts,
    PriceSource,
};
pub(crate) use saved::{auto_discovered_price_keys, load_prices, load_prices_read_only};

#[cfg(test)]
pub(crate) use editor::{install_test_price_feed, save_prices_impl};
#[cfg(test)]
pub(crate) use rates::{
    default_prices, estimate_cache_savings, estimate_cost, merge_discovered_prices,
    DiscoveredModelPrice,
};

#[cfg(test)]
#[path = "tests/effective_from_tests.rs"]
mod effective_from_tests;
#[cfg(test)]
#[path = "tests/effective_rates_shared_cases.rs"]
mod effective_rates_shared_cases;
#[cfg(test)]
#[path = "tests/estimate_cost_tests.rs"]
mod estimate_cost_tests;
#[cfg(test)]
#[path = "tests/price_override_dry_run.rs"]
mod price_override_dry_run;
#[cfg(test)]
#[path = "tests/price_override_tests.rs"]
mod price_override_tests;
