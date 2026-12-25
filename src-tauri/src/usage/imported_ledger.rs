//! 已导入的外部账本用量在本机的副本：文件位置、写入，以及读成合并用的行。
//! 从来源文件导入与清除在 `external_ledger_import`。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::usage::import_store::store_file;
use crate::usage::import_store::write_atomic as write_atomic_named;
use crate::usage::overlay_row::{row_id, tool_for_agent, GatewayRow, RowSource};

pub(super) const STORE_FILE: &str = "external-ledger-usage-v1.jsonl";
pub(super) const META_FILE: &str = "external-ledger-import-v1.json";
/// Previous on-disk names. Read once and renamed so an upgrade keeps an import
/// the user already made.
pub(super) const LEGACY_STORE_FILE: &str = "magpie-usage-v1.jsonl";
pub(super) const LEGACY_META_FILE: &str = "magpie-import-v1.json";

const SYNTHETIC_SESSION_PREFIX: &str = "external-ledger:";
/// Tool name used when an imported call has no agent.
const DEFAULT_TOOL: &str = "external-ledger";

/// One imported call as TokenLedger keeps it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct ImportedCall {
    /// Stable identity of the call, from the source ledger fields.
    pub key: String,
    /// UTC RFC 3339, when the call ended.
    pub t: String,
    pub agent: String,
    pub provider: String,
    pub model: String,
    #[serde(rename = "in")]
    pub input: i64,
    pub out: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub ms: i64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub session: String,
}

fn resolve_store_file(db_path: &Path, current: &str, legacy: &str) -> PathBuf {
    let path = store_file(db_path, current);
    if path.exists() {
        return path;
    }
    let legacy_path = store_file(db_path, legacy);
    if legacy_path.exists() && fs::rename(&legacy_path, &path).is_err() {
        return legacy_path;
    }
    path
}

pub(super) fn store_path(db_path: &Path) -> PathBuf {
    resolve_store_file(db_path, STORE_FILE, LEGACY_STORE_FILE)
}

pub(super) fn meta_path(db_path: &Path) -> PathBuf {
    resolve_store_file(db_path, META_FILE, LEGACY_META_FILE)
}

pub(super) fn write_atomic(path: &Path, body: &[u8]) -> Result<(), String> {
    write_atomic_named(path, body, pick!("导入文件", "the import file"))
}

/// Replaces the imported store with `calls`.
pub(super) fn write_store(db_path: &Path, calls: &[ImportedCall]) -> Result<(), String> {
    let mut body = Vec::new();
    for call in calls {
        serde_json::to_writer(&mut body, call).map_err(|error| error.to_string())?;
        body.push(b'\n');
    }
    write_atomic(&store_file(db_path, STORE_FILE), &body)?;
    let _ = fs::remove_file(store_file(db_path, LEGACY_STORE_FILE));
    Ok(())
}

/// Cache signature of the imported store; `None` when nothing was imported.
pub(crate) fn signature(db_path: &Path) -> Option<String> {
    let metadata = fs::metadata(store_path(db_path)).ok()?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_nanos());
    Some(format!("external-ledger:{}:{modified}", metadata.len()))
}

pub(super) fn call_to_row(
    call: &ImportedCall,
    storage_time: &crate::usage::stats_model::StorageTime<'_>,
) -> Option<GatewayRow> {
    let ts = DateTime::parse_from_rfc3339(&call.t)
        .ok()?
        .with_timezone(&Utc);
    let session = Some(call.session.as_str()).filter(|value| !value.is_empty());
    let agent = Some(call.agent.to_ascii_lowercase()).filter(|value| !value.is_empty());
    Some(GatewayRow {
        id: row_id(&format!("{SYNTHETIC_SESSION_PREFIX}{}", call.key)),
        source: RowSource::ImportedExternalLedger,
        request_id: format!("{SYNTHETIC_SESSION_PREFIX}{}", call.key),
        tool: if agent.is_none() {
            DEFAULT_TOOL.to_string()
        } else {
            tool_for_agent(agent.as_deref())
        },
        model: call.model.clone(),
        provider: call.provider.clone(),
        session_id: session.map_or_else(
            || format!("{SYNTHETIC_SESSION_PREFIX}{}", call.key),
            str::to_string,
        ),
        real_session: session.is_some(),
        timestamp: storage_time(ts),
        start_timestamp: storage_time(ts - chrono::Duration::milliseconds(call.ms)),
        input_tokens: call.input,
        output_tokens: call.out,
        cached_tokens: call.cache_read.saturating_add(call.cache_write),
        cache_write_tokens: call.cache_write,
        cache_write_known: None,
        machine_id: None,
        latency_ms: call.ms,
        context: None,
    })
}

/// Imported rows as overlay rows; empty when nothing was imported. A store
/// that exists but can't be read is an error, never a silent pure-scan view.
pub(super) fn read_rows(db_path: &Path) -> Result<Vec<GatewayRow>, String> {
    let path = store_path(db_path);
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(msg!(
                "读取已导入的外部账本用量失败：{error}",
                "Could not read the usage imported from the external ledger: {error}"
            ))
        }
    };
    let mut rows = Vec::new();
    for line in text.lines().filter(|line| !line.trim().is_empty()) {
        let call: ImportedCall = serde_json::from_str(line).map_err(|_| {
            msg!(
                "已导入的外部账本用量文件已损坏，请重新导入。",
                "The usage file imported from the external ledger is damaged. Import it again."
            )
        })?;
        let row = call_to_row(&call, &crate::usage::stats_model::local_storage_time).ok_or_else(
            || {
                msg!(
                    "已导入的外部账本用量文件已损坏，请重新导入。",
                    "The usage file imported from the external ledger is damaged. Import it again."
                )
            },
        )?;
        rows.push(row);
    }
    Ok(rows)
}
