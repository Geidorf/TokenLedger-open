//! 扫描器测试的分片容器。
//!
//! 原 `scanner/tests.rs` 有 3,898 行、把九个工具的用例塞在一个文件里：改 codex 的解析规则时，
//! 要在深研 gui、reasonix、antigravity 的用例之间翻页找上下文。这里按被测工具切开，
//! 共享导入只保留在 `mod.rs`，各分片经 `use super::*;` 取得。

use super::checkpoints::*;
use super::claude::*;
use super::codex::*;
use super::helpers::*;
use super::other_tools::*;
use super::reasonix::*;
use super::runner::*;
use super::test_support::temp_root;
use super::types::*;
use chrono::{Local, TimeZone};
use rusqlite::{Connection, OpenFlags, Result};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use walkdir::WalkDir;

mod antigravity;
mod catalog;
mod claude;
mod codex;
mod cumulative;
mod deepseekgui;
mod model_discovery;
mod reasonix;
mod scale_gate;
mod singleflight;
mod timestamp;

#[test]
fn scan_lock_excludes_another_holder_until_released() {
    let dir = std::env::temp_dir().join(format!("tokenledger_scan_lock_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("tokenboard.db");
    let held = lock_scan_across_processes(&db_path).expect("first holder gets the lock");
    // 另开一个句柄，相当于另一个进程：持有期间拿不到。
    let other = fs::OpenOptions::new()
        .write(true)
        .open(db_path.with_extension("scan.lock"))
        .unwrap();
    assert!(other.try_lock().is_err());
    drop(held);
    assert!(other.try_lock().is_ok());
    let _ = fs::remove_dir_all(&dir);
}
