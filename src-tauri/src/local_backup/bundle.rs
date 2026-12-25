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
use std::io::Read;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Local, Utc};
use rusqlite::types::Value as SqlValue;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    CUMULATIVE_TABLE, EXTENSION, FORMAT, KIND, LEDGER_TABLE, MAX_PASSPHRASE_BYTES, MAX_PLAIN_BYTES,
    MAX_SEALED_BYTES, MIN_PASSPHRASE_CHARS, SCHEMA, SNAPSHOT_DIR,
};
use crate::app_paths::AppContext;
use crate::budget::BudgetSettings;
use crate::gateway::{accounting, Gateway, LedgerRecord, ProviderRecord, RoutingGroup};
use crate::peer_sync::backup as seal;
use crate::quota::alerts;
use crate::quota::alerts::QuotaAlertSettings;
use crate::{budget, db, settings};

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
        .map_err(|error| {
            msg!(
                "读取账本失败：{error}",
                "Could not read the ledger: {error}"
            )
        })?;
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
    let db_path = app.db_path();
    let settings = settings::load_settings_result(app)?;
    let (ledger, scan_cumulative) = read_ledger(&db_path)?;
    Ok(Bundle {
        kind: KIND.to_string(),
        schema: SCHEMA,
        created: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        machine: crate::device_identity::local_machine_id(app),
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
        price_overrides: Some(crate::pricing::price_overrides_for_backup(app)),
        quota_alerts: Some(alerts::load_settings(app.app_data_dir())),
    })
}

pub(crate) fn check_passphrase(passphrase: &str) -> Result<(), String> {
    if passphrase.chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(msg!(
            "备份密码至少 {MIN_PASSPHRASE_CHARS} 个字符。",
            "The backup passphrase needs at least {MIN_PASSPHRASE_CHARS} characters."
        ));
    }
    if passphrase.len() > MAX_PASSPHRASE_BYTES || passphrase.contains('\0') {
        return Err(msg!(
            "备份密码过长或含有无效字符。",
            "The backup passphrase is too long or has invalid characters."
        ));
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
        return Err(msg!(
            "备份内容超过 {} MiB，这个版本无法再恢复它，已停止导出。",
            "The backup is larger than {} MiB, which this version could not restore. The export was stopped.",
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
        seal::OpenError::NotSealed => msg!(
            "这个文件不是 TokenLedger 备份。",
            "This file is not a TokenLedger backup."
        ),
        seal::OpenError::Corrupt => msg!(
            "备份文件已损坏或不完整。",
            "The backup file is damaged or incomplete."
        ),
        seal::OpenError::Newer => msg!(
            "这个备份由更新版本的 TokenLedger 生成，请先升级。",
            "This backup was made by a newer version of TokenLedger. Update first."
        ),
        seal::OpenError::Passphrase => msg!(
            "备份密码不对，或文件已被改动。",
            "The backup passphrase is wrong, or the file was changed."
        ),
        seal::OpenError::TooManyKeys => msg!(
            "备份文件的加密参数无效。",
            "The backup file’s encryption parameters are invalid."
        ),
    }
}

/// Opens a sealed backup; the bundle must be one this build understands.
pub fn open_bundle(sealed: &[u8], passphrase: &str) -> Result<Bundle, String> {
    let packed = seal::open(sealed, passphrase, FORMAT).map_err(open_error)?;
    let mut json = Vec::new();
    zstd::stream::read::Decoder::new(packed.as_slice())
        .map_err(|_| {
            msg!(
                "备份文件已损坏或不完整。",
                "The backup file is damaged or incomplete."
            )
        })?
        .take(MAX_PLAIN_BYTES + 1)
        .read_to_end(&mut json)
        .map_err(|_| {
            msg!(
                "备份文件已损坏或不完整。",
                "The backup file is damaged or incomplete."
            )
        })?;
    if json.len() as u64 > MAX_PLAIN_BYTES {
        return Err(msg!("备份内容过大。", "The backup is too large."));
    }
    let bundle: Bundle = serde_json::from_slice(&json).map_err(|_| {
        msg!(
            "备份的内容无法识别。",
            "The backup’s contents are not recognized."
        )
    })?;
    if bundle.kind != KIND {
        return Err(msg!(
            "备份的内容无法识别。",
            "The backup’s contents are not recognized."
        ));
    }
    if bundle.schema > SCHEMA {
        return Err(msg!(
            "这个备份由更新版本的 TokenLedger 生成，请先升级。",
            "This backup was made by a newer version of TokenLedger. Update first."
        ));
    }
    Ok(bundle)
}

/// SHA-256 of a sealed file, lowercase hex.
pub fn digest(sealed: &[u8]) -> String {
    crate::peer_sync::backup_digest(sealed)
}

pub(crate) fn read_sealed(path: &Path) -> Result<Vec<u8>, String> {
    let metadata = fs::metadata(path)
        .map_err(|_| msg!("找不到这个备份文件。", "This backup file was not found."))?;
    if !metadata.is_file() {
        return Err(msg!(
            "找不到这个备份文件。",
            "This backup file was not found."
        ));
    }
    if metadata.len() > MAX_SEALED_BYTES {
        return Err(msg!("备份文件过大。", "The backup file is too large."));
    }
    fs::read(path).map_err(|error| {
        msg!(
            "读取备份文件失败：{error}",
            "Could not read the backup file: {error}"
        )
    })
}

/// Writes `bytes` next to `path` and renames it into place, owner-only.
pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    crate::private_app_data::write_atomic_private(path, bytes).map_err(|error| {
        msg!(
            "写入备份文件失败：{error}",
            "Could not write the backup file: {error}"
        )
    })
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
        return Err(msg!(
            "请填写备份文件夹的完整路径。",
            "Enter the full path of the backup folder."
        ));
    }
    Ok(path)
}

pub(crate) fn file_name(prefix: &str, at: DateTime<Local>) -> String {
    format!("{prefix}{}.{EXTENSION}", at.format("%Y%m%d-%H%M%S"))
}
