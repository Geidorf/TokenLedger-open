//! Usage the peer shares on the WebDAV folder (contract `peer-sync-v1` §6).
//!
//! Each computer running the peer puts a file per day beside the backup:
//! `<folder>/usage/<computer id>-<YYYY-MM-DD><ext>`, sealed with the sync
//! passphrase, holding the gzipped JSON of that day's calls. TokenLedger
//! only reads them, and only for the computers the user picked: a computer
//! that also runs TokenLedger already counts its calls itself.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::{fs, io};

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use super::backup;
use super::backup::Opener;
use super::dav::{DavClient, FOLDER};
use crate::app_events::emit_app_event;
use crate::app_paths::AppContext;
use crate::peer_wire::{
    resolve_config_dir, DAV_USAGE_FOLDER, LOCAL_COMPUTER_FILE, SHARED_USAGE_CACHE, USAGE_FILE_EXT,
};
use crate::usage::peer_shared;
use crate::usage::peer_shared::{parse_call, SharedCall, SharedComputer, SharedMeta};
use crate::{cache, db, poisoned_lock};

/// The peer keeps this many days on the server.
pub const SHARED_DAYS: i64 = 90;
/// A sealed day of one computer; far larger is not one.
const MAX_DAY_BYTES: usize = 64 * 1024 * 1024;
/// Its unpacked JSON.
const MAX_PLAIN_BYTES: u64 = 256 * 1024 * 1024;
const MAX_COMPUTERS: usize = 64;

/// A computer that shares usage on the server.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteComputer {
    pub id: String,
    /// Its host name as the peer wrote it in its newest day.
    pub name: String,
    pub days: usize,
    pub latest: String,
    pub enabled: bool,
}

/// `(computer id, day)` of a shared day's file name.
pub fn parse_name(name: &str) -> Option<(String, NaiveDate)> {
    let stem = name.strip_suffix(USAGE_FILE_EXT)?;
    if stem.len() < 12 || !stem.is_char_boundary(stem.len() - 11) {
        return None;
    }
    let (id, rest) = stem.split_at(stem.len() - 11);
    let day = rest.strip_prefix('-')?;
    let day = NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    Some((id.to_ascii_lowercase(), day))
}

/// The peer's id for this computer, whose own usage TokenLedger reads from
/// its local file and must not count twice.
pub fn local_computer_in(custom_dir: Option<&str>) -> Option<String> {
    #[derive(Deserialize)]
    struct Local {
        id: String,
    }
    let path = resolve_config_dir(custom_dir)?.join(LOCAL_COMPUTER_FILE);
    let local: Local = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    Some(local.id.trim().to_ascii_lowercase()).filter(|id| !id.is_empty())
}

