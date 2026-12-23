//! 云会话与云配置的**存储层**：门禁状态、钥匙串里的会话、配置文件读写。
//!
//! 协调器（登录代次、刷新互斥、退出 drain）在 `coordinator.rs`，
//! 这里只负责「东西放在哪、怎么原子地读回来」：
//!
//! - **门禁状态与钥匙串失败纪元**是两份文件，前者是布尔开关、后者是「哪一代被判定失败」，
//!   合在一起才能区分「用户主动退出」与「钥匙串读不出来」；
//! - **会话只进系统钥匙串**，配置文件里只留可公开的部分（origin、邮箱、能力标记）；
//! - 读配置的三条路径（登录态、退出、状态检查）**刻意分开**：退出与状态检查必须在
//!   「会话已坏」时仍然读得出来，否则用户会卡在退不出去的状态。

use std::fs;
use std::fs::OpenOptions;
use std::sync::atomic::Ordering;

use chrono::Utc;
use reqwest::Url;
use rusqlite::Connection;
use serde_json::Value;

use crate::app_paths::AppContext;
use crate::cloud_session::{
    cloud_session_coordinator, fail_closed_cloud_session_after_load_error, CloudConfig,
    CloudSession, CloudSessionCoordinator, CloudSessionGateRecord, CloudSessionGateState,
    CloudSessionGateStatus, CloudSessionKeyringFailureRecord, CLOUD_CONFIG_FILE,
    CLOUD_SESSION_GATE_FILE, CLOUD_SESSION_GATE_LEASE_MILLIS, CLOUD_SESSION_GATE_LOCK_FILE,
    CLOUD_SESSION_GATE_LOCK_TIMEOUT_MILLIS, CLOUD_SESSION_GATE_NONCE_COUNTER,
    CLOUD_SESSION_GATE_SCHEMA_VERSION, CLOUD_SESSION_KEYRING_FAILURE_FILE,
    CLOUD_SESSION_KEYRING_FAILURE_SCHEMA_VERSION, DEFAULT_CLOUD_CONFIG_JSON, KEYRING_SERVICE,
    KEYRING_SESSION_USER, LEGACY_SUPABASE_REFS, MAX_CLOUD_SESSION_GATE_BYTES,
    MAX_CLOUD_SESSION_KEYRING_FAILURE_BYTES,
};

/// 钥匙串三操作的签名别名（带生命周期，避免 `dyn` 默认的 `'static`）。
pub(super) type LoadSecureSession<'a> = dyn FnMut() -> Result<Option<CloudSession>, String> + 'a;
type SaveSecureSession<'a> = dyn FnMut(&CloudSession) -> Result<(), String> + 'a;
pub(super) type ClearSecureSession<'a> = dyn FnMut() -> Result<(), String> + 'a;
pub(super) fn cloud_session_gate_now() -> i64 {
    Utc::now().timestamp_millis()
}

pub(super) fn new_cloud_session_gate_nonce() -> u128 {
    use sha2::{Digest, Sha256};

    let counter = CLOUD_SESSION_GATE_NONCE_COUNTER
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(std::process::id().to_be_bytes());
    hasher.update(counter.to_be_bytes());
    hasher.update(timestamp.to_be_bytes());
    hasher.update(format!("{:?}", std::thread::current().id()).as_bytes());
    let digest = hasher.finalize();
    let mut nonce = [0_u8; 16];
    nonce.copy_from_slice(&digest[..16]);
    u128::from_be_bytes(nonce).max(1)
}

fn parse_cloud_session_gate_nonce(value: &str) -> Option<u128> {
    (value.len() == 32)
        .then(|| u128::from_str_radix(value, 16).ok())
        .flatten()
        .filter(|nonce| *nonce != 0)
}

