//! `wallpaper` 的测试分片。
//!
//! 拆分按 ADR-ARCH-051 的判据：测试占文件一半以上即外迁。这里同时遵循 ADR-ARCH-033/046——
//! 分片里的 `include_str!` 路径要多一层 `../`，且搬完必须跑 `test:frontend` 与
//! `cargo check --examples`（本模块被 example 以 `#[path]` 复用）。

use super::*;

mod fetch_stats;
mod tool_chart_slots;
mod tool_display_name;
