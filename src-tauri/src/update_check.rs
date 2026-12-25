//! 新版本提示：只比较版本号，不下载、不安装。
//!
//! - 数据来自本仓库在 GitHub 上公开的发布列表（Releases API，不需要登录）。请求只带应用版本号
//!   作为 User-Agent（GitHub 的接口要求有 User-Agent，与价格表在线更新同一写法），不带设备标识、
//!   账户或任何用量；不跟随重定向，只接受 HTTPS。
//! - 默认开启：启动约 90 秒后查一次，之后每小时看一次是否到期，两次请求至少隔 24 小时。成功、
//!   失败都记入上次检查时间，所以断网或被限流时也不会每小时重试。
//! - 关掉开关后一个请求都不发：定时检查与「立即检查」都先看开关。
//! - 失败安静：还没有发布（404）、超时、限流、内容读不懂，界面都不报错，保留上次查到的结果。
//! - 预发布也算新版本（现在的发布都是预发布），结果里标出是不是预发布。
//! - 发布页地址由应用自己用校验过的标签拼出，固定在 [`RELEASE_PAGE_PREFIX`] 之下；接口回包里的
//!   地址不采用。

use std::cmp::Ordering;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::app_paths::AppContext;
use crate::poisoned_lock;

const RELEASES_API_URL: &str =
    "https://api.github.com/repos/Geidorf/TokenLedger-open/releases?per_page=5";
