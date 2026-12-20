//! 取数测试：今日/昨日同期/趋势/热力图的读库结果，以及读失败时的哨兵值。

use super::*;
use chrono::NaiveDate;
use rusqlite::params;
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_db_path() -> std::path::PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system time before UNIX epoch")
        .as_nanos();
    std::env::temp_dir().join(format!("tokenledger-wallpaper-{nanos}.db"))
}

#[test]
fn fetch_stats_uses_effective_tokens_without_cached_volume() {
    let db_path = temp_db_path();
    let conn = rusqlite::Connection::open(&db_path).expect("open temp database");
    conn.execute_batch(
        "CREATE TABLE token_logs (
            tool TEXT NOT NULL,
            model TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cached_tokens INTEGER NOT NULL DEFAULT 0,
            timestamp TEXT NOT NULL
        );",
    )
    .expect("create token_logs table");

    // T10.195 review P2-3 added an inclusive `<= now` upper bound to
    // every "today" query. This test (unlike every other one in this
    // module) exercises the public `fetch_stats` wrapper, which calls
    // `Local::now()` itself rather than a pinned clock, so these rows
    // must be timestamped safely in the past relative to the REAL wall
    // clock the test happens to run under -- a fixed "09:15/09:45" wall
    // time would fail whenever the suite runs before 09:45 local time.
    // Four and two seconds before "now" clear that bound regardless of
    // the hour, at the cost of a theoretical (~4-in-86400-seconds) flake
    // if the suite starts in the first moments of a new day or hour.
    let now = Local::now();
    let row_a_time = now - Duration::seconds(4);
    let row_b_time = now - Duration::seconds(2);
    let today = now.format("%Y-%m-%d").to_string();
    let hour = row_a_time.hour() as usize;
    conn.execute(
        "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens, timestamp)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            "claude",
            "claude-test",
            100,
            50,
            900,
            row_a_time.format("%Y-%m-%d %H:%M:%S").to_string()
        ],
    )
    .expect("insert cached claude row");
    conn.execute(
        "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens, timestamp)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            "codex",
            "codex-test",
            20,
            30,
            400,
            row_b_time.format("%Y-%m-%d %H:%M:%S").to_string()
        ],
    )
    .expect("insert cached codex row");
    drop(conn);

    let stats = fetch_stats(&db_path);
    let _ = fs::remove_file(&db_path);

    assert_eq!(stats.today_total, 200);
    assert_eq!(stats.today_requests, 2);
    assert_eq!(stats.hourly_trend[hour], 200);
    assert_eq!(
        stats.tool_distribution,
        vec![("claude".to_string(), 150), ("codex".to_string(), 50)]
    );
    assert!(stats
        .heatmap
        .iter()
        .any(|(date, total)| date == &today && *total == 200));
}

/// Creates a fresh temp SQLite database with the `token_logs` schema and
/// the given `(tool, model, input_tokens, output_tokens, timestamp)` rows.
fn make_db(rows: &[(&str, &str, i64, i64, &str)]) -> std::path::PathBuf {
    let db_path = temp_db_path();
    let conn = rusqlite::Connection::open(&db_path).expect("open temp database");
    conn.execute_batch(
        "CREATE TABLE token_logs (
            tool TEXT NOT NULL,
            model TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cached_tokens INTEGER NOT NULL DEFAULT 0,
            timestamp TEXT NOT NULL
        );",
    )
    .expect("create token_logs table");
    for (tool, model, input, output, timestamp) in rows {
        conn.execute(
            "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens, timestamp)
             VALUES (?1, ?2, ?3, ?4, 0, ?5)",
            params![tool, model, input, output, timestamp],
        )
        .expect("insert row");
    }
    drop(conn);
    db_path
}

