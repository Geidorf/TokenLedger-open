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
//!
//! # 同名文件什么时候可以沿用
//!
//! 升级中途退出后重试，库可能已被改了一半而版本号还没推进，这时最早那份才是真正的
//! 「升级前」，必须沿用、不能重取。但同目录里叫这个名字的文件不一定是它：可能是空文件、
//! 坏文件、别的版本的库，或者上一次（早已完成的）升级留下的另一份账本。所以沿用之前
//! 要逐项验证，全部成立才算：
//!
//! 1. 是普通文件（不跟随符号链接）；
//! 2. 旁边有它的**完成标记** `<快照名>.<SHA-256 前 16 位>.ok`，标记里的完整 SHA-256
//!    与文件内容一致、`from_version` 等于本次的旧版本；
//! 3. 标记的状态是 `in_progress`：快照落盘时写入，升级走到目标版本后改成 `completed`
//!    （见 [`finish_upgrade`]）。所以「版本还没推进、标记还在进行中」正是「本次升级
//!    中途退出后的重试」；已经 `completed` 的是以前某次升级的，不属于本次；
//! 4. 能作为 SQLite 打开、`PRAGMA quick_check` 通过、`user_version` 等于旧版本。
//!
//! 标记放在旁边而不写进库里：快照必须与升级前的账本一字不差，账本自己的 schema 也不为
//! 这件事增加任何表。用 `quick_check` 而不是 `integrity_check`：内容是否被改动已由
//! SHA-256 证明，`VACUUM INTO` 写出的库里表和索引都是重建的，`integrity_check` 多查的
//! 「索引与表是否一致」在这里没有新的出错来源，而它在大账本上要多花几倍启动时间。
//!
//! 任一项不成立：那个文件改名另存为 `<快照名>.kept-<时间>-<进程号>-<序号>`（不删除、
//! 不覆盖，之后也不自动清理），重新取一份。重新取不到就报错停止，这时那个文件还在原处。
//!
//! # 两个进程同时升级
//!
//! 复制出的临时库用硬链接发布到快照名：目标已存在时硬链接失败，不会像改名那样把先到的
//! 那份覆盖掉（后到的那份可能已经是改了一半的库）。输的一方丢掉自己的副本，回头验证并
//! 沿用先到的那份。标记先于快照发布、按内容摘要命名，所以别人看到快照时标记一定已经在了。
//! 不支持硬链接的文件系统（FAT、部分网络盘）退回「目标不存在才改名」，这时两个进程
//! 同时升级仍有极小的覆盖窗口。
//!
//! # 平台差异
//!
//! - Windows 上刷盘（`FlushFileBuffers`）要求句柄可写，所以用可写且不截断的方式重新
//!   打开临时库再 `sync_all`；只读句柄在 Windows 上会报没有权限。
//! - Windows 不能删除、改名或硬链接后再删一个还开着的文件：读回临时库的连接、算摘要的
//!   句柄都在发布之前关闭。
//! - 目录项落盘只在 unix 上做（打开目录 `fsync`）；Windows 没有等价的可移植做法，
//!   断电后可能丢掉刚发布的快照名，下次启动会重新取（那时库还没被改动）。
//! - 文件权限：unix 上临时库创建时就是 0600，硬链接沿用同一个 inode；Windows 上沿用
//!   账本目录（用户配置目录）的访问控制，不另设。

use rusqlite::{Connection, ErrorCode, OpenFlags, Result};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// 保留的快照份数；更旧的在新快照落盘后清理。
pub(super) const KEEP_SNAPSHOTS: usize = 2;

/// 另一个进程恰好在复制期间推进了版本号或抢先发布了快照时，重来的次数上限。
const MAX_ATTEMPTS: usize = 3;

/// 进程中途退出留下的临时文件，超过这个时间才清理，避免删掉别的进程正在写的。
const STALE_TEMP_AGE: Duration = Duration::from_secs(60 * 60);

/// 完成标记的格式版本。
const PROOF_FORMAT: i64 = 1;
/// 完成标记文件名里摘要的位数。
const PROOF_DIGEST_PREFIX: usize = 16;
/// 完成标记是一小段 JSON；超过这个大小的不是我们写的。
const MAX_PROOF_BYTES: u64 = 4096;
const STATE_IN_PROGRESS: &str = "in_progress";
const STATE_COMPLETED: &str = "completed";

