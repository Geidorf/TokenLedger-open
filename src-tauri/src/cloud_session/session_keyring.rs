//! 会话只存进系统钥匙串：编码、校验与旧编码的一次性改写。

use crate::cloud_session::model::CloudSession;

const KEYRING_SERVICE: &str = "com.jeidorf.tokenledger";

const KEYRING_SESSION_USER: &str = "supabase_session";

/// 钥匙串三操作的签名别名（带生命周期，避免 `dyn` 默认的 `'static`）。
pub(super) type LoadSecureSession<'a> = dyn FnMut() -> Result<Option<CloudSession>, String> + 'a;
pub(super) type SaveSecureSession<'a> = dyn FnMut(&CloudSession) -> Result<(), String> + 'a;
pub(super) type ClearSecureSession<'a> = dyn FnMut() -> Result<(), String> + 'a;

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

pub(super) fn load_session_from_keyring() -> Result<Option<CloudSession>, String> {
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
