//! `tokenledger-cli mcp`：本机 MCP 服务（stdio），给 Claude Code、Codex 等 Agent 查自己的用量。
//!
//! - 传输只用标准输入输出：一行一条 JSON-RPC 2.0 消息，不监听任何端口；日志只写标准错误。
//! - 工具全部只读，数字一律取自命令行工具同一套实现（`crate::machine_report`），命令行与看板同口径，
//!   这里不另算一遍。
//! - 不输出密钥、订阅凭据、请求或回复正文、上游地址、额度来源的账号标签与会话 ID。
//! - 不扫描、不写账本、不推云端：数据由桌面端（或 `tokenledger-cli scan`）负责更新。
//!
//! 工具与提示词说明见 docs/mcp.md。

use std::io::{BufRead, Write};

use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::machine_report::{GatewayArgs, RangeArg, UsageArgs, UsageGroup};
use crate::quota::level::{self, QuotaLevel};
use crate::quota::QuotaProviderEnvelope;

/// 支持的 MCP 协议版本，新的在前；客户端要的版本不在其中时回最新的。
const PROTOCOL_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const SERVER_NAME: &str = "tokenledger";

const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

const GATEWAY_LIMIT_DEFAULT: u64 = 10;
const GATEWAY_LIMIT_MAX: u64 = 50;

const INSTRUCTIONS: &str = "TokenLedger is the user's local AI token ledger. \
All tools are read-only and return JSON. Effective tokens = input + output; cached tokens are \
reported separately and never added to the effective total. Costs are estimates in USD. \
Call get_status for a quick overview (today's usage, the tightest budget and quota window); \
call get_quota before starting a long or expensive task. Usage and quota reflect the snapshots \
saved by the TokenLedger desktop app or by `tokenledger-cli scan`. A null number means unknown, \
never zero: check `snapshot.stale` and `snapshotMessage`, and report the data time to the user.";

/// 服务入口：读标准输入直到 EOF，返回进程退出码。
pub fn run_stdio() -> i32 {
    let app = AppContext::for_query();
    let mut server = Server::new(&app);
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(error) => {
                eprintln!("tokenledger-cli mcp: 读取标准输入失败：{error}");
                return 1;
            }
        };
        let Some(reply) = server.handle_line(&line) else {
            continue;
        };
        let text = serde_json::to_string(&reply).unwrap_or_else(|_| "{}".to_string());
        if let Err(error) = writeln!(stdout, "{text}").and_then(|()| stdout.flush()) {
            // 客户端关掉管道就是会话结束。
            if error.kind() == std::io::ErrorKind::BrokenPipe {
                return 0;
            }
            eprintln!("tokenledger-cli mcp: 写入标准输出失败：{error}");
            return 1;
        }
    }
    0
}

/// 一个 stdio 会话。数据来源经 `Sources` 注入，测试可替换掉会联网或探端口的部分。
pub(crate) struct Server<'a> {
    app: &'a AppContext,
    sources: Sources,
}

/// 会访问外部的数据来源：额度（只走设置里已授权的来源）与网关探活（只连 127.0.0.1）。
pub(crate) struct Sources {
    pub quota: fn(&AppContext) -> Vec<QuotaProviderEnvelope>,
    pub probe_gateway: fn(u16) -> bool,
    pub anomalies: fn(&AppContext) -> Result<Value, String>,
}

impl Default for Sources {
    fn default() -> Self {
        Self {
            quota: crate::quota::get_local_quota_snapshots_only,
            probe_gateway: crate::machine_report::probe_gateway,
            anomalies: anomalies_report,
        }
    }
}

impl<'a> Server<'a> {
    pub(crate) fn new(app: &'a AppContext) -> Self {
        Self::with_sources(app, Sources::default())
    }

    pub(crate) fn with_sources(app: &'a AppContext, sources: Sources) -> Self {
        Self { app, sources }
    }

    /// 处理一行输入；返回要写回的一行（通知与客户端的响应不回）。
    pub(crate) fn handle_line(&mut self, line: &str) -> Option<Value> {
        let line = line.trim();
        if line.is_empty() {
            return None;
        }
        let message: Value = match serde_json::from_str(line) {
            Ok(value) => value,
            Err(error) => {
                return Some(error_response(
                    Value::Null,
                    PARSE_ERROR,
                    &format!("parse error: {error}"),
                ))
            }
        };
        match message {
            // 2025-03-26 及更早的版本允许批量。
            Value::Array(items) => {
                if items.is_empty() {
                    return Some(error_response(Value::Null, INVALID_REQUEST, "empty batch"));
                }
                let replies: Vec<Value> = items
                    .into_iter()
                    .filter_map(|item| self.handle_message(item))
                    .collect();
                (!replies.is_empty()).then_some(Value::Array(replies))
            }
            other => self.handle_message(other),
        }
    }