#[derive(Debug)]
struct SnapshotError(String);

impl std::fmt::Display for SnapshotError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SnapshotError {}

/// 快照名上现在有什么。
enum Existing {
    Missing,
    /// 逐项验证通过：是本次升级早先留下的快照；附它的 SHA-256。
    Proven(String),
    /// 是个普通文件，但证明不了它是本次升级的快照；附原因（只进日志）。
    Unproven(&'static str),
}

/// 一次「复制并发布」的结果。
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Published {
    /// 本进程的副本成了快照。
    Yes,
    /// 快照名上已经有别人先发布的文件，本进程的副本已丢弃。
    LostRace,
    /// 复制到的已经不是预期版本：别的进程刚推进了版本。
    VersionMoved,
}

/// 升级入口在改动任何表之前调用。`Ok(None)` 表示不需要快照（新库，或版本已是
/// 最新/更高）；`Ok(Some(path))` 是本次升级对应的、验证过的快照。返回 `Err` 时
/// 调用方不得改动账本。
pub(super) fn snapshot_before_upgrade(
    conn: &Connection,
    db_path: &Path,
    target_version: i64,
) -> Result<Option<PathBuf>> {
    for _ in 0..MAX_ATTEMPTS {
        let version = user_version(conn)?;
        if version >= target_version || (version == 0 && !has_any_table(conn)?) {
            // 没有升级在进行：以前留下的「进行中」标记都已过期。
            complete_pending_proofs(db_path);
            return Ok(None);
        }
        let Some(target) = snapshot_path(db_path, version) else {
            return Err(failure(version, "账本路径没有文件名"));
        };
        let existing =
            inspect_existing(&target, version).map_err(|reason| failure(version, reason))?;
        if let Existing::Proven(digest) = &existing {
            log::info!("schema upgrade: reusing the verified pre-upgrade snapshot for v{version}");
            // 同时升级时输掉的副本留下的标记：快照名已被占住，它们不会再被用到。
            remove_other_proofs(&target, digest);
            prune(db_path, &target);
            return Ok(Some(target));
        }
        remove_stale_temps(db_path);
        let set_aside_first = match existing {
            Existing::Unproven(reason) => {
                log::warn!(
                    "schema upgrade: a file already has the snapshot name for v{version} but is not this upgrade's snapshot ({reason}); keeping it under another name and taking a new snapshot"
                );
                true
            }
            _ => false,
        };
        match copy_and_publish(conn, &target, version, set_aside_first)? {
            Published::Yes => {
                log::info!("schema upgrade: saved a pre-upgrade snapshot of schema v{version}");
                prune(db_path, &target);
                return Ok(Some(target));
            }
            // 回到开头：重读版本，或验证别人先发布的那份。
            Published::LostRace | Published::VersionMoved => {}
        }
    }
    Err(failure(
        user_version(conn)?,
        "账本正在被另一个进程升级，请稍后重新启动",
    ))
}

/// 升级走到目标版本之后调用：把本账本的「进行中」完成标记改成「已完成」。此后同名快照
/// 不再被当作「本次升级的快照」沿用。改不了只记日志：下次启动发现版本已是最新时会再改一次。
pub(super) fn finish_upgrade(conn: &Connection, db_path: &Path, target_version: i64) {
    if user_version(conn).is_ok_and(|version| version >= target_version) {
        complete_pending_proofs(db_path);
    }
}

/// 快照名上现有的东西能不能沿用。`Err` 是必须停下来的情况（不是普通文件、读不了目录项）。
fn inspect_existing(target: &Path, version: i64) -> std::result::Result<Existing, &'static str> {
    let metadata = match fs::symlink_metadata(target) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Existing::Missing),
        Err(_) => return Err("无法检查快照文件"),
    };
    if !metadata.is_file() {
        // 目录、符号链接等：不跟随、不挪动，交给用户处理。
        return Err("快照文件名被一个不是普通文件的条目占着，请移走后重新启动");
    }
    Ok(match prove(target, version) {
        Ok(digest) => Existing::Proven(digest),
        Err(reason) => Existing::Unproven(reason),
    })
}