/// `now` as an injected `DateTime<Local>`, built from a `NaiveDateTime` so
/// tests never depend on the wall clock (T10.195 scope item 5).
fn at(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> DateTime<Local> {
    use chrono::TimeZone;
    let naive = NaiveDate::from_ymd_opt(y, mo, d)
        .expect("valid date")
        .and_hms_opt(h, mi, s)
        .expect("valid time");
    Local.from_local_datetime(&naive).single().expect(
        "test instant must be unambiguous in the host's local timezone (Asia/Shanghai has no DST)",
    )
}

// ---- Yesterday-cutoff window: pure function (T10.190 plan §4 P9) ----

#[test]
fn yesterday_window_cuts_at_the_exact_time_of_day_including_edges() {
    let mid_afternoon = NaiveDate::from_ymd_opt(2026, 9, 26)
        .unwrap()
        .and_hms_opt(14, 5, 30)
        .unwrap();
    assert_eq!(
        yesterday_same_time_window(mid_afternoon),
        (
            "2026-09-25 00:00:00".to_string(),
            "2026-09-25 14:05:30".to_string()
        )
    );

    // Midnight: today has had 0 minutes, so the only fair baseline is 0
    // minutes of yesterday too -- the window collapses to empty.
    let midnight = NaiveDate::from_ymd_opt(2026, 9, 26)
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap();
    let (from, to) = yesterday_same_time_window(midnight);
    assert_eq!(
        from, to,
        "midnight must produce an empty (zero-width) window"
    );
    assert_eq!(from, "2026-09-25 00:00:00");

    // One second before midnight: nearly the whole day counts.
    let last_second = NaiveDate::from_ymd_opt(2026, 9, 26)
        .unwrap()
        .and_hms_opt(23, 59, 59)
        .unwrap();
    assert_eq!(
        yesterday_same_time_window(last_second),
        (
            "2026-09-25 00:00:00".to_string(),
            "2026-09-25 23:59:59".to_string()
        )
    );

    // Year rollover: "yesterday" must land on Dec 31 of the PREVIOUS year.
    let new_year = NaiveDate::from_ymd_opt(2026, 1, 1)
        .unwrap()
        .and_hms_opt(0, 30, 0)
        .unwrap();
    assert_eq!(
        yesterday_same_time_window(new_year),
        (
            "2025-12-31 00:00:00".to_string(),
            "2025-12-31 00:30:00".to_string()
        )
    );
}

#[test]
fn yesterday_window_string_construction_is_unaffected_by_a_real_dst_transition() {
    // Regression guard for using `.naive_local()` (plain wall-clock
    // fields) rather than `.naive_utc()` or any other UTC-touching path:
    // feeding a real DST-transition instant through a timezone-aware
    // `DateTime<Tz>::naive_local()` must yield exactly the plain
    // date/time answer, with no leftover UTC-offset artefact. This machine
    // runs Asia/Shanghai (no DST), so `chrono_tz::America::New_York` (an
    // already-linked dependency, used elsewhere in this crate) stands in
    // for a real DST-observing host. 2026-03-08 is the US spring-forward
    // day (02:00 -> 03:00); 2026-11-01 is the US fall-back day
    // (02:00 -> 01:00, the 01:xx hour occurs twice in wall-clock terms).
    use chrono::TimeZone;
    use chrono_tz::America::New_York;

    let day_after_spring_forward = New_York.with_ymd_and_hms(2026, 3, 9, 9, 30, 0).unwrap();
    assert_eq!(
        yesterday_same_time_window(day_after_spring_forward.naive_local()),
        (
            "2026-03-08 00:00:00".to_string(),
            "2026-03-08 09:30:00".to_string()
        )
    );

    let day_after_fall_back = New_York.with_ymd_and_hms(2026, 11, 2, 9, 30, 0).unwrap();
    assert_eq!(
        yesterday_same_time_window(day_after_fall_back.naive_local()),
        (
            "2026-11-01 00:00:00".to_string(),
            "2026-11-01 09:30:00".to_string()
        )
    );
}

#[test]
fn fetch_stats_at_cuts_yesterday_correctly_across_a_real_dst_transition() {
    // End-to-end companion to the string-construction test just above:
    // that one only calls `yesterday_same_time_window` directly with a
    // hand-built `NaiveDateTime`, so it would not catch a future
    // regression that swapped `fetch_stats_at`'s own `now.naive_local()`
    // for `now.naive_utc()` (this machine's Asia/Shanghai has no DST, so
    // a plain `at(...)` `DateTime<Local>` instant can never exercise that
    // swap). `fetch_stats_at` is generic over the timezone (P3-6)
    // specifically so a test can drive it with a real
    // `chrono_tz::America::New_York` instant instead.
    use chrono::TimeZone;
    use chrono_tz::America::New_York;

    // Spring-forward day (2026-03-08, 02:00 -> 03:00 local): "now" is the
    // day after, at 09:30 New York wall-clock time.
    let db_path = make_db(&[
        ("claude", "m", 100, 0, "2026-03-08 09:00:00"),
        ("claude", "m", 900, 0, "2026-03-08 15:00:00"),
        ("claude", "m", 50, 0, "2026-03-09 08:00:00"),
    ]);
    let now = New_York.with_ymd_and_hms(2026, 3, 9, 9, 30, 0).unwrap();
    let stats = fetch_stats_at(&db_path, now);
    let _ = fs::remove_file(&db_path);
    assert_eq!(
        stats.yesterday_total, 100,
        "only the pre-cutoff row must count across the spring-forward boundary"
    );
    assert_eq!(stats.yesterday_requests, 1);
    assert_eq!(stats.today_total, 50);

    // Fall-back day (2026-11-01, 02:00 -> 01:00 local, so 01:xx occurs
    // twice in wall-clock terms): "now" is the day after, at 09:30 New
    // York wall-clock time.
    let db_path = make_db(&[
        ("claude", "m", 200, 0, "2026-11-01 09:00:00"),
        ("claude", "m", 900, 0, "2026-11-01 15:00:00"),
        ("claude", "m", 60, 0, "2026-11-02 08:00:00"),
    ]);
    let now = New_York.with_ymd_and_hms(2026, 11, 2, 9, 30, 0).unwrap();
    let stats = fetch_stats_at(&db_path, now);
    let _ = fs::remove_file(&db_path);
    assert_eq!(
        stats.yesterday_total, 200,
        "only the pre-cutoff row must count across the fall-back boundary"
    );
    assert_eq!(stats.yesterday_requests, 1);
    assert_eq!(stats.today_total, 60);
}

// ---- Yesterday-cutoff window: end to end through fetch_stats_at ----

#[test]
fn fetch_stats_at_cuts_yesterday_at_the_same_time_of_day_as_now() {
    let db_path = make_db(&[
        // Yesterday, before the cutoff: must be counted.
        ("claude", "m", 100, 0, "2026-09-25 09:00:00"),
        // Yesterday, after the cutoff: must NOT be counted -- this is the
        // exact P9 bug (the old query ran to yesterday's midnight and
        // would have included this row).
        ("claude", "m", 900, 0, "2026-09-25 15:00:00"),
        // Today, before "now": counted as today's total.
        ("claude", "m", 50, 0, "2026-09-26 08:00:00"),
    ]);
    let stats = fetch_stats_at(&db_path, at(2026, 9, 26, 9, 30, 0));
    let _ = fs::remove_file(&db_path);

    assert_eq!(
        stats.yesterday_total, 100,
        "only the pre-cutoff row must count"
    );
    assert_eq!(stats.yesterday_requests, 1);
    assert_eq!(stats.today_total, 50);
}

#[test]
fn fetch_stats_at_includes_the_row_exactly_at_the_cutoff_instant() {
    // T10.195 review P2-3 (the reviewer's S6): the previous revision made
    // this bound exclusive, so a row timestamped exactly at yesterday's
    // cutoff instant did not count -- disagreeing with the dashboard's
    // own `comparison_period` (commands/mod.rs), which only skips a row
    // strictly outside `[window_start, window_end]` and so counts it. The
    // bound must be inclusive to match.
    let db_path = make_db(&[("claude", "m", 500, 0, "2026-09-25 09:30:00")]);
    let stats = fetch_stats_at(&db_path, at(2026, 9, 26, 9, 30, 0));
    let _ = fs::remove_file(&db_path);
    assert_eq!(stats.yesterday_total, 500);
    assert_eq!(stats.yesterday_requests, 1);
}

#[test]
fn fetch_stats_at_excludes_a_today_row_timestamped_after_now() {
    // T10.195 review P2-3 (the reviewer's S9): the dashboard's own
    // `query_bounds` caps `StatsRange::Today` at `current_end = now`, so a
    // row timestamped later than `now` (clock skew, or a seeded/backfilled
    // row ahead of the wall clock) must not inflate today's total,
    // requests, hourly trend, tool distribution or model ranking -- the
    // previous revision had no upper bound on any of these four "today"
    // queries at all.
    let db_path = make_db(&[
        ("claude", "m", 100, 0, "2026-09-26 09:00:00"), // before now: counted
        ("codex", "m2", 900, 0, "2026-09-26 15:00:00"), // after now: must NOT count
    ]);
    let stats = fetch_stats_at(&db_path, at(2026, 9, 26, 9, 30, 0));
    let _ = fs::remove_file(&db_path);

    assert_eq!(stats.today_total, 100);
    assert_eq!(stats.today_requests, 1);
    assert_eq!(stats.hourly_trend[15], 0, "the future hour must stay at 0");
    assert_eq!(
        stats.tool_distribution,
        vec![("claude".to_string(), 100)],
        "the future row's tool must not appear"
    );
    assert_eq!(
        stats.model_ranking,
        vec![("m".to_string(), 100)],
        "the future row's model must not appear"
    );
}

#[test]
fn fetch_stats_at_midnight_now_has_no_yesterday_baseline_even_with_data() {
    let db_path = make_db(&[
        ("claude", "m", 100, 0, "2026-09-25 00:00:01"),
        ("claude", "m", 200, 0, "2026-09-25 23:00:00"),
    ]);
    let stats = fetch_stats_at(&db_path, at(2026, 9, 26, 0, 0, 0));
    let _ = fs::remove_file(&db_path);

    assert_eq!(
        stats.yesterday_total, 0,
        "cutoff at 00:00:00 must exclude the whole of yesterday"
    );
    assert_ne!(
        stats.yesterday_total, STAT_UNKNOWN,
        "this is a real, successfully-read zero, not a failed read"
    );
    assert_eq!(
        ChangeBadge::classify(stats.today_total, stats.yesterday_total),
        ChangeBadge::Flat,
        "both sides are a real, successfully-read 0"
    );
}

#[test]
fn fetch_stats_at_handles_a_duplicated_local_timestamp_deterministically() {
    // Simulates the wall-clock ambiguity a DST fall-back overlap produces:
    // two distinct real instants sharing one naive local timestamp string
    // (T10.190 plan §4 P9 edge cases). The query cannot tell them apart --
    // neither can any other timestamp-string query in this file -- so the
    // only property this asserts is that it does not panic, and both rows
    // are treated the same way (both counted, since the cutoff is after
    // their shared timestamp).
    let db_path = make_db(&[
        ("claude", "m", 111, 0, "2026-09-25 01:30:00"),
        ("codex", "m", 222, 0, "2026-09-25 01:30:00"),
    ]);
    let stats = fetch_stats_at(&db_path, at(2026, 9, 26, 2, 0, 0));
    let _ = fs::remove_file(&db_path);

    assert_eq!(stats.yesterday_total, 333);
    assert_eq!(stats.yesterday_requests, 2);
}

// ---- No baseline (a day with no records yesterday) ----

#[test]
fn fetch_stats_at_shows_no_baseline_when_yesterday_has_no_records_at_all() {
    let db_path = make_db(&[("claude", "m", 100, 0, "2026-09-26 09:00:00")]); // today only
    let stats = fetch_stats_at(&db_path, at(2026, 9, 26, 15, 0, 0));
    let _ = fs::remove_file(&db_path);

    assert_eq!(stats.yesterday_total, 0);
    assert_eq!(stats.today_total, 100);
    assert_eq!(
        ChangeBadge::classify(stats.today_total, stats.yesterday_total),
        ChangeBadge::New,
        "zero yesterday and a positive today must show 新增, not a percentage"
    );
}

// ---- draw_card: rounded-rect border at radius == half an extent (T10.210) ----

#[test]
fn draw_card_borders_the_whole_ring_when_radius_equals_both_half_extents() {
    // Reproduces the bug (T10.195 review follow-up / root R-58, R-65): the
    // old border test branched on `dx > 0 && dy > 0` to decide "am I in
    // the rounded corner", using `dx = |px-cx| - (half_w - r_f)` etc. When
    // `radius` equals a half-extent (a full capsule -- both the
    // model-ranking bar and the change-pill background draw with
    // `radius = height / 2`), that axis's term is always >= 0, so nearly
    // every pixel took the "corner" branch; for a fully round shape
    // (radius == half_w == half_h, e.g. this circle, or any stubby
    // capsule close to it) that branch's own 0.75px-inset re-derivation of
    // the same threshold only lit up within a sliver of the four
    // axis-aligned points, leaving the diagonal portions of the ring
    // undrawn (shown as "fill" -- transparent for a track-only shape, so
    // the ring effectively failed to draw at all there).
    let mut img: RgbaImage = ImageBuffer::new(40, 40);
    let border = Rgba([220, 40, 40, 255]);
    draw_card(&mut img, (0, 0, 40, 40), 20, Rgba([0, 0, 0, 0]), border);

    // The four axis-aligned edge points, 1px in from the true boundary
    // (already correct before this fix).
    assert_eq!(*img.get_pixel(20, 1), border, "top edge");
    assert_eq!(*img.get_pixel(20, 39), border, "bottom edge");
    assert_eq!(*img.get_pixel(1, 20), border, "left edge");
    assert_eq!(*img.get_pixel(39, 20), border, "right edge");

    // The four 45-degree diagonal points -- on a radius-20 circle
    // centred at (20, 20), (20 + 14, 20 + 14) etc. sit ~0.2px inside the
    // true boundary (14*sqrt(2) ~= 19.8), so they belong to the border
    // ring too. The old formula left these as untouched fill.
    assert_eq!(*img.get_pixel(34, 34), border, "bottom-right diagonal");
    assert_eq!(*img.get_pixel(6, 34), border, "bottom-left diagonal");
    assert_eq!(*img.get_pixel(34, 6), border, "top-right diagonal");
    assert_eq!(*img.get_pixel(6, 6), border, "top-left diagonal");

    // Deep interior (dead centre) and well outside the circle both stay
    // untouched (fill is transparent here) -- the fix must not turn the
    // whole shape into a border either.
    assert_eq!(img.get_pixel(20, 20)[3], 0, "centre must stay untouched");
    assert_eq!(
        img.get_pixel(0, 0)[3],
        0,
        "outside the circle must stay untouched"
    );
}

#[test]
fn draw_card_fills_the_body_of_a_wide_capsule_and_clamps_an_oversized_radius() {
    // The model-ranking bar and change-pill track draw a *wide* capsule
    // (radius = height / 2, width >> height). Its straight middle run
    // must be solid fill, not border, and a radius the caller
    // over-specifies (bigger than either half-extent) must be clamped
    // rather than producing a malformed shape.
    let mut img: RgbaImage = ImageBuffer::new(200, 40);
    let fill = Rgba([10, 200, 10, 255]);
    let border = Rgba([200, 10, 10, 255]);
    // radius (30) exceeds half_h (20): must clamp to 20, not misbehave.
    draw_card(&mut img, (0, 0, 200, 40), 30, fill, border);

    assert_eq!(*img.get_pixel(100, 20), fill, "dead centre of the long run");
    assert_eq!(
        *img.get_pixel(60, 20),
        fill,
        "well inside, away from either rounded end"
    );
    assert_eq!(*img.get_pixel(100, 0), border, "top edge, mid-length");
    assert_eq!(
        img.get_pixel(0, 0)[3],
        0,
        "rounded-off bounding-box corner stays untouched"
    );
}

// ---- ChangeBadge (T10.195 review P2-1) ----

#[test]
fn change_badge_classifies_unknown_new_flat_and_directional_cases() {
    // Either side unknown.
    assert_eq!(
        ChangeBadge::classify(STAT_UNKNOWN, 100),
        ChangeBadge::Unknown,
        "today failed to read"
    );
    assert_eq!(
        ChangeBadge::classify(100, STAT_UNKNOWN),
        ChangeBadge::Unknown,
        "yesterday failed to read"
    );
    assert_eq!(
        ChangeBadge::classify(STAT_UNKNOWN, STAT_UNKNOWN),
        ChangeBadge::Unknown
    );

    // 0 / 0: yesterday is a real 0 baseline and today is also 0 -- flat,
    // not "new" (today is not > 0) and not unknown (root's "0/0" case).
    assert_eq!(ChangeBadge::classify(0, 0), ChangeBadge::Flat);

    // 0 / positive: today dropped to a real, successfully-read 0 -- a
    // genuine, computable -100% change, not "unknown" or "new".
    assert_eq!(ChangeBadge::classify(0, 100), ChangeBadge::Down(-100.0));

    // Positive yesterday of 0: new.
    assert_eq!(ChangeBadge::classify(100, 0), ChangeBadge::New);

    // Equal, both positive: flat.
    assert_eq!(ChangeBadge::classify(100, 100), ChangeBadge::Flat);

    // +-0.01%: inside the 0.05% "flat" band on both sides of zero.
    assert_eq!(ChangeBadge::classify(10_001, 10_000), ChangeBadge::Flat);
    assert_eq!(ChangeBadge::classify(9_999, 10_000), ChangeBadge::Flat);

    // Directional cases.
    assert_eq!(ChangeBadge::classify(120, 100), ChangeBadge::Up(20.0));
    match ChangeBadge::classify(80, 100) {
        ChangeBadge::Down(pct) => assert!((pct - (-20.0)).abs() < 1e-9),
        other => panic!("expected Down(-20.0), got {other:?}"),
    }
}

// T10.210 (T10.195 review P3-8): the cloud RPC's own "cannot prove a
// baseline" 0/0 must classify as `BaselineMissing`, not `Unknown` — the
// read succeeded, unlike a genuine read failure.
#[test]
fn change_badge_classifies_cloud_baseline_missing_separately_from_unknown() {
    assert_eq!(
        ChangeBadge::classify(500, STAT_BASELINE_MISSING),
        ChangeBadge::BaselineMissing,
    );
    // Still distinguishable from a genuine read failure on either side.
    assert_ne!(ChangeBadge::BaselineMissing, ChangeBadge::Unknown);
    assert_eq!(
        ChangeBadge::classify(STAT_UNKNOWN, STAT_BASELINE_MISSING),
        ChangeBadge::Unknown,
        "today failing to read still wins over a baseline-missing yesterday"
    );
}

#[test]
fn change_badge_text_matches_the_dashboards_formatting_rules() {
    assert_eq!(ChangeBadge::Unknown.text(), "不可得");
    assert_eq!(ChangeBadge::BaselineMissing.text(), "基线缺失");
    assert_eq!(ChangeBadge::New.text(), "新增");
    assert_eq!(ChangeBadge::Flat.text(), "持平");
    // 20% is >= 10%, so it rounds to an integer (no decimal), same as
    // the dashboard's formatChangePercent.
    assert_eq!(ChangeBadge::Up(20.0).text(), "+20% ↑");
    assert_eq!(ChangeBadge::Down(-20.0).text(), "−20% ↓");

    // The fixture's own S1 scenario (960,822 today vs 1,155,624
    // yesterday-full-day, T10.195 review §四): magnitude 16.858...%,
    // >= 10% so it rounds to an integer -- "−16.9%" (this task's own
    // one-decimal display) becomes "−17%" (the dashboard's
    // formatChangePercent), matching root's "−16.9% → −17%" example.
    assert_eq!(ChangeBadge::classify(960_822, 1_155_624).text(), "−17% ↓");

    // U+2212 MINUS SIGN, never an ASCII hyphen.
    assert!(ChangeBadge::Down(-5.0).text().starts_with('\u{2212}'));
    assert!(!ChangeBadge::Down(-5.0).text().contains('-'));
}

#[test]
fn format_change_magnitude_rounds_to_an_integer_at_ten_percent() {
    assert_eq!(format_change_magnitude(9.94), "9.9");
    assert_eq!(format_change_magnitude(-9.94), "9.9");
    assert_eq!(format_change_magnitude(10.0), "10");
    assert_eq!(format_change_magnitude(16.858), "17");
    assert_eq!(format_change_magnitude(-16.858), "17");
    assert_eq!(format_change_magnitude(100.0), "100");
}

// ---- Unknown fields (a read failure is never drawn as 0) ----

#[test]
fn fetch_stats_at_reports_unknown_not_zero_when_the_table_is_missing() {
    let db_path = temp_db_path();
    // Open (creating an empty, valid SQLite file) but never create
    // token_logs: every query below must fail to prepare, and every
    // scalar field must stay at STAT_UNKNOWN rather than read back as 0.
    drop(rusqlite::Connection::open(&db_path).expect("open temp database"));

    let stats = fetch_stats_at(&db_path, at(2026, 9, 26, 9, 0, 0));
    let _ = fs::remove_file(&db_path);

    assert_eq!(stats.today_total, STAT_UNKNOWN);
    assert_eq!(stats.today_requests, STAT_UNKNOWN);
    assert_eq!(stats.yesterday_total, STAT_UNKNOWN);
    assert_eq!(stats.yesterday_requests, STAT_UNKNOWN);
    assert_eq!(format_known_tokens(stats.today_total), UNKNOWN_TEXT);
    assert_eq!(format_known_count(stats.today_requests), UNKNOWN_TEXT);
    assert_eq!(
        ChangeBadge::classify(stats.today_total, stats.yesterday_total),
        ChangeBadge::Unknown
    );
}

#[test]
fn format_known_helpers_treat_a_real_zero_and_a_failed_read_differently() {
    assert_eq!(format_known_tokens(0), "0", "a real zero must stay 0");
    assert_eq!(format_known_tokens(1_234_000), format_tokens(1_234_000));
    assert_eq!(format_known_tokens(STAT_UNKNOWN), UNKNOWN_TEXT);

    assert_eq!(format_known_count(0), "0");
    assert_eq!(format_known_count(42), "42");
    assert_eq!(format_known_count(STAT_UNKNOWN), UNKNOWN_TEXT);
}

// ---- metric_texts (T10.195 review P3-1) ----
//
// A minimal `WallStats` builder for these tests: only the four scalar
// fields matter, so the rest are filled with harmless empty/zero
// defaults (`generated_at` is unused by `metric_texts` itself).

fn wall_stats_scalars(
    today_total: i64,
    yesterday_total: i64,
    today_requests: i64,
    yesterday_requests: i64,
) -> WallStats {
    WallStats {
        today_total,
        yesterday_total,
        today_requests,
        yesterday_requests,
        hourly_trend: vec![0; 24],
        yesterday_hourly_trend: vec![0; 24],
        tool_distribution: Vec::new(),
        model_ranking: Vec::new(),
        heatmap: Vec::new(),
        generated_at: at(2026, 9, 26, 12, 0, 0),
    }
}

#[test]
fn metric_texts_shows_unknown_not_zero_when_a_read_failed() {
    // The reviewer's FI-4 (rendering STAT_UNKNOWN as a plain 0) must trip
    // this test: it is the one place both the desktop KPI row and the
    // lock-screen summary card get their card text from.
    let stats = wall_stats_scalars(STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN);
    let texts = metric_texts(&stats);
    assert_eq!(texts.token_value, UNKNOWN_TEXT);
    assert_eq!(texts.token_badge, UNKNOWN_TEXT);
    assert_eq!(texts.record_value, UNKNOWN_TEXT);
    assert_eq!(texts.record_badge, UNKNOWN_TEXT);
}

#[test]
fn metric_texts_shows_a_real_zero_as_flat_not_unknown() {
    let stats = wall_stats_scalars(0, 0, 0, 0);
    let texts = metric_texts(&stats);
    assert_eq!(texts.token_value, "0");
    assert_eq!(texts.token_badge, "持平");
    assert_eq!(texts.record_value, "0");
    assert_eq!(texts.record_badge, "持平");
}

#[test]
fn metric_texts_shows_new_when_yesterday_is_zero_and_today_is_positive() {
    let stats = wall_stats_scalars(500, 0, 12, 0);
    let texts = metric_texts(&stats);
    assert_eq!(texts.token_value, format_tokens(500));
    assert_eq!(texts.token_badge, "新增");
    assert_eq!(texts.record_value, "12");
    assert_eq!(texts.record_badge, "新增");
}

#[test]
fn metric_texts_shows_flat_when_today_equals_yesterday() {
    let stats = wall_stats_scalars(500, 500, 12, 12);
    let texts = metric_texts(&stats);
    assert_eq!(texts.token_value, format_tokens(500));
    assert_eq!(texts.token_badge, "持平");
    assert_eq!(texts.record_value, "12");
    assert_eq!(texts.record_badge, "持平");
}

// ---- Wording (T10.195 scope item 3) ----

#[test]
fn wording_matches_the_current_terminology_not_the_retired_labels() {
    assert_eq!(METRIC_LABEL_EFFECTIVE_TOKENS, "有效 Token");
    assert_eq!(METRIC_LABEL_RECORD_COUNT, "记录数");
    assert_eq!(COMPARE_LABEL, "较昨日同期");
    assert_eq!(UNKNOWN_TEXT, "不可得");
    for retired in [
        "今日消耗",
        "今日使用",
        "请求次数",
        "较昨日",
        "对比昨日",
        "vs 昨日",
    ] {
        assert_ne!(METRIC_LABEL_EFFECTIVE_TOKENS, retired);
        assert_ne!(METRIC_LABEL_RECORD_COUNT, retired);
        assert_ne!(COMPARE_LABEL, retired);
    }
}

// ---- Non-tool colour mapping (T10.195 scope item 1; inverted by the
// T10.195 review P3-4 fix round) ----

#[test]
fn non_tool_accents_are_not_sourced_from_the_palette_b_slot_table_except_primary() {
    // ACCENT_* must NOT alias the tool-identity slot table (T10.195
    // review P3-4: the original revision aliased ACCENT_VIOLET/
    // ACCENT_TEAL to slots 2/3, so a non-tool background glow and the
    // model-ranking bar/title silently carried an actual tool's identity
    // colour, diluting GLB-05). ACCENT_PRIMARY is the sole accepted
    // exception: it deliberately matches slot 1 (user decision U-4,
    // T10.187) — but is still its own independent literal, not an alias,
    // so it cannot drift silently if the slot table ever changes.
    assert_eq!(ACCENT_PRIMARY, TOOL_CHART_SLOT_COLORS_DARK[0]);
    for (index, &slot_color) in TOOL_CHART_SLOT_COLORS_DARK.iter().enumerate() {
        if index == 0 {
            continue; // ACCENT_PRIMARY's accepted exception, asserted above.
        }
        for accent in [ACCENT_PRIMARY, ACCENT_AXIS, ACCENT_NEUTRAL] {
            assert_ne!(
                accent,
                slot_color,
                "non-tool accent {:?} must not equal tool chart slot {} ({:?})",
                accent,
                index + 1,
                slot_color
            );
        }
    }
    // ACCENT_NEUTRAL aliasing the "other" bucket (not a numbered slot) is
    // intentional (DESIGN §4.4) and unaffected by the rule above.
    assert_eq!(ACCENT_NEUTRAL, TOOL_CHART_COLOR_OTHER_DARK);

    // None of the retired Apple colours are reachable through these names.
    let retired = [
        Rgba([10, 132, 255, 255]), // APPLE_BLUE
        Rgba([48, 209, 88, 255]),  // APPLE_GREEN
        Rgba([94, 92, 230, 255]),  // APPLE_INDIGO
        Rgba([191, 90, 242, 255]), // APPLE_PURPLE
        Rgba([255, 55, 95, 255]),  // APPLE_PINK
    ];
    for accent in [ACCENT_PRIMARY, ACCENT_AXIS, ACCENT_NEUTRAL] {
        for &old in &retired {
            assert_ne!(
                accent, old,
                "a non-tool accent must not be a retired Apple colour"
            );
        }
    }
}

// ---- WCAG contrast for the neutral pill fill / axis reference line ----
//
// Re-derives the figures recorded in docs/task-logs/T10.195/ directly in
// Rust, against every backdrop this file actually composites these
// accents over, so a future edit to an alpha or a backdrop colour trips a
// test instead of silently regressing an accessibility figure nobody
// reruns by hand. Matches the sRGB relative luminance / contrast-ratio
// formulas from WCAG 2.x §1.4.3/§1.4.11.

fn srgb_to_linear(c: u8) -> f64 {
    let cs = c as f64 / 255.0;
    if cs <= 0.04045 {
        cs / 12.92
    } else {
        ((cs + 0.055) / 1.055).powf(2.4)
    }
}

fn relative_luminance(c: Rgba<u8>) -> f64 {
    0.2126 * srgb_to_linear(c[0]) + 0.7152 * srgb_to_linear(c[1]) + 0.0722 * srgb_to_linear(c[2])
}

fn contrast_ratio(a: Rgba<u8>, b: Rgba<u8>) -> f64 {
    let la = relative_luminance(a);
    let lb = relative_luminance(b);
    let (lighter, darker) = if la >= lb { (la, lb) } else { (lb, la) };
    (lighter + 0.05) / (darker + 0.05)
}

/// Samples the REAL production lock-screen backdrop at 1920x1080 —
/// `draw_lockscreen_scene_background`'s decoded-and-cropped embedded
/// bitmap, not its procedural-gradient fallback (T10.195 review P3-5: the
/// fallback only ever renders if the bitmap decode fails, which it does
/// not on any supported build). Returns the raw bitmap colour (opaque, no
/// card-fill blend yet) at the summary card's own top and bottom edges,
/// each averaged over a small patch so one noisy/grainy pixel cannot swing
/// the result. Callers blend the result with the card's own fill
/// (`Rgba([3, 10, 22, 176])`, alpha 176, matching `draw_card`'s
/// `blend_colors(pixel, fill, fill[3])`) to get the card's actual
/// composited colour.
fn lockscreen_card_bitmap_samples() -> (Rgba<u8>, Rgba<u8>) {
    let width = 1920u32;
    let height = 1080u32;
    let ui_sf = (width as f32 / 1920.0).min(height as f32 / 1080.0);
    let background = draw_lockscreen_scene_background(width, height, ui_sf);

    // Mirrors draw_lockscreen_wallpaper_image_with_stats's own card bounds.
    let px = |value: f32| -> i32 { (value * ui_sf).round() as i32 };
    let margin = px(72.0);
    let card_width = px(390.0);
    let card_height = px(436.0);
    let x2 = width as i32 - margin;
    let x1 = x2 - card_width;
    let y1 = ((height as i32 - card_height) / 2)
        .max(px(96.0))
        .min((height as i32 - card_height - px(48.0)).max(px(48.0)));
    let y2 = y1 + card_height;
    let center_x = (x1 + x2) / 2;

    let average_patch = |cx: i32, cy: i32| -> Rgba<u8> {
        let mut sums = [0u32; 3];
        let mut count = 0u32;
        for dy in -3..=3 {
            for dx in -3..=3 {
                let x = (cx + dx).clamp(0, width as i32 - 1) as u32;
                let y = (cy + dy).clamp(0, height as i32 - 1) as u32;
                let p = background.get_pixel(x, y);
                sums[0] += p[0] as u32;
                sums[1] += p[1] as u32;
                sums[2] += p[2] as u32;
                count += 1;
            }
        }
        Rgba([
            (sums[0] / count) as u8,
            (sums[1] / count) as u8,
            (sums[2] / count) as u8,
            255,
        ])
    };

    (
        average_patch(center_x, y1 + 4),
        average_patch(center_x, y2 - 4),
    )
}

#[test]
fn neutral_accent_alpha_clears_both_contrast_thresholds_on_the_desktop_panel() {
    // The two opaque surfaces NEUTRAL_ACCENT_ALPHA composites the change
    // pill over on the desktop: the KPI/trend panel fill at both gradient
    // stops (DESKTOP_CARD_FILL alpha 14 over BG_TOP/BG_BOTTOM —
    // reproduced here as literals so this test does not depend on that
    // private constant's current name). See the sibling test below for
    // the lock-screen card, sampled from the real embedded bitmap.
    let desktop_panel_top = blend_colors(Rgba([22, 22, 28, 255]), Rgba([255, 255, 255, 255]), 14);
    let desktop_panel_bottom = blend_colors(Rgba([6, 6, 10, 255]), Rgba([255, 255, 255, 255]), 14);

    for backdrop in [desktop_panel_top, desktop_panel_bottom] {
        let fill = blend_colors(backdrop, ACCENT_NEUTRAL, NEUTRAL_ACCENT_ALPHA);
        let fill_vs_backdrop = contrast_ratio(fill, backdrop);
        let text_vs_fill = contrast_ratio(TEXT_PRIMARY, fill);
        assert!(
            fill_vs_backdrop >= 3.0,
            "pill fill vs backdrop {:?} = {:.2}:1, needs >= 3:1 (graphic)",
            backdrop,
            fill_vs_backdrop
        );
        assert!(
            text_vs_fill >= 4.5,
            "TEXT_PRIMARY vs pill fill on backdrop {:?} = {:.2}:1, needs >= 4.5:1 (text)",
            backdrop,
            text_vs_fill
        );
    }
}

#[test]
fn neutral_accent_alpha_clears_both_contrast_thresholds_on_the_real_lockscreen_card() {
    // T10.195 review P3-5: the pre-fix-round version of this test
    // approximated the lock-screen card's backdrop with
    // `draw_lockscreen_scene_background`'s procedural-gradient fallback,
    // which the production path essentially never reaches (the embedded
    // bitmap decodes successfully on every supported build). This samples
    // the real decoded-and-cropped bitmap instead.
    let (top, bottom) = lockscreen_card_bitmap_samples();
    for bitmap_sample in [top, bottom] {
        let card_bg = blend_colors(bitmap_sample, Rgba([3, 10, 22, 255]), 176);
        let fill = blend_colors(card_bg, ACCENT_NEUTRAL, NEUTRAL_ACCENT_ALPHA);
        let fill_vs_backdrop = contrast_ratio(fill, card_bg);
        let text_vs_fill = contrast_ratio(TEXT_PRIMARY, fill);
        assert!(
            fill_vs_backdrop >= 3.0,
            "pill fill vs the real lock-screen card {:?} = {:.2}:1, needs >= 3:1 (graphic)",
            card_bg,
            fill_vs_backdrop
        );
        assert!(
            text_vs_fill >= 4.5,
            "TEXT_PRIMARY vs pill fill on the real lock-screen card {:?} = {:.2}:1, needs >= 4.5:1 (text)",
            card_bg,
            text_vs_fill
        );
    }
}

#[test]
fn axis_accent_alpha_clears_the_graphic_threshold_for_the_yesterday_line() {
    // The "yesterday" reference line/legend swatch (desktop trend panel's
    // dotted curve, lock-screen rhythm chart's dashed outline) draws
    // ACCENT_AXIS directly on the raw backdrop: the desktop's raw
    // gradient (no panel-fill overlay sits under the top trend panel) and
    // the lock screen's real embedded-bitmap card are the darkest cases.
    // No text is ever drawn on top of this line, so only the graphic
    // (>= 3:1) threshold applies (T10.195 review P3-4).
    let (top, bottom) = lockscreen_card_bitmap_samples();
    let lock_card_top = blend_colors(top, Rgba([3, 10, 22, 255]), 176);
    let lock_card_bottom = blend_colors(bottom, Rgba([3, 10, 22, 255]), 176);

    for backdrop in [
        Rgba([22, 22, 28, 255]), // BG_TOP
        Rgba([6, 6, 10, 255]),   // BG_BOTTOM
        lock_card_top,
        lock_card_bottom,
    ] {
        let line = blend_colors(backdrop, ACCENT_AXIS, AXIS_ACCENT_ALPHA);
        let line_vs_backdrop = contrast_ratio(line, backdrop);
        assert!(
            line_vs_backdrop >= 3.0,
            "yesterday line vs backdrop {:?} = {:.2}:1, needs >= 3:1 (graphic)",
            backdrop,
            line_vs_backdrop
        );
    }
}

#[test]
fn model_ranking_bar_fill_clears_the_graphic_threshold_against_its_track() {
    // The bar fill draws directly on top of its own track
    // (Rgba([70, 90, 125, 130]) over the panel), fully occluding it, so
    // the track — not the panel — is the fill's real adjacent colour.
    // A slot-2-aliased "violet" only reached ~2.78:1 there (a
    // pre-existing gap under the retired APPLE_PURPLE too, ~2.74:1);
    // ACCENT_PRIMARY is what the bar and its title dot use instead
    // (T10.195 review P3-4: not a tool-slot colour other than the
    // accepted primary/slot-1 exception).
    for panel in [
        blend_colors(BG_TOP, Rgba([255, 255, 255, 255]), 14),
        blend_colors(BG_BOTTOM, Rgba([255, 255, 255, 255]), 14),
    ] {
        let track = blend_colors(panel, Rgba([70, 90, 125, 255]), 130);
        let fill = blend_colors(track, ACCENT_PRIMARY, 235);
        let fill_vs_track = contrast_ratio(fill, track);
        assert!(
            fill_vs_track >= 3.0,
            "model-ranking bar fill vs track {:?} = {:.2}:1, needs >= 3:1 (graphic)",
            track,
            fill_vs_track
        );
    }
}

// ---- The change pill is neutral: pixel-level guard ----
//
// These two tests call load_system_font(); if this machine has none of
// the configured system fonts (it always does on the Windows dev/CI
// machine this task gates on), they skip rather than fail, since the
// colour-selection logic they guard is already covered without a font by
// `change_badge_classifies_unknown_new_flat_and_directional_cases`
// and `non_tool_accents_are_not_sourced_from_the_palette_b_slot_table_except_primary`.

#[test]
fn lockscreen_change_pill_fill_colour_is_identical_for_a_rise_and_a_fall() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);

    let mut up = RgbaImage::from_pixel(160, 40, bg);
    draw_lockscreen_badge(&mut up, &font, 4, 4, "+12.3%", 1.0);
    let mut down = RgbaImage::from_pixel(160, 40, bg);
    draw_lockscreen_badge(&mut down, &font, 4, 4, "-8.1%", 1.0);

    // The exact blended colour draw_card would have produced for the
    // pill's fill. Same alpha for the known and 不可得 cases (see
    // NEUTRAL_ACCENT_ALPHA's doc comment).
    let expected_fill = blend_colors(bg, ACCENT_NEUTRAL, NEUTRAL_ACCENT_ALPHA);
    let count = |img: &RgbaImage, colour: Rgba<u8>| img.pixels().filter(|&&p| p == colour).count();
    assert!(
        count(&up, expected_fill) > 20,
        "expected the neutral pill fill in the '+' render"
    );
    assert!(
        count(&down, expected_fill) > 20,
        "expected the SAME neutral pill fill in the '-' render"
    );
}

