//! 每天的起始时刻调成 4 点后，各读者在零点到四点之间看到的必须是同一个「今天」。

use chrono::{DateTime, Local, TimeZone};
use chrono_tz::Tz;
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_stats::{get_cached_stats_query_at, get_cached_stats_query_impl};
use crate::settings::{save_settings_file, AppSettings};
use crate::usage::ledger_export::export_ledger_at;
use crate::usage::overlay_test_support::{insert_scan, test_app};
use crate::usage::{
    get_stats_impl_at, get_usage_details_impl_at, local_behavior_analysis_at, query_bounds,
    DayStart, LedgerExportFormat, LocalStatsQuery, SessionSort, StatsRange, UsageDetailsQuery,
};

fn at(year: i32, month: u32, day: u32, hour: u32) -> DateTime<Local> {
    Local
        .with_ymd_and_hms(year, month, day, hour, 0, 0)
        .single()
        .expect("test wall-clock time exists")
}

/// 起始时刻设为 4 点、写入若干条各 100 Token 的记录。
fn app_starting_at_four(scope: &str, timestamps: &[&str]) -> AppContext {
    let (app, _) = test_app(scope);
    let settings = AppSettings {
        day_rollover_hour: 4,
        ..Default::default()
    };
    save_settings_file(&app, &settings).expect("save settings");
    let conn = crate::db::get_connection(&app.db_path()).expect("open test db");
    for (index, timestamp) in timestamps.iter().enumerate() {
        insert_scan(&conn, &format!("row-{index}"), "s", timestamp, 60, 40);
    }
    app
}

fn query(range: &str) -> LocalStatsQuery {
    LocalStatsQuery {
        range: range.to_string(),
        timezone: "local".to_string(),
        ..Default::default()
    }
}

/// 起始前一条（属于前天）、当天白天一条、过了零点一条。
const AROUND_MIDNIGHT: [&str; 3] = [
    "2026-10-19 03:00:00",
    "2026-10-19 12:00:00",
    "2026-10-20 01:00:00",
];

#[test]
fn details_list_the_same_day_as_the_overview() {
    let app = app_starting_at_four("day_start_details", &AROUND_MIDNIGHT);
    let now = at(2026, 10, 20, 2);
    let overview = get_stats_impl_at(&app, "today".into(), now).unwrap();
    assert_eq!(overview["summary"]["totalRequests"], 2);
    let details = get_usage_details_impl_at(
        &app,
        UsageDetailsQuery {
            range: "today".into(),
            timezone: "local".into(),
            ..Default::default()
        },
        now,
    )
    .unwrap();
    assert_eq!(details["totalCount"], 2);
    assert_eq!(details["filteredSummary"]["totalTokens"], 200);
}

fn details_page(
    app: &AppContext,
    range: &str,
    cursor: Option<&str>,
    now: DateTime<Local>,
) -> Result<Value, String> {
    get_usage_details_impl_at(
        app,
        UsageDetailsQuery {
            range: range.into(),
            timezone: "local".into(),
            cursor: cursor.map(str::to_string),
            limit: Some(1),
            ..Default::default()
        },
        now,
    )
}

fn next_cursor(page: &Value) -> &str {
    page["nextCursor"].as_str().expect("page has a next cursor")
}

fn save_day_start(app: &AppContext, hour: u8) {
    let settings = AppSettings {
        day_rollover_hour: hour,
        ..Default::default()
    };
    save_settings_file(app, &settings).expect("save settings");
}

#[test]
fn changing_the_day_start_between_pages_invalidates_the_cursor() {
    let app = app_starting_at_four("day_start_cursor_setting", &AROUND_MIDNIGHT);
    let now = at(2026, 10, 20, 2);
    for range in ["today", "week"] {
        save_day_start(&app, 4);
        let first = details_page(&app, range, None, now).unwrap();
        let second = details_page(&app, range, Some(next_cursor(&first)), now).unwrap();
        assert_eq!(second["items"].as_array().unwrap().len(), 1);
        save_day_start(&app, 0);
        let error = details_page(&app, range, Some(next_cursor(&first)), now).unwrap_err();
        assert!(error.contains("does not match"), "{range}: {error}");
    }
}

