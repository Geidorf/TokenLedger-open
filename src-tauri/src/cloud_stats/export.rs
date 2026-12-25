//! 云端明细的整份导出。
//!
//! 云端没有能一次给全的接口，只能沿游标取完每一页，但取页、校验与写文件都在后端一次做完：
//! 全部取齐才写文件；每一页都确认还是同一个账号，换了就停下，不把两个账号的记录混在一起。

use std::collections::HashSet;

use serde_json::Value;

use super::queries::fetch_cloud_details_page;
use super::rpc::{normalize_details_request, CloudRpcContext};
use crate::app_paths::AppContext;
use crate::stats_query::ascii_trim;
use crate::usage::{write_cloud_usage_csv, UsageDetailsQuery};

/// 界面按这几个原因码显示对应的话（`src/hooks/useUsageDetails.ts`）。
const SESSION_CHANGED: &str = "export_session_changed";
const PAGES_INCONSISTENT: &str = "export_pages_inconsistent";
const UNSUPPORTED: &str = "export_unsupported";

const PAGE_ROWS: usize = 100;

pub(super) async fn export_cloud_usage_csv(
    app: &AppContext,
    raw: UsageDetailsQuery,
) -> Result<Value, String> {
    let mut request = normalize_details_request(&raw)?;
    request.limit = PAGE_ROWS;
    let mut context = CloudRpcContext::for_app(app).await?;
    let owner = account(&context);
    let mut pages = Pages::default();
    loop {
        let page =
            fetch_cloud_details_page(&context, &request)
                .await
                .map_err(|error| match context.session_lease.ensure_current(app) {
                    Ok(()) => error,
                    Err(_) => SESSION_CHANGED.to_string(),
                })?;
        request.cursor = pages.accept(page)?;
        if request.cursor.is_none() {
            break;
        }
        // 取很多页会跨过令牌刷新，所以每页重新拿会话；账号必须还是开始时那个。
        context = CloudRpcContext::for_app(app)
            .await
            .map_err(|_| SESSION_CHANGED.to_string())?;
        if account(&context) != owner {
            return Err(SESSION_CHANGED.to_string());
        }
    }
    context
        .session_lease
        .ensure_current(app)
        .map_err(|_| SESSION_CHANGED.to_string())?;
    context.session_lease.commit_if_current(app, || {
        write_cloud_usage_csv(app, &request.query, &pages.items)
    })
}

fn account(context: &CloudRpcContext) -> (String, String) {
    (
        context.config.supabase_url.clone(),
        context.session.user_id.clone(),
    )
}

/// 已取到的页。
#[derive(Default)]
struct Pages {
    items: Vec<Value>,
    seen: HashSet<String>,
}

impl Pages {
    /// 收下一页，返回下一页的游标；末页返回 `None`。只有正常末页能结束：
    /// 续页必须带来新行并推进游标，否则可能写出半份文件或无限取空页。
    fn accept(&mut self, mut page: Value) -> Result<Option<String>, String> {
        if page["status"] == "unavailable" {
            return Err(UNSUPPORTED.to_string());
        }
        let next = page["nextCursor"].as_str().map(str::to_string);
        let more = page["hasMore"].as_bool();
        let Some(rows) = page["items"].as_array_mut() else {
            return Err(PAGES_INCONSISTENT.to_string());
        };
        let advanced = !rows.is_empty();
        self.items.append(rows);
        match (more, next) {
            (Some(false), None) => Ok(None),
            (Some(true), Some(next)) if advanced => {
                let key = ascii_trim(&next).to_string();
                if key.is_empty() || !self.seen.insert(key) {
                    return Err(PAGES_INCONSISTENT.to_string());
                }
                Ok(Some(next))
            }
            _ => Err(PAGES_INCONSISTENT.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn page(id: i64, next: Option<&str>) -> Value {
        json!({ "items": [{ "id": id }], "nextCursor": next, "hasMore": next.is_some() })
    }

    #[test]
    fn every_page_is_kept_in_order_until_the_last_one() {
        let mut pages = Pages::default();
        assert_eq!(pages.accept(page(1, Some("a"))).unwrap(), Some("a".into()));
        assert_eq!(pages.accept(page(2, Some("b"))).unwrap(), Some("b".into()));
        let last = json!({ "items": [{ "id": 3 }], "hasMore": false });
        assert_eq!(pages.accept(last).unwrap(), None);
        assert_eq!(
            pages.items,
            [json!({ "id": 1 }), json!({ "id": 2 }), json!({ "id": 3 })]
        );
    }

    #[test]
    fn a_broken_page_chain_stops_instead_of_looping_or_truncating() {
        for broken in [
            page(2, Some(" a ")),
            json!({ "items": [], "nextCursor": "b", "hasMore": true }),
            json!({ "items": [{}], "nextCursor": null, "hasMore": true }),
            json!({ "items": [{}], "nextCursor": "b", "hasMore": false }),
            json!({ "nextCursor": null, "hasMore": false }),
        ] {
            let mut pages = Pages::default();
            pages.accept(page(1, Some("a"))).unwrap();
            assert_eq!(pages.accept(broken).unwrap_err(), PAGES_INCONSISTENT);
        }
        let unavailable = json!({ "status": "unavailable" });
        assert_eq!(
            Pages::default().accept(unavailable).unwrap_err(),
            UNSUPPORTED
        );
    }
}