#[test]
fn desktop_metric_change_pill_fill_colour_is_identical_for_a_rise_and_a_fall() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 300, 220);

    let mut up = RgbaImage::from_pixel(300, 220, bg);
    draw_reference_metric(
        &mut up,
        &font,
        bounds,
        1.0,
        ReferenceMetricContent {
            title: "T",
            value: "1",
            subtitle: "",
            color: ACCENT_PRIMARY,
            badge_text: "+5.0% ↑",
        },
    );
    let mut down = RgbaImage::from_pixel(300, 220, bg);
    draw_reference_metric(
        &mut down,
        &font,
        bounds,
        1.0,
        ReferenceMetricContent {
            title: "T",
            value: "1",
            subtitle: "",
            color: ACCENT_PRIMARY,
            badge_text: "−5.0% ↓",
        },
    );

    let expected_fill = blend_colors(bg, ACCENT_NEUTRAL, NEUTRAL_ACCENT_ALPHA);
    let count = |img: &RgbaImage, colour: Rgba<u8>| img.pixels().filter(|&&p| p == colour).count();
    assert!(
        count(&up, expected_fill) > 20,
        "expected the neutral pill fill in the '+' render"
    );
    assert!(
        count(&down, expected_fill) > 20,
        "expected the SAME neutral pill fill in the '-' render"
    );
}

