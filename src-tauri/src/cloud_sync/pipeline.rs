use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;

use chrono::Utc;
use rusqlite::params;
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_session::{
    acquire_current_cloud_session, supabase_api_error, CloudConfig, CloudSession,
    CloudSessionUseLease,
};
use crate::cloud_stats::request_refresh_summaries_impl;
use crate::cloud_sync::{
    device_cloud_move, gateway_cloud, peer_shared_cloud, process_pending_cloud_purges,
    scanner_sync, sync_history_guard,
};
use crate::device_identity::for_db_or_unknown;
use crate::pricing::{estimate_cost_at, load_prices};
use crate::usage::cache_split_is_proven;
use crate::{cache, db};

const SYNC_BATCH_SIZE: usize = 500;

pub(super) fn backfill_null_costs(db_path: &std::path::Path, prices: &Value) -> Result<(), String> {
    let mut conn = db::get_connection(db_path).map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // Check count of rows where cost_usd is NULL
    let count: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM token_logs WHERE cost_usd IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    if count > 0 {
        log::info!("Found {count} historical rows with NULL cost_usd. Backfilling...");

        let mut stmt = tx
            .prepare("SELECT id, tool, model, input_tokens, output_tokens, cached_tokens, cache_write_tokens, timestamp FROM token_logs WHERE cost_usd IS NULL")
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                    row.get::<_, String>(7)?,
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut updates = Vec::new();
        for (id, tool, model, input, output, cached, cache_write, timestamp) in rows.flatten() {
            let cache_read = (cached - cache_write).max(0);
            // Frozen at the price in effect when the record was made, so a
            // later price change never reaches it (MODEL_PRICING.md).
            let cost = estimate_cost_at(
                prices,
                &tool,
                &model,
                &timestamp,
                input,
                output,
                cache_read,
                cache_write,
            );
            updates.push((id, cost));
        }

        if !updates.is_empty() {
            let mut update_stmt = tx
                .prepare("UPDATE token_logs SET cost_usd = ?, sync_status = 0 WHERE id = ?")
                .map_err(|e| e.to_string())?;
            for (id, cost) in updates {
                update_stmt
                    .execute(params![cost, id])
                    .map_err(|e| e.to_string())?;
            }
            log::info!("Successfully backfilled costs and queued only the affected rows for sync.");
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) const PENDING_SYNC_WORK_SQL: &str = "SELECT EXISTS(
         SELECT 1 FROM token_logs
         WHERE (sync_status = 0 OR cloud_user_id IS NULL OR cloud_user_id != ?1)
           AND coalesce(nullif(machine_id, ''), ?2) = ?2
           AND NOT (
               tool = 'codex'
               AND (machine_id = ?2 OR machine_id = '')
               AND EXISTS(
                   SELECT 1 FROM pending_cloud_purges p
                   WHERE p.tool = 'codex'
                     AND p.machine_id = ?2
                     AND p.ready = 0
               )
           )
         LIMIT 1
     ) OR EXISTS(
         SELECT 1 FROM pending_cloud_purges
         WHERE ready = 1
           AND coalesce(nullif(machine_id, ''), ?2) = ?2
         LIMIT 1
     ) OR EXISTS(
         SELECT 1 FROM scan_cloud_dirty_buckets
         WHERE user_id = ?1
           AND coalesce(nullif(machine_id, ''), ?2) = ?2
         LIMIT 1
     )";

// Unknown writes poison the complete hourly bucket, including zero-read rows.
pub(super) fn scan_cache_write_projection(
    rows: impl IntoIterator<Item = (i64, i64, Option<bool>)>,
) -> Option<i64> {
    rows.into_iter()
        .try_fold(0_i64, |total, (cached, write, provenance)| {
            if cache_split_is_proven(cached, write, provenance) {
                total.checked_add(write)
            } else {
                None
            }
        })
}

pub(crate) const RAW_SYNC_LOGS_SQL: &str =
    "SELECT id, tool, model, input_tokens, output_tokens, cached_tokens, cache_write_tokens, timestamp, cost_usd, machine_id, sync_status, cloud_user_id, sync_revision, cache_write_known
     FROM token_logs
     WHERE coalesce(nullif(machine_id, ''), ?2) = ?2
       AND (substr(timestamp, 1, 13) || ':00:00', tool, model, coalesce(nullif(machine_id, ''), ?2)) IN (
         SELECT DISTINCT substr(timestamp, 1, 13) || ':00:00', tool, model, coalesce(nullif(machine_id, ''), ?2)
         FROM token_logs
         WHERE (sync_status = 0 OR cloud_user_id IS NULL OR cloud_user_id != ?1)
           AND coalesce(nullif(machine_id, ''), ?2) = ?2
           AND NOT (
               tool = 'codex'
               AND (machine_id = ?2 OR machine_id = '')
               AND EXISTS(
                   SELECT 1 FROM pending_cloud_purges p
                   WHERE p.tool = 'codex'
                     AND p.machine_id = ?2
                     AND p.ready = 0
               )
           )
         UNION
         SELECT hour_bucket, tool, model, coalesce(nullif(machine_id, ''), ?2)
         FROM scan_cloud_dirty_buckets
         WHERE user_id = ?1
           AND coalesce(nullif(machine_id, ''), ?2) = ?2
           AND NOT (tool = 'codex' AND coalesce(nullif(machine_id, ''), ?2) = ?2
             AND EXISTS(SELECT 1 FROM pending_cloud_purges p
               WHERE p.tool = 'codex' AND p.machine_id = ?2 AND p.ready = 0))
     )";

const GATEWAY_DELETE_BATCH_SIZE: usize = 50;

pub(super) fn cloud_aggregate_delete_request(
    client: &reqwest::Client,
    config: &CloudConfig,
    session: &CloudSession,
    machine_id: &str,
    keys: &[String],
) -> reqwest::RequestBuilder {
    client
        .delete(format!("{}/rest/v1/token_logs", config.supabase_url))
        .query(&[
            ("user_id", format!("eq.{}", session.user_id)),
            ("machine_id", format!("eq.{}", machine_id)),
            ("unique_key", gateway_cloud::postgrest_in_filter(keys)),
        ])
        .header("apikey", &config.supabase_key)
        .header("Authorization", format!("Bearer {}", session.access_token))
        .header("Prefer", "return=minimal")
}

pub(crate) fn codex_rebuild_pending(
    db_path: &std::path::Path,
    machine_id: &str,
) -> Result<bool, String> {
    let conn = db::get_connection(db_path).map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pending_cloud_purges
                        WHERE tool = 'codex' AND machine_id = ?1 AND ready = 0)",
        params![machine_id],
        |row| row.get::<_, bool>(0),
    )
    .map_err(|e| e.to_string())
}

