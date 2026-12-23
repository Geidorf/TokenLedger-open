//! 云端 HTTP 的共用零件：客户端与身份头、PostgREST 失败归类、带租约检查的发送、会话刷新的重试退避。
//!
//! **请求并不都从这里出去**：登录走 `auth_http`（有自己的时限），看板查询在 `cloud_stats::rpc`，
//! 快照发布在 `cloud_rpc`，额度同步在 `quota_sync`，同步上传在 `cloud_sync::pipeline`；
//! 但客户端都从 [`cloud_client_builder`] 来，登录后的身份头都由 [`authorized`] 加。另外还有：
//!
//! - 404 + 特定消息 = 「这版云端还没部署该函数」，与「函数报错」是两件事，由调用方降级；
//! - [`send_with_lease`]：发送前后各核对一次账号，非 2xx 折叠成 [`supabase_api_error`]，不重试；
//! - [`send_cloud_request_with_retry`]：只有会话刷新在用，只对网络层失败退避重试，
//!   收到任何 HTTP 响应都不重试。

use std::time::Duration;

use serde_json::Value;

use crate::app_paths::AppContext;
use crate::cloud_session::coordinator::CloudSessionUseLease;

/// 访问用户云端的客户端，调用方只决定总时限。
///
/// **不跟随重定向**：reqwest 换主机时只摘掉 `Authorization`，`apikey` 和 307/308 的请求体（含
/// refresh token）会原样发给新地址。Supabase 的接口本身不用重定向，3xx 按 HTTP 失败上报。
pub(crate) fn cloud_client_builder(timeout: Duration) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
}

/// 以登录用户的身份访问云端必须带的两个头。
pub(crate) fn authorized(
    request: reqwest::RequestBuilder,
    supabase_key: &str,
    access_token: &str,
) -> reqwest::RequestBuilder {
    request
        .header("apikey", supabase_key)
        .bearer_auth(access_token)
}

pub(crate) fn is_missing_rpc_signature(
    status: reqwest::StatusCode,
    body: &str,
    function_name: &str,
) -> bool {
    status == reqwest::StatusCode::NOT_FOUND
        && body
            .to_ascii_lowercase()
            .contains(&function_name.to_ascii_lowercase())
        && (body.contains("PGRST202")
            || body
                .to_ascii_lowercase()
                .contains("could not find the function")
            || body.to_ascii_lowercase().contains("schema cache"))
}

/// T10.185: a Stats v2 RPC signature can exist while the specific database has
/// not yet run migration `20260905162953_android_custom_date_ranges.sql`. On
/// such a project every v2 RPC still shares `private.tokenledger_normalize_query_v2`,
/// whose pre-custom form raises this exact, stable diagnostic for any `range`
/// it does not recognise — `custom` included: HTTP 400, SQLSTATE `22023`, and
/// the literal message `query-v2: invalid range custom`.
///
/// T10.185 review P3-2: matches Android's
/// `SupabaseHttpException.isLegacyCustomRangeRejection` (`SupabaseGateway.kt`)
/// field-for-field rather than "22023 and the words somewhere in the body" —
/// a parsed `code` of exactly `22023` (not merely present as a substring),
/// plus the `message` field containing both the `query-v2:` prefix and the
/// contiguous `invalid range custom` phrase. This matters because a
/// different, equally real `22023` — e.g. `query-v2: custom range exceeds
/// 731 days` — must not be misread as the migration-not-run signal; Android
/// has an explicit test for exactly that (`SupabaseGatewayTest.kt`).
pub(crate) fn is_custom_range_rejected_by_schema(status: reqwest::StatusCode, body: &str) -> bool {
    if status != reqwest::StatusCode::BAD_REQUEST {
        return false;
    }
    let Ok(parsed) = serde_json::from_str::<Value>(body) else {
        return false;
    };
    if parsed.get("code").and_then(Value::as_str) != Some("22023") {
        return false;
    }
    let message = parsed
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    message.contains("query-v2:") && message.contains("invalid range custom")
}

/// 发一次带租约检查的云端请求。
///
/// **发送前与拿到响应后各检查一次租约**：请求在飞的过程中用户可能切换了账号，两次检查缺一次
/// 就会让某个请求落在错误的账户上。此前这四个请求各写一遍这段「前后各一次 + 非 2xx 折叠」，
/// 漏一处不会有任何测试变红。
pub(crate) async fn send_with_lease(
    app: &AppContext,
    session_lease: &CloudSessionUseLease,
    request: reqwest::RequestBuilder,
) -> Result<reqwest::Response, String> {
    session_lease.ensure_current(app)?;
    let response = request
        .send()
        .await
        .map_err(|e| format!("Cloud sync failed: {}", e.without_url()))?;
    session_lease.ensure_current(app)?;
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(supabase_api_error(status, body));
    }
    Ok(response)
}

pub(crate) fn supabase_api_error(status: reqwest::StatusCode, _body: String) -> String {
    format!("Supabase API request failed (HTTP {}).", status.as_u16())
}

// =============================================================================
// Bounded retry for cloud HTTP sends
// =============================================================================
// T10.18: a transient connect/timeout blip (e.g. proxy egress jitter) used to
// bubble straight up as a one-shot `error sending request` failure. These
// helpers classify reqwest send errors and retry only the network-layer kinds
// that are safe to retry — never an HTTP response, and never a request body
// error. Each attempt rebuilds the `RequestBuilder` via the supplied closure,
// because a consumed builder cannot be re-sent.