// ---- P2-2: every panel draws its frame plus one 「不可得」 line on a
// failed read -- never a curve, empty cells, bars, or a ring (T10.195
// review P2-2, root's fix-round item 3). Each test below renders the
// same panel-drawing function twice onto a flat, known canvas: once with
// STAT_UNKNOWN scalars, once with real, single-item data engineered so
// the data-ink pixel/region this test samples is unambiguous (one
// model/tool at 100% share). The unknown render must leave that exact
// pixel/region untouched; the known render must not -- which also proves
// the sampled coordinate is meaningful, rather than the first assertion
// passing vacuously because nothing was ever going to be drawn there.

#[test]
fn trend_panel_draws_no_curve_when_unknown_but_draws_one_when_known() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 700, 300);
    let sf = 1.0f32;
    // Mirrors draw_reference_trend_panel's own chart bbox formula so the
    // sampled region can never overlap the unconditional clock/date/
    // legend/now-marker "frame" drawn above and around it.
    let pad_x = (58.0 * sf) as i32;
    let bottom_pad = (46.0 * sf) as i32;
    let cx1 = pad_x + (30.0 * sf) as i32;
    let cy1 = (128.0 * sf) as i32;
    let cx2 = 700 - pad_x;
    let cy2 = 300 - bottom_pad;

    let mut unknown_stats =
        wall_stats_scalars(STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN);
    unknown_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    let mut unknown_img = RgbaImage::from_pixel(700, 300, bg);
    draw_reference_trend_panel(&mut unknown_img, &font, bounds, &unknown_stats, sf);

    let mut known_stats = wall_stats_scalars(500_000, 400_000, 900, 800);
    known_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    known_stats.hourly_trend = (0..24).map(|h| 1000 * (h + 1) as i64).collect();
    known_stats.yesterday_hourly_trend = (0..24).map(|h| 800 * (h + 1) as i64).collect();
    let mut known_img = RgbaImage::from_pixel(700, 300, bg);
    draw_reference_trend_panel(&mut known_img, &font, bounds, &known_stats, sf);

    // ACCENT_PRIMARY is drawn as today's curve at alpha 255 -- `draw_line`
    // gives its core (within thickness-1.0 of the exact centreline) full
    // alpha, so `blend_colors` reproduces it exactly regardless of
    // backdrop. Present somewhere in the plot band when known, absent
    // everywhere in it when unknown.
    let count_primary_in_bbox = |img: &RgbaImage| -> usize {
        let mut n = 0;
        for y in cy1..cy2 {
            for x in cx1..cx2 {
                if *img.get_pixel(x as u32, y as u32) == ACCENT_PRIMARY {
                    n += 1;
                }
            }
        }
        n
    };
    assert_eq!(
        count_primary_in_bbox(&unknown_img),
        0,
        "STAT_UNKNOWN must draw no curve pixels in the trend panel's plot band"
    );
    assert!(
        count_primary_in_bbox(&known_img) > 0,
        "a real reading must still draw today's curve (sanity check on the sampled band)"
    );
}

