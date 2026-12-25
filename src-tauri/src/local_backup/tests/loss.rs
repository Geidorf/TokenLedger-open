//! 账本损坏、重建被打断、行数变少时：不说错、不丢好备份，重复执行结果一样。

use super::super::rotation::{Hold, HoldReason};
use super::*;
use crate::ledger_maintenance::cleanup_db_impl;

const NOTICE: &str = "db-repair-v1.json";
const PENDING: &str = "db-repair-pending-v1.json";

impl Computer {
    fn fill(&self, rows: usize, timestamp: &str) {
        let machine = crate::device_identity::local_machine_id(&self.app);
        let mut conn = self.conn();
        let tx = conn.transaction().unwrap();
        for index in 0..rows {
            tx.execute(
                "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                     cache_write_tokens, timestamp, session_id, unique_key, machine_id)
                 VALUES ('claude', 'm', 1, 1, 0, 0, ?1, 's1', ?2, ?3)",
                params![timestamp, format!("{timestamp}-{index}"), machine],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }

    fn file(&self, name: &str) -> PathBuf {
        self.app.app_data_dir().join(name)
    }

    fn wreck(&self) {
        fs::write(self.app.db_path(), vec![0x5Au8; 64 * 1024]).unwrap();
        for sidecar in ["-wal", "-shm"] {
            let _ = fs::remove_file(format!("{}{sidecar}", self.app.db_path().display()));
        }
    }

    fn rebuild_unopenable(&self) -> health::RepairNotice {
        self.wreck();
        health::schedule_rebuild(&self.app, true).unwrap();
        health::run_pending(&self.app, &self.app.db_path());
        health::last_repair(&self.app).unwrap()
    }
}

#[test]
fn a_file_that_does_not_open_never_claims_zero_lost_rows() {
    let pc = Computer::new("pc");
    pc.fill(5, "2026-10-20 10:00:00");
    let notice = pc.rebuild_unopenable();
    assert_eq!(notice.rows_recovered, 0);
    assert_eq!(notice.rows_unreadable, None);
    let json = serde_json::to_value(&notice).unwrap();
    assert!(json["rowsUnreadable"].is_null());

    // The notice an older version left says 0 and has no `dismissed`.
    fs::write(
        pc.file(NOTICE),
        r#"{"at":"2026-10-01T00:00:00Z","automatic":true,"rowsRecovered":0,"rowsUnreadable":0,"damagedCopy":"/x"}"#,
    )
    .unwrap();
    let old = health::last_repair(&pc.app).unwrap();
    assert_eq!(old.rows_unreadable, None);
    assert!(!old.dismissed);
}

#[test]
fn a_closed_notice_stays_closed_until_the_next_rebuild() {
    let pc = Computer::new("pc");
    let first = pc.rebuild_unopenable();
    health::dismiss_repair(&pc.app, "some other rebuild").unwrap();
    assert!(!health::last_repair(&pc.app).unwrap().dismissed);
    health::dismiss_repair(&pc.app, &first.at).unwrap();
    health::dismiss_repair(&pc.app, &first.at).unwrap();
    // Starting again without a scheduled rebuild changes nothing.
    health::run_pending(&pc.app, &pc.app.db_path());
    assert!(health::last_repair(&pc.app).unwrap().dismissed);

    std::thread::sleep(std::time::Duration::from_millis(1100));
    let second = pc.rebuild_unopenable();
    assert_ne!(second.at, first.at);
    assert!(!second.dismissed);
}

#[test]
fn a_rebuild_killed_at_any_step_is_finished_by_the_next_start() {
    // Which of the swap's moves happened before the kill, and whether that
    // start then went on to create an empty ledger.
    for (step, empty_ledger) in [(0, false), (1, false), (2, false), (2, true), (3, false)] {
        let pc = Computer::new("pc");
        pc.fill(40, "2026-10-20 10:00:00");
        let db_path = pc.app.db_path();
        pc.conn()
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .unwrap();
        let original = fs::read(&db_path).unwrap();
        let rebuilt = db_path.with_extension("db.rebuilt");
        let damaged = db_path.with_extension("db.damaged-20261020-100000");
        let report = health::salvage(&db_path, &rebuilt).unwrap();
        assert_eq!(report.rows_recovered, 40);
        fs::write(
            pc.file(PENDING),
            serde_json::json!({
                "requestedAt": "2026-10-20T02:00:00Z", "automatic": true,
                "swap": { "at": "2026-10-20T02:00:00.000Z", "damagedCopy": damaged,
                          "rowsRecovered": 40, "rowsUnreadable": 3 },
            })
            .to_string(),
        )
        .unwrap();
        let sidecar =
            |path: &Path, suffix: &str| PathBuf::from(format!("{}{suffix}", path.display()));
        if step >= 1 {
            for suffix in ["-shm", "-wal"] {
                let _ = fs::rename(sidecar(&db_path, suffix), sidecar(&damaged, suffix));
            }
        }
        if step >= 2 {
            fs::rename(&db_path, &damaged).unwrap();
        }
        if empty_ledger {
            db::init_test_db(&db_path).unwrap();
            assert_eq!(pc.rows(), 0);
        }
        if step >= 3 {
            fs::rename(&rebuilt, &db_path).unwrap();
        }
        // A new request in between must not throw the finished copy away.
        health::schedule_rebuild(&pc.app, true).unwrap();
        for _ in 0..2 {
            health::run_pending(&pc.app, &db_path);
            db::init_test_db(&db_path).unwrap();
            assert_eq!(pc.rows(), 40, "step {step}");
        }
        let notice = health::last_repair(&pc.app).unwrap();
        assert_eq!(
            (notice.rows_recovered, notice.rows_unreadable),
            (40, Some(3))
        );
        assert_eq!(fs::read(&damaged).unwrap(), original, "step {step}");
        assert!(!pc.file(PENDING).exists() && !rebuilt.exists());
    }
}

#[test]
fn a_rebuild_killed_while_copying_starts_over() {
    let pc = Computer::new("pc");
    pc.fill(40, "2026-10-20 10:00:00");
    fs::write(
        pc.app.db_path().with_extension("db.rebuilt"),
        b"half a copy",
    )
    .unwrap();
    health::schedule_rebuild(&pc.app, false).unwrap();
    health::run_pending(&pc.app, &pc.app.db_path());
    assert_eq!(pc.rows(), 40);
    let notice = health::last_repair(&pc.app).unwrap();
    assert_eq!(notice.rows_unreadable, Some(0));
    // The marker an older version wrote has no `swap`; an unreadable one still counts.
    fs::write(pc.file(PENDING), b"{\"requestedAt\":\"x\"").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1100));
    health::run_pending(&pc.app, &pc.app.db_path());
    assert_eq!(pc.rows(), 40);
    assert!(!pc.file(PENDING).exists());
}

