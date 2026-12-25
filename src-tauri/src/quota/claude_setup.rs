//! One-click Claude Code status line setup (T10.282, ADR-018 U-105/U-106).
//!
//! Only the top-level `statusLine` of the user-level `settings.json` is
//! rewritten; every other key keeps its value and position. The writer follows
//! the gateway Agent writer: masked preview, version check, backup manifest,
//! atomic replace and restore. A status line that is not ours is moved into a
//! private chain file so `--claude-statusline` can keep running it.

use crate::poisoned_lock;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::claude::process_claude_statusline_input;
use super::local_providers::clear_disabled_provider_data;
use super::MAX_CLAUDE_INPUT_BYTES;
use crate::app_paths::AppContext;
use crate::gateway::config_file::{atomic_write, line_diff, read_file, version, MAX_CONFIG_BYTES};
use crate::gateway::AgentBackupView;

pub const HELPER_FLAG: &str = "--claude-statusline";
const STATUS_LINE_KEY: &str = "statusLine";
const MAX_MANIFEST_BYTES: usize = 16 * 1024;
const BACKUP_DIR: &str = "quota-claude-backup-v1";
const BACKUP_FILE: &str = "settings.json.bak";
const MANIFEST_FILE: &str = "manifest.json";
const CHAIN_FILE: &str = "claude-statusline-chain-v1.json";
const MAX_CHAIN_FILE_BYTES: usize = 64 * 1024;
pub const CHAIN_TIMEOUT: Duration = Duration::from_secs(2);
pub const CHAIN_OUTPUT_LIMIT: usize = 4 * 1024;
pub const MAX_CHAIN_INPUT_BYTES: usize = 256 * 1024;

const STALE_PREVIEW: crate::language::Text = crate::language::Text::new(
    "Claude Code 配置在预览后被修改过，未做改动，请重新预览。",
    "The Claude Code config changed after the preview. Nothing was changed; preview it again.",
);
const CHANGED_DURING_WRITE: crate::language::Text = crate::language::Text::new(
    "Claude Code 配置刚被其他程序修改，未做改动，请重新预览。",
    "Another program just changed the Claude Code config. Nothing was changed; preview it again.",
);
pub const RESTORE_NEEDS_FORCE: crate::language::Text = crate::language::Text::new(
    "Claude Code 的 statusLine 在接入后又被修改过，恢复会丢掉这项修改；确认后请选择强制恢复。",
    "Claude Code’s statusLine was changed after setup. Restoring would lose that change; choose force restore if that is what you want."
);

static SETUP_LOCK: Mutex<()> = Mutex::new(());

fn setup_lock() -> MutexGuard<'static, ()> {
    poisoned_lock::lock(&SETUP_LOCK)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatuslinePreview {
    pub settings_path: String,
    pub file_exists: bool,
    pub changed: bool,
    /// An existing status line that is not ours will keep running after ours.
    pub keeps_original: bool,
    pub before_version: String,
    pub diff: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatuslineApplyResult {
    pub changed: bool,
    pub version: String,
    pub backup_created: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatuslineRestoreResult {
    pub removed: bool,
    pub version: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    schema_version: u8,
    path: String,
    original_existed: bool,
    original_version: String,
    applied_version: String,
    created_at: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChainConfig {
    schema_version: u8,
    status_line: Value,
}

struct Plan {
    raw: Option<Vec<u8>>,
    before_version: String,
    existing: Option<Value>,
    next: Value,
    rendered: Vec<u8>,
    changed: bool,
    keeps_original: bool,
}

pub fn is_helper_command(command: &str) -> bool {
    command.contains(HELPER_FLAG)
}

fn points_to_helper(status_line: &Value) -> bool {
    status_line
        .get("command")
        .and_then(Value::as_str)
        .is_some_and(is_helper_command)
}

fn parse_settings(bytes: &[u8]) -> Result<Map<String, Value>, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| {
        msg!(
            "Claude Code 配置不是 UTF-8 文本。",
            "The Claude Code config is not UTF-8 text."
        )
    })?;
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Err(msg!(
            "Claude Code 配置顶层不是 JSON 对象，未做改动。",
            "The top level of the Claude Code config is not a JSON object. Nothing was changed."
        )),
        Err(_) => Err(
            msg!(
                "Claude Code 配置不是标准 JSON（可能含注释或尾逗号），为安全起见未做改动。",
                "The Claude Code config is not standard JSON (it may have comments or trailing commas). To be safe, nothing was changed."
            ),
        ),
    }
}

fn serialize(map: &Map<String, Value>) -> Vec<u8> {
    let mut text = serde_json::to_string_pretty(map).unwrap_or_else(|_| "{}".to_string());
    text.push('\n');
    text.into_bytes()
}

/// Ours keeps the original object's other fields (e.g. `padding`) in place.
fn render_status_line(existing: Option<&Value>, command: &str) -> Result<Value, String> {
    match existing {
        None => {
            let mut object = Map::new();
            object.insert("type".to_string(), Value::from("command"));
            object.insert("command".to_string(), Value::from(command));
            Ok(Value::Object(object))
        }
        Some(Value::Object(object)) => {
            let mut object = object.clone();
            object.insert("type".to_string(), Value::from("command"));
            object.insert("command".to_string(), Value::from(command));
            Ok(Value::Object(object))
        }
        Some(_) => {
            Err(msg!(
                "Claude Code 配置里的 statusLine 不是对象，为安全起见未做改动。",
                "statusLine in the Claude Code config is not an object. To be safe, nothing was changed."
            ))
        }
    }
}

