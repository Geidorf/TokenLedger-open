//! Provider metadata (a JSON file in the app data dir) and secrets (the OS
//! keychain). Keys are written here and read by the gateway process and,
//! read-only, by the quota balance collector (same `provider:<id>` entry, never
//! copied); no command ever returns one.

use std::fs;
use std::path::{Path, PathBuf};

use reqwest::Url;
use serde::{Deserialize, Serialize};

const STORE_FILE: &str = "providers-v1.json";
const STORE_SCHEMA_VERSION: u8 = 1;
const KEYRING_SERVICE: &str = "com.jeidorf.tokenledger.gateway";
pub const LOCAL_TOKEN_ACCOUNT: &str = "local-token";
const MAX_PROVIDERS: usize = 64;
const MAX_MODELS: usize = 512;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WireApi {
    Responses,
    Chat,
    /// Anthropic Messages (`/v1/messages`), official or a compatible endpoint.
    Anthropic,
}

impl WireApi {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Responses => "responses",
            Self::Chat => "chat",
            Self::Anthropic => "anthropic",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AuthMode {
    #[default]
    Key,
    None,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRecord {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub wire: WireApi,
    #[serde(default)]
    pub auth_mode: AuthMode,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

fn default_enabled() -> bool {
    true
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct StoreFile {
    schema_version: u8,
    providers: Vec<ProviderRecord>,
}

pub struct ProviderStore {
    path: PathBuf,
}

impl ProviderStore {
    pub fn new(dir: &Path) -> Self {
        Self {
            path: dir.join(STORE_FILE),
        }
    }

    pub fn load(&self) -> Result<Vec<ProviderRecord>, String> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => {
                return Err(msg!(
                    "读取网关供应商列表失败：{error}",
                    "Could not read the gateway’s provider list: {error}"
                ))
            }
        };
        let file: StoreFile = serde_json::from_str(&text).map_err(|error| {
            msg!(
                "网关供应商列表已损坏：{error}",
                "The gateway’s provider list is damaged: {error}"
            )
        })?;
        if file.schema_version != STORE_SCHEMA_VERSION {
            return Err(msg!(
                "网关供应商列表版本 {} 不受支持。",
                "Version {} of the gateway’s provider list is not supported.",
                file.schema_version
            ));
        }
        Ok(file.providers)
    }

    pub fn save(&self, providers: &[ProviderRecord]) -> Result<(), String> {
        let body = serde_json::to_vec_pretty(&StoreFile {
            schema_version: STORE_SCHEMA_VERSION,
            providers: providers.to_vec(),
        })
        .map_err(|error| error.to_string())?;
        write_json_atomic(&self.path, &body).map_err(|error| {
            msg!(
                "写入网关供应商列表失败：{error}",
                "Could not save the gateway’s provider list: {error}"
            )
        })
    }
}

pub fn write_json_atomic(path: &Path, body: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| {
            msg!(
                "创建网关目录失败：{error}",
                "Could not create the gateway folder: {error}"
            )
        })?;
    }
    crate::private_app_data::write_atomic_private(path, body).map_err(|error| error.to_string())
}

/// Provider and routing-group IDs: 1–32 lowercase letters, digits or `-`.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 32
        && id
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

pub fn provider_account(id: &str) -> String {
    format!("provider:{id}")
}

/// Provider list for read-only consumers outside the gateway (quota balance).
pub fn load_providers_readonly(gateway_dir: &Path) -> Result<Vec<ProviderRecord>, String> {
    ProviderStore::new(gateway_dir).load()
}

/// Reads the gateway's own `provider:<id>` entry without writing or copying it.
pub fn read_provider_key(secrets: &dyn SecretStore, id: &str) -> Result<Option<String>, String> {
    if !valid_id(id) {
        return Err(msg!("供应商 ID 无效。", "The provider ID is invalid."));
    }
    secrets.get(&provider_account(id))
}

pub enum SecretReadError {
    Unavailable,
    MissingInCurrentStore,
    InvalidEncoding,
}

