//! 私有 app data 文件：路径安全策略、有界读取、原子写、删除。
//!
//! 这些原语此前住在 `quota/mod.rs`——归属错位：「应用私有数据目录里怎么安全地读写一个文件」
//! 与额度没有任何关系，只是第一个需要它的模块恰好是额度。它们被账本导出、自动备份、设置、
//! 网关凭据等十余个模块使用。
//!
//! 这里集中三件事：
//!
//! 1. **路径安全**：只认 `app_data_dir` 下的普通文件；符号链接、硬链接（`nlink > 1`）、
//!    读前读后身份不一致（`same_object_identity`）一律拒绝，防止被替换成指向别处的链接。
//! 2. **有界读取**：超过上限按「读不到」处理，绝不做截断后解析——半个 JSON 比没有更危险。
//! 3. **原子写**：写临时文件 + 原子替换，崩溃时要么旧内容要么新内容。

use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

/// 原子写临时文件名的进程内序号：同一纳秒内多次写入也不会撞名。
pub(crate) static ATOMIC_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SnapshotFailure {
    Missing,
    Invalid,
}

pub(crate) fn secure_app_data_root(
    app_data_dir: &Path,
    create: bool,
) -> Result<PathBuf, SnapshotFailure> {
    if create {
        fs::create_dir_all(app_data_dir).map_err(|_| SnapshotFailure::Invalid)?;
    }
    let metadata = fs::symlink_metadata(app_data_dir).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            SnapshotFailure::Missing
        } else {
            SnapshotFailure::Invalid
        }
    })?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(SnapshotFailure::Invalid);
    }
    fs::canonicalize(app_data_dir).map_err(|_| SnapshotFailure::Invalid)
}

pub(crate) fn secure_snapshot_path(
    app_data_dir: &Path,
    file_name: &str,
    create_root: bool,
) -> Result<(PathBuf, PathBuf), SnapshotFailure> {
    if file_name.is_empty()
        || file_name.len() > 96
        || !file_name
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-_.".contains(character))
    {
        return Err(SnapshotFailure::Invalid);
    }
    let root = secure_app_data_root(app_data_dir, create_root)?;
    Ok((root.join(file_name), root))
}

pub(crate) fn read_bounded_private_file(
    app_data_dir: &Path,
    file_name: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, SnapshotFailure> {
    let (path, root) = secure_snapshot_path(app_data_dir, file_name, false)?;
    let before = fs::symlink_metadata(&path).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            SnapshotFailure::Missing
        } else {
            SnapshotFailure::Invalid
        }
    })?;
    if before.file_type().is_symlink() || !before.is_file() || before.len() > max_bytes as u64 {
        return Err(SnapshotFailure::Invalid);
    }
    let canonical = fs::canonicalize(&path).map_err(|_| SnapshotFailure::Invalid)?;
    if canonical.parent() != Some(root.as_path()) {
        return Err(SnapshotFailure::Invalid);
    }
    let mut file = File::open(&path).map_err(|_| SnapshotFailure::Invalid)?;
    let opened = file.metadata().map_err(|_| SnapshotFailure::Invalid)?;
    if !same_object_identity(&before, &opened) {
        return Err(SnapshotFailure::Invalid);
    }
    let mut bytes = Vec::with_capacity(opened.len() as usize);
    Read::by_ref(&mut file)
        .take((max_bytes + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| SnapshotFailure::Invalid)?;
    let after = file.metadata().map_err(|_| SnapshotFailure::Invalid)?;
    let path_after = fs::symlink_metadata(&path).map_err(|_| SnapshotFailure::Invalid)?;
    if bytes.len() > max_bytes
        || !same_object_identity(&opened, &after)
        || !same_object_identity(&after, &path_after)
    {
        return Err(SnapshotFailure::Invalid);
    }
    Ok(bytes)
}

