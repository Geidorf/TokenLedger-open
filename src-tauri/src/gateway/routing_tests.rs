//! `gateway::routing` 的测试：策略选择、规则匹配、会话粘滞与存储往返。
//!
//! 从 `routing.rs` 外迁（原内联 749 行，占全文 39%）。本文件是它的子模块，`use super::*`
//! 仍可访问该模块的私有项。

use super::*;
use serde_json::json;

fn group(strategy: Strategy, rules: Vec<RoutingRule>) -> RoutingGroup {
    RoutingGroup {
        id: "coding".into(),
        name: "Coding".into(),
        strategy,
        members: vec!["a/m1".into(), "b/m2".into(), "c/m3".into()],
        manual_member: (strategy == Strategy::Manual).then(|| "b/m2".into()),
        rules,
        weights: BTreeMap::new(),
        session_ttl_secs: 60,
        enabled: true,
    }
}

fn rule(condition: RuleCondition, member: &str) -> RoutingRule {
    RoutingRule {
        condition,
        member: member.into(),
    }
}

#[test]
fn strategies_order_candidates() {
    let none = Features::default();
    let failover = plan_members(&group(Strategy::Failover, vec![]), &none, None, 0);
    assert_eq!(failover.candidates, ["a/m1", "b/m2", "c/m3"]);
    assert_eq!(failover.reason, "failover");
    let rotate = plan_members(&group(Strategy::Rotate, vec![]), &none, None, 4);
    assert_eq!(rotate.candidates, ["b/m2", "c/m3", "a/m1"]);
    let manual = plan_members(&group(Strategy::Manual, vec![]), &none, None, 0);
    assert_eq!(manual.candidates, ["b/m2"]);
    let pinned = plan_members(&group(Strategy::Failover, vec![]), &none, Some("c/m3"), 0);
    assert_eq!(pinned.candidates, ["c/m3", "a/m1", "b/m2"]);
    assert_eq!(pinned.reason, "affinity");
    let stale = plan_members(&group(Strategy::Failover, vec![]), &none, Some("gone/x"), 0);
    assert_eq!(stale.reason, "failover");
}

fn tried(
    member: &str,
    outcome: &'static str,
    status: Option<u16>,
    error: Option<&str>,
) -> RouteAttempt {
    RouteAttempt {
        member: member.into(),
        outcome,
        status,
        error: error.map(str::to_string),
    }
}

fn row(trace: &[MemberTrace], member: &str) -> (Option<u8>, &'static str, Vec<&'static str>) {
    let item = trace.iter().find(|item| item.member == member).unwrap();
    (item.rank, item.verdict, item.reasons.clone())
}

#[test]
fn trace_explains_every_member_of_a_failover() {
    let g = group(Strategy::Failover, vec![]);
    let plan = plan_members(&g, &Features::default(), None, 0);
    let attempts = [
        tried("a/m1", "failed", Some(429), Some("上游返回 429：slow down")),
        tried("b/m2", "ok", Some(200), None),
    ];
    let trace = build_trace(&g, &plan, &attempts);
    assert_eq!(trace.len(), 3);
    assert_eq!(
        row(&trace, "a/m1"),
        (Some(0), "failed", vec!["strategy_first", "rate_limited"])
    );
    assert_eq!(
        row(&trace, "b/m2"),
        (Some(1), "chosen", vec!["fallback", "answered"])
    );
    assert_eq!(
        row(&trace, "c/m3"),
        (Some(2), "not_reached", vec!["fallback", "not_reached"])
    );
    assert_eq!(trace[0].detail.as_deref(), Some("上游返回 429：slow down"));
}

