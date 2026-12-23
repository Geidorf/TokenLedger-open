//! Merges the local gateway ledger into local stats (dashboard-stats-v2 §2.5).
//!
//! Scanned rows are never modified. When the ledger exists, a stats connection
//! gets a TEMP view named `token_logs`: SQLite resolves unqualified names in
//! `temp` before `main`, so every read-only stats query on that connection sees
//! "scanned rows not superseded by the gateway" ∪ "counted gateway rows"
//! without changing its SQL. Writers must never use such a connection.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, NaiveDateTime, Utc};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection};

use crate::gateway::{accounting, ContextSize, LedgerRecord};
use crate::{db, poisoned_lock};

/// Slack around a gateway request's `[ts − latencyMs, ts]` span: the imported ledger's 2 s
/// end-time match plus up to 1 s of second truncation on each side, plus 1 s.
pub(crate) const DEDUPE_WINDOW_SECS: i64 = 5;
const LEDGER_FILES: [&str; 2] = ["usage-v1.jsonl.1", "usage-v1.jsonl"];
pub(super) const SYNTHETIC_SESSION_PREFIX: &str = "gateway:";

/// Where a merged row came from: TokenLedger's own gateway, or the external
/// ledger `usage.jsonl` imported by the user (`external_ledger_import`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum RowSource {
    #[default]
    Gateway,
    ImportedExternalLedger,
    /// Another computer's call, shared by the peer on WebDAV (`peer_shared`).
    SharedPeer,
}

