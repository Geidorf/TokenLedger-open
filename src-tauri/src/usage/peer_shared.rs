//! Other computers' usage, shared by the peer gateway on the WebDAV folder
//! (contract `peer-sync-v1` §6).
//!
//! The peer puts each computer's calls of a day beside its backup, sealed
//! with the sync passphrase. `peer_sync::shared` brings down the days of the
//! computers the user picked; this module keeps their counted fields in
//! `imports/peer-shared-v1.jsonl` and hands them to the stats overlay as
//! rows of their own (`source = shared-peer`), under a machine id per
//! computer. They are another computer's calls: they never replace a row
//! scanned here. Cloud sync publishes their hourly totals separately.

use std::borrow::Cow;
use std::collections::btree_map::{BTreeMap, Entry};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::usage::overlay_row::{
    row_id, tool_for_agent, GatewayRow, RowSource, SYNTHETIC_SESSION_PREFIX,
};

pub(super) const STORE_FILE: &str = "peer-shared-v1.jsonl";
pub(super) const META_FILE: &str = "peer-shared-v1.json";
const ID_PREFIX: &str = "peer-shared:";

/// One shared call as TokenLedger keeps it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct SharedCall {
    /// The peer's id of the computer the call was made on.
    pub computer: String,
    /// Stable identity of the call within that computer.
    pub key: String,
    /// UTC RFC 3339, when the call ended.
    pub t: String,
    /// Source wall-clock hour, independent of the relay's timezone.
    #[serde(default)]
    pub source_hour: String,
    pub agent: String,
    pub provider: String,
    pub model: String,
    #[serde(rename = "in")]
    pub input: i64,
    pub out: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    /// Whether the source stated `cache_write`; false for calls kept by a
    /// version that did not record it.
    #[serde(default)]
    pub cache_write_known: bool,
    pub ms: i64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub session: String,
}

/// What a pull brought, per computer, for the settings page.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SharedComputer {
    pub id: String,
    pub name: String,
    pub days: usize,
    pub calls: usize,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SharedMeta {
    pub pulled_at: String,
    pub computers: Vec<SharedComputer>,
}

/// One call of a shared day; `None` when it isn't counted: unreadable,
/// refused before reaching a vendor, or without tokens.
pub(crate) fn parse_call(computer: &str, value: &serde_json::Value) -> Option<SharedCall> {
    let record = crate::peer_wire::WireRecord::deserialize(value).ok()?;
    let at = record.ended_at()?;
    if record.has_negative_tokens() || record.has_no_tokens() {
        return None;
    }
    if record.is_rejected() {
        return None;
    }
    let t = at.with_timezone(&Utc).to_rfc3339();
    let model = record.model_name();
    let identity = record.identity(&t, &model);
    Some(SharedCall {
        computer: computer.to_string(),
        key: crate::stable_hash::fnv1a_hex(&identity),
        t,
        source_hour: at.format("%Y-%m-%d %H:00:00").to_string(),
        agent: record.agent.trim().to_string(),
        provider: record.provider.trim().to_string(),
        model,
        input: record.input,
        out: record.out,
        cache_read: record.cache_read,
        cache_write: record.cache_write,
        cache_write_known: crate::peer_wire::reports_cache_write(value),
        ms: record.ms.max(0),
        session: record.session.trim().to_string(),
    })
}

use crate::usage::import_store::store_file;
use crate::usage::import_store::write_atomic as write_atomic_named;

pub(super) fn store_path(db_path: &Path) -> PathBuf {
    store_file(db_path, STORE_FILE)
}

pub(super) fn meta_path(db_path: &Path) -> PathBuf {
    store_file(db_path, META_FILE)
}

pub(super) fn write_atomic(path: &Path, body: &[u8]) -> Result<(), String> {
    write_atomic_named(path, body, pick!("共享用量", "shared usage"))
}

/// Each call once, in first-seen order. The same call can arrive both with and
/// without its cache write stated; stating it once is enough, whichever came first.
pub(crate) fn distinct_calls<'a>(
    calls: impl IntoIterator<Item = &'a SharedCall>,
) -> Vec<Cow<'a, SharedCall>> {
    let mut positions = BTreeMap::new();
    let mut distinct: Vec<Cow<'a, SharedCall>> = Vec::new();
    for call in calls {
        match positions.entry((call.computer.as_str(), call.key.as_str())) {
            Entry::Vacant(entry) => {
                entry.insert(distinct.len());
                distinct.push(Cow::Borrowed(call));
            }
            Entry::Occupied(entry) => {
                let kept = &mut distinct[*entry.get()];
                if call.cache_write_known && !kept.cache_write_known {
                    kept.to_mut().cache_write_known = true;
                }
            }
        }
    }
    distinct
}

