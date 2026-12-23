//! 计价：内置价格表、用户改价、历史迁移、按记录时间取价。
//!
//! 只回答「这条记录值多少钱」与「价格表现在是什么」，不读账本口径、不认识云端。
//! - `rates`：匹配模型与估算费用，所有金额的唯一来源；
//! - `overrides` / `legacy` / `migration`：用户改价的存储，以及旧版整表怎么瘦成改动；
//! - `feed`：联网价格表；`schedule`：历史价与分档；`repricing`：改价后哪些旧记录要重算；
//! - `editor`：设置页价格表的读写入口。

mod editor;
pub(crate) mod feed;
mod legacy;
mod migration;
mod overrides;
mod rates;
pub(crate) mod repricing;
pub(crate) mod schedule;

pub(crate) use editor::*;
use legacy::*;
pub(crate) use migration::*;
use overrides::*;
pub(crate) use rates::*;

#[cfg(test)]
#[path = "tests/estimate_cost_tests.rs"]
mod estimate_cost_tests;
#[cfg(test)]
#[path = "tests/price_override_dry_run.rs"]
mod price_override_dry_run;
#[cfg(test)]
#[path = "tests/price_override_tests.rs"]
mod price_override_tests;
