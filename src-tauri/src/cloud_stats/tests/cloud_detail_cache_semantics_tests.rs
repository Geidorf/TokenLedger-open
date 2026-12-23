//! `cloud_stats::cloud_detail_cache_semantics_tests` 的测试。

use serde_json::json;

use crate::cloud_stats::response::enrich_cloud_detail_items;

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
