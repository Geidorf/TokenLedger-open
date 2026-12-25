//! 项目维度（行为契约 v1.2，T10.182）。项目归属只读自本机项目索引
//! （`project_index::behavior_view`，用户开启后才有数据）；本命令不写索引。
//! 项目数据只出现在本命令的响应里，不进入 Stats v2、云同步或导出。

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::{DateTime, Duration, Local, NaiveDate};
use chrono_tz::Tz;
use rusqlite::params_from_iter;
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::db;
use crate::pricing::{estimate_cost_with_price, load_prices, lookup_model_prices, prompt_tokens};
use crate::project_index::behavior_view;
use crate::project_index::behavior_view::{
    CollectingView, ProjectEntry, ProjectIndexView, SessionPlace,
};
use crate::usage::{
    append_stats_filters_with_entity, effective_tokens, gateway_overlay, overlay_row, query_bounds,
    read_local_rows_filtered, resolve_wall_time, rows_in_timezone, BoundarySide, DayStart,
    LocalStatsQuery, NormalizedStatsQuery, QueryBounds, StatRow, StatsRange, MAX_CUSTOM_RANGE_DAYS,
};

/// 聚合本机完整账本的行为分析数据。这里故意不复用 Stats v2 的 `history`
/// 数组：该数组是给首页展示的 200 条样本，而行为分析必须覆盖查询区间内的
/// 全部 token_logs 行。`projects` 是契约 v1.2 的可选项目筛选，`None` 与空数组
/// 都表示不筛选；`session_sort` 决定会话排行先按哪个指标排再截断。
pub fn get_local_behavior_analysis_impl(
    app: &AppContext,
    query: LocalStatsQuery,
    projects: Option<&[String]>,
    session_sort: SessionSort,
) -> Result<Value, String> {
    local_behavior_analysis_at(app, query, projects, session_sort, Local::now())
}

/// 会话排行按哪个指标取前若干名（契约 v1.4 的 `sessionSort`）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionSort {
    #[default]
    Tokens,
    Cost,
}

/// 会话排行的指标与名额：本机看板取 100 名，云端按天发布另有名额。
#[derive(Clone, Copy)]
pub(crate) struct SessionRanking {
    pub(crate) sort: SessionSort,
    pub(crate) limit: usize,
}

const LOCAL_SESSION_LIMIT: usize = 100;

/// 排在前面的更大。按费用排时，费用不可得的会话排在已知费用之后，它们之间再按有效 Token。
fn compare_sessions(sort: SessionSort, a: &BehaviorSession, b: &BehaviorSession) -> Ordering {
    let by_tokens = b.tokens.cmp(&a.tokens);
    match sort {
        SessionSort::Tokens => by_tokens,
        SessionSort::Cost => match (a.cost, b.cost) {
            (Some(a_cost), Some(b_cost)) => b_cost.total_cmp(&a_cost),
            (a_cost, b_cost) => b_cost.is_some().cmp(&a_cost.is_some()),
        }
        .then(by_tokens),
    }
}

/// 不带项目筛选的入口，与只发 `query` 的旧客户端走同一路径（测试与性能基线沿用）。
#[cfg(test)]
pub(super) fn get_local_behavior_analysis_impl_at(
    app: &AppContext,
    raw_query: LocalStatsQuery,
    now: DateTime<Local>,
) -> Result<Value, String> {
    local_behavior_analysis_at(app, raw_query, None, SessionSort::Tokens, now)
}

pub(super) fn local_behavior_analysis_at(
    app: &AppContext,
    raw_query: LocalStatsQuery,
    projects: Option<&[String]>,
    session_sort: SessionSort,
    now: DateTime<Local>,
) -> Result<Value, String> {
    let query = NormalizedStatsQuery::from_query(raw_query)?;
    let zoned_now = now.with_timezone(&query.tz);
    let day_start = DayStart::from_settings(app);
    let bounds = query_bounds(query.range, zoned_now, day_start)?;
    let db_path = app.db_path();
    db::init_db(&db_path).map_err(|error| error.to_string())?;
    let filter = BehaviorProjectFilter::from_request(projects);
    // 项目索引只读（契约 v1.2）。未采集时不读任何会话归属；此时带非空筛选直接报错，
    // 不把未过滤的数据当作过滤结果返回。索引读不出来时降级（root 决定 R-32）：不带
    // 筛选就省略项目维度，照常返回 v1.1 字段；带筛选返回固定错误码，从不外露 SQLite 原文。
    let index = match behavior_view::load(&db_path) {
        Ok(index) => Some(index),
        Err(_) if filter.is_some() => return Err(PROJECT_DIMENSION_UNAVAILABLE.to_string()),
        Err(_) => None,
    };
    let view = match &index {
        Some(ProjectIndexView::Off { .. }) if filter.is_some() => {
            return Err(PROJECT_DIMENSION_DISABLED.to_string());
        }
        Some(ProjectIndexView::On(view)) => Some(view),
        Some(ProjectIndexView::Off { .. }) | None => None,
    };
    let window = behavior_window(
        &db_path,
        &query,
        &bounds,
        zoned_now,
        day_start,
        view.zip(filter.as_ref()),
    )?;
    // The storage-time copy is a temporary: only the selected-zone rows stay alive.
    let mut rows = rows_in_timezone(
        &read_local_rows_filtered(
            &db_path,
            &query,
            window.start.as_ref(),
            &bounds.current_end,
            None,
        )?,
        query.tz,
    )?;
    let projects = match &index {
        None => BehaviorProjectScope::Unavailable,
        Some(ProjectIndexView::Off { state }) => BehaviorProjectScope::Off(state),
        Some(ProjectIndexView::On(view)) => {
            // Coverage counts ignore the project filter; the filter then applies
            // to every dimension, including the project fields themselves.
            let (indexed_sessions, pending_sessions) = behavior_index_coverage(view, &rows);
            if let Some(filter) = &filter {
                rows.retain(|row| {
                    filter.matches(view, behavior_place(view, &row.tool, &row.session_id))
                });
            }
            BehaviorProjectScope::On {
                view,
                filter: filter.as_ref(),
                indexed_sessions,
                pending_sessions,
            }
        }
    };
    let prices = load_prices(app);
    build_local_behavior_analysis(
        rows,
        &query,
        &bounds,
        &window,
        &prices,
        zoned_now,
        &projects,
        SessionRanking {
            sort: session_sort,
            limit: LOCAL_SESSION_LIMIT,
        },
    )
}

