//! 云配置文件的读写，以及把钥匙串里的会话并回配置。
//!
//! 协调器（登录代次、刷新互斥、退出 drain）在 `coordinator.rs`，门禁文件在 `gate.rs`，
//! 钥匙串在 `session_keyring.rs`：
//!
//! - **会话只进系统钥匙串**，配置文件里只留可公开的部分（origin、邮箱、能力标记）；
//! - 读配置的三条路径（登录态、退出、状态检查）**刻意分开**：退出与状态检查必须在
//!   「会话已坏」时仍然读得出来，否则用户会卡在退不出去的状态。

use std::fs;

use reqwest::Url;
use serde_json::Value;

use crate::app_paths::AppContext;
use crate::cloud_session::coordinator::{
    cloud_session_coordinator, fail_closed_cloud_session_after_load_error, CloudSessionCoordinator,
};
use crate::cloud_session::model::{CloudConfig, CloudSession};
use crate::cloud_session::session_keyring::{
    clear_session_from_keyring, load_session_from_keyring, save_session_to_keyring,
    ClearSecureSession, LoadSecureSession, SaveSecureSession,
};

const DEFAULT_CLOUD_CONFIG_JSON: &str = include_str!("../../cloud.defaults.json");

pub(crate) const CLOUD_CONFIG_FILE: &str = "cloud_config.json";

// Automatically migrate installs that still point at the retired cloud project.
const LEGACY_SUPABASE_REFS: [&str; 1] = ["legacyretiredprojectref"];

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

fn config_path(app: &AppContext) -> Result<std::path::PathBuf, String> {
    let app_dir = app.app_data_dir();
    fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
    Ok(app_dir.join(CLOUD_CONFIG_FILE))
}