impl RowSource {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Gateway => "gateway",
            Self::ImportedExternalLedger => "imported-external-ledger",
            Self::SharedPeer => "shared-peer",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct GatewayRow {
    pub id: i64,
    pub source: RowSource,
    pub request_id: String,
    pub tool: String,
    pub model: String,
    pub provider: String,
    pub session_id: String,
    pub real_session: bool,
    /// When the request was recorded (its end), in storage time.
    pub timestamp: String,
    /// `ts − latencyMs`, in storage time.
    pub start_timestamp: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cached_tokens: i64,
    pub cache_write_tokens: i64,
    /// Machine the row is counted under; `None` is this computer.
    pub machine_id: Option<String>,
    /// Request duration in milliseconds as the gateway measured it; 0 when unknown.
    pub latency_ms: i64,
    /// Prompt composition sizes; only gateway rows recorded after it existed carry one.
    pub context: Option<ContextSize>,
}

#[derive(Clone, Debug)]
pub(crate) struct ScanCandidate {
    pub id: i64,
    pub tool: String,
    pub session_id: String,
    pub timestamp: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cached_tokens: i64,
}

pub(super) fn is_synthetic_session(session_id: &str) -> bool {
    session_id.starts_with(SYNTHETIC_SESSION_PREFIX)
}

pub(crate) fn tool_for_agent(agent: Option<&str>) -> String {
    match agent.map(str::trim).filter(|value| !value.is_empty()) {
        None => "gateway".to_string(),
        Some("claude-code") => "claude".to_string(),
        Some("gemini-cli") => "gemini".to_string(),
        Some(other) => other.to_string(),
    }
}

fn model_for(record: &LedgerRecord) -> String {
    model_name_for(&record.upstream_model, &record.requested_model)
}

/// The model a gateway call is priced and counted under: the upstream model,
/// else the requested `provider/model` without its provider.
pub(crate) fn model_name_for(upstream_model: &str, requested_model: &str) -> String {
    let upstream = upstream_model.trim();
    if !upstream.is_empty() {
        return upstream.to_string();
    }
    let requested = requested_model.trim();
    requested
        .split_once('/')
        .map_or(requested, |(_, model)| model)
        .to_string()
}

/// Stable negative id so gateway rows never collide with scanned row ids and
/// detail cursors stay valid across reloads (FNV-1a of the request id).
pub(super) fn row_id(request_id: &str) -> i64 {
    let hash = crate::stable_hash::fnv1a(request_id.as_bytes());
    -((hash & 0x3fff_ffff_ffff_ffff) as i64) - 1
}

fn to_i64(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

/// Maps one ledger line to a stats row; `None` when it is not counted
/// (zero tokens) or its timestamp cannot be read.
pub(super) fn map_record(
    record: &LedgerRecord,
    storage_time: &crate::usage::stats_model::StorageTime<'_>,
) -> Option<GatewayRow> {
    let tokens = [
        record.input,
        record.output,
        record.cache_read,
        record.cache_write,
    ];
    if tokens.iter().all(|value| *value == 0) {
        return None;
    }
    let ts = DateTime::parse_from_rfc3339(record.ts.trim())
        .ok()?
        .with_timezone(&Utc);
    let session = record
        .session
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    Some(GatewayRow {
        id: row_id(&accounting_id(record)),
        source: RowSource::Gateway,
        request_id: record.request_id.clone(),
        tool: tool_for_agent(record.agent.as_deref()),
        model: model_for(record),
        provider: record.provider.clone(),
        session_id: session.map_or_else(
            || format!("{SYNTHETIC_SESSION_PREFIX}{}", record.request_id),
            str::to_string,
        ),
        real_session: session.is_some(),
        timestamp: storage_time(ts),
        start_timestamp: storage_time(
            ts - chrono::Duration::milliseconds(to_i64(record.latency_ms)),
        ),
        input_tokens: to_i64(record.input),
        output_tokens: to_i64(record.output),
        cached_tokens: to_i64(record.cache_read.saturating_add(record.cache_write)),
        cache_write_tokens: to_i64(record.cache_write),
        machine_id: None,
        latency_ms: to_i64(record.latency_ms),
        context: record.context,
    })
}

fn parse_storage(value: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S").ok()
}

/// `[start, end]` of a gateway request; a start after the end is clamped.
fn span_of(row: &GatewayRow) -> Option<(NaiveDateTime, NaiveDateTime)> {
    let end = parse_storage(&row.timestamp)?;
    let start = parse_storage(&row.start_timestamp).map_or(end, |start| start.min(end));
    Some((start, end))
}

/// Rule A (session span) then rule B (one-to-one fingerprint fallback).
pub(super) fn superseded_scan_ids(
    gateway: &[GatewayRow],
    scans: &[ScanCandidate],
    window_secs: i64,
) -> BTreeSet<i64> {
    resolve_overlay(gateway, scans, window_secs).superseded
}

/// Outcome of merging gateway-like rows with scanned rows.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct OverlayResolution {
    /// Scanned rows replaced by a gateway or imported row.
    pub superseded: BTreeSet<i64>,
    /// Imported rows left out because rule B found more than one equally
    /// fitting scan: their scanned twins stay counted instead, so the totals
    /// are unchanged and nothing is merged on a guess.
    pub held: BTreeSet<i64>,
}

/// Rule A then rule B, as `superseded_scan_ids`; imported external-ledger rows are
/// never matched by rule B when more than one candidate fits.
pub(crate) fn resolve_overlay(
    gateway: &[GatewayRow],
    scans: &[ScanCandidate],
    window_secs: i64,
) -> OverlayResolution {
    let window = chrono::Duration::seconds(window_secs);
    let mut superseded = BTreeSet::new();
    let mut held = BTreeSet::new();

    let mut spans: HashMap<(&str, &str), (NaiveDateTime, NaiveDateTime)> = HashMap::new();
    for row in gateway.iter().filter(|row| row.real_session) {
        let Some((start, end)) = span_of(row) else {
            continue;
        };
        spans
            .entry((row.tool.as_str(), row.session_id.as_str()))
            .and_modify(|(first, last)| {
                *first = (*first).min(start);
                *last = (*last).max(end);
            })
            .or_insert((start, end));
    }
    let mut anchored: BTreeSet<(&str, &str)> = BTreeSet::new();
    for scan in scans {
        let key = (scan.tool.as_str(), scan.session_id.as_str());
        let (Some((first, last)), Some(ts)) = (spans.get(&key), parse_storage(&scan.timestamp))
        else {
            continue;
        };
        if ts >= *first - window && ts <= *last + window {
            superseded.insert(scan.id);
            anchored.insert(key);
        }
    }

    // Another computer's rows never stand for a call scanned here.
    let mut fallback: Vec<&GatewayRow> = gateway
        .iter()
        .filter(|row| row.source != RowSource::SharedPeer)
        .filter(|row| {
            !row.real_session || !anchored.contains(&(row.tool.as_str(), row.session_id.as_str()))
        })
        .collect();
    fallback.sort_by(|a, b| {
        a.timestamp
            .cmp(&b.timestamp)
            .then_with(|| a.request_id.as_bytes().cmp(b.request_id.as_bytes()))
    });
    // Parse each remaining scan once and index only equal tool/token fingerprints.
    // The time range retains the inclusive window and (distance, id) tie-break;
    // removing a consumed entry preserves rule B's one-to-one accounting.
    type Fingerprint<'a> = (&'a str, i64, i64, i64);
    let mut candidates: HashMap<Fingerprint<'_>, BTreeSet<(NaiveDateTime, i64)>> = HashMap::new();
    for scan in scans.iter().filter(|scan| !superseded.contains(&scan.id)) {
        let Some(at) = parse_storage(&scan.timestamp) else {
            continue;
        };
        candidates
            .entry((
                scan.tool.as_str(),
                scan.input_tokens,
                scan.output_tokens,
                scan.cached_tokens,
            ))
            .or_default()
            .insert((at, scan.id));
    }
    for row in fallback {
        let Some((start, end)) = span_of(row) else {
            continue;
        };
        let Some(matching) = candidates.get_mut(&(
            row.tool.as_str(),
            row.input_tokens,
            row.output_tokens,
            row.cached_tokens,
        )) else {
            continue;
        };
        let (first, last) = (start - window, end + window);
        if first > last {
            continue;
        }
        let fitting = matching
            .range((first, i64::MIN)..=(last, i64::MAX))
            .filter(|(_, id)| !superseded.contains(id))
            .map(|&(at, id)| {
                let delta = if at < start {
                    (start - at).num_seconds()
                } else if at > end {
                    (at - end).num_seconds()
                } else {
                    0
                };
                (delta, id, at)
            })
            .filter(|(delta, _, _)| *delta <= window_secs)
            .collect::<Vec<_>>();
        if row.source == RowSource::ImportedExternalLedger && fitting.len() > 1 {
            held.insert(row.id);
            continue;
        }
        if let Some(&(_, id, at)) = fitting.iter().min() {
            superseded.insert(id);
            matching.remove(&(at, id));
        }
    }
    OverlayResolution { superseded, held }
}