#[test]
fn trace_names_rule_affinity_quota_and_left_out_members() {
    let g = group(
        Strategy::Failover,
        vec![rule(RuleCondition::HasImage, "c/m3")],
    );
    let image = Features {
        has_image: true,
        ..Features::default()
    };
    let plan = plan_members(&g, &image, None, 0);
    let trace = build_trace(
        &g,
        &plan,
        &[tried(
            "c/m3",
            "failed",
            Some(429),
            Some("insufficient_quota"),
        )],
    );
    assert_eq!(row(&trace, "c/m3").2, ["rule_match", "quota_exhausted"]);
    assert_eq!(trace[0].detail.as_deref(), Some("insufficient_quota"));

    let plan = plan_members(&g, &Features::default(), Some("b/m2"), 0);
    let trace = build_trace(&g, &plan, &[]);
    assert_eq!(
        row(&trace, "b/m2"),
        (Some(0), "not_reached", vec!["affinity", "not_reached"])
    );
    assert_eq!(trace[0].detail.as_deref(), Some("同一会话沿用上次成员"));

    let manual = group(Strategy::Manual, vec![]);
    let plan = plan_members(&manual, &Features::default(), None, 0);
    let trace = build_trace(
        &manual,
        &plan,
        &[tried("b/m2", "skipped", Some(401), Some("没有 key"))],
    );
    assert_eq!(
        row(&trace, "b/m2"),
        (Some(0), "skipped", vec!["manual_pick", "key_missing"])
    );
    assert_eq!(row(&trace, "a/m1"), (None, "excluded", vec!["manual_only"]));

    let mut plan = plan_members(&g, &Features::default(), None, 0);
    plan.candidates.retain(|member| member != "b/m2");
    plan.excluded.push(Exclusion {
        member: "b/m2".into(),
        reason: "cooling_down",
        detail: Some("冷却中".into()),
    });
    let trace = build_trace(&g, &plan, &[tried("a/m1", "failed", Some(402), None)]);
    assert_eq!(row(&trace, "a/m1").2, ["strategy_first", "quota_exhausted"]);
    assert_eq!(trace.last().unwrap().member, "b/m2");
    assert_eq!(
        row(&trace, "b/m2"),
        (None, "excluded", vec!["cooling_down"])
    );
}

#[test]
fn weighted_round_robin_is_smooth_and_proportional() {
    let picks: Vec<usize> = (0..7)
        .map(|turn| weighted_index(&[5, 1, 1], turn))
        .collect();
    assert_eq!(picks, [0, 0, 1, 0, 2, 0, 0]);
    assert_eq!(weighted_index(&[5, 1, 1], 7), picks[0], "cycle repeats");
    let counts = (0..300).fold([0; 3], |mut acc, turn| {
        acc[weighted_index(&[3, 2, 1], turn)] += 1;
        acc
    });
    assert_eq!(counts, [150, 100, 50]);
    assert_eq!(weighted_index(&[1, 1], 1), 1);
}

#[test]
fn weighted_strategy_falls_back_by_weight() {
    let mut g = group(Strategy::Weighted, vec![]);
    g.weights = BTreeMap::from([("a/m1".into(), 1), ("b/m2".into(), 2), ("c/m3".into(), 5)]);
    let none = Features::default();
    let plan = plan_members(&g, &none, None, 0);
    assert_eq!(plan.candidates, ["c/m3", "b/m2", "a/m1"]);
    assert_eq!(
        (plan.reason, plan.detail.as_str()),
        ("weighted", "加权 5/8")
    );
    let hits = (0..8)
        .filter(|turn| plan_members(&g, &none, None, *turn).candidates[0] == "b/m2")
        .count();
    assert_eq!(hits, 2);
    let pinned = plan_members(&g, &none, Some("a/m1"), 0);
    assert_eq!(pinned.candidates, ["a/m1", "c/m3", "b/m2"]);
    assert_eq!(pinned.reason, "affinity");
}

#[test]
fn body_session_reads_cache_key_and_metadata() {
    assert_eq!(
        body_session(
            &json!({"prompt_cache_key": "conv-1", "metadata": {"user_id": "x_session_y"}})
        ),
        Some("conv-1".into())
    );
    assert_eq!(
        body_session(&json!({"metadata": {"user_id": "user_ab_account_cd_session_5e6f"}})),
        Some("5e6f".into())
    );
    assert_eq!(
        body_session(
            &json!({"metadata": {"user_id": "{\"device_id\":\"d\",\"session_id\":\"s-9\"}"}})
        ),
        Some("s-9".into())
    );
    assert_eq!(
        body_session(&json!({"metadata": {"user_id": "user_only"}})),
        None
    );
    assert_eq!(
        body_session(&json!({"metadata": {"user_id": "{\"device_id\":\"d\"}"}})),
        None
    );
    assert_eq!(body_session(&json!({"prompt_cache_key": "  "})), None);
    assert_eq!(body_session(&json!({"input": "hi"})), None);
    let long = "k".repeat(300);
    assert_eq!(
        body_session(&json!({"prompt_cache_key": long}))
            .unwrap()
            .len(),
        128
    );
}

