use chrono::{DateTime, Local};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_session::{is_missing_rpc_signature, supabase_api_error};
use crate::cloud_stats::{cloud_cache_partition, CloudRpcContext};
use crate::{cache, wallpaper};

/// 云端总览响应里「必须是这个形状」的那部分，集中在一处校验。
///
/// 这段校验此前直接摊在 `wallstats_from_dashboard_json` 开头（四十行），于是「云端总览响应
/// 长什么样」这条契约只存在于某个壁纸函数的脑内上下文里。
fn validate_cloud_dashboard(value: &Value) -> Result<(), String> {
    let root = value
        .as_object()
        .ok_or_else(|| "cloud dashboard response is not an object".to_string())?;
    let summary = root
        .get("summary")
        .and_then(Value::as_object)
        .ok_or_else(|| "cloud dashboard response has a malformed summary".to_string())?;
    for field in [
        "totalTokens",
        "inputTokens",
        "outputTokens",
        "cachedTokens",
        "totalCost",
        "totalRequests",
        "avgTokensPerReq",
    ] {
        if !summary
            .get(field)
            .and_then(Value::as_f64)
            .is_some_and(|number| number.is_finite() && number >= 0.0)
        {
            return Err(format!(
                "cloud dashboard response has a malformed summary.{field}"
            ));
        }
    }
    for field in ["tools", "models", "heatmap"] {
        if !root.get(field).is_some_and(Value::is_object) {
            return Err(format!(
                "cloud dashboard response has a malformed {field} field"
            ));
        }
    }
    for field in ["trends", "history"] {
        if !root.get(field).is_some_and(Value::is_array) {
            return Err(format!(
                "cloud dashboard response has a malformed {field} field"
            ));
        }
    }
    Ok(())
}