    fn handle_message(&mut self, message: Value) -> Option<Value> {
        let Value::Object(message) = message else {
            return Some(error_response(
                Value::Null,
                INVALID_REQUEST,
                "message must be an object",
            ));
        };
        let id = message.get("id").cloned();
        let Some(method) = message.get("method").and_then(Value::as_str) else {
            // 客户端发来的响应（本服务不发请求）直接忽略。
            if message.contains_key("result") || message.contains_key("error") {
                return None;
            }
            return Some(error_response(
                id.unwrap_or(Value::Null),
                INVALID_REQUEST,
                "missing method",
            ));
        };
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        // 没有 id 的是通知：照常处理，不回。
        let id = id?;
        let outcome = match method {
            "initialize" => Ok(initialize_result(&params)),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": tool_definitions() })),
            "tools/call" => self.call_tool(&params),
            "prompts/list" => Ok(json!({ "prompts": prompt_definitions() })),
            "prompts/get" => self.get_prompt(&params),
            "resources/list" => Ok(json!({ "resources": [] })),
            "resources/templates/list" => Ok(json!({ "resourceTemplates": [] })),
            _ => Err((METHOD_NOT_FOUND, format!("method not found: {method}"))),
        };
        Some(match outcome {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err((code, text)) => error_response(id, code, &text),
        })
    }

    // ------------------------------------------------------------ tools

    fn call_tool(&self, params: &Value) -> Result<Value, (i64, String)> {
        let name = params["name"]
            .as_str()
            .ok_or((INVALID_PARAMS, "missing tool name".to_string()))?;
        let empty = Map::new();
        let arguments = match &params["arguments"] {
            Value::Object(map) => map,
            Value::Null => &empty,
            _ => return Err((INVALID_PARAMS, "arguments must be an object".to_string())),
        };
        let Some(definition) = tool_definitions()
            .into_iter()
            .find(|tool| tool["name"] == name)
        else {
            return Err((INVALID_PARAMS, format!("unknown tool: {name}")));
        };
        let outcome = reject_unknown_arguments(&definition, arguments).and_then(|()| match name {
            "get_status" => self.status(arguments),
            "get_usage" => self.usage(arguments),
            "get_quota" => Ok(quota_view(&(self.sources.quota)(self.app))),
            "get_budget" => crate::machine_report::budget_json(self.app),
            "get_gateway" => self.gateway(arguments),
            "get_anomalies" => (self.sources.anomalies)(self.app),
            _ => Err(format!("tool not implemented: {name}")),
        });
        // 参数不对与执行失败都作为工具结果返回，Agent 能读到原因并自己改正。
        Ok(match outcome {
            Ok(value) => tool_result(value),
            Err(error) => json!({
                "content": [{ "type": "text", "text": error }],
                "isError": true,
            }),
        })
    }

    fn status(&self, arguments: &Map<String, Value>) -> Result<Value, String> {
        let include_quota = optional_bool(arguments, "includeQuota")?.unwrap_or(true);
        let quota = include_quota.then(|| (self.sources.quota)(self.app));
        crate::machine_report::status_from(self.app, quota.as_deref())
    }

    fn usage(&self, arguments: &Map<String, Value>) -> Result<Value, String> {
        let range = match (
            optional_str(arguments, "from")?,
            optional_str(arguments, "to")?,
        ) {
            (Some(start), Some(end)) => {
                let start = parse_date(start, "from")?;
                let end = parse_date(end, "to")?;
                if start > end {
                    return Err("`from` must not be after `to`".to_string());
                }
                RangeArg::Custom {
                    start: start.to_string(),
                    end: end.to_string(),
                }
            }
            (None, None) => {
                let range = optional_str(arguments, "range")?.unwrap_or("today");
                if !["today", "week", "month", "year", "all"].contains(&range) {
                    return Err(format!(
                        "invalid range `{range}`: use today, week, month, year or all"
                    ));
                }
                RangeArg::Named(range.to_string())
            }
            _ => return Err("`from` and `to` must be given together".to_string()),
        };
        let by = match optional_str(arguments, "by")? {
            None => None,
            Some("agent") => Some(UsageGroup::Agent),
            Some("model") => Some(UsageGroup::Model),
            Some("account") => Some(UsageGroup::Account),
            Some(other) => {
                return Err(format!("invalid by `{other}`: use agent, model or account"))
            }
        };
        let usage = UsageArgs {
            range,
            by,
            tools: string_list(arguments, "agents")?,
            models: string_list(arguments, "models")?,
        };
        crate::machine_report::usage_json(self.app, &usage)
    }

