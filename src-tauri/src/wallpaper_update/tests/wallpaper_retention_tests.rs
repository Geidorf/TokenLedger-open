//! `wallpaper_update::wallpaper_retention_tests` 的测试。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use chrono::{NaiveDate, TimeZone, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_session::{
    cloud_session_coordinator, is_custom_range_rejected_by_schema, CloudConfig, CloudSession,
    CloudSessionUseLease, CLOUD_CONFIG_FILE,
};
use crate::cloud_stats::{
    classify_cloud_rpc_failure, comparison_legacy_rpc_payload, dashboard_legacy_rpc_payload,
    details_legacy_rpc_payload, details_v2_rpc_payload, entity_legacy_rpc_payload,
    entity_v2_rpc_payload, get_cloud_stats_for_query_impl, get_entity_dashboard_for_scope,
    get_usage_details_for_scope, post_process_cloud_stats, query_v2_rpc_payload,
    resolve_cloud_dashboard_v2_result, resolve_cloud_details_v2_result,
    resolve_cloud_entity_v2_result, CloudDetailsRequest, CloudRpcContext, CloudRpcFailure,
    CloudRpcFailureKind, RPC_DASHBOARD_STATS_V2, RPC_ENTITY_DASHBOARD_V2, RPC_USAGE_DETAILS_V2,
};
use crate::settings::AppSettings;
use crate::stats_query::{EntityKind, EntitySelectorInput, NormalizedEntitySelector};
use crate::usage::{
    comparison_slot_count, initial_trends_at, normalize_entity_query, query_bounds, trend_key,
    ComparisonBucket, DayStart, EntityDashboardQuery, LocalStatsQuery, NormalizedEntityRequest,
    NormalizedStatsQuery, StatsRange, UsageDetailsQuery, CUSTOM_RANGE_CLOUD_UNSUPPORTED,
};
use crate::wallpaper_update::{
    apply_lockscreen_setter, canonical_wallpaper_timezone, cleanup_history_files_strict,
    cleanup_history_files_with, enforce_wallpaper_retention, local_wallpaper_timezone,
    lockscreen_wallpaper_supported, perform_wallpaper_update,
    restore_lockscreen_after_failed_attempt, wallstats_from_dashboard_json,
};
use crate::{settings, wallpaper};

static TEMP_COUNTER: AtomicUsize = AtomicUsize::new(0);

fn temp_root(label: &str) -> PathBuf {
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let root = std::env::temp_dir().join(format!(
        "tokenledger-{label}-{}-{counter}",
        std::process::id()
    ));
    fs::create_dir_all(&root).unwrap();
    root
}

fn write_histories(dir: &Path, prefix: &str, count: usize) {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join(format!("{prefix}current.png")), b"current").unwrap();
    for index in 0..count {
        fs::write(
            dir.join(format!("{prefix}20260715_000000_{index:06}.png")),
            format!("history-{index}"),
        )
        .unwrap();
    }
}

fn history_names(dir: &Path, prefix: &str) -> Vec<String> {
    let current_name = format!("{prefix}current.png");
    let mut names = fs::read_dir(dir)
        .unwrap()
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| name != &current_name && name.starts_with(prefix) && name.ends_with(".png"))
        .collect::<Vec<_>>();
    names.sort();
    names
}