pub(super) fn load_cloud_session_gate_state(
    app: &AppContext,
) -> Result<CloudSessionGateState, String> {
    let bytes = match crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_GATE_FILE,
        MAX_CLOUD_SESSION_GATE_BYTES,
    )? {
        None => return Ok(CloudSessionGateState::Ready { epoch: 0 }),
        Some(bytes) => bytes,
    };

    // Existing installations used these exact marker values. A legacy blocked
    // marker has no live owner and is therefore recoverable only through an
    // explicit sign-in/sign-out takeover; normal session reads remain blocked.
    if bytes.as_slice() == b"ready" {
        return Ok(CloudSessionGateState::Ready { epoch: 0 });
    }
    if bytes.as_slice() == b"blocked" {
        return Ok(CloudSessionGateState::Blocked {
            epoch: 0,
            owner_nonce: None,
            blocked_at: None,
            lease_expires_at: None,
        });
    }

    let record = serde_json::from_slice::<CloudSessionGateRecord>(&bytes)
        .map_err(|_| "Unable to read cloud session safety state.".to_string())?;
    if record.schema_version != CLOUD_SESSION_GATE_SCHEMA_VERSION {
        return Err("Unable to read cloud session safety state.".to_string());
    }
    match record.status {
        CloudSessionGateStatus::Ready
            if record.owner_nonce.is_none()
                && record.blocked_at.is_none()
                && record.lease_expires_at.is_none() =>
        {
            Ok(CloudSessionGateState::Ready {
                epoch: record.epoch,
            })
        }
        CloudSessionGateStatus::Blocked => {
            let owner_nonce = record
                .owner_nonce
                .as_deref()
                .and_then(parse_cloud_session_gate_nonce)
                .ok_or_else(|| "Unable to read cloud session safety state.".to_string())?;
            let blocked_at = record
                .blocked_at
                .filter(|value| *value >= 0)
                .ok_or_else(|| "Unable to read cloud session safety state.".to_string())?;
            let lease_expires_at = record
                .lease_expires_at
                .filter(|value| {
                    *value > blocked_at
                        && value.saturating_sub(blocked_at) <= CLOUD_SESSION_GATE_LEASE_MILLIS
                })
                .ok_or_else(|| "Unable to read cloud session safety state.".to_string())?;
            Ok(CloudSessionGateState::Blocked {
                epoch: record.epoch,
                owner_nonce: Some(owner_nonce),
                blocked_at: Some(blocked_at),
                lease_expires_at: Some(lease_expires_at),
            })
        }
        _ => Err("Unable to read cloud session safety state.".to_string()),
    }
}

pub(super) fn save_cloud_session_gate_state(
    app: &AppContext,
    state: CloudSessionGateState,
) -> Result<(), String> {
    let record = match state {
        CloudSessionGateState::Ready { epoch } => CloudSessionGateRecord {
            schema_version: CLOUD_SESSION_GATE_SCHEMA_VERSION,
            epoch,
            status: CloudSessionGateStatus::Ready,
            owner_nonce: None,
            blocked_at: None,
            lease_expires_at: None,
        },
        CloudSessionGateState::Blocked {
            epoch,
            owner_nonce: Some(owner_nonce),
            blocked_at: Some(blocked_at),
            lease_expires_at: Some(lease_expires_at),
        } if owner_nonce != 0
            && blocked_at >= 0
            && lease_expires_at > blocked_at
            && lease_expires_at.saturating_sub(blocked_at) <= CLOUD_SESSION_GATE_LEASE_MILLIS =>
        {
            CloudSessionGateRecord {
                schema_version: CLOUD_SESSION_GATE_SCHEMA_VERSION,
                epoch,
                status: CloudSessionGateStatus::Blocked,
                owner_nonce: Some(format!("{owner_nonce:032x}")),
                blocked_at: Some(blocked_at),
                lease_expires_at: Some(lease_expires_at),
            }
        }
        CloudSessionGateState::Blocked { .. } => {
            return Err("Unable to save cloud session safety state.".to_string())
        }
    };
    let bytes = serde_json::to_vec(&record)
        .map_err(|_| "Unable to save cloud session safety state.".to_string())?;
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_GATE_FILE,
        &bytes,
    )
}

