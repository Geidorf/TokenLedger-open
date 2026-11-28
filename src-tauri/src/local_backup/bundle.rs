//! 备份包的字节格式：一张表的列行表示、密封与打开、摘要与私有写盘。
//!
//! 从 `mod.rs` 切出。这里的每条约束都是**跨版本兼容**的：
//!
//! - 表用「列名 + 行」而不是结构体，所以更新版本的额外列能一起旅行，旧版本读到时只是不写它们；
//! - `Bundle` 每个字段都 `#[serde(default)]`，缺字段不是错误，是「那个版本还没有这个东西」；
//! - 密封用固定的 `ITERATIONS` 与明确的字节上限，上限必须在**解密前**检查。
//!
//! 预览、应用与快照（`mod.rs`）只消费这里产出的 `Bundle`，不关心它是怎么来的。

use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Local, Utc};
use rusqlite::types::Value as SqlValue;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Read;

use crate::app_paths::AppContext;
use crate::budget::BudgetSettings;
use crate::gateway::accounting;
use crate::gateway::{Gateway, LedgerRecord, ProviderRecord, RoutingGroup};
use crate::peer_sync::backup as seal;
use crate::quota::alerts::{self, QuotaAlertSettings};
use crate::{budget, db, settings};

use super::{
    CUMULATIVE_TABLE, EXTENSION, FORMAT, KIND, LEDGER_TABLE, MAX_PASSPHRASE_BYTES, MAX_PLAIN_BYTES,
    MAX_SEALED_BYTES, MIN_PASSPHRASE_CHARS, SCHEMA, SNAPSHOT_DIR,
};

/// The scanned ledger as columns and rows, so a newer schema's extra columns
/// travel along and an older build simply leaves them out.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct LedgerTable {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
}

/// The source computer's gateway history boundary
/// (`accounting::Coverage`), so a restore keeps protecting hours it may lack.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GatewayCoverage {
    pub complete_from_utc: Option<String>,
    pub import_pending: bool,
}

/// The decrypted content of a backup.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Bundle {
    pub kind: String,
    pub schema: u32,
    /// UTC RFC 3339.
    pub created: String,
    pub app_version: String,
    /// The machine id the ledger rows of this computer carry.
    pub machine: String,
    pub ledger: LedgerTable,
    /// The scanner's cumulative-source state, restored with the ledger.
    pub scan_cumulative: LedgerTable,
    pub gateway_requests: Vec<LedgerRecord>,
    /// How complete the gateway's history was on the source computer. `None`
    /// (a bundle without it) is treated as unknown before `created`.
    pub gateway_coverage: Option<GatewayCoverage>,
    pub settings: Option<Value>,
    pub budgets: Option<BudgetSettings>,
    pub providers: Vec<ProviderRecord>,
    pub routing_groups: Vec<RoutingGroup>,
    /// The user's price overrides only (models and fields changed in the
    /// price editor); the bundled defaults stay this build's.
    pub price_overrides: Option<serde_json::Map<String, Value>>,
    pub quota_alerts: Option<QuotaAlertSettings>,
}

pub(super) fn sql_to_json(value: SqlValue) -> Value {
    match value {
        SqlValue::Null => Value::Null,
        SqlValue::Integer(number) => Value::from(number),
        SqlValue::Real(number) => serde_json::Number::from_f64(number)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        SqlValue::Text(text) => Value::String(text),
        // The ledger has no blob columns; one added later is not carried.
        SqlValue::Blob(_) => Value::Null,
    }
}

pub(super) fn json_to_sql(value: &Value) -> SqlValue {
    match value {
        Value::Null => SqlValue::Null,
        Value::Bool(flag) => SqlValue::Integer(i64::from(*flag)),
        Value::Number(number) => number
            .as_i64()
            .map(SqlValue::Integer)
            .or_else(|| number.as_f64().map(SqlValue::Real))
            .unwrap_or(SqlValue::Null),
        Value::String(text) => SqlValue::Text(text.clone()),
        other => SqlValue::Text(other.to_string()),
    }
}

pub(crate) fn table_columns(conn: &Connection, table: &str) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let columns = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(columns)
}

