//! Publishes only hourly aggregates, under the device that made the calls.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_sync::gateway_cloud::{self, Aggregate};
use crate::peer_sync;
use crate::pricing::estimate_cost_at;
use crate::usage::peer_shared;

const RPC: &str = "sync_shared_usage_v1";
const BATCH: usize = 250;

fn valid_source(source: &str) -> bool {
    !source.is_empty()
        && source.len() <= 64
        && source
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub(super) fn aggregates(
    calls: &[peer_shared::SharedCall],
    local_source: Option<&str>,
    prices: &Value,
) -> BTreeMap<String, Vec<Aggregate>> {
    let uploadable = calls.iter().filter(|call| {
        Some(call.computer.as_str()) != local_source
            && valid_source(&call.computer)
            && chrono::NaiveDateTime::parse_from_str(&call.source_hour, "%Y-%m-%d %H:%M:%S")
                .is_ok_and(|time| {
                    use chrono::Timelike;
                    time.minute() == 0 && time.second() == 0
                })
    });
    let distinct = peer_shared::distinct_calls(uploadable);
    let mut groups = BTreeMap::new();
    for call in &distinct {
        let agent = call.agent.to_ascii_lowercase();
        let tool = crate::usage::overlay_row::tool_for_agent(Some(&agent));
        let entry = groups
            .entry((&call.computer, tool.clone(), &call.model, &call.source_hour))
            .or_insert_with(|| Aggregate {
                tool: tool.clone(),
                model: call.model.clone(),
                hour: call.source_hour.clone(),
                machine_id: peer_shared::machine_id(&call.computer),
                input_tokens: 0,
                output_tokens: 0,
                cached_tokens: 0,
                cache_write_tokens: 0,
                cache_write_known: true,
                requests: 0,
                gateway_requests: 0,
                cost_usd: 0.0,
            });
        entry.input_tokens = entry.input_tokens.saturating_add(call.input);
        entry.output_tokens = entry.output_tokens.saturating_add(call.out);
        entry.cached_tokens = entry
            .cached_tokens
            .saturating_add(call.cache_read)
            .saturating_add(call.cache_write);
        entry.cache_write_tokens = entry.cache_write_tokens.saturating_add(call.cache_write);
        entry.cache_write_known &= crate::usage::cache_split_is_proven(
            call.cache_read.saturating_add(call.cache_write),
            call.cache_write,
            call.cache_write_known.then_some(true),
        );
        entry.requests += 1;
        entry.gateway_requests += 1;
        entry.cost_usd += estimate_cost_at(
            prices,
            &tool,
            &call.model,
            &call.source_hour,
            call.input,
            call.out,
            call.cache_read,
            call.cache_write,
        );
    }
    let mut by_source: BTreeMap<String, Vec<Aggregate>> = BTreeMap::new();
    for ((source, ..), aggregate) in groups {
        by_source.entry(source.clone()).or_default().push(aggregate);
    }
    by_source
}

pub(super) fn payload(row: &Aggregate) -> Value {
    json!({
        "tool": row.tool, "model": row.model, "timestamp": row.hour,
        "input_tokens": row.input_tokens, "output_tokens": row.output_tokens,
        "cached_tokens": row.cached_tokens, "cache_write_tokens": row.cache_write_tokens,
        "cache_write_known": row.cache_write_known,
        "cost_usd": row.cost_usd, "requests": row.requests,
    })
}

/// 每一行都带 `cache_write_known`，云端只在同时看到来源请求头时才收下它。
/// 还没升级的云端会忽略这个字段和请求头，照旧写入。
fn upload_request(
    client: &reqwest::Client,
    url: &str,
    key: &str,
    access_token: &str,
    body: &Value,
) -> reqwest::RequestBuilder {
    crate::cloud_session::rpc_request(client, url, key, access_token, RPC, body).header(
        gateway_cloud::CACHE_PROVENANCE_HEADER,
        gateway_cloud::cache_provenance(true),
    )
}

#[derive(Default)]
pub(super) struct Outcome {
    pub changed: usize,
    pub warning: Option<String>,
}

pub(super) async fn sync(
    app: &AppContext,
    sync: &crate::cloud_sync::session::SyncSession,
) -> Result<Outcome, String> {
    let db_path = &sync.db_path;
    let config = &sync.config;
    let session = &sync.session;
    let lease = &sync.session_lease;
    let device = sync.fallback_machine.as_str();
    let local = peer_sync::shared::local_computer().filter(|id| valid_source(id));
    let selected: BTreeSet<_> = peer_sync::shared_selection(app.app_data_dir())
        .into_iter()
        .collect();
    let calls: Vec<_> = if selected.is_empty() {
        Vec::new()
    } else {
        peer_shared::read_calls(db_path)?
            .into_iter()
            .filter(|call| selected.contains(&call.computer))
            .collect()
    };
    let mut outcome = Outcome::default();
    if calls.iter().any(|call| call.source_hour.is_empty()) {
        outcome.warning = Some(msg!(
            "请重新拉取共享用量，再同步到云端。",
            "Fetch the shared usage again, then sync it to the cloud."
        ));
    }
    if local.is_none() && calls.is_empty() {
        return Ok(outcome);
    }
    if !crate::device_identity::is_valid(device) {
        return Err(msg!(
            "本机设备 ID 不可用，暂时无法同步共享用量。",
            "This computer’s device ID is not available, so shared usage cannot be synced right now."
        ));
    }
    let client = crate::cloud_session::cloud_client_builder(std::time::Duration::from_secs(10))
        .build()
        .map_err(|_| {
            pick!(
                "无法初始化共享用量同步。",
                "Could not start shared usage sync."
            )
        })?;
    let transmit = |body: Value| {
        let req = upload_request(
            &client,
            &config.supabase_url,
            &config.supabase_key,
            &session.access_token,
            &body,
        );
        async move {
            lease.ensure_current(app)?;
            let response = req.send().await.map_err(|_| {
                msg!(
                    "共享用量上传失败，请重试。",
                    "Uploading shared usage failed. Try again."
                )
            })?;
            let status = response.status();
            let body = response.text().await.map_err(|_| {
                msg!(
                    "无法读取共享用量上传回执。",
                    "Could not read the shared usage upload receipt."
                )
            })?;
            lease.ensure_current(app)?;
            if status.is_success() {
                return serde_json::from_str::<i64>(&body).map(Some).map_err(|_| {
                    msg!(
                        "共享用量上传回执无效。",
                        "The shared usage upload receipt is invalid."
                    )
                });
            }
            if crate::cloud_session::is_missing_rpc_signature(status, &body, RPC) {
                return Ok(None);
            }
            Err(msg!(
                "共享用量上传失败（HTTP {}）。",
                "Uploading shared usage failed (HTTP {}).",
                status.as_u16()
            ))
        }
    };
    if let Some(source) = &local {
        let result = transmit(
            json!({"p_source": source, "p_device": device, "p_rows": [], "p_direct": true}),
        )
        .await?;
        match result {
            Some(count) => outcome.changed += count.max(0) as usize,
            None => {
                if !calls.is_empty() {
                    outcome.warning = Some(msg!(
                        "共享用量等待云端数据库升级。",
                        "Shared usage is waiting for a cloud database upgrade."
                    ));
                }
                return Ok(outcome);
            }
        }
    }
    let prices = crate::pricing::load_prices(app);
    for (source, rows) in aggregates(&calls, local.as_deref(), &prices) {
        for batch in rows.chunks(BATCH) {
            let rows: Vec<Value> = batch.iter().map(payload).collect();
            match transmit(
                json!({"p_source": source, "p_device": device, "p_rows": rows, "p_direct": false}),
            )
            .await
            {
                Ok(Some(-1)) => {
                    outcome.warning = Some(msg!(
                        "部分共享设备由另一台桌面端代传。",
                        "Another desktop is uploading for some of the shared devices."
                    ));
                    break;
                }
                Ok(Some(count)) => outcome.changed += count.max(0) as usize,
                Ok(None) => {
                    outcome.warning = Some(msg!(
                        "共享用量等待云端数据库升级。",
                        "Shared usage is waiting for a cloud database upgrade."
                    ));
                    return Ok(outcome);
                }
                Err(error) => {
                    lease.ensure_current(app)?;
                    outcome.warning = Some(error);
                    return Ok(outcome);
                }
            }
        }
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buckets_follow_source_time_and_count_each_call_once_per_computer() {
        let parse = |source, hour, rid| {
            peer_shared::parse_call(
                source,
                &json!({
                    "t": hour, "rid": rid, "agent": "claude-code", "model": "example",
                    "in": 12, "out": 3, "cache_read": 7, "cache_write": 2,
                    "session": "private", "provider": "private"
                }),
            )
            .unwrap()
        };
        let first = parse("ab", "2026-11-18T04:27:00+05:30", "one");
        let second = parse("ab", "2026-11-18T04:59:00+05:30", "two");
        let self_call = parse("cd", "2026-11-18T04:27:00+05:30", "one");
        let mut legacy = parse("ef", "2026-11-18T04:27:00+00:00", "one");
        legacy.source_hour.clear();
        let grouped = aggregates(
            &[first.clone(), first, second, self_call, legacy],
            Some("cd"),
            &json!({}),
        );
        assert_eq!(grouped.len(), 1);
        let rows = &grouped["ab"];
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!(row.hour, "2026-11-18 04:00:00");
        assert_eq!(row.machine_id, "peer:ab");
        assert_eq!(row.tool, "claude");
        assert_eq!(
            (
                row.input_tokens,
                row.output_tokens,
                row.cached_tokens,
                row.cache_write_tokens,
                row.requests
            ),
            (24, 6, 18, 4, 2)
        );
        let wire = payload(row);
        for field in ["session_id", "provider", "rid", "user_id", "key"] {
            assert!(wire.get(field).is_none());
        }
    }

    #[test]
    fn cache_write_is_known_only_when_every_call_in_the_hour_stated_it() {
        let call = |rid: &str, cache_read: i64, cache_write: Option<i64>| {
            let mut value = json!({
                "t": "2026-11-18T04:27:00+00:00", "rid": rid, "agent": "claude-code",
                "model": "example", "in": 12, "out": 3, "cache_read": cache_read
            });
            if let Some(tokens) = cache_write {
                value["cache_write"] = json!(tokens);
            }
            peer_shared::parse_call("ab", &value).unwrap()
        };
        let known = |calls: &[peer_shared::SharedCall]| {
            payload(&aggregates(calls, None, &json!({}))["ab"][0])["cache_write_known"].clone()
        };
        let stated_zero = call("one", 7, Some(0));
        let missing = call("two", 7, None);
        assert_eq!(known(std::slice::from_ref(&stated_zero)), true);
        assert_eq!(known(&[call("three", 0, None)]), true);
        assert_eq!(known(std::slice::from_ref(&missing)), false);
        assert_eq!(known(&[stated_zero.clone(), missing]), false);

        // 同一调用的两份记录：谁先到都一样，且只计一次。
        let unstated = call("one", 7, None);
        for copies in [
            [stated_zero.clone(), unstated.clone()],
            [unstated, stated_zero.clone()],
        ] {
            let row = payload(&aggregates(&copies, None, &json!({}))["ab"][0]);
            assert_eq!(row["cache_write_known"], true);
            assert_eq!(row["requests"], 1);
            assert_eq!(row["cached_tokens"], 7);
        }

        let mut stored = serde_json::to_value(stated_zero).unwrap();
        stored.as_object_mut().unwrap().remove("cache_write_known");
        let kept_by_an_older_version = serde_json::from_value(stored).unwrap();
        assert_eq!(known(&[kept_by_an_older_version]), false);
    }

    #[test]
    fn uploads_carry_the_cache_provenance_header() {
        let request = upload_request(
            &reqwest::Client::new(),
            "https://example.invalid",
            "key",
            "token",
            &json!({"p_rows": []}),
        )
        .build()
        .unwrap();
        assert_eq!(
            request.headers()[gateway_cloud::CACHE_PROVENANCE_HEADER],
            "1"
        );
    }
}