pub(super) fn load_keyring_failure_epoch(app: &AppContext) -> Result<Option<u64>, String> {
    let Some(bytes) = crate::private_app_data::read_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_KEYRING_FAILURE_FILE,
        MAX_CLOUD_SESSION_KEYRING_FAILURE_BYTES,
    )?
    else {
        return Ok(None);
    };
    let record = serde_json::from_slice::<CloudSessionKeyringFailureRecord>(&bytes)
        .map_err(|_| "Unable to read cloud session keyring safety state.".to_string())?;
    if record.schema_version != CLOUD_SESSION_KEYRING_FAILURE_SCHEMA_VERSION {
        return Err("Unable to read cloud session keyring safety state.".to_string());
    }
    Ok(Some(record.gate_epoch))
}

pub(super) fn persist_keyring_failure_epoch(
    app: &AppContext,
    gate_epoch: u64,
) -> Result<(), String> {
    let record = CloudSessionKeyringFailureRecord {
        schema_version: CLOUD_SESSION_KEYRING_FAILURE_SCHEMA_VERSION,
        gate_epoch,
    };
    let bytes = serde_json::to_vec(&record)
        .map_err(|_| "Unable to save cloud session keyring safety state.".to_string())?;
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        CLOUD_SESSION_KEYRING_FAILURE_FILE,
        &bytes,
    )
    .map_err(|_| "Unable to save cloud session keyring safety state.".to_string())
}

#[cfg(test)]
pub(super) fn load_cloud_session_gate(app: &AppContext) -> Result<bool, String> {
    load_cloud_session_gate_state(app).map(CloudSessionGateState::is_blocked)
}

#[cfg(test)]
pub(super) fn save_cloud_session_gate(app: &AppContext, blocked: bool) -> Result<(), String> {
    if blocked {
        crate::private_app_data::write_private_app_data_file(
            app.app_data_dir(),
            CLOUD_SESSION_GATE_FILE,
            b"blocked",
        )
    } else {
        let epoch = load_cloud_session_gate_state(app)
            .map(|state| state.epoch())
            .unwrap_or(0);
        save_cloud_session_gate_state(app, CloudSessionGateState::Ready { epoch })
    }
}

pub(super) fn with_cloud_session_gate_lock<T>(
    app: &AppContext,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    fs::create_dir_all(app.app_data_dir())
        .map_err(|_| "Unable to acquire cloud session safety lock.".to_string())?;
    let lock_path = app.app_data_dir().join(CLOUD_SESSION_GATE_LOCK_FILE);
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    drop(
        options
            .open(&lock_path)
            .map_err(|_| "Unable to acquire cloud session safety lock.".to_string())?,
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let metadata = fs::symlink_metadata(&lock_path)
            .map_err(|_| "Unable to acquire cloud session safety lock.".to_string())?;
        if !metadata.file_type().is_file() || metadata.nlink() != 1 {
            return Err("Unable to acquire cloud session safety lock.".to_string());
        }
        fs::set_permissions(&lock_path, fs::Permissions::from_mode(0o600))
            .map_err(|_| "Unable to acquire cloud session safety lock.".to_string())?;
    }

    let connection = Connection::open(&lock_path)
        .map_err(|_| "Unable to acquire cloud session safety lock.".to_string())?;
    connection
        .busy_timeout(std::time::Duration::from_millis(
            CLOUD_SESSION_GATE_LOCK_TIMEOUT_MILLIS,
        ))
        .map_err(|_| "Unable to acquire cloud session safety lock.".to_string())?;
    connection
        .execute_batch(
            "BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS gate_lock (id INTEGER PRIMARY KEY);",
        )
        .map_err(|_| "Unable to acquire cloud session safety lock.".to_string())?;

    match action() {
        Ok(value) => {
            connection
                .execute_batch("COMMIT")
                .map_err(|_| "Unable to release cloud session safety lock.".to_string())?;
            Ok(value)
        }
        Err(error) => {
            let _ = connection.execute_batch("ROLLBACK");
            Err(error)
        }
    }
}

fn session_keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_SESSION_USER)
        .map_err(|e| format!("system keyring unavailable: {e}"))
}

fn validate_stored_cloud_session(session: &CloudSession) -> Result<(), String> {
    if session.access_token.trim().is_empty()
        || session.refresh_token.trim().is_empty()
        || session.user_id.trim().is_empty()
    {
        return Err(
            "stored Supabase session is invalid: required session fields are empty.".to_string(),
        );
    }
    Ok(())
}