#[test]
fn a_rebuilt_ledger_still_leaves_out_what_was_cleaned_up() {
    let pc = Computer::new("pc");
    pc.fill(5, "2026-01-05 10:00:00");
    cleanup_db_impl(&pc.app, "2026-02-01".to_string()).unwrap();
    pc.rebuild_unopenable();
    db::init_test_db(&pc.app.db_path()).unwrap();
    let log = |key: &str, timestamp: &str| crate::scanner::types::LogRecord {
        tool: "claude".to_string(),
        model: "m".to_string(),
        input_tokens: 1,
        output_tokens: 1,
        cached_tokens: 0,
        cache_write_tokens: 0,
        timestamp: timestamp.to_string(),
        session_id: "s".to_string(),
        unique_key: key.to_string(),
        cost_usd: None,
        cumulative: false,
    };
    crate::scanner::runner::persist_scan_batch(
        &pc.app.db_path(),
        vec![
            log("old", "2026-01-05 10:00:00"),
            log("new", "2026-02-01 00:00:00"),
        ],
        vec![],
        vec![],
        None,
    )
    .unwrap();
    assert_eq!(pc.rows(), 1);
    assert_eq!(pc.input_of("new"), 1);
}

#[test]
fn restored_rows_from_before_a_clean_up_stay() {
    let pc = Computer::new("pc");
    pc.fill(30, "2026-01-05 10:00:00");
    let bundle = pc.export();
    cleanup_db_impl(&pc.app, "2026-02-01".to_string()).unwrap();
    assert_eq!(pc.rows(), 0);
    let plan = preview(&pc.app, &pc.gateway, &bundle, "d".into()).unwrap();
    assert_eq!((plan.ledger.new, plan.ledger.cleaned_up), (30, 30));
    let sections = Sections {
        ledger: true,
        ..Sections::default()
    };
    for added in [30, 0] {
        let result = apply(
            &pc.app,
            &pc.gateway,
            &bundle,
            &sections,
            Conflict::KeepLocal,
            true,
        )
        .unwrap();
        assert_eq!(result.ledger_added, added);
    }
    // Neither a restart, a rebuild nor another scan takes them away again.
    db::init_test_db(&pc.app.db_path()).unwrap();
    health::schedule_rebuild(&pc.app, false).unwrap();
    health::run_pending(&pc.app, &pc.app.db_path());
    crate::scanner::runner::persist_scan_batch(&pc.app.db_path(), vec![], vec![], vec![], None)
        .unwrap();
    assert_eq!(pc.rows(), 30);
}