/// 行为分析实际扫描的区间。预设与自定义范围沿用 Stats v2 的 `query_bounds`，所以同一范围的
/// 合计与看板相同；`all` 在行为分析里只覆盖截至今天的最近 `MAX_CUSTOM_RANGE_DAYS` 天，
/// 与自定义范围同一上限，避免对多年账本做无界全量聚合。
pub(crate) struct BehaviorWindow {
    pub(crate) start: Option<DateTime<Tz>>,
    /// 仅 `all`：窗口之前仍有符合同一过滤条件的本机记录。
    pub(crate) truncated: bool,
    /// 窗口内的记录按它归到某一天；小时始终是钟面小时。
    pub(crate) day_start: DayStart,
}

fn behavior_window(
    db_path: &Path,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    now: DateTime<Tz>,
    day_start: DayStart,
    projects: Option<(&CollectingView, &BehaviorProjectFilter)>,
) -> Result<BehaviorWindow, String> {
    if query.range != StatsRange::All {
        return Ok(BehaviorWindow {
            start: bounds.current_start,
            truncated: false,
            day_start,
        });
    }
    let first_day = day_start.day_of(now.naive_local()) - Duration::days(MAX_CUSTOM_RANGE_DAYS - 1);
    let start = resolve_wall_time(
        now.timezone(),
        day_start.begins(first_day),
        BoundarySide::Start,
    )?;
    Ok(BehaviorWindow {
        start: Some(start),
        truncated: behavior_rows_exist_before(db_path, query, &start, projects)?,
        day_start,
    })
}

