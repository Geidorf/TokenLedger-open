//! Routing groups (T10.267, U-91): several `provider/model` members behind one
//! virtual model `group/<id>`. Members are picked by deterministic rules,
//! then session affinity, then the group strategy; no model is asked to
//! classify intent. Groups live in `routing-v1.json`; decisions are kept in a
//! small in-memory ring for the UI.

use super::lock;
use crate::poisoned_lock;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::store::{valid_id, write_json_atomic};

pub const GROUP_PREFIX: &str = "group/";
const STORE_FILE: &str = "routing-v1.json";
const STORE_SCHEMA_VERSION: u8 = 1;
const MAX_GROUPS: usize = 64;
const MAX_MEMBERS: usize = 16;
const MAX_RULES: usize = 32;
const MAX_TTL_SECS: u64 = 7 * 24 * 3600;
const MAX_AFFINITY_ENTRIES: usize = 10_000;
const MAX_DECISIONS: usize = 200;
/// A member that failed moves behind the others for 30 s, doubling per
/// consecutive failure up to 5 min. Failures that waiting does not fix (no
/// credit, bad key, wrong address) start at the maximum.
const COOLDOWN_BASE_SECS: u64 = 30;
const COOLDOWN_MAX_SECS: u64 = 300;
const MAX_SCAN_DEPTH: usize = 64;
const MAX_WEIGHT: u32 = 100;
/// Group levels below the requested one: group → subgroup → sub-subgroup.
const MAX_NEST_DEPTH: usize = 2;
/// Codex's local compaction prompt; seen in codex-cli 0.160.
const COMPACT_MARKERS: &[&str] = &["CONTEXT CHECKPOINT COMPACTION"];
const IMAGE_TYPES: &[&str] = &["input_image", "image_url", "image"];

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Strategy {
    /// Members in order; the next one on failure.
    Failover,
    /// Round-robin start, then the following members on failure.
    Rotate,
    /// Always `manualMember`, no failover.
    Manual,
    /// Smooth weighted round-robin start by `weights`, then the remaining
    /// members by weight on failure.
    Weighted,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RuleCondition {
    HasImage,
    InputCharsOver {
        chars: u64,
    },
    ReasoningEffort {
        efforts: Vec<String>,
    },
    Agent {
        agents: Vec<String>,
    },
    /// Local time `HH:MM`, start inclusive, end exclusive; wraps midnight.
    TimeWindow {
        start: String,
        end: String,
    },
    Compact,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RoutingRule {
    pub condition: RuleCondition,
    pub member: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RoutingGroup {
    pub id: String,
    pub name: String,
    pub strategy: Strategy,
    pub members: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manual_member: Option<String>,
    #[serde(default)]
    pub rules: Vec<RoutingRule>,
    /// Member → weight 1–100 for `weighted`; a missing member weighs 1.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub weights: BTreeMap<String, u32>,
    /// 0 turns session affinity off.
    #[serde(default = "default_ttl")]
    pub session_ttl_secs: u64,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

fn default_ttl() -> u64 {
    3600
}

fn default_enabled() -> bool {
    true
}

impl RoutingGroup {
    pub fn model_name(&self) -> String {
        format!("{GROUP_PREFIX}{}", self.id)
    }

    fn weight(&self, member: &str) -> u32 {
        self.weights.get(member).copied().unwrap_or(1)
    }
}

/// The member index for `turn` in a smooth weighted round-robin over
/// `weights`: each cycle of `sum(weights)` turns gives every member exactly
/// its weight, spread out instead of in bursts.
pub fn weighted_index(weights: &[u32], turn: usize) -> usize {
    let total: i64 = weights.iter().map(|w| i64::from(*w)).sum();
    if total == 0 {
        return 0;
    }
    let mut current = vec![0i64; weights.len()];
    let mut picked = 0;
    for _ in 0..=(turn % total as usize) {
        for (slot, weight) in current.iter_mut().zip(weights) {
            *slot += i64::from(*weight);
        }
        picked = (0..current.len())
            .max_by_key(|&index| (current[index], std::cmp::Reverse(index)))
            .unwrap_or(0);
        current[picked] -= total;
    }
    picked
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RouteAttempt {
    pub member: String,
    /// `ok` | `rejected` (the request itself was refused, e.g. 400) |
    /// `failed` (this member could not serve it) | `skipped` (member unusable).
    pub outcome: &'static str,
    pub status: Option<u16>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RouteDecision {
    pub ts: String,
    pub request_id: String,
    pub group: String,
    pub session: Option<String>,
    /// `rule` | `affinity` | `failover` | `rotate` | `manual` | `weighted`
    pub reason: &'static str,
    pub detail: String,
    pub chosen: Option<String>,
    pub attempts: Vec<RouteAttempt>,
    /// Why each group member was chosen, tried, passed over or left out:
    /// candidates in plan order, then members outside the plan.
    pub trace: Vec<MemberTrace>,
}

/// One group member's part in a decision. `verdict` is `chosen` | `failed`
/// | `rejected` | `skipped` | `not_reached` | `excluded`; `reasons` are
/// machine codes (see `docs/design/routing-decision-trace-v1.md`), `detail` a
/// short human note.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemberTrace {
    pub member: String,
    /// Position among the candidates; `None` when left out of the plan.
    pub rank: Option<u8>,
    pub verdict: &'static str,
    pub reasons: Vec<&'static str>,
    pub detail: Option<String>,
}

/// A member the plan left out before any try (e.g. cooling down or out of
/// quota), with a reason code from the trace table.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Exclusion {
    pub member: String,
    pub reason: &'static str,
    pub detail: Option<String>,
}

/// A member that recently failed and is tried after the others for now.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolingMember {
    pub member: String,
    pub remaining_secs: u64,
    /// Consecutive failures behind the current cooldown.
    pub failures: u32,
}

/// How long a failed member should rest, besides the doubling backoff.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pause {
    /// Transient (5xx, connection): backoff alone.
    Backoff,
    /// Upstream named a wait in `Retry-After`.
    AtLeast(u64),
    /// No credit, bad key, wrong address: only the user can fix it.
    NeedsAttention,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Features {
    pub has_image: bool,
    pub input_chars: u64,
    pub reasoning_effort: Option<String>,
    pub agent: Option<String>,
    pub local_minutes: u32,
    pub compact: bool,
}

fn scan(value: &Value, depth: usize, out: &mut Features) {
    if depth > MAX_SCAN_DEPTH {
        return;
    }
    match value {
        Value::String(text) => {
            if text.starts_with("data:") {
                return;
            }
            out.input_chars += text.chars().count() as u64;
            if !out.compact && COMPACT_MARKERS.iter().any(|marker| text.contains(marker)) {
                out.compact = true;
            }
        }
        Value::Array(items) => items.iter().for_each(|item| scan(item, depth + 1, out)),
        Value::Object(map) => {
            if map.contains_key("image_url")
                || map
                    .get("type")
                    .and_then(Value::as_str)
                    .is_some_and(|kind| IMAGE_TYPES.contains(&kind))
            {
                out.has_image = true;
            }
            for (key, item) in map {
                if !matches!(
                    key.as_str(),
                    "image_url" | "type" | "id" | "call_id" | "role" | "status"
                ) {
                    scan(item, depth + 1, out);
                }
            }
        }
        _ => {}
    }
}

impl Features {
    /// Works on Responses (`input`, `instructions`, `reasoning.effort`) and
    /// Chat (`messages`, `reasoning_effort`) bodies alike.
    pub fn extract(payload: &Value, agent: Option<&str>, local_minutes: u32) -> Self {
        let mut features = Self {
            agent: agent.map(str::to_string),
            local_minutes,
            reasoning_effort: payload
                .pointer("/reasoning/effort")
                .or_else(|| payload.get("reasoning_effort"))
                .and_then(Value::as_str)
                .map(str::to_ascii_lowercase),
            ..Self::default()
        };
        for key in ["instructions", "input", "messages"] {
            if let Some(value) = payload.get(key) {
                scan(value, 0, &mut features);
            }
        }
        features
    }
}

/// A conversation key from the body, for clients that send no session
/// header: Responses `prompt_cache_key`, or the session inside Anthropic
/// `metadata.user_id` (a JSON object with `session_id`, or a legacy
/// `…_session_<id>` string). Only used to pin routing, never recorded.
pub fn body_session(payload: &Value) -> Option<String> {
    let clip = |text: &str| -> Option<String> {
        let text = text.trim();
        (!text.is_empty()).then(|| text.chars().take(128).collect())
    };
    if let Some(key) = payload.get("prompt_cache_key").and_then(Value::as_str) {
        return clip(key);
    }
    let user = payload
        .pointer("/metadata/user_id")
        .and_then(Value::as_str)?;
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(user) {
        return map.get("session_id").and_then(Value::as_str).and_then(clip);
    }
    user.rsplit_once("_session_").and_then(|(_, id)| clip(id))
}

fn parse_minutes(text: &str) -> Option<u32> {
    let (hour, minute) = text.split_once(':')?;
    if hour.len() != 2 || minute.len() != 2 {
        return None;
    }
    let (hour, minute): (u32, u32) = (hour.parse().ok()?, minute.parse().ok()?);
    (hour < 24 && minute < 60).then_some(hour * 60 + minute)
}

impl RuleCondition {
    fn matches(&self, features: &Features) -> bool {
        match self {
            Self::HasImage => features.has_image,
            Self::InputCharsOver { chars } => features.input_chars > *chars,
            Self::ReasoningEffort { efforts } => features
                .reasoning_effort
                .as_ref()
                .is_some_and(|effort| efforts.iter().any(|item| item == effort)),
            Self::Agent { agents } => features
                .agent
                .as_ref()
                .is_some_and(|agent| agents.iter().any(|item| item == agent)),
            Self::TimeWindow { start, end } => {
                let (Some(start), Some(end)) = (parse_minutes(start), parse_minutes(end)) else {
                    return false;
                };
                let now = features.local_minutes;
                if start < end {
                    (start..end).contains(&now)
                } else {
                    now >= start || now < end
                }
            }
            Self::Compact => features.compact,
        }
    }

    fn describe(&self) -> String {
        match self {
            Self::HasImage => msg!("含图片输入", "Has image input"),
            Self::InputCharsOver { chars } => {
                msg!("输入超过 {chars} 字符", "Input over {chars} characters")
            }
            Self::ReasoningEffort { efforts } => {
                msg!("推理强度 {}", "Reasoning effort {}", efforts.join("/"))
            }
            Self::Agent { agents } => format!("Agent {}", agents.join("/")),
            Self::TimeWindow { start, end } => {
                msg!("时间段 {start}–{end}", "Time window {start}–{end}")
            }
            Self::Compact => msg!("compact 请求", "Compact request"),
        }
    }

    fn validate(&self) -> Result<(), String> {
        let short_list = |items: &[String], what: &str| {
            if items.is_empty()
                || items.len() > 16
                || items.iter().any(|item| {
                    item.is_empty()
                        || item.len() > 32
                        || item
                            .chars()
                            .any(|c| !(c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'))
                })
            {
                Err(msg!(
                    "{what}需要 1–16 个小写标识。",
                    "{what} needs 1–16 lowercase identifiers."
                ))
            } else {
                Ok(())
            }
        };
        match self {
            Self::HasImage | Self::Compact => Ok(()),
            Self::InputCharsOver { chars } if *chars == 0 => Err(msg!(
                "输入长度阈值需要大于 0。",
                "The input length threshold must be greater than 0."
            )),
            Self::InputCharsOver { .. } => Ok(()),
            Self::ReasoningEffort { efforts } => {
                short_list(efforts, pick!("推理强度", "Reasoning effort"))
            }
            Self::Agent { agents } => short_list(agents, "Agent "),
            Self::TimeWindow { start, end } => match (parse_minutes(start), parse_minutes(end)) {
                (Some(start), Some(end)) if start != end => Ok(()),
                _ => Err(msg!(
                    "时间段需要写成不同的 HH:MM。",
                    "The time window needs two different HH:MM times."
                )),
            },
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Plan {
    /// `provider/model` leaves once [`Router::plan`] has expanded subgroups.
    pub candidates: Vec<String>,
    /// Per candidate, the innermost subgroup it came from (`None` = direct).
    pub via: Vec<Option<String>>,
    pub reason: &'static str,
    pub detail: String,
    /// Members dropped before any try; the trace explains each one.
    pub excluded: Vec<Exclusion>,
    /// Candidates whose provider is over its budget; tried last.
    pub over_budget: Vec<String>,
}

impl Plan {
    pub fn is_rule(&self) -> bool {
        self.reason == "rule"
    }
}

/// Pure selection: first matching rule, else a live affinity, else the
/// strategy. Failover and rotate append the remaining members as fallbacks.
pub fn plan_members(
    group: &RoutingGroup,
    features: &Features,
    affinity: Option<&str>,
    rotation: usize,
) -> Plan {
    let members = &group.members;
    let (primary, reason, detail) = if let Some(rule) = group
        .rules
        .iter()
        .find(|rule| members.contains(&rule.member) && rule.condition.matches(features))
    {
        (rule.member.clone(), "rule", rule.condition.describe())
    } else if let Some(member) = affinity.filter(|member| members.iter().any(|m| m == member)) {
        (
            member.to_string(),
            "affinity",
            msg!(
                "同一会话沿用上次成员",
                "Same session, same member as last time"
            ),
        )
    } else {
        match group.strategy {
            Strategy::Failover => (members[0].clone(), "failover", msg!("按顺序", "In order")),
            Strategy::Rotate => (
                members[rotation % members.len()].clone(),
                "rotate",
                msg!("轮询", "Round robin"),
            ),
            Strategy::Manual => (
                group
                    .manual_member
                    .clone()
                    .unwrap_or_else(|| members[0].clone()),
                "manual",
                msg!("固定成员", "Pinned member"),
            ),
            Strategy::Weighted => {
                let weights: Vec<u32> = members.iter().map(|m| group.weight(m)).collect();
                let index = weighted_index(&weights, rotation);
                let total: u32 = weights.iter().sum();
                (
                    members[index].clone(),
                    "weighted",
                    msg!("加权 {}/{total}", "Weight {}/{total}", weights[index]),
                )
            }
        }
    };
    let start = members.iter().position(|m| *m == primary).unwrap_or(0);
    let candidates = match group.strategy {
        Strategy::Manual => vec![primary],
        Strategy::Failover => std::iter::once(primary.clone())
            .chain(members.iter().filter(|m| **m != primary).cloned())
            .collect(),
        Strategy::Rotate => (0..members.len())
            .map(|offset| members[(start + offset) % members.len()].clone())
            .collect(),
        Strategy::Weighted => {
            let mut rest: Vec<&String> = members.iter().filter(|m| **m != primary).collect();
            rest.sort_by_key(|m| std::cmp::Reverse(group.weight(m)));
            std::iter::once(primary.clone())
                .chain(rest.into_iter().cloned())
                .collect()
        }
    };
    Plan {
        via: vec![None; candidates.len()],
        candidates,
        reason,
        detail,
        excluded: Vec::new(),
        over_budget: Vec::new(),
    }
}

/// The reason once the pinned or rule-picked leader gave way to the strategy.
fn strategy_reason(reason: &'static str, strategy: Strategy) -> &'static str {
    match (reason, strategy) {
        ("affinity" | "rule", Strategy::Failover) => "failover",
        ("affinity" | "rule", Strategy::Rotate) => "rotate",
        ("affinity" | "rule", Strategy::Weighted) => "weighted",
        _ => reason,
    }
}

/// Moves the flagged candidates behind the rest, keeping both orders. Returns
/// the leader that lost its place; nothing moves when all or none are flagged.
fn move_back(plan: &mut Plan, flagged: &[bool]) -> Option<String> {
    if !flagged.contains(&true) || !flagged.contains(&false) {
        return None;
    }
    let first = flagged[0].then(|| plan.candidates[0].clone());
    let rows = plan.candidates.drain(..).zip(plan.via.drain(..));
    let (back, front): (Vec<_>, Vec<_>) = rows.zip(flagged).partition(|(_, flagged)| **flagged);
    for ((member, via), _) in front.into_iter().chain(back) {
        plan.candidates.push(member);
        plan.via.push(via);
    }
    first
}

const DETAIL_CHARS: usize = 200;

fn primary_code(reason: &str) -> &'static str {
    match reason {
        "rule" => "rule_match",
        "affinity" => "affinity",
        "failover" => "strategy_first",
        "rotate" => "rotate_turn",
        "weighted" => "weighted_pick",
        "manual" => "manual_pick",
        _ => "strategy_first",
    }
}

pub(super) fn mentions_quota(error: Option<&str>) -> bool {
    error.is_some_and(|text| {
        let text = text.to_ascii_lowercase();
        ["quota", "billing", "credit", "余额", "额度"]
            .iter()
            .any(|word| text.contains(word))
    })
}

/// Reason codes for a member's own try, read from its outcome and status.
fn attempt_code(attempt: &RouteAttempt) -> &'static str {
    let error = attempt.error.as_deref();
    match (attempt.outcome, attempt.status) {
        ("ok", _) => "answered",
        ("failed", Some(402)) => "quota_exhausted",
        ("failed", Some(429)) if mentions_quota(error) => "quota_exhausted",
        ("failed", Some(429)) => "rate_limited",
        ("failed", Some(401 | 403)) => "auth_failed",
        ("failed", Some(404)) => "upstream_rejected",
        ("failed", None) => "connect_failed",
        ("failed", _) => "upstream_failed",
        ("rejected", _) => "upstream_rejected",
        ("skipped", None) => "provider_missing",
        ("skipped", Some(401)) => "key_missing",
        ("skipped", Some(400)) => "protocol_unsupported",
        ("skipped", _) => "credential_unavailable",
        _ => "unknown",
    }
}

fn clip(text: &str) -> String {
    text.chars().take(DETAIL_CHARS).collect()
}

/// Pure: explains every group member for one decision. Candidates come
/// first in plan order (why it was ranked there, then how its try went),
/// then members the plan left out.
pub fn build_trace(
    group: &RoutingGroup,
    plan: &Plan,
    attempts: &[RouteAttempt],
) -> Vec<MemberTrace> {
    let mut trace: Vec<MemberTrace> = plan
        .candidates
        .iter()
        .enumerate()
        .map(|(index, member)| {
            let mut reasons = vec![if index == 0 {
                primary_code(plan.reason)
            } else {
                "fallback"
            }];
            if plan.via.get(index).is_some_and(Option::is_some) {
                reasons.push("nested");
            }
            if plan.over_budget.contains(member) {
                reasons.push("over_budget");
            }
            let attempt = attempts.iter().find(|attempt| attempt.member == *member);
            let (verdict, detail) = match attempt {
                Some(attempt) => {
                    reasons.push(attempt_code(attempt));
                    let verdict = if attempt.outcome == "ok" {
                        "chosen"
                    } else {
                        attempt.outcome
                    };
                    let detail = match (&attempt.error, index) {
                        (Some(error), _) => Some(clip(error)),
                        (None, 0) => Some(clip(&plan.detail)),
                        (None, _) => None,
                    };
                    (verdict, detail)
                }
                None => {
                    reasons.push("not_reached");
                    ("not_reached", (index == 0).then(|| clip(&plan.detail)))
                }
            };
            MemberTrace {
                member: member.clone(),
                rank: u8::try_from(index).ok(),
                verdict,
                reasons,
                detail,
            }
        })
        .collect();
    for member in &group.members {
        let excluded = plan.excluded.iter().any(|item| item.member == *member);
        // An expanded subgroup shows up as its leaves above.
        if plan.candidates.contains(member) || (subgroup_id(member).is_some() && !excluded) {
            continue;
        }
        let (reason, detail) = match plan.excluded.iter().find(|item| item.member == *member) {
            Some(item) => (item.reason, item.detail.as_deref().map(clip)),
            None if group.strategy == Strategy::Manual => (
                "manual_only",
                Some(msg!("固定分配只用一个成员", "Pinned to one member")),
            ),
            None => ("not_planned", None),
        };
        trace.push(MemberTrace {
            member: member.clone(),
            rank: None,
            verdict: "excluded",
            reasons: vec![reason],
            detail,
        });
    }
    // Exclusions from inside subgroups, which are not members here.
    for item in &plan.excluded {
        if !trace.iter().any(|row| row.member == item.member) {
            trace.push(MemberTrace {
                member: item.member.clone(),
                rank: None,
                verdict: "excluded",
                reasons: vec![item.reason],
                detail: item.detail.as_deref().map(clip),
            });
        }
    }
    trace
}

fn subgroup_id(member: &str) -> Option<&str> {
    member.strip_prefix(GROUP_PREFIX)
}

/// Checks the nesting across a whole set of groups: every `group/<id>`
/// member exists, there is no cycle, and no chain is deeper than
/// [`MAX_NEST_DEPTH`].
pub fn validate_nesting(groups: &[RoutingGroup]) -> Result<(), String> {
    fn depth<'a>(
        groups: &'a [RoutingGroup],
        group: &'a RoutingGroup,
        path: &mut Vec<&'a str>,
    ) -> Result<usize, String> {
        if path.contains(&group.id.as_str()) {
            path.push(&group.id);
            return Err(msg!(
                "路由组嵌套成环：{}。",
                "Routing groups form a loop: {}.",
                path.join(" → ")
            ));
        }
        path.push(&group.id);
        let mut deepest = 0;
        for id in group.members.iter().filter_map(|m| subgroup_id(m)) {
            let Some(sub) = groups.iter().find(|g| g.id == id) else {
                return Err(msg!(
                    "成员「group/{id}」指向的路由组不存在。",
                    "The routing group that member “group/{id}” points to does not exist."
                ));
            };
            deepest = deepest.max(1 + depth(groups, sub, path)?);
        }
        path.pop();
        Ok(deepest)
    }
    for group in groups {
        if depth(groups, group, &mut Vec::new())? > MAX_NEST_DEPTH {
            return Err(msg!(
                "路由组「{}」嵌套超过 {MAX_NEST_DEPTH} 层。",
                "Routing group “{}” is nested more than {MAX_NEST_DEPTH} levels deep.",
                group.name
            ));
        }
    }
    Ok(())
}

pub fn validate_group(group: &RoutingGroup, provider_ids: &[String]) -> Result<(), String> {
    if !valid_id(&group.id) {
        return Err(msg!(
            "路由组 ID 只能用 1–32 个小写字母、数字或连字符。",
            "A routing group ID can only use 1–32 lowercase letters, digits or hyphens."
        ));
    }
    let name = group.name.trim();
    if name.is_empty() || name.chars().count() > 64 {
        return Err(msg!(
            "路由组名称需要 1–64 个字符。",
            "A routing group name needs 1–64 characters."
        ));
    }
    if group.members.is_empty() || group.members.len() > MAX_MEMBERS {
        return Err(msg!(
            "路由组需要 1–{MAX_MEMBERS} 个成员。",
            "A routing group needs 1–{MAX_MEMBERS} members."
        ));
    }
    for (index, member) in group.members.iter().enumerate() {
        if group.members[..index].contains(member) {
            return Err(msg!(
                "成员「{member}」重复。",
                "Member “{member}” is listed twice."
            ));
        }
        if let Some(id) = subgroup_id(member) {
            if !valid_id(id) {
                return Err(msg!(
                    "成员「{member}」不是有效的路由组。",
                    "Member “{member}” is not a valid routing group."
                ));
            }
            if id == group.id {
                return Err(msg!(
                    "路由组不能包含自己。",
                    "A routing group cannot contain itself."
                ));
            }
            continue;
        }
        let Some((provider, model)) = member.split_once('/') else {
            return Err(msg!(
                "成员「{member}」需要写成 供应商ID/模型。",
                "Member “{member}” must be written as provider-id/model."
            ));
        };
        if model.is_empty()
            || member.len() > 160
            || member.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err(msg!(
                "成员「{member}」无效。",
                "Member “{member}” is invalid."
            ));
        }
        if !provider_ids.iter().any(|id| id == provider) {
            return Err(msg!(
                "成员「{member}」的供应商不存在。",
                "The provider of member “{member}” does not exist."
            ));
        }
    }
    match (&group.strategy, &group.manual_member) {
        (Strategy::Manual, Some(member)) if group.members.contains(member) => {}
        (Strategy::Manual, _) => {
            return Err(msg!(
                "固定分配需要选一个组内成员。",
                "Pinning needs one member of the group to be chosen."
            ))
        }
        _ => {}
    }
    for (member, weight) in &group.weights {
        if !group.members.contains(member) {
            return Err(msg!(
                "权重指向的成员「{member}」不在组内。",
                "Member “{member}” has a weight but is not in the group."
            ));
        }
        if !(1..=MAX_WEIGHT).contains(weight) {
            return Err(msg!(
                "成员「{member}」的权重需要在 1–{MAX_WEIGHT} 之间。",
                "The weight of member “{member}” must be between 1 and {MAX_WEIGHT}."
            ));
        }
    }
    if group.rules.len() > MAX_RULES {
        return Err(msg!(
            "每个路由组最多 {MAX_RULES} 条规则。",
            "Each routing group can have up to {MAX_RULES} rules."
        ));
    }
    for rule in &group.rules {
        if !group.members.contains(&rule.member) {
            return Err(msg!(
                "规则指向的成员「{}」不在组内。",
                "Member “{}” used by a rule is not in the group.",
                rule.member
            ));
        }
        rule.condition.validate()?;
    }
    if group.session_ttl_secs > MAX_TTL_SECS {
        return Err(msg!(
            "会话保持时长最多 7 天。",
            "Session affinity can last up to 7 days."
        ));
    }
    Ok(())
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct StoreFile {
    schema_version: u8,
    groups: Vec<RoutingGroup>,
}

/// Immutable view used while planning one request; `routing_health` builds it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct HealthSnapshot {
    pub(super) members: HashSet<String>,
    pub(super) providers: HashSet<String>,
}

impl HealthSnapshot {
    pub(super) fn is_unhealthy(&self, member: &str) -> bool {
        if self.members.contains(member) {
            return true;
        }
        let provider = member
            .split_once('/')
            .map_or(member, |(provider, _)| provider);
        self.providers.contains(provider)
    }

    #[cfg(test)]
    pub(super) fn for_test(members: &[&str], providers: &[&str]) -> Self {
        Self {
            members: members.iter().map(|member| (*member).to_string()).collect(),
            providers: providers
                .iter()
                .map(|provider| (*provider).to_string())
                .collect(),
        }
    }
}

pub struct Router {
    path: PathBuf,
    groups: RwLock<Vec<RoutingGroup>>,
    affinity: Mutex<HashMap<(String, String), (String, Instant)>>,
    rotation: Mutex<HashMap<String, usize>>,
    /// Member → (cooling until, consecutive failures).
    cooldown: Mutex<HashMap<String, (Instant, u32)>>,
    decisions: Mutex<VecDeque<RouteDecision>>,
    over_budget: RwLock<HashSet<String>>,
    pub load_error: Option<String>,
}

impl Router {
    pub fn new(dir: &Path) -> Self {
        let path = dir.join(STORE_FILE);
        let (groups, load_error) = match load(&path) {
            Ok(groups) => (groups, None),
            Err(error) => (Vec::new(), Some(error)),
        };
        Self {
            path,
            groups: RwLock::new(groups),
            affinity: Mutex::new(HashMap::new()),
            rotation: Mutex::new(HashMap::new()),
            cooldown: Mutex::new(HashMap::new()),
            decisions: Mutex::new(VecDeque::new()),
            over_budget: RwLock::new(HashSet::new()),
            load_error,
        }
    }

    pub fn groups(&self) -> Vec<RoutingGroup> {
        poisoned_lock::read(&self.groups).clone()
    }

    pub fn enabled_group(&self, id: &str) -> Option<RoutingGroup> {
        self.groups()
            .into_iter()
            .find(|group| group.id == id && group.enabled)
    }

    fn save(&self, next: Vec<RoutingGroup>) -> Result<Vec<RoutingGroup>, String> {
        let body = serde_json::to_vec_pretty(&StoreFile {
            schema_version: STORE_SCHEMA_VERSION,
            groups: next.clone(),
        })
        .map_err(|error| error.to_string())?;
        write_json_atomic(&self.path, &body).map_err(|error| {
            msg!(
                "写入路由组失败：{error}",
                "Could not save the routing groups: {error}"
            )
        })?;
        Ok(next)
    }

    pub fn upsert(
        &self,
        group: RoutingGroup,
        provider_ids: &[String],
    ) -> Result<Vec<RoutingGroup>, String> {
        validate_group(&group, provider_ids)?;
        let mut groups = poisoned_lock::write(&self.groups);
        let mut next = groups.clone();
        if let Some(existing) = next.iter_mut().find(|item| item.id == group.id) {
            *existing = group;
        } else if next.len() >= MAX_GROUPS {
            return Err(msg!(
                "最多添加 {MAX_GROUPS} 个路由组。",
                "You can add up to {MAX_GROUPS} routing groups."
            ));
        } else {
            next.push(group);
        }
        validate_nesting(&next)?;
        *groups = self.save(next)?;
        Ok(groups.clone())
    }

    pub fn delete(&self, id: &str) -> Result<Vec<RoutingGroup>, String> {
        let mut groups = poisoned_lock::write(&self.groups);
        let next: Vec<RoutingGroup> = groups.iter().filter(|g| g.id != id).cloned().collect();
        if next.len() == groups.len() {
            return Err(msg!(
                "找不到这个路由组。",
                "This routing group was not found."
            ));
        }
        if let Some(parent) = next
            .iter()
            .find(|g| g.members.iter().any(|m| subgroup_id(m) == Some(id)))
        {
            return Err(msg!(
                "路由组「{}」还把它当成员，先从那里移除。",
                "Routing group “{}” still uses it as a member. Remove it there first.",
                parent.name
            ));
        }
        *groups = self.save(next)?;
        lock(&self.affinity).retain(|(group, _), _| group != id);
        lock(&self.rotation).remove(id);
        Ok(groups.clone())
    }

    /// Picks for `group` and expands `group/<id>` members into their own
    /// plans in place. The session pins a leaf: it beats the strategy at any
    /// level, but never a rule of the requested group.
    pub fn plan(&self, group: &RoutingGroup, features: &Features, session: Option<&str>) -> Plan {
        let mut plan = self.plan_without_cooling(group, features, session);
        self.demote_cooling(&mut plan);
        plan
    }

    fn plan_without_cooling(
        &self,
        group: &RoutingGroup,
        features: &Features,
        session: Option<&str>,
    ) -> Plan {
        let affinity = session
            .filter(|_| group.session_ttl_secs > 0)
            .and_then(|session| {
                let mut map = lock(&self.affinity);
                let key = (group.id.clone(), session.to_string());
                match map.get(&key) {
                    Some((member, expires)) if *expires > Instant::now() => Some(member.clone()),
                    Some(_) => {
                        map.remove(&key);
                        None
                    }
                    None => None,
                }
            });
        // A dry run first: when the session pin decides, no rotation or
        // weighted turn is spent at any level, so pinned sessions do not
        // skew the shares of new ones.
        let mut plan = self.plan_level(
            group,
            features,
            affinity.as_deref(),
            &mut vec![group.id.clone()],
            false,
        );
        let pinned = affinity.clone().filter(|leaf| {
            !plan.is_rule()
                && (plan.reason == "affinity" || plan.candidates.iter().any(|m| m == leaf))
        });
        let Some(leaf) = pinned else {
            return self.plan_level(
                group,
                features,
                affinity.as_deref(),
                &mut vec![group.id.clone()],
                true,
            );
        };
        if plan.reason != "affinity" {
            if let Some(index) = plan.candidates.iter().position(|m| *m == leaf) {
                let member = plan.candidates.remove(index);
                let via = plan.via.remove(index);
                plan.detail = match &via {
                    Some(sub) => msg!(
                        "同一会话沿用上次成员（经 group/{sub}）",
                        "Same session, same member as last time (through group/{sub})"
                    ),
                    None => msg!(
                        "同一会话沿用上次成员",
                        "Same session, same member as last time"
                    ),
                };
                plan.candidates.insert(0, member);
                plan.via.insert(0, via);
                plan.reason = "affinity";
            }
        }
        plan
    }

    /// Applies the current health view, then cooling, then budgets. Manual groups
    /// are explicit choices and stay untouched. If every leaf is unhealthy,
    /// the original order is kept as a last-resort fallback.
    pub(super) fn plan_with_health(
        &self,
        group: &RoutingGroup,
        features: &Features,
        session: Option<&str>,
        health: &HealthSnapshot,
    ) -> Plan {
        if group.strategy == Strategy::Manual {
            return self.plan(group, features, session);
        }

        let mut plan = self.plan_without_cooling(group, features, session);
        let unhealthy: Vec<bool> = plan
            .candidates
            .iter()
            .map(|member| health.is_unhealthy(member))
            .collect();
        if unhealthy.contains(&true) && unhealthy.contains(&false) && unhealthy[0] {
            match plan.reason {
                "affinity" => {
                    plan.reason = strategy_reason(plan.reason, group.strategy);
                    plan.detail = msg!(
                        "会话保持成员健康检查未通过，改按当前策略选择",
                        "The session’s member failed its health check; using the current strategy instead"
                    );
                }
                "rule" => {
                    plan.reason = strategy_reason(plan.reason, group.strategy);
                    plan.detail = msg!(
                        "规则首选健康检查未通过，改按当前策略选择",
                        "The rule’s first choice failed its health check; using the current strategy instead"
                    );
                }
                _ => {}
            }
        }
        self.filter_unhealthy(&mut plan, health);
        self.demote_cooling(&mut plan);
        self.demote_over_budget(&mut plan, group.strategy);
        plan
    }

    fn filter_unhealthy(&self, plan: &mut Plan, health: &HealthSnapshot) {
        let unhealthy: Vec<bool> = plan
            .candidates
            .iter()
            .map(|member| health.is_unhealthy(member))
            .collect();
        if !unhealthy.contains(&true) {
            return;
        }
        if !unhealthy.contains(&false) {
            plan.detail = msg!(
                "{}；全部成员健康检查未通过，按原顺序回退",
                "{}; every member failed its health check, falling back to the original order",
                plan.detail
            );
            return;
        }

        let mut candidates = Vec::new();
        let mut via = Vec::new();
        for ((member, from), unhealthy) in plan
            .candidates
            .drain(..)
            .zip(plan.via.drain(..))
            .zip(unhealthy)
        {
            if unhealthy {
                plan.excluded.push(Exclusion {
                    member,
                    reason: "unhealthy",
                    detail: Some(msg!(
                        "健康检查未通过，暂不尝试",
                        "Failed its health check; not tried for now"
                    )),
                });
            } else {
                candidates.push(member);
                via.push(from);
            }
        }
        plan.candidates = candidates;
        plan.via = via;
    }

    /// Moves cooling members behind the rest, keeping both orders; they stay
    /// as a last resort rather than being dropped.
    fn demote_cooling(&self, plan: &mut Plan) {
        let now = Instant::now();
        let cooling: Vec<bool> = {
            let map = lock(&self.cooldown);
            plan.candidates
                .iter()
                .map(|m| map.get(m).is_some_and(|(until, _)| *until > now))
                .collect()
        };
        if let Some(member) = move_back(plan, &cooling) {
            plan.detail = msg!(
                "{}；{member} 冷却中，已后移",
                "{}; {member} is cooling down and was moved back",
                plan.detail
            );
        }
    }

    /// Providers over a budget that asks for it are tried after everyone else.
    /// They are kept as a last resort: a budget never makes a request fail.
    fn demote_over_budget(&self, plan: &mut Plan, strategy: Strategy) {
        let over: Vec<bool> = {
            let providers = poisoned_lock::read(&self.over_budget);
            plan.candidates
                .iter()
                .map(|member| {
                    member
                        .split_once('/')
                        .is_some_and(|(provider, _)| providers.contains(provider))
                })
                .collect()
        };
        let Some(first) = plan.candidates.first().cloned() else {
            return;
        };
        plan.over_budget = plan
            .candidates
            .iter()
            .zip(&over)
            .filter(|(_, over)| **over)
            .map(|(member, _)| member.clone())
            .collect();
        if move_back(plan, &over).is_some() {
            // Whoever leads now was not pinned or named by a rule.
            plan.reason = strategy_reason(plan.reason, strategy);
            plan.detail = msg!(
                "{first} 的预算已用完，先用别家",
                "{first} is over its budget, so the others go first"
            );
        } else if over[0] {
            plan.detail = msg!(
                "{}；全部成员的预算都已用完，照常使用",
                "{}; every member is over its budget, so they are used as usual",
                plan.detail
            );
        }
    }

    /// Which providers are over budget, from the last budget check.
    pub(super) fn set_over_budget(&self, providers: HashSet<String>) {
        *poisoned_lock::write(&self.over_budget) = providers;
    }

    pub(super) fn is_over_budget(&self, provider: &str) -> bool {
        poisoned_lock::read(&self.over_budget).contains(provider)
    }

    /// Called after `member` failed; `pause` is how long it asked for or
    /// needs, on top of the usual backoff.
    pub fn cool(&self, member: &str, pause: Pause) {
        let mut map = lock(&self.cooldown);
        if map.len() >= MAX_AFFINITY_ENTRIES {
            map.clear();
        }
        let strikes = map.get(member).map_or(0, |(_, strikes)| *strikes) + 1;
        let secs = COOLDOWN_BASE_SECS
            .saturating_mul(1 << (strikes - 1).min(16))
            .max(match pause {
                Pause::Backoff => 0,
                Pause::AtLeast(secs) => secs,
                Pause::NeedsAttention => COOLDOWN_MAX_SECS,
            })
            .min(COOLDOWN_MAX_SECS);
        map.insert(
            member.to_string(),
            (Instant::now() + Duration::from_secs(secs), strikes),
        );
    }

    /// Called after `member` answered; ends its cooldown.
    pub fn recover(&self, member: &str) {
        lock(&self.cooldown).remove(member);
    }

    /// The provider's key, address or protocol changed: what it failed with
    /// before says nothing about it now.
    pub fn recover_provider(&self, provider: &str) {
        lock(&self.cooldown)
            .retain(|member, _| member.split_once('/').is_none_or(|(id, _)| id != provider));
    }

    #[cfg(test)]
    pub(super) fn cooldown_secs(&self, member: &str) -> Option<u64> {
        lock(&self.cooldown)
            .get(member)
            .map(|(until, _)| until.saturating_duration_since(Instant::now()).as_secs() + 1)
    }

    fn plan_level(
        &self,
        group: &RoutingGroup,
        features: &Features,
        affinity: Option<&str>,
        path: &mut Vec<String>,
        advance: bool,
    ) -> Plan {
        // A turn is spent only when the strategy picked the primary, so
        // pinned sessions and rule hits do not skew rotation or weights.
        let plan = {
            let mut counters = lock(&self.rotation);
            let counter = counters.entry(group.id.clone()).or_insert(0);
            let plan = plan_members(group, features, affinity, *counter);
            if advance && matches!(plan.reason, "rotate" | "weighted") {
                *counter = counter.wrapping_add(1);
            }
            plan
        };
        if !plan.candidates.iter().any(|m| subgroup_id(m).is_some()) {
            return plan;
        }
        let mut expanded = Plan {
            candidates: Vec::new(),
            via: Vec::new(),
            reason: plan.reason,
            detail: plan.detail,
            excluded: plan.excluded,
            over_budget: plan.over_budget,
        };
        for (index, member) in plan.candidates.into_iter().enumerate() {
            let Some(id) = subgroup_id(&member) else {
                if !expanded.candidates.contains(&member) {
                    expanded.candidates.push(member);
                    expanded.via.push(None);
                }
                continue;
            };
            // Disabled, missing, cyclic or too deep subgroups are skipped.
            let Some(sub) = self
                .enabled_group(id)
                .filter(|_| path.len() <= MAX_NEST_DEPTH && !path.iter().any(|p| p == id))
            else {
                expanded.excluded.push(Exclusion {
                    member: member.clone(),
                    reason: "disabled",
                    detail: Some(msg!(
                        "子路由组未启用或嵌套过深",
                        "The nested group is off or nested too deeply"
                    )),
                });
                continue;
            };
            path.push(sub.id.clone());
            // Only the primary subgroup spends a turn; fallbacks that are
            // listed but may never be reached keep their rotation.
            let inner = self.plan_level(&sub, features, None, path, advance && index == 0);
            path.pop();
            if index == 0 && inner.is_rule() && !expanded.is_rule() {
                expanded.reason = "rule";
                expanded.detail = msg!("{}：{}", "{}: {}", sub.name, inner.detail);
            }
            if inner.candidates.is_empty() {
                let gone: Vec<&str> = inner
                    .excluded
                    .iter()
                    .map(|item| item.member.as_str())
                    .collect();
                expanded.excluded.push(Exclusion {
                    member: member.clone(),
                    reason: "nested",
                    detail: Some(msg!(
                        "子路由组没有可用成员（{}）",
                        "The nested group has no available member ({})",
                        gone.join(pick!("、", ", "))
                    )),
                });
            }
            expanded.excluded.extend(inner.excluded);
            for (leaf, via) in inner.candidates.into_iter().zip(inner.via) {
                if !expanded.candidates.contains(&leaf) {
                    expanded.candidates.push(leaf);
                    expanded.via.push(via.or_else(|| Some(sub.id.clone())));
                }
            }
        }
        expanded
    }

    /// Pins the session to the member that actually answered.
    pub fn remember(&self, group: &RoutingGroup, session: Option<&str>, member: &str) {
        let Some(session) = session.filter(|_| group.session_ttl_secs > 0) else {
            return;
        };
        let now = Instant::now();
        let mut map = lock(&self.affinity);
        if map.len() >= MAX_AFFINITY_ENTRIES {
            map.retain(|_, (_, expires)| *expires > now);
            if map.len() >= MAX_AFFINITY_ENTRIES {
                map.clear();
            }
        }
        map.insert(
            (group.id.clone(), session.to_string()),
            (
                member.to_string(),
                now + Duration::from_secs(group.session_ttl_secs),
            ),
        );
    }

    pub fn record(&self, decision: RouteDecision) {
        let mut decisions = lock(&self.decisions);
        if decisions.len() >= MAX_DECISIONS {
            decisions.pop_front();
        }
        decisions.push_back(decision);
    }

    /// Members cooling down right now, longest remaining first.
    pub fn cooling(&self) -> Vec<CoolingMember> {
        let now = Instant::now();
        let mut members: Vec<CoolingMember> = lock(&self.cooldown)
            .iter()
            .filter(|(_, (until, _))| *until > now)
            .map(|(member, (until, strikes))| CoolingMember {
                member: member.clone(),
                remaining_secs: until.saturating_duration_since(now).as_secs() + 1,
                failures: *strikes,
            })
            .collect();
        members.sort_by(|a, b| {
            b.remaining_secs
                .cmp(&a.remaining_secs)
                .then_with(|| a.member.cmp(&b.member))
        });
        members
    }

    pub fn recent(&self, limit: usize) -> Vec<RouteDecision> {
        lock(&self.decisions)
            .iter()
            .rev()
            .take(limit)
            .cloned()
            .collect()
    }
}

fn load(path: &Path) -> Result<Vec<RoutingGroup>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(msg!(
                "读取路由组失败：{error}",
                "Could not read the routing groups: {error}"
            ))
        }
    };
    let file: StoreFile = serde_json::from_str(&text).map_err(|error| {
        msg!(
            "路由组文件已损坏：{error}",
            "The routing group file is damaged: {error}"
        )
    })?;
    if file.schema_version != STORE_SCHEMA_VERSION {
        return Err(msg!(
            "路由组文件版本 {} 不受支持。",
            "Routing group file version {} is not supported.",
            file.schema_version
        ));
    }
    Ok(file.groups)
}
#[cfg(test)]
#[path = "routing_tests.rs"]
mod tests;
