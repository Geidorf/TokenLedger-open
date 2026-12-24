//! 一条记录实际生效的四项单价：与价格跳变判据（`scripts/check-price-table.mjs`）共用同一批样例。
//!
//! 判据在 JS 里另有一份选段、继承、分档与缺省规则；它与这里的规则不一致时，判据就会放过
//! 客户端实际会用上的价格跳变。`effective_rates_cases.json` 同时被那边的自测读取，
//! 改 `schedule.rs` 或 `rates.rs` 的规则必须两边同改。

use serde_json::Value;

use crate::pricing::rates::estimate_cost_with_price;
use crate::pricing::schedule::entry_for_record;

const CASES: &str = include_str!("effective_rates_cases.json");

/// 逐请求记账的工具：分档只对这类工具生效，判据按它比较。
const PER_REQUEST_TOOL: &str = "codex";

#[test]
fn effective_rates_match_the_shared_cases() {
    let document: Value = serde_json::from_str(CASES).expect("shared cases parse");
    let cases = document["cases"].as_array().expect("cases array");
    assert!(cases.len() >= 20, "shared cases went missing");
    assert!(crate::pricing::schedule::tool_uses_tiers(PER_REQUEST_TOOL));
    for case in cases {
        let name = case["name"].as_str().expect("case name");
        let timestamp = case["at"].as_str().unwrap_or("unknown time");
        let prompt_tokens = case["prompt_tokens"].as_i64().expect("prompt_tokens");
        let entry = entry_for_record(&case["entry"], PER_REQUEST_TOOL, timestamp, prompt_tokens);
        // 一百万 Token 的费用就是单价本身：走的是应用计价的同一个函数，缺省规则不另抄一份。
        let actual = [
            (
                "input",
                estimate_cost_with_price(&entry, 1_000_000, 0, 0, 0),
            ),
            (
                "output",
                estimate_cost_with_price(&entry, 0, 1_000_000, 0, 0),
            ),
            (
                "cache_input",
                estimate_cost_with_price(&entry, 0, 0, 1_000_000, 0),
            ),
            (
                "cache_write",
                estimate_cost_with_price(&entry, 0, 0, 0, 1_000_000),
            ),
        ];
        for (field, rate) in actual {
            let expected = case["rates"][field].as_f64().expect("expected rate");
            assert_eq!(rate, expected, "{name}: {field}");
        }
    }
}
