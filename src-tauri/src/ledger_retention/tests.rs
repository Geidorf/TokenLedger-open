use super::*;
use chrono::FixedOffset;

fn hours(offset: i32) -> FixedOffset {
    FixedOffset::east_opt(offset * 3600).unwrap()
}

fn date(text: &str) -> NaiveDate {
    text.parse().unwrap()
}

fn utc(text: &str) -> DateTime<Utc> {
    text.parse().unwrap()
}

fn cleaned(day: &str, now: &str, timezone: &FixedOffset) -> Retention {
    Retention::after_cleanup(None, date(day), utc(now), timezone).unwrap()
}

#[test]
fn the_cutoff_is_local_midnight_and_that_second_stays() {
    let shanghai = hours(8);
    let retention = cleaned("2026-12-01", "2026-12-24T03:00:00Z", &shanghai);
    assert_eq!(retention.cutoff, utc("2026-11-30T16:00:00Z"));
    assert!(retention.drops_in("2026-11-30 23:59:59", &shanghai));
    assert!(!retention.drops_in("2026-12-01 00:00:00", &shanghai));
    assert_eq!(retention.local_cutoff_in(&shanghai), "2026-12-01 00:00:00");
}

#[test]
fn the_same_moment_is_dropped_after_moving_to_another_timezone() {
    let retention = cleaned("2026-12-01", "2026-12-24T03:00:00Z", &hours(8));
    // 2026-11-30 23:59:59 in Shanghai, as a later scan elsewhere writes it.
    assert!(retention.drops_in("2026-12-01 04:59:59", &hours(13)));
    assert!(!retention.drops_in("2026-12-01 05:00:00", &hours(13)));
    assert!(retention.drops_in("2026-11-30 07:59:59", &hours(-8)));
    assert!(!retention.drops_in("2026-11-30 08:00:00", &hours(-8)));
}

#[test]
fn a_later_clean_up_of_an_earlier_date_never_moves_the_cutoff_back() {
    let timezone = hours(8);
    let first = cleaned("2026-12-01", "2026-12-24T03:00:00Z", &timezone);
    let second = Retention::after_cleanup(
        Some(&first),
        date("2026-10-01"),
        utc("2026-12-25T03:00:00Z"),
        &timezone,
    )
    .unwrap();
    assert_eq!(second.cutoff, first.cutoff);
}

#[test]
fn a_future_date_cleans_up_to_now_and_new_usage_still_counts() {
    let timezone = hours(8);
    let retention = cleaned("2027-01-31", "2026-12-24T03:00:00.4Z", &timezone);
    assert!(retention.drops_in("2026-12-24 11:00:00", &timezone));
    assert!(!retention.drops_in("2026-12-24 11:00:01", &timezone));
}

struct Dir(std::path::PathBuf);

impl Dir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "tokenledger_retention_{}_{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn db(&self) -> std::path::PathBuf {
        self.0.join("tokenboard.db")
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_failed_delete_puts_the_previous_cutoff_back() {
    let dir = Dir::new("rollback");
    let fail = || Err::<(), _>("database is locked".to_string());
    assert!(clean_before(&dir.db(), date("2026-06-01"), fail).is_err());
    assert_eq!(load(&dir.db()).unwrap(), None);
    clean_before(&dir.db(), date("2026-06-01"), || Ok(())).unwrap();
    let before = load(&dir.db()).unwrap();
    assert!(before.is_some());
    assert!(clean_before(&dir.db(), date("2026-09-01"), fail).is_err());
    assert_eq!(load(&dir.db()).unwrap(), before);
}

#[test]
fn an_unreadable_cutoff_is_an_error_until_the_next_clean_up() {
    let dir = Dir::new("unreadable");
    std::fs::write(dir.0.join(RETENTION_FILE), b"{\"cutoff\":").unwrap();
    assert!(load(&dir.db()).is_err());
    clean_before(&dir.db(), date("2026-06-01"), || Ok(())).unwrap();
    assert!(load(&dir.db()).unwrap().is_some());
}

#[test]
fn a_failed_delete_after_an_unreadable_cutoff_keeps_scans_stopped() {
    let dir = Dir::new("unreadable-rollback");
    std::fs::write(dir.0.join(RETENTION_FILE), b"{\"cutoff\":").unwrap();
    let fail = || Err::<(), _>("database is locked".to_string());
    assert!(clean_before(&dir.db(), date("2026-06-01"), fail).is_err());
    assert!(load(&dir.db()).is_err());
}