/// Written only after every upsert, delete and local mark succeeded; a lost
/// state file just re-sends the gateway hours once.
fn save_gateway_cloud_state(db_path: &std::path::Path, plan: &gateway_cloud::GatewayPlan) {
    if let Err(error) = gateway_cloud::save_state(db_path, &plan.next_state) {
        log::warn!("{error}");
    }
}

// A purge and its corrected aggregate upload form one logical cloud mutation.
// Serializing the full sync lifecycle prevents a second in-process sync from
// interleaving a later DELETE after the first caller has already re-uploaded
// and marked its local Codex rows as synced. Tokio's mutex is cancellation-safe
// and is never poisoned when a task exits early or panics.
static CLOUD_SYNC_SINGLEFLIGHT: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

pub(crate) async fn acquire_cloud_sync_singleflight() -> tokio::sync::MutexGuard<'static, ()> {
    CLOUD_SYNC_SINGLEFLIGHT
        .get_or_init(|| tokio::sync::Mutex::new(()))
        .lock()
        .await
}

// Local receipt metadata never enters the cloud payload. A stale upload can
// succeed remotely, but must leave any newer local revision pending for retry.
const MARK_SYNCED_REVISION_SQL: &str =
    "UPDATE token_logs SET sync_status = 1, cloud_user_id = ?1, synced_at = ?2
     WHERE id = ?3 AND sync_revision = ?4";

