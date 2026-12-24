//! 「其他工具」的扫描器集合。
//!
//! 这个文件曾经是 1,838 行的**堆放场**：八个工具的扫描逻辑（OpenCode 系、Marvis、WorkBuddy、
//! QClaw、Hermes、Trae、ZCode、DeepSeek GUI）混在一起，名字就叫「其他」。想改其中任何一个
//! 工具的解析规则，都要在一堆别人的代码里找位置。
//!
//! 现在按工具切成独立文件，本文件只做两件事：
//!
//! 1. 声明子模块；
//! 2. 逐个写出外部要用的名字，保持 `scanner::other_tools::scan_*` 这些路径不变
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

pub(crate) use deepseekgui::{
    deepseekgui_threads_dir, scan_deepseekgui, DEEPSEEKGUI_CHECKPOINT_SOURCE_KIND,
};
pub(crate) use hermes::{hermes_state_db_path, scan_hermes};
pub(crate) use marvis::{scan_tencent_marvis, tencent_marvis_user_dir};
pub(crate) use opencode::{extract_model_from_settings_change, scan_opencode_like};
pub(crate) use qclaw::{qclaw_locations, scan_qclaw};
pub(crate) use trae::{scan_trae, trae_locations, TRAE_CHECKPOINT_SOURCE_KIND};
pub(crate) use workbuddy::{
    scan_workbuddy, workbuddy_locations, WORKBUDDY_PROJECT_CHECKPOINT_SOURCE_KIND,
};
pub(crate) use zcode::{scan_zcode, zcode_db_path};

#[cfg(test)]
pub(crate) use deepseekgui::scan_deepseekgui_dir;
#[cfg(test)]
pub(crate) use zcode::scan_zcode_db;
