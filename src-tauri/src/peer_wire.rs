//! The names the peer gateway app uses on disk and on the wire. They are its
//! protocol, so they must match it exactly; they are put together here and
//! nowhere else.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};
use serde::Deserialize;

/// Its name as its folders, formats and routes spell it.
macro_rules! app {
    () => {
        concat!("mag", "pie")
    };
}

/// Its local gateway's route for the requests in flight.
pub const LIVE_PATH: &str = concat!("/v1/", app!(), "/concurrency");
/// The sealed whole-setup backup's format name.
pub const BACKUP_FORMAT: &str = concat!(app!(), "-backup");
/// Any other sealed file's format name (a shared usage day).
pub const DATA_FORMAT: &str = concat!(app!(), "-data");
/// Its folder in a WebDAV sync address.
pub const DAV_FOLDER: &str = app!();
/// The backup's file name in that folder.
pub const DAV_BACKUP_FILE: &str = concat!(app!(), ".", app!(), "-backup");
/// The folder beside the backup where each computer shares its days.
pub const DAV_USAGE_FOLDER: &str = "usage";
/// A shared day's file ending: `<computer id>-<YYYY-MM-DD><this>`.
pub const USAGE_FILE_EXT: &str = concat!(".", app!(), "-usage");
/// The file in its config folder naming this computer for sharing.
pub const LOCAL_COMPUTER_FILE: &str = "usage-computer.json";
/// The peer's local cache of the usage it fetched from other computers.
pub const SHARED_USAGE_CACHE: &str = "usage-others";
/// The folder beside `usage.jsonl` where the peer moves its older lines.
const USAGE_ARCHIVE_FOLDER: &str = "usage-archive";

const USAGE_LEDGER_FILE: &str = "usage.jsonl";

/// The older parts of the ledger at `ledger`, oldest first. Past a size the
/// peer renames `usage.jsonl` to `usage-archive/usage-000001.jsonl` and then
/// packs it to `.jsonl.gz`; while both are there they hold the same lines, and
/// the plain one is taken.
pub(crate) fn usage_archive_parts(ledger: &Path) -> std::io::Result<Vec<PathBuf>> {
    let dir = ledger.with_file_name(USAGE_ARCHIVE_FOLDER);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut parts = BTreeMap::new();
    for entry in entries {
        let name = entry?.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(rest) = name.strip_prefix("usage-") else {
            continue;
        };
        let plain = rest.strip_suffix(".jsonl");
        let Some(number) = plain.or_else(|| rest.strip_suffix(".jsonl.gz")) else {
            continue;
        };
        if number.len() != 6 || !number.bytes().all(|byte| byte.is_ascii_digit()) {
            continue;
        }
        if plain.is_some() || !parts.contains_key(number) {
            parts.insert(number.to_string(), dir.join(name));
        }
    }
    Ok(parts.into_values().collect())
}

fn has_marker_files(dir: &Path) -> bool {
    [USAGE_LEDGER_FILE, SHARED_USAGE_CACHE, LOCAL_COMPUTER_FILE]
        .iter()
        .any(|name| dir.join(name).exists())
}

fn xdg_config_dir() -> Option<PathBuf> {
    let xdg = std::env::var_os("XDG_CONFIG_HOME")?;
    let xdg = PathBuf::from(xdg);
    xdg.is_absolute().then(|| xdg.join(app!()))
}

fn candidate_dirs() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".config").join(app!()));
    }
    if let Some(cfg) = dirs::config_dir() {
        candidates.push(cfg.join(app!()));
    }
    if let Some(local) = dirs::data_local_dir() {
        candidates.push(local.join(app!()));
    }
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(concat!(".", app!())));
        candidates.push(
            home.join("AppData")
                .join("Local")
                .join("Programs")
                .join(app!())
                .join("data"),
        );
    }
    candidates
}