pub(crate) fn gateway_dir(db_path: &Path) -> PathBuf {
    db_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("gateway")
}

fn ledger_paths(db_path: &Path) -> Vec<PathBuf> {
    let dir = gateway_dir(db_path);
    LEDGER_FILES.iter().map(|name| dir.join(name)).collect()
}

/// Presence is detected without inventing an accounting database for scan-only installs.
pub(crate) fn accounting_present(db_path: &Path) -> bool {
    let present = |path: &Path| {
        fs::symlink_metadata(path).map_or_else(
            |error| error.kind() != std::io::ErrorKind::NotFound,
            |_| true,
        )
    };
    let dir = gateway_dir(db_path);
    present(&dir.join(accounting::FILE))
        || present(&dir.join("cloud-sync-v1.json"))
        || ledger_paths(db_path).iter().any(|path| present(path))
}

pub(crate) fn accounting_coverage(db_path: &Path) -> Result<Option<accounting::Coverage>, String> {
    if !accounting_present(db_path) {
        return Ok(None);
    }
    accounting::initialize(&gateway_dir(db_path)).map(Some)
}

/// Permanent accounting revision invalidates stats caches even after diagnostic rotation.
/// An unreadable source retains presence; consumers must return Err, not pure-scan fallback.
/// An imported external ledger (`external_ledger_import`) joins the signature, so importing,
/// re-importing or removing it invalidates the same caches.
fn local_signature(db_path: &Path) -> Option<String> {
    let accounting =
        accounting_present(db_path).then(|| match accounting::horizon(&gateway_dir(db_path)) {
            Ok((coverage, through)) => format!("accounting:{}:{through}", coverage.revision),
            Err(_) => "accounting:unreadable".to_string(),
        });
    match (
        accounting,
        crate::usage::external_ledger_import::signature(db_path),
    ) {
        (Some(accounting), Some(imported)) => Some(format!("{accounting}|{imported}")),
        (accounting, imported) => accounting.or(imported),
    }
}