#[test]
fn a_new_day_between_pages_invalidates_todays_cursor() {
    let app = app_starting_at_four("day_start_cursor_midnight", &AROUND_MIDNIGHT);
    save_day_start(&app, 0);
    let evening = at(2026, 10, 19, 23);
    let first = details_page(&app, "today", None, evening).unwrap();
    let cursor = next_cursor(&first);
    assert!(details_page(&app, "today", Some(cursor), evening).is_ok());
    assert!(details_page(&app, "today", Some(cursor), at(2026, 10, 20, 0)).is_err());
}

#[test]
fn month_cursor_survives_a_day_start_change_and_a_new_day() {
    let app = app_starting_at_four("day_start_cursor_month", &AROUND_MIDNIGHT);
    let first = details_page(&app, "month", None, at(2026, 10, 20, 2)).unwrap();
    save_day_start(&app, 0);
    let second = details_page(
        &app,
        "month",
        Some(next_cursor(&first)),
        at(2026, 10, 21, 1),
    )
    .unwrap();
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
}

#[test]
fn export_by_range_uses_the_same_window_as_the_overview() {
    let app = app_starting_at_four("day_start_export", &AROUND_MIDNIGHT);
    crate::usage::gateway_overlay::publish_query_snapshot(&app).expect("publish snapshot");
    let export = |range| {
        export_ledger_at(&app, range, LedgerExportFormat::Json, at(2026, 10, 20, 2))
            .unwrap()
            .1
    };
    assert_eq!(export(Some(query("today"))), 2);
    assert_eq!(export(None), 3, "整本导出没有范围，不受起始时刻影响");
}

#[test]
fn week_trend_covers_the_whole_week_before_mondays_day_start() {
    // 2026-10-19 是周一：凌晨两点仍属于上一周。
    let app = app_starting_at_four(
        "day_start_week_axis",
        &["2026-10-13 10:00:00", "2026-10-19 01:00:00"],
    );
    let stats = get_stats_impl_at(&app, "week".into(), at(2026, 10, 19, 2)).unwrap();
    assert_eq!(stats["summary"]["totalTokens"], 200);
    let trends = stats["trends"].as_array().unwrap();
    let plotted: i64 = trends.iter().filter_map(|day| day["claude"].as_i64()).sum();
    assert_eq!(plotted, 200, "趋势各日之和要等于合计");
    assert_eq!(trends[0]["date"], "2026-10-12");
}

fn behavior(app: &AppContext, query: LocalStatsQuery, now: DateTime<Local>) -> Value {
    local_behavior_analysis_at(app, query, None, SessionSort::Tokens, now).unwrap()
}

#[test]
fn behavior_analysis_reads_the_same_today_and_week_as_the_overview() {
    let app = app_starting_at_four("day_start_behavior", &AROUND_MIDNIGHT);
    let now = at(2026, 10, 20, 2);
    let today = behavior(&app, query("today"), now);
    assert_eq!(today["meta"]["recordCount"], 2);
    assert_eq!(today["meta"]["start"], "2026-10-19");
    assert_eq!(today["meta"]["end"], "2026-10-19");
    assert_eq!(today["summary"]["activeDays"], 1);
    // 小时仍是钟面小时，只有它归属的那一天变了。
    assert_eq!(
        today["dayHours"],
        json!([
            { "date": "2026-10-19", "hour": 1, "tokens": 100, "requests": 1 },
            { "date": "2026-10-19", "hour": 12, "tokens": 100, "requests": 1 },
        ])
    );
    assert_eq!(today["modelDays"].as_array().unwrap().len(), 1);
    assert_eq!(today["meta"]["lastRecordAt"], "2026-10-20 01:00:00");

    // 凌晨三点那条属于上一周的周日。
    let week = behavior(&app, query("week"), now);
    assert_eq!(week["meta"]["recordCount"], 2);
    let all = behavior(&app, query("all"), now);
    assert_eq!(all["meta"]["start"], "2026-10-18");
    assert_eq!(all["summary"]["activeDays"], 2);
}

