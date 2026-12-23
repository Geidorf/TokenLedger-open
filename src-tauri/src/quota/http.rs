//! 额度来源共用的 HTTP 读取：一次带密钥的 JSON GET，以及有上限的响应体读取。
//!
//! 这里只区分「哪一步失败、对应哪个原因码」，信封仍由各来源自己拼。

use std::time::Duration;

use reqwest::header::{ACCEPT, RETRY_AFTER};
use reqwest::{redirect, StatusCode};
use serde_json::Value;

use super::types::QuotaStatus;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
pub(super) const MAX_RESPONSE_BYTES: usize = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BodyError {
    Transport,
    TooLarge,
}

/// 读响应体，超过 `cap` 立即停下：先看 `Content-Length`，再按实际收到的字节数核对。
pub(crate) async fn read_body(
    mut response: reqwest::Response,
    cap: usize,
) -> Result<Vec<u8>, BodyError> {
    let announced = response.content_length().unwrap_or(0);
    if announced > cap as u64 {
        return Err(BodyError::TooLarge);
    }
    let mut body = Vec::with_capacity(announced as usize);
    while let Some(chunk) = response.chunk().await.map_err(|_| BodyError::Transport)? {
        if chunk.len() > cap - body.len() {
            return Err(BodyError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum GetError {
    /// 连不上、断线、上游 5xx。
    Upstream,
    RateLimited,
    KeyRejected,
    /// 其余非成功状态，包括不跟随的跳转。
    UnexpectedStatus,
    /// 响应过大或不是 JSON。
    Schema,
}

impl GetError {
    pub(super) fn status_and_reason(self) -> (QuotaStatus, &'static str) {
        match self {
            Self::Upstream => (QuotaStatus::Error, "upstream_unavailable"),
            Self::RateLimited => (QuotaStatus::Error, "rate_limited"),
            Self::KeyRejected => (QuotaStatus::AuthRequired, "api_key_required"),
            Self::UnexpectedStatus => (QuotaStatus::Error, "source_temporarily_unavailable"),
            Self::Schema => (QuotaStatus::Error, "source_schema_unsupported"),
        }
    }
}

/// 收到响应头时上游对限流的表态。
pub(super) enum RateLimitSignal<'a> {
    Limited { retry_after: Option<&'a str> },
    Clear,
}

/// 用 Bearer 密钥取一份 JSON；不跟随跳转，避免把密钥带到别的地址。
///
/// `on_headers` 在收到响应头之后、读响应体之前恰好调用一次；连接失败时不调用，
/// 所以断网不会抹掉已有的限流记录，响应体损坏也不会留住它。
pub(super) async fn get_json(
    url: &str,
    api_key: &str,
    on_headers: impl FnOnce(RateLimitSignal<'_>),
) -> Result<Value, GetError> {
    let client = reqwest::Client::builder()
        .redirect(redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|_| GetError::Upstream)?;
    let response = client
        .get(url)
        .header(ACCEPT, "application/json")
        .bearer_auth(api_key)
        .send()
        .await
        .map_err(|_| GetError::Upstream)?;
    let status = response.status();
    if status == StatusCode::TOO_MANY_REQUESTS {
        let retry_after = response
            .headers()
            .get(RETRY_AFTER)
            .and_then(|value| value.to_str().ok());
        on_headers(RateLimitSignal::Limited { retry_after });
        return Err(GetError::RateLimited);
    }
    on_headers(RateLimitSignal::Clear);
    match status {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => return Err(GetError::KeyRejected),
        status if status.is_server_error() => return Err(GetError::Upstream),
        status if !status.is_success() => return Err(GetError::UnexpectedStatus),
        _ => {}
    }
    let bytes = read_body(response, MAX_RESPONSE_BYTES)
        .await
        .map_err(|error| match error {
            BodyError::Transport => GetError::Upstream,
            BodyError::TooLarge => GetError::Schema,
        })?;
    serde_json::from_slice(&bytes).map_err(|_| GetError::Schema)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn serve_once(response: Vec<u8>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback server");
        let url = format!("http://{}/", listener.local_addr().expect("address"));
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept request");
            let _ = stream.read(&mut [0; 4096]);
            let _ = stream.write_all(&response);
        });
        url
    }

    fn get(response: &str) -> (Result<Value, GetError>, Vec<String>) {
        let url = serve_once(response.as_bytes().to_vec());
        get_url(&url)
    }

    fn get_url(url: &str) -> (Result<Value, GetError>, Vec<String>) {
        let mut signals = Vec::new();
        let result = tauri::async_runtime::block_on(get_json(url, "test-key", |signal| {
            signals.push(match signal {
                RateLimitSignal::Limited { retry_after } => format!("limited {retry_after:?}"),
                RateLimitSignal::Clear => "clear".to_string(),
            })
        }));
        (result, signals)
    }

    #[test]
    fn rate_limit_signal_follows_headers_but_not_the_body() {
        let clear = vec!["clear".to_string()];
        assert_eq!(
            get("HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\n{\"a\":1}"),
            (Ok(serde_json::json!({"a": 1})), clear.clone())
        );
        // 响应体断在中途或不是 JSON，限流记录照样已经解除。
        assert_eq!(
            get("HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\n{"),
            (Err(GetError::Upstream), clear.clone())
        );
        assert_eq!(
            get("HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\n{"),
            (Err(GetError::Schema), clear.clone())
        );
        for (status, error) in [
            ("401 Unauthorized", GetError::KeyRejected),
            ("403 Forbidden", GetError::KeyRejected),
            ("503 Service Unavailable", GetError::Upstream),
            ("404 Not Found", GetError::UnexpectedStatus),
            ("302 Found", GetError::UnexpectedStatus),
        ] {
            let response = format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\n\r\n");
            assert_eq!(get(&response), (Err(error), clear.clone()), "{status}");
        }
        assert_eq!(
            get("HTTP/1.1 429 Too Many Requests\r\nRetry-After: 30\r\nContent-Length: 0\r\n\r\n"),
            (
                Err(GetError::RateLimited),
                vec!["limited Some(\"30\")".to_string()]
            )
        );
    }

    #[test]
    fn connect_failure_sends_no_rate_limit_signal() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("reserve port");
        let url = format!("http://{}/", listener.local_addr().expect("address"));
        drop(listener);
        assert_eq!(get_url(&url), (Err(GetError::Upstream), Vec::new()));
    }

    #[test]
    fn body_reader_stops_at_the_cap() {
        let read = |response: &str, cap: usize| {
            let url = serve_once(response.as_bytes().to_vec());
            tauri::async_runtime::block_on(async {
                let response = reqwest::get(url).await.expect("response headers");
                read_body(response, cap).await
            })
        };
        let sized = "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nbody";
        assert_eq!(read(sized, 4), Ok(b"body".to_vec()));
        assert_eq!(read(sized, 3), Err(BodyError::TooLarge));
        // 没有声明长度时靠实际字节数拦住。
        let chunked =
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nbo\r\n2\r\ndy\r\n0\r\n\r\n";
        assert_eq!(read(chunked, 4), Ok(b"body".to_vec()));
        assert_eq!(read(chunked, 3), Err(BodyError::TooLarge));
        let truncated = "HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nbody";
        assert_eq!(read(truncated, 9), Err(BodyError::Transport));
    }
}