/// `local_signature` joined by the shared usage of other computers
/// (`peer_shared`), so pulling or clearing it invalidates the same caches.
pub(crate) fn ledger_signature(db_path: &Path) -> Option<String> {
    match (
        local_signature(db_path),
        crate::usage::peer_shared::signature(db_path),
    ) {
        (Some(local), Some(shared)) => Some(format!("{local}|{shared}")),
        (local, shared) => local.or(shared),
    }
}

pub(crate) fn accounting_id(record: &LedgerRecord) -> String {
    accounting::accounting_id(record)
}

/// TokenLedger's own gateway rows, then the imported external-ledger rows that are not
/// the same request seen by both gateways (a TokenLedger gateway row wins,
/// matched by the same rules A and B as a scanned row).
fn read_local_rows(db_path: &Path) -> Result<Vec<GatewayRow>, String> {
    let mut rows = if accounting_present(db_path) {
        read_gateway_rows(db_path)?
    } else {
        Vec::new()
    };
    merge_imported_rows(db_path, &mut rows)?;
    Ok(rows)
}

fn merge_imported_rows(db_path: &Path, rows: &mut Vec<GatewayRow>) -> Result<(), String> {
    let imported = crate::usage::external_ledger_import::read_rows(db_path)?;
    if imported.is_empty() {
        return Ok(());
    }
    let as_scans: Vec<ScanCandidate> = imported
        .iter()
        .map(|row| ScanCandidate {
            id: row.id,
            tool: row.tool.clone(),
            session_id: row.session_id.clone(),
            timestamp: row.timestamp.clone(),
            input_tokens: row.input_tokens,
            output_tokens: row.output_tokens,
            cached_tokens: row.cached_tokens,
        })
        .collect();
    let duplicates = superseded_scan_ids(rows, &as_scans, DEDUPE_WINDOW_SECS);
    rows.extend(
        imported
            .into_iter()
            .filter(|row| !duplicates.contains(&row.id)),
    );
    Ok(())
}

/// This computer's rows, then other computers' shared rows: those are
/// different calls by definition, so nothing is deduplicated against them.
fn read_merged_rows(db_path: &Path) -> Result<Vec<GatewayRow>, String> {
    let mut rows = read_local_rows(db_path)?;
    rows.extend(crate::usage::peer_shared::read_rows(db_path)?);
    Ok(rows)
}

fn read_gateway_rows(db_path: &Path) -> Result<Vec<GatewayRow>, String> {
    let dir = gateway_dir(db_path);
    let (_, through) = accounting::horizon(&dir)?;
    gather_gateway_rows(through, |after| accounting::read_page(&dir, after, through))
}

fn gather_gateway_rows(
    through: i64,
    mut read_page: impl FnMut(i64) -> Result<Vec<(i64, LedgerRecord)>, String>,
) -> Result<Vec<GatewayRow>, String> {
    let mut after = 0;
    let mut rows = Vec::new();
    while after < through {
        let page = read_page(after)?;
        if page.is_empty() {
            break;
        }
        after = page.last().expect("nonempty page").0;
        for (_, record) in page {
            let row = map_record(&record, &crate::usage::local_storage_time)
                .ok_or_else(|| "网关持久账本包含无法安全统计的记录。".to_string())?;
            rows.push(row);
        }
    }
    Ok(rows)
}

type CachedRows = (String, Arc<Vec<GatewayRow>>);
static ROWS_CACHE: Mutex<Option<(PathBuf, CachedRows)>> = Mutex::new(None);