    fn gateway(&self, arguments: &Map<String, Value>) -> Result<Value, String> {
        let limit = match arguments.get("limit") {
            None | Some(Value::Null) => GATEWAY_LIMIT_DEFAULT,
            Some(value) => value
                .as_u64()
                .filter(|limit| (1..=GATEWAY_LIMIT_MAX).contains(limit))
                .ok_or_else(|| {
                    format!("`limit` must be an integer from 1 to {GATEWAY_LIMIT_MAX}")
                })?,
        };
        crate::machine_report::gateway_json(
            self.app,
            &GatewayArgs {
                limit: limit as usize,
            },
            self.sources.probe_gateway,
        )
    }

    // ------------------------------------------------------------ prompts

    fn get_prompt(&self, params: &Value) -> Result<Value, (i64, String)> {
        let name = params["name"]
            .as_str()
            .ok_or((INVALID_PARAMS, "missing prompt name".to_string()))?;
        if name != "pace_usage" {
            return Err((INVALID_PARAMS, format!("unknown prompt: {name}")));
        }
        let threshold = match &params["arguments"]["threshold"] {
            Value::Null => Some(f64::from(level::CRITICAL_BELOW)),
            // 规范里提示词参数都是字符串；数字也收。
            Value::String(text) => text.trim().parse::<f64>().ok(),
            Value::Number(number) => number.as_f64(),
            _ => None,
        }
        .filter(|value| (1.0..=90.0).contains(value))
        .ok_or((
            INVALID_PARAMS,
            "threshold must be a number from 1 to 90".to_string(),
        ))?;
        let quota = (self.sources.quota)(self.app);
        let mut status = crate::machine_report::status_from(self.app, Some(&quota))
            .map_err(|error| (-32603, error))?;
        // 摘要里只留用得最多的那条预算；节制要看级别最重的那条（各预算提醒线可以不同）。
        let budget =
            crate::machine_report::budget_json(self.app).map_err(|error| (-32603, error))?;
        status["budget"] = most_pressing_budget(&budget);
        let text = pace_text(&status, &status["quota"], threshold);
        Ok(json!({
            "description": "Usage pacing guidance based on current quota and budget",
            "messages": [{
                "role": "user",
                "content": { "type": "text", "text": text },
            }],
        }))
    }
}

fn error_response(id: Value, code: i64, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message },
    })
}

fn initialize_result(params: &Value) -> Value {
    let requested = params["protocolVersion"].as_str().unwrap_or_default();
    let version = PROTOCOL_VERSIONS
        .iter()
        .find(|version| **version == requested)
        .copied()
        .unwrap_or(PROTOCOL_VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": {
            "tools": { "listChanged": false },
            "prompts": { "listChanged": false },
        },
        "serverInfo": {
            "name": SERVER_NAME,
            "title": "TokenLedger",
            "version": env!("CARGO_PKG_VERSION"),
        },
        "instructions": INSTRUCTIONS,
    })
}

fn tool_result(value: Value) -> Value {
    let text = serde_json::to_string_pretty(&value).unwrap_or_else(|_| "{}".to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "structuredContent": value,
        "isError": false,
    })
}

fn read_only(open_world: bool) -> Value {
    json!({
        "readOnlyHint": true,
        "destructiveHint": false,
        "idempotentHint": true,
        "openWorldHint": open_world,
    })
}

fn no_arguments() -> Value {
    json!({ "type": "object", "properties": {}, "additionalProperties": false })
}

