//! `commands::details_summary_matches_overview_tests` 的测试。
//!
//! 从 `commands/mod.rs` 的内联模块外迁（ADR-ARCH-050/051：测试占比过半即外迁）。
//! 本文件仍是 `commands` 的子模块，`use super::*` 仍可访问该模块的私有项。

use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn all_range_query() -> NormalizedStatsQuery {
    NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: "all".to_string(),
        timezone: "UTC".to_string(),
        machines: None,
        machine: None,
        tools: None,
        tool: None,
        models: None,
        model: None,
        search: None,
        token_mode: None,
        start: None,
        end: None,
    })
    .expect("normalize all-range query")
}

/// T10.205（修正 T10.196 评审 O-2）：明细合计（`filteredSummary.totalCost`）与
/// 总览 KPI（`summary.totalCost`）在一个小账本上必须相等，账本里有两行缺费用、
/// 同一 (工具, 模型)，其中一行缓存写入大于合计（拆分不可证明）——这类行此前在
/// 分组估价与逐行估价之间不相等（差 −4.202e-5 一类的小数）。
#[test]
fn details_total_cost_matches_the_overview_total_with_a_cache_write_exceeding_row() {
    let root = std::env::temp_dir().join(format!(
        "tokenledger-details-vs-overview-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&root);
    let app = AppContext::for_test(root.clone());
    let db_path = db::get_db_path(&app);
    db::init_db(&db_path).expect("initialize test database");
    {
        let conn = db::get_connection(&db_path).expect("open test database");
        // (tool, model, input, output, cached, cache_write, cost_usd, unique_key)
        let fixture = [
            (
                "codex",
                "gpt-5",
                500_000,
                100_000,
                0,
                0,
                Some(2.5),
                "priced",
            ),
            (
                "codex",
                "gpt-5",
                100_000,
                0,
                1_000,
                200,
                None,
                "cache-normal",
            ),
            // 写入(800) 大于合计(500)：拆分不可证明，触发 O-2。
            (
                "codex",
                "gpt-5",
                100_000,
                0,
                500,
                800,
                None,
                "cache-write-exceeds",
            ),
        ];
        for (tool, model, input, output, cached, cache_write, cost, key) in fixture {
            conn.execute(
                "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, \
                     cached_tokens, cache_write_tokens, timestamp, session_id, unique_key, \
                     cost_usd, machine_id, sync_status) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, '2026-09-24 10:00:00', 'session', ?7, ?8, \
                             'machine', 0)",
                rusqlite::params![tool, model, input, output, cached, cache_write, key, cost],
            )
            .expect("insert test log");
        }
    }

    let now = Local::now();
    let overview =
        get_local_stats_v2_snapshot_at(&app, all_range_query(), now).expect("overview stats");
    let overview_total = overview.stats["summary"]["totalCost"]
        .as_f64()
        .expect("overview totalCost must be a finite number for this fixture");

    let details = get_usage_details_normalized_at(&app, all_range_query(), None, None, 50, now)
        .expect("details");
    let details_total = details["filteredSummary"]["totalCost"]
        .as_f64()
        .expect("details totalCost must be a finite number for this fixture");

    assert_eq!(
        details_total.to_bits(),
        overview_total.to_bits(),
        "details filteredSummary.totalCost ({details_total}) must equal the overview \
             summary.totalCost ({overview_total})"
    );

    let _ = fs::remove_dir_all(root);
}