pub(crate) fn gateway_rows_cached(
    db_path: &Path,
    signature: &str,
) -> Result<Arc<Vec<GatewayRow>>, String> {
    let mut cache = poisoned_lock::lock(&ROWS_CACHE);
    if let Some((path, (cached_signature, rows))) = cache.as_ref() {
        if path == db_path && cached_signature == signature {
            return Ok(rows.clone());
        }
    }
    let rows = Arc::new(read_merged_rows(db_path)?);
    *cache = Some((db_path.to_path_buf(), (signature.to_string(), rows.clone())));
    Ok(rows)
}

pub(crate) fn scan_candidates(
    conn: &Connection,
    gateway: &[GatewayRow],
) -> rusqlite::Result<Vec<ScanCandidate>> {
    scan_candidates_for_machine(conn, gateway, None)
}

/// 上传去重只使用当前设备的扫描行；统计入口不传机器，保留本机全量行为。
pub(crate) fn scan_candidates_for_machine(
    conn: &Connection,
    gateway: &[GatewayRow],
    machine_id: Option<&str>,
) -> rusqlite::Result<Vec<ScanCandidate>> {
    let local = || {
        gateway
            .iter()
            .filter(|row| row.source != RowSource::SharedPeer)
    };
    let spans: Vec<(NaiveDateTime, NaiveDateTime)> = local().filter_map(span_of).collect();
    let (Some(first), Some(last)) = (
        spans.iter().map(|span| span.0).min(),
        spans.iter().map(|span| span.1).max(),
    ) else {
        return Ok(Vec::new());
    };
    let window = chrono::Duration::seconds(DEDUPE_WINDOW_SECS);
    let tools: BTreeSet<&str> = local().map(|row| row.tool.as_str()).collect();
    let mut sql = "SELECT id, tool, session_id, timestamp, input_tokens, output_tokens, \
                   COALESCE(cached_tokens, 0) FROM main.token_logs \
                   WHERE timestamp >= ? AND timestamp <= ? AND tool IN ("
        .to_string();
    sql.push_str(&vec!["?"; tools.len()].join(", "));
    sql.push(')');
    if machine_id.is_some() {
        sql.push_str(" AND coalesce(nullif(machine_id, ''), ?) = ?");
    }
    let mut values = vec![
        SqlValue::Text(crate::usage::storage_timestamp(first - window)),
        SqlValue::Text(crate::usage::storage_timestamp(last + window)),
    ];
    values.extend(tools.iter().map(|tool| SqlValue::Text((*tool).to_string())));
    if let Some(machine_id) = machine_id {
        values.push(SqlValue::Text(machine_id.to_string()));
        values.push(SqlValue::Text(machine_id.to_string()));
    }
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(values.iter()), |row| {
        Ok(ScanCandidate {
            id: row.get(0)?,
            tool: row.get(1)?,
            session_id: row.get(2)?,
            timestamp: row.get(3)?,
            input_tokens: row.get(4)?,
            output_tokens: row.get(5)?,
            cached_tokens: row.get(6)?,
        })
    })?;
    rows.collect()
}

pub(crate) fn install_overlay(conn: &Connection, gateway: &[GatewayRow]) -> rusqlite::Result<()> {
    install_overlay_for_machine(conn, gateway, None)
}

fn install_overlay_for_machine(
    conn: &Connection,
    gateway: &[GatewayRow],
    machine: Option<&str>,
) -> rusqlite::Result<()> {
    let machine_id = machine.map(str::to_string).unwrap_or_else(|| {
        crate::device_identity::for_connection(conn)
            .unwrap_or_else(|_| crate::device_identity::UNKNOWN_MACHINE.to_string())
    });
    install_overlay_with_identity(conn, gateway, machine, &machine_id)
}

