use crate::app_paths::AppContext;
use crate::cloud_session::{
    acquire_current_cloud_session, CloudConfig, CloudSession, CloudSessionUseLease,
};
use crate::cloud_sync::sync_history_guard::HistoryGuard;
use crate::db;
use crate::device_identity::for_db_or_unknown;

/// 一次云端同步的完整上下文（草案见 `docs/architecture/sync-session-design.md`）。
///
/// 构造它就意味着「已经拿到单飞守卫」；阶段函数接收 `&SyncSession` 即可，不必再各传五六个
/// 位置参数。`app` 不在里面：它是进程级句柄、按引用传，不属于某一次同步的状态。
pub(super) struct SyncSession {
    pub(super) db_path: std::path::PathBuf,
    pub(super) config: CloudConfig,
    pub(super) session: CloudSession,
    pub(super) session_lease: CloudSessionUseLease,
    pub(super) fallback_machine: String,
    pub(super) history_guard: HistoryGuard,
    /// 单飞守卫。**声明在最后**：Rust 按声明顺序析构字段，放最后才是最后释放——
    /// 其它字段（尤其是 `session_lease`）都还活着的时候，别的同步进不来。
    _flight: tokio::sync::MutexGuard<'static, ()>,
}

impl SyncSession {
    /// 取得本次同步的全部上下文。调用方必须先持有单飞守卫。
    pub(super) async fn begin(
        app: &AppContext,
        flight: tokio::sync::MutexGuard<'static, ()>,
    ) -> Result<Self, String> {
        let (config, session_lease) = acquire_current_cloud_session(app).await?;
        let session = config
            .session
            .clone()
            .ok_or_else(|| "Please sign in to Supabase first.".to_string())?;
        let db_path = app.db_path();
        db::init_db(&db_path).map_err(|e| e.to_string())?;
        let fallback_machine = for_db_or_unknown(&db_path);
        let history_guard = HistoryGuard::load(&db_path)?;
        Ok(Self {
            db_path,
            config,
            session,
            session_lease,
            fallback_machine,
            history_guard,
            _flight: flight,
        })
    }
}
