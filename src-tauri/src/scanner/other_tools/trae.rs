//! Trae 的 AI agent 日志扫描。

use super::super::checkpoints::*;
use super::super::helpers::*;
use super::super::jsonl::bounded_lines;
use super::super::types::LogRecord;
use chrono::{DateTime, Local};
use regex::Regex;
use rusqlite::Result;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::BufReader;
use std::path::PathBuf;
use walkdir::WalkDir;

pub(crate) const TRAE_CHECKPOINT_SOURCE_KIND: &str = "trae-ai-agent-log-v1";

/// Trae 各发行版的应用数据目录都在这些目录下，目录名以 `Trae` 开头（不分大小写）。
fn trae_base_dirs() -> Vec<PathBuf> {
    let mut base_dirs = Vec::new();
    if cfg!(target_os = "macos") {
        base_dirs.push(get_home_dir().join("Library/Application Support"));
    } else if cfg!(target_os = "windows") {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            base_dirs.push(PathBuf::from(appdata));
        }
        if let Some(local_appdata) = std::env::var_os("LOCALAPPDATA") {
            base_dirs.push(PathBuf::from(local_appdata));
        }
        base_dirs.push(get_home_dir().join("AppData/Roaming"));
        base_dirs.push(get_home_dir().join("AppData/Local"));
    } else {
        base_dirs.push(xdg_config_home());
    }
    base_dirs
}

/// 本机已有的 `<基目录>/Trae*/logs`。
fn trae_log_dirs(base_dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut trae_paths = Vec::new();
    for base_dir in base_dirs {
        if base_dir.exists() {
            if let Ok(entries) = fs::read_dir(base_dir) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.to_uppercase().starts_with("TRAE") {
                        let logs_path = entry.path().join("logs");
                        if logs_path.exists() {
                            trae_paths.push(logs_path);
                        }
                    }
                }
            }
        }
    }
    trae_paths
}

/// 扫描会读的日志目录；本机一个都没有时，给出会去找的写法（`<基目录>/Trae*/logs`）。
pub(crate) fn trae_locations() -> Vec<PathBuf> {
    let base_dirs = trae_base_dirs();
    let found = trae_log_dirs(&base_dirs);
    if !found.is_empty() {
        return found;
    }
    base_dirs
        .into_iter()
        .map(|base| base.join("Trae*").join("logs"))
        .collect()
}

