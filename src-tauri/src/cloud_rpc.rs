// 云端 RPC 发布的公共骨架：错误类型、有界读取、失败解释。
//
// `routing_publish` 与 `usage_dimensions_publish` 各自发布一组云端 RPC，两条路径的
// **错误语义完全一样**：PGRST202 表示函数未部署；账号在请求发出前变了要区分；用户关了开关要
// 区分；其余是带一句话的失败。此前这三样（`RpcError` 枚举、`read_bounded`、`classify_failure`
// 的骨架）在两个文件里各写一份——枚举多一个变体就要两处同步，而漏掉的那处不会编译失败，
// 只会让某条路径把「未部署」当成普通失败重试。
//
// 差异保留在调用方：**哪些服务端错误码算「我们认得的」是各 RPC 自己的知识**，
// 因此 `classify_failure` 收一个谓词，而不是把两份清单合并成一份。

use serde::Serialize;
use serde_json::Value;

/// 一次云端 RPC 的失败分类。
///
/// 带 `Serialize` 是因为路由同步把它直接放进对前端的载荷（camelCase 变体名）；
/// 其它发布路径不序列化它，派生出来的实现不会被用到，也不会报未使用。
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum RpcError {
    /// 云端还没有这个函数（PGRST202）：不是故障，是「服务器版本旧」。
    #[default]
    NotDeployed,
    /// The signed-in account is not the one the request was built for.
    AccountChanged,
    /// The switch changed before the request left.
    Cancelled,
    Failed(String),
}

/// 有界读取响应体：超过上限就判失败，绝不把整段流读进内存。
pub(crate) async fn read_bounded(
    response: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, RpcError> {
    let mut response = response;
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| RpcError::Failed(format!("读取云端回应失败：{}", error.without_url())))?
    {
        if body.len() + chunk.len() > max_bytes {
            return Err(RpcError::Failed("云端回应过大".to_string()));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// 把一次失败的 HTTP 响应解释成 [`RpcError`]。
///
/// `known` 由各 RPC 提供：只有它认得自己那组服务端错误码，别的文本一律折叠成 `HTTP {status}`
/// ——**不能把任意服务端文本原样透给用户**。
pub(crate) fn classify_failure(status: u16, body: &[u8], known: impl Fn(&str) -> bool) -> RpcError {
    let parsed: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let code = parsed.get("code").and_then(Value::as_str).unwrap_or("");
    if code == "PGRST202" {
        return RpcError::NotDeployed;
    }
    let message = parsed
        .get("message")
        .and_then(Value::as_str)
        .filter(|message| known(message))
        .map(str::to_string)
        .unwrap_or_else(|| format!("HTTP {status}"));
    RpcError::Failed(message)
}
