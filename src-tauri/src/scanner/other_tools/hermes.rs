//! Hermes 的状态库扫描。

use super::super::helpers::*;
use super::super::types::LogRecord;
use crate::ledger_identity::clean_model_name;
use rusqlite::{params, Connection, Result};
use std::path::{Path, PathBuf};

/// Hermes Agent's `state.db` (shared with the project index, T10.165).
pub(crate) fn hermes_state_db_path(home: &Path) -> PathBuf {
    if cfg!(target_os = "windows") {
        if let Some(local_appdata) = std::env::var_os("LOCALAPPDATA") {
            PathBuf::from(local_appdata).join("hermes/state.db")
        } else {
            home.join("AppData/Local/hermes/state.db")
        }
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support/hermes/state.db")
    } else {
        xdg_config_home().join("hermes/state.db")
    }
}

pub(crate) fn scan_hermes(logs: &mut Vec<LogRecord>) -> usize {
    let home = get_home_dir();
    let db_path = hermes_state_db_path(&home);

    if !db_path.exists() {
        return 0;
    }

    let mut count = 0;
    if let Ok(conn) = Connection::open(db_path) {
        let table_check: Result<i64> = conn.query_row(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sessions'",
            params![],
            |r| r.get::<_, i64>(0),
        );

        if table_check.is_ok() {
            let query = "SELECT id, model, started_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, actual_cost_usd, estimated_cost_usd FROM sessions";
            if let Ok(mut stmt) = conn.prepare(query) {
                let rows = stmt.query_map(params![], |row| {
                    let id: String = row.get(0)?;
                    let model: String = row.get(1)?;
                    let started_at: f64 = row.get(2)?;
                    let input: i64 = row.get(3)?;
                    let output: i64 = row.get(4)?;
                    let c_read: i64 = row.get(5)?;
                    let c_write: i64 = row.get(6)?;
                    let actual_cost: Option<f64> = row.get(7)?;
                    let est_cost: Option<f64> = row.get(8)?;
                    Ok((
                        id,
                        model,
                        started_at,
                        input,
                        output,
                        c_read,
                        c_write,
                        actual_cost.or(est_cost),
                    ))
                });

                if let Ok(rows) = rows {
                    for r in rows.flatten() {
                        let (id, model, started_at, input, output, c_read, c_write, cost) = r;
                        if input <= 0 && output <= 0 && c_read.saturating_add(c_write) <= 0 {
                            continue;
                        }

                        let Some(timestamp) = parse_timestamp(&serde_json::json!(started_at))
                        else {
                            continue;
                        };
                        let unique_key = format!("hermes_{}", id);
                        let cached = c_read.saturating_add(c_write);

                        // sessions rows accumulate in place while a session is
                        // running; mark cumulative so run_scan stores deltas
                        // instead of freezing the first-scan snapshot.
                        logs.push(LogRecord {
                            tool: "hermes".to_string(),
                            model: clean_model_name(&model),
                            input_tokens: input,
                            output_tokens: output,
                            cached_tokens: cached,
                            cache_write_tokens: c_write,
                            timestamp,
                            session_id: id,
                            unique_key,
                            cost_usd: cost,
                            cumulative: true,
                        });
                        count += 1;
                    }
                }
            }
        }
    }
    count
}