#[test]
fn features_read_responses_and_chat_bodies() {
    let responses = json!({
        "instructions": "be brief",
        "reasoning": {"effort": "HIGH"},
        "input": [{"role": "user", "content": [
            {"type": "input_text", "text": "look"},
            {"type": "input_image", "image_url": "data:image/png;base64,AAAA"}
        ]}]
    });
    let features = Features::extract(&responses, Some("codex"), 600);
    assert!(features.has_image && !features.compact);
    assert_eq!(features.input_chars, "be brief".len() as u64 + 4);
    assert_eq!(features.reasoning_effort.as_deref(), Some("high"));

    let chat = json!({"reasoning_effort": "low", "messages": [
        {"role": "user", "content": "You are performing a CONTEXT CHECKPOINT COMPACTION. Create a handoff summary"}
    ]});
    let features = Features::extract(&chat, None, 0);
    assert!(features.compact && !features.has_image);
    assert_eq!(features.reasoning_effort.as_deref(), Some("low"));
}

#[test]
fn each_rule_kind_routes_to_its_member() {
    let cases = [
        (
            RuleCondition::HasImage,
            Features {
                has_image: true,
                ..Features::default()
            },
        ),
        (
            RuleCondition::InputCharsOver { chars: 100 },
            Features {
                input_chars: 101,
                ..Features::default()
            },
        ),
        (
            RuleCondition::ReasoningEffort {
                efforts: vec!["high".into(), "xhigh".into()],
            },
            Features {
                reasoning_effort: Some("xhigh".into()),
                ..Features::default()
            },
        ),
        (
            RuleCondition::Agent {
                agents: vec!["claude-code".into()],
            },
            Features {
                agent: Some("claude-code".into()),
                ..Features::default()
            },
        ),
        (
            RuleCondition::TimeWindow {
                start: "22:00".into(),
                end: "06:00".into(),
            },
            Features {
                local_minutes: 23 * 60,
                ..Features::default()
            },
        ),
        (
            RuleCondition::Compact,
            Features {
                compact: true,
                ..Features::default()
            },
        ),
    ];
    for (condition, hit) in cases {
        let g = group(Strategy::Failover, vec![rule(condition.clone(), "c/m3")]);
        let plan = plan_members(&g, &hit, Some("a/m1"), 0);
        assert_eq!(plan.candidates[0], "c/m3", "{condition:?}");
        assert!(plan.is_rule());
        let noon = Features {
            local_minutes: 12 * 60,
            ..Features::default()
        };
        let miss = plan_members(&g, &noon, None, 0);
        assert_eq!(miss.candidates[0], "a/m1", "{condition:?} must not match");
    }
    let window = RuleCondition::TimeWindow {
        start: "09:00".into(),
        end: "18:00".into(),
    };
    let at = |minutes| Features {
        local_minutes: minutes,
        ..Features::default()
    };
    assert!(window.matches(&at(9 * 60)) && !window.matches(&at(18 * 60)));
}

