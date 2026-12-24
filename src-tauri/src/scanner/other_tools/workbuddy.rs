//! WorkBuddy：项目 JSONL 与 agent 日志两条来源。

use super::super::checkpoints::*;
use super::super::helpers::*;
use super::super::jsonl::bounded_lines;
use super::super::types::LogRecord;
use regex::Regex;
use rusqlite::Result;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader;
use std::path::PathBuf;
use walkdir::WalkDir;

/// Returns the first present (non-null) field among `names`, not the sum.
/// WorkBuddy logs mirror upstream provider usage objects, which often carry
/// the same cache figure under several aliases (e.g. OpenAI's `cached_tokens`
/// plus `prompt_tokens_details.cached_tokens`); summing them double counts.
fn first_present_int(usage: &Value, names: &[&str]) -> Option<i64> {
    for name in names {
        if let Some(v) = usage.get(*name) {
            if !v.is_null() {
                return Some(to_int(v));
            }
        }
    }
    None
}

/// Parsed usage: (input, output, cached_total, cache_write, cost).
fn parse_workbuddy_usage(usage: &Value) -> Option<(i64, i64, i64, i64, Option<f64>)> {
    if !usage.is_object() {
        return None;
    }

    // Which input alias matched matters: `prompt_tokens` (OpenAI semantics)
    // already includes cache hits, the others are cache-exclusive.
    let input_fields = [
        "inputTokens",
        "input_tokens",
        "prompt_tokens",
        "cachedMissTokens",
        "prompt_cache_miss_tokens",
    ];
    let mut matched_input_field = "";
    let mut input_tokens = 0;
    for name in input_fields {
        if let Some(v) = usage.get(name) {
            if !v.is_null() {
                matched_input_field = name;
                input_tokens = to_int(v);
                break;
            }
        }
    }

    let output_tokens = first_present_int(
        usage,
        &["outputTokens", "output_tokens", "completion_tokens"],
    )
    .unwrap_or(0);

    let prompt_details = usage.get("prompt_tokens_details").unwrap_or(&Value::Null);
    let input_details = usage.get("inputTokensDetails").unwrap_or(&Value::Null);

    let cache_read = first_present_int(
        usage,
        &[
            "cacheTokens",
            "cached_tokens",
            "cache_read_input_tokens",
            "prompt_cache_hit_tokens",
        ],
    )
    .or_else(|| first_present_int(prompt_details, &["cached_tokens"]))
    .or_else(|| first_present_int(input_details, &["cached_tokens"]))
    .unwrap_or(0);

    let cache_write = first_present_int(
        usage,
        &[
            "cache_creation_input_tokens",
            "prompt_cache_write_tokens",
            "cachedWriteTokens",
        ],
    )
    .unwrap_or(0);

    let mut final_input = input_tokens;
    // OpenAI-style prompt_tokens includes cache hits; subtract so the cache
    // share is not counted both as input and as cached.
    if matched_input_field == "prompt_tokens" {
        final_input = final_input.saturating_sub(cache_read).max(0);
    }

    let cached_tokens = cache_read.saturating_add(cache_write);

    if final_input <= 0 && output_tokens <= 0 && cached_tokens <= 0 {
        let total = to_int(
            usage
                .get("totalTokens")
                .or_else(|| usage.get("total_tokens"))
                .unwrap_or(&Value::Null),
        );
        if total > 0 {
            final_input = total;
        }
    }

    if final_input <= 0 && output_tokens <= 0 && cached_tokens <= 0 {
        return None;
    }

    let cost_usd = to_float(
        usage
            .get("cost_usd")
            .or_else(|| usage.get("cost"))
            .unwrap_or(&Value::Null),
    );

    Some((
        final_input,
        output_tokens,
        cached_tokens,
        cache_write,
        cost_usd,
    ))
}

pub(crate) const WORKBUDDY_PROJECT_CHECKPOINT_SOURCE_KIND: &str = "workbuddy-project-jsonl-v1";

fn workbuddy_projects_dir() -> PathBuf {
    get_home_dir().join(".workbuddy/projects")
}