/// A schedule keeping `keep` files whose earlier backups are plain stand-ins.
struct Schedule {
    pc: Computer,
    secrets: MemorySecrets,
    dir: PathBuf,
    next: std::cell::Cell<u32>,
    /// Files are dated in the past until something goes wrong, then stay as
    /// written.
    healthy: std::cell::Cell<bool>,
}

impl Schedule {
    fn new(keep: u32) -> Self {
        let pc = Computer::new("pc");
        let secrets = MemorySecrets::default();
        let dir = pc.root.join("auto");
        auto::save(
            &pc.app,
            &secrets,
            auto::SaveAutoInput {
                enabled: true,
                dir: dir.to_string_lossy().to_string(),
                interval_hours: 24,
                keep,
                passphrase: Some(PASSPHRASE.to_string()),
            },
        )
        .unwrap();
        fs::create_dir_all(&dir).unwrap();
        Self {
            pc,
            secrets,
            dir,
            next: std::cell::Cell::new(1),
            healthy: std::cell::Cell::new(true),
        }
    }

    fn name(&self, day: u32) -> String {
        format!(
            "{}200101{day:02}-000000.{EXTENSION}",
            auto::computer_prefix(&self.pc.app)
        )
    }

    /// Backs up; while healthy, each file is dated a day after the last.
    fn back_up(&self) {
        let path = auto::run_now(&self.pc.app, &self.pc.gateway, &self.secrets, FAST).unwrap();
        if self.healthy.get() {
            let name = self.name(self.next.replace(self.next.get() + 1));
            fs::rename(path, self.dir.join(name)).unwrap();
        }
    }

    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = list_files(&self.dir)
            .unwrap()
            .into_iter()
            .map(|file| file.name)
            .collect();
        names.sort();
        names
    }

    fn hold(&self) -> Option<Hold> {
        auto::load(&self.pc.app).rotation.hold
    }

    fn rebuild_unopenable(&self) {
        self.healthy.set(false);
        self.pc.rebuild_unopenable();
    }

    fn lose_rows(&self, timestamp: &str) {
        self.healthy.set(false);
        self.pc
            .conn()
            .execute("DELETE FROM token_logs WHERE timestamp = ?1", [timestamp])
            .unwrap();
    }
}

#[test]
fn backups_from_before_a_loss_are_held_and_the_folder_stays_bounded() {
    let schedule = Schedule::new(2);
    schedule.pc.fill(100, "2026-10-20 10:00:00");
    for _ in 0..3 {
        schedule.back_up();
    }
    // Pruned right after each backup, so only the newest two are left.
    let good = schedule.names();
    assert_eq!(good.len(), 2);
    assert_eq!(schedule.hold(), None);

    schedule.lose_rows("2026-10-20 10:00:00");
    // New usage since does not hide the loss.
    schedule.pc.fill(500, "2026-10-25 10:00:00");
    for _ in 0..5 {
        schedule.back_up();
        let names = schedule.names();
        assert!(good.iter().all(|name| names.contains(name)), "{names:?}");
        assert!(names.len() <= 4, "{names:?}");
    }
    let hold = schedule.hold().unwrap();
    assert_eq!(
        (hold.reason, hold.missing),
        (HoldReason::FewerRows, Some(100))
    );

    // The rows come back: the next backup prunes as usual.
    schedule.pc.fill(100, "2026-10-20 10:00:00");
    schedule.back_up();
    assert_eq!(schedule.hold(), None);
    assert_eq!(schedule.names().len(), 2);
}

#[test]
fn cleaning_up_old_rows_holds_nothing() {
    let schedule = Schedule::new(2);
    schedule.pc.fill(100, "2026-01-20 10:00:00");
    schedule.pc.fill(30, "2026-10-20 10:00:00");
    schedule.back_up();
    schedule.back_up();
    cleanup_db_impl(&schedule.pc.app, "2026-02-01".to_string()).unwrap();
    schedule.back_up();
    assert_eq!(schedule.hold(), None);
    assert_eq!(schedule.names().len(), 2);
    // A loss after the clean-up is noticed again.
    schedule.lose_rows("2026-10-20 10:00:00");
    schedule.back_up();
    assert_eq!(schedule.hold().unwrap().missing, Some(30));
}

