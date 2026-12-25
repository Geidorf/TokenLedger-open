//! `pricing::estimate_cost_tests` 的测试。

use std::fs;
use std::sync::atomic::{AtomicUsize, Ordering};

use rusqlite::Connection;
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::db;
use crate::pricing::editor::{get_prices_impl, price_rate_snapshot, reset_prices_impl};
use crate::pricing::effective_from::{EffectiveFrom, PriceDay};
use crate::pricing::overrides::{merge_price_overrides, price_overrides_from_edit};
use crate::pricing::rates::{
    default_prices, estimate_cache_savings, estimate_cache_savings_parts, estimate_cost,
    merge_discovered_prices, DiscoveredModelPrice,
};

static PRICE_TEST_COUNTER: AtomicUsize = AtomicUsize::new(0);

fn assert_roughly_eq(actual: f64, expected: f64) {
    assert!(
        (actual - expected).abs() < 0.000001,
        "expected {expected}, got {actual}"
    );
}

#[test]
fn price_overrides_are_merged_over_new_defaults() {
    let defaults = json!({
        "claude-fable-5": { "input": 10.0, "output": 50.0, "cache_input": 1.0, "cache_write": 12.5 },
        "new-model": { "input": 2.0, "output": 8.0 },
        "default": { "input": 1.0, "output": 3.0 }
    });
    let legacy_saved_defaults = json!({
        "claude-fable-5": { "input": 10.0, "output": 50.0 }
    });

    let merged = merge_price_overrides(&defaults, &legacy_saved_defaults);

    assert_eq!(merged["claude-fable-5"]["input"], json!(10.0));
    assert_eq!(merged["claude-fable-5"]["cache_input"], json!(1.0));
    assert_eq!(merged["claude-fable-5"]["cache_write"], json!(12.5));
    assert_eq!(merged["new-model"]["input"], json!(2.0));
}

#[test]
fn unchanged_default_prices_do_not_create_overrides() {
    let defaults = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "model": { "input": 2.0, "output": 8.0 }
    });

    assert_eq!(
        price_overrides_from_edit(&defaults, &Map::new(), &defaults, &defaults),
        Ok(Map::new())
    );
    // The editor sends integral prices back as JSON integers.
    let resent = json!({
        "default": { "input": 1, "output": 3 },
        "model": { "input": 2, "output": 8 }
    });
    assert_eq!(
        price_overrides_from_edit(&defaults, &Map::new(), &defaults, &resent),
        Ok(Map::new())
    );

    let edited = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "model": { "input": 2.25, "output": 8.0 }
    });
    assert_eq!(
        price_overrides_from_edit(&defaults, &Map::new(), &defaults, &edited).map(Value::Object),
        Ok(json!({ "model": { "input": 2.25 } }))
    );
}

#[test]
fn uses_longest_matching_model_key() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "gpt-4.1": { "input": 2.0, "output": 8.0, "cache_input": 0.5 },
        "gpt-4.1-mini": { "input": 0.4, "output": 1.6, "cache_input": 0.1 },
        "mimo-v2.5": { "input": 0.78, "output": 3.89, "cache_input": 0.16 },
        "mimo-v2.5-pro": { "input": 1.94, "output": 5.83, "cache_input": 0.39 }
    });

    assert_roughly_eq(
        estimate_cost(
            &prices,
            "other",
            "gpt-4.1-mini",
            1_000_000,
            1_000_000,
            1_000_000,
            0,
        ),
        2.1,
    );
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "other",
            "mimo-v2.5-pro",
            1_000_000,
            1_000_000,
            1_000_000,
            0,
        ),
        8.16,
    );
}

#[test]
fn bundled_prices_cover_recent_frontier_models() {
    let prices = default_prices();

    // GPT-5.6 于 2026-07-30（Terra/Luna）与 2026-08-21（Sol）降价，T10.168 按官方现价更正。
    assert_eq!(prices["gpt-5.6"]["input"], json!(4.0));
    assert_eq!(prices["gpt-5.6-sol"]["cache_write"], json!(5.0));
    assert_eq!(prices["gpt-5.6-terra"]["output"], json!(12.0));
    assert_eq!(prices["gpt-5.6-luna"]["cache_input"], json!(0.02));
    assert_eq!(prices["gpt-5.2"]["input"], json!(1.75));
    assert_eq!(prices["gpt-5-nano"]["output"], json!(0.4));
    assert_eq!(prices["claude-fable-5"]["output"], json!(50.0));
    // 官方已把发布价 2/10 定为标准价，原定 2026-09-01 涨到 3/15 未执行（T10.168 撤回 T10.92 的切换）。
    assert_eq!(prices["claude-sonnet-5"]["input"], json!(2.0));
    assert_eq!(prices["claude-sonnet-5"]["output"], json!(10.0));
    assert_eq!(prices["claude-sonnet-5"]["cache_input"], json!(0.2));
    assert_eq!(prices["claude-sonnet-5"]["cache_write"], json!(2.5));
    assert_eq!(prices["claude-mythos-5"]["cache_write"], json!(12.5));
}