#[test]
fn model_ranking_panel_draws_no_bar_when_unknown_but_draws_one_when_known() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 800, 400);
    // sf = 1.0 makes `bar_h` exactly 4 and its rounding radius (bar_h/2)
    // exactly half that height -- a fully-rounded "stadium" shape with no
    // straight vertical run at all, which is `draw_card`'s own degenerate
    // case: every pixel (not just the true end caps) is then classified
    // as border, not fill, by its `on_border` distance field, so a
    // transparent border (as this bar and its track both pass) paints
    // nothing anywhere in the shape. sf = 2.0 keeps the bar tall enough
    // (8px, radius 4) to have a genuine flat interior, which is all this
    // test means to exercise; the possible sf = 1.0 rendering gap in
    // `draw_card` itself is out of scope here (not part of P2-2) and is
    // flagged separately.
    let sf = 2.0f32;
    // Mirrors draw_reference_model_ranking's own row/bar geometry.
    let pad = (24.0 * sf) as i32;
    let rank_col_w = (22.0 * sf) as i32;
    let name_x = pad + rank_col_w;
    let bar_offset_y = (28.0 * sf) as i32;
    let row_y_start = (58.0 * sf) as i32;
    let bar_h = 4.max((4.0 * sf) as i32);

    // `unknown_stats` carries the SAME non-empty `model_ranking` as
    // `known_stats` below, differing only in `today_total`/the other
    // scalars: `has_value` (which gates whether ANY track/bar draws at
    // all) depends only on `model_ranking` itself, not on
    // `today_total`, so if the STAT_UNKNOWN guard were the only thing
    // keeping this row from drawing, giving it real ranking data here
    // is what makes that removal actually show up as a track -- an
    // empty `model_ranking` would have kept the row blank either way
    // (via `has_value`, independently of the guard) and made this test
    // pass even with the guard deleted.
    let mut unknown_stats =
        wall_stats_scalars(STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN);
    unknown_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    unknown_stats.model_ranking = vec![("solo-model".to_string(), 1000)];
    let mut unknown_img = RgbaImage::from_pixel(800, 400, bg);
    draw_reference_model_ranking(&mut unknown_img, &font, bounds, &unknown_stats, sf);

    // A single model at 100% share of today's total: the fill spans the
    // entire track. Scan a box well inside the bar (clear of its rounded
    // end caps) rather than one hand-picked pixel, so the assertion does
    // not hinge on this test's own arithmetic being pixel-exact.
    let mut known_stats = wall_stats_scalars(1000, 900, 5, 4);
    known_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    known_stats.model_ranking = vec![("solo-model".to_string(), 1000)];
    let mut known_img = RgbaImage::from_pixel(800, 400, bg);
    draw_reference_model_ranking(&mut known_img, &font, bounds, &known_stats, sf);

    // The fill draws on top of the track (already blended onto `bg` at
    // its own alpha 130), not directly onto `bg` -- same double blend as
    // `model_ranking_bar_fill_clears_the_graphic_threshold_against_its_track`
    // above.
    let expected_track = blend_colors(bg, Rgba([70, 90, 125, 255]), 130);
    let expected_fill = blend_colors(expected_track, ACCENT_PRIMARY, 235);
    let box_x = (name_x + bar_h)..(name_x + bar_h + 40);
    let box_y = (row_y_start + bar_offset_y)..(row_y_start + bar_offset_y + bar_h);
    let count_in_box = |img: &RgbaImage, colour: Rgba<u8>| -> usize {
        let mut n = 0;
        for y in box_y.clone() {
            for x in box_x.clone() {
                if *img.get_pixel(x as u32, y as u32) == colour {
                    n += 1;
                }
            }
        }
        n
    };
    assert_eq!(
        count_in_box(&unknown_img, expected_track),
        0,
        "STAT_UNKNOWN must draw no bar (not even the empty track) in the model-ranking panel, even with real ranking data"
    );
    assert_eq!(
        count_in_box(&unknown_img, expected_fill),
        0,
        "STAT_UNKNOWN must draw no bar fill in the model-ranking panel"
    );
    assert!(
        count_in_box(&known_img, expected_fill) > 0,
        "a real reading must still draw the bar fill (sanity check on the sampled box)"
    );
}