fn workbuddy_agent_logs_dir() -> PathBuf {
    if cfg!(target_os = "macos") {
        get_home_dir().join("Library/Application Support/WorkBuddy/logs")
    } else if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| get_home_dir().join("AppData/Roaming"))
            .join("WorkBuddy/logs")
    } else {
        xdg_data_home().join("WorkBuddy/logs")
    }
}

/// 先读项目会话；那里没有来源文件时才读客户端日志。
pub(crate) fn workbuddy_locations() -> Vec<PathBuf> {
    vec![workbuddy_projects_dir(), workbuddy_agent_logs_dir()]
}

pub(crate) fn scan_workbuddy_project_logs(
    logs: &mut Vec<LogRecord>,
    checkpoints: &HashMap<String, crate::db::ScanCheckpoint>,
    pending_checkpoints: &mut Vec<crate::db::ScanCheckpoint>,
) -> (usize, bool) {
    let path = workbuddy_projects_dir();
    if !path.exists() {
        return (0, false);
    }

    let mut count = 0;
    let mut saw_source_file = false;
    for entry in WalkDir::new(path).into_iter().filter_map(|e| e.ok()) {
        let filepath = entry.path();
        if filepath.is_file() && filepath.extension().and_then(|s| s.to_str()) == Some("jsonl") {
            saw_source_file = true;
            let Some(before) = checkpointed_file_before(
                filepath,
                WORKBUDDY_PROJECT_CHECKPOINT_SOURCE_KIND,
                checkpoints,
            ) else {
                continue;
            };
            let session_hint = filepath
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("unknown_session")
                .to_string();

            if let Ok(file) = File::open(filepath) {
                let reader = BufReader::new(file);
                for (line_num, line) in bounded_lines(reader).enumerate() {
                    if let Ok(line_content) = line {
                        if line_content.trim().is_empty() {
                            continue;
                        }
                        if let Ok(data) = serde_json::from_str::<Value>(&line_content) {
                            let provider = data.get("providerData").unwrap_or(&Value::Null);

                            let usage = provider
                                .get("usage")
                                .filter(|v| !v.is_null())
                                .or_else(|| data.get("usage").filter(|v| !v.is_null()))
                                .or_else(|| {
                                    data.get("message")
                                        .and_then(|m| m.get("usage"))
                                        .filter(|v| !v.is_null())
                                })
                                .or_else(|| provider.get("rawUsage").filter(|v| !v.is_null()))
                                .or_else(|| {
                                    provider
                                        .get("workbuddyToolResult")
                                        .and_then(|w| w.get("usage"))
                                        .filter(|v| !v.is_null())
                                });

                            if let Some((input, output, cached, cache_write, cost)) =
                                usage.and_then(parse_workbuddy_usage)
                            {
                                let model_val = provider
                                    .get("model")
                                    .or_else(|| data.get("model"))
                                    .unwrap_or(&Value::Null);

                                let model = if model_val.is_object() {
                                    model_val
                                        .get("modelID")
                                        .or_else(|| model_val.get("id"))
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("workbuddy-model")
                                } else {
                                    model_val.as_str().unwrap_or("workbuddy-model")
                                }
                                .to_string();

                                let ts = data
                                    .get("timestamp")
                                    .or_else(|| provider.get("timestamp"))
                                    .unwrap_or(&Value::Null);

                                let Some(timestamp) = parse_timestamp(ts) else {
                                    continue;
                                };
                                let session_id = data
                                    .get("sessionId")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or(&session_hint)
                                    .to_string();

                                let msg_id = data
                                    .get("id")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or(&format!("line_{}", line_num + 1))
                                    .to_string();

                                let unique_key =
                                    format!("workbuddy_project_{}_{}", session_id, msg_id);

                                logs.push(LogRecord {
                                    tool: "workbuddy".to_string(),
                                    model,
                                    input_tokens: input,
                                    output_tokens: output,
                                    cached_tokens: cached,
                                    cache_write_tokens: cache_write,
                                    timestamp,
                                    session_id,
                                    unique_key,
                                    cost_usd: cost,
                                    cumulative: false,
                                });
                                count += 1;
                            }
                        }
                    }
                }
                finish_checkpointed_file(
                    filepath,
                    before,
                    WORKBUDDY_PROJECT_CHECKPOINT_SOURCE_KIND,
                    pending_checkpoints,
                );
            }
        }
    }
    (count, saw_source_file)
}