pub fn local_computer() -> Option<String> {
    local_computer_in(None)
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct SharedDay {
    computer: String,
    name: String,
    calls: Vec<serde_json::Value>,
}

/// A day's name and counted calls, from its unsealed bytes.
pub fn parse_day(computer: &str, packed: &[u8]) -> Result<(String, Vec<SharedCall>), String> {
    let broken = || {
        msg!(
            "外部网关共享的用量文件无法识别。",
            "The external gateway’s shared usage file is not recognized."
        )
    };
    let mut plain = Vec::new();
    flate2::read::GzDecoder::new(packed)
        .take(MAX_PLAIN_BYTES + 1)
        .read_to_end(&mut plain)
        .map_err(|_| broken())?;
    if plain.len() as u64 > MAX_PLAIN_BYTES {
        return Err(msg!(
            "外部网关共享的用量文件过大。",
            "The external gateway’s shared usage file is too large."
        ));
    }
    parse_plain_day(computer, &plain)
}

fn parse_plain_day(computer: &str, plain: &[u8]) -> Result<(String, Vec<SharedCall>), String> {
    let broken = || {
        msg!(
            "外部网关共享的用量文件无法识别。",
            "The external gateway’s shared usage file is not recognized."
        )
    };
    let day: SharedDay = serde_json::from_slice(plain).map_err(|_| broken())?;
    if !day.computer.is_empty() && !day.computer.eq_ignore_ascii_case(computer) {
        return Err(broken());
    }
    let calls = day
        .calls
        .iter()
        .filter_map(|value| parse_call(computer, value))
        .collect();
    Ok((day.name.trim().chars().take(128).collect(), calls))
}

/// Shared days on the server, by computer, newest last; this computer's own
/// and days past the peer's window left out.
fn group(files: Vec<(String, String)>, local: Option<&str>, today: NaiveDate) -> Days {
    let oldest = today - chrono::Duration::days(SHARED_DAYS);
    let newest = today + chrono::Duration::days(1);
    let mut days: Days = BTreeMap::new();
    for (name, _) in files {
        let Some((id, day)) = parse_name(&name) else {
            continue;
        };
        // A day past tomorrow (any time zone) cannot be real; a server that
        // lists them would otherwise make each pull fetch without bound.
        if Some(id.as_str()) == local || day < oldest || day > newest {
            continue;
        }
        days.entry(id).or_default().push((day, name));
    }
    for list in days.values_mut() {
        list.sort();
        list.dedup_by_key(|(day, _)| *day);
    }
    while days.len() > MAX_COMPUTERS {
        days.pop_last();
    }
    days
}

type Days = BTreeMap<String, Vec<(NaiveDate, String)>>;

type CachedDays = BTreeMap<String, BTreeMap<NaiveDate, PathBuf>>;

fn cache_error(error: io::Error) -> String {
    msg!(
        "读取外部网关本机共享用量失败（{}）。",
        "Could not read the usage shared by the external gateway on this computer ({}).",
        error.kind()
    )
}

fn cached_days(
    root: &Path,
    local: Option<&str>,
    today: NaiveDate,
) -> Result<Option<CachedDays>, String> {
    let dirs = match fs::read_dir(root) {
        Ok(dirs) => dirs,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(cache_error(error)),
    };
    let oldest = today - chrono::Duration::days(SHARED_DAYS);
    let newest = today + chrono::Duration::days(1);
    let mut days = BTreeMap::new();
    for dir in dirs {
        let dir = dir.map_err(cache_error)?;
        let Some(id) = dir.file_name().into_string().ok().filter(|id| {
            !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_hexdigit())
        }) else {
            continue;
        };
        let id = id.to_ascii_lowercase();
        if Some(id.as_str()) == local || !dir.file_type().map_err(cache_error)?.is_dir() {
            continue;
        }
        let mut files = BTreeMap::new();
        for file in fs::read_dir(dir.path()).map_err(cache_error)? {
            let file = file.map_err(cache_error)?;
            let name = file.file_name();
            let Some(day) = name
                .to_str()
                .and_then(|n| n.strip_suffix(".json"))
                .and_then(|day| NaiveDate::parse_from_str(day, "%Y-%m-%d").ok())
            else {
                continue;
            };
            if day >= oldest && day <= newest && file.file_type().map_err(cache_error)?.is_file() {
                files.insert(day, file.path());
            }
        }
        if !files.is_empty() {
            days.insert(id, files);
            if days.len() > MAX_COMPUTERS {
                days.pop_last();
            }
        }
    }
    Ok(Some(days))
}

fn read_cached_day(id: &str, path: &Path) -> Result<(String, Vec<SharedCall>), String> {
    let mut plain = Vec::new();
    File::open(path)
        .map_err(cache_error)?
        .take(MAX_PLAIN_BYTES + 1)
        .read_to_end(&mut plain)
        .map_err(cache_error)?;
    if plain.len() as u64 > MAX_PLAIN_BYTES {
        return Err(msg!(
            "外部网关共享的用量文件过大。",
            "The external gateway’s shared usage file is too large."
        ));
    }
    parse_plain_day(id, &plain)
}

fn local_days_in(custom_dir: Option<&str>) -> Result<Option<CachedDays>, String> {
    let Some(dir) = resolve_config_dir(custom_dir) else {
        return Ok(None);
    };
    cached_days(
        &dir.join(SHARED_USAGE_CACHE),
        local_computer_in(custom_dir).as_deref(),
        chrono::Local::now().date_naive(),
    )
}

