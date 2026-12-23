//! 「其他工具」的扫描器集合。
//!
//! 这个文件曾经是 1,838 行的**堆放场**：八个工具的扫描逻辑（OpenCode 系、Marvis、WorkBuddy、
//! QClaw、Hermes、Trae、ZCode、DeepSeek GUI）混在一起，名字就叫「其他」。想改其中任何一个
//! 工具的解析规则，都要在一堆别人的代码里找位置。
//!
//! 现在按工具切成独立文件，本文件只做两件事：
//!
//! 1. 声明子模块；
//! 2. 把各子模块的 `pub(crate)` 项再导出，保持 `scanner::other_tools::scan_*` 这些既有路径不变
//!    （`runner`、`project_index`、模糊测试都按这些路径调用）。
//!
//! 新增一个工具：新建一个文件，在这里加一行 `mod` 与再导出，再到 `scanner/catalog.rs` 登记一行。

mod deepseekgui;
mod hermes;
mod marvis;
mod opencode;
mod qclaw;
mod trae;
mod workbuddy;
mod zcode;

pub(crate) use deepseekgui::*;
pub(crate) use hermes::*;
pub(crate) use marvis::*;
pub(crate) use opencode::*;
pub(crate) use qclaw::*;
pub(crate) use trae::*;
pub(crate) use workbuddy::*;
pub(crate) use zcode::*;
