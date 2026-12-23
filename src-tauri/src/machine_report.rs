//! 给机器读的用量报表（JSON）：命令行 `--json` 与 MCP 工具共用的唯一实现。
//!
//! 数字一律取自桌面端同一套查询；这里只决定「报表里有哪些字段」。终端排版在 `cli`，
//! 协议收发在 `mcp`，两边都不另算一遍。字段说明见 docs/cli.md。

use std::io::Write;
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::usage::LocalStatsQuery;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RangeArg {
    Named(String),
    Custom { start: String, end: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UsageGroup {
    Agent,
    Model,
    Account,
}

impl UsageGroup {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Agent => "agent",
            Self::Model => "model",
            Self::Account => "account",
        }
    }

    /// Stats v2 里对应的顶层分组键。
    pub(crate) fn stats_key(self) -> &'static str {
        match self {
            Self::Agent => "tools",
            Self::Model => "models",
            Self::Account => "providers",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct UsageArgs {
    pub range: RangeArg,
    pub by: Option<UsageGroup>,
    pub tools: Vec<String>,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GatewayArgs {
    pub limit: usize,
}

/// 命令行 JSON 输出的版本。只做向后兼容的新增；改名或删字段要升版本。
pub const SCHEMA_VERSION: u32 = 1;

pub(crate) fn stats_query(
    range: &RangeArg,
    tools: &[String],
    models: &[String],
) -> LocalStatsQuery {
    let (range, start, end) = match range {
        RangeArg::Named(name) => (name.clone(), None, None),
        RangeArg::Custom { start, end } => {
            ("custom".to_string(), Some(start.clone()), Some(end.clone()))
        }
    };
    let list = |values: &[String]| (!values.is_empty()).then(|| values.to_vec());
    LocalStatsQuery {
        range,
        timezone: "local".to_string(),
        tools: list(tools),
        models: list(models),
        token_mode: Some("effective".to_string()),
        start,
        end,
        ..Default::default()
    }
}

fn local_stats(app: &AppContext, query: LocalStatsQuery) -> Result<Value, String> {
    crate::usage::QueryLedger::open(app)?.stats(app, query, chrono::Local::now())
}

fn summary_json(stats: &Value) -> Value {
    let summary = &stats["summary"];
    let pick = |key: &str| summary.get(key).cloned().unwrap_or(Value::Null);
    let mut out = json!({
        "totalTokens": pick("totalTokens"),
        "inputTokens": pick("inputTokens"),
        "outputTokens": pick("outputTokens"),
        "cachedTokens": pick("cachedTokens"),
        "totalCost": pick("totalCost"),
        "totalRequests": pick("totalRequests"),
    });
    // 读写缓存拆分只在来源能证明时才有（契约 §2），缺失就不输出，不补 0。
    for key in ["cacheReadTokens", "cacheWriteTokens"] {
        if let Some(value) = summary.get(key) {
            out[key] = value.clone();
        }
    }
    out
}

fn group_rows(stats: &Value, group: UsageGroup) -> Option<Vec<Value>> {
    let object = stats.get(group.stats_key())?.as_object()?;
    let mut rows: Vec<Value> = object
        .iter()
        .map(|(id, row)| {
            let name = match group {
                UsageGroup::Agent => crate::wallpaper::tool_display_name(id),
                _ => id.clone(),
            };
            json!({
                "id": id,
                "name": name,
                "totalTokens": row.get("total").cloned().unwrap_or(Value::Null),
                "inputTokens": row.get("input").cloned().unwrap_or(Value::Null),
                "outputTokens": row.get("output").cloned().unwrap_or(Value::Null),
                "cachedTokens": row.get("cached").cloned().unwrap_or(Value::Null),
                "cost": row.get("cost").cloned().unwrap_or(Value::Null),
                "requests": row.get("requests").cloned().unwrap_or(Value::Null),
            })
        })
        .collect();
    rows.sort_by(|a, b| {
        let total = |row: &Value| row["totalTokens"].as_f64().unwrap_or(0.0);
        total(b)
            .partial_cmp(&total(a))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()))
    });
    Some(rows)
}

pub(crate) fn usage_json(app: &AppContext, usage: &UsageArgs) -> Result<Value, String> {
    let stats = local_stats(app, stats_query(&usage.range, &usage.tools, &usage.models))?;
    let meta = &stats["meta"];
    let mut out = json!({
        "schemaVersion": SCHEMA_VERSION,
        "command": "usage",
        "range": meta.get("range").cloned().unwrap_or(Value::Null),
        "timezone": meta.get("timezone").cloned().unwrap_or(Value::Null),
        "generatedAt": meta.get("generatedAt").cloned().unwrap_or(Value::Null),
        "snapshot": meta["snapshot"],
        "snapshotMessage": meta["snapshotMessage"],
        "summary": summary_json(&stats),
    });
    if let RangeArg::Custom { start, end } = &usage.range {
        out["start"] = json!(start);
        out["end"] = json!(end);
    }
    if !usage.tools.is_empty() || !usage.models.is_empty() {
        out["filters"] = json!({ "agents": usage.tools, "models": usage.models });
    }
    if let Some(group) = usage.by {
        let rows = group_rows(&stats, group);
        out["breakdown"] = json!({
            "by": group.as_str(),
            // 账号维度只在本机网关账本存在时才有；缺失表示不可用，不是 0。
            "available": rows.is_some(),
            "rows": rows.unwrap_or_default(),
        });
    }
    Ok(out)
}

pub(crate) fn quota_json(app: &AppContext) -> Value {
    let providers = crate::quota::get_local_quota_snapshots_only(app);
    let mut value = json!({
        "schemaVersion": SCHEMA_VERSION,
        "command": "quota",
        "providers": providers,
    });
    if providers.is_empty() {
        value["message"] = json!("没有可读的本机额度快照。请先启动桌面端并刷新额度。");
    }
    value
}

/// 百分比窗口的剩余百分比；其他单位返回 `None`。
pub(crate) fn window_remaining_percent(window: &Value) -> Option<f64> {
    if window["unit"] != json!("percent") {
        return None;
    }
    if let Some(remaining) = window["remaining"].as_f64() {
        return Some(remaining);
    }
    window["used"].as_f64().map(|used| (100.0 - used).max(0.0))
}

pub(crate) fn budget_json(app: &AppContext) -> Result<Value, String> {
    let ledger = crate::usage::QueryLedger::open(app)?;
    budget_from(app, &ledger, chrono::Local::now())
}

fn budget_from(
    app: &AppContext,
    ledger: &crate::usage::QueryLedger,
    now: chrono::DateTime<chrono::Local>,
) -> Result<Value, String> {
    let settings = crate::budget::load_settings(app.app_data_dir());
    let snapshot = &ledger.freshness;
    let day_start = crate::usage::DayStart::from_settings(app);
    let statuses = crate::budget::evaluate(&settings, now.naive_local(), day_start, |period| {
        ledger.stats(
            app,
            stats_query(&RangeArg::Named(period.stats_range().into()), &[], &[]),
            now,
        )
    });
    let rules: Map<String, Value> = settings
        .rules
        .iter()
        .map(|rule| {
            (
                rule.id.clone(),
                serde_json::to_value(rule).unwrap_or(Value::Null),
            )
        })
        .collect();
    let statuses: Vec<Value> = statuses
        .iter()
        .map(|status| {
            let mut value = serde_json::to_value(status).unwrap_or(Value::Null);
            if let Some(rule) = rules.get(&status.rule_id) {
                for key in ["period", "metric", "scopeKind", "scopeId", "warnPercent"] {
                    value[key] = rule[key].clone();
                }
            }
            value
        })
        .collect();
    Ok(json!({
        "schemaVersion": SCHEMA_VERSION,
        "command": "budget",
        "generatedAt": now.with_timezone(&chrono::Utc).to_rfc3339(),
        "snapshot": snapshot,
        "snapshotMessage": snapshot.text(),
        "statuses": statuses,
    }))
}

/// 网关的密钥只给转发用；命令行只读配置与账本，从不读系统安全存储。
struct NoSecrets;

impl crate::gateway::SecretStore for NoSecrets {
    fn get(&self, _account: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    fn set(&self, _account: &str, _value: &str) -> Result<(), String> {
        Err("命令行不修改网关密钥".to_string())
    }
    fn delete(&self, _account: &str) -> Result<(), String> {
        Err("命令行不修改网关密钥".to_string())
    }
}

/// 探测本机网关是否在监听：只请求不需要 token 的 `/health`。
pub(crate) fn probe_gateway(port: u16) -> bool {
    use std::io::Read;
    use std::net::{SocketAddr, TcpStream};

    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(400)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    let request =
        format!("GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = Vec::new();
    let _ = stream.take(4096).read_to_end(&mut response);
    let text = String::from_utf8_lossy(&response);
    text.starts_with("HTTP/1.1 200") && text.contains("tokenledger-gateway")
}

pub(crate) fn gateway_json(
    app: &AppContext,
    args: &GatewayArgs,
    probe: impl Fn(u16) -> bool,
) -> Result<Value, String> {
    let dir = app.app_data_dir().join("gateway");
    let port = crate::gateway::DEFAULT_PORT;
    let gateway = crate::gateway::Gateway::new(&dir, std::sync::Arc::new(NoSecrets), port);
    let status = gateway.status();
    let running = probe(port);
    let settings = crate::settings::load_settings_result(app)?;
    let groups = gateway.list_routing_groups();
    let recent: Vec<Value> = gateway
        .recent_requests(args.limit)?
        .into_iter()
        .map(|record| {
            // 只给路由结果：不输出会话、错误正文与上游地址。
            json!({
                "ts": record.ts,
                "agent": record.agent,
                "provider": record.provider,
                "model": record.requested_model,
                "upstreamModel": record.upstream_model,
                "group": record.group,
                "member": record.member,
                "status": record.status,
                "ok": record.ok,
                "latencyMs": record.latency_ms,
                "inputTokens": record.input,
                "outputTokens": record.output,
                "cacheReadTokens": record.cache_read,
                "cacheWriteTokens": record.cache_write,
            })
        })
        .collect();
    Ok(json!({
        "schemaVersion": SCHEMA_VERSION,
        "command": "gateway",
        "modelAccessEnabled": settings.model_access_enabled,
        "running": running,
        "port": port,
        "baseUrl": running.then(|| format!("http://127.0.0.1:{port}/v1")),
        "providerCount": status.provider_count,
        "enabledProviderCount": status.enabled_count,
        "routingGroupCount": groups.len(),
        "configError": status.error,
        "recent": recent,
    }))
}

/// 剩余百分比最低的正常额度窗口（状态栏摘要、MCP 节制提示共用）。
pub(crate) fn tightest_quota_window(quota: &Value) -> Option<Value> {
    quota["providers"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|provider| {
            let name = provider["displayName"].clone();
            provider["windows"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|window| window["status"] == json!("ok"))
                .filter_map(move |window| {
                    window_remaining_percent(&window).map(|remaining| {
                        json!({
                            "provider": name.clone(),
                            "window": window["windowLabel"].clone(),
                            "remainingPercent": remaining,
                            "resetsAt": window.get("resetsAt").cloned().unwrap_or(Value::Null),
                        })
                    })
                })
        })
        .min_by(|a, b| {
            a["remainingPercent"]
                .as_f64()
                .partial_cmp(&b["remainingPercent"].as_f64())
                .unwrap_or(std::cmp::Ordering::Equal)
        })
}

/// 一行摘要，给状态栏插件：今日 Token 与费用、最紧的预算、最紧的额度窗口。
pub(crate) fn status_json(app: &AppContext, with_quota: bool) -> Result<Value, String> {
    let quota = with_quota.then(|| quota_json(app));
    status_from(app, quota.as_ref())
}

/// 同 `status_json`，额度由调用方给（`None` 表示不看额度）；MCP 服务借此替换额度来源。
pub(crate) fn status_from(app: &AppContext, quota: Option<&Value>) -> Result<Value, String> {
    let ledger = crate::usage::QueryLedger::open(app)?;
    let now = chrono::Local::now();
    let today = ledger.stats(
        app,
        stats_query(&RangeArg::Named("today".into()), &[], &[]),
        now,
    )?;
    let summary = summary_json(&today);
    let budget = budget_from(app, &ledger, now)?;
    let tightest_budget = budget["statuses"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|status| status["percent"].is_number())
        .max_by(|a, b| {
            a["percent"]
                .as_f64()
                .partial_cmp(&b["percent"].as_f64())
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .cloned();

    let tightest_quota = quota.and_then(tightest_quota_window);

    let mut parts = vec![format!(
        "今日 {} · {}",
        fmt_tokens(&summary["totalTokens"]),
        fmt_cost(&summary["totalCost"])
    )];
    if let Some(status) = &tightest_budget {
        parts.push(format!(
            "预算 {}",
            fmt_percent(status["percent"].as_f64().unwrap_or(0.0))
        ));
    }
    if let Some(window) = &tightest_quota {
        parts.push(format!(
            "{} {} 余 {}",
            window["provider"].as_str().unwrap_or_default(),
            window["window"].as_str().unwrap_or_default(),
            fmt_percent(window["remainingPercent"].as_f64().unwrap_or(0.0))
        ));
    }
    if let Some(message) = quota.and_then(|value| value["message"].as_str()) {
        parts.push(message.to_string());
    }
    if let Some(message) = today["meta"]["snapshotMessage"].as_str() {
        parts.push(message.to_string());
    }
    Ok(json!({
        "schemaVersion": SCHEMA_VERSION,
        "command": "status",
        "text": parts.join(" | "),
        "today": summary,
        "snapshot": today["meta"]["snapshot"],
        "snapshotMessage": today["meta"]["snapshotMessage"],
        "budget": tightest_budget,
        "quota": tightest_quota,
        "quotaMessage": quota.and_then(|value| value.get("message")),
    }))
}

// ---- 数字的写法：JSON 里的一句话状态与终端表格共用 ----

/// Token 与次数：千以下原样，往上用 K / M / B 保留两位小数。缺失显示「—」。
pub(crate) fn fmt_tokens(value: &Value) -> String {
    let Some(number) = value.as_f64() else {
        return "—".to_string();
    };
    let abs = number.abs();
    if abs < 1_000.0 {
        return format!("{number:.0}");
    }
    let (scaled, suffix) = if abs >= 1e9 {
        (number / 1e9, "B")
    } else if abs >= 1e6 {
        (number / 1e6, "M")
    } else {
        (number / 1e3, "K")
    };
    format!("{scaled:.2}{suffix}")
}

/// 预估费用（美元）；`null` 表示价格不可得，显示「—」而不是 $0。
pub(crate) fn fmt_cost(value: &Value) -> String {
    match value.as_f64() {
        Some(cost) => format!("${cost:.2}"),
        None => "—".to_string(),
    }
}

pub(crate) fn fmt_percent(value: f64) -> String {
    if (value - value.round()).abs() < 0.05 {
        format!("{value:.0}%")
    } else {
        format!("{value:.1}%")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Local, TimeZone};

    #[test]
    fn budget_report_names_the_day_its_usage_belongs_to() {
        let (app, _) = crate::usage::overlay_test_support::test_app("report_day_start");
        let settings = crate::settings::AppSettings {
            day_rollover_hour: 4,
            ..Default::default()
        };
        crate::settings::save_settings_file(&app, &settings).unwrap();
        let conn = crate::db::get_connection(&app.db_path()).unwrap();
        conn.execute(
            "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, timestamp, \
             session_id, unique_key, machine_id) \
             VALUES ('codex', 'gpt-5', 60, 40, '2026-10-19 12:00:00', 's', 'k', 'machine')",
            [],
        )
        .unwrap();
        crate::usage::gateway_overlay::publish_query_snapshot(&app).unwrap();
        let budgets: crate::budget::BudgetSettings = serde_json::from_value(json!({
            "rules": [{
                "id": "day", "period": "day", "metric": "tokens", "scopeKind": "all", "limit": 100
            }]
        }))
        .unwrap();
        crate::budget::save_settings(app.app_data_dir(), &budgets).unwrap();

        let ledger = crate::usage::QueryLedger::open(&app).unwrap();
        let now = Local.with_ymd_and_hms(2026, 10, 20, 2, 0, 0).unwrap();
        let report = budget_from(&app, &ledger, now).unwrap();
        assert_eq!(report["statuses"][0]["used"], 100.0);
        assert_eq!(report["statuses"][0]["periodStart"], "2026-10-19");
    }
}