pub trait SecretStore: Send + Sync {
    fn sampling_key_scope_can_change(&self) -> bool {
        false
    }

    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn get_classified(&self, account: &str) -> Result<Option<String>, SecretReadError> {
        self.get(account).map_err(|_| SecretReadError::Unavailable)
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String>;
    fn delete(&self, account: &str) -> Result<(), String>;
}

pub struct KeyringSecrets;

impl KeyringSecrets {
    fn entry(account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYRING_SERVICE, account).map_err(|error| {
            msg!(
                "无法打开系统钥匙串：{error}",
                "Could not open the system keychain: {error}"
            )
        })
    }
}

impl SecretStore for KeyringSecrets {
    fn sampling_key_scope_can_change(&self) -> bool {
        cfg!(target_os = "macos")
    }

    fn get(&self, account: &str) -> Result<Option<String>, String> {
        match Self::entry(account)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(msg!(
                "读取系统钥匙串失败：{error}",
                "Could not read the system keychain: {error}"
            )),
        }
    }

    fn get_classified(&self, account: &str) -> Result<Option<String>, SecretReadError> {
        #[cfg(target_os = "linux")]
        let entry = keyring::Entry::new_with_credential(Box::new(
            keyring::secret_service::SsCredential::new_with_target(None, KEYRING_SERVICE, account)
                .map_err(|_| SecretReadError::Unavailable)?,
        ));
        #[cfg(not(target_os = "linux"))]
        let entry = Self::entry(account).map_err(|_| SecretReadError::Unavailable)?;
        let mut result = entry.get_password();
        if matches!(result, Err(keyring::Error::NoEntry)) && !cfg!(target_os = "macos") {
            result = entry.get_password();
        }
        match result {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) if cfg!(target_os = "macos") => {
                Err(SecretReadError::MissingInCurrentStore)
            }
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(keyring::Error::BadEncoding(_)) => Err(SecretReadError::InvalidEncoding),
            Err(_) => Err(SecretReadError::Unavailable),
        }
    }

    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        Self::entry(account)?.set_password(value).map_err(|error| {
            msg!(
                "写入系统钥匙串失败：{error}",
                "Could not write to the system keychain: {error}"
            )
        })
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        match Self::entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(msg!(
                "删除系统钥匙串条目失败：{error}",
                "Could not delete the system keychain entry: {error}"
            )),
        }
    }
}

#[cfg(test)]
#[derive(Default)]
pub struct MemorySecrets(std::sync::Mutex<std::collections::HashMap<String, String>>);

#[cfg(test)]
impl SecretStore for MemorySecrets {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().get(account).cloned())
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .insert(account.to_string(), value.to_string());
        Ok(())
    }
    fn delete(&self, account: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(account);
        Ok(())
    }
}

pub fn ensure_local_token(secrets: &dyn SecretStore) -> Result<String, String> {
    if let Some(token) = secrets.get(LOCAL_TOKEN_ACCOUNT)? {
        if token.starts_with("tl-") && token.len() >= 35 {
            return Ok(token);
        }
    }
    let mut raw = [0u8; 24];
    getrandom::fill(&mut raw).map_err(|error| {
        msg!(
            "生成本地 token 失败：{error}",
            "Could not create a local token: {error}"
        )
    })?;
    let token = format!("tl-{}", crate::stable_hash::hex(&raw));
    secrets.set(LOCAL_TOKEN_ACCOUNT, &token)?;
    Ok(token)
}

pub fn validate_auth_mode(record: &ProviderRecord) -> Result<(), String> {
    if record.auth_mode == AuthMode::None {
        let url = Url::parse(&record.base_url).map_err(|_| {
            msg!(
                "接口地址不是有效的 URL。",
                "The API address is not a valid URL."
            )
        })?;
        // Literal addresses only; localhost/DNS aliases cannot widen this exemption.
        if !matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "::1")) {
            return Err(msg!(
                "免密模式只允许本机地址 127.0.0.1 或 ::1。",
                "Using no key is only allowed for the local addresses 127.0.0.1 or ::1."
            ));
        }
    }
    Ok(())
}