/// Resolves the peer gateway's data directory in four tiers:
/// 1) explicit non-empty `custom_dir` that exists on disk;
/// 2) existing `$XDG_CONFIG_HOME/<app>` when `XDG_CONFIG_HOME` is absolute;
/// 3) common platform locations (preferring the first containing marker files,
///    otherwise the first existing directory);
/// 4) fallback to `$XDG_CONFIG_HOME/<app>` (if absolute) or `~/.config/<app>`.
pub fn resolve_config_dir(custom_dir: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = custom_dir {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let custom = PathBuf::from(trimmed);
            if custom.is_dir() {
                return Some(custom);
            }
        }
    }

    let xdg = xdg_config_dir();
    if let Some(dir) = xdg.as_ref().filter(|dir| dir.is_dir()) {
        return Some(dir.clone());
    }

    let mut first_existing: Option<PathBuf> = None;
    for dir in candidate_dirs() {
        if !dir.is_dir() {
            continue;
        }
        if has_marker_files(&dir) {
            return Some(dir);
        }
        if first_existing.is_none() {
            first_existing = Some(dir);
        }
    }
    if let Some(dir) = first_existing {
        return Some(dir);
    }

    xdg.or_else(|| dirs::home_dir().map(|home| home.join(".config").join(app!())))
}

/// Its config folder: resolved via `resolve_config_dir(None)`.
pub fn config_dir() -> Option<PathBuf> {
    resolve_config_dir(None)
}

/// One line of the peer's `usage.jsonl`, only the fields TokenLedger counts.
///
/// 本机导入（对端自己的 `usage.jsonl`）与读取其它电脑共享的天（`usage::peer_shared`）
/// 读的是**同一份 wire 格式**，此前两处各定义一份逐字相同的结构、各写一遍 `model_of` 与
/// 「是否被拒」判定。这里是唯一的定义：字段名与 `in` 的重命名是它的协议，不能在别处再写一遍。
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct WireRecord {
    pub t: String,
    pub agent: String,
    pub provider: String,
    pub model: String,
    pub req: String,
    pub served: String,
    #[serde(rename = "in")]
    pub input: i64,
    pub out: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub ms: i64,
    pub status: i64,
    pub rejected: bool,
    pub session: String,
    pub route_id: i64,
    pub rid: String,
    /// 这条记录是否由对端自己的同步从**另一台电脑**带来。本机导入要据此跳过
    /// （那台电脑的 TokenLedger 自己会数）；共享的天不带这个字段，`#[serde(default)]` 给出空串。
    pub computer: String,
}

/// 这条记录有没有写明缓存写入量。[`WireRecord`] 把缺失读成 0，分不出「没写」和「真的是 0」，
/// 而只有后者能证明缓存全是读取。
pub fn reports_cache_write(record: &serde_json::Value) -> bool {
    record.get("cache_write").is_some()
}

impl WireRecord {
    /// 四个 token 计数，任一为负即不可信。
    pub fn tokens(&self) -> [i64; 4] {
        [self.input, self.out, self.cache_read, self.cache_write]
    }

    pub fn has_negative_tokens(&self) -> bool {
        self.tokens().iter().any(|value| *value < 0)
    }

    pub fn has_no_tokens(&self) -> bool {
        self.tokens().iter().all(|value| *value == 0)
    }

    /// 在问任何厂商之前就被本地拒掉（对端的 `IsRejected`）。
    pub fn is_rejected(&self) -> bool {
        self.rejected || (self.provider.trim().is_empty() && self.status >= 400)
    }

    /// 模型名：`model`、`served` 依次取第一个非空值，都没有就用 `req` 的 `厂商/模型` 后半段。
    pub fn model_name(&self) -> String {
        for candidate in [&self.model, &self.served] {
            let value = candidate.trim();
            if !value.is_empty() {
                return value.to_string();
            }
        }
        let requested = self.req.trim();
        requested
            .split_once('/')
            .map_or(requested, |(_, model)| model)
            .to_string()
    }

    /// 稳定身份：同一通调用在两处算出同一个键，去重才成立。
    pub fn identity(&self, t: &str, model: &str) -> String {
        format!(
            "{t}\u{1f}{}\u{1f}{}\u{1f}{}\u{1f}{}\u{1f}{model}\u{1f}{}\u{1f}{}\u{1f}{}\u{1f}{}",
            self.route_id,
            self.rid.trim(),
            self.agent.trim(),
            self.provider.trim(),
            self.input,
            self.out,
            self.cache_read,
            self.cache_write,
        )
    }

    /// 结束时刻，解析不了就是一条读不懂的记录。
    ///
    /// 返回**原始偏移**的时刻而不是 UTC：共享的天要按来源墙上时钟分桶
    /// （`source_hour`），那一栏与时区无关；需要 UTC 的调用方自己转。
    pub fn ended_at(&self) -> Option<DateTime<FixedOffset>> {
        DateTime::parse_from_rfc3339(self.t.trim()).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use serde_json::json;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};
    // ---- WireRecord：本机导入与共享的天读的是同一份 wire 格式，这层契约只在这里断言 ----

