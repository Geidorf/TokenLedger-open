//! One-click import of the external ledger's local usage file
//! (dashboard-stats-v2 §2.5).
//!
//! The external ledger appends one JSON line per call it serves to
//! `usage.jsonl` in its config folder, and moves older lines into numbered
//! parts under `usage-archive/`; all of them are read. The user can import that file once, and
//! again whenever they like: TokenLedger reads it read-only, keeps the counted
//! fields of each call in its own `imports/external-ledger-usage-v1.jsonl`
//! beside the database, and merges those rows into stats through the gateway
//! overlay, tagged as an imported external-ledger source, so a call an agent
//! also logged locally is counted once. The source files are never written, and
//! no other source file is opened here: not providers, logins, settings or backups.
//!
//! What is kept of a call is what stats need: time, agent, provider id, model,
//! the four token counts, latency and session id. Hosts, key names and
//! fingerprints, accounts, errors, request ids and bodies are dropped on read.

use std::collections::BTreeSet;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Utc};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::usage::gateway_overlay;
use crate::usage::import_store::store_file;
use crate::usage::imported_ledger::{
    meta_path, read_rows, signature, write_atomic, write_store, ImportedCall, LEGACY_META_FILE,
    LEGACY_STORE_FILE, META_FILE, STORE_FILE,
};
use crate::usage::overlay_row::{GatewayRow, RowSource};
use crate::{cache, db};

const SOURCE_FILE: &str = "usage.jsonl";
/// A line longer than this is not a usage record (bodies are never in it).
const MAX_LINE_BYTES: usize = 256 * 1024;
/// Non-empty lines read in one import; past this it is refused rather
/// than imported in part, so a runaway file can't exhaust memory.
const MAX_LINES: usize = 2_000_000;

/// The source ledger's config folder, resolved the same way the peer sync
/// protocol finds it. A portable install that keeps its folder beside the
/// binary is not found here.
fn external_ledger_config_dir() -> Option<PathBuf> {
    crate::peer_wire::resolve_config_dir(None)
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ParseCounts {
    pub lines: usize,
    pub imported: usize,
    pub invalid: usize,
    pub zero_tokens: usize,
    pub rejected: usize,
    pub other_computer: usize,
    pub repeated: usize,
}

enum Parsed {
    Call(ImportedCall),
    Invalid,
    ZeroTokens,
    Rejected,
    OtherComputer,
}

fn parse_line(line: &str) -> Parsed {
    let Ok(record) = serde_json::from_str::<crate::peer_wire::WireRecord>(line) else {
        return Parsed::Invalid;
    };
    let Some(at) = record.ended_at() else {
        return Parsed::Invalid;
    };
    if record.has_negative_tokens() {
        return Parsed::Invalid;
    }
    // A call brought here by the source ledger's own sync was made on another computer;
    // that computer's TokenLedger counts it.
    if !record.computer.trim().is_empty() {
        return Parsed::OtherComputer;
    }
    // Refused locally before any vendor was asked (the source ledger's rejection rule).
    if record.is_rejected() {
        return Parsed::Rejected;
    }
    if record.has_no_tokens() {
        return Parsed::ZeroTokens;
    }
    let t = at.with_timezone(&Utc).to_rfc3339();
    let model = record.model_name();
    let identity = record.identity(&t, &model);
    Parsed::Call(ImportedCall {
        key: crate::stable_hash::fnv1a_hex(&identity),
        t,
        agent: record.agent.trim().to_string(),
        provider: record.provider.trim().to_string(),
        model,
        input: record.input,
        out: record.out,
        cache_read: record.cache_read,
        cache_write: record.cache_write,
        ms: record.ms.max(0),
        session: record.session.trim().to_string(),
    })
}

/// Reads one line into `buffer`, keeping at most `MAX_LINE_BYTES + 1` of its
/// bytes and skipping the rest, so an unterminated or huge line can't grow
/// the buffer without bound. Returns the bytes consumed; 0 at the end.
fn read_line_capped(reader: &mut impl BufRead, buffer: &mut Vec<u8>) -> std::io::Result<usize> {
    let mut consumed = 0;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Ok(consumed);
        }
        let (count, complete) = match available.iter().position(|byte| *byte == b'\n') {
            Some(index) => (index + 1, true),
            None => (available.len(), false),
        };
        let room = (MAX_LINE_BYTES + 1).saturating_sub(buffer.len());
        buffer.extend_from_slice(&available[..count.min(room)]);
        reader.consume(count);
        consumed += count;
        if complete {
            return Ok(consumed);
        }
    }
}

fn read_error(error: std::io::Error) -> String {
    msg!(
        "读取外部账本用量文件失败：{error}",
        "Could not read the external ledger’s usage file: {error}"
    )
}