/// 从 `{ id: { name, total } }` 形状的集合里取「名字 → 总量」，按总量降序、同量按名字升序。
///
/// 模型排行与工具分布此前各写了一份一模一样的十二行（只差字段名与上限）。排序规则因此有两个
/// 副本——改一处忘另一处时，两个榜单的顺序会悄悄不一致。
fn ranked_totals(collection: Option<&Value>, limit: Option<usize>) -> Vec<(String, i64)> {
    let mut ranked: Vec<(String, i64)> = collection
        .and_then(Value::as_object)
        .map(|entries| {
            entries
                .values()
                .map(|entry| {
                    (
                        entry
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("unknown")
                            .to_string(),
                        entry.get("total").and_then(Value::as_i64).unwrap_or(0),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    if let Some(limit) = limit {
        ranked.truncate(limit);
    }
    ranked
}

pub(super) fn wallstats_from_dashboard_json(value: &Value) -> Result<wallpaper::WallStats, String> {
    validate_cloud_dashboard(value)?;
    board_from_dashboard(value, Local::now())
}

/// 今日统计（本机与云端同一个 Stats v2 形状）换成壁纸要画的数字。
pub(super) fn board_from_dashboard(
    value: &Value,
    generated_at: DateTime<Local>,
) -> Result<wallpaper::WallStats, String> {
    let today_total = value
        .pointer("/summary/totalTokens")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| {
            "cloud dashboard response has a non-integer summary.totalTokens".to_string()
        })?;
    let today_requests = value
        .pointer("/summary/totalRequests")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| {
            "cloud dashboard response has a non-integer summary.totalRequests".to_string()
        })?;

    let model_ranking = ranked_totals(value.get("models"), Some(5));

    let tool_distribution = ranked_totals(value.get("tools"), None);

    // trends elements use the "HH:00" key (trend_key for range="today"); each
    // element stores per-tool token sums. System-reserved `__*` fields such as
    // `__requests` are metadata, so only non-reserved numeric tool keys belong
    // in the matching hour bucket.
    let mut hourly_trend = vec![0i64; 24];
    if let Some(trends) = value.get("trends").and_then(|v| v.as_array()) {
        for trend in trends {
            if let Some(obj) = trend.as_object() {
                let hour = obj
                    .get("date")
                    .and_then(|d| d.as_str())
                    .and_then(|d| d.get(0..2))
                    .and_then(|h| h.parse::<usize>().ok());
                if let Some(hour) = hour {
                    if hour < 24 {
                        let sum: i64 = obj
                            .iter()
                            .filter(|(k, _)| k.as_str() != "date" && !k.starts_with("__"))
                            .filter_map(|(_, v)| v.as_i64())
                            .sum();
                        hourly_trend[hour] += sum;
                    }
                }
            }
        }
    }

    let heatmap: Vec<(String, i64)> = value
        .get("heatmap")
        .and_then(|v| v.as_object())
        .map(|m| {
            m.iter()
                .map(|(k, v)| (k.clone(), v.as_i64().unwrap_or(0)))
                .collect()
        })
        .unwrap_or_default();

    // T10.195 review P1-1: the dashboard "today" range itself carries no
    // yesterday data, but `get_cloud_stats_for_query_impl` merges
    // `get_usage_comparison_v2`'s response into this same JSON's
    // `comparison` field before it reaches here (`merge_cloud_dashboard`) --
    // that is the "较昨日同期" scalars' real, same-time-of-day source. The
    // previous revision ignored it and always wrote 0/0, which
    // `perform_wallpaper_update`'s cloud branch then overwrote with a whole
    // previous CALENDAR DAY from `fetch_cloud_yesterday`, so the pill showed
    // a percentage against the wrong baseline while still labelled "较昨日
    // 同期".
    let (yesterday_total, yesterday_requests) = cloud_day_over_day_previous_scalars(value);

    Ok(wallpaper::WallStats {
        today_total,
        yesterday_total,
        today_requests,
        yesterday_requests,
        hourly_trend,
        // `fetch_cloud_yesterday` (`get_yesterday_stats`) stays the source
        // for this 24-hour reference curve only: that RPC intentionally
        // reports a whole previous calendar day (supabase/schema.sql), a
        // different comparison from the change pill's scalars above.
        yesterday_hourly_trend: vec![0; 24],
        tool_distribution,
        model_ranking,
        heatmap,
        day_start_hour: 0,
        generated_at,
    })
}

/// Cloud "较昨日同期" scalars from the merged dashboard JSON's `comparison`
/// (T10.195 review P1-1). See `docs/contracts/dashboard-stats-v2.md` §3 for
/// the exact shape: `comparison.window.kind`, `comparison.previous.summary.*`.
/// Returns `(STAT_UNKNOWN, STAT_UNKNOWN)` unless all of the following hold:
/// - `comparison` is present and not null;
/// - `comparison.window.kind == "dayOverDay"` (the wallpaper always queries
///   `range = "today"`, so this is the expected kind, but a missing,
///   malformed or future-kind response must not be misread as one);
/// - `comparison.previous.summary.totalTokens`/`totalRequests` are both
///   present, finite integers.
///
/// When those hold but the previous summary reads back as exactly 0/0, this
/// returns `(STAT_BASELINE_MISSING, STAT_BASELINE_MISSING)` instead (T10.210)
/// — a distinct sentinel from `STAT_UNKNOWN`, see below.
///
/// A previous summary of exactly 0 tokens AND 0 requests is treated as an
/// unprovable baseline, not a real zero (REQUIREMENTS REQ-COMP-01: "云端无法
/// 证明上期基线时显示"基线缺失"") — unlike the local ledger (`local_board`
/// turns it back into a real zero), there is no way here to tell "a genuinely quiet
/// previous period" apart from "the RPC could not compute a baseline". This
/// case now returns `STAT_BASELINE_MISSING`, distinct from `STAT_UNKNOWN`
/// (comparison missing/malformed — the read itself did not produce an
/// answer): `ChangeBadge::classify` shows "基线缺失" for the former and
/// `UNKNOWN_TEXT` ("不可得") for the latter (T10.210; before this the two
/// were the same value and both rendered as "不可得").
fn cloud_day_over_day_previous_scalars(value: &Value) -> (i64, i64) {
    let comparison = value.get("comparison").filter(|value| !value.is_null());
    let is_day_over_day = comparison
        .and_then(|comparison| comparison.pointer("/window/kind"))
        .and_then(Value::as_str)
        == Some("dayOverDay");
    if !is_day_over_day {
        return (wallpaper::STAT_UNKNOWN, wallpaper::STAT_UNKNOWN);
    }
    let previous_tokens = comparison
        .and_then(|comparison| comparison.pointer("/previous/summary/totalTokens"))
        .and_then(Value::as_i64);
    let previous_requests = comparison
        .and_then(|comparison| comparison.pointer("/previous/summary/totalRequests"))
        .and_then(Value::as_i64);
    match (previous_tokens, previous_requests) {
        (Some(0), Some(0)) => (
            wallpaper::STAT_BASELINE_MISSING,
            wallpaper::STAT_BASELINE_MISSING,
        ),
        (Some(tokens), Some(requests)) if tokens >= 0 && requests >= 0 => (tokens, requests),
        _ => (wallpaper::STAT_UNKNOWN, wallpaper::STAT_UNKNOWN),
    }
}

pub(super) async fn fetch_cloud_yesterday(
    app: &AppContext,
    device_filter: &str,
    timezone: &str,
) -> Result<(i64, i64, Vec<i64>), String> {
    let (partition, session_lease) = cloud_cache_partition(app).await?;
    let generation = session_lease.generation;
    let gate_epoch = session_lease.gate_epoch;
    let db_path = app.db_path();
    let partitioned_device =
        format!("{device_filter}\u{1e}{partition}\u{1e}{generation}\u{1e}{gate_epoch}");
    let key =
        cache::CacheKey::with_timezone("cloud_yesterday", "today", &partitioned_device, timezone);

    let json = if let Some(cached) = cache::read(&db_path, &key) {
        session_lease.ensure_current(app)?;
        cached
    } else {
        let fresh = fetch_cloud_yesterday_uncached(app, device_filter, timezone).await?;
        let _ = session_lease.commit_if_current(app, || {
            cache::write(&db_path, &key, &fresh);
            Ok(())
        });
        fresh
    };
    session_lease.ensure_current(app)?;

    // T10.195 review P1-1: an unreadable total/requests becomes unknown, not
    // a fake 0 -- `perform_wallpaper_update`'s cloud branch no longer reads
    // these two return values for the change-pill scalars (that now comes
    // from `wallstats_from_dashboard_json`'s own `comparison` read), but this
    // function's return type keeps them for its other, non-scalar use (the
    // 24-hour reference curve) and must not silently misreport a failed
    // parse as a real zero either.
    let total = json
        .get("total")
        .and_then(|v| v.as_i64())
        .unwrap_or(wallpaper::STAT_UNKNOWN);
    let requests = json
        .get("requests")
        .and_then(|v| v.as_i64())
        .unwrap_or(wallpaper::STAT_UNKNOWN);
    let mut hourly = vec![0i64; 24];
    if let Some(arr) = json.get("hourly").and_then(|v| v.as_array()) {
        for (i, v) in arr.iter().take(24).enumerate() {
            hourly[i] = v.as_i64().unwrap_or(0);
        }
    }
    Ok((total, requests, hourly))
}

/// 向 `get_yesterday_stats` 发一次 POST：带上 apikey / Bearer / JSON 头，并在发出前后各校验一次
/// 会话租约（发出前若已被抢占就不发，发出后若已被抢占就不采用结果）。
///
/// 此前「新签名」与「退回旧签名」两条路径各写一遍逐字相同的八行。
/// 少写一个 header 或漏掉一次租约校验，只在「同步期间会话刚好失效」时暴露，
/// 而那正是最难复现的一类。
async fn post_yesterday_rpc(
    app: &AppContext,
    context: &CloudRpcContext,
    url: &str,
    payload: &Value,
) -> Result<reqwest::Response, String> {
    context.session_lease.ensure_current(app)?;
    let response = context
        .client
        .post(url)
        .header("apikey", &context.config.supabase_key)
        .header(
            "Authorization",
            format!("Bearer {}", context.session.access_token),
        )
        .header("Content-Type", "application/json")
        .json(payload)
        .send()
        .await
        .map_err(|e| format!("Cloud yesterday request failed: {}", e))?;
    context.session_lease.ensure_current(app)?;
    Ok(response)
}

/// Slow path for `fetch_cloud_yesterday`: one POST to the
/// `get_yesterday_stats` RPC. Returns the raw jsonb body so the caller can
/// cache it verbatim.
async fn fetch_cloud_yesterday_uncached(
    app: &AppContext,
    device_filter: &str,
    timezone: &str,
) -> Result<Value, String> {
    let context = CloudRpcContext::for_app(app).await?;

    let url = format!(
        "{}/rest/v1/rpc/get_yesterday_stats",
        context.config.supabase_url
    );
    let payload = json!({
        "p_user": context.session.user_id.clone(),
        "p_machine": device_filter,
        "p_timezone": timezone,
    });

    let res = post_yesterday_rpc(app, &context, &url, &payload).await?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        context.session_lease.ensure_current(app)?;
        if is_missing_rpc_signature(status, &body, "get_yesterday_stats") {
            log::warn!(
                "Supabase get_yesterday_stats timezone signature unavailable; retrying legacy RPC signature."
            );
            let legacy_payload = json!({
                "p_user": context.session.user_id.clone(),
                "p_machine": device_filter,
            });
            let legacy_res = post_yesterday_rpc(app, &context, &url, &legacy_payload).await?;

            if !legacy_res.status().is_success() {
                let legacy_status = legacy_res.status();
                let legacy_body = legacy_res.text().await.unwrap_or_default();
                context.session_lease.ensure_current(app)?;
                return Err(supabase_api_error(legacy_status, legacy_body));
            }

            let value = legacy_res.json().await.map_err(|e| e.to_string())?;
            context.session_lease.ensure_current(app)?;
            return Ok(value);
        }
        return Err(supabase_api_error(status, body));
    }

    let value = res.json().await.map_err(|e| e.to_string())?;
    context.session_lease.ensure_current(app)?;
    Ok(value)
}