fn parse_stored_cloud_session(raw: &str) -> Result<CloudSession, String> {
    let session = serde_json::from_str::<CloudSession>(raw).map_err(|_| {
        "stored Supabase session is invalid: credential encoding or JSON shape is unsupported."
            .to_string()
    })?;
    validate_stored_cloud_session(&session)?;
    Ok(session)
}

fn decode_keyring_session_secret(
    secret: &[u8],
    windows_password_encoding: bool,
) -> Result<(CloudSession, bool), String> {
    if windows_password_encoding && secret.len().is_multiple_of(2) {
        let utf16 = secret
            .chunks_exact(2)
            .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
            .collect::<Vec<_>>();
        if let Ok(raw) = String::from_utf16(&utf16) {
            if let Ok(session) = parse_stored_cloud_session(&raw) {
                return Ok((session, false));
            }
        }
    }

    if let Ok(raw) = std::str::from_utf8(secret) {
        if let Ok(session) = parse_stored_cloud_session(raw) {
            // keyring 3.x stores Windows passwords as UTF-16LE. Some existing
            // TokenLedger credentials were written as a raw UTF-8 JSON blob;
            // accept that legacy representation once and rewrite it below.
            return Ok((session, windows_password_encoding));
        }
    }

    Err(
        "stored Supabase session is invalid: credential encoding or JSON shape is unsupported."
            .to_string(),
    )
}

pub(super) fn decode_and_migrate_keyring_session(
    secret: &[u8],
    windows_password_encoding: bool,
    migrate_legacy: &mut dyn FnMut(&CloudSession) -> Result<(), String>,
) -> Result<CloudSession, String> {
    let (session, needs_migration) =
        decode_keyring_session_secret(secret, windows_password_encoding)?;
    if needs_migration {
        migrate_legacy(&session)?;
    }
    Ok(session)
}

fn load_session_from_keyring() -> Result<Option<CloudSession>, String> {
    let entry = session_keyring_entry()?;
    let mut secret = match entry.get_secret() {
        Ok(secret) => secret,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(e) => return Err(format!("failed to read Supabase session from keyring: {e}")),
    };
    let result =
        decode_and_migrate_keyring_session(&secret, cfg!(target_os = "windows"), &mut |session| {
            let raw = serde_json::to_string(session).map_err(|e| e.to_string())?;
            entry
                .set_password(&raw)
                .map_err(|e| format!("failed to migrate legacy Supabase session in keyring: {e}"))
        })
        .map(Some);
    secret.fill(0);
    result
}

pub(super) fn save_session_to_keyring(session: &CloudSession) -> Result<(), String> {
    validate_stored_cloud_session(session)?;
    let entry = session_keyring_entry()?;
    let raw = serde_json::to_string(session).map_err(|e| e.to_string())?;
    entry
        .set_password(&raw)
        .map_err(|e| format!("failed to store Supabase session in keyring: {e}"))
}

pub(super) fn clear_session_from_keyring() -> Result<(), String> {
    let entry = session_keyring_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!(
            "failed to clear Supabase session from keyring: {e}"
        )),
    }
}

fn decode_base64url(input: &str) -> Option<Vec<u8>> {
    let mut output = Vec::with_capacity(input.len() * 3 / 4);
    let mut accumulator = 0u32;
    let mut sextets = 0u8;
    for byte in input.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            b'=' => continue,
            _ => return None,
        } as u32;
        accumulator = (accumulator << 6) | value;
        sextets += 1;
        if sextets == 4 {
            output.push(((accumulator >> 16) & 0xff) as u8);
            output.push(((accumulator >> 8) & 0xff) as u8);
            output.push((accumulator & 0xff) as u8);
            accumulator = 0;
            sextets = 0;
        }
    }
    match sextets {
        0 => {}
        2 => output.push(((accumulator >> 4) & 0xff) as u8),
        3 => {
            output.push(((accumulator >> 10) & 0xff) as u8);
            output.push(((accumulator >> 2) & 0xff) as u8);
        }
        _ => return None,
    }
    Some(output)
}

