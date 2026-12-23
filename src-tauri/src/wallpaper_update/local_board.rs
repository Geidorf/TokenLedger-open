//! 本机壁纸取数：数字来自看板同一条今日统计，不另写一套汇总。

use chrono::{DateTime, Local};

use crate::app_paths::AppContext;
use crate::usage::{get_stats_impl_at, local_token_history, DayStart};
use crate::wallpaper::{WallStats, STAT_BASELINE_MISSING};
use crate::wallpaper_update::board_from_dashboard;

/// 读不出来时各项记为不可得，壁纸照画，不画成 0。
pub(super) fn local_wallpaper_stats(app: &AppContext, now: DateTime<Local>) -> WallStats {
    read_local_board(app, now).unwrap_or_else(|error| {
        log::warn!("local wallpaper stats unavailable: {error}");
        WallStats::unavailable(now)
    })
}

fn read_local_board(app: &AppContext, now: DateTime<Local>) -> Result<WallStats, String> {
    let day_start = DayStart::from_settings(app);
    let mut stats = board_from_dashboard(&get_stats_impl_at(app, "today".to_string(), now)?, now)?;
    let history = local_token_history(app, now.naive_local(), day_start)?;
    stats.yesterday_hourly_trend = history.previous_day_hours;
    stats.heatmap = history.days;
    // 曲线从一天的起始时刻画起；两组都由钟面小时换成「当天第几小时」。
    let start_hour = day_start.hour() as usize;
    stats.day_start_hour = start_hour;
    stats.hourly_trend.rotate_left(start_hour);
    stats.yesterday_hourly_trend.rotate_left(start_hour);
    // 云端的 0/0 证明不了上期有没有数据；本机账本读到 0 就是真的没用。
    if stats.yesterday_total == STAT_BASELINE_MISSING {
        stats.yesterday_total = 0;
        stats.yesterday_requests = 0;
    }
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{save_settings_file, AppSettings};
    use crate::usage::overlay_test_support::test_app;
    use crate::wallpaper::STAT_UNKNOWN;
    use chrono::{TimeZone, Utc};
    use serde_json::json;

    fn at(day: u32, hour: u32, minute: u32) -> DateTime<Local> {
        Local
            .with_ymd_and_hms(2026, 9, day, hour, minute, 0)
            .single()
            .expect("test wall-clock time exists")
    }

    fn insert(app: &AppContext, rows: &[(&str, &str, i64)]) {
        let conn = crate::db::get_connection(&app.db_path()).unwrap();
        for (index, (tool, timestamp, tokens)) in rows.iter().enumerate() {
            conn.execute(
                "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens, \
                 timestamp, session_id, unique_key, machine_id) \
                 VALUES (?1, ?1 || '-model', ?2, 0, 900, ?3, 's', ?4, 'machine')",
                rusqlite::params![tool, tokens, timestamp, format!("{timestamp}-{index}")],
            )
            .unwrap();
        }
    }

    fn start_day_at(app: &AppContext, hour: u8) {
        let settings = AppSettings {
            day_rollover_hour: hour,
            ..Default::default()
        };
        save_settings_file(app, &settings).unwrap();
    }

    fn dashboard_summary(app: &AppContext, now: DateTime<Local>) -> (i64, i64) {
        let stats = crate::usage::get_stats_impl_at(app, "today".into(), now).unwrap();
        (
            stats["summary"]["totalTokens"].as_i64().unwrap(),
            stats["summary"]["totalRequests"].as_i64().unwrap(),
        )
    }

    #[test]
    fn gateway_requests_count_on_the_wallpaper_like_on_the_dashboard() {
        let (app, _) = test_app("wallpaper_gateway");
        insert(&app, &[("claude", "2026-09-26 08:00:00", 100)]);
        let dir = app.app_data_dir().join("gateway");
        std::fs::create_dir_all(&dir).unwrap();
        let record = json!({
            "ts": at(26, 9, 0).with_timezone(&Utc).to_rfc3339(), "requestId": "g1",
            "agent": "codex", "session": null, "endpoint": "responses", "provider": "openai",
            "requestedModel": "openai/gpt-5.5", "upstreamModel": "gpt-5.5", "wire": "responses",
            "stream": true, "status": 200, "ok": true, "input": 40, "output": 10,
            "cacheRead": 0, "cacheWrite": 0, "latencyMs": 10, "error": null
        });
        std::fs::write(dir.join("usage-v1.jsonl"), format!("{record}\n")).unwrap();

        let now = at(26, 9, 30);
        let stats = local_wallpaper_stats(&app, now);
        assert_eq!(dashboard_summary(&app, now), (150, 2));
        assert_eq!((stats.today_total, stats.today_requests), (150, 2));
        assert_eq!(stats.hourly_trend[9], 50);
        assert_eq!(
            stats.tool_distribution,
            [("claude".to_string(), 100), ("codex".to_string(), 50)]
        );
        assert_eq!(stats.heatmap, [("2026-09-26".to_string(), 150)]);
    }

    #[test]
    fn hours_before_the_day_start_stay_on_the_previous_day() {
        let (app, _) = test_app("wallpaper_day_start");
        start_day_at(&app, 4);
        insert(
            &app,
            &[
                ("claude", "2026-09-24 05:00:00", 1),
                ("claude", "2026-09-25 03:00:00", 10),
                ("claude", "2026-09-25 12:00:00", 100),
                ("claude", "2026-09-26 01:00:00", 1_000),
            ],
        );
        let now = at(26, 2, 0);
        let stats = local_wallpaper_stats(&app, now);
        assert_eq!(dashboard_summary(&app, now), (1_100, 2));
        assert_eq!((stats.today_total, stats.today_requests), (1_100, 2));
        // 昨日同期：24 日 4 点到 25 日 2 点；参考曲线画满整个前一天，到 25 日 4 点。
        assert_eq!((stats.yesterday_total, stats.yesterday_requests), (1, 1));
        assert_eq!(stats.yesterday_hourly_trend.iter().sum::<i64>(), 11);
    }

    #[test]
    fn yesterday_is_cut_at_the_same_time_and_future_rows_are_left_out() {
        let (app, _) = test_app("wallpaper_cutoff");
        insert(
            &app,
            &[
                ("claude", "2026-09-25 09:00:00", 100),
                ("claude", "2026-09-25 09:30:00", 500),
                ("claude", "2026-09-25 15:00:00", 900),
                ("claude", "2026-09-26 08:00:00", 50),
                ("codex", "2026-09-26 15:00:00", 700),
            ],
        );
        let stats = local_wallpaper_stats(&app, at(26, 9, 30));
        assert_eq!((stats.yesterday_total, stats.yesterday_requests), (600, 2));
        assert_eq!(stats.yesterday_hourly_trend[15], 900);
        assert_eq!((stats.today_total, stats.today_requests), (50, 1));
        assert_eq!(stats.hourly_trend[15], 0);
        assert_eq!(stats.model_ranking, [("claude-model".to_string(), 50)]);
    }

    #[test]
    fn a_quiet_yesterday_is_a_real_zero_but_an_unreadable_ledger_is_unknown() {
        let (app, _) = test_app("wallpaper_zero");
        insert(&app, &[("claude", "2026-09-26 08:00:00", 50)]);
        let stats = local_wallpaper_stats(&app, at(26, 9, 30));
        assert_eq!((stats.yesterday_total, stats.yesterday_requests), (0, 0));

        let (broken, _) = test_app("wallpaper_broken");
        std::fs::write(broken.db_path(), b"not a database").unwrap();
        let stats = local_wallpaper_stats(&broken, at(26, 9, 30));
        assert_eq!(stats.today_total, STAT_UNKNOWN);
        assert_eq!(stats.today_requests, STAT_UNKNOWN);
        assert_eq!(stats.yesterday_total, STAT_UNKNOWN);
        assert_eq!(stats.yesterday_requests, STAT_UNKNOWN);
    }
}
