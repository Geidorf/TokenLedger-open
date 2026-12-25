//! 带大小上限的 HTTP 响应体读取。
//!
//! 最容易写错的是**两道上限检查**——先看 Content-Length、再在流式读取里累计。
//! 只写第一道时，chunked 响应（没有 Content-Length）会一路读进内存；
//! 只写第二道时，声明超大的响应也要先读到上限才拒绝。两种漏法都不会报错，
//! 只在对方服务器用 chunked 传输时暴露。

/// 读取失败的两种原因；文案由调用方给，传输错误是否带 URL 也由调用方决定。
#[derive(Debug)]
pub(crate) enum BodyError {
    Transport(reqwest::Error),
    TooLarge,
}

/// 读完响应体，超过 `cap` 字节就停下报错，绝不返回截断的内容。
pub(crate) async fn read_body(
    mut response: reqwest::Response,
    cap: usize,
) -> Result<Vec<u8>, BodyError> {
    if response
        .content_length()
        .is_some_and(|length| length > cap as u64)
    {
        return Err(BodyError::TooLarge);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(BodyError::Transport)? {
        if chunk.len() > cap.saturating_sub(body.len()) {
            return Err(BodyError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// 只读响应体的开头：`enough` 说够了、读到 `cap` 字节、对方结束、出错或总共等过 `wait`
/// 就停（不是每段重新计时，否则一直发空白的上游能把请求拖住）。余下的仍留在 `response` 里，由调用方接着转发；最多多出一个网络分段。
pub(crate) async fn read_head(
    response: &mut reqwest::Response,
    cap: usize,
    wait: std::time::Duration,
    enough: impl Fn(&[u8]) -> bool,
) -> Vec<u8> {
    let deadline = tokio::time::Instant::now() + wait;
    let mut head = Vec::new();
    while head.len() < cap && !enough(&head) {
        match tokio::time::timeout_at(deadline, response.chunk()).await {
            Ok(Ok(Some(chunk))) => head.extend_from_slice(&chunk),
            _ => break,
        }
    }
    head
}

/** `Retry-After` 的上限：一天。超过一天的重试窗口等价于「今天别再试」，不必照抄上游数值。 */
pub(crate) const MAX_RETRY_AFTER_SECONDS: u64 = 24 * 60 * 60;

/// 解析 `Retry-After`：秒数或 RFC 2822 时间点，超过上限按上限算，过去的时刻表示不再等待。
///
/// 余额 Provider 与自定义额度端点都会读这个响应头，两边此前各写一份相同实现：
/// 任一处改了上限或对不合法值的处理，同一个上游在两条路径上就会表现出不同的重试节奏。
pub(crate) fn retry_after_seconds(
    value: Option<&str>,
    now: chrono::DateTime<chrono::Utc>,
) -> Option<u64> {
    let value = value?.trim();
    if let Ok(seconds) = value.parse::<u64>() {
        return Some(seconds.min(MAX_RETRY_AFTER_SECONDS));
    }
    let retry_at = chrono::DateTime::parse_from_rfc2822(value)
        .ok()?
        .with_timezone(&chrono::Utc);
    let seconds = retry_at.signed_duration_since(now).num_seconds();
    (seconds > 0).then_some((seconds as u64).min(MAX_RETRY_AFTER_SECONDS))
}

/// GET 一份有大小上限的公开资源。
///
/// label 只出现在错误文案里（price_feed 说「服务器 / 响应」、models_dev 说「接口 / 接口响应」），
/// 各调用方保持自己的说法。
pub(crate) async fn fetch_bounded_bytes(
    client: &reqwest::Client,
    url: &str,
    max_bytes: usize,
    label: &str,
) -> Result<Vec<u8>, String> {
    fetch_bounded_bytes_if_found(client, url, max_bytes, label)
        .await?
        .ok_or_else(|| {
            msg!(
                "{label}返回 HTTP {}",
                "{label} returned HTTP {}",
                reqwest::StatusCode::NOT_FOUND
            )
        })
}

/// 同 [`fetch_bounded_bytes`]，但把 HTTP 404 单独报成 `Ok(None)`：调用方可以把
/// 「对方还没有这份文件」与真正的故障分开处理。
pub(crate) async fn fetch_bounded_bytes_if_found(
    client: &reqwest::Client,
    url: &str,
    max_bytes: usize,
    label: &str,
) -> Result<Option<Vec<u8>>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| msg!("网络请求失败：{error}", "Network request failed: {error}"))?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(msg!(
            "{label}返回 HTTP {status}",
            "{label} returned HTTP {status}"
        ));
    }
    read_body(response, max_bytes)
        .await
        .map(Some)
        .map_err(|error| match error {
            BodyError::Transport(error) => msg!(
                "读取响应失败：{error}",
                "Could not read the response: {error}"
            ),
            BodyError::TooLarge => msg!(
                "{label}响应超过允许大小",
                "The response from {label} is larger than allowed"
            ),
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    fn serve(reply: &'static str, cap: usize) -> Result<Vec<u8>, BodyError> {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0_u8; 1024]);
            // 客户端超限后会提前断开，写失败不算错。
            let _ = stream.write_all(reply.as_bytes());
        });
        let body = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            read_body(client.get(url).send().await.unwrap(), cap).await
        });
        server.join().unwrap();
        body
    }

    #[test]
    fn a_declared_length_over_the_cap_is_refused_before_the_body_arrives() {
        // 声明 9 字节却一个字节都不发：只有先看 Content-Length 才会报超限，而不是传输中断。
        let reply = "HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n";
        assert!(matches!(serve(reply, 8), Err(BodyError::TooLarge)));
    }

    #[test]
    fn a_trickling_body_cannot_stretch_the_wait_for_its_head() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0_u8; 1024]);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n");
            // 每段间隔都短于总等待；客户端断开后写失败就停。
            for _ in 0..60 {
                if stream.write_all(b"1\r\n \r\n").is_err() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
        });
        let waited = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            let mut response = client.get(url).send().await.unwrap();
            let started = std::time::Instant::now();
            let wait = std::time::Duration::from_millis(200);
            read_head(&mut response, 1024, wait, |_| false).await;
            started.elapsed()
        });
        server.join().unwrap();
        assert!(waited < std::time::Duration::from_secs(2), "{waited:?}");
    }

    #[test]
    fn a_chunked_body_is_counted_as_it_arrives() {
        let reply = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\
                     5\r\nabcde\r\n4\r\nfghi\r\n0\r\n\r\n";
        assert!(matches!(serve(reply, 8), Err(BodyError::TooLarge)));
        assert_eq!(serve(reply, 9).unwrap(), b"abcdefghi");
    }

    #[test]
    fn exactly_the_cap_is_accepted_and_a_cut_body_is_an_error() {
        let whole = "HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nabcdefgh";
        assert_eq!(serve(whole, 8).unwrap(), b"abcdefgh");
        let cut = "HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nabcd";
        assert!(matches!(serve(cut, 8), Err(BodyError::Transport(_))));
    }
}