fn plan(settings: &Path, command: &str) -> Result<Plan, String> {
    let raw = read_file(settings, "Claude Code")?;
    let mut doc = match raw.as_deref() {
        Some(bytes) => parse_settings(bytes)?,
        None => Map::new(),
    };
    let existing = doc
        .get(STATUS_LINE_KEY)
        .filter(|value| !value.is_null())
        .cloned();
    let next = render_status_line(existing.as_ref(), command)?;
    let changed = existing.as_ref() != Some(&next);
    let keeps_original = existing
        .as_ref()
        .is_some_and(|value| !points_to_helper(value));
    doc.insert(STATUS_LINE_KEY.to_string(), next.clone());
    let rendered = serialize(&doc);
    if rendered.len() > MAX_CONFIG_BYTES {
        return Err(msg!(
            "写入后的 Claude Code 配置超过 256KB，未做改动。",
            "The Claude Code config would be larger than 256 KB. Nothing was changed."
        ));
    }
    Ok(Plan {
        before_version: version(raw.as_deref()),
        raw,
        existing,
        next,
        rendered,
        changed,
        keeps_original,
    })
}

fn mask_home(text: &str, home: Option<&Path>) -> String {
    let Some(home) = home.map(|home| home.to_string_lossy().into_owned()) else {
        return text.to_string();
    };
    if home.len() < 2 {
        return text.to_string();
    }
    let escaped = serde_json::to_string(&home)
        .map(|quoted| quoted[1..quoted.len() - 1].to_string())
        .unwrap_or_else(|_| home.clone());
    text.replace(&escaped, "~").replace(&home, "~")
}

fn status_line_block(value: Option<&Value>) -> String {
    let Some(value) = value else {
        return "{}".to_string();
    };
    let mut object = Map::new();
    object.insert(STATUS_LINE_KEY.to_string(), value.clone());
    serde_json::to_string_pretty(&Value::Object(object)).unwrap_or_default()
}

/// The diff covers only `statusLine`, so other settings (which may hold
/// tokens in `env`) never reach the screen.
pub fn preview(
    settings: &Path,
    command: &str,
    home: Option<&Path>,
) -> Result<ClaudeStatuslinePreview, String> {
    let plan = plan(settings, command)?;
    let diff = if plan.changed {
        line_diff(
            &mask_home(&status_line_block(plan.existing.as_ref()), home),
            &mask_home(&status_line_block(Some(&plan.next)), home),
        )
    } else {
        String::new()
    };
    Ok(ClaudeStatuslinePreview {
        settings_path: mask_home(&settings.display().to_string(), home),
        file_exists: plan.raw.is_some(),
        changed: plan.changed,
        keeps_original: plan.keeps_original,
        before_version: plan.before_version,
        diff,
    })
}

fn unchanged_since(path: &Path, expected: String) -> impl FnOnce() -> Result<(), String> + '_ {
    move || {
        if version(read_file(path, "Claude Code")?.as_deref()) == expected {
            Ok(())
        } else {
            Err(CHANGED_DURING_WRITE.to_string())
        }
    }
}

fn backup_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(BACKUP_DIR)
}

fn load_manifest(app_data_dir: &Path, settings: &Path) -> Option<Manifest> {
    let path = backup_dir(app_data_dir).join(MANIFEST_FILE);
    let metadata = fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_MANIFEST_BYTES as u64 {
        return None;
    }
    let text = fs::read_to_string(&path).ok()?;
    serde_json::from_str::<Manifest>(&text)
        .ok()
        .filter(|manifest| {
            manifest.schema_version == 1 && manifest.path == settings.display().to_string()
        })
}

fn save_backup(
    app_data_dir: &Path,
    settings: &Path,
    plan: &Plan,
    applied_version: &str,
) -> Result<bool, String> {
    let dir = backup_dir(app_data_dir);
    // Keep the earliest pre-TokenLedger file while the current one is still
    // ours; any outside edit since then becomes the new restore point.
    let (manifest, created) = match load_manifest(app_data_dir, settings) {
        Some(manifest) if manifest.applied_version == plan.before_version => (
            Manifest {
                applied_version: applied_version.to_string(),
                ..manifest
            },
            false,
        ),
        _ => {
            let backup = dir.join(BACKUP_FILE);
            match plan.raw.as_deref() {
                Some(bytes) => atomic_write(&backup, bytes, || Ok(())).map_err(|error| {
                    msg!(
                        "备份 Claude Code 配置失败：{error}",
                        "Could not back up the Claude Code config: {error}"
                    )
                })?,
                None => {
                    let _ = fs::remove_file(&backup);
                }
            }
            (
                Manifest {
                    schema_version: 1,
                    path: settings.display().to_string(),
                    original_existed: plan.raw.is_some(),
                    original_version: plan.before_version.clone(),
                    applied_version: applied_version.to_string(),
                    created_at: chrono::Utc::now().to_rfc3339(),
                },
                true,
            )
        }
    };
    let body = serde_json::to_vec_pretty(&manifest).map_err(|error| error.to_string())?;
    atomic_write(&dir.join(MANIFEST_FILE), &body, || Ok(())).map_err(|error| {
        msg!(
            "保存 Claude Code 配置备份记录失败：{error}",
            "Could not save the Claude Code config backup record: {error}"
        )
    })?;
    Ok(created)
}

fn write_chain(app_data_dir: &Path, status_line: &Value) -> Result<(), String> {
    let chain = ChainConfig {
        schema_version: 1,
        status_line: status_line.clone(),
    };
    let body = serde_json::to_vec(&chain).map_err(|error| error.to_string())?;
    if body.len() > MAX_CHAIN_FILE_BYTES {
        return Err(msg!(
            "原有 status line 配置过大，未做改动。",
            "The existing status line config is too large. Nothing was changed."
        ));
    }
    super::write_private_app_data_file(app_data_dir, CHAIN_FILE, &body).map_err(|_| {
        msg!(
            "保存原有 status line 失败，未做改动。",
            "Could not save the existing status line. Nothing was changed."
        )
    })
}