    fn record(json: serde_json::Value) -> WireRecord {
        serde_json::from_value(json).expect("wire record")
    }

    #[test]
    fn model_name_prefers_model_then_served_then_the_requested_suffix() {
        assert_eq!(
            record(json!({"model": " m ", "served": "s"})).model_name(),
            "m"
        );
        assert_eq!(
            record(json!({"model": "  ", "served": "s"})).model_name(),
            "s"
        );
        assert_eq!(
            record(json!({"req": "vendor/req-model"})).model_name(),
            "req-model"
        );
        // 没有斜杠时整串就是模型名。
        assert_eq!(record(json!({"req": "bare"})).model_name(), "bare");
        assert_eq!(record(json!({})).model_name(), "");
    }

    #[test]
    fn rejection_follows_the_peers_own_rule() {
        assert!(record(json!({"rejected": true})).is_rejected());
        // 没有 provider 且状态码是错误：还没问厂商就失败了。
        assert!(record(json!({"status": 400})).is_rejected());
        assert!(!record(json!({"status": 500, "provider": "p"})).is_rejected());
        assert!(!record(json!({"status": 200})).is_rejected());
    }

    #[test]
    fn token_predicates_separate_negative_from_all_zero() {
        assert!(
            !record(json!({"in": 1, "out": 0, "cache_read": 0, "cache_write": 0}))
                .has_negative_tokens()
        );
        assert!(record(json!({"in": -1})).has_negative_tokens());
        assert!(record(json!({})).has_no_tokens());
        assert!(!record(json!({"cache_write": 3})).has_no_tokens());
    }

    #[test]
    fn ended_at_keeps_the_source_offset_so_hourly_buckets_follow_source_time() {
        let at = record(json!({"t": "2026-11-18T10:12:00+08:00"}))
            .ended_at()
            .expect("time");
        // 分桶用的是来源墙上时钟，不是 UTC——这条曾因统一转 UTC 而红过两条用例。
        assert_eq!(
            at.format("%Y-%m-%d %H:00:00").to_string(),
            "2026-11-18 10:00:00"
        );
        assert_eq!(
            at.with_timezone(&Utc).to_rfc3339(),
            "2026-11-18T02:12:00+00:00"
        );
        assert!(record(json!({"t": "not-a-time"})).ended_at().is_none());
    }

    #[test]
    fn identity_is_stable_and_separates_calls_that_differ_in_any_counted_field() {
        let base = record(json!({
            "t": "2026-11-18T10:12:00+08:00", "route_id": 7, "rid": " r ",
            "agent": "claude-code", "provider": "p", "model": "m",
            "in": 1, "out": 2, "cache_read": 3, "cache_write": 4
        }));
        let t = "2026-11-18T02:12:00+00:00";
        let identity = base.identity(t, "m");
        // 同一通调用：字段的空白差异不该换键。
        assert_eq!(
            record(json!({
                "t": "2026-11-18T10:12:00+08:00", "route_id": 7, "rid": "r",
                "agent": "claude-code", "provider": "p", "model": "m",
                "in": 1, "out": 2, "cache_read": 3, "cache_write": 4
            }))
            .identity(t, "m"),
            identity
        );
        // 任一被计数字段不同就是另一通调用。
        assert_ne!(
            record(json!({
                "t": "2026-11-18T10:12:00+08:00", "route_id": 7, "rid": "r",
                "agent": "claude-code", "provider": "p", "model": "m",
                "in": 1, "out": 2, "cache_read": 3, "cache_write": 5
            }))
            .identity(t, "m"),
            identity
        );
    }

    #[test]
    fn a_record_without_computer_means_this_computer() {
        // 共享的天不带 `computer`：本机导入据此判断「不是别的电脑带来的」。
        assert_eq!(record(json!({"model": "m"})).computer, "");
        assert_eq!(
            record(json!({"model": "m", "computer": "bb"})).computer,
            "bb"
        );
    }

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "tokenledger_peer_wire_{}_{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn has_marker_files_needs_a_usage_ledger_file() {
        let root = temp_dir();
        assert!(!has_marker_files(&root));
        fs::write(root.join(USAGE_LEDGER_FILE), "").unwrap();
        assert!(has_marker_files(&root));
        let _ = fs::remove_dir_all(root);
    }
}
