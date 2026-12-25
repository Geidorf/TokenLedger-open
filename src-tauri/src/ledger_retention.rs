//! 「清理旧数据」的截止时间：清理过的记录不会再被扫描带回来。
//!
//! 各工具的原始日志还在，只删账本行的话，旧会话续写、检查点失效或账本重建都会让扫描器整份
//! 重读，把删掉的行写回来。所以清理时把截止时间记下来，扫描落库的唯一入口
//! （`scanner::runner`）与旧账本导入（`db`）据此跳过更早的记录。
//!
//! 规则：
//! - 存成账本旁边的小文件，不放在库里：账本整个打不开、要重建时，它仍然在。
//! - 存的是时刻（UTC），不是「某天」：换了时区再扫描，同一条记录仍按同一条界线判断。
//! - 只往后移：后来清理更早的日期，不会放回已经清理掉的。
//! - 日期选在将来时，界线停在清理的那一刻：之后的新用量照常入账。
//! - 只管扫描。从备份恢复是用户主动要回这些行，不经过这里，之后也没有任何环节按它删行；
//!   只有用户再清理一次才会再删。
//! - 文件存在却读不出来时报错、不扫描：宁可停下来，也不把永久清理过的记录悄悄带回来。
//!   再清理一次会写一份新的。

use std::path::Path;

use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use serde::{Deserialize, Serialize};

use crate::private_app_data;

const RETENTION_FILE: &str = "ledger-retention-v1.json";
const MAX_BYTES: usize = 4 * 1024;
/// 清理过、但界线已经读不出来：没有 `cutoff`，`load` 会报错。
const UNKNOWN: &[u8] = b"{}";
const LEDGER_TIME: &str = "%Y-%m-%d %H:%M:%S";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Retention {
    /// 早于这一刻的记录已被永久清理。
    cutoff: DateTime<Utc>,
}

/// `date` 当天在 `timezone` 里的第一个时刻；夏令时跳过零点的地方取跳过之后的那一刻。
fn start_of_day<Tz: TimeZone>(date: NaiveDate, timezone: &Tz) -> Option<DateTime<Utc>> {
    let midnight = date.and_hms_opt(0, 0, 0)?;
    (0..=12).find_map(|quarters| {
        timezone
            .from_local_datetime(&(midnight + Duration::minutes(15 * quarters)))
            .earliest()
            .map(|at| at.with_timezone(&Utc))
    })
}

impl Retention {
    /// 清理 `date` 之前的记录后应该记下的内容。
    fn after_cleanup<Tz: TimeZone>(
        previous: Option<&Self>,
        date: NaiveDate,
        now: DateTime<Utc>,
        timezone: &Tz,
    ) -> Option<Self> {
        // 账本时间只到秒：清理那一秒里的记录也算清理掉的。
        let just_now = DateTime::from_timestamp(now.timestamp() + 1, 0)?;
        let cutoff = start_of_day(date, timezone)?.min(just_now);
        Some(Self {
            cutoff: previous.map_or(cutoff, |previous| previous.cutoff.max(cutoff)),
        })
    }

    fn drops_in<Tz: TimeZone>(&self, timestamp: &str, timezone: &Tz) -> bool
    where
        Tz::Offset: std::fmt::Display,
    {
        match NaiveDateTime::parse_from_str(timestamp, LEDGER_TIME)
            .ok()
            .and_then(|at| timezone.from_local_datetime(&at).earliest())
        {
            Some(at) => at.with_timezone(&Utc) < self.cutoff,
            None => timestamp < self.local_cutoff_in(timezone).as_str(),
        }
    }

    fn local_cutoff_in<Tz: TimeZone>(&self, timezone: &Tz) -> String
    where
        Tz::Offset: std::fmt::Display,
    {
        self.cutoff
            .with_timezone(timezone)
            .format(LEDGER_TIME)
            .to_string()
    }

    /// 这个账本时间（本地 `YYYY-MM-DD HH:MM:SS`）的记录是否属于已清理的部分。
    pub(crate) fn drops(&self, timestamp: &str) -> bool {
        self.drops_in(timestamp, &Local)
    }

    /// 界线写成账本时间的样子，给 SQL 比较用。
    pub(crate) fn local_cutoff(&self) -> String {
        self.local_cutoff_in(&Local)
    }
}

fn data_dir(db_path: &Path) -> &Path {
    db_path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

/// 账本 `db_path` 的清理界线；从没清理过是 `None`。
pub(crate) fn load(db_path: &Path) -> Result<Option<Retention>, String> {
    let dir = data_dir(db_path);
    if std::fs::symlink_metadata(dir.join(RETENTION_FILE))
        .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
    {
        return Ok(None);
    }
    private_app_data::read_private_app_data_file(dir, RETENTION_FILE, MAX_BYTES)
        .ok()
        .flatten()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .map(Some)
        .ok_or_else(|| {
            msg!(
                "清理旧数据的截止日期读不出来（{RETENTION_FILE}）。为免已清理的记录回来，先不扫描；请重新做一次「清理旧数据」。",
                "The cutoff date for cleaned-up data cannot be read ({RETENTION_FILE}). Scanning is paused so removed records do not come back; run “Clean up old data” once more."
            )
        })
}

fn store(db_path: &Path, retention: &Retention) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(retention).map_err(|error| error.to_string())?;
    private_app_data::write_private_app_data_file(data_dir(db_path), RETENTION_FILE, &bytes)
        .map_err(|_| {
            msg!(
                "保存清理截止日期失败，没有删除任何记录。",
                "Could not save the cleanup cutoff date. No records were deleted."
            )
        })
}

/// 记下「`date` 之前的都清理掉」，再执行 `delete`；`delete` 失败就回到原来的状态：
/// 原来的界线、没清理过，或者读不出来（扫描继续停着，不当成没清理过）。
///
/// 先记后删：中途退出时最多是「界线已生效、行还没删」，再清理一次即可；反过来就会出现
/// 「行删了、下次扫描又回来」。调用方要先拿到账本写锁，正在落库的扫描才不会夹在中间。
pub(crate) fn clean_before<T>(
    db_path: &Path,
    date: NaiveDate,
    delete: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    // 读不出来的旧文件由这次清理重写。
    let previous = load(db_path);
    let known = previous.as_ref().ok().and_then(Option::as_ref);
    let next = Retention::after_cleanup(known, date, Utc::now(), &Local)
        .ok_or_else(|| msg!("无法识别这个日期。", "This date is not recognized."))?;
    store(db_path, &next)?;
    let deleted = delete();
    if deleted.is_err() {
        let dir = data_dir(db_path);
        let restored = match &previous {
            Ok(Some(previous)) => store(db_path, previous),
            Ok(None) => private_app_data::remove_private_app_data_file_checked(dir, RETENTION_FILE),
            Err(_) => private_app_data::write_private_app_data_file(dir, RETENTION_FILE, UNKNOWN)
                .map_err(|error| error.to_string()),
        };
        if let Err(error) = restored {
            log::warn!("restoring the previous ledger retention failed: {error}");
        }
    }
    deleted
}

#[cfg(test)]
mod tests;
