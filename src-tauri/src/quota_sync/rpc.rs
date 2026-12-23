//! 云端额度的 RPC 传输：会话围栏、有界读取、错误分类。
//!
//! 从 `quota_sync/mod.rs` 切出的第二块。这一层只关心**怎么把一次 HTTP 调用做完而不出错**：
//!
//! - **会话围栏**（`QuotaRpcSessionFence`）：每次登录会话有一个代号；请求途中用户登出或换号，
//!   迟到的响应必须被丢弃，而不是写进新账号的缓存；
//! - **有界读取**：响应体上限、`Content-Length` 先行判断、分块累积，避免一次异常响应把内存吃光；
//! - **错误分类**（`QuotaRpcError`）：把「网络失败 / 未授权 / 服务端拒绝 / 响应损坏」分开，
//!   上层据此决定重试、重新授权还是标记为不可得。

#[cfg(test)]
use std::sync::atomic::Ordering;
#[cfg(test)]
use std::sync::Arc;

use crate::app_paths::AppContext;
use crate::quota_sync_state::{CloudIdentity, QuotaRpcError};

pub(super) const MAX_RPC_RESPONSE_BYTES: usize = 128 * 1024;
pub(super) const MAX_ERROR_RESPONSE_BYTES: usize = 8 * 1024;
pub(super) const MAX_CLEAR_METADATA_BYTES: usize = 1024;

pub(super) struct QuotaRpcSessionFence {
    pub(super) app: AppContext,
    pub(super) lease: crate::cloud_session::CloudSessionUseLease,
}

pub(super) struct QuotaRpcContext {
    pub(super) identity: CloudIdentity,
    pub(super) supabase_key: String,
    pub(super) access_token: String,
    pub(super) client: reqwest::Client,
    pub(super) session_fence: Option<QuotaRpcSessionFence>,
    #[cfg(test)]
    pub(super) test_session_generation: Option<(Arc<std::sync::atomic::AtomicU64>, u64)>,
    #[cfg(test)]
    pub(super) before_clear_authorization: Option<Arc<dyn Fn() + Send + Sync>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum BoundedReadError {
    Transport,
    TooLarge,
}

pub(super) fn append_bounded(
    buffer: &mut Vec<u8>,
    chunk: &[u8],
    cap: usize,
) -> Result<(), BoundedReadError> {
    if chunk.len() > cap.saturating_sub(buffer.len()) {
        return Err(BoundedReadError::TooLarge);
    }
    buffer.extend_from_slice(chunk);
    Ok(())
}

pub(super) fn content_length_exceeds_cap(content_length: Option<u64>, cap: usize) -> bool {
    content_length.is_some_and(|length| length > cap as u64)
}

pub(super) async fn read_response_bounded(
    mut response: reqwest::Response,
    cap: usize,
) -> Result<Vec<u8>, BoundedReadError> {
    if content_length_exceeds_cap(response.content_length(), cap) {
        return Err(BoundedReadError::TooLarge);
    }
    let mut body =
        Vec::with_capacity(response.content_length().unwrap_or(0).min(cap as u64) as usize);
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| BoundedReadError::Transport)?
    {
        append_bounded(&mut body, &chunk, cap)?;
    }
    Ok(body)
}

impl QuotaRpcSessionFence {
    fn ensure_current(&self) -> Result<(), QuotaRpcError> {
        self.lease
            .ensure_current(&self.app)
            .map_err(|_| QuotaRpcError::Superseded)
    }

    fn commit_if_current<T>(
        &self,
        mutation: impl FnOnce() -> Result<T, QuotaRpcError>,
    ) -> Result<T, QuotaRpcError> {
        let mut result = None;
        self.lease
            .commit_if_current(&self.app, || {
                result = Some(mutation());
                Ok(())
            })
            .map_err(|_| QuotaRpcError::Superseded)?;
        result.unwrap_or(Err(QuotaRpcError::InvalidResponse))
    }
}

impl QuotaRpcContext {
    pub(super) fn ensure_session_current(&self) -> Result<(), QuotaRpcError> {
        #[cfg(test)]
        if self
            .test_session_generation
            .as_ref()
            .is_some_and(|(generation, captured)| generation.load(Ordering::SeqCst) != *captured)
        {
            return Err(QuotaRpcError::Superseded);
        }
        self.session_fence
            .as_ref()
            .map_or(Ok(()), QuotaRpcSessionFence::ensure_current)
    }

    pub(super) fn commit_if_session_current<T>(
        &self,
        mutation: impl FnOnce() -> Result<T, QuotaRpcError>,
    ) -> Result<T, QuotaRpcError> {
        self.ensure_session_current()?;
        match self.session_fence.as_ref() {
            Some(fence) => fence.commit_if_current(mutation),
            None => mutation(),
        }
    }
}