#[test]
fn tool_distribution_panel_draws_no_ring_when_unknown_but_draws_one_when_known() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 400, 260);
    let sf = 1.0f32;
    // Mirrors draw_reference_tool_distribution's own ring geometry.
    let w = 400i32;
    let h = 260i32;
    let cx = (w as f32 * 0.31) as i32;
    let cy = (h as f32 * 0.56) as i32;
    let r_out = (34.0 * sf).max((w as f32 * 0.19).min(h as f32 * 0.34));
    let r_in = r_out * 0.68;
    let sample_x = cx as u32;
    let sample_y = (cy as f32 - (r_in + r_out) / 2.0) as u32;

    // `unknown_stats` carries the SAME non-empty `tool_distribution` as
    // `known_stats` below (differing only in `today_total`/the other
    // scalars): the panel's pre-existing "total <= 0" branch already
    // guarantees no ring for an EMPTY distribution regardless of the
    // STAT_UNKNOWN guard, so an empty fixture here would pass even with
    // that guard deleted.
    let mut unknown_stats =
        wall_stats_scalars(STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN);
    unknown_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    unknown_stats.tool_distribution = vec![("solo-tool".to_string(), 1000)];
    let mut unknown_img = RgbaImage::from_pixel(400, 260, bg);
    draw_reference_tool_distribution(&mut unknown_img, &font, bounds, &unknown_stats, sf);
    assert_eq!(
        *unknown_img.get_pixel(sample_x, sample_y),
        bg,
        "STAT_UNKNOWN must draw no donut ring in the tool-distribution panel, even with real tool data"
    );

    // A single tool at 100% share: the wedge covers the whole ring, so
    // straight up from centre is unambiguously inside it regardless of
    // the donut's own start-angle convention.
    let mut known_stats = wall_stats_scalars(1000, 900, 5, 4);
    known_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    known_stats.tool_distribution = vec![("solo-tool".to_string(), 1000)];
    let mut known_img = RgbaImage::from_pixel(400, 260, bg);
    draw_reference_tool_distribution(&mut known_img, &font, bounds, &known_stats, sf);
    assert_ne!(
        *known_img.get_pixel(sample_x, sample_y),
        bg,
        "a real reading must still draw the ring (sanity check on the sampled pixel)"
    );
}