pub(super) fn mark_uploaded_revisions(
    conn: &rusqlite::Connection,
    user_id: &str,
    synced_at: &str,
    snapshots: &[(i64, i64)],
) -> Result<usize, String> {
    let mut statement = conn
        .prepare(MARK_SYNCED_REVISION_SQL)
        .map_err(|e| e.to_string())?;
    let mut marked = 0;
    for (id, revision) in snapshots {
        marked += statement
            .execute(params![user_id, synced_at, id, revision])
            .map_err(|e| e.to_string())?;
    }
    Ok(marked)
}

pub async fn sync_to_supabase_impl(app: &AppContext) -> Result<Value, String> {
    let sync_flight = acquire_cloud_sync_singleflight().await;
    sync_to_supabase_locked(app, sync_flight)
        .await
        .inspect(|_| crate::usage_dimensions_publish::nudge_after_cloud_sync(true))
}

/// 自动上传（调度器与刷新扫描后）。托盘面板「后台同步」的暂停状态在拿到 singleflight 之后才读：
/// 排队等前一次上传期间被暂停，就不再新启动这一次；返回 `Ok(None)`。显式手动同步走
/// [`sync_to_supabase_impl`]，不受暂停影响。
pub async fn background_sync_to_supabase_impl(app: &AppContext) -> Result<Option<Value>, String> {
    let sync_flight = acquire_cloud_sync_singleflight().await;
    if crate::settings::background_sync_paused_now(app) {
        return Ok(None);
    }
    sync_to_supabase_locked(app, sync_flight)
        .await
        .inspect(|_| crate::usage_dimensions_publish::nudge_after_cloud_sync(false))
        .map(Some)
}

/// 一次云端同步的完整上下文（草案见 `docs/architecture/sync-session-design.md`）。
///
/// 构造它就意味着「已经拿到单飞守卫」；阶段函数接收 `&SyncSession` 即可，不必再各传五六个
/// 位置参数。`app` 不在里面：它是进程级句柄、按引用传，不属于某一次同步的状态。
pub struct SyncSession {
    pub(super) db_path: std::path::PathBuf,
    pub(super) config: CloudConfig,
    pub(super) session: CloudSession,
    pub(super) session_lease: CloudSessionUseLease,
    pub(super) fallback_machine: String,
    pub(super) history_guard: sync_history_guard::HistoryGuard,
    /// 单飞守卫。**声明在最后**：Rust 按声明顺序析构字段，放最后才是最后释放——
    /// 其它字段（尤其是 `session_lease`）都还活着的时候，别的同步进不来。
    _flight: tokio::sync::MutexGuard<'static, ()>,
}

impl SyncSession {
    /// 取得本次同步的全部上下文。调用方必须先持有单飞守卫。
    async fn begin(
        app: &AppContext,
        flight: tokio::sync::MutexGuard<'static, ()>,
    ) -> Result<Self, String> {
        let (config, session_lease) = acquire_current_cloud_session(app).await?;
        let session = config
            .session
            .clone()
            .ok_or_else(|| "Please sign in to Supabase first.".to_string())?;
        let db_path = app.db_path();
        db::init_db(&db_path).map_err(|e| e.to_string())?;
        let fallback_machine = for_db_or_unknown(&db_path);
        let history_guard = sync_history_guard::HistoryGuard::load(&db_path)?;
        Ok(Self {
            db_path,
            config,
            session,
            session_lease,
            fallback_machine,
            history_guard,
            _flight: flight,
        })
    }
}

/// 一行待上传的原始记录（同步管线内部用）。
struct RawLog {
    id: i64,
    tool: String,
    model: String,
    input_tokens: i64,
    output_tokens: i64,
    cached_tokens: i64,
    cache_write_tokens: i64,
    timestamp: String,
    cost_usd: Option<f64>,
    machine_id: String,
    sync_status: i32,
    cloud_user_id: Option<String>,
    sync_revision: i64,
    cache_write_known: Option<bool>,
}