/// 发布页只允许在这个前缀之下。
pub(crate) const RELEASE_PAGE_PREFIX: &str = "https://github.com/Geidorf/TokenLedger-open/";
const STATE_FILE: &str = "update-check-state.json";
const CHECK_INTERVAL_SECONDS: i64 = 24 * 60 * 60;
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(90);
const SCHEDULER_TICK: Duration = Duration::from_secs(60 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
/// 五条发布连同各自的发布说明；超过就不读。
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
const MAX_TAG_CHARS: usize = 64;
/// 后端发给前端的事件：查到的最新版本变了。
pub(crate) const UPDATE_CHECK_EVENT: &str = "update-check-updated";

// ---------------------------------------------------------------------------
// 版本号
// ---------------------------------------------------------------------------

/// 语义化版本的主、次、修订号与预发布段；构建元数据（`+` 之后）不参与比较。
#[derive(Debug, Clone, PartialEq, Eq)]
struct Version {
    core: [u64; 3],
    pre: Vec<PreId>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PreId {
    Number(u64),
    Text(String),
}

impl Version {
    /// 解析 `2.1.0`、`v2.1.0-rc.1`、`2.1.0+build.5`。其余写法一律不认。
    fn parse(tag: &str) -> Option<Self> {
        if tag.is_empty() || tag.len() > MAX_TAG_CHARS {
            return None;
        }
        let text = tag.strip_prefix('v').unwrap_or(tag);
        let text = match text.split_once('+') {
            Some((version, build)) => {
                if !build.split('.').all(valid_identifier) {
                    return None;
                }
                version
            }
            None => text,
        };
        let (core_text, pre_text) = match text.split_once('-') {
            Some((core, pre)) => (core, Some(pre)),
            None => (text, None),
        };
        let mut parts = core_text.split('.');
        let mut core = [0_u64; 3];
        for slot in &mut core {
            *slot = parse_number(parts.next()?)?;
        }
        if parts.next().is_some() {
            return None;
        }
        let pre = match pre_text {
            None => Vec::new(),
            Some(pre) => pre
                .split('.')
                .map(|id| {
                    if !valid_identifier(id) {
                        return None;
                    }
                    Some(match parse_number(id) {
                        Some(number) => PreId::Number(number),
                        None if id.bytes().all(|byte| byte.is_ascii_digit()) => return None,
                        None => PreId::Text(id.to_string()),
                    })
                })
                .collect::<Option<Vec<_>>>()?,
        };
        Some(Self { core, pre })
    }

    fn is_prerelease(&self) -> bool {
        !self.pre.is_empty()
    }
}

fn valid_identifier(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

/// 十进制数字，不带前导零（`0` 本身除外），不溢出。
fn parse_number(text: &str) -> Option<u64> {
    if text.is_empty()
        || !text.bytes().all(|byte| byte.is_ascii_digit())
        || (text.len() > 1 && text.starts_with('0'))
    {
        return None;
    }
    text.parse().ok()
}

impl Ord for Version {
    fn cmp(&self, other: &Self) -> Ordering {
        self.core.cmp(&other.core).then_with(|| {
            match (self.pre.is_empty(), other.pre.is_empty()) {
                (true, true) => Ordering::Equal,
                // 正式版比同号的预发布新。
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => self.pre.cmp(&other.pre),
            }
        })
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for PreId {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Number(a), Self::Number(b)) => a.cmp(b),
            // 数字段比文字段小。
            (Self::Number(_), Self::Text(_)) => Ordering::Less,
            (Self::Text(_), Self::Number(_)) => Ordering::Greater,
            (Self::Text(a), Self::Text(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreId {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// `candidate` 是否比 `current` 新；任何一个读不懂都算不是。
fn is_newer(candidate: &str, current: &str) -> bool {
    match (Version::parse(candidate), Version::parse(current)) {
        (Some(candidate), Some(current)) => candidate > current,
        _ => false,
    }
}

// ---------------------------------------------------------------------------
// 发布页地址
// ---------------------------------------------------------------------------

/// 由校验过的标签拼出发布页地址。标签读不懂时没有地址。
fn release_page_url(tag: &str) -> Option<String> {
    Version::parse(tag)?;
    Some(format!(
        "{RELEASE_PAGE_PREFIX}releases/tag/{}",
        tag.replace('+', "%2B")
    ))
}

/// 存下来的地址再用之前要过这一关：固定前缀，且只含地址里本来就安全的字符。
fn is_allowed_release_url(url: &str) -> bool {
    url.strip_prefix(RELEASE_PAGE_PREFIX).is_some_and(|rest| {
        !rest.is_empty()
            && rest.len() <= 160
            && !rest.contains("..")
            && rest.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'.' | b'-' | b'_' | b'%')
            })
    })
}

// ---------------------------------------------------------------------------
// 本机状态
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct KnownRelease {
    /// 发布的标签，例如 `v2.1.0-rc.1`。
    tag: String,
    url: String,
    prerelease: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct UpdateCheckState {
    #[serde(default = "default_true")]
    enabled: bool,
    #[serde(default)]
    last_checked_at: Option<DateTime<Utc>>,
    /// 最近一次真的读到发布列表的时间。`last_checked_at` 只是「试过了」，用来限频；
    /// 界面说「没有更新的版本」要以这个为准，超时或被限流不算查过。
    #[serde(default)]
    last_succeeded_at: Option<DateTime<Utc>>,
    /// 上次查到的最新发布；不管比不比本机新都记下。
    #[serde(default)]
    latest: Option<KnownRelease>,
}

impl Default for UpdateCheckState {
    fn default() -> Self {
        Self {
            enabled: true,
            last_checked_at: None,
            last_succeeded_at: None,
            latest: None,
        }
    }
}

fn default_true() -> bool {
    true
}

/// 状态文件的读改写都在这把锁里做：检查结束写回时不会盖掉用户刚改的开关。
static STATE_LOCK: Mutex<()> = Mutex::new(());

fn read_state(app_dir: &Path) -> UpdateCheckState {
    let mut state: UpdateCheckState = std::fs::read(app_dir.join(STATE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    // 文件可能被别的程序改过：标签或地址不合规就当没查到过。
    if state.latest.as_ref().is_some_and(|release| {
        Version::parse(&release.tag).is_none() || !is_allowed_release_url(&release.url)
    }) {
        state.latest = None;
    }
    state
}

fn write_state(app_dir: &Path, state: &UpdateCheckState) -> Result<(), String> {
    std::fs::create_dir_all(app_dir).map_err(|error| error.to_string())?;
    let bytes = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
    crate::private_app_data::write_atomic(&app_dir.join(STATE_FILE), &bytes)
        .map_err(|error| error.to_string())
}

/// 给前端的只读结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckStatus {
    pub enabled: bool,
    pub current_version: String,
    /// 上次查到的最新版本号（去掉标签里的 `v`）；没查到过为空。
    pub latest_version: Option<String>,
    pub latest_is_prerelease: bool,
    /// 最新版本比本机新。
    pub update_available: bool,
    /// 只在有新版本时给出，固定在仓库的发布页之下。
    pub release_url: Option<String>,
    pub last_checked_at: Option<String>,
    /// 最近一次读到发布列表的时间；从没读到过为空。
    pub last_succeeded_at: Option<String>,
}

fn status_for(app_dir: &Path, current_version: &str) -> UpdateCheckStatus {
    let state = read_state(app_dir);
    let update_available = state
        .latest
        .as_ref()
        .is_some_and(|release| is_newer(&release.tag, current_version));
    UpdateCheckStatus {
        enabled: state.enabled,
        current_version: current_version.to_string(),
        latest_version: state
            .latest
            .as_ref()
            .map(|release| release.tag.trim_start_matches('v').to_string()),
        latest_is_prerelease: state
            .latest
            .as_ref()
            .is_some_and(|release| release.prerelease),
        update_available,
        release_url: state
            .latest
            .filter(|_| update_available)
            .map(|release| release.url),
        last_checked_at: state.last_checked_at.map(|at| at.to_rfc3339()),
        last_succeeded_at: state.last_succeeded_at.map(|at| at.to_rfc3339()),
    }
}

pub(crate) fn status(app_dir: &Path) -> UpdateCheckStatus {
    status_for(app_dir, env!("CARGO_PKG_VERSION"))
}

pub(crate) fn set_enabled(app_dir: &Path, enabled: bool) -> Result<UpdateCheckStatus, String> {
    let guard = poisoned_lock::lock(&STATE_LOCK);
    let mut state = read_state(app_dir);
    state.enabled = enabled;
    write_state(app_dir, &state)?;
    drop(guard);
    Ok(status(app_dir))
}

// ---------------------------------------------------------------------------
// 联网检查
// ---------------------------------------------------------------------------

/// 发布列表里用到的三个字段；其余（发布说明、作者、附件）不解析。
#[derive(Debug, Deserialize)]
struct ReleaseEntry {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    draft: bool,
}

/// 列表里版本号最大的那条发布。草稿与读不懂的标签跳过。
fn newest_release(body: &[u8]) -> Result<Option<KnownRelease>, String> {
    let entries: Vec<ReleaseEntry> = serde_json::from_slice(body).map_err(|error| {
        msg!(
            "发布列表无法解析：{error}",
            "The release list cannot be parsed: {error}"
        )
    })?;
    let mut newest: Option<(Version, KnownRelease)> = None;
    for entry in entries {
        if entry.draft {
            continue;
        }
        let (Some(version), Some(url)) = (
            Version::parse(&entry.tag_name),
            release_page_url(&entry.tag_name),
        ) else {
            continue;
        };
        if newest.as_ref().is_some_and(|(best, _)| *best >= version) {
            continue;
        }
        let prerelease = entry.prerelease || version.is_prerelease();
        newest = Some((
            version,
            KnownRelease {
                tag: entry.tag_name,
                url,
                prerelease,
            },
        ));
    }
    Ok(newest.map(|(_, release)| release))
}

fn release_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .https_only(true)
        .user_agent(concat!("TokenLedger/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| {
            msg!(
                "创建网络客户端失败：{error}",
                "Could not create a network client: {error}"
            )
        })
}

/// 这次检查做了什么；测试据此分辨「没发请求」与「发了但没新东西」。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CheckOutcome {
    /// 开关关着，或距上次检查不足 24 小时：没有发请求。
    Skipped,
    /// 发了请求，查到的最新发布和之前记的不同。
    Changed,
    /// 发了请求，结果没变（含还没有任何发布）。
    Unchanged,
    /// 发了请求但没成功；保留之前的结果。
    Failed,
}

impl CheckOutcome {
    /// 这次有没有真的发请求。发过就改了界面读到的状态（检查时间、成功时间或版本），要通知界面重读。
    fn attempted(self) -> bool {
        self != Self::Skipped
    }
}

/// 查一次。`force` 只跳过 24 小时的间隔，不跳过开关：开关关着时一个请求都不发。
async fn check_from(
    app_dir: &Path,
    force: bool,
    client: Result<reqwest::Client, String>,
    url: &str,
    now: DateTime<Utc>,
) -> CheckOutcome {
    {
        let _guard = poisoned_lock::lock(&STATE_LOCK);
        let mut state = read_state(app_dir);
        let due = state.last_checked_at.is_none_or(|last| {
            now.signed_duration_since(last).num_seconds() >= CHECK_INTERVAL_SECONDS
        });
        if !state.enabled || !(force || due) {
            return CheckOutcome::Skipped;
        }
        // 先记下「查过了」再发请求：进程中途退出或请求一直失败，也不会在 24 小时内再发。
        state.last_checked_at = Some(now);
        if let Err(error) = write_state(app_dir, &state) {
            log::warn!("update check state was not saved: {error}");
            return CheckOutcome::Skipped;
        }
    }
    let fetched = match client {
        Ok(client) => crate::bounded_http::fetch_bounded_bytes_if_found(
            &client,
            url,
            MAX_RESPONSE_BYTES,
            pick!("发布列表", "The release list"),
        )
        .await
        .and_then(|body| match body {
            // 仓库还没有任何发布。
            None => Ok(None),
            Some(body) => newest_release(&body),
        }),
        Err(error) => Err(error),
    };
    let found = match fetched {
        Ok(found) => found,
        Err(error) => {
            // 只进日志（默认级别下不落盘），界面不报错。
            log::info!("update check did not complete: {error}");
            return CheckOutcome::Failed;
        }
    };
    let _guard = poisoned_lock::lock(&STATE_LOCK);
    let mut state = read_state(app_dir);
    state.last_succeeded_at = Some(now);
    // 列表为空时保留以前查到的：发布被撤回不该让提示来回闪。
    let changed = found.is_some_and(|found| {
        let differs = state.latest.as_ref() != Some(&found);
        if differs {
            state.latest = Some(found);
        }
        differs
    });
    if !changed {
        // 版本没变也要记下「这次读到了」；没记上不影响结论，只是界面的时间旧一点。
        if let Err(error) = write_state(app_dir, &state) {
            log::warn!("update check time was not saved: {error}");
        }
        return CheckOutcome::Unchanged;
    }
    match write_state(app_dir, &state) {
        Ok(()) => CheckOutcome::Changed,
        Err(error) => {
            log::warn!("update check result was not saved: {error}");
            CheckOutcome::Failed
        }
    }
}

async fn check(app_dir: &Path, force: bool) -> CheckOutcome {
    check_from(
        app_dir,
        force,
        release_client(),
        RELEASES_API_URL,
        Utc::now(),
    )
    .await
}

/// 后台定时检查：启动约 90 秒后首查，之后每小时看一次是否到期（24 小时）。
pub fn start_scheduler(app: Arc<AppContext>, handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_DELAY).await;
        loop {
            // 只要真发过请求就通知界面：结果没变或没查成，「上次检查」的时间与说明也变了，
            // 一直开着的设置页不该停在旧状态。
            if check(app.app_data_dir(), false).await.attempted() {
                crate::app_events::emit_app_event(&handle, UPDATE_CHECK_EVENT);
            }
            tokio::time::sleep(SCHEDULER_TICK).await;
        }
    });
}

// ---------------------------------------------------------------------------
// 打开发布页
// ---------------------------------------------------------------------------

/// 用系统默认浏览器打开一个地址。地址只可能是 [`status`] 给出的发布页，调用前已校验。
fn open_in_browser(url: &str) -> Result<(), String> {
    let mut command = if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("rundll32.exe");
        command.args(["url.dll,FileProtocolHandler", url]);
        command
    } else if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.arg(url);
        command
    } else {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url);
        command
    };
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|mut child| {
            // 收掉子进程，免得它在本进程退出前一直是僵尸进程。
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        })
        .map_err(|error| {
            msg!(
                "没能打开浏览器：{error}",
                "Could not open the browser: {error}"
            )
        })
}