pub(crate) fn tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "get_status",
            "title": "Usage overview",
            "description": "One-call overview: today's effective tokens and estimated cost, the budget closest to its limit, and the quota window with the least remaining. Null means unknown, not zero.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "includeQuota": {
                        "type": "boolean",
                        "description": "Also report quota (default true).",
                    },
                },
                "additionalProperties": false,
            },
            "annotations": read_only(true),
        }),
        json!({
            "name": "get_usage",
            "title": "Token usage",
            "description": "Token usage totals for a period (today by default), optionally broken down by agent, model or account. Effective tokens = input + output; cached tokens are separate. Null means unknown, not zero.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "range": {
                        "type": "string",
                        "enum": ["today", "week", "month", "year", "all"],
                        "description": "Named period in local time. week = this calendar week. Ignored when from/to are set.",
                    },
                    "from": { "type": "string", "format": "date", "description": "Start date YYYY-MM-DD (inclusive); requires `to`." },
                    "to": { "type": "string", "format": "date", "description": "End date YYYY-MM-DD (inclusive); requires `from`." },
                    "by": {
                        "type": "string",
                        "enum": ["agent", "model", "account"],
                        "description": "Break down the totals. account only covers requests through the local gateway and imports.",
                    },
                    "agents": { "type": "array", "items": { "type": "string" }, "description": "Only these agents, by id or display name, case-insensitive, e.g. codex, claude. A name that was never recorded is an error listing the recorded ones." },
                    "models": { "type": "array", "items": { "type": "string" }, "description": "Only these model names, case-insensitive. A name that was never recorded is an error listing the recorded ones." },
                },
                "additionalProperties": false,
            },
            "annotations": read_only(false),
        }),
        json!({
            "name": "get_quota",
            "title": "Quota remaining",
            "description": "Remaining subscription and balance quota per window, from the sources the user authorized in TokenLedger settings, plus the tightest window. Call before long or expensive work.",
            "inputSchema": no_arguments(),
            "annotations": read_only(true),
        }),
        json!({
            "name": "get_budget",
            "title": "Budget status",
            "description": "Status of each budget the user set: spent, limit, percent used and level (ok, warn, over, unavailable).",
            "inputSchema": no_arguments(),
            "annotations": read_only(false),
        }),
        json!({
            "name": "get_gateway",
            "title": "Gateway health and routing",
            "description": "Whether the local TokenLedger gateway is running, provider and routing group counts, and the most recent routing results (provider, model, status, latency, tokens). No request or response content.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": GATEWAY_LIMIT_MAX,
                        "description": "How many recent requests to return (default 10).",
                    },
                },
                "additionalProperties": false,
            },
            "annotations": read_only(false),
        }),
        json!({
            "name": "get_anomalies",
            "title": "Usage anomalies",
            "description": "Unusual usage found by the same rules as the desktop app: token or cost spikes, cache reuse drops, agent or model surges, expensive sessions and gateway error bursts, plus which checks had enough history to run.",
            "inputSchema": no_arguments(),
            "annotations": read_only(false),
        }),
    ]
}

pub(crate) fn prompt_definitions() -> Vec<Value> {
    vec![json!({
        "name": "pace_usage",
        "title": "Pace usage by quota",
        "description": "Reads the current quota and budget and tells the agent whether to work normally, conserve tokens, or check first because the remaining quota is unknown.",
        "arguments": [{
            "name": "threshold",
            "description": "Remaining quota percent below which to conserve (default 20). Below 50% the level is watch; with no current reading it is unknown.",
            "required": false,
        }],
    })]
}

// ---------------------------------------------------------------- 参数

/// 多余的键照工具声明的 `inputSchema` 拒绝：写错的参数若被忽略，返回的就是另一个问题的答案。
fn reject_unknown_arguments(
    definition: &Value,
    arguments: &Map<String, Value>,
) -> Result<(), String> {
    let accepted = definition["inputSchema"]["properties"].as_object();
    let is_accepted = |key: &str| accepted.is_some_and(|accepted| accepted.contains_key(key));
    let Some(unknown) = arguments.keys().find(|key| !is_accepted(key)) else {
        return Ok(());
    };
    let tool = definition["name"].as_str().unwrap_or_default();
    let keys: Vec<&str> = accepted
        .into_iter()
        .flat_map(|accepted| accepted.keys().map(String::as_str))
        .collect();
    Err(if keys.is_empty() {
        format!("unknown argument `{unknown}`: {tool} takes no arguments")
    } else {
        format!(
            "unknown argument `{unknown}`: {tool} accepts {}",
            keys.join(", ")
        )
    })
}

fn optional_str<'v>(
    arguments: &'v Map<String, Value>,
    key: &str,
) -> Result<Option<&'v str>, String> {
    match arguments.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text.as_str())),
        Some(_) => Err(format!("`{key}` must be a string")),
    }
}

