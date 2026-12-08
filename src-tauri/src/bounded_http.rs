//! 带大小上限的 HTTP 响应体读取。
//!
//! commands/price_feed（在线价格表）与 models_dev（模型目录）此前各写一遍**逐字相同**的
//! 约 20 行：GET → 查状态 → 查 Content-Length → 流式读 chunk 并累计字节数上限。
//!
//! 这段最容易写错的是**两道上限检查**——先看 Content-Length、再在流式读取里累计。
//! 只写第一道时，chunked 响应（没有 Content-Length）会一路读进内存；
//! 只写第二道时，超大响应会先被整个读进来才检查。两种漏法都不会报错，
//! 只在对方服务器用 chunked 传输时暴露。

/// 读一份有大小上限的 HTTP 响应体。
///
/// label 只出现在错误文案里（price_feed 说「服务器 / 响应」、models_dev 说「接口 / 接口响应」），
/// 各调用方保持自己的说法。
pub(crate) async fn fetch_bounded_bytes(
    client: &reqwest::Client,
    url: &str,
    max_bytes: usize,
    label: &str,
) -> Result<Vec<u8>, String> {
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("网络请求失败：{error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("{label}返回 HTTP {status}"));
    }
    // 第一道上限：声明了 Content-Length 就先拒绝，不必开始读。
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err(format!("{label}响应超过允许大小"));
    }
    // 第二道上限：chunked 响应没有 Content-Length，只能边读边累计。
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("读取响应失败：{error}"))?
    {
        if bytes.len().saturating_add(chunk.len()) > max_bytes {
            return Err(format!("{label}响应超过允许大小"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
