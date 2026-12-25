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
//! 3. **原子写**：写临时文件 + 原子替换，崩溃时要么旧内容要么新内容。机密用
//!    [`atomic_write_private`]（`0600`、拒绝链接）；含用量或地址的状态文件、放在用户自选目录里的
//!    文件用 [`write_atomic_private`]；只有公开内容的缓存与价目用 [`write_atomic`]。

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

/// 打开只追加的日志，只有当前用户可读写；原来权限更宽的旧文件，打开一次就收紧。
pub(crate) fn open_append_private(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if file.metadata()?.permissions().mode() & 0o077 != 0 {
            file.set_permissions(fs::Permissions::from_mode(0o600))?;
        }
    }
    Ok(file)
}

/// 在 `target` 同目录新建一个名字唯一的临时文件；撞名（别的进程留下的）换个序号重试。
fn create_sibling_temp(
    target: &Path,
    create: impl Fn(&Path) -> io::Result<File>,
) -> io::Result<(PathBuf, File)> {
    let name = target
        .file_name()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    for _ in 0..8 {
        let counter = ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let mut temp_name = std::ffi::OsString::from(".");
        temp_name.push(name);
        temp_name.push(format!(".tmp.{}.{counter}", std::process::id()));
        let temp = target.with_file_name(temp_name);
        match create(&temp) {
            Ok(file) => return Ok((temp, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// 原子写一个不含用量与地址的**普通**文件：权限按 umask，失败时旧文件原样保留、临时文件删掉。
/// 目录须已存在。
///
/// 临时文件名唯一：固定名字会让两个同时进行的写互相截断，还会让只差扩展名的两个文件抢同一个
/// 临时文件。
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    write_through_sibling(path, bytes, |temp| {
        OpenOptions::new().write(true).create_new(true).open(temp)
    })
}

/// 同 [`write_atomic`]，但文件只有当前用户可读写；原来权限更宽的旧文件，写一次就收紧。用于含用量
/// 或地址的状态文件，以及放在用户自选目录里的机密文件：别人能写的目录里，事先埋好的同名路径（比如
/// 符号链接）也绝不会被打开。
pub(crate) fn write_atomic_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    write_through_sibling(path, bytes, create_private_temp_file)
}

fn write_through_sibling(
    path: &Path,
    bytes: &[u8],
    create: impl Fn(&Path) -> io::Result<File>,
) -> io::Result<()> {
    let (temp, mut file) = create_sibling_temp(path, create)?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    // Windows 不能改名一个还开着的文件。
    drop(file);
    let result = written.and_then(|()| rename_over(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

pub(crate) fn atomic_write_private(
    app_data_dir: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<(), SnapshotFailure> {
    let (target, _root) = secure_snapshot_path(app_data_dir, file_name, true)?;
    if let Ok(metadata) = fs::symlink_metadata(&target) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(SnapshotFailure::Invalid);
        }
    }

    let (temp, mut file) = create_sibling_temp(&target, create_private_temp_file)
        .map_err(|_| SnapshotFailure::Invalid)?;
    let result = (|| {
        file.write_all(bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| SnapshotFailure::Invalid)?;
        drop(file);
        atomic_replace(&temp, &target)?;
        #[cfg(unix)]
        File::open(&_root)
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
    secure_snapshot_path(dir, file, false).map_err(|_| {
        msg!(
            "无法定位私有应用数据。",
            "Could not locate the private app data."
        )
    })
}

pub(crate) fn replace_private_app_data_file(source: &Path, target: &Path) -> Result<(), String> {
    atomic_replace(source, target).map_err(|_| {
        msg!(
            "无法发布私有应用数据。",
            "Could not publish the private app data."
        )
    })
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

/// 改名覆盖 `target`。
///
/// Windows 上 `fs::rename` 先走 POSIX 语义的改名，目标正被别人打开着读也能换；旧系统与部分
/// 文件系统没有这种改名，会在读者还没关文件时被拒绝，所以短暂重试几次（合计约 15 毫秒）。
#[cfg(not(windows))]
fn rename_over(source: &Path, target: &Path) -> io::Result<()> {
    fs::rename(source, target)
}

#[cfg(windows)]
fn rename_over(source: &Path, target: &Path) -> io::Result<()> {
    retry_briefly(|| fs::rename(source, target))
}

#[cfg(any(windows, test))]
fn retry_briefly(mut attempt: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    for wait_millis in [1, 2, 4, 8] {
        if attempt().is_ok() {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(wait_millis));
    }
    attempt()
}

#[cfg(not(windows))]
pub(crate) fn atomic_replace(source: &Path, target: &Path) -> Result<(), SnapshotFailure> {
    rename_over(source, target).map_err(|_| SnapshotFailure::Invalid)
}

/// 先用带 `WRITE_THROUGH` 的 `MoveFileExW`：返回时改名已经落盘。但只要有人正打开目标文件，
/// 它就直接拒绝，用户看到的是「设置没保存」，告警状态则悄悄丢掉这次更新。这时退到
/// [`rename_over`]：宁可少一次落盘保证，也不丢这次写入。
#[cfg(windows)]
pub(crate) fn atomic_replace(
    source_path: &Path,
    target_path: &Path,
) -> Result<(), SnapshotFailure> {
    use std::os::windows::ffi::OsStrExt;

    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }

    let source = source_path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let target = target_path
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
    if replaced != 0 {
        return Ok(());
    }
    rename_over(source_path, target_path).map_err(|_| SnapshotFailure::Invalid)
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

/// 把 `path` 放宽成人人可读，再执行 `rewrite`，核对写完只剩当前用户可读写。
/// Windows 没有这组权限位，只确认写得进去。
#[cfg(test)]
pub(crate) fn assert_rewrite_is_owner_only(path: &Path, rewrite: impl FnOnce()) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        fs::set_permissions(path, fs::Permissions::from_mode(0o644)).unwrap();
        rewrite();
        let mode = fs::metadata(path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600, "{}", path.display());
    }
    #[cfg(not(unix))]
    {
        rewrite();
        assert!(path.is_file());
    }
}

#[cfg(test)]
mod write_atomic_tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tokenledger-write-atomic-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn overlapping_writers_never_leave_a_mixed_file() {
        let dir = temp_dir("overlap");
        // 两个文件只差扩展名：旧写法共用同一个 `.tmp`。
        let paths = [dir.join("shared-v1.jsonl"), dir.join("shared-v1.json")];
        std::thread::scope(|scope| {
            for writer in 0..4_u8 {
                let path = &paths[usize::from(writer % 2)];
                scope.spawn(move || {
                    for _ in 0..20 {
                        write_atomic(path, &vec![b'a' + writer; 64 * 1024]).unwrap();
                    }
                });
            }
        });
        for (index, path) in paths.iter().enumerate() {
            let body = fs::read(path).unwrap();
            assert_eq!(body.len(), 64 * 1024);
            assert!(body.iter().all(|byte| *byte == body[0]));
            assert_eq!(usize::from(body[0] - b'a') % 2, index);
        }
        assert_eq!(names(&dir), ["shared-v1.json", "shared-v1.jsonl"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_replace_keeps_the_old_entry_and_removes_the_temp() {
        let dir = temp_dir("failure");
        // 目标是非空目录，改名必然失败，而临时文件已经写好。
        let target = dir.join("state.json");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("old"), b"old").unwrap();
        assert!(write_atomic(&target, b"new").is_err());
        assert_eq!(fs::read(target.join("old")).unwrap(), b"old");
        assert_eq!(names(&dir), ["state.json"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_interrupted_write_never_reaches_the_target() {
        let dir = temp_dir("interrupted");
        // 临时文件建好了却写不进去：只读句柄拒绝写入，等同于写到一半磁盘已满。
        let refuse_writes = |temp: &Path| {
            File::create(temp)?;
            File::open(temp)
        };
        let kept = dir.join("kept.json");
        fs::write(&kept, b"old").unwrap();
        assert!(write_through_sibling(&kept, b"new", refuse_writes).is_err());
        assert_eq!(fs::read(&kept).unwrap(), b"old");
        assert!(write_through_sibling(&dir.join("absent.json"), b"new", refuse_writes).is_err());
        assert_eq!(names(&dir), ["kept.json"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn the_mode_follows_the_umask() {
        use std::os::unix::fs::PermissionsExt;

        let dir = temp_dir("mode");
        let path = dir.join("state.json");
        write_atomic(&path, b"{}").unwrap();
        let plain = dir.join("plain");
        fs::write(&plain, b"").unwrap();
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&path), mode(&plain));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_refused_replace_is_retried_and_the_last_error_is_kept() {
        let calls = std::cell::Cell::new(0);
        let refuse_until = |success_at: usize| {
            calls.set(0);
            retry_briefly(|| {
                calls.set(calls.get() + 1);
                if calls.get() == success_at {
                    Ok(())
                } else {
                    Err(io::ErrorKind::PermissionDenied.into())
                }
            })
        };
        assert!(refuse_until(1).is_ok());
        assert_eq!(calls.get(), 1);
        assert!(refuse_until(5).is_ok());
        assert_eq!(calls.get(), 5);
        assert_eq!(
            refuse_until(6).unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
        assert_eq!(calls.get(), 5);
    }

    /// 别的进程正开着设置文件读，保存也必须成功；读者手里的旧内容不受影响。
    /// 这条在 Windows 上才有意义：那里 `MoveFileExW` 会直接拒绝。
    #[test]
    fn an_open_reader_never_loses_a_private_or_plain_write() {
        let dir = temp_dir("open-reader");
        for private in [true, false] {
            let path = dir.join("settings.json");
            fs::write(&path, b"old").unwrap();
            let mut reader = File::open(&path).unwrap();
            if private {
                atomic_write_private(&dir, "settings.json", b"new").unwrap();
            } else {
                write_atomic(&path, b"new").unwrap();
            }
            assert_eq!(fs::read(&path).unwrap(), b"new");
            let mut held = Vec::new();
            reader.read_to_end(&mut held).unwrap();
            assert_eq!(held, b"old");
        }
        assert_eq!(names(&dir), ["settings.json"]);
        let _ = fs::remove_dir_all(&dir);
    }
}