/// 同一过滤条件下，`start` 之前是否还有本机记录。复用窗口查询的过滤构造，保证
/// 设备/工具/模型/搜索口径一致；存储时间精确到秒，`<= start - 1s` 即 `< start`。
/// 项目筛选（契约 v1.2）也是过滤条件：带筛选时逐行按项目归属判断，命中即停。
fn behavior_rows_exist_before(
    db_path: &Path,
    query: &NormalizedStatsQuery,
    start: &DateTime<Tz>,
    projects: Option<(&CollectingView, &BehaviorProjectFilter)>,
) -> Result<bool, String> {
    let conn = gateway_overlay::open_stats_connection(db_path)?;
    let before = *start - Duration::seconds(1);
    let mut values = Vec::new();
    let Some((view, filter)) = projects else {
        let mut sql = "SELECT EXISTS(SELECT 1 FROM token_logs WHERE 1 = 1".to_string();
        append_stats_filters_with_entity(&mut sql, &mut values, None, &before, query, None);
        sql.push(')');
        return conn
            .query_row(&sql, params_from_iter(values.iter()), |row| {
                row.get::<_, i64>(0)
            })
            .map(|exists| exists != 0)
            .map_err(|error| error.to_string());
    };
    let mut sql = "SELECT tool, session_id FROM token_logs WHERE 1 = 1".to_string();
    append_stats_filters_with_entity(&mut sql, &mut values, None, &before, query, None);
    let mut statement = conn.prepare(&sql).map_err(|error| error.to_string())?;
    let mut rows = statement
        .query(params_from_iter(values.iter()))
        .map_err(|error| error.to_string())?;
    while let Some(row) = rows.next().map_err(|error| error.to_string())? {
        let tool: String = row.get(0).map_err(|error| error.to_string())?;
        let session_id: String = row.get(1).map_err(|error| error.to_string())?;
        if filter.matches(view, behavior_place(view, &tool, &session_id)) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn behavior_date_range(
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    window: &BehaviorWindow,
    first_record_at: Option<&str>,
    now: DateTime<Tz>,
) -> (NaiveDate, NaiveDate) {
    let start = query
        .range
        .custom_bounds()
        .map(|value| value.0)
        .or_else(|| bounds.current_start.as_ref().map(DateTime::date_naive))
        // A truncated `all` starts at the capped window; otherwise at the
        // oldest selected record so the axis carries no empty prefix.
        .or_else(|| {
            window
                .start
                .filter(|_| window.truncated)
                .map(|start| start.date_naive())
        })
        .or_else(|| {
            first_record_at
                .map(|timestamp| window.day_start.day_key(timestamp))
                .and_then(|date| NaiveDate::parse_from_str(&date, "%Y-%m-%d").ok())
        })
        .unwrap_or_else(|| window.day_start.day_of(now.naive_local()));
    let end = window.day_start.day_of(bounds.current_end.naive_local());
    (start, end.max(start))
}

/// 扫描器在来源缺少会话标识时写入的占位值（MiniMax、Marvis、部分 opencode 类日志等）。
/// 逐轮分析（`session_analysis::resolver`）同样把它视为缺少会话元数据。
const BEHAVIOR_UNKNOWN_SESSION_ID: &str = "unknown_session";

/// 行为分析里的真实会话 ID：空值、纯空白与占位值都视为缺失，不能被合并成一个“会话”。
/// 无会话的网关记录带合成 ID（契约 §2.5），同样不算会话，否则每个请求各成一个会话。
pub(crate) fn behavior_session_id(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    (!trimmed.is_empty()
        && trimmed != BEHAVIOR_UNKNOWN_SESSION_ID
        && !overlay_row::is_synthetic_session(trimmed))
    .then_some(raw)
}

/// 项目维度未开启或授权版本过低时，带非空 `projects` 筛选返回的错误码。
const PROJECT_DIMENSION_DISABLED: &str = "project_dimension_disabled";

/// 本机项目索引读不出来时，带非空 `projects` 筛选返回的错误码（不带筛选时省略项目维度）。
const PROJECT_DIMENSION_UNAVAILABLE: &str = "project_dimension_unavailable";

/// 项目筛选的保留值：全部未归属。
const BEHAVIOR_UNATTRIBUTED_KEY: &str = "@unattributed";

/// `projects[]` 最多返回的项目数，其余合并进 `projectsRemainder`。
const BEHAVIOR_PROJECT_LIMIT: usize = 50;

/// 无法归到项目的原因（`unattributed.reasons[].reason`），声明顺序即输出顺序。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum UnattributedReason {
    /// 来源不记录工作目录。
    UnsupportedSource,
    /// 来源支持，但日志已清理或不可读、缺字段、路径无效或超出读取上限。
    Unresolved,
    /// 尚未建立索引：会话还没有索引行。
    Pending,
    /// 缺少会话 ID：与 v1.1 `unknownSession*` 是同一批记录。
    MissingSession,
}

impl UnattributedReason {
    const ALL: [Self; 4] = [
        Self::UnsupportedSource,
        Self::Unresolved,
        Self::Pending,
        Self::MissingSession,
    ];

    fn as_str(self) -> &'static str {
        match self {
            Self::UnsupportedSource => "unsupported_source",
            Self::Unresolved => "unresolved",
            Self::Pending => "pending",
            Self::MissingSession => "missing_session",
        }
    }

    fn index(self) -> usize {
        self as usize
    }
}

/// 一条记录在项目维度中的归属。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BehaviorPlace {
    /// `CollectingView::projects` 的下标：命名项目或固定分组。
    Project(usize),
    Unattributed(UnattributedReason),
}

fn behavior_place(view: &CollectingView, tool: &str, raw_session_id: &str) -> BehaviorPlace {
    match behavior_session_id(raw_session_id) {
        Some(session_id) => session_place(view, tool, session_id),
        None => BehaviorPlace::Unattributed(UnattributedReason::MissingSession),
    }
}

/// 真实会话的归属；索引里还没有行的会话算“尚未建立索引”。
fn session_place(view: &CollectingView, tool: &str, session_id: &str) -> BehaviorPlace {
    match view.place(tool, session_id) {
        Some(SessionPlace::Project(index)) => BehaviorPlace::Project(index),
        Some(SessionPlace::UnsupportedSource) => {
            BehaviorPlace::Unattributed(UnattributedReason::UnsupportedSource)
        }
        Some(SessionPlace::Unresolved) => {
            BehaviorPlace::Unattributed(UnattributedReason::Unresolved)
        }
        None => BehaviorPlace::Unattributed(UnattributedReason::Pending),
    }
}

/// 项目筛选：取值是响应返回的不透明 `key`，另有保留值 `@unattributed`（全部未归属）。
/// 不认识的键不匹配任何记录，也不报错。
pub(crate) struct BehaviorProjectFilter {
    /// 去重后按码点序，原样回显到 `meta.projectDimension.filter`。
    keys: Vec<String>,
    unattributed: bool,
}

impl BehaviorProjectFilter {
    /// `None` 与空数组都表示不筛选。
    fn from_request(projects: Option<&[String]>) -> Option<Self> {
        let projects = projects.filter(|keys| !keys.is_empty())?;
        let mut keys = projects.to_vec();
        keys.sort_unstable();
        keys.dedup();
        let unattributed = keys.iter().any(|key| key == BEHAVIOR_UNATTRIBUTED_KEY);
        Some(Self { keys, unattributed })
    }

    fn matches(&self, view: &CollectingView, place: BehaviorPlace) -> bool {
        match place {
            BehaviorPlace::Project(index) => {
                self.keys.binary_search(&view.projects[index].key).is_ok()
            }
            BehaviorPlace::Unattributed(_) => self.unattributed,
        }
    }
}