#[test]
fn heatmap_panel_draws_no_cells_when_unknown_but_draws_one_when_known() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 900, 200);
    let sf = 1.0f32;
    let now = at(2026, 9, 26, 12, 0, 0);
    // Mirrors draw_reference_heatmap_panel's own grid/date geometry.
    let pad_x = (48.0 * sf) as i32;
    let legend_w = (118.0 * sf) as i32;
    let chart_x1 = pad_x;
    let chart_x2 = 900 - pad_x - legend_w;
    let chart_y1 = (76.0 * sf) as i32;
    let chart_y2 = 200 - (32.0 * sf) as i32;
    let avail_w = chart_x2 - chart_x1;
    let avail_h = chart_y2 - chart_y1;
    let sq = ((avail_w as f32 / (52.0 + 51.0 * 0.42)) as i32)
        .min((avail_h as f32 / (7.0 + 6.0 * 0.42)) as i32)
        .max(4);
    let gap = 1.max((sq as f32 * 0.42) as i32);
    let grid_w = 52 * sq + 51 * gap;
    let grid_h = 7 * sq + 6 * gap;
    let start_x = chart_x1 + 0.max((avail_w - grid_w) / 2);
    let start_y = chart_y1 + 0.max((avail_h - grid_h) / 2);
    let days_to_sunday = (now.weekday().number_from_sunday() as i64 - 1 + 7) % 7;
    let current_week_sunday = now - Duration::days(days_to_sunday);
    let start_date = current_week_sunday - Duration::weeks(51);
    let sample_x = (start_x + sq / 2) as u32;
    let sample_y = (start_y + sq / 2) as u32;

    let mut unknown_stats =
        wall_stats_scalars(STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN);
    unknown_stats.generated_at = now;
    let mut unknown_img = RgbaImage::from_pixel(900, 200, bg);
    draw_reference_heatmap_panel(&mut unknown_img, &font, bounds, &unknown_stats, sf);
    assert_eq!(
        *unknown_img.get_pixel(sample_x, sample_y),
        bg,
        "STAT_UNKNOWN must draw no heatmap cells"
    );

    // col 0 / row 0 of the grid is exactly `start_date` (51 weeks before
    // this week's Sunday) -- comfortably in the past, never the
    // is_future skip branch.
    let mut known_stats = wall_stats_scalars(1000, 900, 5, 4);
    known_stats.generated_at = now;
    known_stats.heatmap = vec![(start_date.format("%Y-%m-%d").to_string(), 2_000_000)];
    let mut known_img = RgbaImage::from_pixel(900, 200, bg);
    draw_reference_heatmap_panel(&mut known_img, &font, bounds, &known_stats, sf);
    assert_ne!(
        *known_img.get_pixel(sample_x, sample_y),
        bg,
        "a real reading must still draw that cell (sanity check on the sampled pixel)"
    );
}

#[test]
fn lockscreen_rhythm_draws_no_curve_when_unknown_but_draws_one_when_known() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 360, 420);
    let sf = 1.0f32;
    // Mirrors draw_lockscreen_summary_card's own rhythm_bounds formula.
    let px = |value: f32| -> i32 { (value * sf).round() as i32 };
    let pad = px(30.0);
    let rx1 = pad;
    let ry1 = px(312.0);
    let rx2 = 360 - pad;
    let ry2 = px(404.0);

    // `unknown_stats` carries the SAME non-zero hourly series as
    // `known_stats` below (differing only in `today_total`/the other
    // scalars): `draw_hourly_rhythm_chart` has its own separate "今日与
    // 昨日均无记录" guard for a genuinely all-zero series, which an
    // all-`vec![0; 24]` fixture (this struct's own default) would trip
    // regardless of the STAT_UNKNOWN guard one level up, in
    // `draw_lockscreen_summary_card` itself -- masking that guard's
    // removal.
    let mut unknown_stats =
        wall_stats_scalars(STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN, STAT_UNKNOWN);
    unknown_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    unknown_stats.hourly_trend = (0..24).map(|h| 1000 * (h + 1) as i64).collect();
    unknown_stats.yesterday_hourly_trend = (0..24).map(|h| 800 * (h + 1) as i64).collect();
    let mut unknown_img = RgbaImage::from_pixel(360, 420, bg);
    draw_lockscreen_summary_card(&mut unknown_img, &font, bounds, &unknown_stats, sf);

    let mut known_stats = wall_stats_scalars(500_000, 400_000, 900, 800);
    known_stats.generated_at = at(2026, 9, 26, 12, 0, 0);
    known_stats.hourly_trend = (0..24).map(|h| 1000 * (h + 1) as i64).collect();
    known_stats.yesterday_hourly_trend = (0..24).map(|h| 800 * (h + 1) as i64).collect();
    let mut known_img = RgbaImage::from_pixel(360, 420, bg);
    draw_lockscreen_summary_card(&mut known_img, &font, bounds, &known_stats, sf);

    let count_primary_in_bbox = |img: &RgbaImage| -> usize {
        let mut n = 0;
        for y in ry1..ry2 {
            for x in rx1..rx2 {
                if *img.get_pixel(x as u32, y as u32) == ACCENT_PRIMARY {
                    n += 1;
                }
            }
        }
        n
    };
    assert_eq!(
        count_primary_in_bbox(&unknown_img),
        0,
        "STAT_UNKNOWN must draw no curve pixels in the lock-screen rhythm band"
    );
    assert!(
        count_primary_in_bbox(&known_img) > 0,
        "a real reading must still draw today's curve (sanity check on the sampled band)"
    );
}

// ---- P3-2: drawing reads stats.generated_at, never an independent clock ----

#[test]
fn trend_panel_clock_reflects_the_stats_own_generated_at_not_the_wall_clock() {
    // A regression back to an independent `Local::now()` call is
    // deterministically detectable without OCR: two renders built from
    // otherwise-identical stats, differing ONLY in `generated_at`, are
    // REQUIRED to draw different clock digits if the panel actually
    // reads that field. If it instead reads the real wall clock, both
    // renders (executed moments apart, not 12-odd hours apart) would
    // draw the SAME digits regardless of the differing `generated_at`
    // inputs.
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 700, 300);
    let sf = 1.0f32;
    // The clock ("time_text", f_clock = 58*sf) is centred and drawn at
    // y1 + 22*sf, well above the chart bbox other tests use.
    let clock_y1 = (8.0 * sf) as u32;
    let clock_y2 = (95.0 * sf) as u32;

    let mut stats_a = wall_stats_scalars(500_000, 400_000, 900, 800);
    stats_a.generated_at = at(2026, 9, 26, 9, 0, 0);
    let mut img_a = RgbaImage::from_pixel(700, 300, bg);
    draw_reference_trend_panel(&mut img_a, &font, bounds, &stats_a, sf);

    let mut stats_b = wall_stats_scalars(500_000, 400_000, 900, 800);
    stats_b.generated_at = at(2026, 9, 26, 21, 45, 0);
    let mut img_b = RgbaImage::from_pixel(700, 300, bg);
    draw_reference_trend_panel(&mut img_b, &font, bounds, &stats_b, sf);

    let mut differs = false;
    for y in clock_y1..clock_y2 {
        for x in 0..700u32 {
            if img_a.get_pixel(x, y) != img_b.get_pixel(x, y) {
                differs = true;
            }
        }
    }
    assert!(
        differs,
        "two renders with different stats.generated_at (09:00 vs 21:45) must draw \
         different clock text; identical output means the panel is reading the real \
         wall clock instead of the injected 'now'"
    );
}

// ---- P3-3: the desktop compare label is opaque ----

#[test]
fn desktop_metric_compare_label_uses_opaque_text_secondary() {
    let Some(font_data) = load_system_font() else {
        return;
    };
    let font = FontRef::try_from_slice(&font_data).expect("parse system font");
    let bg = Rgba([20, 20, 20, 255]);
    let bounds = (0, 0, 300, 220);
    let sf = 1.0f32;
    let badge_text = "+5.0% \u{2191}";

    let mut img = RgbaImage::from_pixel(300, 220, bg);
    draw_reference_metric(
        &mut img,
        &font,
        bounds,
        sf,
        ReferenceMetricContent {
            title: "T",
            value: "1",
            subtitle: "",
            color: ACCENT_PRIMARY,
            badge_text,
        },
    );

    // Mirrors draw_reference_metric's own COMPARE_LABEL geometry, so this
    // test does not depend on `badge_text`'s exact width being guessed.
    let pad = (26.0 * sf) as i32;
    let bh = (26.0 * sf) as i32;
    let f_small = 12.0 * sf;
    let bw = text_width(&font, badge_text, f_small) as i32 + (22.0 * sf) as i32;
    let badge_x = 300 - pad - bw;
    let badge_y = 220 - (44.0 * sf) as i32;
    let f_label_cmp = 12.0 * sf;
    let label_w = text_width(&font, COMPARE_LABEL, f_label_cmp);
    let row_center_y = badge_y + bh / 2;
    let label_baseline = row_center_y + (f_label_cmp * 0.34) as i32;
    let label_x = badge_x - (10.0 * sf) as i32 - label_w as i32;

    // Compare with an opaque control rendered with the very same font and
    // geometry. Anti-aliasing affects both images equally: no glyph must
    // happen to contain a fully covered pixel, and alpha 191 cannot pass
    // as opaque merely because it exceeds a blend threshold.
    let mut expected = RgbaImage::from_pixel(300, 220, bg);
    draw_text(
        &mut expected,
        &font,
        COMPARE_LABEL,
        label_x,
        label_baseline,
        f_label_cmp,
        TEXT_SECONDARY,
    );
    let mut compared_ink = false;
    for y in (label_baseline - f_label_cmp as i32 - 2).max(0)..(label_baseline + 2).min(220) {
        for x in label_x.max(0)..(label_x + label_w as i32 + 2).min(300) {
            let control = expected.get_pixel(x as u32, y as u32);
            compared_ink |= *control != bg;
            assert_eq!(
                img.get_pixel(x as u32, y as u32),
                control,
                "compare label must match opaque TEXT_SECONDARY at ({x}, {y})"
            );
        }
    }
    assert!(
        compared_ink,
        "the control font must render visible label glyphs"
    );
}