pub(crate) fn scan_workbuddy_agent_logs(logs: &mut Vec<LogRecord>) -> usize {
    let path = workbuddy_agent_logs_dir();

    if !path.exists() {
        return 0;
    }

    let mut count = 0;
    let mut log_files = Vec::new();
    for entry in WalkDir::new(path).into_iter().filter_map(|e| e.ok()) {
        let filepath = entry.path();
        let file_name = filepath.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if filepath.is_file() && file_name.starts_with("WorkBuddy") && file_name.ends_with(".log") {
            log_files.push(filepath.to_path_buf());
        }
    }

    let re_agent = Regex::new(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) \[info\] \[AgentReporter\] \[([a-f0-9]+)\] onAgentEnd: agent=(\w+)").unwrap();
    let re_usage = Regex::new(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) \[info\] \[AgentReporter\] \[([a-f0-9]+)\] Agent execution successful with usage: (\{.*?\})").unwrap();

    let mut req_to_agent = std::collections::HashMap::new();

    for filepath in log_files {
        if let Ok(file) = File::open(&filepath) {
            let reader = BufReader::new(file);
            let mut lines = Vec::new();
            for line in bounded_lines(reader).map_while(Result::ok) {
                // Pre-populate mapping of request_id -> agent_name
                if let Some(caps) = re_agent.captures(&line) {
                    let req_id = caps
                        .get(2)
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_default();
                    let agent = caps
                        .get(3)
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_default();
                    req_to_agent.insert(req_id, agent);
                }
                lines.push(line);
            }

            for line in lines {
                if let Some(caps) = re_usage.captures(&line) {
                    let ts_str = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                    let req_id = caps
                        .get(2)
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_default();
                    let usage_json_str = caps.get(3).map(|m| m.as_str()).unwrap_or("{}");

                    if let Ok(usage) = serde_json::from_str::<Value>(usage_json_str) {
                        let input_tokens = to_int(usage.get("inputTokens").unwrap_or(&Value::Null));
                        let output_tokens =
                            to_int(usage.get("outputTokens").unwrap_or(&Value::Null));
                        let cached_tokens =
                            to_int(usage.get("cacheTokens").unwrap_or(&Value::Null));

                        let agent_name = req_to_agent
                            .get(&req_id)
                            .cloned()
                            .unwrap_or_else(|| "workbuddy-agent".to_string());
                        let model = format!("workbuddy-{}", agent_name);

                        let Some(timestamp) = parse_timestamp(&Value::String(ts_str.to_string()))
                        else {
                            continue;
                        };
                        let unique_key = format!("workbuddy_{}", req_id);

                        logs.push(LogRecord {
                            tool: "workbuddy".to_string(),
                            model,
                            input_tokens,
                            output_tokens,
                            cached_tokens,
                            cache_write_tokens: 0,
                            timestamp,
                            session_id: req_id,
                            unique_key,
                            cost_usd: None,
                            cumulative: false,
                        });
                        count += 1;
                    }
                }
            }
        }
    }
    count
}

pub(crate) fn scan_workbuddy(
    logs: &mut Vec<LogRecord>,
    project_checkpoints: &HashMap<String, crate::db::ScanCheckpoint>,
    pending_checkpoints: &mut Vec<crate::db::ScanCheckpoint>,
) -> usize {
    let (project_count, saw_project_source) =
        scan_workbuddy_project_logs(logs, project_checkpoints, pending_checkpoints);
    if project_count > 0 || saw_project_source {
        project_count
    } else {
        scan_workbuddy_agent_logs(logs)
    }
}