fn remove_chain(app_data_dir: &Path) -> Result<(), String> {
    super::remove_private_app_data_file_checked(app_data_dir, CHAIN_FILE).map_err(|_| {
        msg!(
            "清理旧的 status line 记录失败，未做改动。",
            "Could not remove the old status line record. Nothing was changed."
        )
    })
}

pub fn chain_present(app_data_dir: &Path) -> bool {
    chained_command(app_data_dir).is_some()
}

/// The user's original status line command, never one pointing back at us.
pub fn chained_command(app_data_dir: &Path) -> Option<String> {
    let bytes = super::read_private_app_data_file(app_data_dir, CHAIN_FILE, MAX_CHAIN_FILE_BYTES)
        .ok()??;
    let chain = serde_json::from_slice::<ChainConfig>(&bytes).ok()?;
    if chain.schema_version != 1 {
        return None;
    }
    chain
        .status_line
        .get("command")
        .and_then(Value::as_str)
        .filter(|command| !command.trim().is_empty() && !is_helper_command(command))
        .map(str::to_string)
}

pub fn apply(
    settings: &Path,
    app_data_dir: &Path,
    command: &str,
    expected_version: &str,
) -> Result<ClaudeStatuslineApplyResult, String> {
    let _lock = setup_lock();
    let plan = plan(settings, command)?;
    if plan.before_version != expected_version {
        return Err(STALE_PREVIEW.to_string());
    }
    if !plan.changed {
        return Ok(ClaudeStatuslineApplyResult {
            changed: false,
            version: plan.before_version,
            backup_created: false,
        });
    }
    match plan.existing.as_ref() {
        Some(existing) if plan.keeps_original => write_chain(app_data_dir, existing)?,
        None => remove_chain(app_data_dir)?,
        Some(_) => {}
    }
    let applied_version = version(Some(&plan.rendered));
    let backup_created = save_backup(app_data_dir, settings, &plan, &applied_version)?;
    atomic_write(
        settings,
        &plan.rendered,
        unchanged_since(settings, plan.before_version.clone()),
    )?;
    Ok(ClaudeStatuslineApplyResult {
        changed: true,
        version: applied_version,
        backup_created,
    })
}

/// Other keys (e.g. the gateway's `env.ANTHROPIC_*`) may change after we
/// write, so only our `statusLine` decides whether a restore is clean.
fn status_line_is_ours(raw: Option<&[u8]>) -> bool {
    raw.and_then(|bytes| parse_settings(bytes).ok())
        .and_then(|doc| doc.get(STATUS_LINE_KEY).cloned())
        .is_some_and(|value| points_to_helper(&value))
}

pub fn backup(settings: &Path, app_data_dir: &Path) -> Option<AgentBackupView> {
    let manifest = load_manifest(app_data_dir, settings)?;
    let raw = read_file(settings, "Claude Code").ok()?;
    Some(AgentBackupView {
        restorable_without_force: status_line_is_ours(raw.as_deref()),
        original_existed: manifest.original_existed,
        created_at: manifest.created_at,
    })
}

pub fn restore(
    settings: &Path,
    app_data_dir: &Path,
    force: bool,
) -> Result<ClaudeStatuslineRestoreResult, String> {
    let _lock = setup_lock();
    let manifest = load_manifest(app_data_dir, settings).ok_or_else(|| {
        msg!(
            "没有可恢复的 Claude Code 配置备份。",
            "There is no Claude Code config backup to restore."
        )
    })?;
    let raw = read_file(settings, "Claude Code")?;
    let current = version(raw.as_deref());
    if !status_line_is_ours(raw.as_deref()) && !force {
        return Err(RESTORE_NEEDS_FORCE.to_string());
    }
    let dir = backup_dir(app_data_dir);
    let original = if manifest.original_existed {
        let bytes = fs::read(dir.join(BACKUP_FILE)).map_err(|error| {
            msg!(
                "读取 Claude Code 配置备份失败：{error}",
                "Could not read the Claude Code config backup: {error}"
            )
        })?;
        if version(Some(&bytes)) != manifest.original_version {
            return Err(msg!(
                "Claude Code 配置备份已损坏，未做改动。",
                "The Claude Code config backup is damaged. Nothing was changed."
            ));
        }
        Some(bytes)
    } else {
        None
    };
    let removed = if current == manifest.applied_version {
        // Untouched since our write: hand back the exact original bytes.
        match &original {
            Some(bytes) => {
                atomic_write(settings, bytes, unchanged_since(settings, current))?;
                false
            }
            None => remove_settings(settings)?,
        }
    } else {
        // Edited since (e.g. the gateway's Claude Code env): swap back only
        // `statusLine` and keep every other key as it is now.
        let mut doc = match raw.as_deref() {
            Some(bytes) => parse_settings(bytes)?,
            None => Map::new(),
        };
        let original_line = match original.as_deref() {
            Some(bytes) => parse_settings(bytes)?
                .get(STATUS_LINE_KEY)
                .filter(|value| !value.is_null())
                .cloned(),
            None => None,
        };
        match original_line {
            Some(line) => {
                doc.insert(STATUS_LINE_KEY.to_string(), line);
            }
            None => {
                doc.remove(STATUS_LINE_KEY);
            }
        }
        if original.is_none() && doc.is_empty() {
            remove_settings(settings)?
        } else {
            atomic_write(
                settings,
                &serialize(&doc),
                unchanged_since(settings, current),
            )?;
            false
        }
    };
    let _ = fs::remove_file(dir.join(BACKUP_FILE));
    let _ = fs::remove_file(dir.join(MANIFEST_FILE));
    let _ = remove_chain(app_data_dir);
    Ok(ClaudeStatuslineRestoreResult {
        removed,
        version: manifest.original_version,
    })
}