/// 一次行为聚合的项目维度。
pub(crate) enum BehaviorProjectScope<'v> {
    /// 项目索引读不出来（R-32）：省略 `meta.projectDimension`，与不支持项目维度的
    /// 后端相同，其余字段照常。
    Unavailable,
    /// 未开启（`disabled`）或授权版本过低（`consent_required`）：只报告
    /// `meta.projectDimension.state`，不输出任何项目内容。
    Off(&'static str),
    /// 采集中（`indexing`、`ready`、`failed`）。
    On {
        view: &'v CollectingView,
        filter: Option<&'v BehaviorProjectFilter>,
        /// 所选范围内（不计项目筛选）已有、尚无索引行的真实会话数。
        indexed_sessions: usize,
        pending_sessions: usize,
    },
}

impl<'v> BehaviorProjectScope<'v> {
    fn view(&self) -> Option<&'v CollectingView> {
        match self {
            Self::On { view, .. } => Some(view),
            Self::Off(_) | Self::Unavailable => None,
        }
    }
}

/// 所选范围内（不计项目筛选）已有索引行与尚无索引行的真实会话数。
fn behavior_index_coverage(view: &CollectingView, rows: &[StatRow]) -> (usize, usize) {
    let mut seen: HashSet<(&str, &str)> = HashSet::new();
    let (mut indexed, mut pending) = (0, 0);
    for row in rows {
        let Some(session_id) = behavior_session_id(&row.session_id) else {
            continue;
        };
        if seen.insert((row.tool.as_str(), session_id)) {
            if view.place(&row.tool, session_id).is_some() {
                indexed += 1;
            } else {
                pending += 1;
            }
        }
    }
    (indexed, pending)
}

/// 一个项目、固定分组或一类未归属在所选区间内的聚合。
struct BehaviorProjectTotals<'a> {
    tokens: i64,
    requests: i64,
    session_count: i64,
    /// D5① 的单条估价之和；任一记录不可得即为 `None`，不记 0，也不只加已知部分。
    cost: Option<f64>,
    tools: HashMap<&'a str, i64>,
}

impl<'a> BehaviorProjectTotals<'a> {
    fn new() -> Self {
        Self {
            tokens: 0,
            requests: 0,
            session_count: 0,
            cost: Some(0.0),
            tools: HashMap::new(),
        }
    }

    fn add(&mut self, tool: &'a str, tokens: i64, cost: Option<f64>) {
        self.tokens += tokens;
        self.requests += 1;
        add_behavior_cost(&mut self.cost, cost);
        *self.tools.entry(tool).or_insert(0) += tokens;
    }

    /// 合计（项目余量、未归属合计）；工具构成不参与。
    fn absorb(&mut self, other: &Self) {
        self.tokens += other.tokens;
        self.requests += other.requests;
        self.session_count += other.session_count;
        add_behavior_cost(&mut self.cost, other.cost);
    }

    /// `[{ id, tokens }]`，按有效 Token 倒序、同值按工具名字节序。
    fn tool_rows(&self) -> Vec<Value> {
        let mut tools: Vec<(&str, i64)> = self
            .tools
            .iter()
            .map(|(id, tokens)| (*id, *tokens))
            .collect();
        tools.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
        tools
            .into_iter()
            .map(|(id, tokens)| json!({ "id": id, "tokens": tokens }))
            .collect()
    }
}

/// 占比的分母是 `summary.tokens`（含未归属）；分母为 0 时不可得（`null`），不写 0。
fn behavior_share(tokens: i64, total: i64) -> Option<f64> {
    (total > 0).then(|| tokens as f64 / total as f64)
}

fn behavior_project_ref(entry: &ProjectEntry) -> Value {
    json!({ "key": entry.key, "label": entry.label, "kind": entry.kind })
}

