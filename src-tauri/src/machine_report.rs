//! 给机器读的用量报表（JSON）：命令行 `--json` 与 MCP 工具共用的唯一实现。
//!
//! 数字一律取自桌面端同一套查询；这里只决定「报表里有哪些字段」。终端排版在 `cli`，
//! 协议收发在 `mcp`，两边都不另算一遍。字段说明见 docs/cli.md。

use std::io::Write;
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::number_format::{format_count, format_estimated_usd, format_tokens};
use crate::quota::level::shown_remaining;
use crate::quota::tightest::{expired_readings, tightest_window};
use crate::quota::QuotaProviderEnvelope;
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

const LISTED_NAMES: usize = 20;

/// 把用户写的筛选名换成账本里的原名：先按原名不分大小写找，再按界面显示名找（同一个显示名
/// 可以对应几个原名）。账本里从没出现过的名字报错，不当成用量 0。
fn resolve_names(
    dimension: &str,
    wanted: &[String],
    recorded: &[String],
    display: impl Fn(&str) -> String,
) -> Result<Vec<String>, String> {
    let mut resolved = Vec::new();
    for name in wanted {
        let key = name.trim().to_lowercase();
        let mut found: Vec<&String> = recorded
            .iter()
            .filter(|id| id.to_lowercase() == key)
            .collect();
        if found.is_empty() && !key.is_empty() {
            let shown = display(&key).to_lowercase();
            found = recorded
                .iter()
                .filter(|id| display(id).to_lowercase() == shown)
                .collect();
        }
        if found.is_empty() {
            return Err(unknown_name(dimension, name, recorded, display));
        }
        resolved.extend(found.into_iter().cloned());
    }
    resolved.sort();
    resolved.dedup();
    Ok(resolved)
}

fn unknown_name(
    dimension: &str,
    name: &str,
    recorded: &[String],
    display: impl Fn(&str) -> String,
) -> String {
    let mut known: Vec<String> = recorded.iter().map(|id| display(id)).collect();
    known.sort();
    known.dedup();
    if known.is_empty() {
        return msg!(
            "没有名为「{name}」的{dimension}：账本里还没有记录。",
            "No {dimension} named “{name}”: the ledger has no records yet."
        );
    }
    let total = known.len();
    known.truncate(LISTED_NAMES);
    let more = if total > LISTED_NAMES {
        msg!(" 等 {total} 个", " and others, {total} in all")
    } else {
        String::new()
    };
    msg!(
        "账本里没有名为「{name}」的{dimension}。已有：{}{more}。",
        "The ledger has no {dimension} named “{name}”. Known: {}{more}.",
        known.join(pick!("、", ", "))
    )
}

/// Agent 的显示名；网关记下的客户端自称（如 `claude-code`）先换成账本里的工具名。
fn agent_display_name(name: &str) -> String {
    crate::wallpaper::tool_display_name(&crate::usage::overlay_row::tool_for_agent(Some(name)))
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
    let ledger = crate::usage::QueryLedger::open(app)?;
    let filtered = !usage.tools.is_empty() || !usage.models.is_empty();
    let (tools, models) = if filtered {
        let recorded = ledger.recorded_names()?;
        (
            resolve_names(
                pick!(" Agent", "agent"),
                &usage.tools,
                &recorded.tools,
                agent_display_name,
            )?,
            resolve_names(
                pick!("模型", "model"),
                &usage.models,
                &recorded.models,
                str::to_string,
            )?,
        )
    } else {
        Default::default()
    };
    let stats = ledger.stats(
        app,
        stats_query(&usage.range, &tools, &models),
        chrono::Local::now(),
    )?;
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
    if filtered {
        out["filters"] = json!({ "agents": tools, "models": models });
    }
    if let Some(group) = usage.by {
        let rows = group_rows(&stats, group);
        out["breakdown"] = json!({
            "by": group.as_str(),
            // 账号维度只在本机网关账本存在时才有；快照早于本期时三种拆分都没有。缺失表示不可用，不是 0。
            "available": rows.is_some(),
            "rows": rows.unwrap_or_default(),
        });
    }
    Ok(out)
}