fn remove_settings(settings: &Path) -> Result<bool, String> {
    match fs::remove_file(settings) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(msg!(
            "删除 Claude Code 配置失败：{error}",
            "Could not delete the Claude Code config: {error}"
        )),
    }
}

/// 设置页「Claude 额度」卡片要的接入信息。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeQuotaSetup {
    /// 完整的 `statusLine` 对象，可直接合并进设置文件。
    settings_block: String,
    /// 兼容旧界面的单行 `"command": …` 片段。
    command_property: String,
    /// Claude Code 设置文件的绝对路径；解析不出主目录时为空。
    settings_path: String,
    /// statusLine 是否已经指向本应用——没接上时界面要直说，而不是干等。
    status_line_wired: bool,
    /// TokenLedger 是否已经收到过至少一次快照。
    snapshot_present: bool,
    /// 内置 `/usage` 探针实际会依次尝试的 CLI。为空即本机找不到 Claude CLI。
    cli_candidates: Vec<String>,
    /// 一键接入留下的备份；为空即没有可恢复的写入。
    backup: Option<AgentBackupView>,
    /// 是否有原 status line 由 helper 继续执行。
    chain_present: bool,
}

pub fn quota_setup(app_data_dir: &Path) -> Result<ClaudeQuotaSetup, String> {
    let executable =
        std::env::current_exe().map_err(|_| "Unable to resolve the TokenLedger executable.")?;
    let settings_path = claude_settings_file_path();
    Ok(ClaudeQuotaSetup {
        settings_block: statusline_settings_block(&executable)?,
        command_property: statusline_settings_command(&executable)?,
        status_line_wired: settings_path.as_deref().is_some_and(statusline_is_wired),
        backup: settings_path
            .as_deref()
            .and_then(|path| backup(path, app_data_dir)),
        chain_present: chain_present(app_data_dir),
        settings_path: settings_path
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        snapshot_present: app_data_dir.join(super::CLAUDE_STATUSLINE_FILE).is_file(),
        cli_candidates: super::claude_cli_candidate_paths(),
    })
}

/// 以下三个入口作用于「本机的 Claude Code 设置」与「当前运行的本应用」。
pub fn preview_this_app() -> Result<ClaudeStatuslinePreview, String> {
    preview(
        &required_settings_path()?,
        &this_app_helper_command()?,
        dirs::home_dir().as_deref(),
    )
}

pub fn apply_this_app(
    app: &AppContext,
    expected_version: &str,
) -> Result<ClaudeStatuslineApplyResult, String> {
    if !crate::settings::load_settings(app).quota_claude_statusline_enabled {
        return Err(msg!(
            "请先打开「读取 Claude 额度」，再一键接入。",
            "Turn on reading the Claude quota first, then use one-click setup."
        ));
    }
    apply(
        &required_settings_path()?,
        app.app_data_dir(),
        &this_app_helper_command()?,
        expected_version,
    )
}

pub fn restore_this_app(
    app_data_dir: &Path,
    force: bool,
) -> Result<ClaudeStatuslineRestoreResult, String> {
    restore(&required_settings_path()?, app_data_dir, force)
}

fn helper_command(executable: &Path) -> String {
    #[cfg(windows)]
    let quoted = format!("\"{}\"", executable.to_string_lossy().replace('%', "%%"));
    #[cfg(not(windows))]
    let quoted = format!(
        "'{}'",
        executable.to_string_lossy().replace('\'', "'\"'\"'")
    );
    format!("{quoted} {HELPER_FLAG}")
}

fn this_app_helper_command() -> Result<String, String> {
    let executable = std::env::current_exe().map_err(|_| {
        msg!(
            "无法确定 TokenLedger 可执行文件路径。",
            "Could not determine the path of the TokenLedger program."
        )
    })?;
    Ok(helper_command(&executable))
}

fn statusline_settings_command(executable: &Path) -> Result<String, String> {
    let json_value = serde_json::to_string(&helper_command(executable))
        .map_err(|_| "Unable to encode the Claude status-line command.".to_string())?;
    Ok(format!("\"command\": {json_value}"))
}

/// 完整可粘贴的 `statusLine` 对象。
///
/// 此前设置页只给 `"command": …` 这一行**片段**，既没有外层 `statusLine` 对象也
/// 没有 `"type"`，用户复制过去无法直接使用——这是「两个开关都开了却一直读不到
/// 额度」的直接原因之一。
fn statusline_settings_block(executable: &Path) -> Result<String, String> {
    let shell_command = helper_command(executable);
    let block = serde_json::json!({
        "statusLine": { "type": "command", "command": shell_command }
    });
    serde_json::to_string_pretty(&block)
        .map_err(|_| "Unable to encode the Claude status-line settings block.".to_string())
}

/// Claude Code 全局设置文件路径。两个平台都是 `~/.claude/settings.json`，但要把
/// 真实展开后的绝对路径显示给用户，而不是让他自己猜 `~` 在哪。设置了
/// `CLAUDE_CONFIG_DIR` 时以它为准（GUI 进程只能看到自己继承到的环境变量）。
fn claude_settings_file_path() -> Option<PathBuf> {
    claude_settings_path_from(std::env::var_os("CLAUDE_CONFIG_DIR"), dirs::home_dir())
}

pub fn claude_config_dir() -> Option<PathBuf> {
    claude_settings_file_path().and_then(|path| path.parent().map(Path::to_path_buf))
}

