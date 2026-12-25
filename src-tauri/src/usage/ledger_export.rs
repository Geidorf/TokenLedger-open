//! 用量记录导出与数据库体检：CSV / JSON 的形状、逐行估价、库体积。
//!
//! 设置页、明细页与命令行的导出都从这里出去，规则只有一份：
//!
//! - **列只在 [`EXPORT_COLUMNS`] 定义一次**，CSV 与 JSON 从同一份取值生成；
//! - **行与明细列表同一套查询**（`append_stats_filters_with_entity` 加网关合并视图），
//!   导出的条数与合计对得上界面；
//! - **不可得写空，不写 0**（GLB-01）：这些列会被逐行相加；
//! - 落到哪个目录、叫什么名字由 `export_files` 决定，前端给不了路径。

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::Path;

use chrono::{DateTime, Local, Offset, TimeZone};
use chrono_tz::Tz;
use rusqlite::{params, params_from_iter, Connection};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::db;
use crate::device_identity::for_db_or_unknown;
use crate::export_files::PendingExport;
use crate::gateway::ContextSize;
use crate::pricing::{
    load_prices, load_prices_read_only, lookup_model_price_with_source, PriceSource,
};
use crate::usage::details::{normalize_local_details_query, open_details_connection};
use crate::usage::price_memo::PriceMemo;
use crate::usage::{
    append_stats_filters_with_entity, gateway_overlay, map_stat_row, query_bounds,
    storage_timestamp, timestamp_in_timezone, DayStart, LocalStatsQuery, NormalizedStatsQuery,
    QueryBounds, StatRow, UsageDetailsQuery, STAT_ROW_SELECT,
};

pub fn get_db_info_impl(app: &AppContext) -> Result<Value, String> {
    let db_path = app.db_path();
    let size_bytes = fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);

    let conn = db::get_connection(&db_path).map_err(|e| e.to_string())?;

    let total_records: i64 = conn
        .query_row("SELECT COUNT(*) FROM token_logs", [], |row| row.get(0))
        .unwrap_or(0);

    let machine_id = for_db_or_unknown(&db_path);
    let unsynced_records: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM token_logs
             WHERE (sync_status = 0 OR cloud_user_id IS NULL)
               AND coalesce(nullif(machine_id, ''), ?1) = ?1",
            params![machine_id],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let earliest: String = conn
        .query_row("SELECT MIN(timestamp) FROM token_logs", [], |row| {
            row.get(0)
        })
        .unwrap_or(None)
        .unwrap_or_else(|| "-".to_string());

    let latest: String = conn
        .query_row("SELECT MAX(timestamp) FROM token_logs", [], |row| {
            row.get(0)
        })
        .unwrap_or(None)
        .unwrap_or_else(|| "-".to_string());

    // T10.105c：暴露空闲页，让设置页能说明“可回收多少”而不是只报文件大小。
    let footprint = db::storage_footprint(&conn).ok();
    let reclaimable_bytes = footprint.map(|f| f.reclaimable_bytes()).unwrap_or(0);
    let freelist_pages = footprint.map(|f| f.freelist_pages).unwrap_or(0);

    Ok(json!({
        "path": db_path.to_string_lossy().to_string(),
        "totalRecords": total_records,
        "unsyncedRecords": unsynced_records,
        "sizeBytes": size_bytes,
        "reclaimableBytes": reclaimable_bytes,
        "freelistPages": freelist_pages,
        "earliest": earliest,
        "latest": latest,
    }))
}

