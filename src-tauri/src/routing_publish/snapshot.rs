//! 发布载荷的构建：把网关最近的路由流水与外部直连会话压成一份可上传的快照。
//!
//! 从 `routing_publish.rs` 切出。这一层是**纯变换**：输入是本机已有的 `RoutingFeed` 与
//! `LiveSnapshot`，输出是一份不超过 `MAX_SNAPSHOT_BYTES` 的 JSON，不碰网络、不碰锁、
//! 不碰发布状态机。
//!
//! 三条规则都在这里，改动时看得见：
//!
//! - **只发计数与名字**：模型名经 `via_or_external` 归并，会话原文不出本机；
//! - **窗口**：只取最近 `FLOW_WINDOW_SECS` 内的流水，且最多 `MAX_FLOWS` 条；
//! - **跳数**：一次请求经过的节点最多 `MAX_HOPS` 个，更长的链条尾部丢弃。

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

use chrono::{DateTime, SecondsFormat, Utc};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::gateway::RoutingFeed;
use crate::peer_live::LiveSnapshot;

use super::{
    FLOW_WINDOW_SECS, GROUP_PREFIX, MAX_FLOWS, MAX_HOPS, MAX_SNAPSHOT_BYTES, UNKNOWN_AGENT,
};

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingPublishStatus {
    /// `off` | `signed-out` | `not-deployed` | `ok` | `error` | `starting`
    pub state: &'static str,
    pub last_published_at: Option<String>,
    pub flows: usize,
    pub error: Option<String>,
}

pub(crate) fn status_cell() -> &'static Mutex<RoutingPublishStatus> {
    static STATUS: OnceLock<Mutex<RoutingPublishStatus>> = OnceLock::new();
    STATUS.get_or_init(|| {
        Mutex::new(RoutingPublishStatus {
            state: "off",
            ..Default::default()
        })
    })
}

pub(crate) fn set_status(update: impl FnOnce(&mut RoutingPublishStatus)) {
    let mut guard = status_cell()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    update(&mut guard);
}

pub(crate) fn hex_prefix(input: &str, chars: usize) -> String {
    let digest = Sha256::digest(input.as_bytes());
    let mut out = String::with_capacity(chars);
    for byte in digest.iter() {
        if out.len() >= chars {
            break;
        }
        out.push_str(&format!("{byte:02x}"));
    }
    out.truncate(chars);
    out
}

/// Contract §3.1: the machine name only leaves this computer hashed.
pub fn device_id(user_id: &str, machine: &str) -> String {
    hex_prefix(
        &format!("tokenledger-routing-device-v1\n{user_id}\n{machine}"),
        32,
    )
}

/// Contract §3.2.
pub(crate) fn flow_id(device: &str, source: &str, raw: &str) -> String {
    hex_prefix(
        &format!("tokenledger-routing-flow-v1\n{device}\n{source}\n{raw}"),
        16,
    )
}

pub(crate) fn clip(value: &str, max: usize) -> String {
    let trimmed = value.trim();
    if trimmed.chars().count() <= max {
        return trimmed.to_string();
    }
    trimmed.chars().take(max).collect()
}

pub(crate) fn agent_name(value: Option<&str>) -> String {
    match value.map(str::trim) {
        Some(name) if !name.is_empty() => clip(name, 64),
        _ => UNKNOWN_AGENT.to_string(),
    }
}

pub(crate) fn parse_time(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|time| time.with_timezone(&Utc))
}