fn required_settings_path() -> Result<PathBuf, String> {
    claude_settings_file_path().ok_or_else(|| {
        msg!(
            "找不到用户主目录，无法定位 Claude Code 配置。",
            "Could not find your home folder, so the Claude Code config cannot be located."
        )
    })
}

fn claude_settings_path_from(
    config_dir: Option<std::ffi::OsString>,
    home: Option<PathBuf>,
) -> Option<PathBuf> {
    if let Some(dir) = config_dir.filter(|dir| !dir.is_empty()) {
        let text = dir.to_string_lossy();
        let expanded = match (text.strip_prefix("~/"), home.as_ref()) {
            (Some(rest), Some(home)) => Some(home.join(rest)),
            _ => Some(PathBuf::from(&dir)).filter(|path| path.is_absolute()),
        };
        if let Some(dir) = expanded {
            return Some(dir.join("settings.json"));
        }
    }
    home.map(|home| home.join(".claude").join("settings.json"))
}

/// 读取 Claude Code 设置，判断 statusLine 是否已经指向本应用。
///
/// 只解析出一个布尔值，不保留、不回传文件里的任何其他内容。
fn statusline_is_wired(path: &Path) -> bool {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .is_some_and(|value| value.get(STATUS_LINE_KEY).is_some_and(points_to_helper))
}

/// Hands the command to the platform shell the same way Claude Code does.
fn shell_command(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let shell = std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into());
        let mut process = Command::new(shell);
        process.raw_arg(format!("/d /s /c \"{command}\""));
        process.creation_flags(CREATE_NO_WINDOW);
        process
    }
    #[cfg(not(windows))]
    {
        let mut process = Command::new("/bin/sh");
        process.arg("-c").arg(command);
        process
    }
}

fn complete_utf8(mut bytes: Vec<u8>) -> Vec<u8> {
    if let Err(error) = std::str::from_utf8(&bytes) {
        if error.error_len().is_none() {
            bytes.truncate(error.valid_up_to());
        }
    }
    bytes
}

/// Runs the original command with the same stdin. Returns its stdout (at most
/// `limit` bytes); empty on spawn failure or timeout. stderr is discarded.
pub fn run_chained_command(
    command: &str,
    input: &[u8],
    timeout: Duration,
    limit: usize,
) -> Vec<u8> {
    let Ok(mut child) = shell_command(command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return Vec::new();
    };
    if let Some(mut stdin) = child.stdin.take() {
        let input = input.to_vec();
        thread::spawn(move || {
            let _ = stdin.write_all(&input);
        });
    }
    let kept = Arc::new(Mutex::new(Vec::new()));
    let (done_tx, done_rx) = mpsc::channel();
    if let Some(mut stdout) = child.stdout.take() {
        let kept = Arc::clone(&kept);
        thread::spawn(move || {
            let mut chunk = [0u8; 1024];
            loop {
                match stdout.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(read) => {
                        let mut kept = kept.lock().unwrap_or_else(|p| p.into_inner());
                        let room = limit.saturating_sub(kept.len());
                        kept.extend_from_slice(&chunk[..read.min(room)]);
                    }
                }
            }
            let _ = done_tx.send(());
        });
    }
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Vec::new();
            }
        }
    }
    let grace = deadline
        .saturating_duration_since(Instant::now())
        .max(Duration::from_millis(50));
    let _ = done_rx.recv_timeout(grace);
    let bytes = kept.lock().unwrap_or_else(|p| p.into_inner()).clone();
    complete_utf8(bytes)
}

/// The chained stdout as one status line text; the caller adds the newline.
pub fn chained_output(command: &str, input: &[u8]) -> String {
    let bytes = run_chained_command(command, input, CHAIN_TIMEOUT, CHAIN_OUTPUT_LIMIT);
    let text = String::from_utf8_lossy(&bytes);
    let text = text.strip_suffix('\n').unwrap_or(&text);
    text.strip_suffix('\r').unwrap_or(text).to_string()
}

/// Consume one Claude Code status-line JSON object, retain only the documented
/// rate-limit fields, and atomically replace TokenLedger's normalized snapshot.
/// The returned text is safe to print as the user's status line. When the
/// one-click setup chained an original status line (U-106), that command gets
/// the same stdin after the snapshot is recorded and its stdout is returned.
pub fn run_claude_statusline_helper() -> Result<String, &'static str> {
    let app = AppContext::new();
    let mut input = Vec::new();
    let read_ok = io::stdin()
        .take((MAX_CHAIN_INPUT_BYTES + 1) as u64)
        .read_to_end(&mut input)
        .is_ok();
    claude_statusline_output(app.app_data_dir(), &input, read_ok, |input| {
        record_claude_statusline(&app, input)
    })
}

pub(super) fn claude_statusline_output(
    app_data_dir: &Path,
    input: &[u8],
    read_ok: bool,
    record: impl FnOnce(&[u8]) -> Result<String, &'static str>,
) -> Result<String, &'static str> {
    let recorded = if read_ok {
        record(input)
    } else {
        Err("claude_statusline_input_unavailable")
    };
    match chained_command(app_data_dir) {
        Some(command) if read_ok && input.len() <= MAX_CHAIN_INPUT_BYTES => {
            Ok(chained_output(&command, input))
        }
        Some(_) => Ok(String::new()),
        None => recorded,
    }
}