pub(crate) fn is_forbidden_supabase_service_role_key(key: &str) -> bool {
    let key = key.trim();
    if key.starts_with("sb_secret_") || key.eq_ignore_ascii_case("service_role") {
        return true;
    }
    let Some(payload) = key.split('.').nth(1).and_then(decode_base64url) else {
        return false;
    };
    serde_json::from_slice::<Value>(&payload)
        .ok()
        .and_then(|value| value.get("role").and_then(Value::as_str).map(str::to_owned))
        .is_some_and(|role| role == "service_role")
}

fn scrub_forbidden_cloud_config(mut config: CloudConfig) -> Option<CloudConfig> {
    if !is_forbidden_supabase_service_role_key(&config.supabase_key) {
        return None;
    }
    config.supabase_key.clear();
    config.session = None;
    Some(config)
}

pub(super) fn normalize_supabase_url(url: &str) -> String {
    let raw = url.trim().trim_end_matches('/').to_string();
    if raw.is_empty() {
        return raw;
    }

    let parse_target = if raw.starts_with("http://") || raw.starts_with("https://") {
        raw.clone()
    } else {
        format!("https://{}", raw)
    };

    if let Ok(parsed) = Url::parse(&parse_target) {
        if let Some(host) = parsed.host_str() {
            let mut origin = format!("{}://{}", parsed.scheme(), host);
            if let Some(port) = parsed.port() {
                origin.push_str(&format!(":{}", port));
            }

            let path = parsed.path().trim_end_matches('/');
            let is_supabase_endpoint = path.is_empty()
                || path == "/"
                || path == "/rest/v1"
                || path.starts_with("/rest/v1/")
                || path == "/auth/v1"
                || path.starts_with("/auth/v1/")
                || path == "/functions/v1"
                || path.starts_with("/functions/v1/");

            if is_supabase_endpoint || host.contains("supabase.co") {
                return origin;
            }
        }
    }

    raw
}

pub(super) fn default_cloud_config() -> CloudConfig {
    let mut config: CloudConfig =
        serde_json::from_str(DEFAULT_CLOUD_CONFIG_JSON).unwrap_or_default();
    config.supabase_url = normalize_supabase_url(&config.supabase_url);
    config.session = None;
    config
}

fn is_legacy_cloud_project(config: &CloudConfig) -> bool {
    LEGACY_SUPABASE_REFS
        .iter()
        .any(|project_ref| config.supabase_url.contains(project_ref))
}

/// Read only the non-secret cloud connection fields for the initial UI.
///
/// The full cloud-config loader intentionally joins this read with the secure
/// session in Keychain. That is correct for cloud work, but it made a local
/// dashboard cold start request a system credential prompt before the user
/// asked to inspect or use cloud features. Keep the startup projection
/// session-free; the settings surface calls `get_cloud_status` when it needs
/// the authenticated state.
pub(super) fn load_public_cloud_config_file(app: &AppContext) -> Result<CloudConfig, String> {
    let path = config_path(app)?;
    if !path.exists() {
        return Ok(default_cloud_config());
    }

    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut config: CloudConfig = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    config.supabase_url = normalize_supabase_url(&config.supabase_url);
    config.session = None;
    if let Some(scrubbed) = scrub_forbidden_cloud_config(config.clone()) {
        return Ok(scrubbed);
    }
    if is_legacy_cloud_project(&config) {
        return Ok(default_cloud_config());
    }
    Ok(config)
}

pub(crate) fn load_cloud_config_file(app: &AppContext) -> Result<CloudConfig, String> {
    let mut load_secure_session = load_session_from_keyring;
    let mut save_secure_session = save_session_to_keyring;
    let mut clear_secure_session = clear_session_from_keyring;
    load_cloud_config_file_with_keyring_ops(
        app,
        cloud_session_coordinator(),
        &mut load_secure_session,
        &mut save_secure_session,
        &mut clear_secure_session,
    )
}

