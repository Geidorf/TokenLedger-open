//! OpenCode 系（含同类 SQLite 账本）的会话扫描。

use super::super::checkpoints::*;
use super::super::helpers::*;
use super::super::types::LogRecord;
use crate::ledger_identity::clean_model_name;
use rusqlite::{params, Connection, OpenFlags, Result};
use serde_json::Value;
use std::collections::VecDeque;
use std::path::Path;
use std::time::Duration;

pub(crate) fn scan_opencode_like(
    logs: &mut Vec<LogRecord>,
    tool_name: &str,
    db_path: &Path,
    cursors: &SourceCursorMap,
    pending_cursors: &mut Vec<crate::db::ScanSourceCursor>,
) -> usize {
    const PARSER_VERSION: i64 = 1;
    if !db_path.exists() {
        log::info!(
            "Opencode-like scan: DB for {} does not exist at {:?}",
            tool_name,
            db_path
        );
        return 0;
    }

    let fingerprint = match source_fingerprint(db_path) {
        Ok(fingerprint) => fingerprint,
        Err(error) => {
            log::warn!("Opencode-like scan for {tool_name}: {error}");
            return 0;
        }
    };
    let source_kind = format!("opencode-message-{tool_name}");
    let after_id = active_source_cursor(cursors, &fingerprint, &source_kind, PARSER_VERSION)
        .map(|cursor| cursor.cursor_primary.clone())
        .unwrap_or_default();

    let mut count = 0;
    // OpenCode ids are time-ordered and indexed by the primary key. Retain a
    // bounded overlap so in-place streaming updates near the tail are seen
    // again without scanning/sorting the full message table.
    const MUTABLE_TAIL_ROWS: usize = 512;
    let mut recent_ids = VecDeque::with_capacity(MUTABLE_TAIL_ROWS + 1);
    if !after_id.is_empty() {
        recent_ids.push_back(after_id.clone());
    }
    let mut saw_row = false;
    match Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) {
        Ok(conn) => {
            if let Err(error) = conn.busy_timeout(Duration::from_secs(5)) {
                log::warn!("Opencode-like scan for {tool_name}: busy timeout failed: {error}");
                return 0;
            }
            // Verify message table exists
            let table_check: Result<i64> = conn.query_row(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='message'",
                [],
                |r| r.get(0),
            );
            if let Err(e) = table_check {
                log::warn!("Opencode-like scan: table check for message failed or table does not exist in {} DB: {}", tool_name, e);
                return 0;
            }

            match conn.prepare(
                "SELECT id, session_id, time_created, time_updated, data
                 FROM message
                 WHERE id > ?1
                 ORDER BY id",
            ) {
                Ok(mut stmt) => {
                    let rows = stmt.query_map(params![after_id], |row| {
                        let id_val: rusqlite::types::Value = row.get(0)?;
                        let session_id: Option<String> = row.get(1)?;
                        let time_created_val: rusqlite::types::Value = row.get(2)?;
                        let time_updated_val: rusqlite::types::Value = row.get(3)?;
                        let data_str: String = row.get(4)?;
                        Ok((
                            id_val,
                            session_id,
                            time_created_val,
                            time_updated_val,
                            data_str,
                        ))
                    });

                    match rows {
                        Ok(rows_iter) => {
                            let mut skipped_rows = 0usize;
                            for r in rows_iter {
                                if let Ok((
                                    row_id,
                                    session_id,
                                    time_created_val,
                                    time_updated_val,
                                    raw_data,
                                )) = r
                                {
                                    let row_id = sqlite_value_to_string(row_id)
                                        .unwrap_or_else(|| format!("row_{}", count + skipped_rows));
                                    let time_created = sqlite_value_to_string(time_created_val);
                                    let time_updated = sqlite_value_to_string(time_updated_val);
                                    saw_row = true;
                                    recent_ids.push_back(row_id.clone());
                                    if recent_ids.len() > MUTABLE_TAIL_ROWS + 1 {
                                        recent_ids.pop_front();
                                    }
                                    if let Ok(data) = serde_json::from_str::<Value>(&raw_data) {
                                        let tokens = data.get("tokens").unwrap_or(&Value::Null);
                                        if !tokens.is_object() {
                                            skipped_rows += 1;
                                            continue;
                                        }

                                        let cache = tokens.get("cache").unwrap_or(&Value::Null);
                                        let input_tokens =
                                            to_int(tokens.get("input").unwrap_or(&Value::Null));
                                        let output_tokens =
                                            to_int(tokens.get("output").unwrap_or(&Value::Null))
                                                + to_int(
                                                    tokens.get("reasoning").unwrap_or(&Value::Null),
                                                );
                                        let cache_write =
                                            to_int(cache.get("write").unwrap_or(&Value::Null));
                                        let cached_tokens =
                                            to_int(cache.get("read").unwrap_or(&Value::Null))
                                                + cache_write;

                                        if input_tokens <= 0
                                            && output_tokens <= 0
                                            && cached_tokens <= 0
                                        {
                                            skipped_rows += 1;
                                            continue;
                                        }

                                        let fallback_model = format!("{}-model", tool_name);
                                        let raw_model = data
                                            .get("modelID")
                                            .and_then(|v| v.as_str())
                                            .or_else(|| {
                                                nested_get(&data, &["model", "modelID"]).as_str()
                                            })
                                            .unwrap_or(&fallback_model);
                                        let model = clean_model_name(raw_model);

                                        let ts_candidate =
                                            nested_get(&data, &["time", "completed"]);
                                        let ts = if !ts_candidate.is_null() {
                                            ts_candidate.clone()
                                        } else if let Some(updated) = time_updated {
                                            Value::String(updated)
                                        } else if let Some(created) = time_created {
                                            Value::String(created)
                                        } else {
                                            Value::Null
                                        };

                                        let Some(timestamp) = parse_timestamp(&ts) else {
                                            continue;
                                        };
                                        let unique_key = format!("{}_{}", tool_name, row_id);
                                        let cost_usd =
                                            to_float(data.get("cost").unwrap_or(&Value::Null));

                                        logs.push(LogRecord {
                                            tool: tool_name.to_string(),
                                            model,
                                            input_tokens,
                                            output_tokens,
                                            cached_tokens,
                                            cache_write_tokens: cache_write,
                                            timestamp,
                                            session_id: session_id
                                                .unwrap_or_else(|| "unknown_session".to_string()),
                                            unique_key,
                                            cost_usd,
                                            cumulative: false,
                                        });
                                        count += 1;
                                    } else {
                                        skipped_rows += 1;
                                    }
                                } else {
                                    skipped_rows += 1;
                                }
                            }
                            if skipped_rows > 0 {
                                log::info!(
                                    "Opencode-like scan for {} skipped {} non-usage or unreadable rows",
                                    tool_name,
                                    skipped_rows
                                );
                            }
                        }
                        Err(e) => {
                            log::error!(
                                "Opencode-like scan for {}: query_map failed: {}",
                                tool_name,
                                e
                            );
                        }
                    }
                }
                Err(e) => {
                    log::error!(
                        "Opencode-like scan for {}: prepare statement failed: {}",
                        tool_name,
                        e
                    );
                }
            }
        }
        Err(e) => {
            log::error!(
                "Opencode-like scan for {}: failed to open DB: {}",
                tool_name,
                e
            );
        }
    }
    if saw_row {
        let next_id = recent_ids.front().cloned().unwrap_or_default();
        if next_id != after_id {
            pending_cursors.push(fingerprint.source_cursor(
                &source_kind,
                next_id,
                "",
                PARSER_VERSION,
            ));
        }
    }
    count
}

