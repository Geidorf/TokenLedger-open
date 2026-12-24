//! `db` 的测试分片。
//!
//! `db.rs` 原有约 2,000 行内联测试（占全文 57%），按 ADR-ARCH-051 的判据外迁：
//! 测试占据文件一半以上时，「就地可读」的收益已被「找代码要滚动」的成本超过。
//! 各分片经 `use super::*;` 取得 `db` 的私有项。

use super::*;

mod antigravity_provenance_v16;
mod schema_upgrade;
mod storage;
mod upgrade_snapshot;