pub(crate) fn load_cloud_config_file_for_sign_out(app: &AppContext) -> Result<CloudConfig, String> {
    let mut load_secure_session = load_session_from_keyring;
    let mut save_secure_session = save_session_to_keyring;
    let mut clear_secure_session = clear_session_from_keyring;
    load_cloud_config_file_with_keyring_ops_mode(
        app,
        cloud_session_coordinator(),
        &mut load_secure_session,
        &mut save_secure_session,
        &mut clear_secure_session,
        true,
        false,
    )
}

pub(super) fn load_cloud_config_file_for_status_check(
    app: &AppContext,
) -> Result<CloudConfig, String> {
    // This is the explicit settings action. It is the only normal cloud-status
    // path allowed to clear a cached Keychain failure and try the prompt again.
    let mut load_secure_session = load_session_from_keyring;
    let mut save_secure_session = save_session_to_keyring;
    let mut clear_secure_session = clear_session_from_keyring;
    load_cloud_config_file_with_keyring_ops_mode(
        app,
        cloud_session_coordinator(),
        &mut load_secure_session,
        &mut save_secure_session,
        &mut clear_secure_session,
        false,
        true,
    )
}

#[cfg(test)]
pub(super) fn load_cloud_config_file_with_forbidden_clear(
    app: &AppContext,
    forbidden_clear: &mut ClearSecureSession<'_>,
) -> Result<CloudConfig, String> {
    let mut load_secure_session = load_session_from_keyring;
    let mut save_secure_session = save_session_to_keyring;
    load_cloud_config_file_with_keyring_ops(
        app,
        cloud_session_coordinator(),
        &mut load_secure_session,
        &mut save_secure_session,
        forbidden_clear,
    )
}

pub(super) fn load_cloud_config_file_with_keyring_ops(
    app: &AppContext,
    session_coordinator: &CloudSessionCoordinator,
    load_secure_session: &mut LoadSecureSession<'_>,
    save_secure_session: &mut SaveSecureSession<'_>,
    clear_secure_session: &mut ClearSecureSession<'_>,
) -> Result<CloudConfig, String> {
    load_cloud_config_file_with_keyring_ops_mode(
        app,
        session_coordinator,
        load_secure_session,
        save_secure_session,
        clear_secure_session,
        false,
        false,
    )
}

pub(super) fn load_cloud_config_file_with_keyring_ops_mode(
    app: &AppContext,
    session_coordinator: &CloudSessionCoordinator,
    load_secure_session: &mut LoadSecureSession<'_>,
    save_secure_session: &mut SaveSecureSession<'_>,
    clear_secure_session: &mut ClearSecureSession<'_>,
    allow_blocked_session: bool,
    retry_keyring_read: bool,
) -> Result<CloudConfig, String> {
    let expected_generation = session_coordinator.current();
    load_cloud_config_file_with_keyring_ops_at_generation(
        app,
        session_coordinator,
        load_secure_session,
        save_secure_session,
        clear_secure_session,
        allow_blocked_session,
        retry_keyring_read,
        expected_generation,
    )
}