/// 在给定路径上**新建**一个私有临时文件：`create_new` 保证不覆盖已有文件，`0o600` 保证从创建那一刻
/// 就只有当前用户可读写。
///
/// 这条不变量必须**从创建那一刻**成立——「先建再 chmod」中间有一个窗口，同机其他用户能读到内容。
/// 它此前在三处各写一遍（这里、`query_snapshot`、网关配置事务），而漏掉 `mode(0o600)` 不会有任何
/// 测试变红，且**只在 unix 上体现**。
pub(crate) fn create_private_temp_file(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

pub(crate) fn atomic_write_private(
    app_data_dir: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<(), SnapshotFailure> {
    let (target, root) = secure_snapshot_path(app_data_dir, file_name, true)?;
    if let Ok(metadata) = fs::symlink_metadata(&target) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(SnapshotFailure::Invalid);
        }
    }

    let mut temp = None;
    let mut file = None;
    for _ in 0..8 {
        let counter = ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let candidate = root.join(format!(
            ".{file_name}.tmp.{}.{}",
            std::process::id(),
            counter
        ));
        match create_private_temp_file(&candidate) {
            Ok(opened) => {
                temp = Some(candidate);
                file = Some(opened);
                break;
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(SnapshotFailure::Invalid),
        }
    }
    let temp = temp.ok_or(SnapshotFailure::Invalid)?;
    let result = (|| {
        let mut file = file.ok_or(SnapshotFailure::Invalid)?;
        file.write_all(bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| SnapshotFailure::Invalid)?;
        drop(file);
        atomic_replace(&temp, &target)?;
        #[cfg(unix)]
        File::open(&root)
            .and_then(|directory| directory.sync_all())
            .map_err(|_| SnapshotFailure::Invalid)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

pub(crate) fn write_private_app_data_file(
    app_data_dir: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<(), String> {
    atomic_write_private(app_data_dir, file_name, bytes)
        .map_err(|_| "Unable to save app settings safely.".to_string())
}

pub(crate) fn private_app_data_path(dir: &Path, file: &str) -> Result<(PathBuf, PathBuf), String> {
    secure_snapshot_path(dir, file, false).map_err(|_| "无法定位私有应用数据。".into())
}

pub(crate) fn replace_private_app_data_file(source: &Path, target: &Path) -> Result<(), String> {
    atomic_replace(source, target).map_err(|_| "无法发布私有应用数据。".into())
}

pub(crate) fn read_private_app_data_file(
    app_data_dir: &Path,
    file_name: &str,
    max_bytes: usize,
) -> Result<Option<Vec<u8>>, String> {
    match read_bounded_private_file(app_data_dir, file_name, max_bytes) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(SnapshotFailure::Missing) => Ok(None),
        Err(_) => Err("Unable to read private app data safely.".to_string()),
    }
}

pub(crate) fn remove_private_app_data_file(app_data_dir: &Path, file_name: &str) {
    remove_persisted_snapshot(app_data_dir, file_name);
}

/// Same removal, but reports failure instead of swallowing it.
///
/// Best-effort deletion is fine for caches that will simply be rebuilt. It is
/// not fine for a file that *gates* behaviour: the Keychain failure marker
/// suppresses every background read until it is deleted, so a silent failure
/// leaves the user pressing a retry button that can never work, with nothing
/// on screen to explain why.
pub(crate) fn remove_private_app_data_file_checked(
    app_data_dir: &Path,
    file_name: &str,
) -> Result<(), String> {
    let (path, _) = secure_snapshot_path(app_data_dir, file_name, false)
        .map_err(|_| "Unable to resolve private app data path safely.".to_string())?;
    match fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.is_file() || metadata.file_type().is_symlink() => {
            fs::remove_file(&path).map_err(|error| error.to_string())
        }
        // Nothing to remove is the desired end state, not a failure.
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(not(windows))]
pub(crate) fn atomic_replace(source: &Path, target: &Path) -> Result<(), SnapshotFailure> {
    fs::rename(source, target).map_err(|_| SnapshotFailure::Invalid)
}

#[cfg(windows)]
pub(crate) fn atomic_replace(source: &Path, target: &Path) -> Result<(), SnapshotFailure> {
    use std::os::windows::ffi::OsStrExt;

    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }

    let source = source
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let target = target
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let replaced = unsafe {
        MoveFileExW(
            source.as_ptr(),
            target.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    (replaced != 0)
        .then_some(())
        .ok_or(SnapshotFailure::Invalid)
}

pub(crate) fn remove_persisted_snapshot(app_data_dir: &Path, file_name: &str) {
    let Ok((path, _)) = secure_snapshot_path(app_data_dir, file_name, false) else {
        return;
    };
    if let Ok(metadata) = fs::symlink_metadata(&path) {
        if metadata.is_file() || metadata.file_type().is_symlink() {
            let _ = fs::remove_file(path);
        }
    }
}

pub(crate) fn same_object_identity(left: &Metadata, right: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        left.dev() == right.dev() && left.ino() == right.ino()
    }
    #[cfg(not(unix))]
    {
        left.file_type() == right.file_type()
            && left.len() == right.len()
            && left.modified().ok() == right.modified().ok()
    }
}

#[cfg(all(test, unix))]
mod permission_tests {
    use super::*;

    /// 临时文件必须**从创建那一刻**就是 0600——不是先建再 chmod（那之间有一个窗口，
    /// 同机其他用户能读到会话日志、统计快照或带 key 的网关配置）。
    ///
    /// 只在 unix 上能断言：Windows 没有这个权限位，而 CI 跑 Linux。
    #[test]
    fn private_temp_file_is_created_with_owner_only_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "tokenledger-private-temp-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        let path = dir.join("probe.tmp");

        let file = create_private_temp_file(&path).expect("create private temp file");
        drop(file);

        let mode = fs::metadata(&path).expect("stat").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "私有临时文件必须是 0600，实际 {mode:o}");

        // `create_new` 语义：同一个路径不能再建一次。
        assert!(
            create_private_temp_file(&path).is_err(),
            "create_new 不得覆盖已有文件"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