/// 把待上传的行分批推上去。
///
/// 里面那三层 `if` 不是重试策略，是**版本兼容策略**：旧云端不认识新列（`cache_write_tokens` /
/// `cache_write_known` / `gateway_requests`），于是把那一列从 payload 里摘掉、整批再试一次。
/// 降级状态是本次上传内的局部状态——一次同步里它只会单向退化，不会恢复。
///
/// 每次网络等待前后都查一次租约：上传中途切了账号就整笔放弃，不能把 A 账号的数据写进 B 账号。
async fn upload_sync_logs(
    app: &AppContext,
    sync: &SyncSession,
    client: &reqwest::Client,
    url: &str,
    sync_logs: &[Value],
) -> Result<(), String> {
    let mut include_cache_write = true;
    let mut include_cache_provenance = true;
    let mut include_gateway_requests = true;
    for chunk in sync_logs.chunks(SYNC_BATCH_SIZE) {
        loop {
            sync.session_lease.ensure_current(app)?;
            let payload: Vec<Value> = chunk
                .iter()
                .map(|log| {
                    let mut cloned = log.clone();
                    let obj = cloned.as_object_mut().unwrap();
                    obj.remove("raw_ids");
                    if !include_cache_write {
                        obj.remove("cache_write_tokens");
                    }
                    if !include_cache_provenance {
                        obj.remove("cache_write_known");
                    }
                    if !include_gateway_requests {
                        obj.remove("gateway_requests");
                    }
                    cloned
                })
                .collect();

            let res = client
                .post(url)
                .header("apikey", &sync.config.supabase_key)
                .header(
                    "Authorization",
                    format!("Bearer {}", sync.session.access_token),
                )
                .header("Content-Type", "application/json")
                .header("Prefer", "resolution=merge-duplicates,return=minimal")
                .header(
                    "x-tokenledger-cache-provenance",
                    if include_cache_provenance { "1" } else { "0" },
                )
                .json(&payload)
                .send()
                .await
                .map_err(|e| format!("Cloud sync failed: {}", e.without_url()))?;
            sync.session_lease.ensure_current(app)?;

            if res.status().is_success() {
                break;
            }
            let status = res.status();
            let body = res.text().await.unwrap_or_default();
            sync.session_lease.ensure_current(app)?;
            if include_cache_provenance && body.contains("cache_write_known") {
                include_cache_provenance = false;
                continue;
            }
            if include_cache_write && body.contains("cache_write_tokens") {
                log::warn!(
                "Cloud schema predates cache_write_tokens; retrying without the column. Apply the repository migrations (`supabase db push`, see supabase/README.md) to enable split cache sync; supabase/schema.sql is a stale baseline and must not be executed directly."
            );
                include_cache_write = false;
                include_cache_provenance = false;
                continue;
            }
            if include_gateway_requests && body.contains("gateway_requests") {
                log::warn!(
                "Cloud schema predates gateway_requests; retrying without the column. Apply the repository migrations (see supabase/README.md) to record gateway provenance."
            );
                include_gateway_requests = false;
                continue;
            }
            return Err(supabase_api_error(status, body));
        }
    }
    Ok(())
}