/// 导出 CSV 的单元格。型号、工具、会话 ID 来自别的程序写的日志，以 `=`、`+`、
/// `-`、`@` 或制表符开头的值在表格软件里会被当成公式执行，所以前面加 `'`。
pub(crate) fn csv_field(s: &str) -> String {
    let s = if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{s}")
    } else {
        s.to_string()
    };
    if s.contains([',', '"', '\n', '\r', '\'']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

/// 导出列：CSV 表头与 JSON 键同名同序。设置页、明细页与命令行共用这一份。
/// 只在末尾追加；改名或挪位会弄坏别人的脚本，要写进 CHANGELOG 与 `docs/cli.md`。
pub(crate) const EXPORT_COLUMNS: [&str; 31] = [
    "id",
    "tool",
    "model",
    "input_tokens",
    "output_tokens",
    "cached_tokens",
    "cache_write_tokens",
    "timestamp",
    "session_id",
    "unique_key",
    "reported_cost_usd",
    "estimated_cost_usd",
    "machine_id",
    "sync_status",
    "cloud_user_id",
    "synced_at",
    "timezone",
    "cache_read_tokens",
    "cache_hit_rate",
    "provider",
    "source",
    "granularity",
    "requests",
    "usage_estimated",
    "latency_ms",
    "output_tokens_per_sec",
    "context_system_bytes",
    "context_tools_bytes",
    "context_history_bytes",
    "context_tool_results_bytes",
    "context_attachments_bytes",
];

/// 一个单元格；`Empty` 是「不可得」，CSV 写空、JSON 写 `null`。
enum Cell {
    Empty,
    Int(i64),
    Number(f64),
    Flag(bool),
    Text(String),
}

impl From<Option<i64>> for Cell {
    fn from(value: Option<i64>) -> Self {
        value.map_or(Self::Empty, Self::Int)
    }
}

impl From<Option<f64>> for Cell {
    fn from(value: Option<f64>) -> Self {
        value.map_or(Self::Empty, Self::Number)
    }
}

impl From<Option<String>> for Cell {
    fn from(value: Option<String>) -> Self {
        value.map_or(Self::Empty, Self::Text)
    }
}

impl Cell {
    fn csv(&self) -> String {
        match self {
            Self::Empty => String::new(),
            Self::Int(value) => value.to_string(),
            // f64 的 Display 不用科学计数法。
            Self::Number(value) => value.to_string(),
            Self::Flag(value) => value.to_string(),
            Self::Text(value) => csv_field(value),
        }
    }

    /// 字符串原样输出，不加 CSV 的公式防护前缀。
    fn json(self) -> Value {
        match self {
            Self::Empty => Value::Null,
            Self::Int(value) => json!(value),
            Self::Number(value) => json!(value),
            Self::Flag(value) => json!(value),
            Self::Text(value) => json!(value),
        }
    }
}

/// 导出的一行。本机账本与云端明细都先变成它，再由 [`Self::cells`] 按列序取值。
#[derive(Default)]
struct ExportRow {
    id: Option<i64>,
    tool: String,
    model: String,
    input_tokens: i64,
    output_tokens: i64,
    cached_tokens: i64,
    cache_write_tokens: Option<i64>,
    /// 只在读写拆分可证明时有值。
    cache_read_tokens: Option<i64>,
    /// `YYYY-MM-DD HH:MM:SS`，表格软件直接认成日期时间；属于哪个时区见 `timezone`。
    timestamp: String,
    timezone: String,
    session_id: String,
    unique_key: String,
    reported_cost_usd: Option<f64>,
    estimated_cost_usd: Option<f64>,
    machine_id: String,
    sync_status: Option<i64>,
    cloud_user_id: String,
    synced_at: String,
    provider: Option<String>,
    source: Option<String>,
    granularity: String,
    requests: i64,
    usage_estimated: bool,
    latency_ms: Option<i64>,
    context: Option<ContextSize>,
}

fn rounded(value: f64, decimals: i32) -> f64 {
    let scale = 10_f64.powi(decimals);
    (value * scale).round() / scale
}

impl ExportRow {
    fn cells(self) -> [Cell; EXPORT_COLUMNS.len()] {
        let hit_rate = self.cache_read_tokens.and_then(|read| {
            let total = self.input_tokens + read;
            (total > 0).then(|| rounded(read as f64 / total as f64, 4))
        });
        let speed = self
            .latency_ms
            .filter(|latency| *latency > 0 && self.output_tokens > 0)
            .map(|latency| rounded(self.output_tokens as f64 * 1000.0 / latency as f64, 2));
        let context = |part: fn(&ContextSize) -> u64| {
            Cell::from(
                self.context
                    .as_ref()
                    .and_then(|context| i64::try_from(part(context)).ok()),
            )
        };
        let contexts = [
            context(|context| context.system_bytes),
            context(|context| context.tools_bytes),
            context(|context| context.history_bytes),
            context(|context| context.tool_results_bytes),
            context(|context| context.attachments_bytes),
        ];
        let [system, tools, history, tool_results, attachments] = contexts;
        [
            self.id.into(),
            Cell::Text(self.tool),
            Cell::Text(self.model),
            Cell::Int(self.input_tokens),
            Cell::Int(self.output_tokens),
            Cell::Int(self.cached_tokens),
            self.cache_write_tokens.into(),
            Cell::Text(self.timestamp),
            Cell::Text(self.session_id),
            Cell::Text(self.unique_key),
            self.reported_cost_usd.into(),
            self.estimated_cost_usd.into(),
            Cell::Text(self.machine_id),
            self.sync_status.into(),
            Cell::Text(self.cloud_user_id),
            Cell::Text(self.synced_at),
            Cell::Text(self.timezone),
            self.cache_read_tokens.into(),
            hit_rate.into(),
            self.provider.into(),
            self.source.into(),
            Cell::Text(self.granularity),
            Cell::Int(self.requests),
            Cell::Flag(self.usage_estimated),
            self.latency_ms.into(),
            speed.into(),
            system,
            tools,
            history,
            tool_results,
            attachments,
        ]
    }
}

/// 时间拆成钟面时刻与时区两列，时区形如 `UTC+08:00`。
fn wall_clock<Z: TimeZone>(at: &DateTime<Z>) -> (String, String) {
    let offset = at.offset().fix();
    (storage_timestamp(at.naive_local()), format!("UTC{offset}"))
}

/// Token 用量是否为约数。与界面的 `isEstimatedLogItem`（`src/types.ts`）同一判断：
/// 先看记录自带的来源说明，旧记录没有说明时才按工具推断。
fn usage_is_estimated(tool: &str, cached: i64, provenance: Option<&str>) -> bool {
    match provenance {
        Some("reported") => false,
        Some("estimated") => true,
        _ => match tool.to_ascii_lowercase().as_str() {
            "trae" => true,
            "antigravity" => cached <= 0,
            _ => false,
        },
    }
}

/// 逐行读出查询命中的记录，新的在前。`conn` 可以是桌面的统计连接，也可以是命令行的快照：
/// 有合并视图时网关记录与它们替代的扫描记录按看板同一规则处理。
fn for_each_ledger_row(
    conn: &Connection,
    prices: &Value,
    query: &NormalizedStatsQuery,
    bounds: &QueryBounds,
    mut visit: impl FnMut(ExportRow) -> Result<(), String>,
) -> Result<usize, String> {
    let merged: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM temp.sqlite_master WHERE type = 'view' AND name = 'token_logs')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    let gateway_columns = if merged {
        "provider, source, latency_ms, context"
    } else {
        "NULL, NULL, NULL, NULL"
    };
    let mut sql = STAT_ROW_SELECT.replacen(
        " FROM token_logs",
        &format!(
            ", unique_key, sync_status, cloud_user_id, synced_at, {gateway_columns} FROM token_logs"
        ),
        1,
    );
    let mut values = Vec::new();
    append_stats_filters_with_entity(
        &mut sql,
        &mut values,
        bounds.current_start.as_ref(),
        &bounds.current_end,
        query,
        None,
    );
    sql.push_str(" ORDER BY timestamp DESC, id DESC");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query(params_from_iter(values))
        .map_err(|e| e.to_string())?;

    let mut estimator = CsvCostEstimator::new(prices);
    let mut count = 0;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let log = map_stat_row(row).map_err(|e| e.to_string())?;
        let (timestamp, timezone) = wall_clock(&timestamp_in_timezone(&log.timestamp, query.tz)?);
        let context: Option<String> = row.get(20).unwrap_or(None);
        let split = log.cache_split_is_proven();
        visit(ExportRow {
            id: Some(log.id),
            input_tokens: log.input_tokens,
            output_tokens: log.output_tokens,
            cached_tokens: log.cached_tokens,
            cache_write_tokens: split.then_some(log.cache_write_tokens),
            cache_read_tokens: split.then(|| log.cache_read_tokens()),
            timestamp,
            timezone,
            unique_key: row.get(13).unwrap_or_default(),
            // NULL 表示来源没有报费用，写空而不是 0，免得读成「免费」（T10.154 D70，GLB-01）。
            reported_cost_usd: log.cost_usd,
            estimated_cost_usd: estimator.estimate(&log),
            sync_status: row.get(14).unwrap_or(None),
            cloud_user_id: row.get(15).unwrap_or_default(),
            synced_at: row.get(16).unwrap_or_default(),
            provider: row.get(17).unwrap_or(None),
            source: if log.id < 0 {
                row.get(18).unwrap_or(None)
            } else {
                Some("scan".to_string())
            },
            granularity: "request".to_string(),
            requests: 1,
            usage_estimated: usage_is_estimated(
                &log.tool,
                log.cached_tokens,
                log.usage_provenance.as_deref(),
            ),
            latency_ms: row
                .get::<_, Option<i64>>(19)
                .unwrap_or(None)
                .filter(|latency| *latency > 0),
            context: context.and_then(|text| serde_json::from_str(&text).ok()),
            tool: log.tool,
            model: log.model,
            session_id: log.session_id,
            machine_id: log.machine_id,
        })?;
        count += 1;
    }
    Ok(count)
}

