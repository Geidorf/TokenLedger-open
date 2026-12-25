use std::fs::{self, OpenOptions};
use std::io::Read;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use chrono::{DateTime, Utc};
use rusqlite::Connection;

const FILE: &str = "query-ledger-v1.sqlite3";
const VERSION: i64 = 1;
const STALE_MINUTES: i64 = 15;
const UNAVAILABLE: crate::language::Text = crate::language::Text::new(
    "没有可安全读取的统计快照。请启动桌面端，或运行 tokenledger-cli scan 后重试。",
    "No usage snapshot can be read safely. Start the desktop app, or run tokenledger-cli scan, and try again."
);
const REFRESH_HINT: crate::language::Text = crate::language::Text::new(
    "请启动桌面端，或运行 tokenledger-cli scan 刷新用量。",
    "Start the desktop app or run tokenledger-cli scan to refresh usage.",
);
static WRITER: Mutex<()> = Mutex::new(());

/// 快照的写者租约：改动或作废快照、以及先作废再删账本数据的整段都要持有。
/// 锁序与其他状态文件相同：先进程内互斥，再跨进程锁。
pub(crate) struct WriterLease {
    _across_processes: Option<fs::File>,
    _in_process: MutexGuard<'static, ()>,
}

pub(crate) fn writer(db_path: &Path) -> WriterLease {
    let in_process = crate::poisoned_lock::lock(&WRITER);
    WriterLease {
        _across_processes: crate::cross_process_lock::lock_ledger_across_processes(db_path),
        _in_process: in_process,
    }
}

pub(crate) fn invalidate(dir: &Path) -> Result<(), String> {
    if !dir.try_exists().map_err(|error| error.to_string())? {
        return Ok(());
    }
    crate::private_app_data::remove_private_app_data_file_checked(dir, FILE)
}