/// 在一个 Immediate 事务里取出本次要上传的原始行，并登记「正在发送」。
///
/// 事务里做三件事，缺一件都会让「上传后再标记已同步」出现窗口：
///
/// 1. **快照一致性检查**：扫描数据在同步准备期间变过就整体失败重试，避免把半新半旧的行传上去；
/// 2. 算 deferred 小时（历史待核对 + 网关延后）并读 dirty 标记；
/// 3. 读原始行、`remember_sending` 登记，然后**带租约提交**——提交前用户切了账号就整笔放弃。
///
/// 三件事必须同一个事务：拆开就等于放弃「一次同步看到的是同一个快照」这条性质。
fn collect_raw_sync_logs(
    app: &AppContext,
    sync: &SyncSession,
    gateway_hours: &BTreeMap<String, Vec<gateway_cloud::HourRow>>,
    gateway_deferred: bool,
) -> Result<(Vec<RawLog>, scanner_sync::DirtySnapshot), String> {
    let mut raw_logs = Vec::new();
    let mut conn = db::get_connection(&sync.db_path).map_err(|e| e.to_string())?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    if !scanner_sync::gateway_snapshot_matches(&tx, gateway_hours, &sync.fallback_machine)
        .map_err(|e| e.to_string())?
    {
        return Err("扫描数据在同步准备期间发生变化，请重试同步。".to_string());
    }
    let mut deferred_hours = sync.history_guard.deferred_hours(&tx)?;
    if gateway_deferred {
        deferred_hours.extend(gateway_hours.keys().cloned());
    }
    let dirty = scanner_sync::dirty_snapshot(
        &tx,
        &sync.session.user_id,
        &sync.fallback_machine,
        &deferred_hours,
    )
    .map_err(|e| e.to_string())?;
    let mut stmt = tx.prepare(RAW_SYNC_LOGS_SQL).map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query(params![&sync.session.user_id, &sync.fallback_machine])
        .map_err(|e| e.to_string())?;

    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let timestamp: String = row.get(7).map_err(|e| e.to_string())?;
        if !sync
            .history_guard
            .allows(&gateway_cloud::hour_bucket(&timestamp))
        {
            continue;
        }
        raw_logs.push(RawLog {
            id: row.get(0).map_err(|e| e.to_string())?,
            tool: row.get(1).map_err(|e| e.to_string())?,
            model: row.get(2).map_err(|e| e.to_string())?,
            input_tokens: row.get(3).map_err(|e| e.to_string())?,
            output_tokens: row.get(4).map_err(|e| e.to_string())?,
            cached_tokens: row.get(5).map_err(|e| e.to_string())?,
            cache_write_tokens: row.get(6).map_err(|e| e.to_string())?,
            timestamp,
            cost_usd: row.get(8).map_err(|e| e.to_string())?,
            machine_id: row.get(9).map_err(|e| e.to_string())?,
            sync_status: row.get(10).map_err(|e| e.to_string())?,
            cloud_user_id: row.get(11).map_err(|e| e.to_string())?,
            sync_revision: row.get(12).map_err(|e| e.to_string())?,
            cache_write_known: row.get(13).map_err(|e| e.to_string())?,
        });
    }
    drop(rows);
    drop(stmt);
    let gateway_ids = gateway_hours
        .values()
        .flatten()
        .filter(|r| !r.gateway && !gateway_deferred)
        .map(|r| r.id);
    scanner_sync::remember_sending(
        &tx,
        &sync.session.user_id,
        &sync.fallback_machine,
        raw_logs
            .iter()
            .filter(|r| !deferred_hours.contains(&gateway_cloud::hour_bucket(&r.timestamp)))
            .map(|r| r.id)
            .chain(gateway_ids),
    )
    .map_err(|e| e.to_string())?;
    sync.session_lease
        .commit_if_current(app, || tx.commit().map_err(|e| e.to_string()))?;
    Ok((raw_logs, dirty))
}