fn optional_bool(arguments: &Map<String, Value>, key: &str) -> Result<Option<bool>, String> {
    match arguments.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(flag)) => Ok(Some(*flag)),
        Some(_) => Err(format!("`{key}` must be a boolean")),
    }
}

fn string_list(arguments: &Map<String, Value>, key: &str) -> Result<Vec<String>, String> {
    match arguments.get(key) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| {
                item.as_str()
                    .map(str::to_string)
                    .ok_or_else(|| format!("`{key}` must be a list of strings"))
            })
            .collect(),
        Some(_) => Err(format!("`{key}` must be a list of strings")),
    }
}

fn parse_date(text: &str, key: &str) -> Result<chrono::NaiveDate, String> {
    chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .map_err(|_| format!("`{key}` must be a date like 2026-10-01"))
}

// ---------------------------------------------------------------- 额度

/// 额度的对外视图：只留数字、单位、重置时间与状态。
/// 去掉账号标签（可能是邮箱）与动作（可能是命令或链接）；最紧的窗口与托盘、状态栏摘要是同一条。
pub(crate) fn quota_view(envelopes: &[QuotaProviderEnvelope]) -> Value {
    let quota = crate::machine_report::quota_json(envelopes);
    const WINDOW_KEYS: [&str; 12] = [
        "windowId",
        "windowLabel",
        "status",
        "unit",
        "used",
        "limit",
        "remaining",
        "currency",
        "windowMinutes",
        "resetsAt",
        "observedAt",
        // 例如 credits_unlimited：无限额度不给数字，只靠它表明。
        "reasonCode",
    ];
    let providers: Vec<Value> = quota["providers"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|provider| {
            let windows: Vec<Value> = provider["windows"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|window| {
                    let mut out = Map::new();
                    for key in WINDOW_KEYS {
                        if let Some(value) = window.get(key).filter(|value| !value.is_null()) {
                            out.insert(key.to_string(), value.clone());
                        }
                    }
                    if let Some(percent) = crate::machine_report::window_remaining_percent(window) {
                        out.insert("remainingPercent".to_string(), json!(percent));
                    }
                    Value::Object(out)
                })
                .collect();
            let mut out = json!({
                "providerId": provider["providerId"],
                "displayName": provider["displayName"],
                "status": provider["status"],
                "windows": windows,
            });
            if let Some(reason) = provider.get("reasonCode").filter(|value| !value.is_null()) {
                out["reasonCode"] = reason.clone();
            }
            out
        })
        .collect();
    json!({
        "schemaVersion": crate::machine_report::SCHEMA_VERSION,
        "command": "quota",
        "providers": providers,
        "tightest": crate::machine_report::tightest_quota_window(envelopes, chrono::Utc::now()),
        "message": quota.get("message"),
    })
}

// ---------------------------------------------------------------- 异常

fn anomalies_report(app: &AppContext) -> Result<Value, String> {
    let snapshot = crate::usage::QueryLedger::open(app)?;
    let freshness = &snapshot.freshness;
    let report = crate::usage_anomaly::evaluate_local_with_snapshot(
        app,
        chrono::Local::now(),
        Some(&snapshot),
    )?;
    let mut value = serde_json::to_value(report).map_err(|error| error.to_string())?;
    value["snapshot"] = json!(freshness);
    value["snapshotMessage"] = json!(freshness.text());
    Ok(anomalies_view(value))
}

/// 会话类发现的 subject 是原始会话 ID，不对外输出；Agent 仍保留在 `tool`。
pub(crate) fn anomalies_view(mut report: Value) -> Value {
    if let Some(findings) = report["findings"].as_array_mut() {
        for finding in findings {
            if finding["granularity"] == json!("session") {
                if let Some(object) = finding.as_object_mut() {
                    object.remove("subject");
                    object.remove("id");
                }
            }
        }
    }
    report["schemaVersion"] = json!(crate::machine_report::SCHEMA_VERSION);
    report["command"] = json!("anomalies");
    report
}

// ---------------------------------------------------------------- 节制提示