#[test]
fn behavior_analysis_keeps_month_and_custom_windows_on_the_calendar() {
    let app = app_starting_at_four(
        "day_start_behavior_month",
        &[
            "2026-09-30 23:00:00",
            "2026-10-01 02:00:00",
            "2026-10-01 12:00:00",
            "2026-10-02 02:00:00",
            "2026-10-03 02:00:00",
        ],
    );
    let custom = LocalStatsQuery {
        start: Some("2026-10-01".into()),
        end: Some("2026-10-02".into()),
        ..query("custom")
    };
    for (query, records, days) in [(query("month"), 4, 2), (custom, 3, 1)] {
        let analysis = behavior(&app, query, at(2026, 10, 3, 5));
        assert_eq!(analysis["meta"]["recordCount"], records);
        assert_eq!(analysis["meta"]["start"], "2026-10-01");
        assert_eq!(analysis["summary"]["activeDays"], days);
        let by_day = analysis["modelDays"].as_array().unwrap();
        assert!(by_day
            .iter()
            .all(|day| day["date"].as_str() >= Some("2026-10-01")));
        let plotted: i64 = by_day.iter().filter_map(|day| day["tokens"].as_i64()).sum();
        assert_eq!(plotted, records * 100, "各日之和要等于合计");
    }
}