/// 把待上传的原始行聚成按小时的上传主体。
///
/// **网关接管的小时整段跳过**（`gateway_skip_hours`）：那些小时由 `gateway_cloud::plan` 的合并行
/// 负责，同一小时既有合并行又有逐行明细会让云端统计翻倍（dashboard-stats-v2 §2.5）。
///
/// 聚合键（工具 / 模型 / 小时 / 机器）与云端 `unique_key` 同源：`Bucket::unique_key()`。
fn aggregate_sync_payloads(
    raw_logs: Vec<RawLog>,
    gateway_skip_hours: &HashSet<String>,
    fallback_machine: &str,
    user_id: &str,
    prices: &Value,
    dirty_buckets: &HashSet<scanner_sync::Bucket>,
) -> Vec<Value> {
    use scanner_sync::Bucket as AggKey;

    let mut groups: HashMap<AggKey, Vec<RawLog>> = HashMap::new();
    for raw in raw_logs {
        let hour_bucket = gateway_cloud::hour_bucket(&raw.timestamp);
        if gateway_skip_hours.contains(&hour_bucket) {
            continue;
        }
        let mut machine_id = raw.machine_id.clone();
        if machine_id.is_empty() {
            machine_id = fallback_machine.to_string();
        }
        let key = AggKey {
            tool: raw.tool.clone(),
            model: raw.model.clone(),
            hour_bucket,
            machine_id,
        };
        groups.entry(key).or_default().push(raw);
    }

    let mut sync_logs = Vec::new();
    for (key, group_rows) in groups {
        let mut input_tokens = 0;
        let mut output_tokens = 0;
        let mut cached_tokens = 0;
        let cache_write_tokens = scan_cache_write_projection(
            group_rows
                .iter()
                .map(|r| (r.cached_tokens, r.cache_write_tokens, r.cache_write_known)),
        );
        let mut cost_usd = 0.0;
        let mut raw_ids = Vec::new();

        for r in &group_rows {
            input_tokens += r.input_tokens;
            output_tokens += r.output_tokens;
            cached_tokens += r.cached_tokens;

            let row_cost = r.cost_usd.unwrap_or_else(|| {
                let cache_read = (r.cached_tokens - r.cache_write_tokens).max(0);
                estimate_cost_at(
                    prices,
                    &r.tool,
                    &r.model,
                    &r.timestamp,
                    r.input_tokens,
                    r.output_tokens,
                    cache_read,
                    r.cache_write_tokens,
                )
            });
            cost_usd += row_cost;

            let needs_sync = r.sync_status == 0 || r.cloud_user_id.as_deref() != Some(user_id);

            if needs_sync {
                raw_ids.push((r.id, r.sync_revision));
            }
        }

        if raw_ids.is_empty() && !dirty_buckets.contains(&key) {
            continue;
        }

        let requests = group_rows.len() as i64;
        let unique_key = key.unique_key();

        sync_logs.push(json!({
            "raw_ids": raw_ids,
            "user_id": user_id,
            "tool": key.tool,
            "model": key.model,
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
            "cached_tokens": cached_tokens,
            "cache_write_tokens": cache_write_tokens,
            "cache_write_known": cache_write_tokens.is_some(),
            "timestamp": key.hour_bucket,
            "session_id": "agg",
            "unique_key": unique_key,
            "cost_usd": cost_usd,
            "machine_id": key.machine_id,
            "requests": requests,
            "gateway_requests": 0
        }));
    }
    sync_logs
}

