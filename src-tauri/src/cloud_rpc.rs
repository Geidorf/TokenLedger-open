// 云端 RPC 发布的公共骨架：错误类型、有界读取、失败解释，以及快照类 RPC 的一次调用。
//
// 路由快照、预算快照与用量维度各自发布一组云端 RPC，**错误语义完全一样**：PGRST202 表示函数
// 未部署；账号在请求发出前变了要区分；用户关了开关要区分；其余是带一句话的失败。各写一份时，
// 漏掉的那处不会编译失败，只会让某条路径把「未部署」当成普通失败重试。
//
// 差异保留在调用方：**哪些服务端错误码算「我们认得的」是各 RPC 自己的知识**，
// 因此 `classify_failure` 收一个谓词，而不是把两份清单合并成一份。

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::app_paths::AppContext;
use crate::bounded_http::{read_body, BodyError};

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
    read_body(response, max_bytes).await.map_err(|error| {
        RpcError::Failed(match error {
            BodyError::Transport(error) => msg!(
                "读取云端回应失败：{}",
                "Could not read the cloud response: {}",
                error.without_url()
            ),
            BodyError::TooLarge => msg!("云端回应过大", "The cloud response is too large"),
        })
    })
}

/// 把一次失败的 HTTP 响应解释成 [`RpcError`]。
///
/// `known` 由各 RPC 提供：只有它认得自己那组服务端错误码，别的文本一律折叠成 `HTTP {status}`
/// ——**不能把任意服务端文本原样透给用户**。
pub(crate) fn classify_failure(status: u16, body: &[u8], known: impl Fn(&str) -> bool) -> RpcError {
    if crate::cloud_session::is_function_not_found(body) {
        return RpcError::NotDeployed;
    }
    let parsed: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let message = parsed
        .get("message")
        .and_then(Value::as_str)
        .filter(|message| known(message))
        .map(str::to_string)
        .unwrap_or_else(|| format!("HTTP {status}"));
    RpcError::Failed(message)
}

/// 路由与预算两份快照的回应都只有几十字节。
const SNAPSHOT_RESPONSE_BYTES: usize = 8 * 1024;

/// 以 `expected_user` 的身份调用一次快照类 RPC。
///
/// 设备 ID 与条目 ID 都用账号加了盐，请求只能在构建它的那个账号下发出：发送前核对账号与租约，
/// 收完回应再核对一次租约。`still_wanted` 在请求离开前最后问一次开关；`known` 见 [`classify_failure`]。
///
/// `usage_dimensions_publish` 另有自己的一份：它要把租约交还给调用方、发出后还要再问一次开关，
/// 错误文案也更短。
pub(crate) async fn call_rpc(
    app: &AppContext,
    expected_user: &str,
    function: &str,
    body: Value,
    still_wanted: &(dyn Fn() -> bool + Send + Sync),
    known: impl Fn(&str) -> bool,
) -> Result<Value, RpcError> {
    let (config, lease) = crate::cloud_session::acquire_current_cloud_session(app)
        .await
        .map_err(RpcError::Failed)?;
    let session = config
        .session
        .as_ref()
        .filter(|session| session.user_id == expected_user)
        .ok_or(RpcError::AccountChanged)?;
    let client = crate::cloud_session::cloud_client_builder(Duration::from_secs(10))
        .build()
        .map_err(|error| RpcError::Failed(error.to_string()))?;
    lease.ensure_current(app).map_err(RpcError::Failed)?;
    if !still_wanted() {
        return Err(RpcError::Cancelled);
    }
    let response = crate::cloud_session::rpc_request(
        &client,
        &config.supabase_url,
        &config.supabase_key,
        &session.access_token,
        function,
        &body,
    )
    .send()
    .await
    .map_err(|error| {
        RpcError::Failed(msg!(
            "连接云端失败：{}",
            "Could not connect to the cloud: {}",
            error.without_url()
        ))
    })?;
    let status = response.status().as_u16();
    let bytes = read_bounded(response, SNAPSHOT_RESPONSE_BYTES).await?;
    lease.ensure_current(app).map_err(RpcError::Failed)?;
    if !(200..300).contains(&status) {
        return Err(classify_failure(status, &bytes, known));
    }
    Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

/// 本机云配置里的账号，不碰网络。读不出文件才是 `None`；已退出登录读作空字符串。
pub(crate) fn stored_user(app: &AppContext) -> Option<String> {
    let config = crate::cloud_session::load_cloud_config_file(app).ok()?;
    Some(
        config
            .session
            .map(|session| session.user_id)
            .unwrap_or_default(),
    )
}