#[test]
fn a_day_opened_from_a_chart_covers_that_user_day() {
    let app = app_starting_at_four(
        "day_start_drill",
        &[
            "2026-10-19 02:00:00",
            "2026-10-19 12:00:00",
            "2026-10-20 01:00:00",
            "2026-10-20 05:00:00",
        ],
    );
    let details = |by_day_start| {
        let value = get_usage_details_impl_at(
            &app,
            UsageDetailsQuery {
                scope: Some("local".into()),
                range: "custom".into(),
                start: Some("2026-10-19".into()),
                end: Some("2026-10-19".into()),
                by_day_start,
                ..Default::default()
            },
            at(2026, 10, 21, 9),
        )
        .unwrap();
        let mut times: Vec<String> = value["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["timestamp"].as_str().unwrap()[..16].to_string())
            .collect();
        times.sort();
        (times, value["meta"]["query"]["byDayStart"].clone())
    };
    let (user_day, echo) = details(true);
    assert_eq!(user_day, ["2026-10-19T12:00", "2026-10-20T01:00"]);
    assert_eq!(echo, true);
    let (calendar_day, echo) = details(false);
    assert_eq!(calendar_day, ["2026-10-19T02:00", "2026-10-19T12:00"]);
    assert!(echo.is_null());
}

#[test]
fn day_start_inside_a_dst_change_resolves_to_one_instant() {
    let new_york: Tz = "America/New_York".parse().unwrap();
    let today = |day_start, now: DateTime<Tz>| {
        query_bounds(StatsRange::Today, now, DayStart::from_hour(day_start))
            .unwrap()
            .comparison
            .unwrap()
    };
    // 春季换挡日没有两点：当天从三点开始，前一天照常从两点开始。
    let spring = today(2, new_york.with_ymd_and_hms(2026, 3, 8, 3, 30, 0).unwrap());
    assert_eq!(
        spring.current_start.to_rfc3339(),
        "2026-03-08T03:00:00-04:00"
    );
    assert_eq!(
        spring.previous_start.to_rfc3339(),
        "2026-03-07T02:00:00-05:00"
    );
    // 秋季换挡日有两个一点：无论此刻是哪一个，当天都从较早的那个开始。
    for now in ["2026-11-01T01:30:00-04:00", "2026-11-01T01:30:00-05:00"] {
        let now = DateTime::parse_from_rfc3339(now).unwrap();
        let fall = today(1, now.with_timezone(&new_york));
        assert_eq!(fall.current_start.to_rfc3339(), "2026-11-01T01:00:00-04:00");
    }
}

/// 春季换挡日没有起始那一刻时，前一天止于后一天真正开始的前一秒，同期对比也用这条边界。
#[test]
fn neighbouring_user_days_never_share_an_instant_across_a_dst_change() {
    let berlin: Tz = "Europe/Berlin".parse().unwrap();
    let now = berlin.with_ymd_and_hms(2026, 4, 2, 12, 0, 0).unwrap();
    for (hour, first_day_end) in [
        (2, "2026-03-29T01:59:59+01:00"),
        (3, "2026-03-29T01:59:59+01:00"),
        (4, "2026-03-29T03:59:59+02:00"),
    ] {
        let day = |date: &str, now| {
            let range = StatsRange::parse_with_bounds("custom", Some(date), Some(date))
                .unwrap()
                .following_day_start();
            query_bounds(range, now, DayStart::from_hour(hour)).unwrap()
        };
        let days = ["2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30"].map(|d| day(d, now));
        assert_eq!(days[1].current_end.to_rfc3339(), first_day_end);
        for pair in days.windows(2) {
            let next_start = pair[1].current_start.unwrap();
            assert_eq!((next_start - pair[0].current_end).num_seconds(), 1);
            let previous = pair[1].comparison.as_ref().unwrap();
            assert_eq!(Some(previous.previous_start), pair[0].current_start);
            assert_eq!(previous.previous_end, pair[0].current_end);
        }
    }
    // 进行中的一天：昨天的同一钟点落在不存在的那一小时，也不越过今天的开始。
    let now = berlin.with_ymd_and_hms(2026, 3, 30, 2, 30, 0).unwrap();
    let today = query_bounds(StatsRange::Today, now, DayStart::from_hour(3))
        .unwrap()
        .comparison
        .unwrap();
    assert!(today.previous_end < today.current_start);
}

/// 看板经缓存读统计：同一日期的日历日与用户日各存一份，回显与请求一致。
#[test]
fn cached_stats_keep_the_user_day_apart_from_the_calendar_day() {
    let app = app_starting_at_four(
        "day_start_cached",
        &[
            "2026-01-05 02:00:00",
            "2026-01-06 02:00:00",
            "2026-01-06 03:00:00",
        ],
    );
    let read = |by_day_start| {
        let query = LocalStatsQuery {
            start: Some("2026-01-05".into()),
            end: Some("2026-01-05".into()),
            by_day_start,
            ..query("custom")
        };
        let stats = tauri::async_runtime::block_on(get_cached_stats_query_impl(
            &app,
            "local".into(),
            query,
        ))
        .unwrap();
        (
            stats["summary"]["totalRequests"].clone(),
            stats["meta"]["query"]["byDayStart"].clone(),
        )
    };
    // 各读两次，第二次来自缓存。
    for _ in 0..2 {
        assert_eq!(read(false), (json!(1), Value::Null));
        assert_eq!(read(true), (json!(2), json!(true)));
    }
}

/// 缓存 5 分钟有效，但过了日界线就是另一段时间：不能把上一期的数当成本期的给出去。
#[test]
fn cached_periods_do_not_outlive_their_boundary() {
    // 2029-01-01 是周一，又是月初和年初：同一刻今日、本周、本月、今年一起换。
    let read = |app: &AppContext, range: &str, now: &str| {
        let wall = chrono::NaiveDateTime::parse_from_str(now, "%Y-%m-%d %H:%M:%S").unwrap();
        let now = Local.from_local_datetime(&wall).unwrap();
        tauri::async_runtime::block_on(get_cached_stats_query_at(
            app,
            "local".into(),
            query(range),
            now,
        ))
        .unwrap()["summary"]["totalTokens"]
            .clone()
    };
    let (app, _) = test_app("cached_boundary");
    let conn = crate::db::get_connection(&app.db_path()).unwrap();
    insert_scan(&conn, "old", "s", "2028-12-31 23:50:00", 60, 40);
    drop(conn);
    for range in ["today", "week", "month", "year"] {
        assert_eq!(read(&app, range, "2028-12-31 23:59:00"), 100, "{range}");
        assert_eq!(read(&app, range, "2029-01-01 00:00:05"), 0, "{range}");
    }

    let app = app_starting_at_four("cached_boundary_four", &["2029-01-01 03:50:00"]);
    for range in ["today", "week"] {
        assert_eq!(read(&app, range, "2029-01-01 03:59:00"), 100, "{range}");
        assert_eq!(read(&app, range, "2029-01-01 04:00:05"), 0, "{range}");
    }
}