#[test]
fn normalized_codex_input_bills_fresh_reads_and_writes_once() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "gpt-5.6-sol": {
            "input": 5.0,
            "output": 30.0,
            "cache_input": 0.5,
            "cache_write": 6.25
        }
    });

    // Codex scanner stores 100K fresh input separately from 800K reads
    // and 100K writes, plus 100K output:
    // $0.50 + $0.40 + $0.625 + $3.00.
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "codex",
            "gpt-5.6-sol",
            100_000,
            100_000,
            800_000,
            100_000,
        ),
        4.525,
    );
    assert_roughly_eq(
        estimate_cache_savings(&prices, "codex", "gpt-5.6-sol", 1_000_000),
        4.5,
    );
    // T10.183：同一 100K 写入按 (6.25 − 5) 计写入溢价 $0.125，已含在上面的预估费用里。
    let parts = estimate_cache_savings_parts(&prices, "codex", "gpt-5.6-sol", 800_000, 100_000);
    assert_roughly_eq(parts.read_saved, 3.6);
    assert_roughly_eq(parts.write_premium, 0.125);
    assert_eq!(
        (parts.fallback_read_tokens, parts.fallback_write_tokens),
        (0, 0)
    );
}

#[test]
fn falls_back_to_ten_percent_cache_price() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "model": { "input": 2.0, "output": 8.0 }
    });

    assert_roughly_eq(
        estimate_cost(
            &prices, "other", "model", 1_000_000, 1_000_000, 1_000_000, 0,
        ),
        10.2,
    );
}

#[test]
fn prices_cache_writes_separately_from_reads() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "claude-fable-5": { "input": 10.0, "output": 50.0, "cache_input": 1.0, "cache_write": 12.5 }
    });

    // 1M reads at $1 + 1M writes at $12.5, no fresh input/output.
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "claude",
            "claude-fable-5",
            0,
            0,
            1_000_000,
            1_000_000,
        ),
        13.5,
    );
    // Write price falls back to 1.25x input when not configured.
    let no_write = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "model": { "input": 2.0, "output": 8.0 }
    });
    assert_roughly_eq(
        estimate_cost(&no_write, "other", "model", 0, 0, 0, 1_000_000),
        2.5,
    );
}

#[test]
fn cache_savings_use_input_minus_read_price() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "claude-fable-5": { "input": 10.0, "output": 50.0, "cache_input": 1.0 }
    });
    // 1M cache reads: $10 as fresh input vs $1 as reads → $9 saved.
    assert_roughly_eq(
        estimate_cache_savings(&prices, "claude", "claude-fable-5", 1_000_000),
        9.0,
    );
}

fn discovered(tool: &str, model: &str) -> DiscoveredModelPrice {
    DiscoveredModelPrice {
        model_key: model.to_ascii_lowercase(),
        model: model.to_string(),
        tools: vec![tool.to_string()],
        first_seen_at: "2026-07-10 10:00:00".to_string(),
        last_seen_at: "2026-07-10 11:00:00".to_string(),
    }
}

#[test]
fn auto_discovery_adds_unmatched_models_without_duplicating_known_families() {
    let prices = default_prices();
    let before_cost = estimate_cost(
        &prices,
        "codex",
        "future-model-1",
        1_000_000,
        1_000_000,
        100_000,
        0,
    );
    let merged = merge_discovered_prices(
        prices,
        &[
            discovered("codex", "future-model-1"),
            discovered("codex", "future-model-10"),
            discovered("codex", "gpt-5.6-sol-2026-07-09"),
        ],
    );

    assert_eq!(
        merged["future-model-1"]["_meta"]["status"],
        json!("auto_discovered")
    );
    assert_eq!(
        merged["future-model-1"]["_meta"]["fallback_key"],
        json!("codex-agent")
    );
    assert!(merged.get("future-model-10").is_some());
    assert!(merged.get("gpt-5.6-sol-2026-07-09").is_none());
    assert!(merged["future-model-1"].get("cache_input").is_some());
    assert!(merged["future-model-1"].get("cache_write").is_some());

    let after_cost = estimate_cost(
        &merged,
        "codex",
        "future-model-1",
        1_000_000,
        1_000_000,
        100_000,
        0,
    );
    assert_roughly_eq(after_cost, before_cost);
}

#[test]
fn auto_discovery_never_overwrites_an_existing_user_price() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "future-model": { "input": 9.0, "output": 99.0 }
    });
    let merged = merge_discovered_prices(prices, &[discovered("codex", "future-model")]);

    assert_eq!(merged["future-model"]["input"], json!(9.0));
    assert!(merged["future-model"].get("_meta").is_none());
}

#[test]
fn repricing_change_detection_ignores_discovery_metadata() {
    let before = json!({
        "future-model": {
            "input": 1.0,
            "output": 3.0,
            "cache_input": 0.1,
            "cache_write": 1.25,
            "_meta": { "status": "auto_discovered", "last_seen_at": "10:00" }
        }
    });
    let after = json!({
        "future-model": {
            "input": 1.0,
            "output": 3.0,
            "cache_input": 0.1,
            "cache_write": 1.25,
            "_meta": { "status": "user_edited", "last_seen_at": "11:00" }
        }
    });

    assert_eq!(price_rate_snapshot(&before), price_rate_snapshot(&after));
}

