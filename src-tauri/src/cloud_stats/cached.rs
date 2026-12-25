use chrono::{DateTime, Local};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_session::{acquire_current_cloud_session, CloudSessionUseLease};
use crate::cloud_stats::queries::get_cloud_stats_for_query_impl;
use crate::cloud_stats::rpc::{CloudRpcContext, CloudRpcFailure};
use crate::usage::{
    gateway_overlay, get_local_stats_v2_snapshot_at, query_bounds, DayStart, LocalStatsQuery,
    NormalizedStatsQuery, StatsScope,
};
use crate::{cache, settings};

/// 云端壁纸模式下，dashboard RPC 不返回昨日数据，这里单独补一次。
///
/// 走 `get_yesterday_stats` RPC 做服务端聚合，返回单行
/// `{ total, requests, hourly: int[24] }`。相比旧的「拉 token_logs 再客户端
/// 聚合」，不受 PostgREST 1000 行上限影响，繁忙日不会被截断。结果按
/// `(scope="cloud_yesterday", range="today", device_filter)` 进 5min 缓存，
/// 高频壁纸更新不再每次都打 Supabase。
pub(crate) fn cloud_cache_identity(origin: &str, user_id: &str) -> String {
    crate::stable_hash::sha256_hex(format!("{origin}\0{user_id}").as_bytes())
}

pub(crate) async fn cloud_cache_partition(
    app: &AppContext,
) -> Result<(String, CloudSessionUseLease), String> {
    let (config, lease) = acquire_current_cloud_session(app).await?;
    let session = config
        .session
        .as_ref()
        .ok_or_else(|| "Please sign in to Supabase first.".to_string())?;
    Ok((
        cloud_cache_identity(&config.supabase_url, &session.user_id),
        lease,
    ))
}

/// `request_refresh_summaries` calls the `request_refresh()` Supabase RPC
/// so the materialized views pick up the latest token_logs writes. We
/// fire this from `sync_to_supabase` after every batch push; the cloud
/// dashboard will then be in sync without paying for a manual refresh.
pub async fn request_refresh_summaries_impl(app: &AppContext) -> Result<Value, String> {
    let context = CloudRpcContext::for_app(app).await?;
    let body = context
        .call("request_refresh", &json!({}))
        .await
        .map_err(CloudRpcFailure::safe_message)?;
    // Invalidate the cloud cache so the next stats call re-fetches.
    let db_path = app.db_path();
    context.session_lease.commit_if_current(app, || {
        cache::invalidate_cloud(&db_path);
        Ok(())
    })?;
    Ok(body)
}

/// `get_cached_stats` is the entry point the React dashboard calls. It
/// transparently caches `StatsData` by the full canonical query fingerprint
/// (scope, range, timezone, token mode, plural filters, and literal search)
/// with a 5 minute TTL.
///
///   * scope=local -> in-process aggregation of local SQLite token_logs.
///   * scope=cloud -> Supabase RPC over the materialized views.
///
/// On a cache miss we call the slow path and write the result back. On a
/// hit we deserialize the JSON and return it directly. Either way the
/// shape is identical to what the dashboard expects.
pub async fn get_cached_stats_impl(
    app: &AppContext,
    scope: String,
    range: String,
    device_filter: String,
    timezone: String,
) -> Result<Value, String> {
    get_cached_stats_query_impl(
        app,
        scope,
        LocalStatsQuery {
            range,
            timezone,
            machine: Some(device_filter),
            token_mode: Some("effective".to_string()),
            ..Default::default()
        },
    )
    .await
}

pub(crate) async fn get_cached_stats_query_impl(
    app: &AppContext,
    scope: String,
    raw_query: LocalStatsQuery,
) -> Result<Value, String> {
    get_cached_stats_query_at(app, scope, raw_query, Local::now()).await
}

/// 同上，时刻由调用方给：缓存键里的本期起点与统计用的是同一刻。
pub(crate) async fn get_cached_stats_query_at(
    app: &AppContext,
    scope: String,
    raw_query: LocalStatsQuery,
    now: DateTime<Local>,
) -> Result<Value, String> {
    const LOCAL_STATS_REPRESENTATION_VERSION: &str = "cache-split-proof-v1";

    let scope = StatsScope::parse(Some(&scope))?;
    let query = NormalizedStatsQuery::from_query(raw_query)?;
    let db_path = app.db_path();
    let base_fingerprint = query.fingerprint(None);
    let cloud_partition = if scope == StatsScope::Cloud {
        Some(cloud_cache_partition(app).await?)
    } else {
        None
    };
    let fingerprint = match cloud_partition.as_ref() {
        Some((partition, lease)) => {
            format!(
                "{base_fingerprint}:account:{partition}:generation:{}:gate:{}",
                lease.generation, lease.gate_epoch
            )
        }
        // Do not let a pre-T10.1b persistent cache reintroduce the old
        // "write=0 means read" presentation for up to five minutes after an
        // upgrade. This is an internal representation version, not a public
        // StatsData contract version.
        None => match gateway_overlay::ledger_signature(&db_path) {
            Some(gateway) => format!(
                "{base_fingerprint}:representation:{LOCAL_STATS_REPRESENTATION_VERSION}:gateway:{gateway}"
            ),
            None => {
                format!("{base_fingerprint}:representation:{LOCAL_STATS_REPRESENTATION_VERSION}")
            }
        },
    };
    let rollover_hour = if scope == StatsScope::Local {
        settings::load_settings(app).day_rollover_hour
    } else {
        0
    };
    let cache_scope = if scope == StatsScope::Local && rollover_hour > 0 {
        format!("local_v2_r{rollover_hour}")
    } else {
        scope.as_str().to_string()
    };
    // 「今日」这类范围过了日界线就是另一段时间，缓存键带上本期起点。云端按日历日切。
    let day_start = DayStart::from_hour(rollover_hour);
    let fingerprint =
        match query_bounds(query.range, now.with_timezone(&query.tz), day_start)?.current_start {
            Some(start) => format!("{fingerprint}:from:{}", start.to_rfc3339()),
            None => fingerprint,
        };
    let key = cache::CacheKey::for_query(&cache_scope, query.range.as_str(), &fingerprint);

    if let Some(cached) = cache::read(&db_path, &key) {
        if let Some((_, lease)) = cloud_partition.as_ref() {
            lease.ensure_current(app)?;
        }
        return Ok(cached);
    }

    let fresh = match scope {
        StatsScope::Cloud => get_cloud_stats_for_query_impl(app, query).await?,
        StatsScope::Local => {
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                Ok::<_, String>(get_local_stats_v2_snapshot_at(&app, query, now)?.stats)
            })
            .await
            .map_err(|error| format!("cached local stats task panicked: {error}"))??
        }
    };

    match cloud_partition.as_ref() {
        Some((_, lease)) => {
            let _ = lease.commit_if_current(app, || {
                cache::write(&db_path, &key, &fresh);
                Ok(())
            });
        }
        None => cache::write(&db_path, &key, &fresh),
    }
    if let Some((_, lease)) = cloud_partition.as_ref() {
        lease.ensure_current(app)?;
    }
    Ok(fresh)
}
