//! ZCode 的 SQLite 账本扫描（含本机真实库的诊断用例）。

use super::super::helpers::*;
use super::super::types::LogRecord;
use crate::ledger_identity::clean_model_name;
use rusqlite::{params, Connection, Result};
use std::path::{Path, PathBuf};

/// Zcode CLI database (shared with the project index, T10.165).
pub(crate) fn zcode_db_path(home: &Path) -> PathBuf {
    home.join(".zcode/cli/db/db.sqlite")
}

/// Scans Zcode's CLI SQLite DB (~/.zcode/cli/db/db.sqlite).
///
/// Reads the per-request `model_usage` table (finest granularity, like Codex's
/// per-turn rows). The `turn_usage` table is an exact aggregate of these rows
/// and `tool_usage` carries no tokens, so both are skipped to avoid
/// double-counting. Zcode's `input_tokens` is inclusive of cache-read volume
/// (verified: computed_total_tokens == input + output), so the scanner nets
/// cache reads/writes out before storage — cache volume stays in the combined
/// cache column and never re-enters effective tokens. Rows are immutable per
/// request (status flips to a terminal value, tokens don't grow), so they
/// dedup by primary key with INSERT OR IGNORE rather than as deltas.
pub(crate) fn scan_zcode(logs: &mut Vec<LogRecord>) -> usize {
    let db_path = zcode_db_path(&get_home_dir());
    scan_zcode_db(&db_path, logs)
}