/// 逐项验证 `target` 是本次（从 `version` 出发的）升级留下的快照，见模块说明。
fn prove(target: &Path, version: i64) -> std::result::Result<String, &'static str> {
    let digest = sha256_file(target).map_err(|_| "cannot read the file")?;
    let proof =
        read_proof(&proof_path(target, &digest)).ok_or("no completion marker for its content")?;
    if proof.format != PROOF_FORMAT || proof.sha256 != digest {
        return Err("the completion marker does not match its content");
    }
    if proof.from_version != version {
        return Err("the completion marker is for another schema version");
    }
    if proof.state != STATE_IN_PROGRESS {
        return Err("it belongs to an upgrade that already finished");
    }
    check_database(target, version)?;
    Ok(digest)
}

/// 能作为 SQLite 打开、结构完好、版本号对得上。
fn check_database(path: &Path, version: i64) -> std::result::Result<(), &'static str> {
    let copy = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| "it does not open as a database")?;
    let copied_version = user_version(&copy).map_err(|_| "it does not read as a database")?;
    if copied_version != version {
        return Err("its schema version is not the one being upgraded");
    }
    let verdict: String = copy
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|_| "its structure check could not run")?;
    if verdict != "ok" {
        return Err("its structure check failed");
    }
    Ok(())
}

/// 复制当前库并发布为 `target`。`set_aside_first`：`target` 上有一个证明不了归属的文件，
/// 副本取好之后、发布之前把它改名另存（副本取不到时它留在原处）。
fn copy_and_publish(
    conn: &Connection,
    target: &Path,
    version: i64,
    set_aside_first: bool,
) -> Result<Published> {
    let temp = temp_path(target);
    let outcome = (|| {
        let Some(digest) = copy_into(conn, &temp, version)? else {
            return Ok(Published::VersionMoved);
        };
        if set_aside_first {
            // 复制期间别的进程可能已经把那个文件另存、发布了自己的快照：再验一次，
            // 免得把一份有效的快照挪走。
            if prove(target, version).is_ok() {
                return Ok(Published::LostRace);
            }
            set_aside(target).map_err(|error| io_failure(version, conn, &error))?;
        }
        // 标记先落盘：别的进程看到快照时一定已经能验证它。
        write_proof(target, &digest, version, STATE_IN_PROGRESS)
            .map_err(|error| io_failure(version, conn, &error))?;
        match publish(&temp, target) {
            Ok(true) => {
                sync_parent(target);
                remove_other_proofs(target, &digest);
                Ok(Published::Yes)
            }
            Ok(false) => Ok(Published::LostRace),
            Err(error) => Err(io_failure(version, conn, &error)),
        }
    })();
    // 发布成功后临时名只是同一个文件的另一个名字；其余情况它是没用上的副本。
    let _ = fs::remove_file(&temp);
    outcome
}

/// 把 `temp` 发布成 `target`，绝不覆盖已有的文件。`Ok(false)`：`target` 已经存在。
fn publish(temp: &Path, target: &Path) -> io::Result<bool> {
    match fs::hard_link(temp, target) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        Err(link_error) => {
            // 文件系统不支持硬链接：目标不存在才改名（这条退路有极小的覆盖窗口，见模块说明）。
            match fs::symlink_metadata(target) {
                Ok(_) => Ok(false),
                Err(error) if error.kind() == io::ErrorKind::NotFound => fs::rename(temp, target)
                    .map(|()| true)
                    .map_err(|_| link_error),
                Err(_) => Err(link_error),
            }
        }
    }
}