fn install_overlay_with_identity(
    conn: &Connection,
    gateway: &[GatewayRow],
    machine: Option<&str>,
    machine_id: &str,
) -> rusqlite::Result<()> {
    let OverlayResolution { superseded, held } = resolve_overlay(
        gateway,
        &scan_candidates_for_machine(conn, gateway, machine)?,
        DEDUPE_WINDOW_SECS,
    );
    conn.execute_batch(
        "CREATE TEMP TABLE gw_rows (
             id INTEGER PRIMARY KEY, tool TEXT NOT NULL, model TEXT NOT NULL,
             input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
             cached_tokens INTEGER NOT NULL, cache_write_tokens INTEGER NOT NULL,
             timestamp TEXT NOT NULL, session_id TEXT NOT NULL, cost_usd REAL,
             machine_id TEXT NOT NULL, provider TEXT NOT NULL, source TEXT NOT NULL,
             latency_ms INTEGER NOT NULL, context TEXT);
         CREATE TEMP TABLE gw_superseded (id INTEGER PRIMARY KEY);
         CREATE TEMP VIEW token_logs AS
             SELECT id, tool, model, input_tokens, output_tokens, cached_tokens,
                    cache_write_tokens, timestamp, session_id, cost_usd, machine_id, cache_write_known, usage_provenance
               FROM main.token_logs
              WHERE id NOT IN (SELECT id FROM temp.gw_superseded)
             UNION ALL
             SELECT id, tool, model, input_tokens, output_tokens, cached_tokens,
                    cache_write_tokens, timestamp, session_id, cost_usd, machine_id, NULL AS cache_write_known, 'reported' AS usage_provenance
               FROM temp.gw_rows;",
    )?;
    let mut insert_row = conn.prepare(
        "INSERT OR IGNORE INTO temp.gw_rows VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11, ?12, ?13, ?14)",
    )?;
    for row in gateway.iter().filter(|row| !held.contains(&row.id)) {
        insert_row.execute(params![
            row.id,
            row.tool,
            row.model,
            row.input_tokens,
            row.output_tokens,
            row.cached_tokens,
            row.cache_write_tokens,
            row.timestamp,
            row.session_id,
            row.machine_id.as_deref().unwrap_or(machine_id),
            row.provider,
            row.source.as_str(),
            row.latency_ms,
            row.context
                .as_ref()
                .and_then(|context| serde_json::to_string(context).ok()),
        ])?;
    }
    let mut insert_superseded = conn.prepare("INSERT INTO temp.gw_superseded VALUES (?1)")?;
    for id in superseded {
        insert_superseded.execute(params![id])?;
    }
    Ok(())
}

pub(crate) fn publish_query_snapshot(app: &crate::app_paths::AppContext) -> Result<(), String> {
    let _writer = crate::query_snapshot::writer();
    let captured_at = Utc::now();
    let path = app.existing_db_path();
    let conn = Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|error| error.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    conn.pragma_update(None, "temp_store", "MEMORY")
        .map_err(|error| error.to_string())?;
    let signature = ledger_signature(&path);
    let rows = signature
        .as_ref()
        .map(|signature| gateway_rows_cached(&path, signature))
        .transpose()?;
    crate::query_snapshot::publish(
        app.app_data_dir(),
        &conn,
        signature.is_some(),
        captured_at,
        |conn| {
            if let Some(rows) = rows {
                install_overlay(conn, &rows)?;
            }
            Ok(())
        },
    )
}

/// 数据变了之后重写快照；失败只记日志，读快照的一侧会自己发现它过期。
pub(crate) fn refresh_query_snapshot(app: &crate::app_paths::AppContext) {
    if let Err(error) = publish_query_snapshot(app) {
        log::warn!("query snapshot refresh failed: {error}");
    }
}

pub(super) fn open_query_connection(
    db_path: &Path,
) -> Result<(Connection, crate::query_snapshot::Freshness, bool), String> {
    let dir = db_path.parent().ok_or("统计快照目录不可用。")?;
    let (conn, freshness, gateway) = crate::query_snapshot::open(dir)?;
    if gateway {
        conn.execute_batch(
            "CREATE TEMP VIEW token_logs AS
                SELECT id,tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,
                       timestamp,session_id,cost_usd,machine_id,cache_write_known,usage_provenance
                  FROM main.token_logs WHERE id NOT IN (SELECT id FROM main.gateway_superseded)
                UNION ALL
                SELECT id,tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,
                       timestamp,session_id,cost_usd,machine_id,NULL,'reported' FROM main.gateway_rows;",
        ).map_err(|error| error.to_string())?;
    }
    Ok((conn, freshness, gateway))
}

type QueryBreakdown = (HashMap<i64, String>, HashMap<i64, ContextSize>);