/// Spiky hourly token data is exactly the shape that makes uniform
/// Catmull-Rom overshoot. The monotone interpolant must stay inside the
/// bracketing samples so the lock-screen curve never draws usage the ledger
/// does not contain.
#[test]
fn monotone_interpolation_never_overshoots_the_sampled_values() {
    let samples: Vec<f64> = vec![
        0.0, 0.0, 0.0, 12_000.0, 0.0, 0.0, 800.0, 40_000.0, 39_000.0, 100.0, 0.0, 0.0, 5.0,
        90_000.0, 0.0, 0.0, 0.0, 1_200.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    ];
    let tangents = monotone_tangents(&samples);

    for i in 0..samples.len() - 1 {
        let lo = samples[i].min(samples[i + 1]);
        let hi = samples[i].max(samples[i + 1]);
        for step in 0..=32 {
            let t = step as f64 / 32.0;
            let v = monotone_hermite_at(&samples, &tangents, i, t);
            assert!(
                v >= lo - 1e-6 && v <= hi + 1e-6,
                "segment {i} at t={t} produced {v}, outside [{lo}, {hi}]"
            );
        }
    }
}

#[test]
fn monotone_interpolation_passes_through_every_sample() {
    let samples: Vec<f64> = vec![3.0, 17.0, 5.0, 5.0, 42.0, 0.0];
    let tangents = monotone_tangents(&samples);
    for i in 0..samples.len() - 1 {
        assert!((monotone_hermite_at(&samples, &tangents, i, 0.0) - samples[i]).abs() < 1e-9);
        assert!((monotone_hermite_at(&samples, &tangents, i, 1.0) - samples[i + 1]).abs() < 1e-9);
    }
}

#[test]
fn monotone_interpolation_invents_no_peaks_on_a_flat_or_rising_series() {
    // A plateau must stay flat, and a rising run must stay non-decreasing.
    let samples: Vec<f64> = vec![0.0, 0.0, 0.0, 10.0, 20.0, 20.0, 20.0, 35.0];
    let tangents = monotone_tangents(&samples);
    let mut previous = f64::NEG_INFINITY;
    for i in 0..samples.len() - 1 {
        for step in 0..=16 {
            let v = monotone_hermite_at(&samples, &tangents, i, step as f64 / 16.0);
            assert!(
                v >= previous - 1e-9,
                "series dipped at segment {i}: {v} < {previous}"
            );
            previous = v;
        }
    }
}

#[test]
fn curve_points_are_dense_and_stay_inside_the_plot_band() {
    let values: Vec<f64> = (0..24).map(|h| (h * 37 % 11) as f64 * 900.0).collect();
    let max_val = nice_axis_max(&values.iter().map(|&v| v as i64).collect::<Vec<_>>());

    let points = monotone_curve_points(&values, 100.0, 400.0, 20.0, 120.0, max_val, 23.0);

    assert!(points.len() > 23 * RHYTHM_SUBSAMPLES_PER_HOUR);
    for &(x, y) in &points {
        assert!((100.0..=400.0).contains(&x), "x={x} left the plot band");
        assert!((20.0..=120.0).contains(&y), "y={y} left the plot band");
    }
    assert!((points[0].0 - 100.0).abs() < 1e-3);
    assert!((points.last().unwrap().0 - 400.0).abs() < 0.5);
}

/// A truncated "today" slice must land on the same x grid as a full-length
/// "yesterday" — that is the whole point of passing `axis_span` explicitly.
#[test]
fn a_truncated_series_ends_at_its_own_hour_not_at_the_right_edge() {
    let full: Vec<f64> = (0..24).map(|h| 100.0 + h as f64).collect();
    let today = &full[..=13];

    let points = monotone_curve_points(today, 100.0, 400.0, 20.0, 120.0, 200.0, 23.0);

    let last = points.last().expect("curve has points");
    let expected_x = 100.0 + 13.0 / 23.0 * 300.0;
    assert!((last.0 - expected_x).abs() < 0.5, "last_x={}", last.0);

    // And the terminal y must be hour 13's real value, not a dive to zero.
    let expected_y = 120.0 - (113.0 / 200.0) * 100.0;
    assert!((last.1 - expected_y).abs() < 0.5, "last_y={}", last.1);

    // Hour 0 of both series shares an x, so the two days remain comparable.
    let yesterday = monotone_curve_points(&full, 100.0, 400.0, 20.0, 120.0, 200.0, 23.0);
    assert!((points[0].0 - yesterday[0].0).abs() < 1e-3);
}

#[test]
fn curve_points_handle_degenerate_series_and_spans() {
    // Fewer than two samples cannot describe a curve.
    assert!(monotone_curve_points(&[7.0], 0.0, 100.0, 0.0, 50.0, 10.0, 23.0).is_empty());
    assert!(monotone_curve_points(&[], 0.0, 100.0, 0.0, 50.0, 10.0, 23.0).is_empty());

    // A flat zero day sits exactly on the baseline.
    let flat = vec![0.0_f64; 24];
    let points = monotone_curve_points(&flat, 0.0, 100.0, 0.0, 50.0, 1.0, 23.0);
    assert!(points.iter().all(|&(_, y)| (y - 50.0).abs() < 1e-3));

    // A nonsensical span falls back to the slice length instead of dividing
    // by zero and emitting NaN/inf coordinates.
    let fallback = monotone_curve_points(&flat, 0.0, 100.0, 0.0, 50.0, 1.0, 0.0);
    assert!(fallback
        .iter()
        .all(|&(x, y)| x.is_finite() && y.is_finite()));
    assert!((fallback.last().unwrap().0 - 100.0).abs() < 0.5);
}

#[test]
fn nice_axis_max_is_shared_between_today_and_yesterday() {
    let today: Vec<i64> = vec![0, 0, 900, 0];
    let yesterday: Vec<i64> = vec![0, 4_100, 0, 0];
    let combined: Vec<i64> = today.iter().chain(yesterday.iter()).cloned().collect();

    let shared = nice_axis_max(&combined);
    assert!(shared >= 4_100.0);
    assert!(shared >= nice_axis_max(&today));
    assert!(shared >= nice_axis_max(&yesterday));
}

#[test]
fn area_fill_stays_between_the_curve_and_the_baseline() {
    let mut img = RgbaImage::from_pixel(40, 40, Rgba([0, 0, 0, 255]));
    // Horizontal curve at y = 10, baseline at y = 30.
    let points: Vec<(f32, f32)> = (5..35).map(|x| (x as f32, 10.0)).collect();
    fill_curve_area(&mut img, &points, 30.0, Rgba([0, 255, 0, 255]), 128);

    assert!(img.get_pixel(20, 20)[1] > 0, "band interior was not filled");
    assert_eq!(img.get_pixel(20, 5)[1], 0, "pixels above the curve leaked");
    assert_eq!(
        img.get_pixel(20, 35)[1],
        0,
        "pixels below the baseline leaked"
    );
    assert_eq!(img.get_pixel(2, 20)[1], 0, "fill escaped the x range");
}

#[test]
fn area_fill_is_clipped_to_the_image_and_ignores_transparent_layers() {
    let mut img = RgbaImage::from_pixel(20, 20, Rgba([0, 0, 0, 255]));
    let out_of_bounds = vec![(-50.0_f32, -40.0_f32), (90.0, 90.0)];
    // Must not panic or write outside the buffer.
    fill_curve_area(&mut img, &out_of_bounds, 10.0, ACCENT_PRIMARY, 60);

    let mut untouched = RgbaImage::from_pixel(20, 20, Rgba([0, 0, 0, 255]));
    let points: Vec<(f32, f32)> = (0..20).map(|x| (x as f32, 2.0)).collect();
    fill_curve_area(&mut untouched, &points, 18.0, ACCENT_PRIMARY, 0);
    assert_eq!(untouched.get_pixel(10, 10)[1], 0, "alpha 0 must be a no-op");
}