/// 写入 v1.2 项目字段。未采集时只写 `meta.projectDimension.state`；索引读不出来时什么都不写。
fn insert_behavior_projects(
    result: &mut Value,
    scope: &BehaviorProjectScope<'_>,
    project_totals: HashMap<usize, BehaviorProjectTotals<'_>>,
    unattributed: &[BehaviorProjectTotals<'_>],
    total_tokens: i64,
) {
    let (view, filter, indexed_sessions, pending_sessions) = match scope {
        BehaviorProjectScope::Unavailable => return,
        BehaviorProjectScope::Off(state) => {
            result["meta"]["projectDimension"] = json!({ "state": state });
            return;
        }
        BehaviorProjectScope::On {
            view,
            filter,
            indexed_sessions,
            pending_sessions,
        } => (*view, *filter, *indexed_sessions, *pending_sessions),
    };
    let mut dimension = json!({
        "state": view.state,
        "indexedSessions": indexed_sessions,
        "pendingSessions": pending_sessions,
        "filter": filter.map_or(&[][..], |filter| filter.keys.as_slice()),
    });
    if view.state == "failed" {
        // Only a fixed backfill code or null: never a path or raw error text.
        dimension["lastFailure"] = json!(view.last_failure);
    }
    result["meta"]["projectDimension"] = dimension;

    let mut ranked: Vec<_> = project_totals.into_iter().collect();
    ranked.sort_by(|(a_index, a), (b_index, b)| {
        b.tokens.cmp(&a.tokens).then_with(|| {
            view.projects[*a_index]
                .key
                .cmp(&view.projects[*b_index].key)
        })
    });
    let rest = if ranked.len() > BEHAVIOR_PROJECT_LIMIT {
        ranked.split_off(BEHAVIOR_PROJECT_LIMIT)
    } else {
        Vec::new()
    };
    let project_rows: Vec<Value> = ranked
        .iter()
        .map(|(index, totals)| {
            let entry = &view.projects[*index];
            json!({
                "key": entry.key,
                "label": entry.label,
                "kind": entry.kind,
                "tokens": totals.tokens,
                "requests": totals.requests,
                "sessionCount": totals.session_count,
                "cost": totals.cost,
                "share": behavior_share(totals.tokens, total_tokens),
                "tools": totals.tool_rows()
            })
        })
        .collect();
    let remainder = if rest.is_empty() {
        Value::Null
    } else {
        let mut sum = BehaviorProjectTotals::new();
        for (_, totals) in &rest {
            sum.absorb(totals);
        }
        json!({
            "tokens": sum.tokens,
            "requests": sum.requests,
            "sessionCount": sum.session_count,
            "cost": sum.cost,
            "share": behavior_share(sum.tokens, total_tokens),
            "projectCount": rest.len()
        })
    };
    let mut all = BehaviorProjectTotals::new();
    let mut reasons = Vec::new();
    for reason in UnattributedReason::ALL {
        let totals = &unattributed[reason.index()];
        all.absorb(totals);
        if totals.requests > 0 {
            reasons.push(json!({
                "reason": reason.as_str(),
                "tokens": totals.tokens,
                "requests": totals.requests,
                // Records without a session ID are no sessions: the count is
                // unknown (null), never 0.
                "sessionCount": (reason != UnattributedReason::MissingSession)
                    .then_some(totals.session_count),
                "share": behavior_share(totals.tokens, total_tokens)
            }));
        }
    }
    if let Some(object) = result.as_object_mut() {
        object.insert("projects".to_string(), Value::Array(project_rows));
        object.insert("projectLimit".to_string(), json!(BEHAVIOR_PROJECT_LIMIT));
        object.insert("projectsTruncated".to_string(), json!(!rest.is_empty()));
        object.insert("projectsRemainder".to_string(), remainder);
        object.insert(
            "unattributed".to_string(),
            json!({
                "tokens": all.tokens,
                "requests": all.requests,
                "sessionCount": all.session_count,
                "cost": all.cost,
                "share": behavior_share(all.tokens, total_tokens),
                "reasons": reasons
            }),
        );
    }
}

/// 一次行为聚合内的记录估价。价格表在一次聚合内不变，`lookup_model_prices` 只取决于
/// 价格表、工具与模型，所以按 (工具, 模型) 缓存匹配到的价格项后，再经同一
/// `estimate_cost_with_price` 计价，结果与逐行 `estimate_cost_at` 逐位相同；省掉的是每行
/// 对整张价格表的最长匹配与字符串分配。
pub(crate) struct BehaviorPricer<'p, 'r> {
    prices: &'p Value,
    pub(super) matched: HashMap<(&'r str, &'r str), &'p Value>,
}

impl<'p, 'r> BehaviorPricer<'p, 'r> {
    pub(crate) fn new(prices: &'p Value) -> Self {
        Self {
            prices,
            matched: HashMap::new(),
        }
    }

    /// 一条记录的预估费用（USD），与 Stats v2 本机 `summary.totalCost` 同源同口径：已存
    /// `cost_usd` 优先，缺失时按当前价格表估算（最长模型匹配 → 工具回退 → `default`）。
    /// 结果不是有限的非负数（损坏的存储值）时视为不可得，绝不按 0 计入。
    pub(crate) fn row_cost(&mut self, row: &'r StatRow) -> Option<f64> {
        let cost = match row.cost_usd {
            Some(cost) => cost,
            None => {
                let prices = self.prices;
                let price = *self
                    .matched
                    .entry((row.tool.as_str(), row.model.as_str()))
                    .or_insert_with(|| lookup_model_prices(prices, &row.tool, &row.model));
                let price = crate::pricing::schedule::entry_for_record(
                    price,
                    &row.tool,
                    row.price_timestamp(),
                    prompt_tokens(
                        row.input_tokens,
                        row.cache_read_tokens(),
                        row.cache_write_tokens,
                    ),
                );
                estimate_cost_with_price(
                    &price,
                    row.input_tokens,
                    row.output_tokens,
                    row.cache_read_tokens(),
                    row.cache_write_tokens,
                )
            }
        };
        (cost.is_finite() && cost >= 0.0).then_some(cost)
    }
}

/// 任一记录费用不可得或累计溢出，合计即不可得；不拿部分金额冒充总额。
pub(super) fn add_behavior_cost(total: &mut Option<f64>, cost: Option<f64>) {
    *total = match (*total, cost) {
        (Some(sum), Some(cost)) => Some(sum + cost).filter(|sum| sum.is_finite()),
        _ => None,
    };
}

/// 一个工具在所选区间内的聚合。
#[derive(Default)]
struct BehaviorTool<'a> {
    tokens: i64,
    requests: i64,
    session_ids: HashSet<&'a str>,
    /// 缺少会话 ID 的记录数（契约 v1.1 `tools[].unknownSessionRecords`）：让界面在工具行
    /// 注明缺失，而不是用 `sessionCount: 0` 掩盖未知（GLB-01）。
    unknown_session_records: i64,
}

