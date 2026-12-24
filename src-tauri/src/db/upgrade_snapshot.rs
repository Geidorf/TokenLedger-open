//! 账本 schema 升级前的自动快照。
//!
//! 升级链里有会删行的历史步骤（v2、v10、v12），源日志被上游工具清理后，
//! 这些行无法重建。所以任何 `user_version` 变化之前，先在数据库同目录留一份
//! `<库名>.v<旧版本>.bak`，保留最近 [`KEEP_SNAPSHOTS`] 份。
//!
//! - 用 `VACUUM INTO` 复制：读到的是一个一致的事务快照，WAL 里尚未回写主文件
//!   的页也在内，不直接拷文件。
//! - 全新的库（`user_version = 0` 且没有任何表）不留快照。
//! - 失败即停（fail closed）：快照没落盘，调用方不得继续升级。
//! - 同一旧版本已有快照时沿用它、不覆盖：升级中途退出后重试，库可能已被
//!   改了一半而版本号还没推进，这时最早那份才是真正的「升级前」。

use rusqlite::{Connection, ErrorCode, OpenFlags, Result};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// 保留的快照份数；更旧的在新快照落盘后清理。
pub(super) const KEEP_SNAPSHOTS: usize = 2;

/// 另一个进程恰好在复制期间推进了版本号时，重新取快照的次数上限。
const MAX_ATTEMPTS: usize = 3;

/// 进程中途退出留下的临时文件，超过这个时间才清理，避免删掉别的进程正在写的。
const STALE_TEMP_AGE: Duration = Duration::from_secs(60 * 60);

#[derive(Debug)]
struct SnapshotError(String);

impl std::fmt::Display for SnapshotError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SnapshotError {}

/// 升级入口在改动任何表之前调用。`Ok(None)` 表示不需要快照（新库，或版本已是
/// 最新/更高）；`Ok(Some(path))` 是本次升级对应的快照。
pub(super) fn snapshot_before_upgrade(
    conn: &Connection,
    db_path: &Path,
    target_version: i64,
) -> Result<Option<PathBuf>> {
    for _ in 0..MAX_ATTEMPTS {
        let version = user_version(conn)?;
        if version >= target_version || (version == 0 && !has_any_table(conn)?) {
            return Ok(None);
        }
        let Some(target) = snapshot_path(db_path, version) else {
            return Err(failure(version, "账本路径没有文件名"));
        };
        if target.is_file() {
            log::info!("schema upgrade: reusing the existing pre-upgrade snapshot for v{version}");
            prune(db_path, &target);
            return Ok(Some(target));
        }
        remove_stale_temps(db_path);
        let temp = temp_path(&target);
        let copied = copy_into(conn, &temp, version);
        match copied {
            Ok(true) => {
                if let Err(error) = fs::rename(&temp, &target) {
                    let _ = fs::remove_file(&temp);
                    return Err(io_failure(version, conn, &error));
                }
                sync_parent(&target);
                log::info!("schema upgrade: saved a pre-upgrade snapshot of schema v{version}");
                prune(db_path, &target);
                return Ok(Some(target));
            }
            // 复制到的已经不是 `version`：别的进程刚推进了版本，重读再来。
            Ok(false) => {
                let _ = fs::remove_file(&temp);
            }
            Err(error) => {
                let _ = fs::remove_file(&temp);
                return Err(error);
            }
        }
    }
    Err(failure(
        user_version(conn)?,
        "账本正在被另一个进程升级，请稍后重新启动",
    ))
}

/// 把当前库复制到 `temp`；返回复制出的库是否仍是 `version`。
fn copy_into(conn: &Connection, temp: &Path, version: i64) -> Result<bool> {
    // 先建好只有当前用户可读写的空文件；VACUUM INTO 接受空文件。
    let file = crate::private_app_data::create_private_temp_file(temp)
        .map_err(|error| io_failure(version, conn, &error))?;
    drop(file);
    conn.execute("VACUUM INTO ?1", [temp.to_string_lossy().as_ref()])
        .map_err(|error| sqlite_failure(version, conn, error))?;
    // VACUUM INTO 不保证目标已落盘；改名前刷一次，断电后不会留下半份「快照」。
    fs::File::open(temp)
        .and_then(|file| file.sync_all())
        .map_err(|error| io_failure(version, conn, &error))?;
    let copy = Connection::open_with_flags(temp, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| sqlite_failure(version, conn, error))?;
    let copied_version =
        user_version(&copy).map_err(|error| sqlite_failure(version, conn, error))?;
    Ok(copied_version == version)
}

fn user_version(conn: &Connection) -> Result<i64> {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
}

fn has_any_table(conn: &Connection) -> Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table')",
        [],
        |row| row.get(0),
    )
}

fn file_stem(db_path: &Path) -> Option<String> {
    Some(db_path.file_stem()?.to_string_lossy().into_owned())
}

/// `<库名>.v<旧版本>.bak`，与数据库同目录。
pub(super) fn snapshot_path(db_path: &Path, version: i64) -> Option<PathBuf> {
    Some(db_path.with_file_name(format!("{}.v{version}.bak", file_stem(db_path)?)))
}

