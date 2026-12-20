//! 在阻塞线程池上跑一段同步代码，并把 `JoinError` 映射成调用方给的说法。
//!
//! `project_index::run_blocking` 与 `local_backup::blocking` 此前各写一份**逐字相同**的
//! 三行（`spawn_blocking(job).await.map_err(JoinError → 文案)?`），只有文案不同：
//! 前者给稳定错误码 `project_index_task_failed`（供调用方按码分支），
//! 后者给带原文的 `备份任务异常结束：{error}`（给用户看）。
//!
//! 「异步任务 panic 或被取消」这件事只有一个答案——它不是业务失败，是**基础设施层失败**；
//! 两处各写一遍时，改错其中一处不会有人发现。

///
/// @param job 同步任务，返回 `Result<T, String>`
/// @param joinError `JoinError` 时给用户的说法（各模块的措辞不同，是有意的）
pub(crate) async fn run_blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
    join_error: impl FnOnce(tauri::Error) -> String,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(join_error)?
}