pub(super) fn query_provider_and_context(
    conn: &Connection,
    bounded_rows: Option<&[crate::usage::StatRow]>,
) -> Result<QueryBreakdown, String> {
    let mut stmt;
    let mut rows = if let Some(storage_rows) = bounded_rows {
        // read_local_rows_on orders by stored timestamp DESC, id DESC. Bound
        // decoding before timezone conversion. Include both ends: multiple
        // providers can have requests in the same second.
        let mut gateway = storage_rows.iter().filter(|row| row.id < 0);
        let Some(latest) = gateway.next() else {
            return Ok(QueryBreakdown::default());
        };
        let earliest = gateway.next_back().unwrap_or(latest);
        stmt = conn
            .prepare(
                "SELECT id,provider,context FROM main.gateway_rows
                 WHERE timestamp BETWEEN ?1 AND ?2",
            )
            .map_err(|error| error.to_string())?;
        stmt.query([&earliest.timestamp, &latest.timestamp])
    } else {
        // All history: avoid evaluating a redundant predicate for every row.
        stmt = conn
            .prepare("SELECT id,provider,context FROM main.gateway_rows")
            .map_err(|error| error.to_string())?;
        stmt.query([])
    }
    .map_err(|error| error.to_string())?;
    let mut providers = HashMap::new();
    let mut contexts = HashMap::new();
    while let Some(row) = rows.next().map_err(|error| error.to_string())? {
        let id = row.get(0).map_err(|error| error.to_string())?;
        providers.insert(id, row.get(1).map_err(|error| error.to_string())?);
        let context: Option<String> = row.get(2).map_err(|error| error.to_string())?;
        if let Some(context) = context.and_then(|value| serde_json::from_str(&value).ok()) {
            contexts.insert(id, context);
        }
    }
    Ok((providers, contexts))
}

pub(crate) fn open_stats_connection(db_path: &Path) -> Result<Connection, String> {
    let conn = db::get_connection(db_path).map_err(|error| error.to_string())?;
    if let Some(signature) = ledger_signature(db_path) {
        let rows = gateway_rows_cached(db_path, &signature)?;
        install_overlay(&conn, &rows).map_err(|error| error.to_string())?;
    }
    Ok(conn)
}

pub(crate) fn open_local_stats_connection(
    db_path: &Path,
    machine: &str,
) -> Result<Connection, String> {
    let conn = db::get_connection(db_path).map_err(|error| error.to_string())?;
    if let Some(signature) = ledger_signature(db_path) {
        let rows = gateway_rows_cached(db_path, &signature)?;
        let local: Vec<_> = rows
            .iter()
            .filter(|row| {
                row.machine_id
                    .as_deref()
                    .is_none_or(|id| id.is_empty() || id == machine)
            })
            .cloned()
            .collect();
        install_overlay_for_machine(&conn, &local, Some(machine))
            .map_err(|error| error.to_string())?;
    }
    Ok(conn)
}

/// 每条网关与导入行的供应商（行 id → 供应商 ID），供按账号拆分。读已缓存的网关行，
/// 不另开统计连接；被暂缓的行不在合并视图里，多出的 id 不会匹配到任何统计行。
pub(crate) fn row_providers(
    db_path: &Path,
    signature: &str,
) -> Result<HashMap<i64, String>, String> {
    Ok(providers_from_rows(&gateway_rows_cached(
        db_path, signature,
    )?))
}

pub(super) fn providers_from_rows(rows: &[GatewayRow]) -> HashMap<i64, String> {
    rows.iter()
        .map(|row| (row.id, row.provider.clone()))
        .collect()
}

/// 带 Context 构成的网关行（行 id → 构成），供概览汇总平均构成。读已缓存的网关行；
/// 被暂缓的行不在合并视图里，多出的 id 不会匹配到任何统计行。
pub(crate) fn row_contexts(
    db_path: &Path,
    signature: &str,
) -> Result<HashMap<i64, ContextSize>, String> {
    Ok(contexts_from_rows(&gateway_rows_cached(
        db_path, signature,
    )?))
}

