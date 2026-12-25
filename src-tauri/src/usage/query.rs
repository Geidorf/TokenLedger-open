use serde::{Deserialize, Serialize};

use crate::stats_query::EntitySelectorInput;

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalStatsQuery {
    pub range: String,
    #[serde(default)]
    pub timezone: String,
    #[serde(default)]
    pub machines: Option<Vec<String>>,
    #[serde(default)]
    pub machine: Option<String>,
    #[serde(default)]
    pub tools: Option<Vec<String>>,
    #[serde(default)]
    pub tool: Option<String>,
    #[serde(default)]
    pub models: Option<Vec<String>>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
    #[serde(default)]
    pub token_mode: Option<String>,
    /// 仅 `range = "custom"` 时使用的本地日期闭区间（YYYY-MM-DD）。
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub end: Option<String>,
    /// 单日自定义范围按用户的一天取（每天的起始时刻起 24 小时），仅本机。
    #[serde(default)]
    pub by_day_start: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageDetailsQuery {
    #[serde(default)]
    pub scope: Option<String>,
    pub range: String,
    #[serde(default)]
    pub timezone: String,
    #[serde(default)]
    pub machines: Option<Vec<String>>,
    #[serde(default)]
    pub machine: Option<String>,
    #[serde(default)]
    pub tools: Option<Vec<String>>,
    #[serde(default)]
    pub tool: Option<String>,
    #[serde(default)]
    pub models: Option<Vec<String>>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
    #[serde(default)]
    pub token_mode: Option<String>,
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub end: Option<String>,
    /// 单日自定义范围按用户的一天取（每天的起始时刻起 24 小时），仅本机。
    #[serde(default)]
    pub by_day_start: bool,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<usize>,
    /// 契约 §2.7：只看这些供应商账号的网关与导入行，仅本机。
    #[serde(default)]
    pub providers: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct EntityDashboardQuery {
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub entity: Option<EntitySelectorInput>,
    pub range: String,
    #[serde(default)]
    pub timezone: String,
    #[serde(default)]
    pub machines: Option<Vec<String>>,
    #[serde(default)]
    pub machine: Option<String>,
    #[serde(default)]
    pub tools: Option<Vec<String>>,
    #[serde(default)]
    pub tool: Option<String>,
    #[serde(default)]
    pub models: Option<Vec<String>>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
    #[serde(default)]
    pub token_mode: Option<String>,
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub end: Option<String>,
    /// 单日自定义范围按用户的一天取（每天的起始时刻起 24 小时），仅本机。
    #[serde(default)]
    pub by_day_start: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct StatRow {
    pub(crate) id: i64,
    pub(crate) tool: String,
    pub(crate) model: String,
    pub(crate) input_tokens: i64,
    pub(crate) output_tokens: i64,
    /// Cache read + write combined (historical column).
    pub(crate) cached_tokens: i64,
    /// Write share of cached_tokens. A zero value is also used by sources
    /// that cannot distinguish reads from writes, so it is not provenance.
    pub(crate) cache_write_tokens: i64,
    pub(crate) cache_write_known: Option<bool>,
    pub(crate) usage_provenance: Option<String>,
    pub(crate) timestamp: String,
    /// The stored timestamp when `timestamp` was shifted into a query
    /// timezone (`rows_in_timezone`): prices are chosen by the instant the
    /// record happened, not by the shifted wall clock.
    pub(crate) pricing_timestamp: Option<String>,
    pub(crate) session_id: String,
    pub(crate) cost_usd: Option<f64>,
    pub(crate) machine_id: String,
}

impl StatRow {
    /// The timestamp that picks this record's price (price table schema 2).
    pub(super) fn price_timestamp(&self) -> &str {
        self.pricing_timestamp.as_deref().unwrap_or(&self.timestamp)
    }

    pub(crate) fn cache_split_is_proven(&self) -> bool {
        cache_split_is_proven(
            self.cached_tokens,
            self.cache_write_tokens,
            self.cache_write_known,
        )
    }

    pub(crate) fn cache_read_tokens(&self) -> i64 {
        (self.cached_tokens - self.cache_write_tokens).max(0)
    }
}

pub(crate) fn cache_split_is_proven(cached: i64, write: i64, known: Option<bool>) -> bool {
    if cached < 0 || write < 0 || write > cached {
        return false;
    }
    known.unwrap_or(cached == 0 || write > 0)
}

/// The headline token metric is "effective tokens" — input + output, the
/// volume that actually did work. Cache reads/writes used to be included
/// here, which made the totals 50-300x larger than what the providers' own
/// dashboards report and let cache-heavy tools dwarf everything else in the
/// charts. Cache volume is still tracked and surfaced separately.
pub(crate) fn effective_tokens(input: i64, output: i64) -> i64 {
    input + output
}

/// 自定义范围最长两年：日桶轴最多 731 个，足够复盘一整年并对比上一年。
pub(super) const MAX_CUSTOM_RANGE_DAYS: i64 = 731;

/// T10.185：云端 v2 RPC 自 T10.113 迁移 `20260905162953` 起已支持 `custom`；这条消息现在只在
/// 旧服务器身上出现——要么四个 v2 RPC 签名整体缺失（`CloudRpcFailureKind::MissingSignature`
/// 且请求是 custom，此时旧版 v1 签名也没有 start/end 参数，无法兜底），要么 v2 签名已部署但
/// 尚未跑过这条迁移，共享的 `private.tokenledger_normalize_query_v2` 会对 `custom` 报
/// `query-v2: invalid range custom`（`CloudRpcFailureKind::RangeUnsupported`，见
/// `is_custom_range_rejected_by_schema`）。两种情况都必须诚实降级为「云端范围受限」
/// （`classifyCloudFailure` 的 `range-unsupported`），绝不能显示「云端服务暂不可用」或掉回预设。
pub(crate) const CUSTOM_RANGE_CLOUD_UNSUPPORTED: crate::language::Text = crate::language::Text::new(
    "云端汇总暂不支持自定义日期范围；请切换到“本地机器”或选择预设范围。",
    "Cloud totals do not support custom date ranges yet. Switch to “This computer” or choose a preset range."
);