/// 每次复制一个新名字（进程号 + 进程内序号）：同一进程里两个线程同时初始化也不会抢同一个文件。
fn temp_path(target: &Path) -> PathBuf {
    static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let sequence = SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".tmp-{}-{sequence}", std::process::id()));
    target.with_file_name(name)
}

/// 文件名是 `<库名>.v<数字>.bak` 时返回其中的版本号。
fn snapshot_version(stem: &str, file_name: &str) -> Option<i64> {
    let digits = file_name
        .strip_prefix(stem)?
        .strip_prefix(".v")?
        .strip_suffix(".bak")?;
    if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// 同目录下现有的升级快照，最新的在前（按修改时间，其次按版本号）。
pub(super) fn existing_snapshots(db_path: &Path) -> Vec<PathBuf> {
    let (Some(dir), Some(stem)) = (db_path.parent(), file_stem(db_path)) else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<(SystemTime, i64, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let version = snapshot_version(&stem, &entry.file_name().to_string_lossy())?;
            let metadata = entry.metadata().ok()?;
            if !metadata.is_file() {
                return None;
            }
            let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            Some((modified, version, entry.path()))
        })
        .collect();
    found.sort_by_key(|entry| std::cmp::Reverse((entry.0, entry.1)));
    found.into_iter().map(|(_, _, path)| path).collect()
}

/// 只留最近 [`KEEP_SNAPSHOTS`] 份；`current` 是本次升级对应的那份，永远保留。
fn prune(db_path: &Path, current: &Path) {
    let mut kept = 1;
    for path in existing_snapshots(db_path) {
        if path == current {
            continue;
        }
        if kept < KEEP_SNAPSHOTS {
            kept += 1;
        } else if let Err(error) = fs::remove_file(&path) {
            // 清理失败不影响升级：快照已经在了，多留一份只是多占空间。
            log::warn!(
                "schema upgrade: could not remove an old snapshot: {}",
                error.kind()
            );
        }
    }
}

fn remove_stale_temps(db_path: &Path) {
    let (Some(dir), Some(stem)) = (db_path.parent(), file_stem(db_path)) else {
        return;
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_temp = name
            .rsplit_once(".tmp-")
            .is_some_and(|(snapshot, _)| snapshot_version(&stem, snapshot).is_some());
        let is_stale = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age >= STALE_TEMP_AGE);
        if is_temp && is_stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[cfg(unix)]
fn sync_parent(path: &Path) {
    if let Some(dir) = path.parent() {
        if let Ok(dir) = fs::File::open(dir) {
            let _ = dir.sync_all();
        }
    }
}

#[cfg(not(unix))]
fn sync_parent(_path: &Path) {}

/// 快照大约要占的字节数（页数 × 页大小），只用于报错文字。
fn required_bytes(conn: &Connection) -> Option<u64> {
    let pages: u64 = conn
        .query_row("PRAGMA page_count", [], |row| row.get(0))
        .ok()?;
    let page_size: u64 = conn
        .query_row("PRAGMA page_size", [], |row| row.get(0))
        .ok()?;
    pages.checked_mul(page_size)
}

fn disk_full_reason(conn: &Connection) -> String {
    match required_bytes(conn) {
        Some(bytes) => format!(
            "磁盘空间不足，快照约需 {} MB 可用空间，请清理磁盘后重新启动",
            bytes.div_ceil(1024 * 1024).max(1)
        ),
        None => "磁盘空间不足，请清理磁盘后重新启动".to_string(),
    }
}

/// 报错只带版本号和快照文件名，不带完整路径或底层报错原文（里面可能有路径）。
fn failure(version: i64, reason: &str) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(SnapshotError(format!(
        "升级账本前保存快照失败，已停止升级，账本未改动：{reason}（快照文件 *.v{version}.bak，位于账本同目录）"
    ))))
}

fn sqlite_failure(version: i64, conn: &Connection, error: rusqlite::Error) -> rusqlite::Error {
    match error.sqlite_error_code() {
        // 账本本身损坏时原样上报，启动流程靠这个错误码安排修复。
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => error,
        Some(ErrorCode::DiskFull) => failure(version, &disk_full_reason(conn)),
        Some(code) => failure(version, &format!("数据库报错（{code:?}）")),
        None => failure(version, "无法读取刚写出的快照"),
    }
}

fn io_failure(version: i64, conn: &Connection, error: &std::io::Error) -> rusqlite::Error {
    match error.kind() {
        std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded => {
            failure(version, &disk_full_reason(conn))
        }
        std::io::ErrorKind::PermissionDenied => failure(version, "没有写入账本所在目录的权限"),
        kind => failure(version, &format!("文件系统报错（{kind}）")),
    }
}

#[cfg(test)]
pub(super) fn disk_full_message_for_test(conn: &Connection) -> String {
    sqlite_failure(
        7,
        conn,
        rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
            Some("database or disk is full: /private/path".to_string()),
        ),
    )
    .to_string()
}