/// 云端明细的一项变成导出行。云端只有按小时的汇总，没有账本自己的键、来源自报费用与同步状态。
fn cloud_row(item: &Value, tz: Tz) -> ExportRow {
    let text = |key: &str| item[key].as_str().unwrap_or_default().to_string();
    let int = |key: &str| item[key].as_i64();
    let cached = int("cachedTokens").unwrap_or(0);
    let split = int("cacheReadTokens")
        .zip(int("cacheWriteTokens"))
        .filter(|(read, write)| *read >= 0 && *write >= 0 && read + write == cached);
    let (timestamp, timezone) =
        DateTime::parse_from_rfc3339(item["timestamp"].as_str().unwrap_or("")).map_or_else(
            |_| (text("timestamp"), String::new()),
            |at| wall_clock(&at.with_timezone(&tz)),
        );
    let tool = text("tool");
    ExportRow {
        id: int("id"),
        model: text("model"),
        input_tokens: int("inputTokens").unwrap_or(0),
        output_tokens: int("outputTokens").unwrap_or(0),
        cached_tokens: cached,
        cache_write_tokens: int("cacheWriteTokens"),
        cache_read_tokens: split.map(|(read, _)| read),
        timestamp,
        timezone,
        session_id: text("sessionId"),
        estimated_cost_usd: item["cost"].as_f64(),
        machine_id: text("machineId"),
        provider: item["provider"].as_str().map(str::to_string),
        // 小时汇总可能混有网关与扫描记录：没写来源就留空，不猜。
        source: item["source"].as_str().map(str::to_string),
        granularity: item["granularity"].as_str().unwrap_or("hour").to_string(),
        requests: int("requests").filter(|count| *count > 0).unwrap_or(1),
        usage_estimated: usage_is_estimated(&tool, cached, item["usageProvenance"].as_str()),
        tool,
        ..ExportRow::default()
    }
}

/// 逐行写出 CSV，不在内存里攒整份正文。
struct CsvWriter<W: Write> {
    out: W,
}

impl<W: Write> CsvWriter<W> {
    fn start(mut out: W) -> Result<Self, String> {
        writeln!(out, "{}", EXPORT_COLUMNS.join(",")).map_err(|e| e.to_string())?;
        Ok(Self { out })
    }

    fn row(&mut self, row: ExportRow) -> Result<(), String> {
        let line = row.cells().each_ref().map(Cell::csv).join(",");
        writeln!(self.out, "{line}").map_err(|e| e.to_string())
    }
}

/// 加在 CSV 文件开头，Excel 直接打开时中文不乱码。
pub(crate) const CSV_BOM: &str = "\u{feff}";

/// 文件名里的范围：`all`、单日或 `起_止`，日期是用户的一天。
fn range_label(query: &NormalizedStatsQuery, bounds: &QueryBounds, day_start: DayStart) -> String {
    let (start, end) = match (query.range.custom_bounds(), &bounds.current_start) {
        (Some(dates), _) => dates,
        (None, Some(start)) => (
            day_start.day_of(start.naive_local()),
            day_start.day_of(bounds.current_end.naive_local()),
        ),
        (None, None) => return "all".to_string(),
    };
    if start == end {
        start.to_string()
    } else {
        format!("{start}_{end}")
    }
}

fn saved_json(path: &Path, count: usize) -> Value {
    json!({
        "fileName": path.file_name().map(|name| name.to_string_lossy()),
        "path": path.to_string_lossy(),
        "records": count,
    })
}

/// 本机记录导出成一份 CSV：`raw` 与明细列表发的是同一份查询，不分页、不限行数。
/// 只读本机账本，与云端账号无关，导出途中扫描入库或切换账号都不影响它。
pub(crate) fn export_local_usage_csv(
    app: &AppContext,
    raw: UsageDetailsQuery,
) -> Result<Value, String> {
    export_local_usage_csv_at(app, raw, Local::now())
}