pub(crate) fn scan_zcode_db(db_path: &std::path::Path, logs: &mut Vec<LogRecord>) -> usize {
    if !db_path.exists() {
        return 0;
    }

    let mut count = 0;
    if let Ok(conn) = Connection::open(db_path) {
        let table_check: Result<i64> = conn.query_row(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='model_usage'",
            params![],
            |r| r.get::<_, i64>(0),
        );

        if table_check.is_ok() {
            let query = "SELECT id, session_id, model_id, started_at, input_tokens, output_tokens, reasoning_tokens, cache_creation_input_tokens, cache_read_input_tokens FROM model_usage";
            if let Ok(mut stmt) = conn.prepare(query) {
                let rows = stmt.query_map(params![], |row| {
                    let id: String = row.get(0)?;
                    let session_id: String = row.get(1)?;
                    let model_id: String = row.get(2)?;
                    let started_at: i64 = row.get(3)?;
                    let input: i64 = row.get(4)?;
                    let output: i64 = row.get(5)?;
                    let reasoning: i64 = row.get(6)?;
                    let cache_write: i64 = row.get(7)?;
                    let cache_read: i64 = row.get(8)?;
                    Ok((
                        id,
                        session_id,
                        model_id,
                        started_at,
                        input,
                        output,
                        reasoning,
                        cache_write,
                        cache_read,
                    ))
                });

                if let Ok(rows) = rows {
                    for r in rows.flatten() {
                        let (
                            id,
                            session_id,
                            model_id,
                            started_at,
                            input,
                            output,
                            reasoning,
                            cache_write,
                            cache_read,
                        ) = r;

                        // Reasoning tokens are billed as output; cache read and
                        // creation share the combined cache column.
                        let output_tokens = output.saturating_add(reasoning);
                        let cached = cache_read.saturating_add(cache_write);
                        // Zcode's input includes cache hits (computed_total ==
                        // input + output held for every row), so net the cache
                        // volume out — effective tokens must never count it
                        // twice.
                        let input_tokens = 0.max(input.saturating_sub(cached));

                        // status='error' rows report all zeros — drop them.
                        if input_tokens <= 0 && output_tokens <= 0 && cached <= 0 {
                            continue;
                        }

                        // started_at is a 13-digit ms epoch; parse_timestamp
                        // scales it down via its >1e11 rule.
                        let Some(timestamp) = parse_timestamp(&serde_json::json!(started_at))
                        else {
                            continue;
                        };
                        let unique_key = format!("zcode_{}", id);

                        logs.push(LogRecord {
                            tool: "zcode".to_string(),
                            model: clean_model_name(&model_id),
                            input_tokens,
                            output_tokens,
                            cached_tokens: cached,
                            cache_write_tokens: cache_write,
                            timestamp,
                            session_id,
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

#[cfg(test)]
mod scanner_zcode_tests {
    use super::super::super::test_support::temp_root;
    use super::*;
    use std::fs;

    type ZcodeFixtureRow<'a> = (i64, &'a str, &'a str, i64, i64, i64, i64, i64, i64);

    fn write_zcode_db(db_path: &Path, rows: &[ZcodeFixtureRow<'_>]) {
        let conn = Connection::open(db_path).expect("create zcode fixture db");
        conn.execute_batch(
            "CREATE TABLE model_usage (
                 id TEXT PRIMARY KEY,
                 session_id TEXT NOT NULL,
                 model_id TEXT NOT NULL,
                 started_at INTEGER NOT NULL,
                 input_tokens INTEGER NOT NULL,
                 output_tokens INTEGER NOT NULL,
                 reasoning_tokens INTEGER NOT NULL,
                 cache_creation_input_tokens INTEGER NOT NULL,
                 cache_read_input_tokens INTEGER NOT NULL
             );",
        )
        .expect("create model_usage table");
        for (id, session, model, started_at, input, output, reasoning, cache_write, cache_read) in
            rows
        {
            conn.execute(
                "INSERT INTO model_usage (id, session_id, model_id, started_at, input_tokens,
                    output_tokens, reasoning_tokens, cache_creation_input_tokens, cache_read_input_tokens)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    format!("row-{id}"),
                    session,
                    model,
                    started_at,
                    input,
                    output,
                    reasoning,
                    cache_write,
                    cache_read,
                ],
            )
            .expect("insert fixture row");
        }
    }

    #[test]
    fn nets_cache_out_of_inclusive_input() {
        let root = temp_root("zcode");
        let db_path = root.join("db.sqlite");
        // Real-world shape: input is inclusive of cache reads (computed_total
        // == input + output), so 126005 - 125568 = 437 fresh tokens.
        write_zcode_db(
            &db_path,
            &[(
                1,
                "s1",
                "glm-5.2",
                1787099832862,
                126005,
                275,
                42,
                0,
                125568,
            )],
        );
        let mut logs = Vec::new();
        assert_eq!(scan_zcode_db(&db_path, &mut logs), 1);
        assert_eq!(logs[0].tool, "zcode");
        assert_eq!(logs[0].input_tokens, 437);
        assert_eq!(logs[0].cached_tokens, 125568);
        assert_eq!(logs[0].cache_write_tokens, 0);
        assert_eq!(logs[0].output_tokens, 275 + 42);
        assert_eq!(logs[0].unique_key, "zcode_row-1");
        fs::remove_dir_all(&root).expect("remove zcode test root");
    }

    #[test]
    fn cache_larger_than_input_is_clamped_to_zero() {
        let root = temp_root("zcode");
        let db_path = root.join("db.sqlite");
        write_zcode_db(
            &db_path,
            &[(2, "s1", "glm-5.2", 1787099832862, 100, 10, 0, 60, 90)],
        );
        let mut logs = Vec::new();
        assert_eq!(scan_zcode_db(&db_path, &mut logs), 1);
        assert_eq!(logs[0].input_tokens, 0);
        assert_eq!(logs[0].cached_tokens, 150);
        fs::remove_dir_all(&root).expect("remove zcode test root");
    }

    #[test]
    fn all_zero_rows_are_dropped() {
        let root = temp_root("zcode");
        let db_path = root.join("db.sqlite");
        write_zcode_db(
            &db_path,
            &[(3, "s1", "glm-5.2", 1787099832862, 0, 0, 0, 0, 0)],
        );
        let mut logs = Vec::new();
        assert_eq!(scan_zcode_db(&db_path, &mut logs), 0);
        assert!(logs.is_empty());
        fs::remove_dir_all(&root).expect("remove zcode test root");
    }

    #[test]
    fn missing_db_yields_zero() {
        let root = temp_root("zcode");
        let mut logs = Vec::new();
        assert_eq!(scan_zcode_db(&root.join("absent.sqlite"), &mut logs), 0);
        fs::remove_dir_all(&root).expect("remove zcode test root");
    }
}

#[cfg(test)]
mod scanner_zcode_real_tests {
    use super::*;

    #[test]
    #[ignore = "requires an explicitly authorized local Zcode database"]
    fn reads_authorized_real_zcode_db() {
        let db_path = std::env::var_os("TOKENLEDGER_ZCODE_REAL_DB")
            .map(PathBuf::from)
            .expect("set TOKENLEDGER_ZCODE_REAL_DB explicitly");
        let mut logs = Vec::new();
        let scanned = scan_zcode_db(&db_path, &mut logs);
        assert!(scanned > 0);
        assert_eq!(logs.len(), scanned);
        assert!(logs.iter().all(|record| record.tool == "zcode"));
        let total_input: i64 = logs.iter().map(|record| record.input_tokens).sum();
        let total_cached: i64 = logs.iter().map(|record| record.cached_tokens).sum();
        let total_output: i64 = logs.iter().map(|record| record.output_tokens).sum();
        println!(
            "REAL rows={scanned} net_input={total_input} cached={total_cached} output={total_output}"
        );
        // Net input must be far below cache volume on this cache-heavy source
        // (the inclusive value previously inflated effective tokens ~58x).
        assert!(
            total_input < total_cached / 10,
            "net input {total_input} should be a small fraction of cache volume {total_cached}"
        );
    }
}
