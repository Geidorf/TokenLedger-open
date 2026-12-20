//! 扫描器测试共用的临时目录夹具。
//!
//! 十个扫描器测试模块各自写了一份 `fn temp_root()`：七份只用纳秒时间戳，两份（Kimi、Pi）
//! 因为并行跑时会撞同名目录，额外加了进程 id 与原子序号，`scanner/tests.rs` 又是另一种写法。
//! 三种写法做的是同一件事，而「撞名」这条教训只落在两个模块里——其它模块下次并行跑仍会偶发
//! 互相覆盖文件，表现为与本模块无关的断言失败。
//!
//! 这里统一采用加固版：纳秒时间戳 + 进程 id + 进程内原子序号。`label` 只用于让失败时的
//! 临时目录名可读（`tokenledger_<label>_test_<pid>_<nanos>_<seq>`）。

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// 每个用例独享的临时根目录，并发安全。
pub(super) fn temp_root(label: &str) -> PathBuf {
    static NEXT_TEMP_ROOT: AtomicU64 = AtomicU64::new(0);
    let now_nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let sequence = NEXT_TEMP_ROOT.fetch_add(1, Ordering::Relaxed);
    let root = std::env::temp_dir().join(format!(
        "tokenledger_{label}_test_{}_{}_{}",
        std::process::id(),
        now_nanos,
        sequence
    ));
    fs::create_dir_all(&root).unwrap();
    root
}

use std::fs;