/// 级别最重的预算（over > warn > ok），同级取用得多的；读不到的预算不参与。
pub(crate) fn most_pressing_budget(budget: &Value) -> Value {
    let rank = |status: &Value| match status["level"].as_str() {
        Some("over") => 2,
        Some("warn") => 1,
        _ => 0,
    };
    budget["statuses"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|status| status["percent"].is_number())
        .max_by(|a, b| {
            rank(a).cmp(&rank(b)).then_with(|| {
                a["percent"]
                    .as_f64()
                    .partial_cmp(&b["percent"].as_f64())
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        })
        .cloned()
        .unwrap_or(Value::Null)
}

/// 按最紧的额度窗口与预算给出节制建议。额度按显示出来的整数比：低于阈值（默认即告急线）为
/// conserve，界面上算告急或偏紧的其余情况为 watch；额度或预算读不到时为 unknown，不当成充足。
pub(crate) fn pace_text(status: &Value, tightest_quota: &Value, threshold: f64) -> String {
    let quota_left = tightest_quota["remainingPercent"]
        .as_f64()
        .map(|left| level::shown_remaining(100.0 - left));
    let budget = &status["budget"];
    let budget_level = budget["level"].as_str().unwrap_or("ok");
    let budget_percent = budget["percent"].as_f64();
    let budget_unknown = status["budgetUnknown"].as_u64().unwrap_or(0);

    let level =
        if quota_left.is_some_and(|left| f64::from(left) < threshold) || budget_level == "over" {
            "conserve"
        } else if quota_left.is_some_and(|left| QuotaLevel::of(left) != QuotaLevel::Plenty)
            || budget_level == "warn"
        {
            "watch"
        } else if quota_left.is_none() || budget_unknown > 0 {
            "unknown"
        } else {
            "normal"
        };

    let mut facts = Vec::new();
    if let Some(left) = quota_left {
        let reset = tightest_quota["resetsAt"]
            .as_str()
            .map(|at| format!(", resets at {at}"))
            .unwrap_or_default();
        facts.push(format!(
            "- Tightest quota window: {} {} has {left}% left ({}){reset}.",
            tightest_quota["provider"].as_str().unwrap_or("unknown"),
            tightest_quota["window"].as_str().unwrap_or(""),
            QuotaLevel::of(left).word(),
        ));
    } else {
        facts.push("- Remaining quota is unknown: no current reading.".to_string());
    }
    for expired in status["quotaExpired"].as_array().into_iter().flatten() {
        facts.push(format!(
            "- Expired reading, current value unknown: {} {} had {}% left at {}.",
            expired["provider"].as_str().unwrap_or("unknown"),
            expired["window"].as_str().unwrap_or(""),
            level::shown_remaining(100.0 - expired["remainingPercent"].as_f64().unwrap_or(0.0)),
            expired["observedAt"].as_str().unwrap_or("an unknown time"),
        ));
    }
    if let Some(percent) = budget_percent {
        facts.push(format!(
            "- Most pressing budget: {} used (level {budget_level}).",
            crate::machine_report::fmt_budget_percent(percent)
        ));
    } else if budget_unknown == 0 {
        facts.push("- No budget is set.".to_string());
    }
    if budget_unknown > 0 {
        facts.push(format!(
            "- {budget_unknown} budget(s) cannot be read right now; their usage is unknown."
        ));
    }
    if let Some(text) = status["text"].as_str() {
        facts.push(format!("- Summary: {text}"));
    }

    let advice = match level {
        "conserve" => "Quota is below the threshold or a budget is used up. Until it resets:\n\
- Tell the user up front that quota is low and confirm before starting large or open-ended work.\n\
- Prefer targeted reads (search, line ranges) over reading whole files or directories.\n\
- Avoid repeating long outputs, regenerating whole files, or speculative exploration.\n\
- Batch related edits, keep answers short, and stop at a good checkpoint rather than mid-change.\n\
- Do not spawn subagents or parallel runs unless the user asks.",
        "watch" => "Quota is tight or a budget is near its limit. Work normally but economically:\n\
- Keep context small: read only what the task needs.\n\
- Mention remaining quota to the user before a long task, and check get_status again after it.",
        "unknown" => "Remaining quota or budget usage is not known. Do not assume there is plenty:\n\
- Tell the user what is unknown, including the last reading and its time if one is listed.\n\
- Confirm with the user before starting large or open-ended work.\n\
- Until a current reading is available, keep context small and work economically.\n\
- The user can refresh the readings by opening the TokenLedger desktop app.",
        _ => "Known quota is plentiful and budgets are within limits. Work normally; call get_status again before a very long task.",
    };

    format!(
        "TokenLedger usage pacing (threshold {threshold:.0}% remaining). Level: {level}.\n{}\n\n{advice}",
        facts.join("\n")
    )
}

#[cfg(test)]
mod tests;