pub(crate) fn publish(
    dir: &Path,
    conn: &Connection,
    overlay: bool,
    captured_at: DateTime<Utc>,
    install_overlay: impl FnOnce(&Connection) -> rusqlite::Result<()>,
) -> Result<(), String> {
    let (target, root) = crate::private_app_data::private_app_data_path(dir, FILE)?;
    let mut nonce = [0_u8; 8];
    getrandom::fill(&mut nonce).map_err(|error| error.to_string())?;
    let temp = root.join(format!(".{FILE}.{:016x}.tmp", u64::from_ne_bytes(nonce)));
    crate::private_app_data::create_private_temp_file(&temp).map_err(|error| error.to_string())?;
    let result = (|| -> Result<(), String> {
        let path = temp.to_str().ok_or(pick!(
            "统计快照路径无法编码。",
            "The usage snapshot path cannot be encoded."
        ))?;
        conn.execute("ATTACH DATABASE ?1 AS query_out", [path])
            .map_err(|error| error.to_string())?;
        let result = (|| -> rusqlite::Result<()> {
            conn.execute_batch(
                "PRAGMA query_out.journal_mode = DELETE;
                 PRAGMA query_out.synchronous = FULL;",
            )?;
            let tx = conn.unchecked_transaction()?;
            install_overlay(&tx)?;
            tx.execute_batch(
                "
                 CREATE TABLE query_out.snapshot_info(version INTEGER NOT NULL, captured_at TEXT NOT NULL, gateway INTEGER NOT NULL);
                 CREATE TABLE query_out.token_logs AS
                   SELECT id,tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,timestamp,
                          session_id,unique_key,cost_usd,machine_id,sync_status,cloud_user_id,synced_at,
                          cache_write_known,usage_provenance FROM main.token_logs;
                 CREATE INDEX query_out.query_timestamp ON token_logs(timestamp);
                 CREATE TABLE query_out.discovered_models AS
                   SELECT tool,model_key,model,first_seen_at,last_seen_at FROM main.discovered_models;",
            )?;
            if overlay {
                tx.execute_batch(
                    "CREATE TABLE query_out.gateway_rows AS
                        SELECT id,tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,
                               timestamp,session_id,cost_usd,machine_id,provider,context,cache_write_known,source,latency_ms FROM temp.gw_rows;
                     CREATE TABLE query_out.gateway_superseded AS SELECT id FROM temp.gw_superseded;",
                )?;
            }
            tx.execute(
                "INSERT INTO query_out.snapshot_info VALUES (?1, ?2, ?3)",
                rusqlite::params![VERSION, captured_at.to_rfc3339(), overlay],
            )?;
            tx.commit()
        })();
        // Close this connection before publishing. It holds the attached file open on Windows.
        result.map_err(|error| error.to_string())
    })();
    if result.is_err() {
        let _ = conn.execute_batch("DETACH DATABASE query_out");
        let _ = fs::remove_file(&temp);
        return result;
    }
    let result = (|| {
        conn.execute_batch("DETACH DATABASE query_out")
            .map_err(|error| error.to_string())?;
        OpenOptions::new()
            .write(true)
            .open(&temp)
            .and_then(|file| file.sync_all())
            .map_err(|error| error.to_string())?;
        replace_snapshot(&temp, &target)?;
        #[cfg(unix)]
        fs::File::open(&root)
            .and_then(|dir| dir.sync_all())
            .map_err(|error| error.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

#[cfg(not(windows))]
fn replace_snapshot(source: &Path, target: &Path) -> Result<(), String> {
    crate::private_app_data::replace_private_app_data_file(source, target)
}

#[cfg(windows)]
fn replace_snapshot(source_path: &Path, target: &Path) -> Result<(), String> {
    use std::ffi::c_void;
    use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle};

    #[repr(C)]
    struct RenameInfo {
        flags: u32,
        root: *mut c_void,
        name_bytes: u32,
        name: [u16; 1],
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetFileInformationByHandle(
            handle: *mut c_void,
            class: u32,
            info: *const c_void,
            size: u32,
        ) -> i32;
    }

    const DELETE_ACCESS: u32 = 0x10000;
    const FILE_RENAME_INFO_EX: u32 = 22;
    const REPLACE_EXISTING: u32 = 1;
    const POSIX_RENAME: u32 = 2;
    let source = OpenOptions::new()
        .access_mode(DELETE_ACCESS)
        .open(source_path)
        .map_err(|error| error.to_string())?;
    let name: Vec<u16> = target.as_os_str().encode_wide().collect();
    let name_offset = std::mem::offset_of!(RenameInfo, name);
    let bytes = std::mem::size_of_val(name.as_slice());
    // FileRenameInfoEx may read FileName as NUL-terminated past FileNameLength.
    // Keep the terminator in the buffer, but do not count it in the length.
    let size = name_offset + bytes + std::mem::size_of::<u16>();
    let mut buffer = vec![0_u64; size.div_ceil(size_of::<u64>())];
    // The allocation has native alignment, a zeroed RootDirectory and space
    // for the UTF-16 path plus its terminator. The API borrows it only during this call.
    let result = unsafe {
        let info = buffer.as_mut_ptr().cast::<RenameInfo>();
        (*info).flags = REPLACE_EXISTING | POSIX_RENAME;
        (*info).name_bytes = bytes as u32;
        std::ptr::copy_nonoverlapping(
            name.as_ptr(),
            std::ptr::addr_of_mut!((*info).name).cast::<u16>(),
            name.len(),
        );
        SetFileInformationByHandle(
            source.as_raw_handle().cast(),
            FILE_RENAME_INFO_EX,
            info.cast(),
            size as u32,
        )
    };
    if result != 0 {
        return Ok(());
    }
    drop(source);
    crate::private_app_data::replace_private_app_data_file(source_path, target)
}

#[cfg(all(test, windows))]
#[test]
fn replace_during_read_keeps_each_generation_consistent() {
    use std::os::windows::fs::OpenOptionsExt;

    let root =
        std::env::temp_dir().join(format!("tokenledger-query-replace-{}", std::process::id()));
    fs::create_dir_all(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let target = root.join("query.sqlite3");
    let next = root.join("query-next.sqlite3");
    fs::write(&target, b"old").unwrap();
    fs::write(&next, b"new").unwrap();
    let mut current = OpenOptions::new()
        .read(true)
        .share_mode(1 | 4)
        .open(&target)
        .unwrap();
    replace_snapshot(&next, &target).unwrap();
    assert_eq!(fs::read(&target).unwrap(), b"new");
    let mut bytes = Vec::new();
    current.read_to_end(&mut bytes).unwrap();
    assert_eq!(bytes, b"old");
    drop(current);
    fs::remove_file(target).unwrap();
    fs::remove_dir(root).unwrap();
}

#[cfg(all(test, windows))]
#[test]
fn rename_keeps_the_exact_target_name_when_the_path_has_no_padding_nul() {
    use std::os::windows::ffi::OsStrExt;

    // u64 rounding leaves no trailing zero wchar when the UTF-16 path length is 2 mod 4.
    // FileRenameInfoEx then reads past the name unless the buffer itself ends with NUL.
    let base = std::env::temp_dir().join(format!(
        "tokenledger-query-rename-nul-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).unwrap();
    let base = base.canonicalize().unwrap();
    let target_name = "query.sqlite3";
    let mut leaf = String::from("r");
    let root = loop {
        let candidate = base.join(&leaf);
        if candidate
            .join(target_name)
            .as_os_str()
            .encode_wide()
            .count()
            % 4
            == 2
        {
            break candidate;
        }
        leaf.push('x');
    };
    fs::create_dir(&root).unwrap();
    let target = root.join(target_name);
    assert_eq!(target.as_os_str().encode_wide().count() % 4, 2);
    let next = root.join("query-next.sqlite3");
    fs::write(&next, b"published").unwrap();
    replace_snapshot(&next, &target).unwrap();
    let names: Vec<String> = fs::read_dir(&root)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(
        names.iter().any(|name| name == target_name),
        "renamed snapshot lost its exact name: {names:?}"
    );
    assert_eq!(fs::read(&target).unwrap(), b"published");
    fs::remove_file(target).unwrap();
    fs::remove_dir(&root).unwrap();
    fs::remove_dir(&base).unwrap();
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Freshness {
    captured_at: DateTime<Utc>,
    pub(crate) stale: bool,
    /// 快照是否晚于所查周期的起点；`None` 表示没有针对某个周期。
    #[serde(skip_serializing_if = "Option::is_none")]
    covers_period: Option<bool>,
}

impl Freshness {
    /// 针对从 `start` 开始的周期（`None` 是全部历史）。快照早于起点时这段用量是未知，不是 0，
    /// 所以不论过了几分钟都算过期。
    pub(crate) fn for_period(&self, start: Option<DateTime<Utc>>) -> Self {
        let covers = start.is_none_or(|start| self.captured_at >= start);
        Self {
            captured_at: self.captured_at,
            stale: self.stale || !covers,
            covers_period: Some(covers),
        }
    }

    pub(crate) fn period_is_unknown(&self) -> bool {
        self.covers_period == Some(false)
    }

    /// 状态栏一行里用的短时间。
    pub(crate) fn short_time(&self) -> String {
        self.captured_at
            .with_timezone(&chrono::Local)
            .format("%m-%d %H:%M")
            .to_string()
    }

    pub(crate) fn text(&self) -> String {
        let captured = self
            .captured_at
            .with_timezone(&chrono::Local)
            .format("%Y-%m-%d %H:%M:%S %:z");
        if self.period_is_unknown() {
            msg!(
                "数据到 {captured}，这段时间的用量未知。{REFRESH_HINT}",
                "Data up to {captured}; usage in this period is unknown. {REFRESH_HINT}"
            )
        } else if self.stale {
            msg!(
                "统计快照 {captured}，已超过 {STALE_MINUTES} 分钟。{REFRESH_HINT}",
                "Usage snapshot from {captured}, more than {STALE_MINUTES} minutes old. {REFRESH_HINT}"
            )
        } else {
            msg!("统计快照 {captured}", "Usage snapshot from {captured}")
        }
    }
}

pub(crate) fn open(dir: &Path) -> Result<(Connection, Freshness, bool), String> {
    open_checked(dir).map_err(|error| {
        // 测试里保留底层原因，避免 Windows 流水线只看到统一文案、无法判断快照为何打不开。
        #[cfg(test)]
        {
            format!("{UNAVAILABLE} ({error})")
        }
        #[cfg(not(test))]
        {
            let _ = error;
            UNAVAILABLE.to_string()
        }
    })
}

fn open_checked(dir: &Path) -> Result<(Connection, Freshness, bool), Box<dyn std::error::Error>> {
    let (path, _) = crate::private_app_data::private_app_data_path(dir, FILE)?;
    let metadata = fs::symlink_metadata(&path)?;
    if !metadata.is_file() {
        return Err(UNAVAILABLE.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(UNAVAILABLE.into());
        }
    }
    let conn = open_database(&path)?;
    conn.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;")?;
    let (version, captured_at, gateway): (i64, String, bool) = conn.query_row(
        "SELECT version,captured_at,gateway FROM snapshot_info",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    let captured_at = captured_at.parse::<DateTime<Utc>>()?;
    let now = Utc::now();
    if version != VERSION || captured_at > now + chrono::Duration::minutes(5) {
        return Err(UNAVAILABLE.into());
    }
    let stale = now - captured_at >= chrono::Duration::minutes(STALE_MINUTES);
    let freshness = Freshness {
        captured_at,
        stale,
        covers_period: None,
    };
    Ok((conn, freshness, gateway))
}

fn check_header(mut read: impl Read) -> Result<(), Box<dyn std::error::Error>> {
    let mut header = [0u8; 20];
    read.read_exact(&mut header)?;
    if &header[..16] != b"SQLite format 3\0" || header[18..20] != [1, 1] {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

#[cfg(windows)]
fn open_database(path: &Path) -> Result<Connection, Box<dyn std::error::Error>> {
    use std::io::{Seek, SeekFrom};
    use std::os::windows::fs::OpenOptionsExt;

    // The native SQLite Windows VFS doesn't share deletes. Load the published
    // generation through a handle that allows concurrent replacement/removal.
    const SHARE_READ_AND_DELETE: u32 = 1 | 4;
    const OPEN_REPARSE_POINT: u32 = 0x00200000;
    let mut file = OpenOptions::new()
        .read(true)
        .share_mode(SHARE_READ_AND_DELETE)
        .custom_flags(OPEN_REPARSE_POINT)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(UNAVAILABLE.into());
    }
    check_header(&mut file)?;
    let size = usize::try_from(file.metadata()?.len())?;
    file.seek(SeekFrom::Start(0))?;
    let mut conn = Connection::open_in_memory()?;
    conn.deserialize_read_exact(rusqlite::MAIN_DB, file, size, true)?;
    Ok(conn)
}

#[cfg(not(windows))]
fn open_database(path: &Path) -> Result<Connection, Box<dyn std::error::Error>> {
    use rusqlite::OpenFlags;

    check_header(fs::File::open(path)?)?;
    let url = reqwest::Url::from_file_path(path).map_err(|()| UNAVAILABLE)?;
    let location = if url.has_host() {
        format!("file://{}", &url.as_str()[5..])
    } else {
        url.to_string()
    };
    // The desktop atomically replaces the file and never edits a published copy.
    let conn = Connection::open_with_flags(
        format!("{location}?mode=ro&immutable=1"),
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_URI
            | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    Ok(conn)
}

/// 把已发布快照的时间往回拨，模拟桌面端关掉之后过了一阵。
#[cfg(test)]
pub(crate) fn backdate_for_test(dir: &Path, captured_at: DateTime<Utc>) {
    let conn = Connection::open(dir.join(FILE)).unwrap();
    conn.execute(
        "UPDATE snapshot_info SET captured_at = ?1",
        [captured_at.to_rfc3339()],
    )
    .unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_snapshot_older_than_the_period_is_unknown_even_when_minutes_old() {
        let captured_at = Utc::now();
        let fresh = Freshness {
            captured_at,
            stale: false,
            covers_period: None,
        };
        let minute = chrono::Duration::minutes(1);
        let covered = fresh.for_period(Some(captured_at - minute));
        assert!(!covered.stale && !covered.period_is_unknown());
        assert!(!fresh.for_period(None).period_is_unknown());
        let missed = fresh.for_period(Some(captured_at + minute));
        assert!(missed.stale && missed.period_is_unknown());
        assert!(missed.text().starts_with("数据到 "), "{}", missed.text());
    }

    #[test]
    fn the_writer_lease_keeps_other_processes_out() {
        let dir = std::env::temp_dir().join(format!("tokenledger_writer_{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("tokenboard.db");
        let lease = writer(&db_path);
        let other = OpenOptions::new()
            .write(true)
            .open(db_path.with_extension("scan.lock"))
            .unwrap();
        assert!(other.try_lock().is_err());
        drop(lease);
        assert!(other.try_lock().is_ok());
        let _ = fs::remove_dir_all(&dir);
    }
}