/// 一个真实会话在所选区间内的聚合（D5①：费用、起止时间与主模型，只增字段）。
struct BehaviorSession<'a> {
    tokens: i64,
    requests: i64,
    cost: Option<f64>,
    first_at: &'a str,
    last_at: &'a str,
    /// (模型, 有效 Token, 记录数)。一个会话通常只用一两个模型，线性查找即可。
    models: Vec<(&'a str, i64, i64)>,
    /// 契约 v1.2：会话的项目归属，首次见到会话时查一次索引；未采集时为 `None`。
    place: Option<BehaviorPlace>,
}

impl<'a> BehaviorSession<'a> {
    fn new(timestamp: &'a str, place: Option<BehaviorPlace>) -> Self {
        Self {
            tokens: 0,
            requests: 0,
            cost: Some(0.0),
            first_at: timestamp,
            last_at: timestamp,
            models: Vec::new(),
            place,
        }
    }

    fn add(&mut self, row: &'a StatRow, tokens: i64, cost: Option<f64>) {
        self.tokens += tokens;
        self.requests += 1;
        add_behavior_cost(&mut self.cost, cost);
        // Selected-zone wall clock `YYYY-MM-DD HH:MM:SS` sorts chronologically.
        self.first_at = self.first_at.min(row.timestamp.as_str());
        self.last_at = self.last_at.max(row.timestamp.as_str());
        match self
            .models
            .iter_mut()
            .find(|(model, _, _)| *model == row.model)
        {
            Some(entry) => {
                entry.1 += tokens;
                entry.2 += 1;
            }
            None => self.models.push((row.model.as_str(), tokens, 1)),
        }
    }

    /// 会话内有效 Token 最多的模型；Token 相同取记录多者，再取模型名字节序靠前者。
    fn top_model(&self) -> Option<&'a str> {
        self.models
            .iter()
            .max_by(|a, b| a.1.cmp(&b.1).then(a.2.cmp(&b.2)).then_with(|| b.0.cmp(a.0)))
            .map(|(model, _, _)| *model)
    }
}

fn percentile_nearest_rank(values: &[i64], percentile: f64) -> i64 {
    if values.is_empty() {
        return 0;
    }
    let rank = ((values.len() as f64 * percentile).ceil() as usize).max(1);
    values[rank.min(values.len()) - 1]
}

pub(super) fn build_request_size_bins(values: &[i64]) -> Vec<Value> {
    if values.is_empty() {
        return vec![json!({ "lower": 0, "upper": 1000, "requests": 0 })];
    }
    const MAX_BINS: i64 = 32;
    let max = *values.iter().max().unwrap_or(&0);
    // Keep the familiar 0..1000 bucket for ordinary requests, while capping
    // work and response size for unusually large single requests.
    let thousand_buckets = max.max(0) / 1000 + 1;
    let bucket_stride = (thousand_buckets + MAX_BINS - 1) / MAX_BINS;
    let width = bucket_stride.max(1).saturating_mul(1000);
    let bin_count = ((max / width) + 1).max(1) as usize;
    let mut counts = vec![0usize; bin_count];
    for value in values {
        let index = (*value / width).max(0) as usize;
        counts[index.min(bin_count - 1)] += 1;
    }
    counts
        .into_iter()
        .enumerate()
        .map(|(index, requests)| {
            let lower = index as i64 * width;
            json!({ "lower": lower, "upper": lower.saturating_add(width), "requests": requests })
        })
        .collect()
}

/// 逐行累积行为分析的全部计数器。
///
/// 这 17 个平行的 map 此前都摊在 `build_local_behavior_analysis` 的开头，
/// 「一行记录要同时更新哪些东西」这条规则因此没有名字，也没有隔开的地方可以单独测。
struct BehaviorAccumulator<'a> {
    total_tokens: i64,
    input_tokens: i64,
    output_tokens: i64,
    cached_tokens: i64,
    unknown_session_records: i64,
    unknown_session_tokens: i64,
    total_cost: Option<f64>,
    tools: HashMap<&'a str, BehaviorTool<'a>>,
    sessions: HashMap<(&'a str, &'a str), BehaviorSession<'a>>,
    models: HashSet<String>,
    active_days: HashSet<String>,
    day_hours: HashMap<(String, u32), (i64, i64)>,
    model_hours: HashMap<(u32, String), (i64, i64)>,
    model_days: HashMap<(String, String), (i64, i64)>,
    request_sizes: HashMap<String, Vec<i64>>,
    project_totals: HashMap<usize, BehaviorProjectTotals<'a>>,
    unattributed: Vec<BehaviorProjectTotals<'a>>,
}

