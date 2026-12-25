//! When scheduled backups may push older ones out (contract
//! `local-backup-v1` §5).
//!
//! A damaged ledger that was rebuilt with rows missing keeps being backed up on
//! schedule. Pruning by count alone would replace every backup from before the
//! damage within days, so after each backup the ledger is compared with what it
//! held at the last good one, counting only rows up to that backup's newest row:
//! normal use never lowers that number, however much is recorded since. When it
//! drops noticeably, or a rebuild may have lost rows and there is nothing to
//! compare with, older backups are held.
//!
//! The hold ends when a later backup counts the rows again (the scan or a
//! restore brought them back), when the user restores this computer's backup and
//! no count is possible, or when the user says the old ones can go. Rows the
//! user cleaned up are not a loss: the count is kept by day, and days before the
//! clean-up date are left out on both sides.

use std::collections::BTreeMap;

use chrono::{DateTime, Local, NaiveDateTime, NaiveTime, SecondsFormat, Utc};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::health::{self, RepairNotice};
use crate::app_paths::AppContext;
use crate::{db, ledger_retention};

/// Fewer missing rows than this are the scanner correcting itself.
const NOTABLE_ROWS: i64 = 20;
/// This many are a loss however large the ledger is.
const ALWAYS_NOTABLE_ROWS: i64 = 1_000;

/// The ledger at the last good backup.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Baseline {
    /// The newest row's ledger time.
    pub last: String,
    /// Rows per computer and ledger day. Per computer, so rows restored from
    /// another one hide no loss; per day, so days cleaned up later can be left
    /// out of the comparison.
    pub rows: DayCounts,
}

/// computer → ledger day (`YYYY-MM-DD`) → rows.
type DayCounts = BTreeMap<String, BTreeMap<String, i64>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HoldReason {
    /// The ledger was rebuilt and may have lost rows.
    Rebuilt,
    /// The ledger holds fewer rows than at the last backup.
    FewerRows,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hold {
    pub reason: HoldReason,
    /// UTC RFC 3339.
    pub since: String,
    /// Backups whose file name time (`YYYYMMDD-HHMMSS`) is earlier are held.
    pub before: String,
    /// Rows found missing, when they could be counted.
    pub missing: Option<i64>,
}

/// The part of the schedule's saved state that a finished backup updates.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Rotation {
    /// What the ledger held at the last good backup.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub baseline: Option<Baseline>,
    /// Older backups are being kept because the ledger lost rows.
    pub hold: Option<Hold>,
    /// `at` of the last ledger rebuild already taken into account.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handled_repair: Option<String>,
}

fn rows_until(conn: &Connection, last: &str) -> rusqlite::Result<DayCounts> {
    let mut stmt = conn.prepare(
        "SELECT machine_id, substr(timestamp, 1, 10), COUNT(*) FROM token_logs
          WHERE timestamp <= ?1 GROUP BY 1, 2",
    )?;
    let mut rows = stmt.query([last])?;
    let mut counts = DayCounts::new();
    while let Some(row) = rows.next()? {
        counts
            .entry(row.get(0)?)
            .or_default()
            .insert(row.get(1)?, row.get(2)?);
    }
    Ok(counts)
}

/// Rows per computer from the ledger day `since` on.
fn totals_since(counts: &DayCounts, since: Option<&str>) -> BTreeMap<String, i64> {
    counts
        .iter()
        .map(|(machine, days)| {
            let kept = days
                .iter()
                .filter(|(day, _)| since.is_none_or(|since| day.as_str() >= since));
            (machine.clone(), kept.map(|(_, rows)| rows).sum())
        })
        .collect()
}

/// The first ledger day no clean-up has touched, given the cutoff in ledger
/// time. A cutoff inside a day (cleaned up in another time zone) leaves that
/// day out as well.
fn first_whole_day(cutoff: &str) -> Result<String, String> {
    let cutoff = NaiveDateTime::parse_from_str(cutoff, "%Y-%m-%d %H:%M:%S")
        .map_err(|error| error.to_string())?;
    let whole = cutoff.time() == NaiveTime::MIN;
    let day = if whole {
        cutoff.date()
    } else {
        cutoff.date().succ_opt().unwrap_or(cutoff.date())
    };
    Ok(day.to_string())
}

fn missing_rows(before: &BTreeMap<String, i64>, now: &BTreeMap<String, i64>) -> i64 {
    before
        .iter()
        .map(|(machine, rows)| (rows - now.get(machine).copied().unwrap_or(0)).max(0))
        .sum()
}

fn notable(missing: i64, before: &BTreeMap<String, i64>) -> bool {
    let total: i64 = before.values().sum();
    missing >= ALWAYS_NOTABLE_ROWS || (missing >= NOTABLE_ROWS && missing * 100 >= total)
}

/// `at` written the way backup file names are.
fn stamp(at: &str) -> Option<String> {
    let at = DateTime::parse_from_rfc3339(at).ok()?.with_timezone(&Local);
    Some(at.format("%Y%m%d-%H%M%S").to_string())
}