pub(super) fn contexts_from_rows(rows: &[GatewayRow]) -> HashMap<i64, ContextSize> {
    rows.iter()
        .filter_map(|row| row.context.map(|context| (row.id, context)))
        .collect()
}

#[derive(Debug, PartialEq)]
pub(super) struct GatewayDetail {
    pub source: String,
    pub provider: String,
    /// `None` when the gateway did not record a duration.
    pub latency_ms: Option<i64>,
    /// `None` for imported rows and gateway rows recorded without one.
    pub context: Option<ContextSize>,
}

/// Source (`gateway` or the imported-ledger value), provider and duration of a merged
/// row on a connection from `open_stats_connection`.
pub(super) fn gateway_detail(conn: &Connection, id: i64) -> Option<GatewayDetail> {
    if id >= 0 {
        return None;
    }
    conn.query_row(
        "SELECT source, provider, latency_ms, context FROM temp.gw_rows WHERE id = ?1",
        params![id],
        |row| {
            let latency_ms: i64 = row.get(2)?;
            let context: Option<String> = row.get(3)?;
            Ok(GatewayDetail {
                source: row.get(0)?,
                provider: row.get(1)?,
                latency_ms: (latency_ms > 0).then_some(latency_ms),
                context: context.and_then(|text| serde_json::from_str(&text).ok()),
            })
        },
    )
    .ok()
}

#[cfg(test)]
#[path = "gateway_overlay_tests.rs"]
mod tests;

#[cfg(test)]
mod retry_accounting_tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn legacy_and_new_retries_preserve_success_and_chargeable_failures() {
        let dir = std::env::temp_dir().join(format!("tl-retry-overlay-{}", std::process::id()));
        fs::create_dir_all(dir.join("gateway")).unwrap();
        let db = dir.join("test.db");
        let base = json!({"ts":"2026-10-05T00:00:00Z", "requestId":"legacy", "agent":"codex", "session":null,
            "endpoint":"responses", "provider":"p", "requestedModel":"group/g", "upstreamModel":"m", "wire":"chat",
            "stream":false, "status":503, "ok":false, "input":0, "output":0, "cacheRead":0, "cacheWrite":0, "latencyMs":1, "error":"retry"});
        let mut lines = vec![base.clone()];
        let mut success = base.clone();
        success["ok"] = json!(true);
        success["input"] = json!(10);
        success["status"] = json!(200);
        lines.push(success.clone());
        lines.push(success.clone());
        let mut failed = base.clone();
        failed["input"] = json!(3);
        lines.push(failed.clone());
        lines.push(failed);
        let mut diagnostic = base.clone();
        diagnostic["requestId"] = json!("n1");
        diagnostic["logicalRequestId"] = json!("new");
        lines.push(diagnostic);
        let mut new_failed = base.clone();
        new_failed["requestId"] = json!("n2");
        new_failed["logicalRequestId"] = json!("new");
        new_failed["input"] = json!(4);
        lines.push(new_failed.clone());
        lines.push(new_failed);
        success["requestId"] = json!("n3");
        success["logicalRequestId"] = json!("new");
        lines.push(success.clone());
        success["requestId"] = json!("n4");
        lines.push(success);
        let text = lines
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        fs::write(dir.join("gateway/usage-v1.jsonl"), text).unwrap();
        let rows = read_gateway_rows(&db).unwrap();
        assert_eq!(rows.len(), 4);
        assert_eq!(rows.iter().map(|r| r.input_tokens).sum::<i64>(), 27);
        assert_eq!(rows.iter().map(|r| r.id).collect::<BTreeSet<_>>().len(), 4);
        // A matching scanned success is replaced once; unrelated usage remains.
        let row = rows.iter().find(|r| r.request_id == "n3").unwrap();
        let scans = vec![ScanCandidate {
            id: 1,
            tool: "codex".into(),
            session_id: "scan".into(),
            timestamp: row.timestamp.clone(),
            input_tokens: 10,
            output_tokens: 0,
            cached_tokens: 0,
        }];
        assert_eq!(superseded_scan_ids(&rows, &scans, 5), BTreeSet::from([1]));
        fs::remove_dir_all(dir).unwrap();
    }
}
