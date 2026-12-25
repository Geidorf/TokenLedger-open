use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};

use chrono::{Duration, Local};
use serde_json::{json, Value};

use super::args::{parse, Command, Invocation};
use super::*;
use crate::db;
use crate::language::{has_chinese, with_lang, Lang};
use crate::machine_report::{
    budget_json, gateway_json, stats_query, status_json, usage_json, GatewayArgs, RangeArg,
    UsageArgs, UsageGroup, SCHEMA_VERSION,
};

static COUNTER: AtomicU64 = AtomicU64::new(0);

fn test_app(label: &str) -> (AppContext, std::path::PathBuf) {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_cli_{label}_{}_{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_dir_all(&path);
    let app = AppContext::for_test(path.clone());
    db::init_db(&app.db_path()).expect("init db");
    crate::usage::gateway_overlay::publish_query_snapshot(&app).unwrap();
    (app, path)
}

fn storage_time(offset: Duration) -> String {
    (Local::now() - offset)
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

/// 今天两条（两个 Agent）、一年多前一条。
fn seed(app: &AppContext) {
    let conn = db::get_connection(&app.db_path()).unwrap();
    let now = storage_time(Duration::zero());
    let old = storage_time(Duration::days(400));
    conn.execute_batch(&format!(
        "INSERT INTO token_logs(tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,timestamp,session_id,unique_key,machine_id,cost_usd) VALUES
        ('codex','gpt-5',1000,200,0,0,'{now}','s1','k1','m',0.5),
        ('claude','claude-sonnet-4',300,100,0,0,'{now}','s2','k2','m',0.25),
        ('codex','gpt-5',7,3,0,0,'{old}','s3','k3','m',0.01);"
    ))
    .unwrap();
    drop(conn);
    crate::usage::gateway_overlay::publish_query_snapshot(app).unwrap();
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|value| value.to_string()).collect()
}

fn invocation(list: &[&str]) -> Invocation {
    parse(&args(list)).expect("parse")
}

#[test]
fn parses_commands_ranges_and_flags() {
    assert_eq!(invocation(&[]).command, Command::Help);
    let usage = invocation(&["usage", "week", "--by", "model", "--json"]);
    assert!(usage.json);
    assert_eq!(
        usage.command,
        Command::Usage(UsageArgs {
            range: RangeArg::Named("week".into()),
            by: Some(UsageGroup::Model),
            tools: vec![],
            models: vec![],
        })
    );
    let custom = invocation(&[
        "usage",
        "--from=2026-10-01",
        "--to",
        "2026-10-07",
        "--agent",
        "codex",
    ]);
    let Command::Usage(custom) = custom.command else {
        panic!("usage");
    };
    assert_eq!(
        custom.range,
        RangeArg::Custom {
            start: "2026-10-01".into(),
            end: "2026-10-07".into()
        }
    );
    assert_eq!(custom.tools, vec!["codex".to_string()]);
    assert_eq!(
        invocation(&["gateway", "-n", "3"]).command,
        Command::Gateway(GatewayArgs { limit: 3 })
    );
    assert_eq!(
        invocation(&["status", "--no-quota"]).command,
        Command::Status { quota: false }
    );
}

#[test]
fn rejects_bad_arguments() {
    for bad in [
        vec!["nope"],
        vec!["usage", "--by", "planet"],
        vec!["usage", "--from", "2026-10-01"],
        vec![
            "usage",
            "today",
            "--from",
            "2026-10-01",
            "--to",
            "2026-10-02",
        ],
        vec!["usage", "--from", "2026-10-05", "--to", "2026-10-01"],
        vec!["usage", "--from", "10/01/2026", "--to", "2026-10-02"],
        vec!["usage", "today", "week"],
        vec!["gateway", "--limit", "0"],
        vec!["export", "--format", "xml"],
        vec!["quota", "extra"],
    ] {
        assert!(parse(&args(&bad)).is_err(), "{bad:?} should be rejected");
    }
}

#[test]
fn usage_matches_dashboard_stats_and_splits_by_agent() {
    let (app, root) = test_app("usage");
    seed(&app);
    let usage = invocation(&["usage", "today", "--by", "agent", "--json"]);
    let Command::Usage(usage) = &usage.command else {
        panic!("usage");
    };
    let value = usage_json(&app, usage).unwrap();
    assert_eq!(value["schemaVersion"], json!(SCHEMA_VERSION));
    assert_eq!(value["range"], json!("today"));
    assert_eq!(value["summary"]["totalTokens"], json!(1600));
    assert_eq!(value["summary"]["totalRequests"], json!(2));
    let rows = value["breakdown"]["rows"].as_array().unwrap();
    assert_eq!(value["breakdown"]["available"], json!(true));
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["id"], json!("codex"));
    assert_eq!(rows[0]["totalTokens"], json!(1200));

    let text = render_usage(&value);
    assert!(text.contains("今日用量"));
    assert!(text.contains("1.6K"));

    // 没有网关账本时账号维度不可用，而不是 0。
    let account = UsageArgs {
        by: Some(UsageGroup::Account),
        ..usage.clone()
    };
    let account_value = usage_json(&app, &account).unwrap();
    assert_eq!(account_value["breakdown"]["available"], json!(false));
    assert!(render_usage(&account_value).contains("不可用"));

    // The desktop initializes WAL mode, so compare it after the query fixture.
    let stats = crate::usage::get_stats_impl(&app, "today".into()).unwrap();
    assert_eq!(
        value["summary"]["totalTokens"],
        stats["summary"]["totalTokens"]
    );
    assert_eq!(value["summary"]["totalCost"], stats["summary"]["totalCost"]);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn usage_filters_by_agent() {
    let (app, root) = test_app("filter");
    seed(&app);
    let usage = UsageArgs {
        range: RangeArg::Named("all".into()),
        by: None,
        tools: vec!["codex".into()],
        models: vec![],
    };
    let value = usage_json(&app, &usage).unwrap();
    assert_eq!(value["summary"]["totalTokens"], json!(1210));
    assert_eq!(value["filters"]["agents"], json!(["codex"]));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn export_csv_and_json_share_columns_and_window() {
    let (app, root) = test_app("export");
    seed(&app);
    let (csv, count) =
        crate::usage::export_ledger_impl(&app, None, LedgerExportFormat::Csv).unwrap();
    assert_eq!(count, 3);
    assert!(
        csv.starts_with("id,tool,model,input_tokens"),
        "standard output feeds scripts, so it has no BOM"
    );
    assert_eq!(csv.lines().count(), 4);

    let today = stats_query(&RangeArg::Named("today".into()), &[], &[]);
    let (json_text, count) =
        crate::usage::export_ledger_impl(&app, Some(today), LedgerExportFormat::Json).unwrap();
    assert_eq!(count, 2);
    let items: Value = serde_json::from_str(&json_text).unwrap();
    let items = items.as_array().unwrap();
    assert_eq!(items.len(), 2);
    let header: Vec<&str> = csv.lines().next().unwrap().split(',').collect();
    let keys: Vec<&str> = items[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(header, keys);

    let output = root.join("out.csv");
    let export = invocation(&["export", "today", "--output", output.to_str().unwrap()]);
    let text = execute(&app, &export).unwrap();
    assert!(text.contains("已导出 2 条记录"));
    let file = fs::read_to_string(&output).unwrap();
    assert!(
        file.starts_with("\u{feff}id,"),
        "saved CSV opens correctly in Excel"
    );
    assert_eq!(file.lines().count(), 3);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn budget_reports_rules_with_their_scope() {
    let (app, root) = test_app("budget");
    seed(&app);
    let settings: crate::budget::BudgetSettings = serde_json::from_value(json!({
        "notify": false,
        "rules": [{
            "id": "daily-tokens",
            "period": "day",
            "metric": "tokens",
            "scopeKind": "all",
            "limit": 2000,
            "warnPercent": 70
        }]
    }))
    .unwrap();
    crate::budget::save_settings(app.app_data_dir(), &settings).unwrap();
    let value = budget_json(&app).unwrap();
    let status = &value["statuses"][0];
    assert_eq!(status["ruleId"], json!("daily-tokens"));
    assert_eq!(status["used"], json!(1600.0));
    assert_eq!(status["percent"], json!(80.0));
    assert_eq!(status["level"], json!("warn"));
    assert_eq!(status["scopeKind"], json!("all"));
    assert!(render_budget(&value).contains("接近上限"));

    let status = status_json(&app, false).unwrap();
    assert!(status["text"]
        .as_str()
        .unwrap()
        .starts_with("今日 1.6K · ≈$0.75 | 预算 80% | 统计快照 "));
    // 文字换了写法，数值字段还是原来的数。
    assert_eq!(status["today"]["totalTokens"], json!(1600));
    assert_eq!(status["today"]["totalCost"], json!(0.75));
    assert_eq!(status["budget"]["used"], json!(1600.0));
    assert_eq!(status["budget"]["percent"], json!(80.0));
    assert!(status["quota"].is_null());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn gateway_without_config_reports_stopped_and_empty() {
    let (app, root) = test_app("gateway");
    let value = gateway_json(&app, &GatewayArgs { limit: 5 }, |_| false).unwrap();
    assert_eq!(value["running"], json!(false));
    assert_eq!(value["baseUrl"], Value::Null);
    assert_eq!(value["providerCount"], json!(0));
    assert_eq!(value["recent"], json!([]));
    assert!(render_gateway(&value).contains("最近没有经过网关的请求"));

    let value = gateway_json(&app, &GatewayArgs { limit: 5 }, |_| true).unwrap();
    assert_eq!(value["baseUrl"], json!("http://127.0.0.1:3462/v1"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn gateway_recent_rows_drop_sessions_and_errors() {
    let (app, root) = test_app("gateway_ledger");
    let dir = app.app_data_dir().join("gateway");
    fs::create_dir_all(&dir).unwrap();
    let line = r#"{"ts":"2026-10-24T01:02:03Z","requestId":"r1","agent":"codex","session":"secret-session","endpoint":"responses","provider":"p","requestedModel":"group/fast","upstreamModel":"m","wire":"responses","stream":false,"status":502,"ok":false,"input":1,"output":2,"cacheRead":0,"cacheWrite":0,"latencyMs":5,"error":"upstream said no","group":"fast","member":"p/m"}"#;
    fs::write(dir.join("usage-v1.jsonl"), format!("{line}\n")).unwrap();
    let value = gateway_json(&app, &GatewayArgs { limit: 5 }, |_| false).unwrap();
    let text = value.to_string();
    assert!(!text.contains("secret-session"));
    assert!(!text.contains("upstream said no"));
    let row = &value["recent"][0];
    assert_eq!(row["member"], json!("p/m"));
    assert_eq!(row["ok"], json!(false));
    assert!(render_gateway(&value).contains("✗502"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn table_aligns_wide_characters() {
    let mut table =
        render::Table::new(&[("名称", render::Align::Left), ("值", render::Align::Right)]);
    table.row(vec!["中文".into(), "1".into()]);
    table.row(vec!["abcdef".into(), "22".into()]);
    let text = table.render();
    let widths: Vec<usize> = text.lines().map(render::display_width).collect();
    assert_eq!(widths[0], widths[2]);
    assert_eq!(widths[2], widths[3]);
}

#[test]
fn text_tables_write_numbers_like_the_dashboard() {
    let report = json!({
        "range": "today",
        "summary": {
            "totalTokens": 999_999, "inputTokens": 1_234, "outputTokens": 999,
            "cachedTokens": 2_500_000_000_i64, "totalCost": 0.004, "totalRequests": 1_234,
        },
        "breakdown": { "by": "model", "available": true, "rows": [{
            "name": "m", "totalTokens": 1_150, "cost": null, "requests": 12_345,
        }] },
    });
    let text = render_usage(&report);
    for shown in [
        "1.00M",
        "1.2K",
        "999",
        "2.50B",
        "<$0.01",
        "1,234",
        "不可得",
        "12,345",
    ] {
        assert!(text.contains(shown), "{shown} missing in\n{text}");
    }

    let budget = render_budget(&json!({ "statuses": [{
        "scopeKind": "all", "period": "day", "metric": "cost",
        "used": 9.996, "limit": 10.0, "percent": 99.96, "level": "warn",
    }] }));
    for shown in ["≈$10.00", "99%", "接近上限"] {
        assert!(budget.contains(shown), "{shown} missing in\n{budget}");
    }

    let window = json!({ "unit": "percent", "used": 80.4, "remaining": 19.6 });
    assert_eq!(window_remaining_text(&window), "20% 剩余");
}

#[test]
fn json_keeps_raw_numbers_and_field_names() {
    let (app, root) = test_app("json_numbers");
    seed(&app);
    let usage = usage_json(
        &app,
        &UsageArgs {
            range: RangeArg::Named("today".into()),
            by: Some(UsageGroup::Agent),
            tools: vec![],
            models: vec![],
        },
    )
    .unwrap();
    assert_eq!(usage["summary"]["totalTokens"], json!(1600));
    assert_eq!(usage["summary"]["totalCost"], json!(0.75));
    let keys = |value: &Value| -> Vec<String> {
        let mut keys: Vec<_> = value.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        keys
    };
    assert_eq!(
        keys(&usage["breakdown"]["rows"][0]),
        [
            "cachedTokens",
            "cost",
            "id",
            "inputTokens",
            "name",
            "outputTokens",
            "requests",
            "totalTokens"
        ]
    );
    let status = status_json(&app, false).unwrap();
    assert_eq!(
        keys(&status),
        [
            "budget",
            "budgetUnknown",
            "command",
            "quota",
            "quotaExpired",
            "quotaMessage",
            "schemaVersion",
            "snapshot",
            "snapshotMessage",
            "text",
            "today"
        ]
    );
    let _ = fs::remove_dir_all(root);
}

fn usage_args(range: &str, by: Option<UsageGroup>, tools: &[&str], models: &[&str]) -> UsageArgs {
    UsageArgs {
        range: RangeArg::Named(range.into()),
        by,
        tools: args(tools),
        models: args(models),
    }
}

#[test]
fn a_snapshot_from_an_earlier_day_reports_unknown_instead_of_zero() {
    let (app, root) = test_app("unknown_period");
    seed(&app);
    crate::query_snapshot::backdate_for_test(
        app.app_data_dir(),
        (Local::now() - Duration::days(2)).to_utc(),
    );
    let value = usage_json(
        &app,
        &usage_args("today", Some(UsageGroup::Agent), &[], &[]),
    )
    .unwrap();
    assert!(value["summary"]
        .as_object()
        .unwrap()
        .values()
        .all(Value::is_null));
    assert_eq!(value["snapshot"]["stale"], json!(true));
    assert_eq!(value["snapshot"]["coversPeriod"], json!(false));
    assert_eq!(value["breakdown"]["available"], json!(false));
    assert_eq!(value["breakdown"]["rows"], json!([]));
    let text = render_usage(&value);
    assert!(text.contains("数据到 "), "{text}");
    assert!(!text.contains("网关"), "{text}");

    // 全部历史没有起点：旧快照里的数照样给，只标过期。
    let all = usage_json(&app, &usage_args("all", None, &[], &[])).unwrap();
    assert_eq!(all["summary"]["totalTokens"], json!(1610));
    assert_eq!(all["snapshot"]["coversPeriod"], json!(true));
    assert_eq!(all["snapshot"]["stale"], json!(true));

    let settings: crate::budget::BudgetSettings = serde_json::from_value(json!({ "rules": [
        { "id": "d", "period": "day", "metric": "tokens", "scopeKind": "all", "limit": 2000 },
        { "id": "t", "period": "day", "metric": "tokens", "scopeKind": "tool", "scopeId": "codex", "limit": 2000 }
    ]}))
    .unwrap();
    crate::budget::save_settings(app.app_data_dir(), &settings).unwrap();
    let budget = budget_json(&app).unwrap();
    for status in budget["statuses"].as_array().unwrap() {
        assert!(status["used"].is_null() && status["percent"].is_null());
        assert_eq!(status["level"], json!("unavailable"));
    }
    assert_eq!(budget["snapshot"]["coversPeriod"], json!(false));

    let status = status_json(&app, false).unwrap();
    assert!(status["today"]["totalTokens"].is_null());
    assert!(status["budget"].is_null());
    assert_eq!(status["budgetUnknown"], json!(2));
    let text = status["text"].as_str().unwrap();
    assert!(text.starts_with("今日 未知（数据到 "), "{text}");
    assert!(text.ends_with(" | 预算 未知"), "{text}");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn an_empty_breakdown_still_shows_that_the_snapshot_is_old() {
    for (by, available) in [("agent", true), ("account", false)] {
        let text = render_usage(&json!({
            "range": "today", "summary": {}, "snapshotMessage": "统计快照已过期",
            "breakdown": { "by": by, "available": available, "rows": [] },
        }));
        assert!(text.ends_with("统计快照已过期\n"), "{text}");
    }
}

#[test]
fn filters_accept_any_case_and_display_names_and_reject_unknown_ones() {
    let (app, root) = test_app("filter_names");
    seed(&app);
    let conn = db::get_connection(&app.db_path()).unwrap();
    conn.execute(
        "INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id) \
         VALUES ('qwen','qwen3-coder',1,1,'2026-01-01 00:00:00','s4','k4','m')",
        [],
    )
    .unwrap();
    drop(conn);
    crate::usage::gateway_overlay::publish_query_snapshot(&app).unwrap();
    let total = |tools: &[&str], models: &[&str]| {
        usage_json(&app, &usage_args("all", None, tools, models))
            .map(|value| value["summary"]["totalTokens"].clone())
    };
    for name in ["claude", "Claude", " CLAUDE ", "claude-code"] {
        assert_eq!(total(&[name], &[]).unwrap(), json!(400), "{name}");
    }
    assert_eq!(total(&["qwen code"], &[]).unwrap(), json!(2));
    assert_eq!(total(&["Codex", "codex"], &["GPT-5"]).unwrap(), json!(1210));
    let echoed = usage_json(&app, &usage_args("all", None, &["Claude"], &[])).unwrap();
    assert_eq!(echoed["filters"]["agents"], json!(["claude"]));

    let error = total(&["nosuch"], &[]).unwrap_err();
    assert!(
        error.contains("nosuch") && error.contains("Claude、Codex、Qwen Code"),
        "{error}"
    );
    let error = total(&[], &["opus"]).unwrap_err();
    assert!(error.contains("claude-sonnet-4、gpt-5"), "{error}");
    // 用过但这段时间没用：是 0，不是错误。
    let today = usage_json(&app, &usage_args("today", None, &["qwen"], &[])).unwrap();
    assert_eq!(today["summary"]["totalTokens"], json!(0));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_failed_publish_after_scan_is_reported() {
    let text = render_scan(&json!({ "inserted": 3, "snapshotError": "磁盘已满" }));
    assert!(text.contains("新增 3 条") && text.contains("磁盘已满"));
}

#[test]
fn the_language_flag_works_anywhere_on_the_line() {
    let (lang, rest) = args::take_lang(args(&["--lang", "en", "usage", "--json"])).unwrap();
    assert_eq!((lang, rest), (Some(Lang::En), args(&["usage", "--json"])));
    let (lang, rest) = args::take_lang(args(&["quota", "--lang=zh"])).unwrap();
    assert_eq!((lang, rest), (Some(Lang::Zh), args(&["quota"])));
    assert_eq!(args::take_lang(args(&["quota"])).unwrap().0, None);
    for bad in [&["--lang"][..], &["--lang", "fr"], &["--lang="]] {
        assert!(args::take_lang(args(bad)).is_err(), "{bad:?}");
    }
}

/// 英文模式下每个命令的文字输出、帮助与参数报错都不含中文；JSON 的字段与中文模式相同。
#[test]
fn english_output_has_no_chinese() {
    let (app, root) = test_app("english");
    seed(&app);
    let settings: crate::budget::BudgetSettings = serde_json::from_value(json!({
        "notify": false,
        "rules": [
            { "id": "a", "period": "day", "metric": "tokens", "scopeKind": "all", "limit": 2000, "warnPercent": 70 },
            { "id": "b", "period": "week", "metric": "cost", "scopeKind": "tool", "scopeId": "codex", "limit": 0.1, "warnPercent": 70 },
            { "id": "c", "period": "month", "metric": "cost", "scopeKind": "provider", "scopeId": "acct", "limit": 5, "warnPercent": 70 },
        ]
    }))
    .unwrap();
    crate::budget::save_settings(app.app_data_dir(), &settings).unwrap();
    let commands: &[&[&str]] = &[
        &["usage"],
        &["usage", "week", "--by", "agent"],
        &["usage", "month", "--by", "model"],
        &["usage", "all", "--by", "account"],
        &["quota"],
        &["budget"],
        &["gateway"],
        &["status"],
    ];
    let run = |lang, list: &[&str]| {
        with_lang(lang, || execute(&app, &invocation(list))).unwrap_or_else(|error| error)
    };
    for list in commands {
        let text = run(Lang::En, list);
        assert!(!has_chinese(&text), "{list:?}\n{text}");
        assert!(!text.trim().is_empty(), "{list:?}");
    }
    assert!(run(Lang::En, &["budget"]).contains("Near the limit"));
    let keys = |lang| {
        let value: Value =
            serde_json::from_str(&run(lang, &["usage", "--by", "agent", "--json"])).unwrap();
        value
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect::<Vec<_>>()
    };
    assert_eq!(keys(Lang::En), keys(Lang::Zh));

    with_lang(Lang::En, || {
        for text in [
            args::HELP.to_string(),
            render_scan(&json!({ "inserted": 3, "snapshotError": "disk full" })),
            render_scan(&json!({ "inserted": 0 })),
            render_gateway(
                &json!({ "running": true, "baseUrl": "http://127.0.0.1:3462/v1", "providerCount": 1,
                "recent": [{ "ts": "2026-10-24T01:02:03Z", "ok": false, "status": 502, "requestedModel": "m" }] }),
            ),
            window_remaining_text(&json!({ "unit": "percent", "used": 80.4, "remaining": 19.6 })),
        ] {
            assert!(!has_chinese(&text), "{text}");
        }
        for bad in [
            &["nope"][..],
            &["usage", "someday"],
            &["usage", "--by", "color"],
            &["usage", "--by"],
            &["export", "--format", "xml"],
            &["export", "--from", "2026-13-40"],
            &["gateway", "--limit", "x"],
            &["quota", "--nope"],
            &["--lang", "fr"],
        ] {
            let error = args::take_lang(args(bad))
                .and_then(|(_, rest)| args::parse(&rest))
                .err()
                .unwrap_or_else(|| panic!("{bad:?} was accepted"));
            assert!(!has_chinese(&error), "{bad:?}: {error}");
        }
    });
    let _ = fs::remove_dir_all(root);
}