pub(crate) fn scan_trae(
    logs: &mut Vec<LogRecord>,
    checkpoints: &HashMap<String, crate::db::ScanCheckpoint>,
    pending_checkpoints: &mut Vec<crate::db::ScanCheckpoint>,
) -> usize {
    let trae_paths = trae_log_dirs(&trae_base_dirs());

    if trae_paths.is_empty() {
        return 0;
    }

    let mut count = 0;
    let re_history_id = Regex::new(r#"history_id:\s*"([^"]+)""#).unwrap();
    let re_conversation_id = Regex::new(r#"conversation_id:\s*"([^"]+)""#).unwrap();
    let re_session_id = Regex::new(r#"session_id:\s*(?:Some\("([^"]+)"\)|None)"#).unwrap();
    let re_model = Regex::new(r#"\\"(?:model|model_name)\\"\s*:\s*\\"([^\\"]+)\\""#).unwrap();
    let re_item_usage = Regex::new(r#"item_token_usage:\s*(\d+)"#).unwrap();
    let re_created_at = Regex::new(r#"created_at:\s*(\d+)"#).unwrap();
    let re_source = Regex::new(r#"source:\s*"([^"]+)""#).unwrap();

    for logs_dir in trae_paths {
        for entry in WalkDir::new(logs_dir).into_iter().filter_map(|e| e.ok()) {
            let filepath = entry.path();
            let file_name = filepath.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if filepath.is_file()
                && file_name.contains("ai-agent")
                && file_name.ends_with("_stdout.log")
            {
                let Some(before) =
                    checkpointed_file_before(filepath, TRAE_CHECKPOINT_SOURCE_KIND, checkpoints)
                else {
                    continue;
                };
                if let Ok(file) = File::open(filepath) {
                    let reader = BufReader::new(file);
                    for line in bounded_lines(reader).map_while(Result::ok) {
                        if !line.contains("HistoryEvent") {
                            continue;
                        }

                        let mut timestamp = String::new();
                        // Try parsing log prefix timestamp (ISO 8601 like: 2026-04-13T10:30:26.211Z)
                        if line.len() >= 25
                            && line.chars().nth(4) == Some('-')
                            && line.chars().nth(7) == Some('-')
                            && line.chars().nth(10) == Some('T')
                        {
                            if let Some(raw_ts) = line.split_whitespace().next() {
                                if let Some(parsed) =
                                    parse_timestamp(&Value::String(raw_ts.to_string()))
                                {
                                    timestamp = parsed;
                                }
                            }
                        }

                        let m_hid = re_history_id.captures(&line);
                        if m_hid.is_none() {
                            continue;
                        }
                        let history_id = m_hid
                            .unwrap()
                            .get(1)
                            .map(|m| m.as_str())
                            .unwrap_or("")
                            .to_string();
                        if history_id.is_empty() {
                            continue;
                        }

                        let m_conv = re_conversation_id.captures(&line);
                        let conversation_id = m_conv
                            .map(|m| m.get(1).map(|x| x.as_str()).unwrap_or("unknown_conv"))
                            .unwrap_or("unknown_conv")
                            .to_string();

                        let m_sess = re_session_id.captures(&line);
                        let session_id = m_sess
                            .and_then(|m| m.get(1).map(|x| x.as_str().to_string()))
                            .unwrap_or_else(|| conversation_id.clone());

                        let m_usage = re_item_usage.captures(&line);
                        let item_usage = m_usage
                            .and_then(|m| m.get(1).and_then(|x| x.as_str().parse::<i64>().ok()))
                            .unwrap_or(0);
                        if item_usage <= 0 {
                            continue;
                        }

                        let m_source = re_source.captures(&line);
                        let source = m_source
                            .map(|m| m.get(1).map(|x| x.as_str()).unwrap_or(""))
                            .unwrap_or("");

                        if let Some(m_created) = re_created_at
                            .captures(&line)
                            .filter(|_| timestamp.is_empty())
                        {
                            let created_millis = m_created
                                .get(1)
                                .and_then(|x| x.as_str().parse::<i64>().ok())
                                .unwrap_or(0);
                            if let Some(parsed) =
                                parse_timestamp(&Value::Number(created_millis.into()))
                            {
                                timestamp = parsed;
                            }
                        }

                        if timestamp.is_empty() {
                            if let Ok(metadata) = filepath.metadata() {
                                if let Ok(mtime) = metadata.modified() {
                                    let dt: DateTime<Local> = mtime.into();
                                    timestamp = dt.format("%Y-%m-%d %H:%M:%S").to_string();
                                }
                            }
                        }
                        // 记录时间和文件时间都不可用时跳过，不用当前时间兜底。
                        if timestamp.is_empty() {
                            continue;
                        }

                        let m_model = re_model.captures(&line);
                        let model = m_model
                            .and_then(|m| m.get(1).map(|x| x.as_str()))
                            .unwrap_or("trae-unknown")
                            .to_string();

                        let (input_tokens, output_tokens) = if source == "llm_default" {
                            (0, item_usage)
                        } else {
                            (item_usage, 0)
                        };

                        let unique_key = format!("trae_{}", history_id);

                        logs.push(LogRecord {
                            tool: "trae".to_string(),
                            model,
                            input_tokens,
                            output_tokens,
                            cached_tokens: 0,
                            cache_write_tokens: 0,
                            timestamp,
                            session_id,
                            unique_key,
                            cost_usd: None,
                            cumulative: false,
                        });
                        count += 1;
                    }
                    finish_checkpointed_file(
                        filepath,
                        before,
                        TRAE_CHECKPOINT_SOURCE_KIND,
                        pending_checkpoints,
                    );
                }
            }
        }
    }
    count
}