/// How many times a network-layer send error is retried (so total attempts =
/// 1 + this value).
const CLOUD_HTTP_MAX_RETRIES: usize = 3;
/// Base backoff; attempt `n` waits `base * 2^n` plus a small deterministic
/// jitter derived from the attempt index (no `rand` dependency needed).
pub(super) const CLOUD_HTTP_RETRY_BASE_MILLIS: u64 = 200;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum CloudSendErrorKind {
    Connect,
    Timeout,
    /// Network-level failure that is neither connect nor timeout (e.g.
    /// connection reset mid-request). Still safe to retry.
    Network,
    /// Not retryable: request construction, redirect policy, body, or a
    /// decoded/HTTP-layer error.
    Other,
}

fn classify_reqwest_send_error(error: &reqwest::Error) -> CloudSendErrorKind {
    if error.is_timeout() {
        CloudSendErrorKind::Timeout
    } else if error.is_connect() {
        CloudSendErrorKind::Connect
    } else if error.is_request() || error.is_body() || error.is_decode() || error.is_redirect() {
        CloudSendErrorKind::Other
    } else {
        // reqwest exposes no finer variant for mid-stream connection resets;
        // those surface here and are safe to retry.
        CloudSendErrorKind::Network
    }
}

impl CloudSendErrorKind {
    fn label(self) -> &'static str {
        match self {
            Self::Connect => "connect",
            Self::Timeout => "timeout",
            Self::Network => "network",
            Self::Other => "other",
        }
    }

    pub(crate) fn is_retryable(self) -> bool {
        !matches!(self, Self::Other)
    }
}

pub(super) fn cloud_http_retry_backoff(attempt: usize) -> std::time::Duration {
    let shift = attempt.min(10) as u32;
    let base = CLOUD_HTTP_RETRY_BASE_MILLIS.saturating_mul(1u64 << shift);
    // Deterministic jitter (0..=base/2) without a RNG dependency.
    let jitter = if attempt == 0 {
        0
    } else {
        (base / 2) / (attempt as u64).saturating_add(1)
    };
    std::time::Duration::from_millis(base.saturating_add(jitter))
}

/// Send a cloud request with bounded exponential backoff, retrying only
/// retryable network-layer errors. `build` must return a fresh
/// `RequestBuilder` on every call. `context` labels the operation in logs and
/// the final error message.
pub(super) async fn send_cloud_request_with_retry<F>(
    context: &str,
    build: F,
) -> Result<reqwest::Response, String>
where
    F: Fn() -> reqwest::RequestBuilder,
{
    let mut attempt = 0usize;
    loop {
        let result = build().send().await;
        match result {
            Ok(response) => return Ok(response),
            Err(error) => {
                let kind = classify_reqwest_send_error(&error);
                // 云端地址不进日志，也不进界面。
                let error = error.without_url();
                if !kind.is_retryable() || attempt >= CLOUD_HTTP_MAX_RETRIES {
                    return Err(format!("{context} failed [{}]: {error}", kind.label()));
                }
                let backoff = cloud_http_retry_backoff(attempt);
                log::warn!(
                    "{context} send failed [{}] (attempt {}/{}), retrying in {}ms: {error}",
                    kind.label(),
                    attempt + 1,
                    CLOUD_HTTP_MAX_RETRIES + 1,
                    backoff.as_millis()
                );
                tokio::time::sleep(backoff).await;
                attempt += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn a_redirect_never_leaves_the_configured_cloud() {
        let elsewhere = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        elsewhere.set_nonblocking(true).unwrap();
        let cloud = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/auth/v1/token", cloud.local_addr().unwrap());
        let location = format!("http://{}/", elsewhere.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = cloud.accept().unwrap();
            let _ = stream.read(&mut [0_u8; 4096]);
            let _ = stream.write_all(
                format!(
                    "HTTP/1.1 307 Temporary Redirect\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .as_bytes(),
            );
        });
        let client = cloud_client_builder(Duration::from_secs(3))
            .no_proxy()
            .build()
            .unwrap();
        let response = tauri::async_runtime::block_on(async {
            client
                .post(&url)
                .header("apikey", "fixture-key")
                .body("fixture-refresh-token")
                .send()
                .await
        })
        .unwrap();
        server.join().unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::TEMPORARY_REDIRECT);
        assert_eq!(
            elsewhere.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    #[test]
    fn a_failed_send_reports_no_address() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/private-project", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0_u8; 1024]);
            let _ = stream.write_all(
                b"HTTP/1.1 302 Found\r\nLocation: /elsewhere\r\nContent-Length: 0\r\n\r\n",
            );
        });
        // 重定向失败不重试，测试不用等退避。
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                attempt.error("refused")
            }))
            .build()
            .unwrap();
        let error =
            tauri::async_runtime::block_on(send_cloud_request_with_retry("Refresh", || {
                client.get(&url)
            }))
            .unwrap_err();
        server.join().unwrap();
        assert!(error.starts_with("Refresh failed [other]: "), "{error}");
        assert!(!error.contains("127.0.0.1") && !error.contains("private-project"));
    }
}