/// 把证明不了归属的同名文件改名另存；不删除、不覆盖别的文件。
fn set_aside(target: &Path) -> io::Result<()> {
    static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seconds = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    for _ in 0..8 {
        let sequence = SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut name = target.file_name().unwrap_or_default().to_os_string();
        name.push(format!(".kept-{seconds}-{}-{sequence}", std::process::id()));
        let kept = target.with_file_name(name);
        if fs::symlink_metadata(&kept).is_ok() {
            continue;
        }
        return match fs::rename(target, &kept) {
            // 别的进程已经把它挪走了：目的达到。
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            other => other,
        };
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// 把当前库复制到 `temp` 并落盘；返回副本的 SHA-256，副本已经不是 `version` 时返回 `None`。
fn copy_into(conn: &Connection, temp: &Path, version: i64) -> Result<Option<String>> {
    #[cfg(test)]
    if FAIL_NEXT_COPY.with(|flag| flag.replace(false)) {
        return Err(failure(version, "测试注入的复制失败"));
    }
    // 先建好只有当前用户可读写的空文件；VACUUM INTO 接受空文件。
    let file = crate::private_app_data::create_private_temp_file(temp)
        .map_err(|error| io_failure(version, conn, &error))?;
    drop(file);
    conn.execute("VACUUM INTO ?1", [temp.to_string_lossy().as_ref()])
        .map_err(|error| sqlite_failure(version, conn, error))?;
    // VACUUM INTO 不保证目标已落盘；发布前刷一次，断电后不会留下半份「快照」。
    // 必须用可写句柄：Windows 的 FlushFileBuffers 拒绝只读句柄。不截断、不新建。
    fs::OpenOptions::new()
        .write(true)
        .open(temp)
        .and_then(|file| file.sync_all())
        .map_err(|error| io_failure(version, conn, &error))?;
    {
        // 连接在这个块结束时关闭：Windows 上还开着的文件发布后删不掉临时名。
        let copy = Connection::open_with_flags(temp, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| sqlite_failure(version, conn, error))?;
        let copied_version =
            user_version(&copy).map_err(|error| sqlite_failure(version, conn, error))?;
        if copied_version != version {
            return Ok(None);
        }
    }
    if check_database(temp, version).is_err() {
        return Err(failure(version, "刚写出的快照没有通过结构检查"));
    }
    sha256_file(temp)
        .map(Some)
        .map_err(|error| io_failure(version, conn, &error))
}

#[cfg(test)]
thread_local! {
    /// 测试注入：让本线程下一次复制失败，用来验证「取不到快照就停」。
    static FAIL_NEXT_COPY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn sha256_file(path: &Path) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(crate::stable_hash::hex(&hasher.finalize()))
}

struct Proof {
    format: i64,
    from_version: i64,
    sha256: String,
    state: String,
}

/// `<快照名>.<摘要前 16 位>.ok`：按内容命名，两个进程各写各的，互不覆盖。
fn proof_path(target: &Path, digest: &str) -> PathBuf {
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    let prefix = digest.get(..PROOF_DIGEST_PREFIX).unwrap_or(digest);
    name.push(format!(".{prefix}.ok"));
    target.with_file_name(name)
}

fn write_proof(target: &Path, digest: &str, version: i64, state: &str) -> io::Result<()> {
    let body = serde_json::json!({
        "format": PROOF_FORMAT,
        "from_version": version,
        "sha256": digest,
        "state": state,
    });
    crate::private_app_data::write_atomic_private(
        &proof_path(target, digest),
        body.to_string().as_bytes(),
    )
}

fn read_proof(path: &Path) -> Option<Proof> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_PROOF_BYTES {
        return None;
    }
    let body: serde_json::Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    Some(Proof {
        format: body.get("format")?.as_i64()?,
        from_version: body.get("from_version")?.as_i64()?,
        sha256: body.get("sha256")?.as_str()?.to_string(),
        state: body.get("state")?.as_str()?.to_string(),
    })
}

/// 文件名是某个快照的完成标记（`<库名>.v<数字>.bak.<16 位十六进制>.ok`）时，返回快照文件名。
fn proof_snapshot_name<'a>(stem: &str, file_name: &'a str) -> Option<&'a str> {
    let (snapshot, digest) = file_name.strip_suffix(".ok")?.rsplit_once('.')?;
    let is_digest =
        digest.len() == PROOF_DIGEST_PREFIX && digest.bytes().all(|byte| byte.is_ascii_hexdigit());
    (is_digest && snapshot_version(stem, snapshot).is_some()).then_some(snapshot)
}

