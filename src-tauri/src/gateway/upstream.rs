//! 连上游要用的东西：钥匙串读取、只连已核验地址的客户端、上游错误文字的脱敏。
//! 转发与健康探测共用；地址、凭据头与回包字段的协议规则在 `protocol`。

use std::sync::Arc;
use std::time::Duration;

use reqwest::Url;
use tokio::sync::{Semaphore, SemaphorePermit};

use super::policy;
use super::store::SecretStore;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
static SECRET_SLOTS: Semaphore = Semaphore::const_new(4);
/// Keychain reads for background work get their own single slot, so they
/// never take one the forwarding path needs.
static BACKGROUND_SECRET_SLOTS: Semaphore = Semaphore::const_new(1);

pub(super) enum KeyError {
    /// 转发路径没有空闲名额：不排队，让客户端稍后重试。
    Busy,
    Failed(String),
}

/// A provider key for the forwarding path; never waits for a slot.
pub(super) async fn read_key(
    secrets: Arc<dyn SecretStore>,
    account: String,
) -> Result<Option<String>, KeyError> {
    let permit = SECRET_SLOTS.try_acquire().map_err(|_| KeyError::Busy)?;
    read_key_holding(permit, secrets, account)
        .await
        .map_err(KeyError::Failed)
}

/// A provider key for background work (the health probe): waits up to 15 s
/// for its slot and 15 s for the read.
pub(super) async fn read_key_in_background(
    secrets: Arc<dyn SecretStore>,
    account: String,
) -> Result<Option<String>, String> {
    let permit = tokio::time::timeout(CONNECT_TIMEOUT, BACKGROUND_SECRET_SLOTS.acquire())
        .await
        .map_err(|_| msg!("凭据读取繁忙。", "Reading credentials is busy."))?
        .map_err(|_| msg!("凭据读取繁忙。", "Reading credentials is busy."))?;
    read_key_holding(permit, secrets, account).await
}

/// A timed-out OS keychain call keeps its slot until its blocking thread
/// exits, so cancellation cannot create an unbounded work queue.
async fn read_key_holding(
    permit: SemaphorePermit<'static>,
    secrets: Arc<dyn SecretStore>,
    account: String,
) -> Result<Option<String>, String> {
    tokio::time::timeout(
        CONNECT_TIMEOUT,
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            secrets.get(&account)
        }),
    )
    .await
    .unwrap_or_else(|_| {
        Ok(Err(msg!(
            "读取钥匙串超过 15 秒。",
            "Reading the keychain took more than 15 seconds."
        )))
    })
    .unwrap_or_else(|_| Err(msg!("读取钥匙串失败。", "Could not read the keychain.")))
}

pub(super) async fn client(url: &Url) -> Result<reqwest::Client, String> {
    let upstream = policy::resolve(url).await?;
    if upstream.fake_ip {
        // 不记主机名：日志会被导出，而它可能是用户的内网或私人中转地址。
        log::warn!(
            "gateway: upstream resolved to proxy fake-ip {}",
            upstream.addr.ip()
        );
    }
    let host = url
        .host_str()
        .unwrap_or_default()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .resolve(&host, upstream.addr)
        .build()
        .map_err(|error| {
            msg!(
                "创建上游连接失败：{error}",
                "Could not create the upstream connection: {error}"
            )
        })
}

/// Some upstreams echo the presented key in their error text, which then
/// reaches the agent and the request ledger. The key itself is replaced
/// wherever it appears; anything else shaped like a credential (a common
/// provider key prefix, a bearer token, a JWT) is masked too, since an
/// upstream may echo a cut or differently spelled key.
pub(super) fn redact_key(text: &str, key: &str) -> String {
    const HIDDEN: crate::language::Text =
        crate::language::Text::new("[已隐去 API key]", "[API key hidden]");
    static SHAPES: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(concat!(
            r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{12,}",
            r"|\b(?:sk|pk|rk|ak|xai|gsk)[-_][A-Za-z0-9._-]{12,}",
            r"|\bAIza[0-9A-Za-z_-]{20,}",
            r"|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}",
        ))
        .expect("credential shapes compile")
    });
    let key = key.trim();
    let text = if key.len() >= 8 {
        text.replace(key, HIDDEN.get())
    } else {
        text.to_string()
    };
    SHAPES.replace_all(&text, HIDDEN.get()).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upstream_error_text_never_carries_the_presented_key() {
        let key = "sk-test-0123456789abcdef";
        let echoed = format!("{{\"error\":\"Incorrect API key provided: {key}\"}}");
        let redacted = redact_key(&echoed, &format!(" {key} "));
        assert!(!redacted.contains(key));
        assert!(redacted.contains("[已隐去 API key]"));
        // Too short to be a key: left alone so ordinary words are not mangled.
        assert_eq!(redact_key("error abc", "abc"), "error abc");
        assert_eq!(redact_key("plain", ""), "plain");
    }

    #[test]
    fn upstream_error_text_masks_anything_shaped_like_a_credential() {
        let cases = [
            "Incorrect API key provided: sk-proj-AbCdEf0123456789xyz.",
            "invalid x-api-key sk-ant-api03-AbCdEf0123456789_xyz",
            "Authorization: Bearer abcdefABCDEF0123456789",
            "key AIzaSyA0123456789abcdefghijklmnop is invalid",
            "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl expired",
            "gsk_0123456789abcdefABCDEF rejected",
        ];
        for text in cases {
            let redacted = redact_key(text, "another-key-entirely");
            assert!(
                redacted.contains("[已隐去 API key]"),
                "{text} -> {redacted}"
            );
            for secret in ["0123456789", "AbCdEf0123", "abcdefABCDEF"] {
                assert!(!redacted.contains(secret), "{text} -> {redacted}");
            }
        }
        // Ordinary error text is left alone.
        for text in [
            "model not found: gpt-4o-mini",
            "rate limit exceeded, retry after 20s",
            "task-scheduler busy",
            "error code key_not_found_in_request",
            "sk-short",
        ] {
            assert_eq!(redact_key(text, ""), text);
        }
    }
}