/// Works out the state after the backup named `backup` was written.
/// `has_older` tells whether any scheduled backup is older than a stamp.
pub(super) fn after_backup(
    app: &AppContext,
    previous: &Rotation,
    backup: &str,
    has_older: impl Fn(&str) -> bool,
) -> Result<Rotation, String> {
    let conn = db::get_connection(&app.db_path()).map_err(|error| error.to_string())?;
    let since = ledger_retention::load(&app.db_path())?
        .map(|retention| first_whole_day(&retention.local_cutoff()))
        .transpose()?;
    let missing = previous
        .baseline
        .as_ref()
        .map(|baseline| {
            let before = totals_since(&baseline.rows, since.as_deref());
            let now = totals_since(&rows_until(&conn, &baseline.last)?, since.as_deref());
            let missing = missing_rows(&before, &now);
            Ok::<_, rusqlite::Error>(if notable(missing, &before) {
                missing
            } else {
                0
            })
        })
        .transpose()
        .map_err(|error| error.to_string())?;
    let last: Option<String> = conn
        .query_row("SELECT MAX(timestamp) FROM token_logs", [], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())?;
    let current = last
        .map(|last| {
            Ok::<_, rusqlite::Error>(Baseline {
                rows: rows_until(&conn, &last)?,
                last,
            })
        })
        .transpose()
        .map_err(|error| error.to_string())?;
    let repair = health::last_repair(app);
    Ok(decide(
        previous, missing, current, repair, backup, has_older,
    ))
}

fn decide(
    previous: &Rotation,
    missing: Option<i64>,
    current: Option<Baseline>,
    repair: Option<RepairNotice>,
    backup: &str,
    has_older: impl Fn(&str) -> bool,
) -> Rotation {
    let new_loss = repair.as_ref().filter(|notice| {
        previous.handled_repair.as_deref() != Some(notice.at.as_str())
            && notice.may_have_lost_rows()
    });
    let hold = match (&previous.hold, missing) {
        // Counted again: everything is back.
        (_, Some(0)) => None,
        // Whatever happened first is what the older backups are kept for.
        (Some(hold), missing) => Some(Hold {
            missing: missing.or(hold.missing),
            ..hold.clone()
        }),
        (None, missing) if missing.is_some() || new_loss.is_some() => {
            let rebuilt_at = new_loss.and_then(|notice| stamp(&notice.at));
            Some(Hold {
                reason: if new_loss.is_some() {
                    HoldReason::Rebuilt
                } else {
                    HoldReason::FewerRows
                },
                since: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
                before: match (missing, rebuilt_at) {
                    // Every earlier backup still has the rows.
                    (Some(_), _) | (None, None) => backup.to_string(),
                    (None, Some(at)) => at.min(backup.to_string()),
                },
                missing,
            })
        }
        (None, _) => None,
    }
    // Nothing older to protect: nothing to hold.
    .filter(|hold| has_older(&hold.before));
    Rotation {
        // While holding, keep comparing with the last good state.
        baseline: if hold.is_some() {
            previous.baseline.clone()
        } else {
            current
        },
        hold,
        handled_repair: repair
            .map(|notice| notice.at)
            .or_else(|| previous.handled_repair.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(count: i64) -> BTreeMap<String, i64> {
        BTreeMap::from([("pc".to_string(), count)])
    }

    #[test]
    fn small_corrections_are_not_a_loss_and_large_ones_are() {
        assert!(!notable(0, &rows(3_000)));
        assert!(!notable(19, &rows(30)));
        assert!(notable(20, &rows(30)));
        assert!(!notable(20, &rows(3_000)));
        assert!(notable(30, &rows(3_000)));
        assert!(notable(1_000, &rows(1_000_000)));
        assert!(!notable(999, &rows(1_000_000)));
    }

    #[test]
    fn rows_from_another_computer_hide_no_loss() {
        let mut now = rows(100);
        now.insert("other".to_string(), 5_000);
        assert_eq!(missing_rows(&rows(300), &now), 200);
        assert_eq!(missing_rows(&rows(300), &rows(900)), 0);
    }

    #[test]
    fn a_cutoff_inside_a_day_leaves_that_day_out() {
        assert_eq!(
            first_whole_day("2026-12-01 00:00:00").unwrap(),
            "2026-12-01"
        );
        assert_eq!(
            first_whole_day("2026-12-31 05:00:00").unwrap(),
            "2027-01-01"
        );
        let days = [("2026-12-01", 3), ("2026-12-02", 4)];
        let counts = DayCounts::from([(
            "pc".to_string(),
            days.map(|(day, rows)| (day.to_string(), rows)).into(),
        )]);
        assert_eq!(totals_since(&counts, None), rows(7));
        assert_eq!(totals_since(&counts, Some("2026-12-02")), rows(4));
    }
}