/// `dir` 里名为 `stem` 的账本的全部完成标记：`(标记路径, 对应的快照文件名)`。
fn proofs_in(dir: &Path, stem: &str) -> Vec<(PathBuf, String)> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let snapshot = proof_snapshot_name(stem, &name)?.to_string();
            Some((entry.path(), snapshot))
        })
        .collect()
}

/// 快照 `snapshot` 自己的完成标记（同目录、标记名以它的文件名开头）。
fn proofs_of(snapshot: &Path) -> Vec<PathBuf> {
    let name = snapshot
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    // 快照名是 `<库名>.v<数字>.bak`：去掉后两段得到库名。
    let (Some(dir), Some(stem)) = (
        snapshot.parent(),
        name.strip_suffix(".bak")
            .and_then(|rest| rest.rsplit_once(".v"))
            .map(|(stem, _)| stem),
    ) else {
        return Vec::new();
    };
    proofs_in(dir, stem)
        .into_iter()
        .filter(|(_, of)| *of == name)
        .map(|(path, _)| path)
        .collect()
}

/// 把还是「进行中」的完成标记改成「已完成」。
fn complete_pending_proofs(db_path: &Path) {
    let (Some(dir), Some(stem)) = (db_path.parent(), file_stem(db_path)) else {
        return;
    };
    for (path, _) in proofs_in(dir, &stem) {
        let Some(proof) = read_proof(&path) else {
            continue;
        };
        if proof.state != STATE_IN_PROGRESS {
            continue;
        }
        let body = serde_json::json!({
            "format": proof.format,
            "from_version": proof.from_version,
            "sha256": proof.sha256,
            "state": STATE_COMPLETED,
        });
        if let Err(error) =
            crate::private_app_data::write_atomic_private(&path, body.to_string().as_bytes())
        {
            log::warn!(
                "schema upgrade: could not mark a snapshot's upgrade as finished: {}",
                error.kind()
            );
        }
    }
}

/// 删掉同一个快照名下其余的标记（没发布成的副本、被改名另存的旧文件留下的）。
fn remove_other_proofs(target: &Path, digest: &str) {
    let keep = proof_path(target, digest);
    for path in proofs_of(target) {
        if path != keep {
            let _ = fs::remove_file(path);
        }
    }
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
/// 被删的快照的完成标记一并删掉；改名另存的 `.kept-` 文件不在清理范围里。
fn prune(db_path: &Path, current: &Path) {
    let mut kept = 1;
    for path in existing_snapshots(db_path) {
        if path == current {
            continue;
        }
        if kept < KEEP_SNAPSHOTS {
            kept += 1;
            continue;
        }
        match fs::remove_file(&path) {
            Ok(()) => {
                for proof in proofs_of(&path) {
                    let _ = fs::remove_file(proof);
                }
            }
            // 清理失败不影响升级：快照已经在了，多留一份只是多占空间。
            Err(error) => log::warn!(
                "schema upgrade: could not remove an old snapshot: {}",
                error.kind()
            ),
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

/// 测试用：给 `target` 现有的内容写一份「进行中」的完成标记，声称它是从 `version` 出发的快照。
#[cfg(test)]
pub(super) fn forge_proof_for_test(target: &Path, version: i64) {
    let digest = sha256_file(target).expect("hash the file");
    write_proof(target, &digest, version, STATE_IN_PROGRESS).expect("write the marker");
}

/// 测试用：`target` 当前内容的完成标记里记的状态。
#[cfg(test)]
pub(super) fn proof_state_for_test(target: &Path) -> Option<String> {
    let digest = sha256_file(target).ok()?;
    read_proof(&proof_path(target, &digest)).map(|proof| proof.state)
}

/// 测试用：跳过「快照名上已有什么」的检查，直接复制并发布，模拟另一个进程晚到一步。
#[cfg(test)]
pub(super) fn copy_and_publish_for_test(conn: &Connection, db_path: &Path) -> Result<Published> {
    let version = user_version(conn)?;
    let target = snapshot_path(db_path, version).expect("snapshot path");
    copy_and_publish(conn, &target, version, false)
}

/// 测试用：让本线程下一次复制失败。
#[cfg(test)]
pub(super) fn fail_next_copy_for_test() {
    FAIL_NEXT_COPY.with(|flag| flag.set(true));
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