#[test]
fn discovered_models_are_merged_into_effective_prices_and_survive_reset() {
    let app_dir = std::env::temp_dir().join(format!(
        "tokenledger_discovered_prices_{}_{}",
        std::process::id(),
        PRICE_TEST_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = fs::remove_dir_all(&app_dir);
    let app = AppContext::for_test(app_dir.clone());
    let db_path = app.db_path();
    db::init_db(&db_path).expect("initialize price discovery test db");
    let conn = Connection::open(&db_path).expect("open price discovery test db");
    conn.execute(
        "INSERT INTO discovered_models (tool, model_key, model)
             VALUES ('codex', 'provider-future-2027', 'Provider-Future-2027')",
        [],
    )
    .expect("insert discovered model");
    drop(conn);

    let prices = get_prices_impl(&app).expect("load effective prices");
    assert_eq!(
        prices["provider-future-2027"]["_meta"]["status"],
        json!("auto_discovered")
    );
    assert_eq!(
        prices["provider-future-2027"]["_meta"]["fallback_key"],
        json!("codex-agent")
    );

    let reset = reset_prices_impl(&app, EffectiveFrom::All, PriceDay::beginning_now())
        .expect("reset effective prices");
    assert_eq!(
        reset["prices"]["provider-future-2027"]["_meta"]["status"],
        json!("auto_discovered")
    );

    let _ = fs::remove_dir_all(app_dir);
}

#[test]
fn claude_fable_5_1_and_5_are_isolated_and_not_merged_by_substring() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "claude-fable-5": { "input": 10.0, "output": 50.0, "cache_input": 1.0, "cache_write": 12.5 },
        "claude-fable-5-1": { "input": 12.0, "output": 60.0, "cache_input": 1.2, "cache_write": 15.0 },
        "claude-unknown": { "input": 3.0, "output": 15.0 }
    });

    // claude-fable-5 matches exact
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "claude",
            "claude-fable-5",
            1_000_000,
            1_000_000,
            0,
            0,
        ),
        60.0,
    );

    // claude-fable-5-1 matches its own key, not claude-fable-5
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "claude",
            "claude-fable-5-1",
            1_000_000,
            1_000_000,
            0,
            0,
        ),
        72.0,
    );

    // A future version claude-fable-5-2 without explicit key must NOT match claude-fable-5,
    // but fall back to claude-unknown
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "claude",
            "claude-fable-5-2",
            1_000_000,
            1_000_000,
            0,
            0,
        ),
        18.0,
    );
}

#[test]
fn auto_discovery_surfaces_claude_fable_5_1_separately_when_not_in_table() {
    // Table only has claude-fable-5, NOT claude-fable-5-1
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "claude-fable-5": { "input": 10.0, "output": 50.0, "cache_input": 1.0, "cache_write": 12.5 },
        "claude-unknown": { "input": 3.0, "output": 15.0 }
    });

    let merged = merge_discovered_prices(prices, &[discovered("claude", "claude-fable-5-1")]);

    // claude-fable-5-1 must be auto-discovered and NOT suppressed by claude-fable-5
    assert!(merged.get("claude-fable-5-1").is_some());
    assert_eq!(
        merged["claude-fable-5-1"]["_meta"]["status"],
        json!("auto_discovered")
    );
}

#[test]
fn valid_date_and_latest_snapshots_still_resolve_to_base_family() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "codex-agent": { "input": 1.5, "output": 2.0 },
        "claude-3-5-sonnet": { "input": 3.0, "output": 15.0 },
        "gpt-5.6-sol": { "input": 5.0, "output": 30.0 }
    });

    // 8-digit date snapshot matches base family
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "claude",
            "claude-3-5-sonnet-20241022",
            1_000_000,
            1_000_000,
            0,
            0,
        ),
        18.0,
    );

    // ISO date snapshot matches base family
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "codex",
            "gpt-5.6-sol-2026-07-09",
            1_000_000,
            1_000_000,
            0,
            0,
        ),
        35.0,
    );

    // latest snapshot matches base family
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "codex",
            "gpt-5.6-sol-latest",
            1_000_000,
            1_000_000,
            0,
            0,
        ),
        35.0,
    );

    // Sub-version or variant does NOT match base family as a snapshot
    assert_roughly_eq(
        estimate_cost(
            &prices,
            "codex",
            "gpt-5.6-sol-pro",
            1_000_000,
            1_000_000,
            0,
            0,
        ),
        3.5, // falls back to codex-agent (1.5 + 2.0)
    );
}

#[test]
fn model_1_does_not_suppress_model_10() {
    let prices = json!({
        "default": { "input": 1.0, "output": 3.0 },
        "model-1": { "input": 1.0, "output": 2.0 }
    });

    let merged = merge_discovered_prices(prices, &[discovered("other", "model-10")]);

    assert!(merged.get("model-10").is_some());
    assert_eq!(
        merged["model-10"]["_meta"]["status"],
        json!("auto_discovered")
    );
}