/// Opens an archived part. The plain file may have been packed since it was
/// listed, in which case its packed copy is there.
fn open_part(path: &Path) -> std::io::Result<Box<dyn Read>> {
    let packed = |path: &Path| -> std::io::Result<Box<dyn Read>> {
        Ok(Box::new(GzDecoder::new(fs::File::open(path)?)))
    };
    if path.extension().is_some_and(|extension| extension == "gz") {
        return packed(path);
    }
    match fs::File::open(path) {
        Ok(file) => Ok(Box::new(file)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            packed(&path.with_extension("jsonl.gz"))
        }
        Err(error) => Err(error),
    }
}

#[derive(Default)]
struct UsageReader {
    counts: ParseCounts,
    calls: Vec<ImportedCall>,
    seen: BTreeSet<String>,
}

impl UsageReader {
    /// A line that doesn't parse is counted and skipped, as the source ledger
    /// itself does.
    fn read(&mut self, source: impl Read) -> Result<(), String> {
        let mut reader = BufReader::new(source);
        let mut buffer = Vec::new();
        loop {
            buffer.clear();
            if read_line_capped(&mut reader, &mut buffer).map_err(read_error)? == 0 {
                return Ok(());
            }
            let line = String::from_utf8_lossy(&buffer);
            let line = line.trim().trim_start_matches('\u{feff}');
            if line.is_empty() {
                continue;
            }
            self.counts.lines += 1;
            if self.counts.lines > MAX_LINES {
                return Err(msg!(
                    "用量文件超过 {MAX_LINES} 行，已停止导入；请先清理旧记录。",
                    "The usage file has more than {MAX_LINES} lines, so the import was stopped. Clean up old records first."
                ));
            }
            if line.len() > MAX_LINE_BYTES {
                self.counts.invalid += 1;
                continue;
            }
            match parse_line(line) {
                Parsed::Call(call) => {
                    if self.seen.insert(call.key.clone()) {
                        self.counts.imported += 1;
                        self.calls.push(call);
                    } else {
                        self.counts.repeated += 1;
                    }
                }
                Parsed::Invalid => self.counts.invalid += 1,
                Parsed::ZeroTokens => self.counts.zero_tokens += 1,
                Parsed::Rejected => self.counts.rejected += 1,
                Parsed::OtherComputer => self.counts.other_computer += 1,
            }
        }
    }
}

/// Reads the source `usage.jsonl` and the older parts beside it. A part that
/// can't be read fails the import, so an earlier import is never replaced by
/// one with less in it.
fn parse_usage(path: &Path) -> Result<(Vec<ImportedCall>, ParseCounts), String> {
    // Opened before the parts are listed: lines moved in between are then in
    // both, and counted once by their key, rather than in neither.
    let current = fs::File::open(path).map_err(read_error)?;
    let mut usage = UsageReader::default();
    for part in crate::peer_wire::usage_archive_parts(path).map_err(read_error)? {
        usage.read(open_part(&part).map_err(read_error)?)?;
    }
    usage.read(current)?;
    let UsageReader {
        counts, mut calls, ..
    } = usage;
    calls.sort_by(|a, b| a.t.cmp(&b.t).then_with(|| a.key.cmp(&b.key)));
    Ok((calls, counts))
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportMeta {
    pub imported_at: String,
    pub counts: ParseCounts,
    pub earliest: Option<String>,
    pub latest: Option<String>,
    /// Imported calls that TokenLedger's own gateway had already recorded.
    pub duplicate_of_gateway: usize,
    /// Scanned rows (agents' own logs) the imported calls replace.
    pub matched_scans: usize,
    /// Imported calls left out because more than one scanned row fit.
    pub held: usize,
    #[serde(default)]
    pub source_len: Option<u64>,
    #[serde(default)]
    pub source_mtime_ms: Option<u128>,
}

fn source_stamp(source: &Path) -> (Option<u64>, Option<u128>) {
    let Ok(meta) = fs::metadata(source) else {
        return (None, None);
    };
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis());
    (Some(meta.len()), mtime_ms)
}

pub(super) fn read_meta(db_path: &Path) -> Option<ImportMeta> {
    fs::read(meta_path(db_path))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
}

/// How the imported rows merge with what is already counted, for the report.
fn merge_report(db_path: &Path) -> Result<(usize, usize, usize), String> {
    let imported = read_rows(db_path)?;
    let Some(signature) = gateway_overlay::ledger_signature(db_path) else {
        return Ok((0, 0, 0));
    };
    let merged = gateway_overlay::gateway_rows_cached(db_path, &signature)?;
    let kept: BTreeSet<i64> = merged
        .iter()
        .filter(|row| row.source == RowSource::ImportedExternalLedger)
        .map(|row| row.id)
        .collect();
    let duplicate_of_gateway = imported.len().saturating_sub(kept.len());
    let imported_only: Vec<GatewayRow> = merged
        .iter()
        .filter(|row| row.source == RowSource::ImportedExternalLedger)
        .cloned()
        .collect();
    let conn = db::get_connection(db_path).map_err(|error| error.to_string())?;
    let scans = gateway_overlay::scan_candidates(&conn, &imported_only)
        .map_err(|error| error.to_string())?;
    let resolution = gateway_overlay::resolve_overlay(
        &imported_only,
        &scans,
        gateway_overlay::DEDUPE_WINDOW_SECS,
    );
    Ok((
        duplicate_of_gateway,
        resolution.superseded.len(),
        resolution.held.len(),
    ))
}