#[test]
fn validation_rejects_bad_groups() {
    let providers = vec!["a".to_string(), "b".to_string(), "c".to_string()];
    assert!(validate_group(&group(Strategy::Failover, vec![]), &providers).is_ok());
    let mut bad = group(Strategy::Manual, vec![]);
    bad.manual_member = None;
    assert!(validate_group(&bad, &providers).is_err());
    let mut bad = group(Strategy::Failover, vec![]);
    bad.members.push("a/m1".into());
    assert!(validate_group(&bad, &providers).is_err());
    let mut bad = group(Strategy::Failover, vec![]);
    bad.members[0] = "nobody/m".into();
    assert!(validate_group(&bad, &providers).is_err());
    let bad = group(
        Strategy::Failover,
        vec![rule(RuleCondition::HasImage, "z/outside")],
    );
    assert!(validate_group(&bad, &providers).is_err());
    let bad = group(
        Strategy::Failover,
        vec![rule(
            RuleCondition::TimeWindow {
                start: "25:00".into(),
                end: "01:00".into(),
            },
            "a/m1",
        )],
    );
    assert!(validate_group(&bad, &providers).is_err());
    let mut bad = group(Strategy::Weighted, vec![]);
    bad.weights.insert("a/m1".into(), 0);
    assert!(validate_group(&bad, &providers).is_err());
    bad.weights = BTreeMap::from([("z/outside".into(), 3)]);
    assert!(validate_group(&bad, &providers).is_err());
    bad.weights = BTreeMap::from([("a/m1".into(), 100)]);
    assert!(validate_group(&bad, &providers).is_ok());
}

fn nested(id: &str, strategy: Strategy, members: &[&str]) -> RoutingGroup {
    RoutingGroup {
        id: id.into(),
        name: id.into(),
        members: members.iter().map(|m| m.to_string()).collect(),
        manual_member: None,
        ..group(strategy, vec![])
    }
}