fn record_claude_statusline(app: &AppContext, input: &[u8]) -> Result<String, &'static str> {
    let settings = crate::settings::load_settings(app);
    if !settings.quota_claude_statusline_enabled {
        clear_disabled_provider_data(app.app_data_dir(), &settings);
        return Ok("Claude quota disabled".to_string());
    }
    if input.len() > MAX_CLAUDE_INPUT_BYTES {
        return Err("claude_statusline_input_invalid");
    }
    let display = process_claude_statusline_input(input, app.app_data_dir(), chrono::Utc::now())
        .map_err(|_| "claude_statusline_snapshot_not_updated")?;
    let current = crate::settings::load_settings(app);
    if !current.quota_claude_statusline_enabled {
        clear_disabled_provider_data(app.app_data_dir(), &current);
        return Ok("Claude quota disabled".to_string());
    }
    Ok(display)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const COMMAND: &str =
        "'/Applications/TokenLedger.app/Contents/MacOS/tokenledger' --claude-statusline";

    struct TempHome {
        root: PathBuf,
    }

    impl TempHome {
        fn new(label: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let root = std::env::temp_dir().join(format!(
                "tl-claude-setup-{label}-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("home/.claude")).unwrap();
            fs::create_dir_all(root.join("appdata")).unwrap();
            Self { root }
        }
        fn home(&self) -> PathBuf {
            self.root.join("home")
        }
        fn settings(&self) -> PathBuf {
            self.home().join(".claude/settings.json")
        }
        fn app(&self) -> PathBuf {
            self.root.join("appdata")
        }
        fn write(&self, text: &str) {
            fs::write(self.settings(), text).unwrap();
        }
        fn read(&self) -> String {
            fs::read_to_string(self.settings()).unwrap()
        }
        fn preview(&self) -> ClaudeStatuslinePreview {
            preview(&self.settings(), COMMAND, Some(&self.home())).unwrap()
        }
        fn apply(&self) -> Result<ClaudeStatuslineApplyResult, String> {
            let version = self.preview().before_version;
            apply(&self.settings(), &self.app(), COMMAND, &version)
        }
    }

    impl Drop for TempHome {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn keys(text: &str) -> Vec<String> {
        match serde_json::from_str::<Value>(text).unwrap() {
            Value::Object(map) => map.keys().cloned().collect(),
            _ => panic!("not an object"),
        }
    }

    #[test]
    fn claude_setup_creates_only_status_line_when_file_is_missing() {
        let home = TempHome::new("missing");
        let preview = home.preview();
        assert!(!preview.file_exists);
        assert!(preview.changed);
        assert!(!preview.keeps_original);
        assert_eq!(preview.before_version, "missing");
        assert!(preview.diff.contains("+ "));
        let result = home.apply().unwrap();
        assert!(result.changed && result.backup_created);
        let value: Value = serde_json::from_str(&home.read()).unwrap();
        assert_eq!(keys(&home.read()), vec!["statusLine"]);
        assert_eq!(value["statusLine"]["type"], "command");
        assert_eq!(value["statusLine"]["command"], COMMAND);
        assert!(!chain_present(&home.app()));
        let backup = backup(&home.settings(), &home.app()).unwrap();
        assert!(!backup.original_existed && backup.restorable_without_force);
    }

    #[test]
    fn claude_setup_keeps_other_keys_and_their_order() {
        let home = TempHome::new("order");
        home.write(
            r#"{"zeta":1,"env":{"ANTHROPIC_AUTH_TOKEN":"sk-secret-value"},"statusLine":{"type":"command","command":"~/bin/line.sh","padding":2},"alpha":[1,2]}"#,
        );
        let preview = home.preview();
        assert!(preview.keeps_original);
        assert!(
            !preview.diff.contains("sk-secret-value"),
            "{}",
            preview.diff
        );
        assert!(!preview.diff.contains("zeta"));
        home.apply().unwrap();
        let text = home.read();
        assert_eq!(keys(&text), vec!["zeta", "env", "statusLine", "alpha"]);
        let value: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["env"]["ANTHROPIC_AUTH_TOKEN"], "sk-secret-value");
        assert_eq!(value["alpha"], serde_json::json!([1, 2]));
        assert_eq!(value["statusLine"]["padding"], 2);
        assert_eq!(value["statusLine"]["command"], COMMAND);
        let status_keys: Vec<_> = value["statusLine"]
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        assert_eq!(status_keys, vec!["type", "command", "padding"]);
    }

    #[test]
    fn claude_setup_moves_other_status_line_into_chain() {
        let home = TempHome::new("chain");
        home.write(r#"{"statusLine":{"type":"command","command":"~/bin/line.sh --short"}}"#);
        home.apply().unwrap();
        assert_eq!(
            chained_command(&home.app()).as_deref(),
            Some("~/bin/line.sh --short")
        );
        // A second apply over our own line keeps the chain and the first backup.
        let again = home.apply().unwrap();
        assert!(!again.changed);
        assert_eq!(
            chained_command(&home.app()).as_deref(),
            Some("~/bin/line.sh --short")
        );
    }

    #[test]
    fn claude_setup_already_pointing_here_is_a_no_op() {
        let home = TempHome::new("ours");
        let body = format!(
            "{{\n  \"statusLine\": {{\n    \"type\": \"command\",\n    \"command\": {}\n  }}\n}}\n",
            serde_json::to_string(COMMAND).unwrap()
        );
        home.write(&body);
        let preview = home.preview();
        assert!(!preview.changed && !preview.keeps_original);
        assert!(preview.diff.is_empty());
        let result = home.apply().unwrap();
        assert!(!result.changed && !result.backup_created);
        assert_eq!(home.read(), body);
        assert!(backup(&home.settings(), &home.app()).is_none());
        assert!(!chain_present(&home.app()));
    }

    #[test]
    fn claude_setup_moved_app_rewrites_command_without_chaining_itself() {
        let home = TempHome::new("moved");
        home.write(r#"{"statusLine":{"type":"command","command":"'/old/tokenledger' --claude-statusline"}}"#);
        let preview = home.preview();
        assert!(preview.changed && !preview.keeps_original);
        home.apply().unwrap();
        assert!(!chain_present(&home.app()));
    }

    #[test]
    fn claude_setup_rejects_write_after_outside_edit() {
        let home = TempHome::new("stale");
        home.write(r#"{"model":"opus"}"#);
        let preview = home.preview();
        home.write(r#"{"model":"sonnet"}"#);
        let error = apply(
            &home.settings(),
            &home.app(),
            COMMAND,
            &preview.before_version,
        )
        .unwrap_err();
        assert!(error.contains("重新预览"), "{error}");
        assert_eq!(home.read(), r#"{"model":"sonnet"}"#);
        assert!(backup(&home.settings(), &home.app()).is_none());
    }

    #[test]
    fn claude_setup_restore_brings_back_the_original_bytes() {
        let home = TempHome::new("restore");
        let original = "{\n    \"statusLine\": {\"type\": \"command\", \"command\": \"echo hi\"},\n    \"model\": \"opus\"\n}\n";
        home.write(original);
        home.apply().unwrap();
        assert!(chain_present(&home.app()));
        let result = restore(&home.settings(), &home.app(), false).unwrap();
        assert!(!result.removed);
        assert_eq!(home.read(), original);
        assert!(!chain_present(&home.app()));
        assert!(backup(&home.settings(), &home.app()).is_none());
    }

    #[test]
    fn claude_setup_restore_removes_a_file_it_created() {
        let home = TempHome::new("restore-missing");
        home.apply().unwrap();
        let result = restore(&home.settings(), &home.app(), false).unwrap();
        assert!(result.removed);
        assert!(!home.settings().exists());
    }

    #[test]
    fn claude_setup_restore_after_status_line_edit_requires_force() {
        let home = TempHome::new("force");
        home.write(r#"{"model":"opus"}"#);
        home.apply().unwrap();
        let mut doc = parse_settings(home.read().as_bytes()).unwrap();
        doc.insert("theme".to_string(), Value::from("dark"));
        doc.insert(
            STATUS_LINE_KEY.to_string(),
            serde_json::json!({"type": "command", "command": "my-line"}),
        );
        let edited = String::from_utf8(serialize(&doc)).unwrap();
        home.write(&edited);
        assert!(
            !backup(&home.settings(), &home.app())
                .unwrap()
                .restorable_without_force
        );
        assert_eq!(
            restore(&home.settings(), &home.app(), false).unwrap_err(),
            RESTORE_NEEDS_FORCE.get()
        );
        assert_eq!(home.read(), edited);
        restore(&home.settings(), &home.app(), true).unwrap();
        let restored = parse_settings(home.read().as_bytes()).unwrap();
        assert_eq!(restored.get("theme"), Some(&Value::from("dark")));
        assert_eq!(restored.get("model"), Some(&Value::from("opus")));
        assert!(restored.get(STATUS_LINE_KEY).is_none());
    }

    #[test]
    fn claude_setup_restore_keeps_keys_written_after_apply() {
        let home = TempHome::new("keep-env");
        home.write(
            r#"{"model":"opus","statusLine":{"type":"command","command":"my-line","padding":1}}"#,
        );
        home.apply().unwrap();
        let mut doc = parse_settings(home.read().as_bytes()).unwrap();
        doc.insert(
            "env".to_string(),
            serde_json::json!({"ANTHROPIC_BASE_URL": "http://127.0.0.1:3462"}),
        );
        home.write(&String::from_utf8(serialize(&doc)).unwrap());
        assert!(
            backup(&home.settings(), &home.app())
                .unwrap()
                .restorable_without_force
        );
        restore(&home.settings(), &home.app(), false).unwrap();
        let restored = parse_settings(home.read().as_bytes()).unwrap();
        assert_eq!(
            restored.get("env"),
            Some(&serde_json::json!({"ANTHROPIC_BASE_URL": "http://127.0.0.1:3462"}))
        );
        assert_eq!(
            restored.get(STATUS_LINE_KEY),
            Some(&serde_json::json!({"type": "command", "command": "my-line", "padding": 1}))
        );
        assert!(!chain_present(&home.app()));
    }

    #[test]
    fn claude_setup_restore_keeps_a_created_file_that_gained_other_keys() {
        let home = TempHome::new("created-keep");
        home.apply().unwrap();
        let mut doc = parse_settings(home.read().as_bytes()).unwrap();
        doc.insert(
            "env".to_string(),
            serde_json::json!({"ANTHROPIC_MODEL": "a/b"}),
        );
        home.write(&String::from_utf8(serialize(&doc)).unwrap());
        let result = restore(&home.settings(), &home.app(), false).unwrap();
        assert!(!result.removed);
        let restored = parse_settings(home.read().as_bytes()).unwrap();
        assert!(restored.get(STATUS_LINE_KEY).is_none());
        assert_eq!(
            restored.get("env"),
            Some(&serde_json::json!({"ANTHROPIC_MODEL": "a/b"}))
        );
    }

    #[test]
    fn claude_setup_outside_edit_after_apply_becomes_the_new_restore_point() {
        let home = TempHome::new("rebackup");
        home.write(r#"{"model":"opus"}"#);
        home.apply().unwrap();
        home.write(r#"{"model":"haiku"}"#);
        let result = home.apply().unwrap();
        assert!(result.backup_created);
        restore(&home.settings(), &home.app(), false).unwrap();
        assert_eq!(home.read(), r#"{"model":"haiku"}"#);
    }

    #[test]
    fn claude_setup_refuses_comments_symlinks_and_non_object_status_line() {
        let home = TempHome::new("refuse");
        home.write("{ // comment\n}");
        assert!(preview(&home.settings(), COMMAND, None)
            .unwrap_err()
            .contains("标准 JSON"));
        home.write(r#"{"statusLine":"echo hi"}"#);
        assert!(preview(&home.settings(), COMMAND, None)
            .unwrap_err()
            .contains("不是对象"));
        #[cfg(unix)]
        {
            let target = home.root.join("real.json");
            fs::write(&target, "{}").unwrap();
            fs::remove_file(home.settings()).unwrap();
            std::os::unix::fs::symlink(&target, home.settings()).unwrap();
            assert!(preview(&home.settings(), COMMAND, None)
                .unwrap_err()
                .contains("符号链接"));
        }
    }

    #[test]
    fn claude_setup_preview_masks_the_home_directory() {
        let home = TempHome::new("mask");
        let command = format!(
            "'{}/bin/tokenledger' --claude-statusline",
            home.home().display()
        );
        let preview = preview(&home.settings(), &command, Some(&home.home())).unwrap();
        let home_text = home.home().display().to_string();
        assert!(!preview.diff.contains(&home_text), "{}", preview.diff);
        assert!(!preview.settings_path.contains(&home_text));
        assert!(preview.diff.contains("~/bin/tokenledger"));
        assert!(preview.settings_path.starts_with('~'));
    }

    #[test]
    fn claude_setup_chain_never_points_back_at_the_helper() {
        let home = TempHome::new("loop");
        let body = serde_json::to_vec(&serde_json::json!({
            "schemaVersion": 1,
            "statusLine": { "type": "command", "command": COMMAND }
        }))
        .unwrap();
        crate::private_app_data::write_private_app_data_file(&home.app(), CHAIN_FILE, &body)
            .unwrap();
        assert!(chained_command(&home.app()).is_none());
    }

    #[cfg(unix)]
    mod chain {
        use super::super::*;

        const INPUT: &[u8] = br#"{"rate_limits":{}}"#;

        #[test]
        fn claude_chain_passes_stdin_and_returns_stdout_verbatim() {
            let out = run_chained_command(
                "cat; printf ' tail'",
                INPUT,
                CHAIN_TIMEOUT,
                CHAIN_OUTPUT_LIMIT,
            );
            assert_eq!(out, [INPUT, b" tail"].concat());
            assert_eq!(chained_output("printf 'line one\\n'", INPUT), "line one");
        }

        #[test]
        fn claude_chain_failure_keeps_only_its_own_stdout() {
            let out = run_chained_command(
                "printf partial; exit 3",
                INPUT,
                CHAIN_TIMEOUT,
                CHAIN_OUTPUT_LIMIT,
            );
            assert_eq!(out, b"partial");
            assert!(
                run_chained_command("exit 1", INPUT, CHAIN_TIMEOUT, CHAIN_OUTPUT_LIMIT).is_empty()
            );
        }

        #[test]
        fn claude_chain_timeout_is_bounded_and_prints_nothing() {
            let started = Instant::now();
            let out = run_chained_command(
                "printf early; exec sleep 5",
                INPUT,
                Duration::from_millis(300),
                CHAIN_OUTPUT_LIMIT,
            );
            assert!(out.is_empty());
            assert!(started.elapsed() < Duration::from_secs(2));
        }

        #[test]
        fn claude_chain_truncates_long_output() {
            let out = run_chained_command(
                "head -c 20000 /dev/zero | tr '\\000' a",
                INPUT,
                CHAIN_TIMEOUT,
                CHAIN_OUTPUT_LIMIT,
            );
            assert_eq!(out.len(), CHAIN_OUTPUT_LIMIT);
            // A multi-byte character cut at the limit is dropped, not mangled.
            let out = run_chained_command("printf 'aé'", INPUT, CHAIN_TIMEOUT, 2);
            assert_eq!(out, b"a");
        }

        #[test]
        fn claude_chain_does_not_echo_stderr() {
            let out = run_chained_command(
                "echo secret >&2; printf ok",
                INPUT,
                CHAIN_TIMEOUT,
                CHAIN_OUTPUT_LIMIT,
            );
            assert_eq!(out, b"ok");
        }
    }

    #[test]
    fn claude_settings_path_honours_claude_config_dir() {
        let home = PathBuf::from(if cfg!(windows) {
            r"C:\Users\demo"
        } else {
            "/home/demo"
        });
        let custom = if cfg!(windows) {
            r"D:\claude-alt"
        } else {
            "/opt/claude-alt"
        };
        assert_eq!(
            claude_settings_path_from(Some(custom.into()), Some(home.clone())),
            Some(PathBuf::from(custom).join("settings.json"))
        );
        assert_eq!(
            claude_settings_path_from(Some("~/alt".into()), Some(home.clone())),
            Some(home.join("alt").join("settings.json"))
        );
        for ignored in ["", "relative/dir"] {
            assert_eq!(
                claude_settings_path_from(Some(ignored.into()), Some(home.clone())),
                Some(home.join(".claude").join("settings.json"))
            );
        }
        assert_eq!(
            claude_settings_path_from(None, Some(home.clone())),
            Some(home.join(".claude").join("settings.json"))
        );
    }

    #[test]
    fn statusline_command_quotes_the_complete_executable_path() {
        let path = if cfg!(windows) {
            Path::new(r"C:\Program Files\TokenLedger\tokenledger.exe")
        } else {
            Path::new("/Applications/Token Ledger's.app/tokenledger")
        };
        let property = statusline_settings_command(path).expect("encode command property");
        let object: Value = serde_json::from_str(&format!("{{{property}}}"))
            .expect("command property is valid JSON");
        let command = object["command"].as_str().expect("string command");
        assert!(command.contains("--claude-statusline"));
        if cfg!(windows) {
            assert!(command.contains("TokenLedger"));
        } else {
            assert!(command.contains("Token Ledger"));
        }
    }
}