impl<'a> BehaviorAccumulator<'a> {
    fn new() -> Self {
        Self {
            total_tokens: 0,
            input_tokens: 0,
            output_tokens: 0,
            cached_tokens: 0,
            unknown_session_records: 0,
            unknown_session_tokens: 0,
            total_cost: Some(0.0),
            tools: HashMap::new(),
            sessions: HashMap::new(),
            models: HashSet::new(),
            active_days: HashSet::new(),
            day_hours: HashMap::new(),
            model_hours: HashMap::new(),
            model_days: HashMap::new(),
            request_sizes: HashMap::new(),
            project_totals: HashMap::new(),
            unattributed: UnattributedReason::ALL
                .iter()
                .map(|_| BehaviorProjectTotals::new())
                .collect(),
        }
    }

    /// 一行记录同时喂给十几个计数器。这里是唯一一处「一行算进哪些桶」的规则。
    fn add_row(
        &mut self,
        row: &'a StatRow,
        date: String,
        pricer: &mut BehaviorPricer<'_, 'a>,
        project_view: Option<&CollectingView>,
    ) {
        let tokens = effective_tokens(row.input_tokens, row.output_tokens);
        let hour = row
            .timestamp
            .get(11..13)
            .and_then(|value| value.parse::<u32>().ok())
            .unwrap_or(0);
        let cost = pricer.row_cost(row);
        self.total_tokens += tokens;
        self.input_tokens += row.input_tokens;
        self.output_tokens += row.output_tokens;
        self.cached_tokens += row.cached_tokens;
        add_behavior_cost(&mut self.total_cost, cost);
        self.models.insert(row.model.clone());
        self.active_days.insert(date.clone());
        let tool = self.tools.entry(row.tool.as_str()).or_default();
        tool.tokens += tokens;
        tool.requests += 1;
        let place = if let Some(session_id) = behavior_session_id(&row.session_id) {
            tool.session_ids.insert(session_id);
            let session = self
                .sessions
                .entry((row.tool.as_str(), session_id))
                .or_insert_with(|| {
                    BehaviorSession::new(
                        &row.timestamp,
                        project_view.map(|view| session_place(view, &row.tool, session_id)),
                    )
                });
            session.add(row, tokens, cost);
            session.place
        } else {
            tool.unknown_session_records += 1;
            self.unknown_session_records += 1;
            self.unknown_session_tokens += tokens;
            project_view.map(|_| BehaviorPlace::Unattributed(UnattributedReason::MissingSession))
        };
        match place {
            Some(BehaviorPlace::Project(index)) => self
                .project_totals
                .entry(index)
                .or_insert_with(BehaviorProjectTotals::new)
                .add(&row.tool, tokens, cost),
            Some(BehaviorPlace::Unattributed(reason)) => {
                self.unattributed[reason.index()].add(&row.tool, tokens, cost)
            }
            None => {}
        }
        let bucket = self.day_hours.entry((date.clone(), hour)).or_insert((0, 0));
        bucket.0 += tokens;
        bucket.1 += 1;
        let bucket = self
            .model_hours
            .entry((hour, row.model.clone()))
            .or_insert((0, 0));
        bucket.0 += tokens;
        bucket.1 += 1;
        let bucket = self
            .model_days
            .entry((date, row.model.clone()))
            .or_insert((0, 0));
        bucket.0 += tokens;
        bucket.1 += 1;
        self.request_sizes
            .entry(row.model.clone())
            .or_default()
            .push(tokens);
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_local_behavior_analysis(
    rows: Vec<StatRow>,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    window: &BehaviorWindow,
    prices: &Value,
    now: DateTime<Tz>,
    projects: &BehaviorProjectScope<'_>,
    ranking: SessionRanking,
) -> Result<Value, String> {
    let first_record_at = rows
        .iter()
        .map(|row| row.timestamp.as_str())
        .min()
        .map(str::to_string);
    let last_record_at = rows
        .iter()
        .map(|row| row.timestamp.as_str())
        .max()
        .map(str::to_string);
    let (range_start, range_end) =
        behavior_date_range(query, bounds, window, first_record_at.as_deref(), now);

    let mut pricer = BehaviorPricer::new(prices);
    let project_view = projects.view();
    let mut acc = BehaviorAccumulator::new();
    // 月、年与自定义范围从零点起：第一天零点到起始时刻之间的记录没有更早的一天可归，算进第一天，
    // 各日之和才等于合计。
    let first_day = range_start.format("%Y-%m-%d").to_string();
    for row in &rows {
        let date = window.day_start.day_key(&row.timestamp);
        acc.add_row(row, date.max(first_day.clone()), &mut pricer, project_view);
    }

    let mut tool_rows: Vec<_> = acc
        .tools
        .into_iter()
        .map(|(id, tool)| {
            json!({
                "id": id,
                "tokens": tool.tokens,
                "requests": tool.requests,
                "sessionCount": tool.session_ids.len(),
                "unknownSessionRecords": tool.unknown_session_records
            })
        })
        .collect();
    tool_rows.sort_by(|a, b| {
        b["tokens"]
            .as_i64()
            .cmp(&a["tokens"].as_i64())
            .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()))
    });

    // Every real session belongs to exactly one project or acc.unattributed reason.
    for session in acc.sessions.values() {
        match session.place {
            Some(BehaviorPlace::Project(index)) => {
                if let Some(totals) = acc.project_totals.get_mut(&index) {
                    totals.session_count += 1;
                }
            }
            Some(BehaviorPlace::Unattributed(reason)) => {
                acc.unattributed[reason.index()].session_count += 1;
            }
            None => {}
        }
    }

