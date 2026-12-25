//! QClaw 的会话扫描。

use super::super::helpers::*;
use super::super::jsonl::bounded_lines;
use super::super::types::LogRecord;
use rusqlite::{params, Connection, Result};
use serde_json::Value;
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

/// QClaw 的会话目录，与它内置 Hermes 的响应库。
pub(crate) fn qclaw_locations(home: &Path) -> [PathBuf; 2] {
    [
        home.join(".qclaw/agents"),
        home.join(".qclaw-hermes/response_store.db"),
    ]
}

pub(crate) fn scan_qclaw(logs: &mut Vec<LogRecord>) -> usize {
    let [jsonl_pattern, db_path] = qclaw_locations(&get_home_dir());
    let mut count = 0;

    // 1. Scan jsonl files
    if jsonl_pattern.exists() {
        for entry in WalkDir::new(jsonl_pattern)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let filepath = entry.path();
            if filepath.is_file() && filepath.extension().and_then(|s| s.to_str()) == Some("jsonl")
            {
                let session_id = filepath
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
                                let message = data.get("message").unwrap_or(&Value::Null);
                                let usage = message.get("usage").unwrap_or(&Value::Null);
                                if usage.is_object() {
                                    let mut input_tokens =
                                        to_int(usage.get("input").unwrap_or(&Value::Null));
                                    let output_tokens =
                                        to_int(usage.get("output").unwrap_or(&Value::Null));
                                    let qclaw_cache_write =
                                        to_int(usage.get("cacheWrite").unwrap_or(&Value::Null));
                                    let cached_tokens =
                                        to_int(usage.get("cacheRead").unwrap_or(&Value::Null))
                                            + qclaw_cache_write;

                                    if input_tokens <= 0 && output_tokens <= 0 && cached_tokens <= 0
                                    {
                                        let total = to_int(
                                            usage.get("totalTokens").unwrap_or(&Value::Null),
                                        );
                                        if total > 0 {
                                            input_tokens = total;
                                        } else {
                                            continue;
                                        }
                                    }

                                    let cost_total = nested_get(usage, &["cost", "total"]);
                                    let cost_usd = to_float(cost_total);

                                    let model = message
                                        .get("model")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("qclaw-model")
                                        .to_string();

                                    let ts = data
                                        .get("timestamp")
                                        .or_else(|| message.get("timestamp"))
                                        .unwrap_or(&Value::Null);

                                    let Some(timestamp) = parse_timestamp(ts) else {
                                        continue;
                                    };
                                    let msg_id = data
                                        .get("id")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or(&format!("line_{}", line_num + 1))
                                        .to_string();

                                    let unique_key =
                                        format!("qclaw_jsonl_{}_{}", session_id, msg_id);

                                    logs.push(LogRecord {
                                        tool: "qclaw".to_string(),
                                        model,
                                        input_tokens,
                                        output_tokens,
                                        cached_tokens,
                                        cache_write_tokens: qclaw_cache_write,
                                        timestamp,
                                        session_id: session_id.clone(),
                                        unique_key,
                                        cost_usd,
                                        cumulative: false,
                                    });
                                    count += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Scan hermes response db
    if db_path.exists() {
        if let Ok(conn) = Connection::open(&db_path) {
            let table_check: Result<i64> = conn.query_row(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='responses'",
                params![],
                |r| r.get::<_, i64>(0),
            );

            if table_check.is_ok() {
                if let Ok(mut stmt) =
                    conn.prepare("SELECT response_id, data, accessed_at FROM responses")
                {
                    let rows = stmt.query_map(params![], |row| {
                        let response_id: String = row.get(0)?;
                        let raw_data: String = row.get(1)?;
                        let accessed_at: String = row.get(2)?;
                        Ok((response_id, raw_data, accessed_at))
                    });

                    if let Ok(rows) = rows {
                        for r in rows.flatten() {
                            let (response_id, raw_data, accessed_at): (String, String, String) = r;
                            if let Ok(data) = serde_json::from_str::<Value>(&raw_data) {
                                let response = data.get("response").unwrap_or(&Value::Null);
                                let usage = response.get("usage").unwrap_or(&Value::Null);
                                if usage.is_object() {
                                    let input_tokens =
                                        to_int(usage.get("input_tokens").unwrap_or(&Value::Null));
                                    let output_tokens =
                                        to_int(usage.get("output_tokens").unwrap_or(&Value::Null));
                                    let cache_write = to_int(
                                        usage
                                            .get("cache_creation_input_tokens")
                                            .unwrap_or(&Value::Null),
                                    );
                                    let cached_tokens = to_int(
                                        usage
                                            .get("cache_read_input_tokens")
                                            .unwrap_or(&Value::Null),
                                    ) + cache_write;

                                    let model = response
                                        .get("model")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("hermes-model")
                                        .to_string();

                                    let Some(timestamp) =
                                        parse_timestamp(&Value::String(accessed_at))
                                    else {
                                        continue;
                                    };
                                    let unique_key = format!("hermes_{}", response_id);

                                    logs.push(LogRecord {
                                        tool: "hermes".to_string(),
                                        model,
                                        input_tokens,
                                        output_tokens,
                                        cached_tokens,
                                        cache_write_tokens: cache_write,
                                        timestamp,
                                        session_id: response_id,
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
            }
        }
    }
    count
}
