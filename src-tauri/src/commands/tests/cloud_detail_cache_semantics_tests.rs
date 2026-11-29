//! `commands::cloud_detail_cache_semantics_tests` 的测试。
//!
//! 从 `commands/mod.rs` 的内联模块外迁（ADR-ARCH-050/051：测试占比过半即外迁）。
//! 本文件仍是 `commands` 的子模块，`use super::*` 仍可访问该模块的私有项。

use super::*;

#[test]
fn legacy_combined_cache_is_not_relabelled_as_cache_read() {
    let mut response = json!({
        "items": [
            {
                "id": "combined-only",
                "cachedTokens": 120
            },
            {
                "id": "split-source",
                "cachedTokens": 120,
                "cacheWriteTokens": 20
            },
            {
                "id": "explicit-read",
                "cachedTokens": 120,
                "cacheWriteTokens": 20,
                "cacheReadTokens": 75
            }
        ]
    });

    enrich_cloud_detail_items(&mut response);
    let items = response["items"].as_array().expect("detail items");
    assert!(items[0].get("cacheReadTokens").is_none());
    assert!(items[0].get("cacheWriteTokens").is_none());
    assert_eq!(items[1]["cacheReadTokens"], 100);
    assert_eq!(items[1]["cacheWriteTokens"], 20);
    assert_eq!(items[2]["cacheReadTokens"], 75);
    assert!(items
        .iter()
        .all(|item| item["granularity"].as_str() == Some("hour")));
}