pub fn validate_provider(record: &ProviderRecord) -> Result<(), String> {
    validate_auth_mode(record)?;
    if !valid_id(&record.id) {
        return Err(msg!(
            "供应商 ID 只能用 1–32 个小写字母、数字或连字符。",
            "A provider ID can only use 1–32 lowercase letters, digits or hyphens."
        ));
    }
    if record.id == "group" {
        return Err(msg!(
            "供应商 ID「group」留给路由组使用。",
            "The provider ID “group” is reserved for routing groups."
        ));
    }
    let name = record.name.trim();
    if name.is_empty() || name.chars().count() > 64 {
        return Err(msg!(
            "供应商名称需要 1–64 个字符。",
            "A provider name needs 1–64 characters."
        ));
    }
    let url = Url::parse(&record.base_url).map_err(|_| {
        msg!(
            "接口地址不是有效的 URL。",
            "The API address is not a valid URL."
        )
    })?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(msg!(
            "接口地址只支持 http 或 https。",
            "The API address must use http or https."
        ));
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(msg!(
            "接口地址不能包含账号、查询参数或片段。",
            "The API address cannot contain an account, query parameters or a fragment."
        ));
    }
    if url.host_str().is_none() {
        return Err(msg!(
            "接口地址缺少主机名。",
            "The API address has no host name."
        ));
    }
    if record.models.len() > MAX_MODELS {
        return Err(msg!(
            "每个供应商最多 {MAX_MODELS} 个模型。",
            "Each provider can have up to {MAX_MODELS} models."
        ));
    }
    for model in &record.models {
        if model.is_empty() || model.len() > 128 || model.chars().any(char::is_whitespace) {
            return Err(msg!(
                "模型名「{model}」无效。",
                "The model name “{model}” is invalid."
            ));
        }
    }
    Ok(())
}

pub fn upsert(providers: &mut Vec<ProviderRecord>, record: ProviderRecord) -> Result<(), String> {
    validate_provider(&record)?;
    if let Some(existing) = providers.iter_mut().find(|item| item.id == record.id) {
        *existing = record;
        return Ok(());
    }
    if providers.len() >= MAX_PROVIDERS {
        return Err(msg!(
            "最多添加 {MAX_PROVIDERS} 个供应商。",
            "You can add up to {MAX_PROVIDERS} providers."
        ));
    }
    providers.push(record);
    Ok(())
}

#[cfg(test)]
mod auth_tests {
    use super::*;
    #[test]
    fn auth_mode_defaults_roundtrips_and_restricts_none() {
        let legacy = serde_json::json!({"id":"local","name":"Local","baseUrl":"http://127.0.0.1:11434/v1","wire":"chat"});
        let mut record: ProviderRecord = serde_json::from_value(legacy).unwrap();
        assert_eq!(record.auth_mode, AuthMode::Key);
        record.auth_mode = AuthMode::None;
        for url in ["http://127.0.0.1:11434/v1", "http://[::1]:1234/v1"] {
            record.base_url = url.into();
            validate_provider(&record).unwrap();
        }
        let roundtrip: ProviderRecord =
            serde_json::from_value(serde_json::to_value(&record).unwrap()).unwrap();
        assert_eq!(record, roundtrip);
        for url in [
            "http://localhost:1234/v1",
            "http://127.0.0.2/v1",
            "http://192.168.1.1/v1",
            "https://remote.example/v1",
        ] {
            record.base_url = url.into();
            assert!(validate_provider(&record).is_err(), "{url}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gateway_state_is_readable_by_its_owner_only() {
        let dir = std::env::temp_dir().join(format!(
            "tokenledger-gateway-state-mode-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("providers-v1.json");
        write_json_atomic(&path, b"{}").unwrap();
        crate::private_app_data::assert_rewrite_is_owner_only(&path, || {
            write_json_atomic(&path, b"{}").unwrap();
        });
        let _ = fs::remove_dir_all(&dir);
    }
}