// ---------------------------------------------------------------------------
// 命令
// ---------------------------------------------------------------------------

/// 当前版本、上次查到的最新版本、发布页地址与上次检查时间。只读本机状态，不联网。
#[tauri::command]
pub fn get_update_check_status(
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<UpdateCheckStatus, String> {
    Ok(status(state.inner().app_data_dir()))
}

#[tauri::command]
pub fn set_update_check_enabled(
    state: tauri::State<'_, Arc<AppContext>>,
    enabled: bool,
) -> Result<UpdateCheckStatus, String> {
    set_enabled(state.inner().app_data_dir(), enabled)
}

/// 设置页的「立即检查」：不等 24 小时，但开关关着时照样不发请求。
#[tauri::command]
pub async fn check_app_update_now(
    state: tauri::State<'_, Arc<AppContext>>,
    app_handle: tauri::AppHandle,
) -> Result<UpdateCheckStatus, String> {
    let app = state.inner().clone();
    // 主窗口的提示与其它开着的窗口靠这条事件跟上；见 [`start_scheduler`]。
    if check(app.app_data_dir(), true).await.attempted() {
        crate::app_events::emit_app_event(&app_handle, UPDATE_CHECK_EVENT);
    }
    Ok(status(app.app_data_dir()))
}

/// 在系统浏览器里打开新版本的发布页。不收参数：地址取本机记下并校验过的那一个。
#[tauri::command]
pub fn open_update_release_page(state: tauri::State<'_, Arc<AppContext>>) -> Result<(), String> {
    let url = status(state.inner().app_data_dir())
        .release_url
        .ok_or_else(|| {
            msg!(
                "没有可打开的新版本发布页",
                "There is no new release page to open"
            )
        })?;
    open_in_browser(&url)
}

#[cfg(test)]
#[path = "update_check_tests.rs"]
mod tests;