pub fn cached_computers_in(
    custom_dir: Option<&str>,
    selected: &[String],
) -> Result<Option<Vec<RemoteComputer>>, String> {
    let Some(days) = local_days_in(custom_dir)? else {
        return Ok(None);
    };
    days.iter()
        .filter_map(|(id, files)| {
            let (day, path) = files.last_key_value()?;
            Some(read_cached_day(id, path).map(|(name, _)| RemoteComputer {
                id: id.clone(),
                name,
                days: files.len(),
                latest: day.to_string(),
                enabled: selected.contains(id),
            }))
        })
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

/// 一次「可能没有缓存」的拉取结果：调用记录 + 计算机目录。
///
/// 单独立别名而不是到处写 `Option<(Vec<_>, Vec<_>)>`：这两层包装是同一个语义
/// （`None` = 本机没有缓存目录，`Some` = 目录存在但里面可能为空），写开之后
/// 读签名的人要在括号里找语义。
pub type CachedPull = Option<(Vec<SharedCall>, Vec<SharedComputer>)>;

pub fn cached_computers(selected: &[String]) -> Result<Option<Vec<RemoteComputer>>, String> {
    cached_computers_in(None, selected)
}

pub fn pull_cached_in(custom_dir: Option<&str>, selected: &[String]) -> Result<CachedPull, String> {
    let Some(days) = local_days_in(custom_dir)? else {
        return Ok(None);
    };
    pull_cached_days(&days, selected).map(Some)
}

pub fn pull_cached(selected: &[String]) -> Result<CachedPull, String> {
    pull_cached_in(None, selected)
}

fn pull_cached_days(
    days: &CachedDays,
    selected: &[String],
) -> Result<(Vec<SharedCall>, Vec<SharedComputer>), String> {
    let mut calls = Vec::new();
    let mut computers = Vec::new();
    for id in selected {
        let Some(files) = days.get(id) else { continue };
        let mut computer = SharedComputer {
            id: id.clone(),
            ..SharedComputer::default()
        };
        for path in files.values() {
            let (name, day_calls) = read_cached_day(id, path)?;
            if !name.is_empty() {
                computer.name = name;
            }
            computer.days += 1;
            computer.calls += day_calls.len();
            calls.extend(day_calls);
        }
        computers.push(computer);
    }
    Ok((calls, computers))
}

pub struct SharedSource {
    client: DavClient,
    /// Shared by every read of this source, so each salt's key is derived once.
    opener: std::sync::Arc<std::sync::Mutex<Opener>>,
}

impl SharedSource {
    pub fn new(client: DavClient, passphrase: String) -> Self {
        Self {
            client,
            opener: std::sync::Arc::new(std::sync::Mutex::new(Opener::new(&passphrase))),
        }
    }

    async fn days(&self) -> Result<Days, String> {
        let files = self.client.list(&[FOLDER, DAV_USAGE_FOLDER]).await?;
        Ok(group(
            files,
            local_computer().as_deref(),
            chrono::Local::now().date_naive(),
        ))
    }

    async fn fetch(&self, name: &str) -> Result<Vec<u8>, String> {
        self.client
            .get_file(&[FOLDER, DAV_USAGE_FOLDER, name], MAX_DAY_BYTES)
            .await?
            .ok_or_else(|| {
                msg!(
                    "共享用量文件在读取时被删除了，请重试。",
                    "The shared usage file was deleted while it was being read. Try again."
                )
            })
    }

    /// Opens and reads fetched days off the async runtime: the key is
    /// derived once per salt, but even once is 600000 rounds.
    async fn open_all(&self, fetched: Vec<(String, Vec<u8>)>) -> Result<Vec<DayRead>, String> {
        let opener = self.opener.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut opener = poisoned_lock::lock(&opener);
            fetched
                .into_iter()
                .map(|(computer, sealed)| {
                    let packed = opener
                        .open(&sealed, backup::DATA_FORMAT)
                        .map_err(|error| error.message().to_string())?;
                    let (name, calls) = parse_day(&computer, &packed)?;
                    Ok(DayRead {
                        computer,
                        name,
                        calls,
                    })
                })
                .collect()
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The computers sharing usage, `selected` marked enabled.
    pub async fn computers(&self, selected: &[String]) -> Result<Vec<RemoteComputer>, String> {
        let days = self.days().await?;
        let mut fetched = Vec::new();
        for (id, list) in &days {
            if let Some((_, name)) = list.last() {
                fetched.push((id.clone(), self.fetch(name).await?));
            }
        }
        let names: BTreeMap<String, String> = self
            .open_all(fetched)
            .await?
            .into_iter()
            .map(|day| (day.computer, day.name))
            .collect();
        Ok(days
            .iter()
            .map(|(id, list)| RemoteComputer {
                id: id.clone(),
                name: names.get(id).cloned().unwrap_or_default(),
                days: list.len(),
                latest: list
                    .last()
                    .map(|(day, _)| day.to_string())
                    .unwrap_or_default(),
                enabled: selected.iter().any(|picked| picked == id),
            })
            .collect())
    }

    /// Every shared call of the `selected` computers still on the server,
    /// one sealed day in memory at a time.
    pub async fn pull(
        &self,
        selected: &[String],
    ) -> Result<(Vec<SharedCall>, Vec<SharedComputer>), String> {
        let days = self.days().await?;
        let mut computers = Vec::new();
        let mut calls = Vec::new();
        for id in selected {
            let Some(list) = days.get(id) else {
                continue;
            };
            let mut computer = SharedComputer {
                id: id.clone(),
                ..SharedComputer::default()
            };
            for (_, name) in list {
                let fetched = vec![(id.clone(), self.fetch(name).await?)];
                for day in self.open_all(fetched).await? {
                    // Days come oldest first: the newest name wins.
                    if !day.name.is_empty() {
                        computer.name = day.name;
                    }
                    computer.days += 1;
                    computer.calls += day.calls.len();
                    calls.extend(day.calls);
                }
            }
            computers.push(computer);
        }
        Ok((calls, computers))
    }
}

struct DayRead {
    computer: String,
    name: String,
    calls: Vec<SharedCall>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedListing {
    pub computers: Vec<RemoteComputer>,
    pub last: Option<SharedMeta>,
}

/// The computers sharing usage on the server, and what the last pull kept.
#[tauri::command]
pub async fn peer_sync_shared_list(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<SharedListing, String> {
    super::ensure_main(&window)?;
    let app = state.inner().clone();
    let selected = super::shared_selection(app.app_data_dir());
    let local_selection = selected.clone();
    let cached = tauri::async_runtime::spawn_blocking(move || cached_computers(&local_selection))
        .await
        .map_err(|error| error.to_string())??;
    let computers = match cached {
        Some(computers) => computers,
        None => {
            super::shared_source(app.app_data_dir(), &super::secrets())?
                .computers(&selected)
                .await?
        }
    };
    Ok(SharedListing {
        computers,
        last: peer_shared::read_meta(&app.db_path()),
    })
}

/// Counts the picked computers' shared usage (and only theirs) from now on:
/// remembers the choice, brings their days down and replaces what was kept.
#[tauri::command]
pub async fn peer_sync_shared_pull(
    window: tauri::WebviewWindow,
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
    ids: Vec<String>,
) -> Result<SharedMeta, String> {
    super::ensure_main(&window)?;
    let app = state.inner().clone();
    let picked = super::save_shared_selection(app.app_data_dir(), &ids)?;
    let db_path = app.db_path();
    if picked.is_empty() {
        peer_shared::clear(&db_path)?;
        cache::invalidate_all(&db_path);
        emit_app_event(&app_handle, "stats-updated");
        return Ok(SharedMeta::default());
    }
    let local_selection = picked.clone();
    let cached = tauri::async_runtime::spawn_blocking(move || pull_cached(&local_selection))
        .await
        .map_err(|error| error.to_string())??;
    let (calls, computers) = match cached {
        Some(data) => data,
        None => {
            super::shared_source(app.app_data_dir(), &super::secrets())?
                .pull(&picked)
                .await?
        }
    };
    let meta = tauri::async_runtime::spawn_blocking(move || {
        db::init_db(&db_path).map_err(|error| error.to_string())?;
        let meta = peer_shared::write_store(&db_path, &calls, computers)?;
        cache::invalidate_all(&db_path);
        Ok::<_, String>(meta)
    })
    .await
    .map_err(|error| format!("peer_sync_shared_pull task panicked: {error}"))??;
    emit_app_event(&app_handle, "stats-updated");
    Ok(meta)
}

/// Stops counting other computers' shared usage and forgets the choice.
#[tauri::command]
pub async fn peer_sync_shared_clear(
    window: tauri::WebviewWindow,
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppContext>>,
) -> Result<(), String> {
    super::ensure_main(&window)?;
    let app = state.inner().clone();
    super::save_shared_selection(app.app_data_dir(), &[])?;
    tauri::async_runtime::spawn_blocking(move || {
        let db_path = app.db_path();
        peer_shared::clear(&db_path)?;
        cache::invalidate_all(&db_path);
        crate::usage::refresh_query_snapshot(&app);
        Ok::<(), String>(())
    })
    .await
    .map_err(|error| error.to_string())??;
    emit_app_event(&app_handle, "stats-updated");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn local_cache_keeps_selected_recent_remote_usage() {
        let root = std::env::temp_dir().join(format!(
            "tokenledger-shared-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let today = NaiveDate::from_ymd_opt(2026, 11, 18).unwrap();
        assert!(cached_days(&root, Some("aa"), today).unwrap().is_none());
        for id in ["aa", "bb", "cc"] {
            let dir = root.join(id);
            fs::create_dir_all(&dir).unwrap();
            let day = serde_json::json!({
                "computer": id, "name": "other", "day": "2026-11-18", "calls": [
                    {"t": "2026-11-18T10:12:00+08:00", "model": "sample", "in": 20, "out": 5}
                ]
            });
            fs::write(dir.join("2026-11-18.json"), day.to_string()).unwrap();
            fs::write(dir.join("2026-07-01.json"), "expired").unwrap();
        }
        let days = cached_days(&root, Some("aa"), today).unwrap().unwrap();
        assert_eq!(
            days.keys().map(String::as_str).collect::<Vec<_>>(),
            ["bb", "cc"]
        );
        let (calls, computers) = pull_cached_days(&days, &["bb".into()]).unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].computer, "bb");
        assert_eq!(calls[0].source_hour, "2026-11-18 10:00:00");
        assert_eq!(computers[0].days, 1);
        fs::remove_dir_all(root).unwrap();
    }

    fn gzip(text: &str) -> Vec<u8> {
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(text.as_bytes()).unwrap();
        encoder.finish().unwrap()
    }

    #[test]
    fn names_carry_computer_and_day() {
        let name = format!("0a1B2c3d4e5f6a7b-2026-10-21{USAGE_FILE_EXT}");
        assert_eq!(
            parse_name(&name),
            Some((
                "0a1b2c3d4e5f6a7b".to_string(),
                NaiveDate::from_ymd_opt(2026, 10, 21).unwrap()
            ))
        );
        for bad in [
            format!("-2026-10-21{USAGE_FILE_EXT}"),
            format!("zz-2026-10-21{USAGE_FILE_EXT}"),
            format!("ab-2026-13-01{USAGE_FILE_EXT}"),
            "ab-2026-10-21.json".to_string(),
            format!("ab/cd-2026-10-21{USAGE_FILE_EXT}"),
            format!("é-2026-10-21{USAGE_FILE_EXT}"),
        ] {
            assert_eq!(parse_name(&bad), None, "{bad}");
        }
    }

    #[test]
    fn grouping_leaves_out_this_computer_old_and_future_days() {
        let today = NaiveDate::from_ymd_opt(2026, 10, 23).unwrap();
        let file = |id: &str, day: &str| (format!("{id}-{day}{USAGE_FILE_EXT}"), String::new());
        let days = group(
            vec![
                file("aa", "2026-10-22"),
                file("aa", "2026-10-20"),
                file("aa", "2026-10-24"),
                file("aa", "2026-10-25"),
                file("aa", "2099-01-01"),
                file("bb", "2026-10-22"),
                file("cc", "2026-01-01"),
                ("notes.txt".to_string(), String::new()),
            ],
            Some("bb"),
            today,
        );
        assert_eq!(days.keys().collect::<Vec<_>>(), ["aa"]);
        let aa: Vec<String> = days["aa"].iter().map(|(day, _)| day.to_string()).collect();
        assert_eq!(aa, ["2026-10-20", "2026-10-22", "2026-10-24"]);
    }

    #[test]
    fn a_day_keeps_counted_calls_only() {
        let day = serde_json::json!({
            "computer": "aa",
            "name": "studio",
            "day": "2026-10-22",
            "calls": [
                {"t": "2026-10-22T01:02:03Z", "agent": "claude", "provider": "p", "model": "m",
                 "in": 10, "out": 5, "ms": 1200, "status": 200, "source": "gateway"},
                {"t": "2026-10-22T01:02:04Z", "provider": "", "status": 429, "in": 3},
                {"t": "2026-10-22T01:02:05Z", "provider": "p", "rejected": true, "in": 3},
                {"t": "2026-10-22T01:02:06Z", "provider": "p", "in": 0, "out": 0},
                {"t": "not a time", "provider": "p", "in": 1},
                {"t": "2026-10-22T01:02:07Z", "provider": "p", "in": -1, "out": 4},
                "junk"
            ]
        });
        let (name, calls) = parse_day("aa", &gzip(&day.to_string())).unwrap();
        assert_eq!(name, "studio");
        assert_eq!(calls.len(), 1);
        let call = &calls[0];
        assert_eq!(call.computer, "aa");
        assert_eq!((call.input, call.out, call.ms), (10, 5, 1200));
        assert_eq!(call.t, "2026-10-22T01:02:03+00:00");
        assert_eq!(call.key.len(), 16);
    }

    #[test]
    fn a_day_of_another_computer_or_not_gzip_is_refused() {
        let day = serde_json::json!({"computer": "bb", "calls": []}).to_string();
        assert!(parse_day("aa", &gzip(&day)).is_err());
        assert!(parse_day("aa", day.as_bytes()).is_err());
    }

    /// A WebDAV server holding `files` in the peer's usage folder, until
    /// the test ends.
    fn serve(files: Vec<(String, Vec<u8>)>) -> u16 {
        use std::io::{BufRead, BufReader};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let folder = format!("/dav/{FOLDER}/{DAV_USAGE_FOLDER}/");
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 2 {
                    line.clear();
                }
                let mut parts = first.split_whitespace();
                let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
                let (status, body) = if method == "PROPFIND" && path == folder {
                    let mut xml = format!(
                        "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>{folder}</d:href></d:response>"
                    );
                    for (name, _) in &files {
                        xml.push_str(&format!(
                            "<d:response><d:href>http://127.0.0.1:{port}{folder}{name}</d:href><d:propstat><d:prop><d:getetag>\"e\"</d:getetag></d:prop></d:propstat></d:response>"
                        ));
                    }
                    xml.push_str("</d:multistatus>");
                    ("207 Multi-Status", xml.into_bytes())
                } else if let Some((_, body)) = files
                    .iter()
                    .find(|(name, _)| method == "GET" && path == format!("{folder}{name}"))
                {
                    ("200 OK", body.clone())
                } else {
                    ("404 Not Found", Vec::new())
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
            }
        });
        port
    }

    #[test]
    fn lists_computers_and_pulls_only_the_picked_ones() {
        let today = chrono::Local::now().date_naive();
        let day = |offset: i64| (today - chrono::Duration::days(offset)).to_string();
        let sealed_day = |computer: &str, name: &str, input: i64| {
            let plain = serde_json::json!({
                "computer": computer, "name": name,
                "calls": [{"t": "2026-10-22T01:02:03Z", "provider": "p", "model": "m", "in": input}]
            });
            backup::seal(
                &gzip(&plain.to_string()),
                "pass",
                backup::DATA_FORMAT,
                100_000,
            )
            .unwrap()
        };
        let files = vec![
            (
                format!("aa-{}{USAGE_FILE_EXT}", day(2)),
                sealed_day("aa", "old-name", 1),
            ),
            (
                format!("aa-{}{USAGE_FILE_EXT}", day(1)),
                sealed_day("aa", "studio", 2),
            ),
            (
                format!("bb-{}{USAGE_FILE_EXT}", day(1)),
                sealed_day("bb", "laptop", 3),
            ),
            ("readme.txt".to_string(), b"hi".to_vec()),
        ];
        let port = serve(files);
        let client = DavClient::new(&format!("http://127.0.0.1:{port}/dav"), "", "").unwrap();
        let source = SharedSource::new(client, "pass".to_string());

        let computers =
            tauri::async_runtime::block_on(source.computers(&["bb".to_string()])).unwrap();
        assert_eq!(computers.len(), 2);
        assert_eq!(
            (
                computers[0].id.as_str(),
                computers[0].name.as_str(),
                computers[0].days
            ),
            ("aa", "studio", 2)
        );
        assert_eq!(computers[0].latest, day(1));
        assert!(!computers[0].enabled && computers[1].enabled);

        let (calls, pulled) =
            tauri::async_runtime::block_on(source.pull(&["aa".to_string()])).unwrap();
        assert_eq!(
            calls.iter().map(|call| call.input).collect::<Vec<_>>(),
            [1, 2]
        );
        assert!(calls.iter().all(|call| call.computer == "aa"));
        assert_eq!(
            pulled,
            vec![SharedComputer {
                id: "aa".into(),
                name: "studio".into(),
                days: 2,
                calls: 2
            }]
        );

        let wrong = SharedSource::new(
            DavClient::new(&format!("http://127.0.0.1:{port}/dav"), "", "").unwrap(),
            "nope".to_string(),
        );
        assert!(tauri::async_runtime::block_on(wrong.pull(&["aa".to_string()])).is_err());
    }

    #[test]
    fn the_opener_reads_many_days_under_one_salt() {
        let first = backup::seal(b"one", "pass", backup::DATA_FORMAT, 100_000).unwrap();
        let second = backup::seal(b"two", "pass", backup::DATA_FORMAT, 100_000).unwrap();
        let mut opener = Opener::new("pass");
        assert_eq!(opener.open(&first, backup::DATA_FORMAT).unwrap(), b"one");
        assert_eq!(opener.open(&second, backup::DATA_FORMAT).unwrap(), b"two");
        assert_eq!(
            Opener::new("wrong").open(&first, backup::DATA_FORMAT),
            Err(backup::OpenError::Passphrase)
        );
        assert_eq!(
            opener.open(&first, backup::BACKUP_FORMAT),
            Err(backup::OpenError::NotSealed)
        );
    }

    #[test]
    fn the_opener_stops_deriving_past_its_budget() {
        // `seal` picks a fresh salt each time: two files, two keys.
        let first = backup::seal(b"one", "pass", backup::DATA_FORMAT, 100_000).unwrap();
        let second = backup::seal(b"two", "pass", backup::DATA_FORMAT, 100_000).unwrap();
        let mut opener = Opener::with_rounds("pass", 150_000);
        assert_eq!(opener.open(&first, backup::DATA_FORMAT).unwrap(), b"one");
        assert_eq!(
            opener.open(&second, backup::DATA_FORMAT),
            Err(backup::OpenError::TooManyKeys)
        );
        // A key already derived costs nothing more.
        assert_eq!(opener.open(&first, backup::DATA_FORMAT).unwrap(), b"one");
    }

    #[test]
    fn iteration_counts_past_the_cap_are_refused_before_deriving() {
        let sealed = backup::seal(b"x", "pass", backup::DATA_FORMAT, 100_000).unwrap();
        let mut value: serde_json::Value = serde_json::from_slice(&sealed).unwrap();
        value["iterations"] = serde_json::json!(backup::MAX_ITERATIONS + 1);
        let heavy = serde_json::to_vec(&value).unwrap();
        let mut opener = Opener::with_rounds("pass", u64::MAX);
        assert_eq!(
            opener.open(&heavy, backup::DATA_FORMAT),
            Err(backup::OpenError::Corrupt)
        );
    }
}
