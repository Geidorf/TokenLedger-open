//! 跨进程互斥锁：以 SQLite `BEGIN EXCLUSIVE` 为互斥体，保护同一目录下的状态文件。
//!
//! 本仓库有三处状态文件会被多个进程或同一进程的多条路径同时改写（设置、
//! 云端清除待办、本机停止标记），它们各写了一份几乎相同的 60 行加锁流程：
//! 建目录 → 以 `0o600` 打开锁文件 → 拒绝符号链接与非普通文件 → 拒绝硬链接 →
//! 用 2 秒 `busy_timeout` 起 `BEGIN EXCLUSIVE` → 执行动作 → `COMMIT`（失败则 `ROLLBACK`）。
//!
//! 这段流程的价值全在细节上：缺一条符号链接检查，锁文件就可能被指向别处；
//! 少了 `nlink() != 1` 判断，硬链接会让两个进程以为各自持锁。三份拷贝意味着
//! 任何一处加固都要改三遍，迟早漏一处——而漏掉的那一处不会报错，只会偶尔丢数据。
//!
//! 差异只有四件事：锁文件名、超时、锁表名、以及对外暴露的错误文案（它们会出现在
//! UI 与测试断言里，必须逐字保留）。这些由 [`CrossProcessLockSpec`] 表达。

use std::fs::{self, OpenOptions};
use std::time::Duration;

use rusqlite::Connection;

use crate::app_paths::AppContext;

/// 一把跨进程锁的差异部分。
pub(crate) struct CrossProcessLockSpec<'a> {
    /// 锁文件（SQLite 库）文件名，落在 `AppContext::app_data_dir()` 下。
    pub file_name: &'a str,
    /// 锁表名。每把锁用独立的表名，便于排查「谁持有」。
    pub table: &'a str,
    /// 等锁超时（毫秒）。等不到就返回 `acquire_error`，由调用方决定如何降级。
    pub timeout_millis: u64,
    /// 加锁失败的错误文案（逐字保留，已经成为对外契约）。
    pub acquire_error: &'a str,
    /// 释放失败（`COMMIT` 失败）的错误文案。
    pub release_error: &'a str,
}

impl CrossProcessLockSpec<'_> {
    fn table_ddl(&self) -> String {
        format!(
            "BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS {} (id INTEGER PRIMARY KEY);",
            self.table
        )
    }
}

/// 持锁执行 `action`：动作返回 `Ok` 则 `COMMIT`，返回 `Err` 则 `ROLLBACK` 并原样上抛。
///
/// 调用方必须在 `action` 里只做本地文件读写，不得在事务打开期间发起网络请求——
/// 锁的超时只有 2 秒，一个慢请求会把其它进程一起堵住。
pub(crate) fn with_cross_process_lock<T>(
    app: &AppContext,
    spec: CrossProcessLockSpec<'_>,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let acquire_error = || spec.acquire_error.to_string();

    fs::create_dir_all(app.app_data_dir()).map_err(|_| acquire_error())?;
    let lock_path = app.app_data_dir().join(spec.file_name);
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    drop(options.open(&lock_path).map_err(|_| acquire_error())?);

    let metadata = fs::symlink_metadata(&lock_path).map_err(|_| acquire_error())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(acquire_error());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        if metadata.nlink() != 1 {
            return Err(acquire_error());
        }
        fs::set_permissions(&lock_path, fs::Permissions::from_mode(0o600))
            .map_err(|_| acquire_error())?;
    }

    let connection = Connection::open(&lock_path).map_err(|_| acquire_error())?;
    connection
        .busy_timeout(Duration::from_millis(spec.timeout_millis))
        .map_err(|_| acquire_error())?;
    connection
        .execute_batch(&spec.table_ddl())
        .map_err(|_| acquire_error())?;

    match action() {
        Ok(value) => {
            connection
                .execute_batch("COMMIT")
                .map_err(|_| spec.release_error.to_string())?;
            Ok(value)
        }
        Err(error) => {
            let _ = connection.execute_batch("ROLLBACK");
            Err(error)
        }
    }
}