pub(super) fn quoted(columns: &[String]) -> String {
    columns
        .iter()
        .map(|column| format!("\"{}\"", column.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(",")
}

pub(super) fn read_table(conn: &Connection, table: &str) -> Result<LedgerTable, String> {
    let columns: Vec<String> = table_columns(conn, table)
        .map_err(|error| error.to_string())?
        .into_iter()
        .filter(|column| column != "id")
        .collect();
    if columns.is_empty() {
        return Ok(LedgerTable::default());
    }
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {} FROM {table} ORDER BY rowid",
            quoted(&columns)
        ))
        .map_err(|error| error.to_string())?;
    let width = columns.len();
    let rows = stmt
        .query_map([], |row| {
            (0..width)
                .map(|index| row.get::<_, SqlValue>(index).map(sql_to_json))
                .collect::<rusqlite::Result<Vec<_>>>()
        })
        .map_err(|error| error.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| format!("读取账本失败：{error}"))?;
    Ok(LedgerTable { columns, rows })
}

/// Both tables from one read snapshot: a scan committing in between would
/// otherwise pair older rows with a newer baseline, and the tokens between
/// them would never be recorded after a restore.
pub(super) fn read_ledger(db_path: &Path) -> Result<(LedgerTable, LedgerTable), String> {
    let mut conn = db::get_connection(db_path).map_err(|error| error.to_string())?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let tables = (
        read_table(&tx, LEDGER_TABLE)?,
        read_table(&tx, CUMULATIVE_TABLE)?,
    );
    tx.commit().map_err(|error| error.to_string())?;
    Ok(tables)
}

/// Everything a backup of this computer holds right now.
pub fn collect(app: &AppContext, gateway: &Gateway) -> Result<Bundle, String> {
    let db_path = db::get_db_path(app);
    let settings = settings::load_settings_result(app)?;
    let (ledger, scan_cumulative) = read_ledger(&db_path)?;
    Ok(Bundle {
        kind: KIND.to_string(),
        schema: SCHEMA,
        created: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        machine: crate::commands::local_machine_id(app),
        ledger,
        scan_cumulative,
        gateway_requests: accounting::read_all(gateway.dir())?,
        gateway_coverage: Some(
            accounting::coverage_of(gateway.dir())?
                .map(|coverage| GatewayCoverage {
                    complete_from_utc: coverage.complete_from_utc,
                    import_pending: coverage.import_pending,
                })
                .unwrap_or_default(),
        ),
        settings: Some(serde_json::to_value(settings).map_err(|error| error.to_string())?),
        budgets: Some(budget::load_settings(app.app_data_dir())),
        providers: gateway
            .list_providers()?
            .into_iter()
            .map(|view| view.record)
            .collect(),
        routing_groups: gateway.list_routing_groups(),
        price_overrides: Some(crate::commands::price_overrides_for_backup(app)),
        quota_alerts: Some(alerts::load_settings(app.app_data_dir())),
    })
}

pub(crate) fn check_passphrase(passphrase: &str) -> Result<(), String> {
    if passphrase.chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(format!("备份密码至少 {MIN_PASSPHRASE_CHARS} 个字符。"));
    }
    if passphrase.len() > MAX_PASSPHRASE_BYTES || passphrase.contains('\0') {
        return Err("备份密码过长或含有无效字符。".to_string());
    }
    Ok(())
}

/// Refuses a backup this build could not open again, before anything is
/// written or an older automatic backup is pruned.
pub(crate) fn check_sizes(
    plain: usize,
    sealed: usize,
    max_plain: u64,
    max_sealed: u64,
) -> Result<(), String> {
    if plain as u64 > max_plain || sealed as u64 > max_sealed {
        return Err(format!(
            "备份内容超过 {} MiB，这个版本无法再恢复它，已停止导出。",
            max_plain.min(max_sealed) / (1024 * 1024)
        ));
    }
    Ok(())
}

/// Seals `bundle`: compact JSON, zstd, then the envelope.
pub fn seal_bundle(bundle: &Bundle, passphrase: &str, iterations: u32) -> Result<Vec<u8>, String> {
    check_passphrase(passphrase)?;
    let json = serde_json::to_vec(bundle).map_err(|error| error.to_string())?;
    check_sizes(json.len(), 0, MAX_PLAIN_BYTES, MAX_SEALED_BYTES)?;
    let packed = zstd::encode_all(json.as_slice(), 3).map_err(|error| error.to_string())?;
    let sealed = seal::seal(&packed, passphrase, FORMAT, iterations)?;
    check_sizes(json.len(), sealed.len(), MAX_PLAIN_BYTES, MAX_SEALED_BYTES)?;
    Ok(sealed)
}