#[test]
fn startup_retention_keeps_current_and_only_five_newest_histories() {
    let root = temp_root("wallpaper-retention");
    let wallpapers = root.join("wallpapers");
    let lockscreens = root.join("lockscreens");
    write_histories(&wallpapers, "wallpaper_", 5);
    write_histories(&lockscreens, "lockscreen_", 1_000);
    let app = AppContext::for_test(root.clone());

    assert_eq!(enforce_wallpaper_retention(&app), (0, 995));
    assert_eq!(history_names(&wallpapers, "wallpaper_").len(), 5);
    assert_eq!(history_names(&lockscreens, "lockscreen_").len(), 5);
    assert!(wallpapers.join("wallpaper_current.png").exists());
    assert!(lockscreens.join("lockscreen_current.png").exists());
    assert_eq!(
        history_names(&lockscreens, "lockscreen_").first().unwrap(),
        "lockscreen_20260715_000000_000995.png"
    );

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn history_cleanup_keeps_current_wallpaper_files() {
    let root = temp_root("wallpaper-history-cleanup");
    let wallpapers = root.join("wallpapers");
    let lockscreens = root.join("lockscreens");
    write_histories(&wallpapers, "wallpaper_", 3);
    write_histories(&lockscreens, "lockscreen_", 2);

    assert_eq!(
        cleanup_history_files_strict(&wallpapers, "wallpaper_").unwrap(),
        3
    );
    assert_eq!(
        cleanup_history_files_strict(&lockscreens, "lockscreen_").unwrap(),
        2
    );
    assert!(wallpapers.join("wallpaper_current.png").exists());
    assert!(lockscreens.join("lockscreen_current.png").exists());
    assert!(history_names(&wallpapers, "wallpaper_").is_empty());
    assert!(history_names(&lockscreens, "lockscreen_").is_empty());

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn history_cleanup_reports_partial_remove_failures() {
    let root = temp_root("wallpaper-history-partial-failure");
    let wallpapers = root.join("wallpapers");
    write_histories(&wallpapers, "wallpaper_", 2);
    let calls = AtomicUsize::new(0);

    let error = cleanup_history_files_with(&wallpapers, "wallpaper_", |path| {
        if calls.fetch_add(1, Ordering::Relaxed) == 0 {
            fs::remove_file(path)
        } else {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "fixture failure",
            ))
        }
    })
    .unwrap_err();

    assert!(error.contains("已删除 1 个"));
    assert!(error.contains("失败 1 个"));
    assert!(wallpapers.join("wallpaper_current.png").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn failed_lockscreen_attempt_restores_previous_current_and_removes_history() {
    let root = temp_root("lockscreen-restore");
    let current = root.join("lockscreen_current.png");
    let history = root.join("lockscreen_attempt.png");
    fs::write(&current, b"new-attempt").unwrap();
    fs::write(&history, b"new-attempt").unwrap();

    restore_lockscreen_after_failed_attempt(&current, &history, Some(b"previous")).unwrap();

    assert_eq!(fs::read(&current).unwrap(), b"previous");
    assert!(!history.exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn failed_first_lockscreen_attempt_leaves_no_generated_file() {
    let root = temp_root("lockscreen-first-failure");
    let current = root.join("lockscreen_current.png");
    let history = root.join("lockscreen_attempt.png");
    fs::write(&current, b"new-attempt").unwrap();
    fs::write(&history, b"new-attempt").unwrap();

    restore_lockscreen_after_failed_attempt(&current, &history, None).unwrap();

    assert!(!current.exists());
    assert!(!history.exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn successful_lockscreen_attempt_applies_a_fresh_history_path() {
    let root = temp_root("lockscreen-fresh-path");
    let current = root.join("lockscreen_current.png");
    let attempted = root.join("lockscreen_20260721_184500_000001.png");
    fs::write(&current, b"new-image").unwrap();

    let message = apply_lockscreen_setter(
        &current,
        &attempted,
        Some(b"previous-image"),
        |setter_path| {
            assert_eq!(setter_path, attempted);
            assert_ne!(setter_path, current);
            assert_eq!(fs::read(setter_path).unwrap(), b"new-image");
            Ok((true, "applied".to_string()))
        },
    )
    .unwrap();

    assert_eq!(message, "applied");
    assert_eq!(fs::read(&current).unwrap(), b"new-image");
    assert_eq!(fs::read(&attempted).unwrap(), b"new-image");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn rejected_lockscreen_attempt_is_an_error_and_rolls_back() {
    let root = temp_root("lockscreen-rejected");
    let current = root.join("lockscreen_current.png");
    let attempted = root.join("lockscreen_20260721_184500_000002.png");
    fs::write(&current, b"new-image").unwrap();

    let error = apply_lockscreen_setter(&current, &attempted, Some(b"previous-image"), |_| {
        Ok((false, "policy denied".to_string()))
    })
    .unwrap_err();

    assert!(error.contains("not applied"));
    assert!(error.contains("policy denied"));
    assert_eq!(fs::read(&current).unwrap(), b"previous-image");
    assert!(!attempted.exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn lockscreen_rendering_capability_is_compiled_for_windows_only() {
    assert_eq!(
        lockscreen_wallpaper_supported(),
        cfg!(target_os = "windows")
    );
}

#[test]
fn wallpaper_timezone_preserves_the_detected_iana_zone() {
    assert_eq!(
        canonical_wallpaper_timezone("Asia/Shanghai").unwrap(),
        "Asia/Shanghai"
    );
}

#[test]
fn wallpaper_timezone_rejects_non_iana_windows_zone_names() {
    let error = canonical_wallpaper_timezone("China Standard Time").unwrap_err();
    assert!(error.contains("invalid local IANA timezone"));
}

#[test]
fn wallpaper_timezone_matches_the_current_operating_system() {
    let detected = iana_time_zone::get_timezone().expect("detect local IANA timezone");
    assert_eq!(local_wallpaper_timezone().unwrap(), detected);
}

#[test]
fn legacy_wallpaper_choices_cannot_reach_native_side_effects_before_consent() {
    let root = temp_root("legacy-wallpaper-consent");
    let app = AppContext::for_test(root.clone());
    let settings = AppSettings {
        wallpaper_consent_version: 0,
        wallpaper_desktop_enabled: true,
        wallpaper_dynamic_bg_enabled: true,
        ..Default::default()
    };
    settings::save_settings_file(&app, &settings).unwrap();

    assert!(!settings.shows_dynamic_wallpaper());
    let error = perform_wallpaper_update(&app, "desktop").unwrap_err();
    assert!(error.contains("authorization"));
    assert!(!root.join("wallpapers").exists());
    assert!(!root.join("lockscreens").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn confirmed_dynamic_wallpaper_choice_keeps_the_existing_native_path() {
    let settings = AppSettings {
        wallpaper_desktop_enabled: true,
        wallpaper_dynamic_bg_enabled: true,
        ..Default::default()
    };
    assert!(settings.shows_dynamic_wallpaper());
}

#[test]
fn static_wallpaper_choice_never_requests_dynamic_window() {
    let settings = AppSettings {
        wallpaper_desktop_enabled: true,
        wallpaper_dynamic_bg_enabled: false,
        ..Default::default()
    };
    assert!(!settings.shows_dynamic_wallpaper());
}

#[cfg(target_os = "macos")]
#[test]
fn disabled_desktop_rejects_dynamic_manual_update() {
    let root = temp_root("disabled-dynamic-wallpaper");
    let app = AppContext::for_test(root.clone());
    let settings = AppSettings {
        wallpaper_desktop_enabled: false,
        wallpaper_dynamic_bg_enabled: true,
        ..Default::default()
    };
    settings::save_settings_file(&app, &settings).unwrap();

    let error = perform_wallpaper_update(&app, "desktop").unwrap_err();
    assert!(error.contains("请先启用桌面壁纸"));
    assert!(!root.join("wallpapers").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn unrelated_setting_save_does_not_reapply_wallpaper() {
    let previous = AppSettings {
        wallpaper_desktop_enabled: true,
        ..Default::default()
    };
    let mut current = previous.clone();
    current.scan_interval_secs += 60;
    assert!(!current.wallpaper_changed_from(&previous));
}

#[test]
fn wallpaper_mode_change_requires_native_reconciliation() {
    let previous = AppSettings {
        wallpaper_desktop_enabled: true,
        ..Default::default()
    };
    let mut current = previous.clone();
    current.wallpaper_dynamic_bg_enabled = true;
    assert!(current.wallpaper_changed_from(&previous));
}

#[test]
fn cloud_wallpaper_rejects_malformed_stats_instead_of_rendering_zeroes() {
    let malformed = json!({
        "summary": {
            "totalTokens": 10,
            "totalRequests": 1
        },
        "tools": {},
        "models": {},
        "trends": [],
        "heatmap": {},
        "history": []
    });

    let Err(error) = wallstats_from_dashboard_json(&malformed) else {
        panic!("malformed cloud stats must not be accepted");
    };

    assert!(error.contains("malformed summary.inputTokens"));
}

#[test]
fn cloud_wallpaper_excludes_reserved_trend_metadata_from_token_totals() {
    let stats = json!({
        "summary": {
            "totalTokens": 100,
            "inputTokens": 60,
            "outputTokens": 40,
            "cachedTokens": 0,
            "totalCost": 0.1,
            "totalRequests": 40,
            "avgTokensPerReq": 2.5
        },
        "tools": {},
        "models": {},
        "trends": [{ "date": "09:00", "codex": 100, "__requests": 40 }],
        "heatmap": {},
        "history": []
    });

    let wall_stats = wallstats_from_dashboard_json(&stats).unwrap();
    assert_eq!(wall_stats.hourly_trend[9], 100);
}

// ---- Cloud "较昨日同期" (T10.195 review P1-1) ----

/// Minimal, otherwise-valid cloud dashboard JSON with the given
/// `comparison` value spliced in (or omitted entirely when `None`).
fn cloud_stats_json_with_comparison(comparison: Option<Value>) -> Value {
    let mut stats = json!({
        "summary": {
            "totalTokens": 100,
            "inputTokens": 60,
            "outputTokens": 40,
            "cachedTokens": 0,
            "totalCost": 0.1,
            "totalRequests": 10,
            "avgTokensPerReq": 10.0
        },
        "tools": {},
        "models": {},
        "trends": [],
        "heatmap": {},
        "history": []
    });
    if let Some(comparison) = comparison {
        stats
            .as_object_mut()
            .expect("stats fixture is an object")
            .insert("comparison".to_string(), comparison);
    }
    stats
}

#[test]
fn cloud_wallpaper_reads_yesterday_same_period_from_a_present_day_over_day_comparison() {
    let stats = cloud_stats_json_with_comparison(Some(json!({
        "window": { "kind": "dayOverDay" },
        "previous": { "summary": { "totalTokens": 990_451, "totalRequests": 65 } }
    })));
    let wall_stats = wallstats_from_dashboard_json(&stats).unwrap();
    assert_eq!(wall_stats.yesterday_total, 990_451);
    assert_eq!(wall_stats.yesterday_requests, 65);
}

#[test]
fn cloud_wallpaper_treats_a_missing_comparison_as_unknown() {
    let stats = cloud_stats_json_with_comparison(None);
    let wall_stats = wallstats_from_dashboard_json(&stats).unwrap();
    assert_eq!(wall_stats.yesterday_total, wallpaper::STAT_UNKNOWN);
    assert_eq!(wall_stats.yesterday_requests, wallpaper::STAT_UNKNOWN);
}

#[test]
fn cloud_wallpaper_treats_a_wrong_kind_comparison_as_unknown() {
    // e.g. `range` mapped to a week-over-week comparison instead of the
    // wallpaper's own always-"today" query -- must not be misread as a
    // same-time-of-day baseline.
    let stats = cloud_stats_json_with_comparison(Some(json!({
        "window": { "kind": "weekOverWeek" },
        "previous": { "summary": { "totalTokens": 500, "totalRequests": 5 } }
    })));
    let wall_stats = wallstats_from_dashboard_json(&stats).unwrap();
    assert_eq!(wall_stats.yesterday_total, wallpaper::STAT_UNKNOWN);
    assert_eq!(wall_stats.yesterday_requests, wallpaper::STAT_UNKNOWN);
}

#[test]
fn cloud_wallpaper_treats_a_zero_zero_previous_summary_as_an_unprovable_baseline() {
    // REQUIREMENTS REQ-COMP-01 / the review's P1-1: a cloud previous of
    // 0/0 means "基线缺失", not a real, successfully-read zero -- unlike
    // the local SQL path, the cloud RPC gives no way to tell those two
    // apart.
    let stats = cloud_stats_json_with_comparison(Some(json!({
        "window": { "kind": "dayOverDay" },
        "previous": { "summary": { "totalTokens": 0, "totalRequests": 0 } }
    })));
    let wall_stats = wallstats_from_dashboard_json(&stats).unwrap();
    // T10.210 (review P3-8): this must read back as `STAT_BASELINE_MISSING`,
    // not `STAT_UNKNOWN` — the change pill shows "基线缺失" here, never
    // "不可得"/"新增"/"持平" (the two sentinels used to be the same value,
    // which collapsed both into "不可得").
    assert_eq!(wall_stats.yesterday_total, wallpaper::STAT_BASELINE_MISSING);
    assert_eq!(
        wall_stats.yesterday_requests,
        wallpaper::STAT_BASELINE_MISSING
    );
}

#[test]
fn cloud_wallpaper_rejects_negative_previous_summary_as_unknown() {
    for (tokens, requests) in [(-10, 1), (10, -1), (-10, -1)] {
        let stats = cloud_stats_json_with_comparison(Some(json!({
            "window": { "kind": "dayOverDay" },
            "previous": { "summary": { "totalTokens": tokens, "totalRequests": requests } }
        })));
        let wall_stats = wallstats_from_dashboard_json(&stats).unwrap();
        assert_eq!(wall_stats.yesterday_total, wallpaper::STAT_UNKNOWN);
        assert_eq!(wall_stats.yesterday_requests, wallpaper::STAT_UNKNOWN);
    }
}

#[test]
fn cloud_wallpaper_baseline_missing_is_a_different_sentinel_from_unknown() {
    // Regression guard (T10.210): a missing/wrong-kind comparison and a
    // 0/0 comparison must not collapse back into the same value — one is
    // "the read failed", the other is "the read succeeded but proved
    // nothing", and the change pill draws different text for each.
    assert_ne!(wallpaper::STAT_UNKNOWN, wallpaper::STAT_BASELINE_MISSING);

    let missing = cloud_stats_json_with_comparison(None);
    let missing_stats = wallstats_from_dashboard_json(&missing).unwrap();
    let zero_zero = cloud_stats_json_with_comparison(Some(json!({
        "window": { "kind": "dayOverDay" },
        "previous": { "summary": { "totalTokens": 0, "totalRequests": 0 } }
    })));
    let zero_zero_stats = wallstats_from_dashboard_json(&zero_zero).unwrap();

    assert_eq!(missing_stats.yesterday_total, wallpaper::STAT_UNKNOWN);
    assert_eq!(
        zero_zero_stats.yesterday_total,
        wallpaper::STAT_BASELINE_MISSING
    );
    assert_ne!(
        missing_stats.yesterday_total,
        zero_zero_stats.yesterday_total
    );
}

#[test]
fn cloud_cache_savings_fail_closed_without_a_proven_split() {
    let root = temp_root("cloud-cache-savings-combined");
    let app = AppContext::for_test(root.clone());
    let combined = json!({
        "summary": {
            "cachedTokens": 100,
            "cacheReadTokens": 100,
            "cacheWriteTokens": 0,
            "cacheSavedUsd": 99.0,
            "cacheSavings": {
                "readSavedUsd": 99.0,
                "writePremiumUsd": 0.0,
                "netSavedUsd": 99.0,
                "fallbackPricedReadTokens": 0,
                "fallbackPricedWriteTokens": 0,
                "priceBasis": "uploaded-prices"
            }
        },
        "models": {
            "gpt-test": { "cached": 100, "cacheWrite": 0, "tool": "codex" }
        }
    });

    let processed = post_process_cloud_stats(&app, combined);
    assert!(processed["summary"].get("cacheReadTokens").is_none());
    assert!(processed["summary"].get("cacheWriteTokens").is_none());
    assert!(processed["summary"].get("cacheSavedUsd").is_none());
    // T10.183：净节省与读写拆分同一门槛，拆分被剥离时对象一并剥离。
    assert!(processed["summary"].get("cacheSavings").is_none());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn cloud_cache_savings_are_estimated_only_for_a_complete_consistent_split() {
    let root = temp_root("cloud-cache-savings-split");
    let app = AppContext::for_test(root.clone());
    let split = json!({
        "summary": {
            "cachedTokens": 100,
            "cacheReadTokens": 80,
            "cacheWriteTokens": 20
        },
        "models": {
            "gpt-test": {
                "cached": 100,
                "cacheRead": 80,
                "cacheWrite": 20,
                "tool": "codex"
            }
        }
    });

    let processed = post_process_cloud_stats(&app, split);
    assert!(processed["summary"]["cacheSavedUsd"].is_number());
    // T10.183：旧云端（未声明 cacheSavings 能力）由本机价格表桥接净节省，
    // 读取节省与 cacheSavedUsd 逐位相同；gpt-test 不在价格表里，读写都按兜底计数。
    let savings = &processed["summary"]["cacheSavings"];
    assert_eq!(savings["priceBasis"], json!("local-prices"));
    assert_eq!(
        savings["readSavedUsd"].as_f64().unwrap().to_bits(),
        processed["summary"]["cacheSavedUsd"]
            .as_f64()
            .unwrap()
            .to_bits()
    );
    assert_eq!(savings["fallbackPricedReadTokens"], json!(80));
    assert_eq!(savings["fallbackPricedWriteTokens"], json!(20));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn local_year_trends_use_canonical_year_month_keys() {
    let now = NaiveDate::from_ymd_opt(2026, 9, 1)
        .unwrap()
        .and_hms_opt(8, 0, 0)
        .unwrap();
    let buckets = initial_trends_at(StatsRange::Year, now, None);
    assert!(buckets.contains_key("2026-01"));
    assert!(buckets.contains_key("2026-12"));
    assert_eq!(
        trend_key(StatsRange::Year, "2026-09-01 08:00:00", "2026-09-01"),
        "2026-09"
    );
}

#[test]
fn custom_range_parses_inclusive_dates_and_rejects_bad_input() {
    let range =
        StatsRange::parse_with_bounds("custom", Some("2026-08-01"), Some("2026-08-31")).unwrap();
    assert_eq!(
        range.custom_bounds(),
        Some((
            NaiveDate::from_ymd_opt(2026, 8, 1).unwrap(),
            NaiveDate::from_ymd_opt(2026, 8, 31).unwrap()
        ))
    );
    assert_eq!(range.as_str(), "custom");
    assert!(!range.uses_hour_buckets());
    assert!(
        StatsRange::parse_with_bounds("custom", Some("2026-08-02"), Some("2026-08-02"))
            .unwrap()
            .uses_hour_buckets()
    );
    assert!(StatsRange::parse_with_bounds("custom", None, Some("2026-08-02")).is_err());
    assert!(
        StatsRange::parse_with_bounds("custom", Some("2026-08-03"), Some("2026-08-02")).is_err()
    );
    assert!(
        StatsRange::parse_with_bounds("custom", Some("2024-01-01"), Some("2026-09-05")).is_err()
    );
    assert!(
        StatsRange::parse_with_bounds("custom", Some("2026/08/01"), Some("2026-08-02")).is_err()
    );
    assert!(StatsRange::parse_with_bounds("custom", None, None).is_err());
    assert_eq!(
        StatsRange::parse_with_bounds("week", None, None).unwrap(),
        StatsRange::Week
    );
}

#[test]
fn custom_range_bounds_compare_against_the_preceding_equal_span() {
    let tz: Tz = "Asia/Shanghai".parse().unwrap();
    let now = tz.with_ymd_and_hms(2026, 9, 5, 10, 30, 0).unwrap();
    let range =
        StatsRange::parse_with_bounds("custom", Some("2026-08-01"), Some("2026-08-31")).unwrap();
    let bounds = query_bounds(range, now, DayStart::CALENDAR).unwrap();
    let window = bounds
        .comparison
        .expect("custom ranges always carry a comparison window");
    assert_eq!(window.kind, "periodOverPeriod");
    assert_eq!(window.bucket, ComparisonBucket::Day);
    assert_eq!(
        bounds.current_start.unwrap().to_rfc3339(),
        "2026-08-01T00:00:00+08:00"
    );
    assert_eq!(bounds.current_end.to_rfc3339(), "2026-08-31T23:59:59+08:00");
    assert_eq!(
        window.previous_start.to_rfc3339(),
        "2026-07-01T00:00:00+08:00"
    );
    assert_eq!(
        window.previous_end.to_rfc3339(),
        "2026-07-31T23:59:59+08:00"
    );
    assert_eq!(
        comparison_slot_count(
            window.current_start.naive_local(),
            window
                .current_end
                .date_naive()
                .and_time(window.aligned_time),
            window.bucket
        ),
        31
    );

    // 跨越“现在”的区间截到现在，上一区间对齐到同一进度。
    let open =
        StatsRange::parse_with_bounds("custom", Some("2026-09-01"), Some("2026-09-07")).unwrap();
    let open_bounds = query_bounds(open, now, DayStart::CALENDAR).unwrap();
    let open_window = open_bounds.comparison.unwrap();
    assert_eq!(open_bounds.current_end, now);
    assert_eq!(
        open_window.previous_start.to_rfc3339(),
        "2026-08-25T00:00:00+08:00"
    );
    assert_eq!(
        open_window.previous_end.to_rfc3339(),
        "2026-08-29T10:30:00+08:00"
    );

    // 单日用小时桶。
    let day =
        StatsRange::parse_with_bounds("custom", Some("2026-08-02"), Some("2026-08-02")).unwrap();
    let day_bounds = query_bounds(day, now, DayStart::CALENDAR).unwrap();
    assert_eq!(
        day_bounds.comparison.unwrap().bucket,
        ComparisonBucket::Hour
    );
}

#[test]
fn custom_range_trends_prefill_every_day_or_hour_and_echo_bounds() {
    let now = NaiveDate::from_ymd_opt(2026, 9, 5)
        .unwrap()
        .and_hms_opt(8, 0, 0)
        .unwrap();
    let range =
        StatsRange::parse_with_bounds("custom", Some("2026-08-30"), Some("2026-09-02")).unwrap();
    let buckets = initial_trends_at(range, now, None);
    assert_eq!(buckets.len(), 4);
    assert!(buckets.contains_key("2026-08-30"));
    assert!(buckets.contains_key("2026-09-02"));
    assert_eq!(
        trend_key(range, "2026-09-01 08:00:00", "2026-09-01"),
        "2026-09-01"
    );
    let day =
        StatsRange::parse_with_bounds("custom", Some("2026-09-01"), Some("2026-09-01")).unwrap();
    assert_eq!(initial_trends_at(day, now, None).len(), 24);
    assert_eq!(trend_key(day, "2026-09-01 08:15:00", "2026-09-01"), "08:00");

    let query = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: "custom".to_string(),
        start: Some("2026-08-30".to_string()),
        end: Some("2026-09-02".to_string()),
        timezone: "Asia/Shanghai".to_string(),
        ..Default::default()
    })
    .unwrap();
    let echo = query.echo_json();
    assert_eq!(echo["range"], "custom");
    assert_eq!(echo["start"], "2026-08-30");
    assert_eq!(echo["end"], "2026-09-02");
    assert_ne!(
        query.fingerprint(None),
        NormalizedStatsQuery::from_query(LocalStatsQuery {
            range: "custom".to_string(),
            start: Some("2026-08-29".to_string()),
            end: Some("2026-09-02".to_string()),
            timezone: "Asia/Shanghai".to_string(),
            ..Default::default()
        })
        .unwrap()
        .fingerprint(None)
    );
}

fn custom_query_fixture(start: &str, end: &str) -> NormalizedStatsQuery {
    NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: "custom".to_string(),
        start: Some(start.to_string()),
        end: Some(end.to_string()),
        timezone: "Asia/Shanghai".to_string(),
        ..Default::default()
    })
    .unwrap()
}

// T10.185: the v2 payload builders must transparently carry start/end for
// a custom range (this is the actual "parameter transmission" the task
// unlocks), while the legacy (`_v1`/timezone) signatures never see them —
// proof of *why* custom ranges must never fall back to a legacy RPC.
#[test]
fn cloud_v2_payloads_carry_custom_bounds_and_legacy_payloads_cannot() {
    let query = custom_query_fixture("2026-07-01", "2026-07-14");

    let dashboard_payload = query_v2_rpc_payload("user-1", &query);
    assert_eq!(dashboard_payload["p_query"]["range"], "custom");
    assert_eq!(dashboard_payload["p_query"]["start"], "2026-07-01");
    assert_eq!(dashboard_payload["p_query"]["end"], "2026-07-14");

    let details_request = CloudDetailsRequest {
        query: query.clone(),
        cursor: None,
        limit: 50,
    };
    let details_payload = details_v2_rpc_payload("user-1", &details_request);
    assert_eq!(details_payload["p_query"]["start"], "2026-07-01");
    assert_eq!(details_payload["p_query"]["end"], "2026-07-14");

    let entity_request = NormalizedEntityRequest {
        query: query.clone(),
        entity: NormalizedEntitySelector {
            kind: EntityKind::Tool,
            id: "codex".to_string(),
        },
    };
    let entity_payload = entity_v2_rpc_payload("user-1", &entity_request);
    assert_eq!(entity_payload["p_query"]["start"], "2026-07-01");
    assert_eq!(entity_payload["p_query"]["end"], "2026-07-14");

    // The legacy signatures have no start/end parameter at all: sending
    // "custom" as `p_range` there has nowhere honest to go, which is
    // exactly why `legacy_*_representable()` refuses it outright instead
    // of forwarding a query the SQL side cannot execute correctly.
    let legacy_dashboard = dashboard_legacy_rpc_payload("user-1", &query, true);
    assert!(legacy_dashboard.get("start").is_none());
    assert!(legacy_dashboard.get("end").is_none());
    let legacy_comparison = comparison_legacy_rpc_payload("user-1", &query);
    assert!(legacy_comparison.get("start").is_none());
    let legacy_details = details_legacy_rpc_payload("user-1", &details_request);
    assert!(legacy_details.get("start").is_none());
    let legacy_entity = entity_legacy_rpc_payload("user-1", &entity_request);
    assert!(legacy_entity.get("start").is_none());
}

#[test]
fn legacy_fallbacks_never_claim_a_custom_range_is_representable() {
    let custom = custom_query_fixture("2026-07-01", "2026-07-01");
    // No filters at all: the *only* reason these must say "no" is the
    // custom range, not filter cardinality (T10.185).
    assert!(!custom.legacy_dashboard_representable());
    assert!(!custom.legacy_filter_representable());

    let month = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: "month".to_string(),
        timezone: "Asia/Shanghai".to_string(),
        ..Default::default()
    })
    .unwrap();
    assert!(month.legacy_dashboard_representable());
    assert!(month.legacy_filter_representable());

    let custom_entity = NormalizedEntityRequest {
        query: custom,
        entity: NormalizedEntitySelector {
            kind: EntityKind::Tool,
            id: "codex".to_string(),
        },
    };
    assert!(!custom_entity.legacy_representable());
    let month_entity = NormalizedEntityRequest {
        query: month,
        entity: NormalizedEntitySelector {
            kind: EntityKind::Tool,
            id: "codex".to_string(),
        },
    };
    assert!(month_entity.legacy_representable());
}

#[test]
fn schema_rejection_of_custom_range_is_classified_as_range_unsupported() {
    // The exact, stable diagnostic a v2-capable-but-unmigrated Supabase
    // project raises from the shared `tokenledger_normalize_query_v2`
    // (T10.113's migration `20260905162953`): HTTP 400, SQLSTATE 22023,
    // message `query-v2: invalid range custom`.
    let body =
        r#"{"code":"22023","details":null,"hint":null,"message":"query-v2: invalid range custom"}"#;
    assert!(is_custom_range_rejected_by_schema(
        reqwest::StatusCode::BAD_REQUEST,
        body
    ));
    // An unrelated 400 must not be misclassified as range-unsupported.
    assert!(!is_custom_range_rejected_by_schema(
        reqwest::StatusCode::BAD_REQUEST,
        r#"{"code":"22P02","message":"invalid input syntax"}"#
    ));
    // Same body text under a different status must not match either.
    assert!(!is_custom_range_rejected_by_schema(
        reqwest::StatusCode::INTERNAL_SERVER_ERROR,
        body
    ));
    // T10.185 review P3-2 shared test vector: the SAME SQLSTATE 22023 but
    // a different, equally real Stats v2 rejection (a too-wide custom
    // range) must not be misread as the migration-not-run signal. Mirrors
    // Android's `SupabaseGatewayTest.kt` `isLegacyCustomRangeRejection`
    // negative case exactly (status 400, code 22023, detail
    // "query-v2: custom range exceeds 731 days").
    assert!(!is_custom_range_rejected_by_schema(
        reqwest::StatusCode::BAD_REQUEST,
        r#"{"code":"22023","message":"query-v2: custom range exceeds 731 days"}"#
    ));
    // Mirrors Android's other negative case: same detail text, but a 500
    // instead of 400 must not match.
    assert!(!is_custom_range_rejected_by_schema(
        reqwest::StatusCode::INTERNAL_SERVER_ERROR,
        r#"{"code":"22023","message":"query-v2: invalid range custom"}"#
    ));
    assert_eq!(
        CloudRpcFailure::new(
            "get_dashboard_stats_v2",
            CloudRpcFailureKind::RangeUnsupported
        )
        .safe_message(),
        CUSTOM_RANGE_CLOUD_UNSUPPORTED.get()
    );
}

/// T10.185 review P2-1/FI-1: the three former `reject_custom_range_for_cloud`
/// call sites (stats, details, entity) must no longer refuse `custom`
/// before ever reaching cloud code. Unlike the first version of this test
/// (review finding: it called the `_impl` functions directly, so it never
/// executed the command-level dispatch where two of the three rejections
/// actually lived, and a corrupt-config error masked the third), this now
/// drives the exact functions the client hits:
/// - stats: `get_cloud_stats_for_query_impl` directly — the former
///   rejection sat as the first line of this very function.
/// - details/entity: `get_usage_details_for_scope` /
///   `get_entity_dashboard_for_scope`, the scope-dispatch functions the
///   `#[tauri::command]` wrappers now delegate to — the former rejections
///   sat in the `StatsScope::Cloud` arm of exactly this dispatch, which a
///   call to the `_impl` function alone skips entirely.
///
/// Still hermetic like `cloud_wallpaper_failure_never_falls_back_to_a_local_system_write`:
/// a malformed (not missing) cloud config fails fast and deterministically
/// without consulting the real OS keyring, so each assertion is simply
/// "the failure is not the old client-side rejection text" — proving the
/// request was dispatched toward cloud code rather than rejected first.
#[test]
fn cloud_scope_no_longer_rejects_custom_ranges_before_reaching_cloud_code() {
    let root = temp_root("cloud-custom-range-t10185");
    let app = Arc::new(AppContext::for_test(root.clone()));
    fs::write(root.join(CLOUD_CONFIG_FILE), b"{not-json").unwrap();
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();

    let stats_error = rt
        .block_on(get_cloud_stats_for_query_impl(
            &app,
            custom_query_fixture("2026-07-01", "2026-07-14"),
        ))
        .unwrap_err();
    assert!(
            !stats_error.contains("自定义日期范围"),
            "cloud custom-range stats must reach real cloud code, not the removed rejection: {stats_error}"
        );

    let details_error = rt
        .block_on(get_usage_details_for_scope(
            app.clone(),
            UsageDetailsQuery {
                scope: Some("cloud".to_string()),
                range: "custom".to_string(),
                start: Some("2026-07-01".to_string()),
                end: Some("2026-07-14".to_string()),
                timezone: "Asia/Shanghai".to_string(),
                ..Default::default()
            },
        ))
        .unwrap_err();
    assert!(
            !details_error.contains("自定义日期范围"),
            "cloud custom-range details must reach the scope dispatch's cloud arm, not the removed rejection: {details_error}"
        );

    let entity_error = rt
        .block_on(get_entity_dashboard_for_scope(
            app.clone(),
            EntityDashboardQuery {
                scope: Some("cloud".to_string()),
                entity: Some(EntitySelectorInput {
                    kind: "tool".to_string(),
                    id: "codex".to_string(),
                }),
                range: "custom".to_string(),
                start: Some("2026-07-01".to_string()),
                end: Some("2026-07-14".to_string()),
                timezone: "Asia/Shanghai".to_string(),
                ..Default::default()
            },
        ))
        .unwrap_err();
    assert!(
            !entity_error.contains("自定义日期范围"),
            "cloud custom-range entity dashboard must reach the scope dispatch's cloud arm, not the removed rejection: {entity_error}"
        );

    fs::remove_dir_all(root).unwrap();
}

/// T10.185 review P2-1/FI-3a: `classify_cloud_rpc_failure` (the pure
/// classification chain extracted from `CloudRpcContext::call`) must keep
/// telling apart the two distinct old-server shapes: a v2 RPC that does
/// not exist at all (`MissingSignature`) versus one that exists but whose
/// shared normalizer schema-rejects `custom` because migration
/// `20260905162953` has not run yet (`RangeUnsupported`). Losing the
/// latter branch would make an unmigrated server's honest 400/`22023`
/// fall through to a generic `Http(400)`, which `safe_message()` would
/// render as "Cloud RPC request failed (HTTP 400)." instead of "云端范围受限".
#[test]
fn classify_cloud_rpc_failure_tells_missing_signature_from_unmigrated_schema_rejection() {
    let missing_signature_body = r#"{"code":"PGRST202","message":"Could not find the function public.get_dashboard_stats_v2 in the schema cache"}"#;
    assert_eq!(
        classify_cloud_rpc_failure(
            reqwest::StatusCode::NOT_FOUND,
            missing_signature_body,
            "get_dashboard_stats_v2",
        ),
        CloudRpcFailureKind::MissingSignature
    );

    let unmigrated_schema_body = r#"{"code":"22023","message":"query-v2: invalid range custom"}"#;
    assert_eq!(
        classify_cloud_rpc_failure(
            reqwest::StatusCode::BAD_REQUEST,
            unmigrated_schema_body,
            "get_dashboard_stats_v2",
        ),
        CloudRpcFailureKind::RangeUnsupported
    );

    // An unrelated 400 (not the specific 22023/invalid-range-custom shape)
    // must not be swept into `RangeUnsupported`.
    let unrelated_bad_request = r#"{"code":"22P02","message":"invalid input syntax"}"#;
    assert_eq!(
        classify_cloud_rpc_failure(
            reqwest::StatusCode::BAD_REQUEST,
            unrelated_bad_request,
            "get_dashboard_stats_v2",
        ),
        CloudRpcFailureKind::Http(400)
    );

    assert_eq!(
        classify_cloud_rpc_failure(
            reqwest::StatusCode::FORBIDDEN,
            "{}",
            "get_dashboard_stats_v2"
        ),
        CloudRpcFailureKind::AuthRequired
    );
}

fn synthetic_cloud_rpc_context(app: &AppContext) -> CloudRpcContext {
    // T10.185 review P2-1/FI-3b: a hand-built context for exercising the
    // `resolve_cloud_*_v2_result` decision functions directly. It is never
    // used to send a request or to check `session_lease` in the tests
    // that use it below (both arms under test return before touching
    // `context` again), so a dummy lease and loopback-only config are
    // safe — no network call, no real OS keyring, no real coordinator
    // state is touched.
    CloudRpcContext {
        app: app.clone(),
        config: CloudConfig {
            supabase_url: "http://127.0.0.1:1".to_string(),
            supabase_key: "test-key".to_string(),
            session: None,
        },
        session: CloudSession {
            access_token: "fixture-access".to_string(),
            refresh_token: "fixture-refresh".to_string(),
            user_id: "fixture-user".to_string(),
            email: "fixture@example.invalid".to_string(),
            expires_at: 9_999_999_999,
        },
        client: reqwest::Client::new(),
        session_lease: CloudSessionUseLease {
            coordinator: cloud_session_coordinator(),
            generation: 0,
            gate_epoch: 0,
        },
    }
}

/// T10.185 review P2-1/FI-3b: when the v2 signature is entirely missing
/// (old/unmigrated server, not just the migration-not-run schema
/// rejection) and the query used a custom range, no legacy dashboard
/// signature has ever accepted `start`/`end`, so the result must stay the
/// specific `CUSTOM_RANGE_CLOUD_UNSUPPORTED` text — never the generic
/// capability-missing `safe_message()`. Drives the real
/// `resolve_cloud_dashboard_v2_result` with a synthetic failure; no
/// network or keyring involved.
#[test]
fn missing_signature_with_custom_range_keeps_the_range_message_for_dashboard() {
    let root = temp_root("cloud-custom-range-t10185-dashboard-resolve");
    let app = AppContext::for_test(root.clone());
    let context = synthetic_cloud_rpc_context(&app);
    let query = custom_query_fixture("2026-07-01", "2026-07-14");
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();

    let error = rt
        .block_on(resolve_cloud_dashboard_v2_result(
            &context,
            &query,
            Err(CloudRpcFailure::new(
                RPC_DASHBOARD_STATS_V2,
                CloudRpcFailureKind::MissingSignature,
            )),
        ))
        .unwrap_err();
    assert_eq!(error, CUSTOM_RANGE_CLOUD_UNSUPPORTED.get());
    fs::remove_dir_all(root).unwrap();
}

/// v2 直接汇总明细行，服务端的 `stale` 与 `lastRefreshedAt` 说的是物化视图，成功的 v2 响应不能带着它们往下走。
#[test]
fn successful_v2_dashboard_drops_the_materialized_view_freshness() {
    let root = temp_root("cloud-v2-live-aggregate");
    let app = AppContext::for_test(root.clone());
    let context = synthetic_cloud_rpc_context(&app);
    let query = custom_query_fixture("2026-07-01", "2026-07-14");
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let response = json!({
        "meta": { "stale": true, "lastRefreshedAt": "2026-07-13T00:00:00Z", "generatedAt": "2026-07-14T08:00:00Z", "query": query.request_json() }
    });

    let (dashboard, used_v2) = rt
        .block_on(resolve_cloud_dashboard_v2_result(
            &context,
            &query,
            Ok(response),
        ))
        .unwrap();
    assert!(used_v2);
    assert_eq!(dashboard["meta"]["stale"], json!(false));
    assert_eq!(dashboard["meta"]["lastRefreshedAt"], Value::Null);
    assert_eq!(
        dashboard["meta"]["generatedAt"],
        json!("2026-07-14T08:00:00Z")
    );
    fs::remove_dir_all(root).unwrap();
}

/// T10.185 review P2-1/FI-3b: same invariant as the dashboard case above,
/// for the usage-details RPC.
#[test]
fn missing_signature_with_custom_range_keeps_the_range_message_for_details() {
    let root = temp_root("cloud-custom-range-t10185-details-resolve");
    let app = AppContext::for_test(root.clone());
    let context = synthetic_cloud_rpc_context(&app);
    let request = CloudDetailsRequest {
        query: custom_query_fixture("2026-07-01", "2026-07-14"),
        cursor: None,
        limit: 50,
    };
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();

    let error = rt
        .block_on(resolve_cloud_details_v2_result(
            &context,
            &request,
            Err(CloudRpcFailure::new(
                RPC_USAGE_DETAILS_V2,
                CloudRpcFailureKind::MissingSignature,
            )),
        ))
        .unwrap_err();
    assert_eq!(error, CUSTOM_RANGE_CLOUD_UNSUPPORTED.get());
    fs::remove_dir_all(root).unwrap();
}

/// T10.185 review P2-1/FI-3b: same invariant as the dashboard case above,
/// for the entity dashboard RPC.
#[test]
fn missing_signature_with_custom_range_keeps_the_range_message_for_entity() {
    let root = temp_root("cloud-custom-range-t10185-entity-resolve");
    let app = AppContext::for_test(root.clone());
    let context = synthetic_cloud_rpc_context(&app);
    let normalized = normalize_entity_query(&EntityDashboardQuery {
        scope: Some("cloud".to_string()),
        entity: Some(EntitySelectorInput {
            kind: "tool".to_string(),
            id: "codex".to_string(),
        }),
        range: "custom".to_string(),
        start: Some("2026-07-01".to_string()),
        end: Some("2026-07-14".to_string()),
        timezone: "Asia/Shanghai".to_string(),
        ..Default::default()
    })
    .unwrap();
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();

    let error = rt
        .block_on(resolve_cloud_entity_v2_result(
            &context,
            &normalized,
            Err(CloudRpcFailure::new(
                RPC_ENTITY_DASHBOARD_V2,
                CloudRpcFailureKind::MissingSignature,
            )),
        ))
        .unwrap_err();
    assert_eq!(error, CUSTOM_RANGE_CLOUD_UNSUPPORTED.get());
    fs::remove_dir_all(root).unwrap();
}

/// T10.185 review P2-1/FI-2R: the persistent stats cache fingerprint must
/// key on time zone, not just the wall-clock `start`/`end` dates. Once
/// cloud `custom` ranges are live, the same `start`/`end` in two
/// different time zones are different absolute windows (a UTC+8 and a
/// UTC-8 "2026-07-01..2026-07-14" cover different instants) — without
/// this, they would collide in the persistent cache.
#[test]
fn fingerprint_differs_across_time_zones_for_the_same_custom_range() {
    let shanghai = custom_query_fixture("2026-07-01", "2026-07-14");
    let los_angeles = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: "custom".to_string(),
        start: Some("2026-07-01".to_string()),
        end: Some("2026-07-14".to_string()),
        timezone: "America/Los_Angeles".to_string(),
        ..Default::default()
    })
    .unwrap();
    assert_ne!(shanghai.timezone, los_angeles.timezone);
    assert_ne!(shanghai.fingerprint(None), los_angeles.fingerprint(None));
}

/// T10.185 review P3-1: a custom range whose start is after "today" in
/// the request's time zone can never be satisfied — reject it locally
/// (clear, specific message) rather than let it reach a cloud RPC and
/// come back as a network-classified error.
#[test]
fn custom_range_start_after_today_in_request_timezone_is_rejected() {
    let far_future_error = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: "custom".to_string(),
        start: Some("2099-06-15".to_string()),
        end: Some("2099-06-15".to_string()),
        timezone: "Asia/Shanghai".to_string(),
        ..Default::default()
    })
    .unwrap_err();
    assert!(far_future_error.contains("after today"));
    assert!(!far_future_error.contains("云端版本不兼容"));

    // "today" itself, in the request's time zone, must still be allowed —
    // this is a "not after today" rule, not "must be strictly before".
    let today_in_shanghai = Utc::now().with_timezone(&"Asia/Shanghai".parse::<Tz>().unwrap());
    let today = today_in_shanghai
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let allowed = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: "custom".to_string(),
        start: Some(today.clone()),
        end: Some(today),
        timezone: "Asia/Shanghai".to_string(),
        ..Default::default()
    });
    assert!(
        allowed.is_ok(),
        "today itself must be an allowed custom-range start: {allowed:?}"
    );
}

#[test]
fn cloud_wallpaper_failure_never_falls_back_to_a_local_system_write() {
    let root = temp_root("cloud-wallpaper-fail-closed");
    let app = AppContext::for_test(root.clone());
    let settings = AppSettings {
        wallpaper_desktop_enabled: true,
        wallpaper_dynamic_bg_enabled: false,
        wallpaper_use_cloud: true,
        ..Default::default()
    };
    settings::save_settings_file(&app, &settings).unwrap();
    // Keep this test hermetic: a missing config would otherwise let the
    // production loader consult (and potentially migrate) the developer's
    // real operating-system credential store.
    fs::write(root.join(CLOUD_CONFIG_FILE), b"{not-json").unwrap();

    let error = perform_wallpaper_update(&app, "desktop").unwrap_err();

    assert!(error.contains("Cloud wallpaper update aborted"));
    assert!(!root.join("wallpapers/wallpaper_current.png").exists());
    assert!(!root.join("lockscreens/lockscreen_current.png").exists());
    fs::remove_dir_all(root).unwrap();
}

#[cfg(not(target_os = "windows"))]
#[test]
fn direct_lockscreen_request_is_rejected_before_rendering() {
    let root = temp_root("unsupported-lockscreen");
    let app = AppContext::for_test(root.clone());

    let error = perform_wallpaper_update(&app, "lockscreen").unwrap_err();

    assert!(error.contains("only supported on Windows"));
    assert!(!root.join("lockscreens/lockscreen_current.png").exists());
    assert!(!root.join("lockscreens").exists());
    fs::remove_dir_all(root).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn dynamic_desktop_update_skips_cloud_stats_and_raster_rendering() {
    let root = temp_root("dynamic-wallpaper-no-stats");
    let app = AppContext::for_test(root.clone());
    let settings = AppSettings {
        wallpaper_desktop_enabled: true,
        wallpaper_dynamic_bg_enabled: true,
        wallpaper_use_cloud: true,
        ..Default::default()
    };
    settings::save_settings_file(&app, &settings).unwrap();

    let (desktop, lockscreen, returned_path) = perform_wallpaper_update(&app, "desktop").unwrap();

    assert!(desktop);
    assert!(!lockscreen);
    assert!(returned_path.ends_with("wallpapers/wallpaper_current.png"));
    assert!(!Path::new(&returned_path).exists());
    fs::remove_dir_all(root).unwrap();
}
