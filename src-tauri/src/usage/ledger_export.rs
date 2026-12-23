//! 账本导出与数据库体检：CSV / JSON 的形状、逐行估价窗口、用量 CSV 落盘、库体积与空间回收。
//!
//! 这里自成一个领域：**把账本变成文件**，
//! 不参与扫描、聚合或云端同步；唯一的输入是数据库连接与价格表，输出是正文或一份落盘文件。
//!
//! 三条规则值得一屏看完：
//!
//! - **CSV 与 JSON 从同一份取值生成**（`LedgerExportRow`），否则两条导出会各自漂移；
//! - **缺失的费用写空，不写 0**（GLB-01）：这一列会被逐行相加，0 会让合计看起来更便宜；
//! - **用量 CSV 由前端给正文**，后端只负责写到固定文件名——路径不能由前端指定。

use std::collections::HashMap;
use std::fs;

use chrono::{DateTime, Local};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::db;
use crate::device_identity::for_db_or_unknown;
use crate::pricing::{
    load_prices, load_prices_read_only, lookup_model_price_with_source, PriceSource,
};
use crate::usage::price_memo::PriceMemo;
use crate::usage::{
    query_bounds, storage_boundary, storage_timestamp, DayStart, LocalStatsQuery,
    NormalizedStatsQuery, StatRow,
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

pub fn export_db_csv_impl(app: &AppContext) -> Result<Value, String> {
    let db_path = app.db_path();
    let app_dir = app.app_data_dir();
    let export_path = app_dir.join("tokenledger_export.csv");

    let conn = db::get_connection(&db_path).map_err(|e| e.to_string())?;
    // 与本机看板同一张生效价格表：内置表 + 用户价格覆盖 + 自动发现的待核价项。
    let (csv_content, count) = ledger_csv(&conn, &load_prices(app))?;

    fs::write(&export_path, csv_content).map_err(|e| e.to_string())?;

    Ok(json!({
        "message": format!("成功导出 {} 条记录", count),
        "path": export_path.to_string_lossy().to_string(),
    }))
}

/// 请求明细 CSV 的上限：远大于逐页导出的条数上限，只用来挡住异常输入。
const USAGE_CSV_MAX_BYTES: usize = 64 * 1024 * 1024;

pub fn export_usage_csv_impl(app: &AppContext, content: &str) -> Result<Value, String> {
    if content.len() > USAGE_CSV_MAX_BYTES {
        return Err("导出内容过大，请缩小范围或筛选后再导出".to_string());
    }
    let rows = content.lines().count().saturating_sub(1);
    let export_path = app.app_data_dir().join("tokenledger_requests.csv");
    // 加 BOM，Excel 直接打开时中文模型名与设备名不乱码。
    let mut body = String::with_capacity(content.len() + 3);
    body.push('\u{feff}');
    body.push_str(content);
    fs::write(&export_path, body).map_err(|e| e.to_string())?;
    Ok(json!({
        "message": format!("已导出 {} 条记录", rows),
        "path": export_path.to_string_lossy().to_string(),
    }))
}

#[cfg(test)]
mod export_usage_csv_tests {

    use super::*;

    fn temp_app(tag: &str) -> AppContext {
        let path = std::env::temp_dir().join(format!(
            "tokenledger_usage_csv_{tag}_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        AppContext::for_test(path)
    }

    #[test]
    fn writes_fixed_file_with_bom_and_counts_rows() {
        let app = temp_app("ok");
        let result =
            export_usage_csv_impl(&app, "time,tool\n2026-07-15,codex\n2026-07-15,claude\n")
                .expect("export");
        assert_eq!(result["message"], "已导出 2 条记录");
        let written =
            fs::read_to_string(app.app_data_dir().join("tokenledger_requests.csv")).expect("read");
        assert!(written.starts_with('\u{feff}'));
        assert_eq!(
            written.trim_start_matches('\u{feff}').lines().next(),
            Some("time,tool")
        );
    }

    #[test]
    fn rejects_oversized_content() {
        let app = temp_app("big");
        let content = "x".repeat(USAGE_CSV_MAX_BYTES + 1);
        assert!(export_usage_csv_impl(&app, &content).is_err());
        assert!(!app.app_data_dir().join("tokenledger_requests.csv").exists());
    }
}

/// 导出 CSV 的正文与记录数。`prices` 只用于 `estimated_cost_usd`；由调用方传入，
/// 测试可以换一张查不到价格的表。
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

fn ledger_csv(conn: &Connection, prices: &Value) -> Result<(String, usize), String> {
    ledger_csv_window(conn, prices, None)
}

/// 导出列（CSV 表头与 JSON 键同名）。桌面「导出 CSV」与命令行导出共用这一份。
const LEDGER_EXPORT_COLUMNS: [&str; 16] = [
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
    "cost_usd",
    "estimated_cost_usd",
    "machine_id",
    "sync_status",
    "cloud_user_id",
    "synced_at",
];

/// 账本导出的一行，CSV 与 JSON 从同一份取值生成。
struct LedgerExportRow {
    log: StatRow,
    unique_key: String,
    sync_status: i32,
    cloud_user_id: String,
    synced_at: String,
    estimated_cost_usd: Option<f64>,
}

/// 账本时间闭区间（存储格式的本地时间）；`None` 起点表示不设下限。
type LedgerWindow = (Option<String>, String);

fn for_each_ledger_row(
    conn: &Connection,
    prices: &Value,
    window: Option<&LedgerWindow>,
    mut visit: impl FnMut(LedgerExportRow),
) -> Result<usize, String> {
    let mut sql = String::from("SELECT id, tool, model, input_tokens, output_tokens, cached_tokens, cache_write_tokens, timestamp, session_id, unique_key, cost_usd, machine_id, sync_status, cloud_user_id, synced_at, cache_write_known, usage_provenance FROM token_logs WHERE 1 = 1");
    let mut values: Vec<SqlValue> = Vec::new();
    if let Some((start, end)) = window {
        if let Some(start) = start {
            sql.push_str(" AND timestamp >= ?");
            values.push(SqlValue::Text(start.clone()));
        }
        sql.push_str(" AND timestamp <= ?");
        values.push(SqlValue::Text(end.clone()));
    }
    sql.push_str(" ORDER BY timestamp DESC");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;

    let mut estimator = CsvCostEstimator::new(prices);
    let mut rows = stmt
        .query(rusqlite::params_from_iter(values))
        .map_err(|e| e.to_string())?;
    let mut count = 0;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        // 看板汇总用的行结构，逐行估价才能直接复用 `PriceMemo::row_price`。
        let log = StatRow {
            pricing_timestamp: None,
            id: row.get(0).unwrap_or(0),
            tool: row.get(1).unwrap_or_default(),
            model: row.get(2).unwrap_or_default(),
            input_tokens: row.get(3).unwrap_or(0),
            output_tokens: row.get(4).unwrap_or(0),
            cached_tokens: row.get(5).unwrap_or(0),
            cache_write_tokens: row.get(6).unwrap_or(0),
            cache_write_known: row.get(15).unwrap_or(None),
            usage_provenance: row.get(16).unwrap_or(None),
            timestamp: row.get(7).unwrap_or_default(),
            session_id: row.get(8).unwrap_or_default(),
            // NULL 表示账本没存费用（看板读取时按价格表现算），导出写空而不是 0，
            // 免得把「没存」读成「免费」（T10.154 D70，GLB-01）。
            cost_usd: row.get(10).ok().flatten(),
            machine_id: row.get(11).unwrap_or_default(),
        };
        let estimated_cost_usd = estimator.estimate(&log);
        visit(LedgerExportRow {
            log,
            unique_key: row.get(9).unwrap_or_default(),
            sync_status: row.get(12).unwrap_or(0),
            cloud_user_id: row.get(13).unwrap_or_default(),
            synced_at: row.get(14).unwrap_or_default(),
            estimated_cost_usd,
        });
        count += 1;
    }
    Ok(count)
}

fn ledger_csv_window(
    conn: &Connection,
    prices: &Value,
    window: Option<&LedgerWindow>,
) -> Result<(String, usize), String> {
    let mut csv_content = LEDGER_EXPORT_COLUMNS.join(",");
    csv_content.push('\n');
    let esc = csv_field;
    // 两个费用列同一数字格式；None 写空。
    let usd = |cost: Option<f64>| cost.map(|cost| cost.to_string()).unwrap_or_default();
    let count = for_each_ledger_row(conn, prices, window, |row| {
        let log = &row.log;
        csv_content.push_str(&format!(
            "{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}\n",
            log.id,
            esc(&log.tool),
            esc(&log.model),
            log.input_tokens,
            log.output_tokens,
            log.cached_tokens,
            log.cache_write_tokens,
            esc(&log.timestamp),
            esc(&log.session_id),
            esc(&row.unique_key),
            usd(log.cost_usd),
            usd(row.estimated_cost_usd),
            esc(&log.machine_id),
            row.sync_status,
            esc(&row.cloud_user_id),
            esc(&row.synced_at)
        ));
    })?;
    Ok((csv_content, count))
}

/// JSON 导出：与 CSV 同列同值，费用不可得写 `null`；字符串原样输出，不加 CSV 的公式防护前缀。
fn ledger_json_window(
    conn: &Connection,
    prices: &Value,
    window: Option<&LedgerWindow>,
) -> Result<(Value, usize), String> {
    let mut items = Vec::new();
    let count = for_each_ledger_row(conn, prices, window, |row| {
        let log = row.log;
        let values = [
            json!(log.id),
            json!(log.tool),
            json!(log.model),
            json!(log.input_tokens),
            json!(log.output_tokens),
            json!(log.cached_tokens),
            json!(log.cache_write_tokens),
            json!(log.timestamp),
            json!(log.session_id),
            json!(row.unique_key),
            json!(log.cost_usd),
            json!(row.estimated_cost_usd),
            json!(log.machine_id),
            json!(row.sync_status),
            json!(row.cloud_user_id),
            json!(row.synced_at),
        ];
        let item: serde_json::Map<String, Value> = LEDGER_EXPORT_COLUMNS
            .iter()
            .map(|column| column.to_string())
            .zip(values)
            .collect();
        items.push(Value::Object(item));
    })?;
    Ok((Value::Array(items), count))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LedgerExportFormat {
    Csv,
    Json,
}

/// 命令行导出：`range` 为空时导出整本账本（与桌面「导出 CSV」相同），否则按看板同一套
/// 时间窗（同一时区规则与闭区间）筛选。返回正文与记录数，写到哪里由调用方决定。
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
    let window = match range {
        Some(query) => {
            let query = NormalizedStatsQuery::from_query(query)?;
            let bounds = query_bounds(
                query.range,
                now.with_timezone(&query.tz),
                DayStart::from_settings(app),
            )?;
            Some((
                bounds
                    .current_start
                    .as_ref()
                    .map(|start| storage_timestamp(storage_boundary(start))),
                storage_timestamp(storage_boundary(&bounds.current_end)),
            ))
        }
        None => None,
    };
    let (conn, _, _) = crate::query_snapshot::open(app.app_data_dir())?;
    let prices = load_prices_read_only(app, &conn);
    match format {
        LedgerExportFormat::Csv => ledger_csv_window(&conn, &prices, window.as_ref()),
        LedgerExportFormat::Json => {
            let (items, count) = ledger_json_window(&conn, &prices, window.as_ref())?;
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
/// 本来就显示「不可得」，这一列又用于逐行相加，不写 `inf`；`cost_usd` 仍照账本原样。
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
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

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

        let result = export_db_csv_impl(&app).expect("export csv");
        let csv = fs::read_to_string(result["path"].as_str().expect("export path"))
            .expect("read exported csv");
        let cost_of = |key: &str| -> String {
            let line = csv
                .lines()
                .find(|line| line.contains(key))
                .expect("exported row");
            line.split(',')
                .nth(10)
                .expect("cost_usd column")
                .to_string()
        };
        // 列名不变；已知费用照旧写原值，账本没存的写空，真 0 仍写 0。
        assert!(csv.starts_with(
            "id,tool,model,input_tokens,output_tokens,cached_tokens,cache_write_tokens,timestamp,session_id,unique_key,cost_usd,"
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
            let result = export_db_csv_impl(&self.app).expect("export csv");
            fs::read_to_string(result["path"].as_str().expect("export path"))
                .expect("read exported csv")
        }

        /// 导出一次，按 `unique_key` 取 (`cost_usd`, `estimated_cost_usd`)。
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

    /// 每条记录的 (`cost_usd`, `estimated_cost_usd`)，按 `unique_key` 取；顺带核对列数。
    fn costs_by_key(text: &str) -> HashMap<String, (String, String)> {
        let records = csv_records(text);
        let header = &records[0];
        let (key, cost, estimate) = (
            column(header, "unique_key"),
            column(header, "cost_usd"),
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
    fn csv_export_puts_estimated_cost_right_after_cost_usd() {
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
        assert_eq!(
            records[0],
            [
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
                "cost_usd",
                "estimated_cost_usd",
                "machine_id",
                "sync_status",
                "cloud_user_id",
                "synced_at",
            ]
        );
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
        let conn = db::get_connection(&ledger.app.db_path()).expect("open test database");
        let (text, count) = ledger_csv(&conn, &prices).expect("build csv");
        assert_eq!(count, 3);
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
            // 负数不可得（R-64）：`cost_usd` 仍照账本原样，新列写空、不再照抄。
            .log(
                "stored-negative",
                ("opencode", "gpt-5"),
                (100, 20),
                (0, 0),
                Some(-0.01),
            );
        let prices = load_prices(&ledger.app);
        let costs = ledger.exported_costs();
        // `cost_usd` 照账本原样（U-11 不改）；新列不写 `inf`，写空。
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
        let conn = db::get_connection(&ledger.app.db_path()).expect("open test database");
        let (text, _) = ledger_csv(&conn, &huge).expect("build csv");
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
            bench_stats_query, build_synthetic_ledger, fixed_now, BenchScope,
        };
        // T10.167 的合成账本，带异常值：负的来源费用、写入大于合计的缓存拆分、空型号、
        // 自动发现的待核价型号与只能走工具兜底的型号。
        let ledger = build_synthetic_ledger("csv_estimate", 1_200, 0x7196, true);
        // 再加一条用户价格覆盖：两边读的必须是同一张生效价格表。
        let mut editor = get_prices_impl(&ledger.app).expect("load prices");
        editor["claude-opus-4-8"]["input"] = json!(4.5);
        save_prices_impl(&ledger.app, editor).expect("save price override");

        let result = export_db_csv_impl(&ledger.app).expect("export csv");
        let text = fs::read_to_string(result["path"].as_str().expect("export path"))
            .expect("read exported csv");
        let records = csv_records(&text);
        let (cost, estimate) = (
            column(&records[0], "cost_usd"),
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
        // 只加 `cost_usd` 对不上看板，这正是新列要补的缺口（T10.186 评审 P2-1）。
        assert!(
            (stored_sum - dashboard_total).abs() > 1.0,
            "stored {stored_sum} vs dashboard {dashboard_total}"
        );
    }
}