/// Extract the model name from a USER_SETTINGS_CHANGE block embedded in a
/// USER_INPUT transcript line.  The block looks like:
///
///   <USER_SETTINGS_CHANGE>
///   The user changed setting `Model Selection` from X to Y.
///   …
///   </USER_SETTINGS_CHANGE>
///
/// Returns a normalised, kebab-case model identifier suitable for use as the
/// `model` field in a LogRecord (e.g. "claude-sonnet-4-5", "gemini-2-5-pro").
pub(crate) fn extract_model_from_settings_change(content: &str) -> Option<String> {
    // Locate the settings-change block.
    let block_start = content.find("<USER_SETTINGS_CHANGE>")?;
    let block_end = content[block_start..].find("</USER_SETTINGS_CHANGE>")? + block_start;
    let block = &content[block_start..block_end];

    // Only care about Model Selection changes.
    if !block.contains("Model Selection") {
        return None;
    }

    // Find the first "from" and "to" markers sequentially to avoid
    // hitting system instruction verbs (like "need to ...").
    let ms_pos = block.find("Model Selection")?;
    let from_pos = block[ms_pos..].find(" from ").map(|p| p + ms_pos)?;
    let to_pos = block[from_pos..].find(" to ").map(|p| p + from_pos)?;

    let raw = block[to_pos + 4..].trim(); // skip " to "

    // A decimal point in a selected model label is not sentence punctuation.
    let bytes = raw.as_bytes();
    let dot_pos = raw
        .char_indices()
        .find_map(|(i, c)| {
            (c == '.'
                && !(i > 0
                    && bytes[i - 1].is_ascii_digit()
                    && bytes.get(i + 1).is_some_and(u8::is_ascii_digit)))
            .then_some(i)
        })
        .unwrap_or(raw.len());
    let nl_pos = raw.find('\n').unwrap_or(raw.len());
    let end_pos = dot_pos.min(nl_pos);
    let raw = raw[..end_pos].trim();

    // Keep the part before any parenthesis qualifier, e.g. "Gemini 3.5 Flash"
    // from "Gemini 3.5 Flash (High)".
    let raw = if let Some(p) = raw.find('(') {
        raw[..p].trim()
    } else {
        raw
    };

    if raw.is_empty() {
        return None;
    }

    // Normalise to a lowercase-kebab-case identifier.
    // "Claude Sonnet 4.6" → "claude-sonnet-4-6"
    let normalised = raw
        .to_lowercase()
        .replace('.', "-")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("-");

    let model = clean_model_name(&normalised);
    (!model.is_empty()).then_some(model)
}