/// Reads `source` (an external gateway `usage.jsonl`) into the imported store,
/// replacing any earlier import, and reports how it merges.
pub(crate) fn import_from(db_path: &Path, source: &Path) -> Result<ImportMeta, String> {
    let (source_len, source_mtime_ms) = source_stamp(source);
    let (calls, counts) = parse_usage(source)?;
    write_store(db_path, &calls)?;
    let (duplicate_of_gateway, matched_scans, held) = merge_report(db_path)?;
    let meta = ImportMeta {
        imported_at: Utc::now().to_rfc3339(),
        earliest: calls.first().map(|call| call.t.clone()),
        latest: calls.last().map(|call| call.t.clone()),
        counts,
        duplicate_of_gateway,
        matched_scans,
        held,
        source_len,
        source_mtime_ms,
    };
    let body = serde_json::to_vec_pretty(&meta).map_err(|error| error.to_string())?;
    write_atomic(&store_file(db_path, META_FILE), &body)?;
    let _ = fs::remove_file(store_file(db_path, LEGACY_META_FILE));
    Ok(meta)
}

/// Removes the imported store; the source ledger file is untouched.
pub(crate) fn clear(db_path: &Path) -> Result<(), String> {
    let _snapshot_writer = crate::query_snapshot::writer(db_path);
    if let Some(dir) = db_path.parent() {
        crate::query_snapshot::invalidate(dir)?;
    }
    for path in [
        store_file(db_path, STORE_FILE),
        store_file(db_path, META_FILE),
        store_file(db_path, LEGACY_STORE_FILE),
        store_file(db_path, LEGACY_META_FILE),
    ] {
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(msg!(
                    "删除已导入的外部账本用量失败：{error}",
                    "Could not delete the usage imported from the external ledger: {error}"
                ))
            }
        }
    }
    Ok(())
}

fn status_value(db_path: &Path, source_dir: Option<&Path>) -> Value {
    let source = source_dir.map(|dir| dir.join(SOURCE_FILE));
    let source_meta = source.as_ref().and_then(|path| fs::metadata(path).ok());
    let source_modified = source_meta
        .as_ref()
        .and_then(|meta| meta.modified().ok())
        .map(|time| DateTime::<Utc>::from(time).to_rfc3339());
    json!({
        "sourceFound": source_dir.is_some_and(Path::is_dir),
        "usageFound": source_meta.as_ref().is_some_and(fs::Metadata::is_file),
        "usageBytes": source_meta.as_ref().map(fs::Metadata::len),
        "usageModifiedAt": source_modified,
        "imported": signature(db_path).is_some(),
        "lastImport": read_meta(db_path),
    })
}

pub(crate) fn emit_stats_updated(app_handle: &tauri::AppHandle) {
    use tauri::Emitter;
    let _ = app_handle.emit("stats-updated", json!({ "source": "backend" }));
}

/// Whether the source usage file is present here, and the last import.
#[tauri::command]
pub async fn external_ledger_import_status(
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let db_path = app.db_path();
        Ok(status_value(
            &db_path,
            external_ledger_config_dir().as_deref(),
        ))
    })
    .await
    .map_err(|error| format!("external_ledger_import_status task panicked: {error}"))?
}

/// Imports (or re-imports) the source `usage.jsonl`.
#[tauri::command]
pub async fn external_ledger_import_run(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<Value, String> {
    let app = state.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let db_path = app.db_path();
        db::init_db(&db_path).map_err(|error| error.to_string())?;
        let dir = external_ledger_config_dir().ok_or_else(|| msg!(
            "找不到用户主目录。",
            "Could not find your home folder."
        ))?;
        let source = dir.join(SOURCE_FILE);
        if !source.is_file() {
            return Err(msg!(
                "没有找到外部账本的用量文件，请先在这台电脑上使用外部账本。",
                "No usage file from an external ledger was found. Use the external ledger on this computer first."
            ));
        }
        let meta = import_from(&db_path, &source)?;
        cache::invalidate_all(&db_path);
        serde_json::to_value(meta).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("external_ledger_import_run task panicked: {error}"))??;
    emit_stats_updated(&app_handle);
    Ok(result)
}

/// Removes imported external-ledger usage from TokenLedger.
#[tauri::command]
pub async fn external_ledger_import_clear(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<(), String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let db_path = app.db_path();
        clear(&db_path)?;
        cache::invalidate_all(&db_path);
        crate::usage::refresh_query_snapshot(&app);
        Ok::<(), String>(())
    })
    .await
    .map_err(|error| format!("external_ledger_import_clear task panicked: {error}"))??;
    emit_stats_updated(&app_handle);
    Ok(())
}

#[cfg(test)]
#[path = "external_ledger_import_tests.rs"]
mod tests;