// Keep generation capture separate so loader races can be scheduled in tests
// before acquiring the commit lock, without replacing the real loader logic.
/// 按当前世代读回会话；闸门已阻塞时返回 `Ok(None)`，调用方据此让 `config.session` 保持为空。
///
/// 三件事必须成对：**检查阻塞 → 世代内读会话 → 读失败先 fail-closed 再抛错**。此前这段在
/// 「配置文件不存在」与「配置文件存在」两条分支里各写一遍，改一处忘另一处会让某条路径在
/// 读会话失败后**没有** fail-closed——那种偏差不会让任何测试变红。
#[allow(clippy::too_many_arguments)]
fn load_session_for_generation(
    app: &AppContext,
    session_coordinator: &CloudSessionCoordinator,
    load_secure_session: &mut LoadSecureSession<'_>,
    allow_blocked_session: bool,
    retry_keyring_read: bool,
    expected_generation: u64,
) -> Result<Option<CloudSession>, String> {
    if !allow_blocked_session && session_coordinator.is_session_blocked(app) {
        return Ok(None);
    }
    match session_coordinator.inspect_if_current(expected_generation, || {
        if allow_blocked_session {
            load_secure_session()
        } else {
            session_coordinator.load_session_for_ready_epoch(
                app,
                load_secure_session,
                retry_keyring_read,
            )
        }
    }) {
        Ok(session) => Ok(session),
        Err(error) => {
            fail_closed_cloud_session_after_load_error(
                app,
                session_coordinator,
                expected_generation,
                &error,
            );
            Err(error)
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn load_cloud_config_file_with_keyring_ops_at_generation(
    app: &AppContext,
    session_coordinator: &CloudSessionCoordinator,
    load_secure_session: &mut LoadSecureSession<'_>,
    save_secure_session: &mut SaveSecureSession<'_>,
    clear_secure_session: &mut ClearSecureSession<'_>,
    allow_blocked_session: bool,
    retry_keyring_read: bool,
    expected_generation: u64,
) -> Result<CloudConfig, String> {
    let path = config_path(app)?;
    if !path.exists() {
        let mut config = default_cloud_config();
        if let Some(scrubbed) = scrub_forbidden_cloud_config(config.clone()) {
            crate::quota_sync_state::invalidate_session_locally(app);
            session_coordinator.invalidate(|| {
                save_cloud_config_file(app, &scrubbed)?;
                clear_secure_session()
            })?;
            return Ok(scrubbed);
        }
        config.session = load_session_for_generation(
            app,
            session_coordinator,
            load_secure_session,
            allow_blocked_session,
            retry_keyring_read,
            expected_generation,
        )?;
        return Ok(config);
    }

    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut config: CloudConfig = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    let legacy_session = config.session.take();
    config.supabase_url = normalize_supabase_url(&config.supabase_url);
    if let Some(scrubbed) = scrub_forbidden_cloud_config(config.clone()) {
        crate::quota_sync_state::invalidate_session_locally(app);
        session_coordinator.invalidate(|| {
            save_cloud_config_file(app, &scrubbed)?;
            clear_secure_session()
        })?;
        return Ok(scrubbed);
    }
    if is_legacy_cloud_project(&config) {
        let next = default_cloud_config();
        crate::quota_sync_state::invalidate_session_locally(app);
        session_coordinator.invalidate(|| {
            clear_secure_session()?;
            save_cloud_config_file(app, &next)
        })?;
        return Ok(next);
    }
    if let Some(legacy_session) = legacy_session {
        // Scrub and migrate under the same generation-checked commit lock.
        // A sign-out or project switch that starts at any point either runs
        // afterwards and clears the migrated value, or supersedes this commit.
        let migrated = session_coordinator.replace_if_current(expected_generation, || {
            save_cloud_config_file(app, &config)?;
            if !allow_blocked_session && session_coordinator.is_session_blocked(app) {
                return Ok(None);
            }
            let secure_session = if allow_blocked_session {
                load_secure_session()?
            } else {
                session_coordinator.load_session_for_ready_epoch(
                    app,
                    load_secure_session,
                    retry_keyring_read,
                )?
            };
            match secure_session {
                Some(session) => Ok(Some(session)),
                None => {
                    save_secure_session(&legacy_session)?;
                    Ok(Some(legacy_session))
                }
            }
        });
        match migrated {
            Ok(session) => config.session = session,
            Err(error) => {
                fail_closed_cloud_session_after_load_error(
                    app,
                    session_coordinator,
                    expected_generation.wrapping_add(1),
                    &error,
                );
                return Err(error);
            }
        }
        return Ok(config);
    }
    config.session = load_session_for_generation(
        app,
        session_coordinator,
        load_secure_session,
        allow_blocked_session,
        retry_keyring_read,
        expected_generation,
    )?;
    Ok(config)
}

pub(super) fn save_cloud_config_file(app: &AppContext, config: &CloudConfig) -> Result<(), String> {
    let content = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    crate::private_app_data::write_private_app_data_file(
        app.app_data_dir(),
        CLOUD_CONFIG_FILE,
        content.as_bytes(),
    )
}

pub(crate) fn config_path(app: &AppContext) -> Result<std::path::PathBuf, String> {
    let app_dir = app.app_data_dir();
    fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
    Ok(app_dir.join(CLOUD_CONFIG_FILE))
}