pub(crate) fn quota_json(providers: &[QuotaProviderEnvelope]) -> Value {
    let mut value = json!({
        "schemaVersion": SCHEMA_VERSION,
        "command": "quota",
        "providers": providers,
    });
    if let Some(message) = quota_message(providers, Utc::now()) {
        value["message"] = json!(message);
    }
    value
}

/// 说不出最紧额度时的原因：没有来源，或来源都过期了（写明最后一次读到什么）。
fn quota_message(providers: &[QuotaProviderEnvelope], now: DateTime<Utc>) -> Option<String> {
    if providers.is_empty() {
        return Some(msg!(
            "没有可读的本机额度快照。请先启动桌面端并刷新额度。",
            "No quota snapshot on this computer. Start the desktop app and refresh quotas first."
        ));
    }
    if tightest_window(providers, now).is_some() {
        return None;
    }
    let expired: Vec<String> = expired_readings(providers, now)
        .iter()
        .map(|reading| {
            msg!(
                "{} 未知（{} 读到余 {}%）",
                "{} unknown (last read {}: {}% left)",
                reading.label,
                reading
                    .observed_at
                    .with_timezone(&chrono::Local)
                    .format("%m-%d %H:%M"),
                reading.remaining
            )
        })
        .collect();
    (!expired.is_empty()).then(|| expired.join(pick!("、", ", ")))
}