pub(super) fn export_local_usage_csv_at(
    app: &AppContext,
    raw: UsageDetailsQuery,
    now: DateTime<Local>,
) -> Result<Value, String> {
    let query = normalize_local_details_query(raw)?;
    let day_start = DayStart::from_settings(app);
    let bounds = query_bounds(query.range, now.with_timezone(&query.tz), day_start)?;
    let db_path = app.db_path();
    db::init_db(&db_path).map_err(|e| e.to_string())?;
    // 与本机看板同一张生效价格表：内置表 + 用户价格覆盖 + 自动发现的待核价项。
    let prices = load_prices(app);
    let conn = open_details_connection(&db_path, &query)?;
    let mut file = PendingExport::create(app)?;
    file.write_all(CSV_BOM.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut csv = CsvWriter::start(&mut file)?;
    let count = for_each_ledger_row(&conn, &prices, &query, &bounds, |row| csv.row(row))?;
    let path = file.publish(&format!(
        "tokenledger-records-{}",
        range_label(&query, &bounds, day_start)
    ))?;
    Ok(saved_json(&path, count))
}

/// 云端明细（已取齐的全部页）写成与本机同列的 CSV。
pub(crate) fn write_cloud_usage_csv(
    app: &AppContext,
    query: &NormalizedStatsQuery,
    items: &[Value],
) -> Result<Value, String> {
    // 云端按日历日存取，不跟随每天的起始时刻。
    let bounds = query_bounds(
        query.range,
        Local::now().with_timezone(&query.tz),
        DayStart::CALENDAR,
    )?;
    let mut file = PendingExport::create(app)?;
    file.write_all(CSV_BOM.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut csv = CsvWriter::start(&mut file)?;
    for item in items {
        csv.row(cloud_row(item, query.tz))?;
    }
    let path = file.publish(&format!(
        "tokenledger-records-cloud-{}",
        range_label(query, &bounds, DayStart::CALENDAR)
    ))?;
    Ok(saved_json(&path, items.len()))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LedgerExportFormat {
    Csv,
    Json,
}

/// 命令行导出：读桌面端发布的统计快照，行与列都和桌面导出相同；`range` 为空时是全部记录。
/// 返回正文（不带 BOM）与记录数，写到哪里由调用方决定。
pub(crate) fn export_ledger_impl(
    app: &AppContext,
    range: Option<LocalStatsQuery>,
    format: LedgerExportFormat,
) -> Result<(String, usize), String> {
    export_ledger_at(app, range, format, Local::now())
}

pub(super) fn export_ledger_at(
    app: &AppContext,
    range: Option<LocalStatsQuery>,
    format: LedgerExportFormat,
    now: DateTime<Local>,
) -> Result<(String, usize), String> {
    let query = NormalizedStatsQuery::from_query(range.unwrap_or_else(|| LocalStatsQuery {
        range: "all".to_string(),
        ..LocalStatsQuery::default()
    }))?;
    let bounds = query_bounds(
        query.range,
        now.with_timezone(&query.tz),
        DayStart::from_settings(app),
    )?;
    let (conn, _, _) = gateway_overlay::open_query_connection(&app.existing_db_path())?;
    let prices = load_prices_read_only(app, &conn);
    match format {
        LedgerExportFormat::Csv => {
            let mut body = Vec::new();
            let mut csv = CsvWriter::start(&mut body)?;
            let count = for_each_ledger_row(&conn, &prices, &query, &bounds, |row| csv.row(row))?;
            let text = String::from_utf8(body).map_err(|e| e.to_string())?;
            Ok((text, count))
        }
        LedgerExportFormat::Json => {
            let mut items = Vec::new();
            let count = for_each_ledger_row(&conn, &prices, &query, &bounds, |row| {
                let item: serde_json::Map<String, Value> = EXPORT_COLUMNS
                    .iter()
                    .map(|column| column.to_string())
                    .zip(row.cells().map(Cell::json))
                    .collect();
                items.push(Value::Object(item));
                Ok(())
            })?;
            let text = serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?;
            Ok((text, count))
        }
    }
}

/// CSV `estimated_cost_usd` 的逐行取值（用户决定 U-11，T10.196）：本机看板汇总逐行计入
/// 预估费用的同一个数，即 `PriceMemo::row_price(..).cost`。账本存了费用就是该值；否则按
/// 同一张价格表与同一套兜底现算（最长型号匹配 → 工具兜底键 → `default`；缺缓存读写价按
/// 输入价 × 0.1 / × 1.25；读取量 = max(缓存合计 − 写入, 0)）。
///
/// 价格表里型号、工具兜底键与 `default` 都查不到时价格不可得，返回 `None` 写空，不写 0
/// （GLB-01）。看板此时仍按代码里的缺省单价（输入 1、输出 3）计；但内置价格表总带
/// `default`，用户覆盖只能改、不能删，实际账本走不到这一支。
///
/// 结果不是有限数时也写空（T10.196 评审 P3-1，root 决定 R-49）：账本存的金额是 ±∞
/// （畸形来源数据，NaN 写进 SQLite 即成 NULL），或单价大到乘出溢出。总览对这类行和合计
/// 本来就显示「不可得」，这一列又用于逐行相加，不写 `inf`；`reported_cost_usd` 仍照账本原样。
/// 账本存的金额为负时同样写空、不计入求和（R-64，T10.205；改前是照抄负数，总览 KPI
/// 合计把它算进去、明细逐行反而显示不可得，四处口径不一，见 T10.196 评审 O-1）：
/// 判定统一在 `PriceMemo::row_price` 一处做（见 `stored_cost_or_unavailable`），
/// 这里与总览、明细合计一样，经同一个 `is_finite()` 过滤自动获得。
struct CsvCostEstimator<'p> {
    prices: &'p Value,
    memo: PriceMemo<'p>,
    /// 每个 (工具, 模型) 在价格表里能否查到价格，只查一次。
    priced: HashMap<String, HashMap<String, bool>>,
}

impl<'p> CsvCostEstimator<'p> {
    fn new(prices: &'p Value) -> Self {
        Self {
            prices,
            memo: PriceMemo::new(prices),
            priced: HashMap::new(),
        }
    }

    fn estimate(&mut self, row: &StatRow) -> Option<f64> {
        if row.cost_usd.is_none() && !self.has_price(&row.tool, &row.model) {
            return None;
        }
        Some(self.memo.row_price(row).cost).filter(|cost| cost.is_finite())
    }

    /// 与 `PriceMemo` 同一个解析函数，只看价格来源，不另算单价。
    fn has_price(&mut self, tool: &str, model: &str) -> bool {
        if let Some(priced) = self.priced.get(tool).and_then(|models| models.get(model)) {
            return *priced;
        }
        let (_, source) = lookup_model_price_with_source(self.prices, tool, model);
        let priced = source != PriceSource::Missing;
        self.priced
            .entry(tool.to_string())
            .or_default()
            .insert(model.to_string(), priced);
        priced
    }
}

#[cfg(test)]
mod csv_export_tests {
    use super::*;
    use crate::pricing::estimate_cost;
    use crate::pricing::get_prices_impl;
    use crate::pricing::save_prices_impl;
    use crate::usage::get_local_stats_v2_impl_at;
    use crate::usage::stats_perf_tests::fixed_now;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn everything() -> UsageDetailsQuery {
        UsageDetailsQuery {
            range: "all".to_string(),
            ..UsageDetailsQuery::default()
        }
    }

    /// 导出并读回正文（去掉 BOM）。
    fn export_text(app: &AppContext, query: UsageDetailsQuery) -> String {
        let result = export_local_usage_csv_at(app, query, fixed_now()).expect("export csv");
        let text = fs::read_to_string(result["path"].as_str().expect("export path"))
            .expect("read exported csv");
        text.strip_prefix(CSV_BOM)
            .expect("the file starts with a BOM")
            .to_string()
    }

    /// 同一批记录按给定价格表导出的正文，不落盘。
    fn csv_with_prices(app: &AppContext, prices: &Value) -> String {
        let query = normalize_local_details_query(everything()).unwrap();
        let bounds = query_bounds(
            query.range,
            fixed_now().with_timezone(&query.tz),
            DayStart::CALENDAR,
        )
        .unwrap();
        let conn = open_details_connection(&app.db_path(), &query).unwrap();
        let mut body = Vec::new();
        let mut csv = CsvWriter::start(&mut body).unwrap();
        for_each_ledger_row(&conn, prices, &query, &bounds, |row| csv.row(row)).unwrap();
        String::from_utf8(body).unwrap()
    }

    #[test]
    fn csv_export_leaves_unstored_cost_empty_instead_of_zero() {
        let root = std::env::temp_dir().join(format!(
            "tokenledger-csv-export-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&root);
        let app = AppContext::for_test(root.clone());
        let db_path = app.db_path();
        db::init_db(&db_path).expect("initialize test database");
        let conn = db::get_connection(&db_path).expect("open test database");
        for (key, timestamp, cost) in [
            ("csv-priced", "2026-09-24 10:00:00", Some(0.0125)),
            ("csv-unpriced", "2026-09-24 09:00:00", None),
            ("csv-free", "2026-09-24 08:00:00", Some(0.0)),
        ] {
            conn.execute(
                "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens, cache_write_tokens, timestamp, session_id, unique_key, cost_usd, machine_id, sync_status) VALUES ('codex', 'gpt-5', 100, 20, 0, 0, ?1, 'session', ?2, ?3, 'machine', 0)",
                rusqlite::params![timestamp, key, cost],
            )
            .expect("insert test log");
        }
        drop(conn);

        let csv = export_text(&app, everything());
        let cost_of = |key: &str| -> String {
            let line = csv
                .lines()
                .find(|line| line.contains(key))
                .expect("exported row");
            line.split(',')
                .nth(10)
                .expect("reported_cost_usd column")
                .to_string()
        };
        // 列名不变；已知费用照旧写原值，账本没存的写空，真 0 仍写 0。
        assert!(csv.starts_with(
            "id,tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,timestamp,session_id,unique_key,reported_cost_usd,"
        ));
        assert_eq!(cost_of("csv-priced"), "0.0125");
        assert_eq!(cost_of("csv-unpriced"), "");
        assert_eq!(cost_of("csv-free"), "0");

        let _ = fs::remove_dir_all(root);
    }

    // ---- `estimated_cost_usd`（用户决定 U-11，T10.196） ----

    /// 一次性的测试账本：临时目录 + 应用自身建库；Drop 时删除。
    struct TestLedger {
        app: AppContext,
    }

    impl Drop for TestLedger {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.app.app_data_dir());
        }
    }

    fn test_ledger(tag: &str) -> TestLedger {
        let root = std::env::temp_dir().join(format!(
            "tokenledger-csv-estimate-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&root);
        let app = AppContext::for_test(root);
        db::init_db(&app.db_path()).expect("initialize test database");
        TestLedger { app }
    }

    impl TestLedger {
        /// 写一条记录；`cache` 是存储口径：（缓存读写合计, 其中写入）。
        fn log(
            &self,
            key: &str,
            (tool, model): (&str, &str),
            (input, output): (i64, i64),
            (cached, cache_write): (i64, i64),
            cost: Option<f64>,
        ) -> &Self {
            let conn = db::get_connection(&self.app.db_path()).expect("open test database");
            conn.execute(
                "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                     cache_write_tokens, timestamp, session_id, unique_key, cost_usd, machine_id,
                     sync_status)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, '2026-09-24 10:00:00', 'session', ?7, ?8,
                         'machine', 0)",
                params![tool, model, input, output, cached, cache_write, key, cost],
            )
            .expect("insert test log");
            self
        }

        fn export(&self) -> String {
            export_text(&self.app, everything())
        }

        /// 导出一次，按 `unique_key` 取 (`reported_cost_usd`, `estimated_cost_usd`)。
        fn exported_costs(&self) -> HashMap<String, (String, String)> {
            costs_by_key(&self.export())
        }
    }

    /// 按 RFC 4180 把导出文件拆成记录（字段可带引号、逗号与换行）；第一条是表头。
    fn csv_records(text: &str) -> Vec<Vec<String>> {
        let mut records = Vec::new();
        let mut record = Vec::new();
        let mut field = String::new();
        let mut quoted = false;
        let mut chars = text.chars().peekable();
        while let Some(ch) = chars.next() {
            match (quoted, ch) {
                (true, '"') if chars.peek() == Some(&'"') => {
                    field.push('"');
                    chars.next();
                }
                (true, '"') => quoted = false,
                (true, _) => field.push(ch),
                (false, '"') => quoted = true,
                (false, ',') => record.push(std::mem::take(&mut field)),
                (false, '\n') => {
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                }
                (false, _) => field.push(ch),
            }
        }
        assert!(
            !quoted && field.is_empty() && record.is_empty(),
            "the export ends with a complete record"
        );
        records
    }

    fn column(header: &[String], name: &str) -> usize {
        header
            .iter()
            .position(|field| field == name)
            .unwrap_or_else(|| panic!("{name} column"))
    }

    /// 每条记录的 (`reported_cost_usd`, `estimated_cost_usd`)，按 `unique_key` 取；顺带核对列数。
    fn costs_by_key(text: &str) -> HashMap<String, (String, String)> {
        let records = csv_records(text);
        let header = &records[0];
        let (key, cost, estimate) = (
            column(header, "unique_key"),
            column(header, "reported_cost_usd"),
            column(header, "estimated_cost_usd"),
        );
        records[1..]
            .iter()
            .map(|record| {
                assert_eq!(record.len(), header.len(), "one field per column");
                (
                    record[key].clone(),
                    (record[cost].clone(), record[estimate].clone()),
                )
            })
            .collect()
    }

    fn pair(cost_usd: &str, estimated_cost_usd: &str) -> (String, String) {
        (cost_usd.to_string(), estimated_cost_usd.to_string())
    }

    #[test]
    fn csv_export_keeps_every_field_aligned_with_the_header() {
        let ledger = test_ledger("header");
        // 型号带逗号与引号：该字段加引号后，其余各列仍对齐。
        ledger.log(
            "csv-quoted",
            ("codex", "odd,\"model\""),
            (100, 20),
            (0, 0),
            None,
        );
        let records = csv_records(&ledger.export());
        assert_eq!(records[0], EXPORT_COLUMNS);
        assert_eq!(records.len(), 2, "header plus one row");
        let row = &records[1];
        assert_eq!(row.len(), records[0].len());
        assert_eq!(row[2], "odd,\"model\"");
        assert_eq!(row[9], "csv-quoted");
        assert_eq!(row[10], "", "cost_usd stays the raw ledger value");
        assert_eq!(row[12], "machine");
        // 表外型号按 Codex 的工具兜底键估算，与看板同一兜底，不留空。
        let prices = load_prices(&ledger.app);
        assert_eq!(
            row[11],
            estimate_cost(&prices, "codex", "odd,\"model\"", 100, 20, 0, 0).to_string()
        );
    }

    #[test]
    fn csv_cache_split_is_blank_when_the_source_did_not_tell_reads_from_writes() {
        let ledger = test_ledger("cache-split");
        ledger
            .log("unknown", ("codex", "gpt-5"), (100, 20), (70, 0), None)
            .log(
                "proven",
                ("claude", "claude-opus-4-1"),
                (100, 20),
                (70, 30),
                None,
            )
            .log("none", ("codex", "gpt-5"), (100, 20), (0, 0), None);
        let records = csv_records(&ledger.export());
        let [key, write, read] = ["unique_key", "cache_write_tokens", "cache_read_tokens"]
            .map(|name| column(&records[0], name));
        let split: HashMap<_, _> = records[1..]
            .iter()
            .map(|row| (row[key].as_str(), (row[write].as_str(), row[read].as_str())))
            .collect();
        assert_eq!(split["unknown"], ("", ""));
        assert_eq!(split["proven"], ("30", "40"));
        assert_eq!(split["none"], ("0", "0"));
    }

    #[test]
    fn csv_estimated_cost_takes_the_stored_cost_first() {
        let ledger = test_ledger("stored");
        ledger
            .log(
                "stored",
                ("opencode", "claude-sonnet-5"),
                (1_000_000, 1_000_000),
                (0, 0),
                Some(0.5),
            )
            // 带缓存读写的行：看板同样照抄存值，缓存只影响缓存节省。
            .log(
                "stored-cache",
                ("minimax", "claude-sonnet-5"),
                (1_000_000, 0),
                (300_000, 100_000),
                Some(0.0125),
            )
            .log(
                "stored-tiny",
                ("hermes", "gpt-5"),
                (10, 10),
                (0, 0),
                Some(0.000_000_1),
            );
        // 价格表对同一行会算出别的数，照抄才有检验意义。
        let prices = load_prices(&ledger.app);
        assert_eq!(
            estimate_cost(
                &prices,
                "opencode",
                "claude-sonnet-5",
                1_000_000,
                1_000_000,
                0,
                0
            ),
            12.0
        );
        let costs = ledger.exported_costs();
        assert_eq!(costs["stored"], pair("0.5", "0.5"));
        assert_eq!(costs["stored-cache"], pair("0.0125", "0.0125"));
        // 两列同一数字格式：f64 的 Display，不用科学计数法。
        assert_eq!(costs["stored-tiny"], pair("0.0000001", "0.0000001"));
    }

    #[test]
    fn csv_estimated_cost_keeps_a_known_zero() {
        let ledger = test_ledger("zero");
        ledger
            .log(
                "stored-zero",
                ("opencode", "gpt-5"),
                (100, 20),
                (0, 0),
                Some(0.0),
            )
            // 价格表里的真 0：嵌入模型的输出单价是 0，只有输出的记录估出 0。
            .log(
                "priced-zero",
                ("codex", "text-embedding-3-small"),
                (0, 5_000),
                (0, 0),
                None,
            );
        let costs = ledger.exported_costs();
        assert_eq!(costs["stored-zero"], pair("0", "0"));
        assert_eq!(costs["priced-zero"], pair("", "0"));
    }

    #[test]
    fn cloud_rows_share_the_columns_and_leave_unknown_values_blank() {
        let item = json!({
            "id": 7, "tool": "codex", "model": "gpt-5", "inputTokens": 60, "outputTokens": 5,
            "cachedTokens": 40, "cacheReadTokens": 40, "cacheWriteTokens": 0, "cost": null,
            "timestamp": "2026-09-24T01:00:00+00:00", "machineId": "studio", "requests": 3,
            "granularity": "hour"
        });
        let cells = cloud_row(&item, "Asia/Shanghai".parse().unwrap())
            .cells()
            .each_ref()
            .map(Cell::csv);
        let at = |name: &str| {
            &cells[EXPORT_COLUMNS
                .iter()
                .position(|column| *column == name)
                .unwrap()]
        };
        assert_eq!(at("timestamp"), "2026-09-24 09:00:00");
        assert_eq!(at("timezone"), "UTC+08:00");
        assert_eq!(
            (at("granularity").as_str(), at("requests").as_str()),
            ("hour", "3")
        );
        assert_eq!(at("cache_hit_rate"), "0.4");
        for unknown in [
            "reported_cost_usd",
            "estimated_cost_usd",
            "source",
            "sync_status",
            "latency_ms",
        ] {
            assert_eq!(at(unknown), "", "{unknown}");
        }
    }

    #[test]
    fn csv_field_neutralizes_formula_prefixes() {
        assert_eq!(csv_field("gpt-5"), "gpt-5");
        assert_eq!(csv_field("a,b"), "\"a,b\"");
        assert_eq!(csv_field("say \"hi\""), "\"say \"\"hi\"\"\"");
        assert_eq!(csv_field("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
        assert_eq!(csv_field("+1"), "\"'+1\"");
        assert_eq!(csv_field("-2"), "\"'-2\"");
        assert_eq!(csv_field("@SUM(A1)"), "\"'@SUM(A1)\"");
        assert_eq!(csv_field("\tx"), "\"'\tx\"");
    }

    #[test]
    fn csv_estimated_cost_is_blank_when_no_price_is_found() {
        let ledger = test_ledger("unknown");
        ledger
            .log(
                "unpriced",
                ("hermes", "mystery-model"),
                (100, 20),
                (0, 0),
                None,
            )
            .log(
                "unpriced-stored",
                ("hermes", "mystery-model"),
                (100, 20),
                (0, 0),
                Some(0.02),
            )
            .log(
                "priced",
                ("codex", "gpt-5"),
                (1_000_000, 100_000),
                (0, 0),
                None,
            );
        // 一张没有 `default`、也没有工具兜底键的表：Hermes 的表外型号查不到任何价格。
        let prices = json!({ "gpt-5": { "input": 1.25, "output": 10.0 } });
        let text = csv_with_prices(&ledger.app, &prices);
        assert_eq!(csv_records(&text).len(), 4, "header plus three rows");
        let costs = costs_by_key(&text);
        // 不可得写空，不写 0（GLB-01）；账本存了费用照样照抄。
        assert_eq!(costs["unpriced"], pair("", ""));
        assert_eq!(costs["unpriced-stored"], pair("0.02", "0.02"));
        assert_eq!(costs["priced"], pair("", "2.25"));

        // 同一条记录在内置表下按 `default` 估算，不留空（看板同一兜底）。
        let bundled = ledger.exported_costs();
        assert_eq!(
            bundled["unpriced"],
            pair(
                "",
                &estimate_cost(
                    &load_prices(&ledger.app),
                    "hermes",
                    "mystery-model",
                    100,
                    20,
                    0,
                    0
                )
                .to_string()
            )
        );
    }

    #[test]
    fn csv_estimated_cost_is_blank_when_the_value_is_not_finite() {
        let ledger = test_ledger("non-finite");
        ledger
            // 畸形来源金额（`scanner::helpers::to_float` 会把 "inf" 解析成 +∞），
            // SQLite 按 REAL 原样保存。
            .log(
                "stored-inf",
                ("opencode", "gpt-5"),
                (100, 20),
                (0, 0),
                Some(f64::INFINITY),
            )
            .log(
                "stored-negative-inf",
                ("hermes", "gpt-5"),
                (100, 20),
                (0, 0),
                Some(f64::NEG_INFINITY),
            )
            // NaN 写进 SQLite 即成 NULL：按账本没存费用处理，照常按价格表估算。
            .log(
                "stored-nan",
                ("hermes", "mystery-model"),
                (100, 20),
                (0, 0),
                Some(f64::NAN),
            )
            // 负数不可得（R-64）：`reported_cost_usd` 仍照账本原样，新列写空、不再照抄。
            .log(
                "stored-negative",
                ("opencode", "gpt-5"),
                (100, 20),
                (0, 0),
                Some(-0.01),
            );
        let prices = load_prices(&ledger.app);
        let costs = ledger.exported_costs();
        // `reported_cost_usd` 照账本原样（U-11 不改）；新列不写 `inf`，写空。
        assert_eq!(costs["stored-inf"], pair("inf", ""));
        assert_eq!(costs["stored-negative-inf"], pair("-inf", ""));
        assert_eq!(
            costs["stored-nan"],
            pair(
                "",
                &estimate_cost(&prices, "hermes", "mystery-model", 100, 20, 0, 0).to_string()
            )
        );
        assert_eq!(costs["stored-negative"], pair("-0.01", ""));

        // 不经 SQLite、直接交给估价器的 NaN 同样写空。
        let mut estimator = CsvCostEstimator::new(&prices);
        let nan_row = StatRow {
            pricing_timestamp: None,
            id: 1,
            tool: "opencode".to_string(),
            model: "gpt-5".to_string(),
            input_tokens: 100,
            output_tokens: 20,
            cached_tokens: 0,
            cache_write_tokens: 0,
            cache_write_known: None,
            usage_provenance: None,
            timestamp: "2026-09-24 10:00:00".to_string(),
            session_id: "session".to_string(),
            cost_usd: Some(f64::NAN),
            machine_id: "machine".to_string(),
        };
        assert_eq!(estimator.estimate(&nan_row), None);

        // 有限的单价也可能乘出溢出：总览合计此时同样是不可得，这一列写空。
        ledger.log(
            "overflow",
            ("codex", "gpt-5"),
            (1_000_000, 1_000_000),
            (0, 0),
            None,
        );
        let huge = json!({ "gpt-5": { "input": 1e308, "output": 1e308 } });
        let text = csv_with_prices(&ledger.app, &huge);
        assert_eq!(costs_by_key(&text)["overflow"], pair("", ""));
    }

    #[test]
    fn csv_estimated_cost_follows_the_current_price_overrides() {
        let ledger = test_ledger("override");
        ledger.log(
            "sonnet",
            ("claude", "claude-sonnet-5"),
            (1_000_000, 1_000_000),
            (0, 0),
            None,
        );
        // 内置价：输入 2、输出 10（美元/百万 Token）。
        assert_eq!(ledger.exported_costs()["sonnet"], pair("", "12"));

        // 设置页把输入单价改成 3，走价格编辑器同一保存路径。
        let mut editor = get_prices_impl(&ledger.app).expect("load prices");
        editor["claude-sonnet-5"]["input"] = json!(3.0);
        save_prices_impl(&ledger.app, editor).expect("save price override");
        assert_eq!(ledger.exported_costs()["sonnet"], pair("", "13"));
    }

    #[test]
    fn csv_estimated_cost_prices_cache_reads_and_writes_like_the_dashboard() {
        // 存储口径：cached_tokens 是读写合计，cache_write_tokens 是其中的写入；
        // 读取 = 合计 − 写入，与看板 `StatRow::cache_read_tokens` 同一口径。
        let cases = [
            // 列价：输入 2、缓存读 0.2、缓存写 2.5、输出 10 → 2 + 1 + 0.2 + 1.25。
            (
                "listed",
                ("claude", "claude-sonnet-5"),
                (1_000_000, 100_000),
                (1_500_000, 500_000),
                4.45,
            ),
            // 缺缓存价：读按输入 0.8 × 0.1、写按 0.8 × 1.25 → 2M × 0.08 + 1M × 1.0。
            (
                "fallback",
                ("claude", "claude-3-5-haiku"),
                (0, 0),
                (3_000_000, 1_000_000),
                1.16,
            ),
            // 只有合计、写入为 0（Codex）：全部按读取计 → 1M × 0.5。
            (
                "combined",
                ("codex", "gpt-5.5"),
                (0, 0),
                (1_000_000, 0),
                0.5,
            ),
        ];
        let ledger = test_ledger("cache");
        for (key, source, tokens, cache, _) in cases {
            ledger.log(key, source, tokens, cache, None);
        }
        let prices = load_prices(&ledger.app);
        let costs = ledger.exported_costs();
        for (key, (tool, model), (input, output), (cached, write), expected) in cases {
            let (cost_usd, estimate) = &costs[key];
            assert_eq!(cost_usd, "", "{key}: cost_usd stays blank");
            let value: f64 = estimate.parse().expect("estimated_cost_usd is a number");
            assert!(
                (value - expected).abs() <= 1e-9,
                "{key}: {value} vs {expected}"
            );
            // 与看板逐行估价的参考实现逐位一致。
            assert_eq!(
                *estimate,
                estimate_cost(&prices, tool, model, input, output, cached - write, write)
                    .to_string(),
                "{key}"
            );
        }
    }

    #[test]
    fn csv_estimated_costs_sum_to_the_local_dashboard_total() {
        use crate::usage::stats_perf_tests::{
            bench_stats_query, build_synthetic_ledger, BenchScope,
        };
        // T10.167 的合成账本，带异常值：负的来源费用、写入大于合计的缓存拆分、空型号、
        // 自动发现的待核价型号与只能走工具兜底的型号。
        let ledger = build_synthetic_ledger("csv_estimate", 1_200, 0x7196, true);
        // 再加一条用户价格覆盖：两边读的必须是同一张生效价格表。
        let mut editor = get_prices_impl(&ledger.app).expect("load prices");
        editor["claude-opus-4-8"]["input"] = json!(4.5);
        save_prices_impl(&ledger.app, editor).expect("save price override");

        let text = export_text(&ledger.app, everything());
        let records = csv_records(&text);
        let (cost, estimate) = (
            column(&records[0], "reported_cost_usd"),
            column(&records[0], "estimated_cost_usd"),
        );
        let rows = &records[1..];
        assert_eq!(rows.len(), ledger.rows);
        let stored = rows.iter().filter(|row| !row[cost].is_empty()).count();
        assert!(
            stored > 0 && stored < rows.len(),
            "the ledger mixes stored and unstored costs"
        );
        let mut estimated_sum = 0.0;
        let mut stored_sum = 0.0;
        // R-64（T10.205）：账本存的费用为负或非有限时不可得，不回退到价格表估算——
        // 内置表虽然总有 `default`，这类行的 `estimated_cost_usd` 仍然留空，不是
        // “每行都有价”。这样的行同时会把总览合计传染成不可得（同一 `row_price`）。
        let mut unavailable_rows = 0;
        for row in rows {
            if row[estimate].is_empty() {
                assert!(
                    row[cost].starts_with('-') || row[cost] == "inf" || row[cost] == "-inf",
                    "blank estimate without a corrupt stored cost (R-64): cost_usd={:?}",
                    row[cost]
                );
                unavailable_rows += 1;
                continue;
            }
            estimated_sum += row[estimate]
                .parse::<f64>()
                .expect("estimated_cost_usd is a number");
            if !row[cost].is_empty() {
                stored_sum += row[cost].parse::<f64>().expect("cost_usd is a number");
            }
        }

        let stats = get_local_stats_v2_impl_at(
            &ledger.app,
            bench_stats_query("all", BenchScope::All),
            fixed_now(),
        )
        .expect("local dashboard stats");
        let summary = &stats["summary"];
        assert_eq!(
            summary["totalRequests"].as_u64(),
            Some(rows.len() as u64),
            "the dashboard counts the same rows"
        );
        if unavailable_rows > 0 {
            // 至少一行不可得，总览合计（同一 `row_price`）随之整体不可得（R-64）。
            assert!(
                summary["totalCost"].is_null(),
                "a corrupt stored cost must make the dashboard total unavailable too, got {}",
                summary["totalCost"]
            );
            return;
        }
        let dashboard_total = summary["totalCost"].as_f64().expect("dashboard total cost");
        // 本机统计测试对费用用的同一容差（`cache_savings_tests::assert_close`）。
        assert!(
            (estimated_sum - dashboard_total).abs() <= 1e-9,
            "CSV estimated sum {estimated_sum} vs dashboard total {dashboard_total}"
        );
        // 只加 `reported_cost_usd` 对不上看板，这正是新列要补的缺口（T10.186 评审 P2-1）。
        assert!(
            (stored_sum - dashboard_total).abs() > 1.0,
            "stored {stored_sum} vs dashboard {dashboard_total}"
        );
    }
}