#[test]
fn fallback_subgroups_keep_their_turn_and_nested_exclusions_surface() {
    let dir = std::env::temp_dir().join(format!("tl-gw-fallback-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let providers = vec!["a".to_string(), "b".to_string(), "c".to_string()];
    let router = Router::new(&dir);
    let left = nested("left", Strategy::Rotate, &["a/m1", "a/m2"]);
    let right = nested("right", Strategy::Rotate, &["b/m1", "b/m2"]);
    let top = nested("top", Strategy::Rotate, &["group/left", "group/right"]);
    for g in [&left, &right, &top] {
        router.upsert(g.clone(), &providers).unwrap();
    }
    let none = Features::default();
    let firsts: Vec<String> = (0..4)
        .map(|_| router.plan(&top, &none, None).candidates[0].clone())
        .collect();
    assert_eq!(
        firsts,
        ["a/m1", "b/m1", "a/m2", "b/m2"],
        "every leaf gets primary turns"
    );

    let low = nested("low", Strategy::Failover, &["c/m3"]);
    let mid = nested("mid", Strategy::Failover, &["group/low"]);
    let chain = nested("chain", Strategy::Failover, &["group/mid"]);
    for g in [&low, &mid, &chain] {
        router.upsert(g.clone(), &providers).unwrap();
    }
    let mut off = low.clone();
    off.enabled = false;
    router.upsert(off, &providers).unwrap();
    let plan = router.plan(&chain, &none, None);
    assert!(plan.candidates.is_empty());
    let trace = build_trace(&chain, &plan, &[]);
    let row = |member: &str| trace.iter().find(|row| row.member == member).unwrap();
    assert_eq!(row("group/mid").reasons, ["nested"]);
    assert!(row("group/mid")
        .detail
        .as_deref()
        .unwrap()
        .contains("group/low"));
    assert_eq!(row("group/low").reasons, ["disabled"]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn nesting_validation_rejects_missing_cycles_and_depth() {
    let leaf = |id: &str| nested(id, Strategy::Failover, &["a/m1"]);
    let ok = [
        nested("top", Strategy::Failover, &["group/mid", "b/m2"]),
        nested("mid", Strategy::Rotate, &["group/low"]),
        leaf("low"),
    ];
    assert!(validate_nesting(&ok).is_ok());
    let missing = [nested("top", Strategy::Failover, &["group/none"])];
    assert!(validate_nesting(&missing).unwrap_err().contains("不存在"));
    let cycle = [
        nested("x", Strategy::Failover, &["group/y"]),
        nested("y", Strategy::Failover, &["group/x"]),
    ];
    assert!(validate_nesting(&cycle).unwrap_err().contains("x → y → x"));
    let deep = [
        nested("l0", Strategy::Failover, &["group/l1"]),
        nested("l1", Strategy::Failover, &["group/l2"]),
        nested("l2", Strategy::Failover, &["group/l3"]),
        leaf("l3"),
    ];
    assert!(validate_nesting(&deep).unwrap_err().contains("嵌套超过"));
    let providers = vec!["a".to_string(), "b".to_string()];
    let own = nested("top", Strategy::Failover, &["group/top"]);
    assert!(validate_group(&own, &providers).is_err());
    assert!(validate_group(&ok[0], &providers).is_ok());
}

#[test]
fn router_expands_subgroups_and_pins_nested_leaves() {
    let dir = std::env::temp_dir().join(format!("tl-gw-nested-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let providers = vec!["a".to_string(), "b".to_string(), "c".to_string()];
    let router = Router::new(&dir);
    let pool = nested("pool", Strategy::Rotate, &["b/m2", "c/m3"]);
    let top = nested("top", Strategy::Failover, &["group/pool", "a/m1", "c/m3"]);
    assert!(
        router.upsert(top.clone(), &providers).is_err(),
        "pool missing"
    );
    router.upsert(pool.clone(), &providers).unwrap();
    router.upsert(top.clone(), &providers).unwrap();
    assert!(router.delete("pool").unwrap_err().contains("top"));

    let none = Features::default();
    let first = router.plan(&top, &none, Some("s1"));
    assert_eq!(first.candidates, ["b/m2", "c/m3", "a/m1"], "deduped leaves");
    let trace = build_trace(&top, &first, &[]);
    assert_eq!(trace.len(), 3, "the subgroup shows as its leaves");
    assert_eq!(
        trace[0].reasons,
        ["strategy_first", "nested", "not_reached"]
    );
    assert_eq!(
        first.via,
        [Some("pool".to_string()), Some("pool".to_string()), None]
    );
    assert_eq!(first.reason, "failover");
    let second = router.plan(&top, &none, None);
    assert_eq!(second.candidates[0], "c/m3", "subgroup keeps rotating");

    router.remember(&top, Some("s1"), "b/m2");
    for _ in 0..3 {
        let plan = router.plan(&top, &none, Some("s1"));
        assert_eq!(plan.candidates[0], "b/m2");
        assert_eq!(plan.reason, "affinity");
        assert!(plan.detail.contains("group/pool"));
    }
    assert_eq!(
        router.plan(&top, &none, None).candidates[0],
        "b/m2",
        "pinned turns leave the subgroup's rotation alone"
    );

    let mut ruled = pool.clone();
    ruled.rules = vec![rule(RuleCondition::HasImage, "c/m3")];
    router.upsert(ruled, &providers).unwrap();
    let image = Features {
        has_image: true,
        ..Features::default()
    };
    let plan = router.plan(&top, &image, None);
    assert_eq!((plan.candidates[0].as_str(), plan.reason), ("c/m3", "rule"));

    let mut off = pool.clone();
    off.enabled = false;
    router.upsert(off, &providers).unwrap();
    let skipped = router.plan(&top, &none, None);
    assert_eq!(skipped.candidates, ["a/m1", "c/m3"]);
    let trace = build_trace(&top, &skipped, &[]);
    let pool_row = trace.iter().find(|row| row.member == "group/pool").unwrap();
    assert_eq!(
        (pool_row.verdict, pool_row.reasons.as_slice()),
        ("excluded", ["disabled"].as_slice())
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn failed_members_cool_down_behind_the_rest() {
    let dir = std::env::temp_dir().join(format!("tl-gw-cool-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let router = Router::new(&dir);
    let g = group(Strategy::Failover, vec![]);
    let none = Features::default();
    router.cool("a/m1", Pause::Backoff);
    let plan = router.plan(&g, &none, None);
    assert_eq!(plan.candidates, ["b/m2", "c/m3", "a/m1"]);
    assert!(plan.detail.contains("a/m1 冷却中"));
    assert_eq!(router.cooldown_secs("a/m1"), Some(30));
    router.cool("a/m1", Pause::Backoff);
    assert_eq!(router.cooldown_secs("a/m1"), Some(60));
    for _ in 0..10 {
        router.cool("a/m1", Pause::Backoff);
    }
    assert_eq!(router.cooldown_secs("a/m1"), Some(300));

    router.cool("c/m3", Pause::Backoff);
    assert_eq!(
        router.plan(&g, &none, None).candidates,
        ["b/m2", "a/m1", "c/m3"]
    );
    router.cool("b/m2", Pause::Backoff);
    let all = router.plan(&g, &none, None);
    assert_eq!(
        all.candidates,
        ["a/m1", "b/m2", "c/m3"],
        "all cooling: order kept"
    );
    let cooling = router.cooling();
    assert_eq!(
        cooling
            .iter()
            .map(|c| c.member.as_str())
            .collect::<Vec<_>>(),
        ["a/m1", "b/m2", "c/m3"]
    );
    assert_eq!((cooling[0].remaining_secs, cooling[0].failures), (300, 12));
    router.recover("a/m1");
    router.recover("c/m3");
    assert_eq!(router.cooling().len(), 1);
    assert_eq!(
        router.plan(&g, &none, None).candidates,
        ["a/m1", "c/m3", "b/m2"]
    );
    router.recover("b/m2");
    router.cool("b/m2", Pause::AtLeast(90));
    assert_eq!(router.cooldown_secs("b/m2"), Some(90), "Retry-After wins");
    router.recover("b/m2");
    router.cool("b/m2", Pause::NeedsAttention);
    assert_eq!(router.cooldown_secs("b/m2"), Some(300));
    router.cool("a/m1", Pause::Backoff);
    router.recover_provider("a");
    assert_eq!(router.cooldown_secs("a/m1"), None);
    assert_eq!(
        router.cooldown_secs("b/m2"),
        Some(300),
        "other providers keep theirs"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn router_persists_and_keeps_affinity_with_ttl() {
    let dir = std::env::temp_dir().join(format!("tl-gw-routing-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let providers = vec!["a".to_string(), "b".to_string(), "c".to_string()];
    let router = Router::new(&dir);
    let mut g = group(Strategy::Rotate, vec![]);
    router.upsert(g.clone(), &providers).unwrap();
    assert_eq!(Router::new(&dir).groups(), vec![g.clone()]);

    let none = Features::default();
    let first = router.plan(&g, &none, Some("s1")).candidates[0].clone();
    router.remember(&g, Some("s1"), &first);
    for _ in 0..3 {
        let plan = router.plan(&g, &none, Some("s1"));
        assert_eq!(
            (plan.candidates[0].as_str(), plan.reason),
            (first.as_str(), "affinity")
        );
    }
    let a = router.plan(&g, &none, None).candidates[0].clone();
    let b = router.plan(&g, &none, None).candidates[0].clone();
    assert_ne!(a, b, "rotation without a session");

    let mut weighted = g.clone();
    weighted.id = "split".into();
    weighted.strategy = Strategy::Weighted;
    weighted.weights = BTreeMap::from([("a/m1".into(), 2)]);
    let mut firsts = Vec::new();
    for session in 0..4 {
        let session = format!("w{session}");
        let first = router.plan(&weighted, &none, Some(&session)).candidates[0].clone();
        router.remember(&weighted, Some(&session), &first);
        for _ in 0..2 {
            assert_eq!(
                router.plan(&weighted, &none, Some(&session)).reason,
                "affinity"
            );
        }
        firsts.push(first);
    }
    assert_eq!(
        firsts,
        ["a/m1", "b/m2", "c/m3", "a/m1"],
        "pinned turns do not consume weighted slots"
    );

    g.session_ttl_secs = 0;
    router.remember(&g, Some("s2"), "c/m3");
    assert_ne!(router.plan(&g, &none, Some("s2")).reason, "affinity");

    router.delete("coding").unwrap();
    assert!(Router::new(&dir).groups().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn health_filters_leaves_and_keeps_via_aligned() {
    let dir = std::env::temp_dir().join(format!("tl-gw-health-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let providers = vec!["a".to_string(), "b".to_string(), "c".to_string()];
    let router = Router::new(&dir);
    let pool = nested("pool", Strategy::Rotate, &["a/m1", "b/m2"]);
    let top = nested("top", Strategy::Failover, &["group/pool", "c/m3"]);
    router.upsert(pool, &providers).unwrap();
    router.upsert(top.clone(), &providers).unwrap();

    let health = HealthSnapshot::for_test(&["a/m1"], &[]);
    let plan = router.plan_with_health(&top, &Features::default(), None, &health);
    assert_eq!(plan.candidates, ["b/m2", "c/m3"]);
    assert_eq!(plan.via, [Some("pool".to_string()), None]);
    assert_eq!(plan.excluded.len(), 1);
    assert_eq!(
        (plan.excluded[0].member.as_str(), plan.excluded[0].reason),
        ("a/m1", "unhealthy")
    );
    let trace = build_trace(&top, &plan, &[]);
    assert_eq!(
        row(&trace, "b/m2").2,
        ["strategy_first", "nested", "not_reached"]
    );
    assert_eq!(row(&trace, "a/m1"), (None, "excluded", vec!["unhealthy"]));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn health_never_filters_manual_and_falls_back_when_all_are_unhealthy() {
    let dir = std::env::temp_dir().join(format!("tl-gw-health-manual-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let router = Router::new(&dir);
    let mut manual = group(Strategy::Manual, vec![]);
    manual.manual_member = Some("a/m1".into());
    let health = HealthSnapshot::for_test(&["a/m1"], &[]);
    let plan = router.plan_with_health(&manual, &Features::default(), None, &health);
    assert_eq!(plan.candidates, ["a/m1"]);
    assert!(plan.excluded.is_empty());

    let failover = group(Strategy::Failover, vec![]);
    let all = HealthSnapshot::for_test(&["a/m1", "b/m2", "c/m3"], &[]);
    let plan = router.plan_with_health(&failover, &Features::default(), None, &all);
    assert_eq!(plan.candidates, ["a/m1", "b/m2", "c/m3"]);
    assert!(plan.excluded.is_empty());
    assert!(plan.detail.contains("全部成员健康检查未通过"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn unhealthy_affinity_is_not_claimed_by_the_new_primary() {
    let dir = std::env::temp_dir().join(format!("tl-gw-health-affinity-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let router = Router::new(&dir);
    let g = group(Strategy::Failover, vec![]);
    router.remember(&g, Some("s1"), "a/m1");
    let health = HealthSnapshot::for_test(&["a/m1"], &[]);
    let plan = router.plan_with_health(&g, &Features::default(), Some("s1"), &health);
    assert_eq!(plan.candidates, ["b/m2", "c/m3"]);
    assert_eq!(plan.reason, "failover");
    assert!(plan.detail.contains("会话保持成员健康检查未通过"));
    let trace = build_trace(&g, &plan, &[]);
    assert_eq!(
        row(&trace, "b/m2"),
        (
            Some(0),
            "not_reached",
            vec!["strategy_first", "not_reached"]
        )
    );
    assert_eq!(row(&trace, "a/m1"), (None, "excluded", vec!["unhealthy"]));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn cooled_unhealthy_affinity_is_not_claimed_by_the_new_primary() {
    let dir = std::env::temp_dir().join(format!("tl-gw-health-cooled-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let router = Router::new(&dir);
    let g = group(Strategy::Failover, vec![]);
    router.remember(&g, Some("s1"), "a/m1");
    router.cool("a/m1", Pause::Backoff);
    let health = HealthSnapshot::for_test(&["a/m1"], &[]);
    let plan = router.plan_with_health(&g, &Features::default(), Some("s1"), &health);
    assert_eq!(plan.candidates, ["b/m2", "c/m3"]);
    assert_eq!(plan.reason, "failover");
    assert!(plan.detail.contains("会话保持成员健康检查未通过"));
    let trace = build_trace(&g, &plan, &[]);
    assert_eq!(
        row(&trace, "b/m2"),
        (
            Some(0),
            "not_reached",
            vec!["strategy_first", "not_reached"]
        )
    );
    assert_eq!(row(&trace, "a/m1"), (None, "excluded", vec!["unhealthy"]));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn unhealthy_rule_primary_uses_the_strategy_reason() {
    let dir = std::env::temp_dir().join(format!("tl-gw-health-rule-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let router = Router::new(&dir);
    let g = group(
        Strategy::Failover,
        vec![rule(RuleCondition::HasImage, "a/m1")],
    );
    let features = Features {
        has_image: true,
        ..Features::default()
    };
    let health = HealthSnapshot::for_test(&["a/m1"], &[]);
    let plan = router.plan_with_health(&g, &features, None, &health);
    assert_eq!(plan.candidates, ["b/m2", "c/m3"]);
    assert_eq!(plan.reason, "failover");
    assert!(plan.detail.contains("规则首选健康检查未通过"));
    let trace = build_trace(&g, &plan, &[]);
    assert_eq!(
        row(&trace, "b/m2"),
        (
            Some(0),
            "not_reached",
            vec!["strategy_first", "not_reached"]
        )
    );
    assert_eq!(row(&trace, "a/m1"), (None, "excluded", vec!["unhealthy"]));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn trace_codes_match_the_shared_fixture() {
    let golden: serde_json::Value = serde_json::from_str(include_str!(
        "../../../fixtures/routing-trace-codes-v1/codes.json"
    ))
    .unwrap();
    // Codes written as literals by the planner, the health snapshot and the probe.
    let mut codes: std::collections::BTreeSet<&str> = [
        "fallback",
        "nested",
        "not_reached",
        "manual_only",
        "not_planned",
        "cooling_down",
        "unhealthy",
        "disabled",
        "probe_unsupported",
    ]
    .into();
    for (reason, code) in golden["decisionReasons"].as_object().unwrap() {
        assert_eq!(primary_code(reason), code.as_str().unwrap(), "{reason}");
        codes.insert(primary_code(reason));
    }
    for outcome in ["ok", "failed", "rejected", "skipped"] {
        for status in [
            None,
            Some(400),
            Some(401),
            Some(402),
            Some(403),
            Some(404),
            Some(429),
            Some(503),
        ] {
            for error in [None, Some("insufficient quota")] {
                codes.insert(attempt_code(&tried("a/m1", outcome, status, error)));
            }
        }
    }
    let expected: std::collections::BTreeSet<&str> = golden["codes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|code| code.as_str().unwrap())
        .collect();
    assert_eq!(codes, expected);
}

#[test]
fn providers_over_budget_go_last_and_never_stop_a_request() {
    let dir = std::env::temp_dir().join(format!("tl-gw-budget-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let router = Router::new(&dir);
    let g = group(Strategy::Failover, vec![]);
    let plan = |session: Option<&str>, health: &HealthSnapshot| {
        router.plan_with_health(&g, &Features::default(), session, health)
    };
    let healthy = HealthSnapshot::default();
    router.remember(&g, Some("s1"), "a/m1");
    router.set_over_budget(["a".to_string()].into());

    let moved = plan(Some("s1"), &healthy);
    assert_eq!(moved.candidates, ["b/m2", "c/m3", "a/m1"]);
    assert_eq!(moved.reason, "failover", "the new leader was not pinned");
    assert!(moved.detail.contains("预算已用完"));
    let trace = build_trace(&g, &moved, &[]);
    assert_eq!(
        row(&trace, "a/m1"),
        (
            Some(2),
            "not_reached",
            vec!["fallback", "over_budget", "not_reached"]
        )
    );

    // A cooling member still goes before one that is over budget.
    router.cool("b/m2", Pause::Backoff);
    assert_eq!(plan(None, &healthy).candidates, ["c/m3", "b/m2", "a/m1"]);
    router.recover("b/m2");

    // The others are down, or over as well: the request still has a member.
    let down = HealthSnapshot::for_test(&["b/m2", "c/m3"], &[]);
    assert_eq!(plan(None, &down).candidates, ["a/m1"]);
    router.set_over_budget(["a", "b", "c"].map(String::from).into());
    let all = plan(None, &healthy);
    assert_eq!(all.candidates, ["a/m1", "b/m2", "c/m3"]);
    assert!(all.detail.contains("全部成员的预算都已用完"));

    // A pinned group is the user's explicit choice.
    let manual = group(Strategy::Manual, vec![]);
    let pinned = router.plan_with_health(&manual, &Features::default(), None, &healthy);
    assert_eq!(pinned.candidates, ["b/m2"]);
    assert!(pinned.over_budget.is_empty());

    router.set_over_budget(Default::default());
    assert_eq!(plan(None, &healthy).candidates, ["a/m1", "b/m2", "c/m3"]);
    let _ = std::fs::remove_dir_all(&dir);
}