/// 现在没有新鲜读数的来源，以及最后一次读到的值。
pub(crate) fn expired_quota(providers: &[QuotaProviderEnvelope], now: DateTime<Utc>) -> Vec<Value> {
    expired_readings(providers, now)
        .iter()
        .map(|reading| {
            json!({
                "provider": reading.provider.display_name,
                "window": reading.window.window_label,
                "remainingPercent": window_remaining_percent(&json!(reading.window)),
                "resetsAt": reading.window.resets_at,
                "observedAt": reading.window.observed_at,
            })
        })
        .collect()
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
    let day_start = crate::usage::DayStart::from_settings(app);
    let mut snapshot = json!(ledger.freshness);
    let mut snapshot_message = json!(ledger.freshness.text());
    let statuses = crate::budget::evaluate(&settings, now.naive_local(), day_start, |period| {
        let stats = ledger.stats(
            app,
            stats_query(&RangeArg::Named(period.stats_range().into()), &[], &[]),
            now,
        )?;
        // 各预算周期不同，快照可能盖得住本月却盖不住今天：有一个未知就按未知说明。
        if snapshot["coversPeriod"] != json!(false) {
            snapshot = stats["meta"]["snapshot"].clone();
            snapshot_message = stats["meta"]["snapshotMessage"].clone();
        }
        Ok(stats)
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
        "snapshotMessage": snapshot_message,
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
        Err(msg!(
            "命令行不修改网关密钥",
            "The command line does not change gateway keys"
        ))
    }
    fn delete(&self, _account: &str) -> Result<(), String> {
        Err(msg!(
            "命令行不修改网关密钥",
            "The command line does not change gateway keys"
        ))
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

/// 最紧的额度窗口（状态栏摘要、MCP 节制提示共用），与托盘挑的是同一条。
pub(crate) fn tightest_quota_window(
    providers: &[QuotaProviderEnvelope],
    now: DateTime<Utc>,
) -> Option<Value> {
    let (provider, window, _) = tightest_window(providers, now)?;
    let remaining = window_remaining_percent(&json!(window))?;
    Some(json!({
        "provider": provider.display_name,
        "window": window.window_label,
        "remainingPercent": remaining,
        "resetsAt": window.resets_at,
    }))
}

/// 一行摘要，给状态栏插件：今日 Token 与费用、最紧的预算、最紧的额度窗口。
pub(crate) fn status_json(app: &AppContext, with_quota: bool) -> Result<Value, String> {
    let quota = with_quota.then(|| crate::quota::get_local_quota_snapshots_only(app));
    status_from(app, quota.as_deref())
}

/// 同 `status_json`，额度由调用方给（`None` 表示不看额度）；MCP 服务借此替换额度来源。
pub(crate) fn status_from(
    app: &AppContext,
    quota_providers: Option<&[QuotaProviderEnvelope]>,
) -> Result<Value, String> {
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

    // 数不出来的预算（快照早于本期、费用不可得等）单独计数，不能和「没设预算」混在一起。
    let budget_unknown = budget["statuses"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|status| status["percent"].is_null())
        .count();

    let providers = quota_providers.unwrap_or_default();
    let tightest_quota = tightest_quota_window(providers, now.to_utc());
    let quota_message = quota_providers.and_then(|list| quota_message(list, now.to_utc()));

    let snapshot = &today["meta"]["snapshot"];
    let today_known = snapshot["coversPeriod"] != json!(false);
    let mut parts = vec![if today_known {
        msg!(
            "今日 {} · {}",
            "Today {} · {}",
            fmt_tokens(&summary["totalTokens"]),
            fmt_cost(&summary["totalCost"])
        )
    } else {
        msg!(
            "今日 未知（数据到 {}）",
            "Today unknown (data up to {})",
            ledger.freshness.short_time()
        )
    }];
    if let Some(status) = &tightest_budget {
        parts.push(msg!(
            "预算 {}",
            "Budget {}",
            fmt_budget_percent(status["percent"].as_f64().unwrap_or(0.0))
        ));
    } else if budget_unknown > 0 {
        parts.push(msg!("预算 未知", "Budget unknown"));
    }
    if let Some(window) = &tightest_quota {
        parts.push(msg!(
            "{} {} 余 {}",
            "{} {} {} left",
            window["provider"].as_str().unwrap_or_default(),
            window["window"].as_str().unwrap_or_default(),
            fmt_remaining(window["remainingPercent"].as_f64().unwrap_or(0.0))
        ));
    }
    if let Some(message) = &quota_message {
        parts.push(message.clone());
    }
    // 今日未知时行首已经写了数据到什么时候。
    if let Some(message) = today["meta"]["snapshotMessage"]
        .as_str()
        .filter(|_| today_known)
    {
        parts.push(message.to_string());
    }
    Ok(json!({
        "schemaVersion": SCHEMA_VERSION,
        "command": "status",
        "text": parts.join(" | "),
        "today": summary,
        "snapshot": snapshot,
        "snapshotMessage": today["meta"]["snapshotMessage"],
        "budget": tightest_budget,
        "budgetUnknown": budget_unknown,
        "quota": tightest_quota,
        "quotaExpired": expired_quota(providers, now.to_utc()),
        "quotaMessage": quota_message,
    }))
}

// ---- 给人看的写法：JSON 里的一句话状态与终端表格共用；JSON 的数值字段不经过这里 ----

/// 整数字段；预算的用量在 JSON 里是浮点，取最近的整数。
fn whole(value: &Value) -> Option<i64> {
    value
        .as_i64()
        .or_else(|| value.as_f64().map(|number| number.round() as i64))
}

pub(crate) fn fmt_tokens(value: &Value) -> String {
    format_tokens(whole(value))
}

pub(crate) fn fmt_count(value: &Value) -> String {
    format_count(whole(value))
}

pub(crate) fn fmt_cost(value: &Value) -> String {
    format_estimated_usd(value.as_f64())
}

/// 预算用了百分之几：舍去小数，没到 100% 就不写成 100%（同前端 `budgetReading`）。
pub(crate) fn fmt_budget_percent(percent: f64) -> String {
    format!("{:.0}%", percent.floor())
}

/// 额度还剩百分之几：与看板、托盘同一个整数。
pub(crate) fn fmt_remaining(percent: f64) -> String {
    format!("{}%", shown_remaining(100.0 - percent))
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