    // Rank by the requested metric first, then cut to the limit of the destination.
    let mut ranked_sessions: Vec<_> = acc.sessions.into_iter().collect();
    ranked_sessions.sort_by(|((a_tool, a_id), a), ((b_tool, b_id), b)| {
        compare_sessions(ranking.sort, a, b)
            .then_with(|| a_tool.cmp(b_tool))
            .then_with(|| a_id.cmp(b_id))
    });
    let session_count = ranked_sessions.len();
    let sessions_truncated = session_count > ranking.limit;
    ranked_sessions.truncate(ranking.limit);
    let session_rows: Vec<_> = ranked_sessions
        .into_iter()
        .map(|((tool, id), session)| {
            let mut row = json!({
                "id": id,
                "tool": tool,
                "tokens": session.tokens,
                "requests": session.requests,
                "cost": session.cost,
                "firstAt": session.first_at,
                "lastAt": session.last_at,
                "topModel": session.top_model()
            });
            if let (Some(view), Some(place)) = (project_view, session.place) {
                match place {
                    BehaviorPlace::Project(index) => {
                        row["project"] = behavior_project_ref(&view.projects[index]);
                    }
                    BehaviorPlace::Unattributed(reason) => {
                        row["project"] = Value::Null;
                        row["projectReason"] = json!(reason.as_str());
                    }
                }
            }
            row
        })
        .collect();

    let mut day_hour_rows: Vec<_> = acc.day_hours
        .into_iter()
        .map(|((date, hour), (tokens, requests))| json!({ "date": date, "hour": hour, "tokens": tokens, "requests": requests }))
        .collect();
    day_hour_rows.sort_by(|a, b| {
        a["date"]
            .as_str()
            .cmp(&b["date"].as_str())
            .then_with(|| a["hour"].as_u64().cmp(&b["hour"].as_u64()))
    });
    let mut model_hour_rows: Vec<_> = acc.model_hours
        .into_iter()
        .map(|((hour, model), (tokens, requests))| json!({ "hour": hour, "model": model, "tokens": tokens, "requests": requests }))
        .collect();
    model_hour_rows.sort_by(|a, b| {
        a["hour"]
            .as_u64()
            .cmp(&b["hour"].as_u64())
            .then_with(|| a["model"].as_str().cmp(&b["model"].as_str()))
    });
    let mut model_day_rows: Vec<_> = acc.model_days
        .into_iter()
        .map(|((date, model), (tokens, requests))| json!({ "date": date, "model": model, "tokens": tokens, "requests": requests }))
        .collect();
    model_day_rows.sort_by(|a, b| {
        a["date"]
            .as_str()
            .cmp(&b["date"].as_str())
            .then_with(|| a["model"].as_str().cmp(&b["model"].as_str()))
    });
    let mut request_size_rows: Vec<_> = acc
        .request_sizes
        .into_iter()
        .map(|(model, mut values)| {
            values.sort_unstable();
            let requests = values.len();
            json!({
                "model": model,
                "requests": requests,
                "p50": percentile_nearest_rank(&values, 0.5),
                "p90": percentile_nearest_rank(&values, 0.9),
                "max": values.last().copied().unwrap_or(0),
                "bins": build_request_size_bins(&values)
            })
        })
        .collect();
    // The first entry is the default selection: the model with the most records,
    // not whichever model name sorts first alphabetically.
    request_size_rows.sort_by(|a, b| {
        b["requests"]
            .as_u64()
            .cmp(&a["requests"].as_u64())
            .then_with(|| a["model"].as_str().cmp(&b["model"].as_str()))
    });

    let mut result = json!({
        "meta": {
            "source": "local",
            "complete": true,
            "range": query.range.as_str(),
            "start": range_start.format("%Y-%m-%d").to_string(),
            "end": range_end.format("%Y-%m-%d").to_string(),
            "timezone": query.timezone,
            "recordCount": rows.len(),
            "firstRecordAt": first_record_at,
            "lastRecordAt": last_record_at,
            "sessionLimit": ranking.limit,
            "sessionSort": ranking.sort,
            "sessionsTruncated": sessions_truncated,
            "rangeDayLimit": MAX_CUSTOM_RANGE_DAYS,
            "rangeTruncated": window.truncated
        },
        "summary": {
            "tokens": acc.total_tokens,
            "inputTokens": acc.input_tokens,
            "outputTokens": acc.output_tokens,
            "cachedTokens": acc.cached_tokens,
            "requests": rows.len(),
            "activeDays": acc.active_days.len(),
            "toolCount": tool_rows.len(),
            "sessionCount": session_count,
            "modelCount": acc.models.len(),
            "unknownSessionRecords": acc.unknown_session_records,
            "unknownSessionTokens": acc.unknown_session_tokens,
            "totalCost": acc.total_cost,
            "costComplete": acc.total_cost.is_some()
        },
        "tools": tool_rows,
        "sessions": session_rows,
        "dayHours": day_hour_rows,
        "modelHours": model_hour_rows,
        "modelDays": model_day_rows,
        "requestSizes": request_size_rows
    });
    insert_behavior_projects(
        &mut result,
        projects,
        acc.project_totals,
        &acc.unattributed,
        acc.total_tokens,
    );
    Ok(result)
}