#[test]
fn cleaning_up_during_a_hold_still_lets_the_rows_coming_back_end_it() {
    let schedule = Schedule::new(2);
    schedule.pc.fill(100, "2026-01-20 10:00:00");
    schedule.pc.fill(100, "2026-10-20 10:00:00");
    schedule.back_up();
    schedule.back_up();
    schedule.lose_rows("2026-10-20 10:00:00");
    schedule.back_up();
    assert_eq!(schedule.hold().unwrap().missing, Some(100));

    // The cleaned rows are neither a loss nor a sign that the others are back.
    cleanup_db_impl(&schedule.pc.app, "2026-02-01".to_string()).unwrap();
    schedule.back_up();
    assert_eq!(schedule.hold().unwrap().missing, Some(100));

    schedule.pc.fill(100, "2026-10-20 10:00:00");
    schedule.back_up();
    assert_eq!(schedule.hold(), None);
    assert_eq!(schedule.names().len(), 2);
}

#[test]
fn a_rebuild_with_nothing_to_compare_holds_until_the_user_settles_it() {
    let schedule = Schedule::new(2);
    schedule.pc.fill(50, "2026-10-20 10:00:00");
    let bundle = schedule.pc.export();
    // Backups an older version made, before counts were recorded.
    let old: Vec<String> = (1..=2)
        .map(|_| schedule.name(schedule.next.replace(schedule.next.get() + 1)))
        .collect();
    for name in &old {
        fs::write(schedule.dir.join(name), b"x").unwrap();
    }
    let keeps_old = |schedule: &Schedule| {
        let names = schedule.names();
        old.iter().all(|name| names.contains(name))
    };
    schedule.rebuild_unopenable();
    for _ in 0..3 {
        schedule.back_up();
    }
    let hold = schedule.hold().unwrap();
    assert_eq!((hold.reason, hold.missing), (HoldReason::Rebuilt, None));
    assert!(keeps_old(&schedule));

    let sections = Sections {
        ledger: true,
        ..Sections::default()
    };
    apply(
        &schedule.pc.app,
        &schedule.pc.gateway,
        &bundle,
        &sections,
        Conflict::KeepLocal,
        true,
    )
    .unwrap();
    assert_eq!(schedule.hold(), None);
    schedule.back_up();
    // The same rebuild is not held a second time.
    assert_eq!(schedule.hold(), None);
    assert!(!keeps_old(&schedule));
    assert_eq!(schedule.names().len(), 2);
}

#[test]
fn a_rebuild_is_settled_once_the_rows_are_counted_again() {
    let schedule = Schedule::new(2);
    schedule.pc.fill(50, "2026-10-20 10:00:00");
    schedule.back_up();
    schedule.back_up();
    schedule.rebuild_unopenable();
    schedule.back_up();
    let hold = schedule.hold().unwrap();
    assert_eq!((hold.reason, hold.missing), (HoldReason::Rebuilt, Some(50)));
    // The scan found every row in the tools' own logs.
    schedule.pc.fill(50, "2026-10-20 10:00:00");
    schedule.back_up();
    assert_eq!(schedule.hold(), None);
}

#[test]
fn the_user_can_let_held_backups_go() {
    let schedule = Schedule::new(2);
    schedule.pc.fill(50, "2026-10-20 10:00:00");
    schedule.back_up();
    schedule.back_up();
    schedule.lose_rows("2026-10-20 10:00:00");
    schedule.pc.fill(1, "2026-10-21 10:00:00");
    schedule.back_up();
    schedule.back_up();
    assert_eq!(schedule.names().len(), 4);
    let view = auto::resume_pruning(&schedule.pc.app, &schedule.secrets).unwrap();
    assert_eq!(view.config.rotation.hold, None);
    schedule.back_up();
    assert_eq!(schedule.hold(), None);
    assert_eq!(schedule.names().len(), 2);
}

#[test]
fn a_schedule_saved_by_another_version_still_loads() {
    let schedule = Schedule::new(2);
    let path = schedule.pc.file("local-backup-v1.json");
    // Written before rows were counted.
    fs::write(
        &path,
        r#"{"enabled":true,"dir":"/b","intervalHours":72,"keep":5}"#,
    )
    .unwrap();
    let config = auto::load(&schedule.pc.app);
    assert_eq!(
        (config.enabled, config.interval_hours, config.keep),
        (true, 72, 5)
    );
    assert!(config.rotation == Default::default());
}