async fn sync_to_supabase_locked(
    app: &AppContext,
    flight: tokio::sync::MutexGuard<'static, ()>,
) -> Result<Value, String> {
    let sync = SyncSession::begin(app, flight).await?;
    // Before anything is uploaded under the device id: rows old versions
    // uploaded under the hostname move to it (once per account).
    let moved_count = device_cloud_move::move_legacy_cloud_rows(app, &sync).await?;
    let shared = match peer_shared_cloud::sync(app, &sync).await {
        Ok(outcome) => outcome,
        Err(error) => {
            sync.session_lease.ensure_current(app)?;
            peer_shared_cloud::Outcome {
                changed: 0,
                warning: Some(error),
            }
        }
    };
    let has_pending_work = {
        let conn = db::get_connection(&sync.db_path).map_err(|e| e.to_string())?;
        conn.query_row(
            PENDING_SYNC_WORK_SQL,
            params![&sync.session.user_id, &sync.fallback_machine],
            |row| row.get::<_, bool>(0),
        )
        .map_err(|e| e.to_string())?
    };
    // dashboard-stats-v2 §2.5: hours touched by the gateway are uploaded from
    // the merged rows. While a Codex rebuild purge is pending they wait, so a
    // merged hour never interleaves with the purge and its re-upload.
    let first_upload = sync_history_guard::UploadHours::collect(&sync)?;
    let mut gateway_state = gateway_cloud::load_state(&sync.db_path);
    let gateway_dirty = !first_upload.deferred
        && gateway_cloud::plan(
            &first_upload.hours,
            &gateway_state,
            &sync.session.user_id,
            &sync.fallback_machine,
            &|_| 0.0,
        )
        .has_work();
    if !has_pending_work && !gateway_dirty && moved_count == 0 && shared.changed == 0 {
        sync.session_lease.ensure_current(app)?;
        return Ok(json!({
            "success": true,
            "message": if sync.history_guard.pending() { "当前可同步数据已处理，旧网关历史待核对。" } else { "云端数据已是最新状态。" },
            "synced_count": 0,
            "purged_count": 0,
            "summary_refreshed": false,
            "history_pending": sync.history_guard.pending(),
            "warning": sync.history_guard.warning(shared.warning.as_deref())
        }));
    }
    let prices = load_prices(app);
    backfill_null_costs(&sync.db_path, &prices)?;
    // One-time cloud purges queued by schema upgrades (e.g. the v2 Claude
    // dedup rebuild): delete this machine's rows for the tool from the cloud
    // before re-pushing corrected aggregates, otherwise the stale inflated
    // rows would remain alongside the rebuilt ones.
    let purged_count = if sync.history_guard.pending() {
        // A tool-wide delete could destroy older gateway hours we cannot reconstruct.
        // Keep its intent queued; complete newer hours can still be upserted below.
        0
    } else {
        process_pending_cloud_purges(
            app,
            &sync.db_path,
            &sync.fallback_machine,
            &sync.config,
            &sync.session,
            &sync.session_lease,
        )
        .await?
    };
    if purged_count > 0 {
        // A purge removed rows the state says were uploaded.
        gateway_state = gateway_cloud::CloudState::default();
    }
    // Backfill is a local revision too. Capture gateway receipt revisions only
    // after it completes, so an ordinary first upload needs no second pass.
    let gateway_upload = sync_history_guard::UploadHours::collect(&sync)?;
    let gateway_hours = gateway_upload.hours;
    let gateway_deferred = gateway_upload.deferred;

    let (raw_logs, dirty) = collect_raw_sync_logs(app, &sync, &gateway_hours, gateway_deferred)?;

    let gateway_skip_hours: HashSet<String> = gateway_hours.keys().cloned().collect();
    let gateway_plan = (!gateway_deferred).then(|| {
        gateway_cloud::plan(
            &gateway_hours,
            &gateway_state,
            &sync.session.user_id,
            &sync.fallback_machine,
            &|row: &gateway_cloud::HourRow| {
                row.cost_usd.unwrap_or_else(|| {
                    estimate_cost_at(
                        &prices,
                        &row.tool,
                        &row.model,
                        &row.timestamp,
                        row.input_tokens,
                        row.output_tokens,
                        (row.cached_tokens - row.cache_write_tokens).max(0),
                        row.cache_write_tokens,
                    )
                })
            },
        )
    });

    let mut sync_logs = aggregate_sync_payloads(
        raw_logs,
        &gateway_skip_hours,
        &sync.fallback_machine,
        &sync.session.user_id,
        &prices,
        &dirty.buckets,
    );
    let (mut gateway_deletes, gateway_mark_ids) = match &gateway_plan {
        Some(plan) => {
            sync_logs.extend(
                plan.upserts
                    .iter()
                    .map(|agg| agg.payload(&sync.session.user_id)),
            );
            (plan.deletes.clone(), plan.mark_ids.clone())
        }
        None => (Vec::new(), Vec::new()),
    };

    scanner_sync::repair_payloads(
        &dirty,
        &gateway_hours,
        gateway_deferred,
        &sync.session.user_id,
        &mut sync_logs,
        &mut gateway_deletes,
        &|row| {
            row.cost_usd.unwrap_or_else(|| {
                estimate_cost_at(
                    &prices,
                    &row.tool,
                    &row.model,
                    &row.timestamp,
                    row.input_tokens,
                    row.output_tokens,
                    (row.cached_tokens - row.cache_write_tokens).max(0),
                    row.cache_write_tokens,
                )
            })
        },
    );

    if sync_logs.is_empty()
        && purged_count == 0
        && moved_count == 0
        && shared.changed == 0
        && gateway_deletes.is_empty()
        && gateway_mark_ids.is_empty()
    {
        if let Some(plan) = &gateway_plan {
            save_gateway_cloud_state(&sync.db_path, plan);
        }
        sync.session_lease.ensure_current(app)?;
        return Ok(json!({
            "success": true,
            "message": if sync.history_guard.pending() { "当前可同步数据已处理，旧网关历史待核对。" } else { "云端数据已是最新状态。" },
            "synced_count": 0,
            "purged_count": 0,
            "summary_refreshed": true,
            "history_pending": sync.history_guard.pending(),
            "warning": sync.history_guard.warning(shared.warning.as_deref())
        }));
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Cloud sync client unavailable: {e}"))?;
    let url = format!(
        "{}/rest/v1/token_logs?on_conflict=user_id,unique_key",
        sync.config.supabase_url
    );

    // Clouds deployed before schema v2 don't have the cache_write_tokens
    // column yet; PostgREST rejects unknown keys, so drop the field and
    // retry once, then keep it dropped for the remaining chunks.
    upload_sync_logs(app, &sync, &client, &url, &sync_logs).await?;

    // Aggregates the gateway merge no longer produces. Upserts go first so a
    // failure here leaves extra rows for the retry, never a missing hour.
    for chunk in gateway_deletes.chunks(GATEWAY_DELETE_BATCH_SIZE) {
        crate::cloud_session::send_with_lease(
            app,
            &sync.session_lease,
            cloud_aggregate_delete_request(
                &client,
                &sync.config,
                &sync.session,
                &sync.fallback_machine,
                chunk,
            ),
        )
        .await?;
    }

    {
        sync.session_lease.ensure_current(app)?;
        let mut conn = db::get_connection(&sync.db_path).map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let synced_at = Utc::now().to_rfc3339();
        let mut uploaded_rows = gateway_mark_ids;
        for log in &sync_logs {
            if let Some(raw_ids) = log.get("raw_ids") {
                let snapshots: Vec<(i64, i64)> = serde_json::from_value(raw_ids.clone())
                    .map_err(|error| format!("Invalid local sync receipt: {error}"))?;
                uploaded_rows.extend(snapshots);
            }
        }
        mark_uploaded_revisions(&tx, &sync.session.user_id, &synced_at, &uploaded_rows)?;
        scanner_sync::acknowledge_dirty(&tx, &sync.session.user_id, &dirty.ids)
            .map_err(|e| e.to_string())?;
        sync.session_lease
            .commit_if_current(app, || tx.commit().map_err(|e| e.to_string()))?;
        sync.session_lease.ensure_current(app)?;
    }
    if let Some(plan) = &gateway_plan {
        save_gateway_cloud_state(&sync.db_path, plan);
    }

    // Upload completion and cloud-summary refresh are separate outcomes. Drop
    // every local cloud cache entry as soon as writes are committed so a stale
    // five-minute payload can never make a successful upload look ineffective.
    sync.session_lease.commit_if_current(app, || {
        cache::invalidate_cloud(&sync.db_path);
        Ok(())
    })?;

    let refresh_warning = match request_refresh_summaries_impl(app).await {
        Ok(_) => None,
        Err(error) => {
            log::warn!("Post-sync cloud refresh failed: {error}");
            Some("Token 数据已上传，但云端汇总刷新尚未确认；看板数据可能短暂不完整。")
        }
    };
    let summary_refreshed = refresh_warning.is_none();
    let warning = match (shared.warning, refresh_warning) {
        (Some(shared), Some(refresh)) => Some(format!("{shared} {refresh}")),
        (shared, refresh) => shared.or_else(|| refresh.map(str::to_owned)),
    };
    let synced_count = sync_logs.len() + shared.changed;
    let mut message = if purged_count > 0 {
        format!(
            "已同步 {} 个云端小时聚合组，并完成 {} 项历史清理。",
            synced_count, purged_count
        )
    } else {
        format!("已同步 {synced_count} 个云端小时聚合组。")
    };
    if moved_count > 0 {
        message.push_str(&format!(
            "本机原先按电脑名上传的 {moved_count} 条云端记录已改用随机设备 ID。"
        ));
    }

    Ok(json!({
        "success": true,
        "message": message,
        "synced_count": synced_count,
        "purged_count": purged_count,
        "moved_count": moved_count,
        "summary_refreshed": summary_refreshed,
        "warning": sync.history_guard.warning(warning.as_deref()),
        "history_pending": sync.history_guard.pending()
    }))
}