pub(crate) fn stamp(time: DateTime<Utc>) -> String {
    time.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn hop_outcome(outcome: &str) -> &'static str {
    match outcome {
        "ok" => "ok",
        "rejected" => "rejected",
        "skipped" => "skipped",
        _ => "failed",
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Hop {
    target: String,
    outcome: &'static str,
    status: Option<u16>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Flow {
    id: String,
    source: &'static str,
    agent: String,
    via: String,
    phase: &'static str,
    at: DateTime<Utc>,
    waiting_on: Option<&'static str>,
    hops: Vec<Hop>,
}

impl Flow {
    fn to_json(&self) -> Value {
        let mut hops: Vec<Hop> = self.hops.clone();
        if hops.len() > MAX_HOPS {
            // Keep the first attempts and the one that ended the request.
            let last = hops.pop().expect("non-empty");
            hops.truncate(MAX_HOPS - 1);
            hops.push(last);
        }
        let hops: Vec<Value> = hops
            .iter()
            .map(|hop| {
                let mut value = json!({ "target": hop.target, "outcome": hop.outcome });
                if let Some(status) = hop.status.filter(|code| (100..=599).contains(code)) {
                    value["status"] = json!(status);
                }
                value
            })
            .collect();
        let mut value = json!({
            "id": self.id,
            "source": self.source,
            "agent": self.agent,
            "via": self.via,
            "phase": self.phase,
            "at": stamp(self.at),
            "hops": hops,
        });
        if let Some(waiting) = self.waiting_on {
            value["waitingOn"] = json!(waiting);
        }
        value
    }
}

pub(crate) fn hop(target: &str, outcome: &'static str, status: Option<u16>) -> Option<Hop> {
    let target = clip(target, 128);
    (!target.is_empty()).then_some(Hop {
        target,
        outcome,
        status,
    })
}

pub(crate) fn flows_from_gateway(feed: &RoutingFeed, device: &str) -> Vec<Flow> {
    let mut agent_by_request: HashMap<&str, &str> = HashMap::new();
    for record in &feed.requests {
        let key = record
            .logical_request_id
            .as_deref()
            .unwrap_or(&record.request_id);
        if let Some(agent) = record.agent.as_deref() {
            agent_by_request.entry(key).or_insert(agent);
        }
    }
    let mut flows = Vec::new();
    for decision in &feed.decisions {
        let Some(at) = parse_time(&decision.ts) else {
            continue;
        };
        let hops: Vec<Hop> = decision
            .attempts
            .iter()
            .filter_map(|attempt| {
                hop(
                    &attempt.member,
                    hop_outcome(attempt.outcome),
                    attempt.status,
                )
            })
            .collect();
        let answered = decision.chosen.is_some() && hops.iter().any(|hop| hop.outcome == "ok");
        flows.push(Flow {
            id: flow_id(device, "tokenledger", &decision.request_id),
            source: "tokenledger",
            agent: agent_name(agent_by_request.get(decision.request_id.as_str()).copied()),
            via: clip(&format!("{GROUP_PREFIX}{}", decision.group), 128),
            // A 2xx means the answer started, not that it finished (design doc).
            phase: if answered { "routed" } else { "failed" },
            at,
            waiting_on: None,
            hops,
        });
    }
    // Direct requests reach the ledger only once they finish; group requests
    // are already covered by their decision.
    for record in feed.requests.iter().filter(|record| record.group.is_none()) {
        let Some(at) = parse_time(&record.ts) else {
            continue;
        };
        let target = format!("{}/{}", record.provider, record.upstream_model);
        let status = (record.status != 0).then_some(record.status);
        flows.push(Flow {
            id: flow_id(device, "tokenledger", &record.request_id),
            source: "tokenledger",
            agent: agent_name(record.agent.as_deref()),
            via: clip(&record.requested_model, 128),
            phase: if record.ok { "done" } else { "failed" },
            at,
            waiting_on: None,
            hops: hop(&target, if record.ok { "ok" } else { "failed" }, status)
                .into_iter()
                .collect(),
        });
    }
    flows
}

pub(crate) fn via_or_external(model: &str) -> String {
    let model = clip(model, 128);
    if model.is_empty() {
        "外部网关".to_string()
    } else {
        model
    }
}

pub(crate) fn flows_from_external(
    live: &LiveSnapshot,
    device: &str,
    now: DateTime<Utc>,
) -> Vec<Flow> {
    let active: Vec<_> = if live.reachable {
        live.active.iter().collect()
    } else {
        Vec::new()
    };
    let active_ids: HashSet<String> = active
        .iter()
        .map(|request| request.id.to_string())
        .collect();
    let mut flows = Vec::new();
    for route in live
        .recent
        .iter()
        .filter(|route| !active_ids.contains(&route.id))
    {
        let Some(at) = parse_time(&route.ended) else {
            continue;
        };
        let hops: Vec<Hop> = route
            .attempts
            .iter()
            .filter_map(|attempt| {
                let target = if route.model.trim().is_empty() {
                    attempt.provider.clone()
                } else {
                    format!("{}/{}", attempt.provider, route.model)
                };
                hop(&target, hop_outcome(attempt.outcome), attempt.status)
            })
            .collect();
        let ok = hops.iter().any(|hop| hop.outcome == "ok");
        flows.push(Flow {
            id: flow_id(device, "external", &route.id),
            source: "external",
            agent: agent_name(Some(&route.agent)),
            via: via_or_external(&route.model),
            phase: if ok { "done" } else { "failed" },
            at,
            waiting_on: None,
            hops,
        });
    }
    for request in active {
        let at = parse_time(&request.started)
            .unwrap_or_else(|| now - chrono::Duration::milliseconds(request.ms.max(0)));
        let target = if request.provider.trim().is_empty() {
            String::new()
        } else if request.model.trim().is_empty() {
            request.provider.clone()
        } else {
            format!("{}/{}", request.provider, request.model)
        };
        flows.push(Flow {
            id: flow_id(device, "external", &request.id.to_string()),
            source: "external",
            agent: agent_name(Some(&request.agent)),
            via: via_or_external(&request.model),
            phase: "inflight",
            at,
            waiting_on: match request.phase.as_str() {
                "slot" => Some("slot"),
                "rpm" => Some("rpm"),
                "upstream" => Some("upstream"),
                _ => None,
            },
            hops: hop(&target, "pending", None).into_iter().collect(),
        });
    }
    flows
}

/// The gateway read: its feed, or why it could not be read.
pub type FeedRead = Result<RoutingFeed, String>;

/// Builds the contract §3 snapshot. Pure, so the redaction rules are testable.
pub fn build_snapshot(
    device: &str,
    feed: &FeedRead,
    external: Option<&LiveSnapshot>,
    now: DateTime<Utc>,
) -> Value {
    let mut sources = Vec::new();
    let mut flows = Vec::new();
    match feed {
        Ok(feed) => {
            sources.push(if feed.running {
                json!({ "id": "tokenledger", "reachable": true })
            } else {
                json!({ "id": "tokenledger", "reachable": false, "note": "网关未运行" })
            });
            flows.extend(flows_from_gateway(feed, device));
        }
        // The read error can name local paths; the note says only what failed.
        Err(_) => sources.push(
            json!({ "id": "tokenledger", "reachable": false, "note": "读取网关路由记录失败" }),
        ),
    }
    if let Some(live) = external {
        // Users without an external gateway should not see it reported as stopped.
        if live.reachable || !live.recent.is_empty() {
            sources.push(if live.reachable {
                json!({ "id": "external", "reachable": true })
            } else {
                json!({ "id": "external", "reachable": false, "note": "外部网关未运行" })
            });
            flows.extend(flows_from_external(live, device, now));
        }
    }

    let oldest = now - chrono::Duration::seconds(FLOW_WINDOW_SECS);
    flows.retain(|flow| flow.phase == "inflight" || flow.at >= oldest);
    flows.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.id.cmp(&b.id)));
    let mut seen = HashSet::new();
    flows.retain(|flow| seen.insert(flow.id.clone()));
    flows.truncate(MAX_FLOWS);

    let mut snapshot = json!({
        "v": 1,
        "generatedAt": stamp(now),
        "sources": sources,
        "flows": flows.iter().map(Flow::to_json).collect::<Vec<_>>(),
    });
    // Long labels can still exceed the server's limit: drop the oldest flows.
    while crate::cloud_snapshot::server_text_len(&snapshot) > MAX_SNAPSHOT_BYTES {
        let Some(list) = snapshot["flows"].as_array_mut() else {
            break;
        };
        if list.pop().is_none() {
            break;
        }
    }
    snapshot
}
