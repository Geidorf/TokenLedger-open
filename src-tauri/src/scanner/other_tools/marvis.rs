//! 腾讯 Marvis 的用量扫描。

use super::super::checkpoints::*;
use super::super::helpers::*;
use super::super::types::LogRecord;
use rusqlite::{Connection, OpenFlags, Result};
use std::fs::{self};
use std::path::PathBuf;
use std::time::Duration;

/// 腾讯 Marvis 的用户数据目录，每个登录用户一个子目录。
pub(crate) fn tencent_marvis_user_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| get_home_dir().join("AppData/Roaming"))
            .join("Tencent/Marvis/User")
    } else if cfg!(target_os = "macos") {
        get_home_dir().join("Library/Application Support/com.tencent.mac.marvis/MarvisData/User")
    } else {
        xdg_config_home().join("Tencent/Marvis/User")
    }
}

pub(crate) fn scan_tencent_marvis(
    logs: &mut Vec<LogRecord>,
    cursors: &SourceCursorMap,
    pending_cursors: &mut Vec<crate::db::ScanSourceCursor>,
) -> usize {
    const SOURCE_KIND: &str = "tencent-marvis-token-usage-v1";
    const PARSER_VERSION: i64 = 1;
    let marvis_user_dir = tencent_marvis_user_dir();

    if !marvis_user_dir.exists() {
        return 0;
    }

    let database_paths = match fs::read_dir(&marvis_user_dir) {
        Ok(entries) => entries
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.path().join("database/data.db"))
            .filter(|path| path.is_file())
            .collect::<Vec<_>>(),
        Err(error) => {
            log::warn!("Tencent Marvis scan: failed to list user stores: {error}");
            return 0;
        }
    };

    let mut count = 0;
    for path in database_paths {
        let user_id = path
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
            .unwrap_or("default_user")
            .to_string();

        let fingerprint = match source_fingerprint(&path) {
            Ok(fingerprint) => fingerprint,
            Err(error) => {
                log::warn!("Tencent Marvis scan: {error}");
                continue;
            }
        };
        let after_id = active_source_cursor(cursors, &fingerprint, SOURCE_KIND, PARSER_VERSION)
            .and_then(|cursor| cursor.cursor_primary.parse::<i64>().ok())
            .unwrap_or(i64::MIN);

        match Connection::open_with_flags(
            &path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        ) {
            Ok(conn) => {
                if let Err(error) = conn.busy_timeout(Duration::from_secs(5)) {
                    log::warn!("Tencent Marvis scan: busy timeout failed: {error}");
                    continue;
                }
                // Check if table llm_token_usage exists
                let table_check: Result<i64> = conn.query_row(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='llm_token_usage'",
                    [],
                    |r| r.get(0),
                );
                if table_check.is_err() {
                    continue;
                }

                // Query usage
                let mut stmt = match conn.prepare(
                            "SELECT id, conversation_id, model_id, input_tokens, output_tokens, cached_tokens, created_at
                             FROM llm_token_usage WHERE id > ?1 ORDER BY id"
                        ) {
                            Ok(s) => s,
                            Err(_) => continue,
                        };

                let rows = stmt.query_map([after_id], |row| {
                    let id: i64 = row.get(0)?;
                    let conversation_id: Option<String> = row.get(1)?;
                    let model_id: Option<String> = row.get(2)?;
                    let input_tokens: i64 = row.get(3)?;
                    let output_tokens: i64 = row.get(4)?;
                    let cached_tokens: Option<i64> = row.get(5)?;
                    let created_at_val: rusqlite::types::Value = row.get(6)?;
                    Ok((
                        id,
                        conversation_id,
                        model_id,
                        input_tokens,
                        output_tokens,
                        cached_tokens,
                        created_at_val,
                    ))
                });

                let mut last_id = None;
                if let Ok(rows_iter) = rows {
                    for (id, conv_id, model_id, input, output, cached, created_at_val) in
                        rows_iter.flatten()
                    {
                        last_id = Some(id);
                        let model = model_id.unwrap_or_else(|| "marvis-unknown".to_string());
                        let session_id = conv_id.unwrap_or_else(|| "unknown_session".to_string());

                        let ts_json = match created_at_val {
                            rusqlite::types::Value::Null => serde_json::Value::Null,
                            rusqlite::types::Value::Integer(i) => {
                                serde_json::Value::Number(serde_json::Number::from(i))
                            }
                            rusqlite::types::Value::Real(f) => serde_json::Value::Number(
                                serde_json::Number::from_f64(f)
                                    .unwrap_or(serde_json::Number::from(0)),
                            ),
                            rusqlite::types::Value::Text(s) => serde_json::Value::String(s),
                            rusqlite::types::Value::Blob(b) => {
                                serde_json::Value::String(String::from_utf8_lossy(&b).to_string())
                            }
                        };
                        let Some(timestamp) = parse_timestamp(&ts_json) else {
                            continue;
                        };
                        let unique_key = format!("marvis_tencent_{}_{}", user_id, id);

                        logs.push(LogRecord {
                            tool: "marvis".to_string(),
                            model,
                            input_tokens: input,
                            output_tokens: output,
                            cached_tokens: cached.unwrap_or(0),
                            cache_write_tokens: 0,
                            timestamp,
                            session_id,
                            unique_key,
                            cost_usd: None,
                            cumulative: false,
                        });
                        count += 1;
                    }
                }
                if let Some(last_id) = last_id {
                    pending_cursors.push(fingerprint.source_cursor(
                        SOURCE_KIND,
                        last_id.to_string(),
                        "",
                        PARSER_VERSION,
                    ));
                }
            }
            Err(e) => {
                log::error!(
                    "Tencent Marvis scan: failed to open DB at {:?}: {}",
                    path,
                    e
                );
            }
        }
    }
    log::info!(
        "Tencent Marvis scan: scanned {} records successfully",
        count
    );
    count
}