/// Replaces the kept shared usage with `calls` (each counted once).
pub(crate) fn write_store(
    db_path: &Path,
    calls: &[SharedCall],
    computers: Vec<SharedComputer>,
) -> Result<SharedMeta, String> {
    let mut body = Vec::new();
    for call in distinct_calls(calls) {
        serde_json::to_writer(&mut body, call.as_ref()).map_err(|error| error.to_string())?;
        body.push(b'\n');
    }
    write_atomic(&store_path(db_path), &body)?;
    let meta = SharedMeta {
        pulled_at: Utc::now().to_rfc3339(),
        computers,
    };
    let text = serde_json::to_vec_pretty(&meta).map_err(|error| error.to_string())?;
    write_atomic(&meta_path(db_path), &text)?;
    Ok(meta)
}

pub(crate) fn read_meta(db_path: &Path) -> Option<SharedMeta> {
    fs::read(meta_path(db_path))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
}

/// Removes the kept shared usage.
pub(crate) fn clear(db_path: &Path) -> Result<(), String> {
    let _snapshot_writer = crate::query_snapshot::writer(db_path);
    if let Some(dir) = db_path.parent() {
        crate::query_snapshot::invalidate(dir)?;
    }
    for path in [store_path(db_path), meta_path(db_path)] {
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(msg!(
                    "删除共享用量失败：{error}",
                    "Could not delete the shared usage: {error}"
                ))
            }
        }
    }
    Ok(())
}

/// Cache signature of the kept shared usage; `None` when there is none.
pub(crate) fn signature(db_path: &Path) -> Option<String> {
    let metadata = fs::metadata(store_path(db_path)).ok()?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_nanos());
    Some(format!("shared:{}:{modified}", metadata.len()))
}

/// The machine id another computer's rows are counted under.
pub(crate) fn machine_id(computer: &str) -> String {
    format!("peer:{computer}")
}

pub(super) fn call_to_row(
    call: &SharedCall,
    storage_time: &crate::usage::stats_model::StorageTime<'_>,
) -> Option<GatewayRow> {
    let ts = DateTime::parse_from_rfc3339(&call.t)
        .ok()?
        .with_timezone(&Utc);
    let request_id = format!("{ID_PREFIX}{}:{}", call.computer, call.key);
    let agent = Some(call.agent.to_ascii_lowercase()).filter(|value| !value.is_empty());
    Some(GatewayRow {
        id: row_id(&request_id),
        source: RowSource::SharedPeer,
        tool: tool_for_agent(agent.as_deref()),
        model: call.model.clone(),
        provider: call.provider.clone(),
        // No session: a synthetic one, left out of session statistics.
        session_id: if call.session.is_empty() {
            format!("{}{request_id}", SYNTHETIC_SESSION_PREFIX)
        } else {
            call.session.clone()
        },
        // Another computer's session never spans rows scanned here.
        real_session: false,
        request_id,
        timestamp: storage_time(ts),
        start_timestamp: storage_time(ts - chrono::Duration::milliseconds(call.ms)),
        input_tokens: call.input,
        output_tokens: call.out,
        cached_tokens: call.cache_read.saturating_add(call.cache_write),
        cache_write_tokens: call.cache_write,
        cache_write_known: call.cache_write_known.then_some(true),
        machine_id: Some(machine_id(&call.computer)),
        latency_ms: call.ms,
        context: None,
    })
}

/// Kept shared calls as overlay rows; empty when none were pulled. A store
/// that exists but can't be read is an error, never silently dropped.
pub(super) fn read_rows(db_path: &Path) -> Result<Vec<GatewayRow>, String> {
    read_calls(db_path)?
        .iter()
        .map(|call| {
            call_to_row(call, &crate::usage::stats_model::local_storage_time)
                .ok_or_else(broken_store)
        })
        .collect()
}

fn broken_store() -> String {
    msg!(
        "共享用量文件已损坏，请重新同步。",
        "The shared usage file is damaged. Sync it again."
    )
}

pub(crate) fn read_calls(db_path: &Path) -> Result<Vec<SharedCall>, String> {
    let text = match fs::read_to_string(store_path(db_path)) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(msg!(
                "读取共享用量失败：{error}",
                "Could not read the shared usage: {error}"
            ))
        }
    };
    text.lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| serde_json::from_str(line).map_err(|_| broken_store()))
        .collect()
}

#[cfg(test)]
#[path = "peer_shared_tests.rs"]
mod tests;