pub(super) fn open_error(error: seal::OpenError) -> String {
    match error {
        seal::OpenError::NotSealed => "这个文件不是 TokenLedger 备份。".to_string(),
        seal::OpenError::Corrupt => "备份文件已损坏或不完整。".to_string(),
        seal::OpenError::Newer => "这个备份由更新版本的 TokenLedger 生成，请先升级。".to_string(),
        seal::OpenError::Passphrase => "备份密码不对，或文件已被改动。".to_string(),
        seal::OpenError::TooManyKeys => "备份文件的加密参数无效。".to_string(),
    }
}

/// Opens a sealed backup; the bundle must be one this build understands.
pub fn open_bundle(sealed: &[u8], passphrase: &str) -> Result<Bundle, String> {
    let packed = seal::open(sealed, passphrase, FORMAT).map_err(open_error)?;
    let mut json = Vec::new();
    zstd::stream::read::Decoder::new(packed.as_slice())
        .map_err(|_| "备份文件已损坏或不完整。".to_string())?
        .take(MAX_PLAIN_BYTES + 1)
        .read_to_end(&mut json)
        .map_err(|_| "备份文件已损坏或不完整。".to_string())?;
    if json.len() as u64 > MAX_PLAIN_BYTES {
        return Err("备份内容过大。".to_string());
    }
    let bundle: Bundle =
        serde_json::from_slice(&json).map_err(|_| "备份的内容无法识别。".to_string())?;
    if bundle.kind != KIND {
        return Err("备份的内容无法识别。".to_string());
    }
    if bundle.schema > SCHEMA {
        return Err("这个备份由更新版本的 TokenLedger 生成，请先升级。".to_string());
    }
    Ok(bundle)
}

/// SHA-256 of a sealed file, lowercase hex.
pub fn digest(sealed: &[u8]) -> String {
    crate::peer_sync::backup_digest(sealed)
}

pub(crate) fn read_sealed(path: &Path) -> Result<Vec<u8>, String> {
    let metadata = fs::metadata(path).map_err(|_| "找不到这个备份文件。".to_string())?;
    if !metadata.is_file() {
        return Err("找不到这个备份文件。".to_string());
    }
    if metadata.len() > MAX_SEALED_BYTES {
        return Err("备份文件过大。".to_string());
    }
    fs::read(path).map_err(|error| format!("读取备份文件失败：{error}"))
}

pub(super) static TMP_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Writes `bytes` next to `path` and renames it into place, owner-only. The
/// temporary file is new and uniquely named: in a folder others can write
/// to, a path planted beforehand (say a symlink) is never opened.
pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut opened = None;
    for _ in 0..64 {
        let tmp = dir.join(format!(
            ".{name}.tmp.{}.{}",
            std::process::id(),
            TMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&tmp) {
            Ok(file) => {
                opened = Some((tmp, file));
                break;
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("写入备份文件失败：{error}")),
        }
    }
    let (tmp, mut file) =
        opened.ok_or_else(|| "写入备份文件失败：临时文件名都被占用。".to_string())?;
    let result = file
        .write_all(bytes)
        .and_then(|_| file.sync_all())
        .and_then(|_| {
            drop(file);
            fs::rename(&tmp, path)
        });
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|error| format!("写入备份文件失败：{error}"))
}

/// Where backups go unless the user picks a folder.
pub fn default_dir(app: &AppContext) -> PathBuf {
    dirs::document_dir()
        .map(|dir| dir.join("TokenLedger Backups"))
        .unwrap_or_else(|| app.app_data_dir().join(SNAPSHOT_DIR).join("exports"))
}

/// The folder the user typed, which must be absolute.
pub(crate) fn backup_dir(raw: &str) -> Result<PathBuf, String> {
    let raw = raw.trim();
    let path = PathBuf::from(raw);
    if raw.is_empty() || !path.is_absolute() || raw.contains('\0') {
        return Err("请填写备份文件夹的完整路径。".to_string());
    }
    Ok(path)
}

pub(crate) fn file_name(prefix: &str, at: DateTime<Local>) -> String {
    format!("{prefix}{}.{EXTENSION}", at.format("%Y%m%d-%H%M%S"))
}
