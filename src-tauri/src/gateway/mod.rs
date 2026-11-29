//! Local model gateway (T10.263): one OpenAI-compatible endpoint on
//! 127.0.0.1 that routes `provider_id/model` to the configured upstream,
//! converts Responses requests for Chat-only providers, and keeps a usage
//! ledger. Agents only ever see the local token, never a provider key.

mod agent_config;
mod agents;
mod anthropic;
mod codex_config;
mod content_capture;
mod content_sampling;
pub(crate) mod content_sampling_commands;
mod context_size;
mod convert;
mod gemini;
mod health;
mod ledger;
mod legacy_restore;
mod policy;
mod probe;
pub mod request_log;
mod routing;
mod routing_health;
mod server;
mod store;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use serde::{Deserialize, Serialize};

pub use agent_config::{AgentApplyResult, AgentInspection, AgentPreview, AgentRestoreResult};
use agent_config::{AgentConfig, AgentTarget};
use codex_config::CodexTarget;
pub(crate) use codex_config::{atomic_write, line_diff, version};
pub use codex_config::{
    CodexApplyResult, CodexConfig, CodexInspection, CodexPreview, CodexRestoreResult,
};
pub(crate) use content_sampling::SamplingActivity;
#[cfg(test)]
pub use content_sampling::SamplingMode;
pub use content_sampling::{ContentSample, SamplingInput, SamplingStatus};
pub use health::HealthReport;
pub(crate) use ledger::accounting;
pub(crate) use ledger::attempt_outcomes_since;
use ledger::Ledger;
pub use ledger::{ContextSize, LedgerRecord};
pub use probe::ProbeSettings;
use probe::Prober;
use routing::Router;
pub use routing::{CoolingMember, RouteDecision, RoutingGroup};
#[cfg(test)]
pub(crate) use routing::{MemberTrace, RouteAttempt as RouteDecisionAttempt};
use routing_health::RoutingHealth;
#[cfg(test)]
pub use store::MemorySecrets;
use store::{ensure_local_token, provider_account, ProviderStore};
pub(crate) use store::{load_providers_readonly, read_provider_key};
pub use store::{
    valid_id, validate_provider, AuthMode, KeyringSecrets, ProviderRecord, SecretStore, WireApi,
};

pub const DEFAULT_PORT: u16 = 3462;
const MAX_KEY_LENGTH: usize = 4096;
/// Providers probed at the same time in one round.
const PROBE_CONCURRENCY: usize = 4;

pub struct Shared {
    providers: RwLock<Vec<ProviderRecord>>,
    secrets: Arc<dyn SecretStore>,
    ledger: Ledger,
    router: Router,
    routing_health: RoutingHealth,
    prober: Arc<Prober>,
    sampling: Arc<content_sampling::ContentSampling>,
}

enum RunState {
    Stopped,
    Running { port: u16, token_hint: String },
    Failed(String),
}

struct ListenerRun {
    task: tauri::async_runtime::JoinHandle<()>,
    gate: Arc<AtomicBool>,
    listener: Arc<server::ListenerOwner>,
}

pub struct Gateway {
    shared: Arc<Shared>,
    dir: PathBuf,
    store: ProviderStore,
    port: AtomicU16,
    state: Mutex<RunState>,
    load_error: Option<String>,
    /// 模型接入总开关（U-112）；为假时不监听。启动时由 lib.rs 按设置写入。
    enabled: AtomicBool,
    /// 临时暂停开关；为真时不监听但不修改总开关。
    paused: AtomicBool,
    /// Taken and aborted under the `state` lock.
    listener: Mutex<Option<ListenerRun>>,
    prober: Arc<Prober>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayStatus {
    pub running: bool,
    pub paused: bool,
    pub port: u16,
    pub base_url: Option<String>,
    pub token_hint: Option<String>,
    pub error: Option<String>,
    pub provider_count: usize,
    pub enabled_count: usize,
}

/// Read-only routing view for the live routing stage in the widget windows.
/// Carries only what the stage draws: no session ids, error bodies, decision
/// details, token counts or endpoints.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeed {
    pub running: bool,
    pub decisions: Vec<RoutingFeedDecision>,
    pub requests: Vec<RoutingFeedRequest>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeedDecision {
    pub ts: String,
    pub request_id: String,
    pub group: String,
    pub chosen: Option<String>,
    pub attempts: Vec<RoutingFeedAttempt>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeedAttempt {
    pub member: String,
    pub outcome: &'static str,
    pub status: Option<u16>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingFeedRequest {
    pub ts: String,
    pub request_id: String,
    pub logical_request_id: Option<String>,
    pub agent: Option<String>,
    pub provider: String,
    pub requested_model: String,
    pub upstream_model: String,
    pub group: Option<String>,
    pub status: u16,
    pub ok: bool,
}

impl From<RouteDecision> for RoutingFeedDecision {
    fn from(decision: RouteDecision) -> Self {
        Self {
            ts: decision.ts,
            request_id: decision.request_id,
            group: decision.group,
            chosen: decision.chosen,
            attempts: decision
                .attempts
                .into_iter()
                .map(|attempt| RoutingFeedAttempt {
                    member: attempt.member,
                    outcome: attempt.outcome,
                    status: attempt.status,
                })
                .collect(),
        }
    }
}

impl From<LedgerRecord> for RoutingFeedRequest {
    fn from(record: LedgerRecord) -> Self {
        Self {
            ts: record.ts,
            request_id: record.request_id,
            logical_request_id: record.logical_request_id,
            agent: record.agent,
            provider: record.provider,
            requested_model: record.requested_model,
            upstream_model: record.upstream_model,
            group: record.group,
            status: record.status,
            ok: record.ok,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderView {
    #[serde(flatten)]
    pub record: ProviderRecord,
    pub has_key: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetProviderKeyInput {
    pub id: String,
    pub key: String,
}

impl std::fmt::Debug for SetProviderKeyInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SetProviderKeyInput")
            .field("id", &self.id)
            .field("key", &crate::redact::Hidden(&self.key))
            .finish()
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexApplyInput {
    pub model: String,
    /// `beforeVersion` from the preview; a mismatch means the file changed.
    pub expected_version: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentApplyInput {
    pub agent: String,
    pub model: String,
    /// `beforeVersion` from the preview; a mismatch means a file changed.
    pub expected_version: Option<String>,
}

impl Gateway {
    pub fn new(dir: &Path, secrets: Arc<dyn SecretStore>, port: u16) -> Self {
        let store = ProviderStore::new(dir);
        let (providers, load_error) = match store.load() {
            Ok(providers) => (providers, None),
            Err(error) => (Vec::new(), Some(error)),
        };
        let router = Router::new(dir);
        let load_error = load_error.or_else(|| router.load_error.clone());
        let prober = Arc::new(Prober::new(dir));
        // 端口不在构造期清洗：`0` 在这里是**合法哨兵**，表示「让操作系统挑一个临时端口」，
        // 测试与「还没写入设置」的首次启动都靠它。把 `0` 夹成 `DEFAULT_PORT` 会让同一进程内
        // 所有网关实例抢同一个固定端口（真实回归：gateway::tests 里 11 条用例因此 EADDRINUSE）。
        // 端口合法性由设置入口把关（`update_gateway_port` 与 `Gateway::set_port`）。
        Self {
            shared: Arc::new(Shared {
                providers: RwLock::new(providers),
                sampling: Arc::new(content_sampling::ContentSampling::new(
                    dir,
                    Arc::clone(&secrets),
                )),
                secrets,
                ledger: Ledger::new(dir),
                router,
                routing_health: RoutingHealth::default(),
                prober: prober.clone(),
            }),
            dir: dir.to_path_buf(),
            store,
            port: AtomicU16::new(port),
            state: Mutex::new(RunState::Stopped),
            load_error,
            enabled: AtomicBool::new(true),
            paused: AtomicBool::new(false),
            listener: Mutex::new(None),
            prober,
        }
    }

    /// Turning the switch off stops listening at once; turning it on starts
    /// under the usual rule (at least one enabled provider).
    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::SeqCst);
        if enabled {
            self.start_if_needed();
        } else {
            self.stop();
        }
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
        if paused {
            self.stop();
        } else if self.enabled.load(Ordering::SeqCst) {
            self.start_if_needed();
        }
    }

    pub fn set_port(&self, port: u16) -> Result<u16, String> {
        if port < 1024 {
            return Err("端口必须大于等于 1024".to_string());
        }
        let current_port = self.port.load(Ordering::SeqCst);
        if current_port == port {
            return Ok(port);
        }
        let was_running = matches!(
            *self
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            RunState::Running { .. }
        );
        let should_restart = was_running
            || (self.enabled.load(Ordering::SeqCst) && !self.paused.load(Ordering::SeqCst));
        if should_restart {
            match std::net::TcpListener::bind(("127.0.0.1", port)) {
                Ok(probe_listener) => drop(probe_listener),
                Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
                    return Err(format!(
                        "端口 {port} 已被本机其他程序占用，请更换端口或先关闭占用程序"
                    ));
                }
                Err(error) => {
                    return Err(format!("端口 {port} 不可用：{error}"));
                }
            }
        }
        self.port.store(port, Ordering::SeqCst);
        if should_restart {
            self.stop();
            self.start_if_needed();
        }
        Ok(port)
    }

    pub fn restore_connected_agents(&self) -> Result<usize, String> {
        let mut restored = 0usize;
        if self
            .dir
            .join("codex-backup-v1")
            .join("manifest.json")
            .is_file()
        {
            CodexConfig::discover(&self.dir)?.restore(false)?;
            restored += 1;
        }
        let agent_backup_root = self.dir.join("agent-backup-v1");
        if let Ok(entries) = std::fs::read_dir(&agent_backup_root) {
            for entry in entries.flatten() {
                if entry.path().join("manifest.json").is_file() {
                    if let Some(agent) = entry.file_name().to_str() {
                        self.agent_config(agent)?.restore(false)?;
                        restored += 1;
                    }
                }
            }
        }
        Ok(restored)
    }

    fn stop(&self) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(run) = self
            .listener
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take()
        {
            run.gate.store(false, Ordering::SeqCst);
            run.listener.close();
            run.task.abort();
        }
        *state = RunState::Stopped;
    }

    /// 升级迁移用（U-112）：Codex 或任一 Agent 留有未恢复的网关备份清单时视为使用中。
    /// 仅导入或启用过供应商但未接管任何 Agent 配置时不算使用中；只看本应用的数据目录，
    /// 不读 Agent 自己的配置文件。
    pub fn was_in_use(&self) -> bool {
        let manifest = "manifest.json";
        self.dir.join("codex-backup-v1").join(manifest).is_file()
            || std::fs::read_dir(self.dir.join("agent-backup-v1")).is_ok_and(|entries| {
                entries
                    .flatten()
                    .any(|entry| entry.path().join(manifest).is_file())
            })
    }

    /// 有没有至少一个启用的供应商；没有时 `start_if_needed` 不会启动监听。
    pub fn has_enabled_provider(&self) -> bool {
        self.providers().iter().any(|provider| provider.enabled)
    }

    fn providers(&self) -> Vec<ProviderRecord> {
        self.shared
            .providers
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    /// Recover only application-owned pending journals. With no journal this
    /// never discovers or opens an Agent's configuration.
    pub fn recover_pending_configs(&self) -> Result<(), String> {
        use agent_config::transaction;
        if transaction::pending(&self.dir.join("codex-backup-v1"))? {
            CodexConfig::discover(&self.dir)?.recover_pending()?;
        }
        for agent in [
            "opencode",
            "crush",
            "gemini-cli",
            "pi",
            "kimi-cli",
            "hermes",
            "goose",
            "omp",
            "zed",
            "claude-code",
            "oh-my-opencode",
            "minimax-code",
        ] {
            if transaction::pending(&self.dir.join("agent-backup-v1").join(agent))? {
                self.agent_config(agent)?.recover_pending()?;
            }
        }
        Ok(())
    }

    /// Starts listening once at least one provider is enabled; a no-op when
    /// already running or when model access is switched off.
    pub fn start_if_needed(&self) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !self.enabled.load(Ordering::SeqCst)
            || self.paused.load(Ordering::SeqCst)
            || matches!(*state, RunState::Running { .. })
            || !self.providers().iter().any(|provider| provider.enabled)
        {
            return;
        }
        if let Err(error) = self.recover_pending_configs() {
            *state = RunState::Failed(format!("未完成的配置事务需要处理：{error}"));
            return;
        }
        let token = match ensure_local_token(self.shared.secrets.as_ref()) {
            Ok(token) => token,
            Err(error) => {
                *state = RunState::Failed(error);
                return;
            }
        };
        let target_port = self.port.load(Ordering::SeqCst);
        let listener = match std::net::TcpListener::bind(("127.0.0.1", target_port))
            .and_then(|listener| listener.set_nonblocking(true).map(|_| listener))
        {
            Ok(listener) => listener,
            Err(error) => {
                *state = RunState::Failed(format!("无法监听 127.0.0.1:{target_port}：{error}"));
                return;
            }
        };
        let port = listener
            .local_addr()
            .map(|addr| addr.port())
            .unwrap_or(target_port);
        let shared = self.shared.clone();
        let token_hint = format!("tl-…{}", &token[token.len() - 4..]);
        let token: Arc<str> = Arc::from(token);
        let gate = Arc::new(AtomicBool::new(true));
        let serving_gate = gate.clone();
        let listener = Arc::new(server::ListenerOwner::from_std(listener));
        let serving_listener = listener.clone();
        let task = tauri::async_runtime::spawn(async move {
            server::serve_owned(serving_listener, shared, token, serving_gate).await;
        });
        *self
            .listener
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(ListenerRun {
            task,
            gate,
            listener,
        });
        *state = RunState::Running { port, token_hint };
    }

    pub fn status(&self) -> GatewayStatus {
        let providers = self.providers();
        let configured_port = self.port.load(Ordering::SeqCst);
        let state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let (running, port, token_hint, error) = match &*state {
            RunState::Running { port, token_hint } => (true, *port, Some(token_hint.clone()), None),
            RunState::Failed(error) => (false, configured_port, None, Some(error.clone())),
            RunState::Stopped => (false, configured_port, None, self.load_error.clone()),
        };
        GatewayStatus {
            running,
            paused: self.paused.load(Ordering::SeqCst),
            port,
            base_url: running.then(|| format!("http://127.0.0.1:{port}/v1")),
            token_hint,
            error,
            provider_count: providers.len(),
            enabled_count: providers.iter().filter(|provider| provider.enabled).count(),
        }
    }

    pub fn list_providers(&self) -> Result<Vec<ProviderView>, String> {
        self.providers()
            .into_iter()
            .map(|record| {
                let has_key = self
                    .shared
                    .secrets
                    .get(&provider_account(&record.id))?
                    .is_some();
                Ok(ProviderView { record, has_key })
            })
            .collect()
    }

    pub fn upsert_provider(&self, record: ProviderRecord) -> Result<Vec<ProviderView>, String> {
        let id = record.id.clone();
        let moved = {
            let mut providers = self
                .shared
                .providers
                .write()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let moved = providers
                .iter()
                .find(|old| old.id == id)
                .is_some_and(|old| {
                    old.base_url != record.base_url
                        || old.wire != record.wire
                        || old.auth_mode != record.auth_mode
                });
            let mut next = providers.clone();
            store::upsert(&mut next, record)?;
            self.store.save(&next)?;
            *providers = next;
            moved
        };
        if moved {
            // Probe results were for the old endpoint.
            self.prober.invalidate(&id);
        }
        self.shared.routing_health.invalidate_provider(&id);
        self.start_if_needed();
        self.list_providers()
    }

    pub fn set_provider_key(&self, input: SetProviderKeyInput) -> Result<(), String> {
        if !self
            .providers()
            .iter()
            .any(|provider| provider.id == input.id)
        {
            return Err("找不到这个供应商。".to_string());
        }
        let key = input.key.trim();
        let account = provider_account(&input.id);
        if !key.is_empty()
            && (key.len() > MAX_KEY_LENGTH
                || key
                    .chars()
                    .any(|character| character.is_whitespace() || character.is_control()))
        {
            return Err("API key 格式无效。".to_string());
        }
        // Probe results were for the old key: drop them before the change and
        // again after it, so a round that read the old key in between is lost.
        self.prober.invalidate(&input.id);
        self.shared.routing_health.invalidate_provider(&input.id);
        let changed = if key.is_empty() {
            self.shared.secrets.delete(&account)
        } else {
            self.shared.secrets.set(&account, key)
        };
        self.prober.invalidate(&input.id);
        self.shared.routing_health.invalidate_provider(&input.id);
        changed
    }

    pub fn delete_provider(&self, id: &str) -> Result<Vec<ProviderView>, String> {
        {
            let mut providers = self
                .shared
                .providers
                .write()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let next: Vec<ProviderRecord> = providers
                .iter()
                .filter(|provider| provider.id != id)
                .cloned()
                .collect();
            if next.len() == providers.len() {
                return Err("找不到这个供应商。".to_string());
            }
            self.store.save(&next)?;
            *providers = next;
        }
        self.shared.routing_health.invalidate_provider(id);
        self.shared.secrets.delete(&provider_account(id))?;
        self.prober.invalidate(id);
        self.list_providers()
    }

    pub fn recent_requests(&self, limit: usize) -> Result<Vec<LedgerRecord>, String> {
        self.shared.ledger.recent(limit.clamp(1, 500))
    }

    /// Every logical request still in the diagnostic log, newest first, each
    /// joined with its routing decision (from disk, else from memory).
    pub fn request_log_entries(&self) -> Result<Vec<request_log::RequestLogEntry>, String> {
        let records = self.shared.ledger.all_records()?;
        let mut decisions = self
            .shared
            .ledger
            .dir()
            .map(request_log::read_decisions)
            .unwrap_or_default();
        for decision in self.shared.router.recent(200) {
            decisions
                .entry(decision.request_id.clone())
                .or_insert_with(|| (&decision).into());
        }
        Ok(request_log::group_records(&records, &decisions))
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn local_base_url(&self) -> String {
        let state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let port = match &*state {
            RunState::Running { port, .. } => *port,
            _ => self.port.load(Ordering::SeqCst),
        };
        format!("http://127.0.0.1:{port}/v1")
    }

    /// For writing Agent configs and the main-window-only reveal command.
    fn local_token(&self) -> Result<String, String> {
        ensure_local_token(self.shared.secrets.as_ref())
    }

    /// Errors when the model cannot be served; returns soft warnings otherwise.
    fn check_agent_model(&self, model: &str) -> Result<Vec<String>, String> {
        if let Some(group_id) = model.strip_prefix(routing::GROUP_PREFIX) {
            return match self.shared.router.enabled_group(group_id) {
                Some(_) => Ok(Vec::new()),
                None => Err(format!("没有启用的路由组「{group_id}」。")),
            };
        }
        let (provider_id, upstream_model) = model
            .split_once('/')
            .filter(|(id, rest)| !id.is_empty() && !rest.is_empty())
            .ok_or_else(|| format!("模型名「{model}」需要写成 供应商ID/模型。"))?;
        if model.len() > 160 || model.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(format!("模型名「{model}」无效。"));
        }
        let providers = self.providers();
        let provider = providers
            .iter()
            .find(|provider| provider.id == provider_id && provider.enabled)
            .ok_or_else(|| format!("没有启用的供应商「{provider_id}」。"))?;
        let mut warnings = Vec::new();
        if !provider.models.is_empty() && !provider.models.iter().any(|m| m == upstream_model) {
            warnings.push(format!(
                "供应商「{}」的模型列表里没有「{upstream_model}」，请确认上游支持它。",
                provider.name
            ));
        }
        Ok(warnings)
    }

    /// Refuses a direct model whose provider cannot speak the Agent's protocol;
    /// group members are checked per request instead.
    fn check_agent_wire(&self, agent: &str, model: &str) -> Result<(), String> {
        if model.starts_with(routing::GROUP_PREFIX) {
            return Ok(());
        }
        let Some((provider_id, _)) = model.split_once('/') else {
            return Ok(());
        };
        let Some(provider) = self
            .providers()
            .into_iter()
            .find(|provider| provider.id == provider_id)
        else {
            return Ok(());
        };
        match (agent == "claude-code", provider.wire) {
            (true, WireApi::Responses) => Err(format!(
                "Claude Code 走 Anthropic 接口，供应商「{}」只提供 Responses，请改选 Chat 或 Anthropic 协议的供应商。",
                provider.name
            )),
            (false, WireApi::Anthropic) => Err(format!(
                "供应商「{}」只提供 Anthropic 接口，目前只能给 Claude Code 使用。",
                provider.name
            )),
            _ => Ok(()),
        }
    }

    pub fn codex_inspect(&self, codex: &CodexConfig) -> Result<CodexInspection, String> {
        codex.inspect(&self.local_base_url())
    }

    pub fn codex_preview(&self, codex: &CodexConfig, model: &str) -> Result<CodexPreview, String> {
        let warnings = self.check_agent_model(model)?;
        self.check_agent_wire("codex", model)?;
        let token = self.local_token()?;
        let base_url = self.local_base_url();
        let mut preview = codex.preview(&CodexTarget {
            base_url: &base_url,
            token: &token,
            model,
        })?;
        preview.warnings.extend(warnings);
        Ok(preview)
    }

    pub fn codex_apply(
        &self,
        codex: &CodexConfig,
        input: CodexApplyInput,
    ) -> Result<CodexApplyResult, String> {
        self.check_agent_model(&input.model)?;
        self.check_agent_wire("codex", &input.model)?;
        let token = self.local_token()?;
        let base_url = self.local_base_url();
        let result = codex.apply(
            &CodexTarget {
                base_url: &base_url,
                token: &token,
                model: &input.model,
            },
            input.expected_version.as_deref(),
        )?;
        self.start_if_needed();
        Ok(result)
    }

    pub fn codex_restore(
        &self,
        codex: &CodexConfig,
        force: bool,
    ) -> Result<CodexRestoreResult, String> {
        codex.restore(force)
    }

    fn agent_config(&self, agent: &str) -> Result<AgentConfig, String> {
        agents::discover(agent, &self.dir)
    }

    pub fn agent_inspect(&self, agent: &str) -> Result<AgentInspection, String> {
        self.agent_config(agent)?.inspect(&self.local_base_url())
    }

    pub fn agent_preview(&self, agent: &str, model: &str) -> Result<AgentPreview, String> {
        let config = self.agent_config(agent)?;
        let warnings = self.check_agent_model(model)?;
        self.check_agent_wire(agent, model)?;
        let token = self.local_token()?;
        let base_url = self.local_base_url();
        let mut preview = config.preview(&AgentTarget {
            base_url: &base_url,
            token: &token,
            model,
        })?;
        preview.warnings.extend(warnings);
        Ok(preview)
    }

    pub fn agent_apply(&self, input: AgentApplyInput) -> Result<AgentApplyResult, String> {
        let config = self.agent_config(&input.agent)?;
        self.check_agent_model(&input.model)?;
        self.check_agent_wire(&input.agent, &input.model)?;
        let token = self.local_token()?;
        let base_url = self.local_base_url();
        let result = config.apply(
            &AgentTarget {
                base_url: &base_url,
                token: &token,
                model: &input.model,
            },
            input.expected_version.as_deref(),
        )?;
        self.start_if_needed();
        Ok(result)
    }

    pub fn agent_restore(&self, agent: &str, force: bool) -> Result<AgentRestoreResult, String> {
        self.agent_config(agent)?.restore(force)
    }

    pub fn list_routing_groups(&self) -> Vec<RoutingGroup> {
        self.shared.router.groups()
    }

    pub fn upsert_routing_group(&self, group: RoutingGroup) -> Result<Vec<RoutingGroup>, String> {
        let provider_ids: Vec<String> = self.providers().into_iter().map(|p| p.id).collect();
        self.shared.router.upsert(group, &provider_ids)
    }

    pub fn delete_routing_group(&self, id: &str) -> Result<Vec<RoutingGroup>, String> {
        self.shared.router.delete(id)
    }

    pub fn routing_cooldowns(&self) -> Vec<CoolingMember> {
        self.shared.router.cooling()
    }

    /// Passive health of every configured provider over the last day.
    pub fn provider_health(&self) -> Result<HealthReport, String> {
        let now = chrono::Utc::now();
        let records = self
            .shared
            .ledger
            .since(now - chrono::Duration::hours(health::WINDOW_HOURS))?;
        let known: Vec<String> = self.providers().into_iter().map(|p| p.id).collect();
        Ok(health::summarize(
            &records,
            &known,
            &self.shared.router.cooling(),
            &self.prober.results(),
            self.prober.settings(),
            now,
        ))
    }

    pub fn set_health_probe(&self, settings: ProbeSettings) -> Result<ProbeSettings, String> {
        self.prober.set(settings)
    }

    /// Probes every enabled provider once, a few at a time.
    pub async fn probe_providers(&self) {
        let _round = self.prober.round().await;
        let generation = self.prober.generation();
        self.probe_round(generation).await;
    }

    /// A timed round: it may wait behind a clicked one, so after taking the
    /// round lock it runs only if probing is still on, model access is still
    /// on and nothing was turned off or changed while it waited.
    async fn probe_scheduled(&self) {
        let due_at = self.prober.generation();
        let _round = self.prober.round().await;
        if !self.enabled.load(Ordering::SeqCst)
            || !self.prober.settings().enabled
            || self.prober.generation() != due_at
        {
            return;
        }
        self.probe_round(due_at).await;
    }

    /// Callers hold the round lock.
    async fn probe_round(&self, generation: u64) {
        use futures_util::StreamExt;
        let providers: Vec<ProviderRecord> =
            self.providers().into_iter().filter(|p| p.enabled).collect();
        let ids: Vec<String> = providers.iter().map(|p| p.id.clone()).collect();
        self.prober.retain(&ids);
        // A few at a time, so one slow provider (20 s timeout) does not hold up the rest.
        let results: Vec<(String, Option<probe::ProbeResult>)> =
            futures_util::stream::iter(providers)
                .map(|provider| self.probe_one(provider))
                .buffer_unordered(PROBE_CONCURRENCY)
                .collect()
                .await;
        for (id, result) in results {
            match result {
                Some(result) => self.prober.record(generation, &id, result),
                // Not probed this round: an older result would be stale.
                None => self.prober.forget(generation, &id),
            }
        }
    }

    async fn probe_one(&self, provider: ProviderRecord) -> (String, Option<probe::ProbeResult>) {
        let key = if provider.auth_mode == AuthMode::None {
            None
        } else {
            let account = provider_account(&provider.id);
            match server::read_key_bounded(self.shared.secrets.clone(), account).await {
                Ok(Some(key)) => Some(key),
                // No key: the passive report already says so; never probe keyless.
                _ => return (provider.id, None),
            }
        };
        let Ok(url) = probe::models_url(&provider) else {
            return (provider.id, None);
        };
        let client = server::upstream_client(&url);
        let result = probe::probe(&provider, key.as_deref(), client, url.clone()).await;
        (provider.id, Some(result))
    }

    /// Timed probes while model access is on; checks once a minute whether
    /// a round is due. Does nothing while the probe is off (the default).
    pub fn spawn_probe_loop(self: &Arc<Self>) {
        let gateway = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                let sampling = Arc::clone(&gateway.shared.sampling);
                let _ = tauri::async_runtime::spawn_blocking(move || sampling.status()).await;
                if gateway.enabled.load(Ordering::SeqCst) && gateway.prober.due() {
                    gateway.probe_scheduled().await;
                }
                tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            }
        });
    }

    pub fn content_sampling_status(&self) -> SamplingStatus {
        self.shared.sampling.status()
    }

    pub(crate) fn content_sampling_tray_state(&self) -> (SamplingActivity, bool) {
        self.shared.sampling.tray_state()
    }

    pub(crate) fn stop_content_sampling_from_tray(&self, report_error: impl FnOnce(String)) {
        self.shared.sampling.stop_from_tray(report_error);
    }

    pub fn set_content_sampling(&self, input: SamplingInput) -> Result<SamplingStatus, String> {
        self.shared.sampling.configure(input)
    }

    pub fn read_content_sample(&self, id: &str) -> Result<ContentSample, String> {
        self.shared.sampling.read(id)
    }

    pub fn delete_content_samples(
        &self,
        ids: Option<Vec<String>>,
    ) -> Result<SamplingStatus, String> {
        self.shared.sampling.delete(ids)
    }

    pub fn recent_route_decisions(&self, limit: usize) -> Vec<RouteDecision> {
        self.shared.router.recent(limit.clamp(1, 200))
    }

    /// The live routing stage's view: recent decisions plus the ledger's tail
    /// (agent names and direct requests). Nothing is read while stopped.
    pub fn routing_feed(&self, limit: usize) -> Result<RoutingFeed, String> {
        let limit = limit.clamp(1, 100);
        if !self.status().running {
            return Ok(RoutingFeed {
                running: false,
                decisions: Vec::new(),
                requests: Vec::new(),
            });
        }
        let decisions = self.recent_route_decisions(limit);
        let requests = self.shared.ledger.recent_tail(limit)?;
        Ok(RoutingFeed {
            running: true,
            decisions: decisions.into_iter().map(Into::into).collect(),
            requests: requests.into_iter().map(Into::into).collect(),
        })
    }
}

fn ensure_main_label(label: &str) -> Result<(), String> {
    if label == "main" {
        Ok(())
    } else {
        Err("网关设置只允许主窗口调用。".to_string())
    }
}

fn ensure_main(window: &tauri::WebviewWindow) -> Result<(), String> {
    ensure_main_label(window.label())
}

/// The routing feed is the one gateway read the widget windows may make.
fn ensure_routing_feed_label(label: &str) -> Result<(), String> {
    match label {
        "main"
        | crate::widget_window::WIDGET_LABEL
        | crate::widget_window::DESKTOP_WIDGET_LABEL => Ok(()),
        _ => Err("实时路由只允许主窗口与挂件读取。".to_string()),
    }
}

/// The full local token, only for an explicit 「复制」 click in the main
/// window. Never logged or cached; every other command returns the tail only.
fn reveal_local_token(label: &str, gateway: &Gateway) -> Result<String, String> {
    ensure_main_label(label)?;
    gateway.local_token()
}

#[tauri::command]
pub fn gateway_reveal_local_token(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<String, String> {
    reveal_local_token(window.label(), &gateway)
}

/// 模型接入总开关（U-112）：先落盘，再按新值启停网关。不改任何 Agent 配置。
#[tauri::command]
pub fn gateway_set_model_access(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<crate::settings::AppSettings>>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
    enabled: bool,
) -> Result<crate::settings::AppSettings, String> {
    ensure_main(&window)?;
    let settings = crate::settings::update_model_access_enabled(&app, enabled)?;
    settings_state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .model_access_enabled = settings.model_access_enabled;
    gateway.set_enabled(settings.model_access_enabled);
    Ok(settings)
}

#[tauri::command]
pub fn gateway_status(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<GatewayStatus, String> {
    ensure_main(&window)?;
    Ok(gateway.status())
}

#[tauri::command]
pub fn gateway_set_port(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<crate::settings::AppSettings>>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
    port: u16,
) -> Result<crate::settings::AppSettings, String> {
    ensure_main(&window)?;
    let port = gateway.set_port(port)?;
    let settings = crate::settings::update_gateway_port(&app, port)?;
    settings_state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .gateway_port = settings.gateway_port;
    Ok(settings)
}

#[tauri::command]
pub fn gateway_set_paused(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
    settings_state: tauri::State<'_, Arc<Mutex<crate::settings::AppSettings>>>,
    gateway: tauri::State<'_, Arc<Gateway>>,
    paused: bool,
) -> Result<crate::settings::AppSettings, String> {
    ensure_main(&window)?;
    let settings = crate::settings::update_gateway_paused(&app, paused)?;
    settings_state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .gateway_paused = settings.gateway_paused;
    gateway.set_paused(settings.gateway_paused);
    Ok(settings)
}

#[tauri::command]
pub fn gateway_restore_connected_agents(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<usize, String> {
    ensure_main(&window)?;
    gateway.restore_connected_agents()
}

#[tauri::command]
pub fn gateway_list_providers(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<Vec<ProviderView>, String> {
    ensure_main(&window)?;
    gateway.list_providers()
}

#[tauri::command]
pub fn gateway_upsert_provider(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    provider: ProviderRecord,
) -> Result<Vec<ProviderView>, String> {
    ensure_main(&window)?;
    gateway.upsert_provider(provider)
}

#[tauri::command]
pub fn gateway_set_provider_key(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    input: SetProviderKeyInput,
) -> Result<(), String> {
    ensure_main(&window)?;
    gateway.set_provider_key(input)
}

#[tauri::command]
pub fn gateway_delete_provider(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    id: String,
) -> Result<Vec<ProviderView>, String> {
    ensure_main(&window)?;
    gateway.delete_provider(&id)
}

#[tauri::command]
pub fn gateway_recent_requests(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    limit: Option<usize>,
) -> Result<Vec<LedgerRecord>, String> {
    ensure_main(&window)?;
    gateway.recent_requests(limit.unwrap_or(100))
}

#[tauri::command]
pub fn gateway_codex_inspect(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<CodexInspection, String> {
    ensure_main(&window)?;
    gateway.codex_inspect(&CodexConfig::discover(gateway.dir())?)
}

#[tauri::command]
pub fn gateway_legacy_inspect(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
) -> Result<legacy_restore::Inspection, String> {
    ensure_main(&window)?;
    legacy_restore::LegacyRestore::discover(app.app_data_dir())?.inspect()
}

#[tauri::command]
pub fn gateway_legacy_restore(
    window: tauri::WebviewWindow,
    app: tauri::State<'_, Arc<crate::app_paths::AppContext>>,
    input: legacy_restore::RestoreInput,
) -> Result<legacy_restore::Inspection, String> {
    ensure_main(&window)?;
    legacy_restore::LegacyRestore::discover(app.app_data_dir())?.restore(input)
}

#[tauri::command]
pub fn gateway_codex_preview(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    model: String,
) -> Result<CodexPreview, String> {
    ensure_main(&window)?;
    gateway.codex_preview(&CodexConfig::discover(gateway.dir())?, &model)
}

#[tauri::command]
pub fn gateway_codex_apply(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    input: CodexApplyInput,
) -> Result<CodexApplyResult, String> {
    ensure_main(&window)?;
    gateway.codex_apply(&CodexConfig::discover(gateway.dir())?, input)
}

#[tauri::command]
pub fn gateway_codex_restore(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    force: Option<bool>,
) -> Result<CodexRestoreResult, String> {
    ensure_main(&window)?;
    gateway.codex_restore(
        &CodexConfig::discover(gateway.dir())?,
        force.unwrap_or(false),
    )
}

#[tauri::command]
pub fn gateway_agent_inspect(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    agent: String,
) -> Result<AgentInspection, String> {
    ensure_main(&window)?;
    gateway.agent_inspect(&agent)
}

#[tauri::command]
pub fn gateway_agent_preview(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    agent: String,
    model: String,
) -> Result<AgentPreview, String> {
    ensure_main(&window)?;
    gateway.agent_preview(&agent, &model)
}

#[tauri::command]
pub fn gateway_agent_apply(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    input: AgentApplyInput,
) -> Result<AgentApplyResult, String> {
    ensure_main(&window)?;
    gateway.agent_apply(input)
}

#[tauri::command]
pub fn gateway_agent_restore(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    agent: String,
    force: Option<bool>,
) -> Result<AgentRestoreResult, String> {
    ensure_main(&window)?;
    gateway.agent_restore(&agent, force.unwrap_or(false))
}

#[tauri::command]
pub fn gateway_list_routing_groups(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<Vec<RoutingGroup>, String> {
    ensure_main(&window)?;
    Ok(gateway.list_routing_groups())
}

#[tauri::command]
pub fn gateway_upsert_routing_group(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    group: RoutingGroup,
) -> Result<Vec<RoutingGroup>, String> {
    ensure_main(&window)?;
    gateway.upsert_routing_group(group)
}

#[tauri::command]
pub fn gateway_delete_routing_group(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    id: String,
) -> Result<Vec<RoutingGroup>, String> {
    ensure_main(&window)?;
    gateway.delete_routing_group(&id)
}

#[tauri::command]
pub fn gateway_recent_route_decisions(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    limit: Option<usize>,
) -> Result<Vec<RouteDecision>, String> {
    ensure_main(&window)?;
    Ok(gateway.recent_route_decisions(limit.unwrap_or(50)))
}

/// Per-provider success rate, latency and error mix from the gateway's own
/// ledger; main window only, never contacts an upstream.
/// Parsing up to two 16 MiB files runs off the main thread.
#[tauri::command]
pub async fn gateway_provider_health(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<HealthReport, String> {
    ensure_main(&window)?;
    let gateway = Arc::clone(&gateway);
    tauri::async_runtime::spawn_blocking(move || gateway.provider_health())
        .await
        .map_err(|error| format!("读取健康度失败：{error}"))?
}

/// Turns the optional active probe on or off and sets its interval.
#[tauri::command]
pub fn gateway_set_health_probe(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    enabled: bool,
    interval_mins: u32,
) -> Result<ProbeSettings, String> {
    ensure_main(&window)?;
    gateway.set_health_probe(ProbeSettings {
        enabled,
        interval_mins,
    })
}

/// 「立即探活」: one `GET …/models` per enabled provider with its stored
/// key, then the refreshed report. Only on an explicit click.
#[tauri::command]
pub async fn gateway_probe_providers(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<HealthReport, String> {
    ensure_main(&window)?;
    let gateway = Arc::clone(&gateway);
    gateway.probe_providers().await;
    tauri::async_runtime::spawn_blocking(move || gateway.provider_health())
        .await
        .map_err(|error| format!("读取健康度失败：{error}"))?
}

/// Group members currently cooling down after failures; main window only.
#[tauri::command]
pub fn gateway_routing_cooldowns(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<Vec<CoolingMember>, String> {
    ensure_main(&window)?;
    Ok(gateway.routing_cooldowns())
}

/// Redacted live routing view for the main window and both widget windows.
#[tauri::command]
pub fn gateway_routing_feed(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    limit: Option<usize>,
) -> Result<RoutingFeed, String> {
    ensure_routing_feed_label(window.label())?;
    gateway.routing_feed(limit.unwrap_or(30))
}

/// The external local gateway's live state for the same windows as the
/// routing feed. Fixed to its default port so a widget can't probe other
/// loopback ports; the snapshot already carries no session, error text or key.
#[tauri::command]
pub async fn gateway_external_feed(
    window: tauri::WebviewWindow,
) -> Result<crate::peer_live::LiveSnapshot, String> {
    ensure_routing_feed_label(window.label())?;
    crate::peer_live::read_snapshot(crate::peer_live::DEFAULT_PORT).await
}

#[cfg(test)]
mod tests {
    use super::store::{MemorySecrets, WireApi, LOCAL_TOKEN_ACCOUNT};
    use super::*;
    use bytes::Bytes;
    use http_body_util::{BodyExt, Full};
    use hyper::service::service_fn;
    use serde_json::{json, Value};
    use std::convert::Infallible;

    #[derive(Default)]
    struct Seen {
        body: Mutex<Option<Value>>,
        auth: Mutex<Option<String>>,
        api_key: Mutex<Option<String>>,
        anthropic_version: Mutex<Option<String>>,
    }

    async fn spawn_upstream(seen: Arc<Seen>) -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                let seen = seen.clone();
                tokio::spawn(async move {
                    let service = service_fn(
                        move |request: hyper::Request<hyper::body::Incoming>| {
                            let seen = seen.clone();
                            async move {
                                let path = request.uri().path().to_string();
                                *seen.auth.lock().unwrap() = request
                                    .headers()
                                    .get("authorization")
                                    .and_then(|value| value.to_str().ok())
                                    .map(str::to_string);
                                let header = |name: &str| {
                                    request
                                        .headers()
                                        .get(name)
                                        .and_then(|value| value.to_str().ok())
                                        .map(str::to_string)
                                };
                                *seen.api_key.lock().unwrap() = header("x-api-key");
                                *seen.anthropic_version.lock().unwrap() =
                                    header("anthropic-version");
                                if path == "/v1/models" {
                                    // Active health probe: an empty model list.
                                    return Ok::<_, Infallible>(hyper::Response::new(Full::new(
                                        Bytes::from(
                                            json!({"object": "list", "data": []}).to_string(),
                                        ),
                                    )));
                                }
                                let body = request.into_body().collect().await.unwrap().to_bytes();
                                let body: Value = serde_json::from_slice(&body).unwrap();
                                let stream = body["stream"] == true;
                                *seen.body.lock().unwrap() = Some(body);
                                let reply = match (path.as_str(), stream) {
                                ("/v1/responses", _) => json!({"id": "resp_up", "object": "response", "status": "completed", "output": [],
                                    "usage": {"input_tokens": 30, "output_tokens": 3, "input_tokens_details": {"cached_tokens": 20}}}).to_string(),
                                ("/v1/chat/completions", false) => json!({"choices": [{"finish_reason": "stop", "message": {"content": "hi"}}],
                                    "usage": {"prompt_tokens": 12, "completion_tokens": 2, "prompt_cache_hit_tokens": 8}}).to_string(),
                                ("/v1/messages", false) => json!({"id": "msg_up", "type": "message", "role": "assistant",
                                    "content": [{"type": "text", "text": "hi"}], "stop_reason": "end_turn",
                                    "usage": {"input_tokens": 7, "output_tokens": 2, "cache_read_input_tokens": 500, "cache_creation_input_tokens": 60}}).to_string(),
                                ("/v1/messages", true) => [
                                    ("message_start", json!({"type": "message_start", "message": {"id": "msg_up", "usage":
                                        {"input_tokens": 9, "output_tokens": 1, "cache_read_input_tokens": 700, "cache_creation_input_tokens": 0}}})),
                                    ("content_block_delta", json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "yo"}})),
                                    ("message_delta", json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 15}})),
                                    ("message_stop", json!({"type": "message_stop"})),
                                ]
                                .iter()
                                .map(|(name, data)| format!("event: {name}\ndata: {data}\n\n"))
                                .collect(),
                                _ => [
                                    json!({"choices": [{"delta": {"content": "he"}}]}),
                                    json!({"choices": [{"delta": {"content": "llo"}, "finish_reason": "stop"}]}),
                                    json!({"choices": [], "usage": {"prompt_tokens": 40, "completion_tokens": 4, "prompt_tokens_details": {"cached_tokens": 32}}}),
                                ]
                                .iter()
                                .map(|chunk| format!("data: {chunk}\n\n"))
                                .chain(std::iter::once("data: [DONE]\n\n".to_string()))
                                .collect(),
                            };
                                Ok::<_, Infallible>(hyper::Response::new(Full::new(Bytes::from(
                                    reply,
                                ))))
                            }
                        },
                    );
                    let _ = hyper::server::conn::http1::Builder::new()
                        .serve_connection(hyper_util::rt::TokioIo::new(stream), service)
                        .await;
                });
            }
        });
        port
    }

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("tl-gateway-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn provider(id: &str, port: u16, wire: WireApi) -> ProviderRecord {
        ProviderRecord {
            id: id.into(),
            name: id.into(),
            base_url: format!("http://127.0.0.1:{port}/v1"),
            wire,
            auth_mode: store::AuthMode::Key,
            models: vec!["m1".into()],
            enabled: true,
        }
    }

    #[test]
    fn provider_changes_discard_inflight_health_observations() {
        for change in 0..3 {
            let dir = temp_dir(&format!("health-config-{change}"));
            let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
            gateway.set_enabled(false);
            gateway
                .upsert_provider(provider("p", 1, WireApi::Chat))
                .unwrap();
            let now = chrono::Utc::now();
            let record: LedgerRecord = serde_json::from_value(json!({
                "ts": now.to_rfc3339(), "requestId": "health-fixture",
                "endpoint": "chat", "provider": "p", "requestedModel": "p/m1",
                "upstreamModel": "m1", "wire": "chat", "stream": false,
                "status": 503, "ok": false, "input": 0, "output": 0,
                "cacheRead": 0, "cacheWrite": 0, "latencyMs": 1,
                "error": "上游返回 503"
            }))
            .unwrap();
            let health = &gateway.shared.routing_health;
            for _ in 0..3 {
                health.observe(health.begin(), &record, now);
            }
            assert!(health
                .snapshot(&Default::default(), now)
                .is_unhealthy("p/m1"));
            let pending = [health.begin(), health.begin(), health.begin()];
            match change {
                0 => gateway
                    .set_provider_key(SetProviderKeyInput {
                        id: "p".into(),
                        key: "fixture-key-next".into(),
                    })
                    .unwrap(),
                1 => {
                    gateway
                        .upsert_provider(provider("p", 2, WireApi::Chat))
                        .unwrap();
                }
                _ => {
                    gateway.delete_provider("p").unwrap();
                }
            }
            for ticket in pending {
                health.observe(ticket, &record, now);
            }
            assert!(!health
                .snapshot(&Default::default(), now)
                .is_unhealthy("p/m1"));
            drop(gateway);
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    struct Harness {
        gateway: Gateway,
        secrets: Arc<MemorySecrets>,
        seen: Arc<Seen>,
        base: String,
        token: String,
        dir: std::path::PathBuf,
    }

    #[test]
    fn startup_recovery_skips_configs_without_journals() {
        let dir = temp_dir("startup-no-journal");
        std::fs::create_dir_all(&dir).unwrap();
        let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
        gateway.recover_pending_configs().unwrap();
        assert!(!dir.join("codex-backup-v1").exists());
        assert!(!dir.join("agent-backup-v1").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn damaged_pending_journal_prevents_listener_start() {
        let dir = temp_dir("startup-damaged-journal");
        let backup = dir.join("codex-backup-v1");
        std::fs::create_dir_all(&backup).unwrap();
        let journal = backup.join("transaction-v1.json");
        std::fs::write(&journal, b"invalid journal").unwrap();
        let secrets = Arc::new(MemorySecrets::default());
        let gateway = Gateway::new(&dir, secrets.clone(), 0);
        *gateway.shared.providers.write().unwrap() = vec![provider("chat", 1, WireApi::Chat)];
        gateway.start_if_needed();
        let status = gateway.status();
        assert!(!status.running);
        assert!(status.error.unwrap().contains("配置事务"));
        assert_eq!(std::fs::read(journal).unwrap(), b"invalid journal");
        assert_eq!(secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap(), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn harness(name: &str) -> Harness {
        let dir = temp_dir(name);
        let seen = Arc::new(Seen::default());
        let upstream_port = tauri::async_runtime::block_on(spawn_upstream(seen.clone()));
        let secrets = Arc::new(MemorySecrets::default());
        let gateway = Gateway::new(&dir, secrets.clone(), 0);
        gateway
            .upsert_provider(provider("resp", upstream_port, WireApi::Responses))
            .unwrap();
        gateway
            .upsert_provider(provider("chat", upstream_port, WireApi::Chat))
            .unwrap();
        for id in ["resp", "chat"] {
            gateway
                .set_provider_key(SetProviderKeyInput {
                    id: id.into(),
                    key: format!("sk-{id}"),
                })
                .unwrap();
        }
        let status = gateway.status();
        assert!(status.running, "{status:?}");
        let token = secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().unwrap();
        Harness {
            base: status.base_url.unwrap(),
            gateway,
            secrets,
            seen,
            token,
            dir,
        }
    }

    #[test]
    fn probe_lists_models_with_the_stored_key_and_skips_keyless() {
        let harness = harness("probe-models");
        let gateway = &harness.gateway;
        gateway
            .upsert_provider(provider("nokey", 1, WireApi::Chat))
            .unwrap();
        tauri::async_runtime::block_on(gateway.probe_providers());
        // Providers are probed concurrently, so either key may be the last seen.
        let auth = harness.seen.auth.lock().unwrap().clone();
        assert!(
            matches!(auth.as_deref(), Some("Bearer sk-chat" | "Bearer sk-resp")),
            "the probe sends the provider's own key"
        );
        let report = gateway.provider_health().unwrap();
        assert!(!report.probe.enabled, "probing is off unless turned on");
        let by_id = |id: &str| report.providers.iter().find(|p| p.provider == id).unwrap();
        for id in ["resp", "chat"] {
            let probes = &by_id(id).probes;
            assert_eq!(
                (probes.len(), probes[0].ok, probes[0].status),
                (1, true, Some(200))
            );
            assert_eq!(by_id(id).status, "healthy");
        }
        assert!(by_id("nokey").probes.is_empty());
        // Editing only the name keeps the probe; moving the endpoint drops it.
        let mut resp = gateway
            .providers()
            .into_iter()
            .find(|p| p.id == "resp")
            .unwrap();
        resp.name = "Renamed".into();
        gateway.upsert_provider(resp.clone()).unwrap();
        let probes_of = |id: &str| {
            gateway
                .provider_health()
                .unwrap()
                .providers
                .into_iter()
                .find(|p| p.provider == id)
                .unwrap()
                .probes
        };
        assert_eq!(probes_of("resp").len(), 1);
        resp.base_url = "http://127.0.0.1:9/v1".into();
        gateway.upsert_provider(resp).unwrap();
        assert!(probes_of("resp").is_empty());
        // Removing a key forgets that provider's earlier probe.
        gateway
            .set_provider_key(SetProviderKeyInput {
                id: "chat".into(),
                key: String::new(),
            })
            .unwrap();
        let report = gateway.provider_health().unwrap();
        assert!(report
            .providers
            .iter()
            .find(|p| p.provider == "chat")
            .unwrap()
            .probes
            .is_empty());
        // Probes never reach the usage ledger.
        assert!(gateway.recent_requests(10).unwrap().is_empty());
    }

    #[test]
    fn a_timed_round_queued_behind_a_click_stops_once_probing_is_off() {
        let harness = harness("probe-queued");
        let gateway = &harness.gateway;
        gateway
            .set_health_probe(ProbeSettings {
                enabled: true,
                interval_mins: 15,
            })
            .unwrap();
        tauri::async_runtime::block_on(async {
            let held = gateway.prober.round().await;
            let release = async move {
                tokio::task::yield_now().await;
                gateway
                    .set_health_probe(ProbeSettings {
                        enabled: false,
                        interval_mins: 15,
                    })
                    .unwrap();
                drop(held);
            };
            futures_util::join!(gateway.probe_scheduled(), release);
        });
        assert_eq!(
            harness.seen.auth.lock().unwrap().as_deref(),
            None,
            "no request after probing was turned off"
        );
        assert!(gateway.prober.results().is_empty());
    }

    async fn post(harness: &Harness, path: &str, body: Value, token: &str) -> (u16, String) {
        let response = reqwest::Client::new()
            .post(format!("{}{path}", harness.base))
            .bearer_auth(token)
            .header("user-agent", "codex_cli_rs/0.50.0")
            .json(&body)
            .send()
            .await
            .unwrap();
        (response.status().as_u16(), response.text().await.unwrap())
    }

    #[test]
    fn gateway_end_to_end() {
        let h = harness("e2e");
        tauri::async_runtime::block_on(async {
            let (status, _) = post(
                &h,
                "/responses",
                json!({"model": "resp/m1", "input": "hi"}),
                "wrong",
            )
            .await;
            assert_eq!(status, 401);

            let (status, body) = post(
                &h,
                "/responses",
                json!({"model": "resp/m1", "input": "hi"}),
                &h.token,
            )
            .await;
            assert_eq!(status, 200, "{body}");
            assert_eq!(h.seen.body.lock().unwrap().as_ref().unwrap()["model"], "m1");
            assert_eq!(
                h.seen.auth.lock().unwrap().as_deref(),
                Some("Bearer sk-resp")
            );

            let (status, body) = post(
                &h,
                "/responses",
                json!({"model": "chat/m1", "input": "hi"}),
                &h.token,
            )
            .await;
            assert_eq!(status, 200, "{body}");
            let response: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(response["output"][0]["content"][0]["text"], "hi");
            assert_eq!(
                h.seen.body.lock().unwrap().as_ref().unwrap()["messages"][0]["role"],
                "user"
            );

            let (status, body) = post(
                &h,
                "/responses",
                json!({"model": "chat/m1", "input": "hi", "stream": true}),
                &h.token,
            )
            .await;
            assert_eq!(status, 200);
            assert!(body.contains("event: response.output_text.delta"));
            assert!(body.contains("\"text\":\"hello\""));
            assert!(
                body.trim_end().ends_with('}'),
                "stream should end with response.completed"
            );

            let (status, _) = post(
                &h,
                "/chat/completions",
                json!({"model": "resp/m1", "messages": []}),
                &h.token,
            )
            .await;
            assert_eq!(status, 400);
            let (status, _) = post(
                &h,
                "/responses",
                json!({"model": "nobody/m1", "input": "hi"}),
                &h.token,
            )
            .await;
            assert_eq!(status, 404);

            let models: Value = reqwest::Client::new()
                .get(format!("{}/models", h.base))
                .bearer_auth(&h.token)
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            assert_eq!(models["data"].as_array().unwrap().len(), 2);
        });

        let mut records = Vec::new();
        for _ in 0..50 {
            records = h.gateway.recent_requests(10).unwrap();
            if records.len() == 4 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(records.len(), 4);
        let find = |provider: &str, stream: bool, ok: bool| {
            records
                .iter()
                .find(|record| {
                    record.provider == provider && record.stream == stream && record.ok == ok
                })
                .unwrap_or_else(|| {
                    panic!("missing {provider} stream={stream} ok={ok}: {records:?}")
                })
        };
        let streamed = find("chat", true, true);
        assert_eq!(
            (streamed.input, streamed.output, streamed.cache_read),
            (8, 4, 32)
        );
        assert_eq!(streamed.agent.as_deref(), Some("codex"));
        let whole_chat = find("chat", false, true);
        assert_eq!((whole_chat.input, whole_chat.cache_read), (4, 8));
        let passthrough = find("resp", false, true);
        assert_eq!(
            (
                passthrough.input,
                passthrough.output,
                passthrough.cache_read
            ),
            (10, 3, 20)
        );
        assert_eq!(find("resp", false, false).status, 400);
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn anthropic_messages_end_to_end() {
        let h = harness("messages");
        let upstream_port = h
            .gateway
            .providers()
            .into_iter()
            .find(|provider| provider.id == "chat")
            .map(|provider| provider.base_url)
            .unwrap();
        let mut anth = provider("anth", 0, WireApi::Anthropic);
        anth.base_url = upstream_port;
        h.gateway.upsert_provider(anth).unwrap();
        h.gateway
            .set_provider_key(SetProviderKeyInput {
                id: "anth".into(),
                key: "sk-anth".into(),
            })
            .unwrap();
        let send = |body: Value, beta: bool| {
            let mut request = reqwest::Client::new()
                .post(format!("{}/messages", h.base))
                .header("x-api-key", &h.token)
                .header("user-agent", "claude-cli/2.0.0 (external, cli)")
                .header("anthropic-version", "2023-06-01");
            if beta {
                request = request.header("anthropic-beta", "prompt-caching-2024-07-31");
            }
            async move {
                let response = request.json(&body).send().await.unwrap();
                (response.status().as_u16(), response.text().await.unwrap())
            }
        };
        let message = |model: &str, stream: bool| {
            json!({"model": model, "max_tokens": 64, "stream": stream,
                "system": [{"type": "text", "text": "sys", "cache_control": {"type": "ephemeral"}}],
                "messages": [{"role": "user", "content": "hi"}]})
        };
        let chat_message = |stream: bool| {
            let mut request = message("chat/m1", stream);
            request["system"][0]
                .as_object_mut()
                .unwrap()
                .remove("cache_control");
            request
        };
        tauri::async_runtime::block_on(async {
            let (status, body) = send(message("anth/m1", false), true).await;
            assert_eq!(status, 200, "{body}");
            let sent = h.seen.body.lock().unwrap().clone().unwrap();
            assert_eq!(sent["model"], "m1");
            assert_eq!(sent["system"][0]["cache_control"]["type"], "ephemeral");
            assert_eq!(h.seen.api_key.lock().unwrap().as_deref(), Some("sk-anth"));
            assert_eq!(h.seen.auth.lock().unwrap().as_deref(), None);
            assert_eq!(
                h.seen.anthropic_version.lock().unwrap().as_deref(),
                Some("2023-06-01")
            );

            let (status, body) = send(message("anth/m1", true), false).await;
            assert_eq!(status, 200);
            assert!(body.contains("event: message_stop"), "{body}");

            // Cache semantics require native Anthropic; refuse instead of
            // silently stripping the marker, and do not contact the upstream.
            let before = h.seen.body.lock().unwrap().clone();
            let (status, body) = send(message("chat/m1", false), false).await;
            assert_eq!(status, 400, "{body}");
            assert!(body.contains("cache_control"));
            assert_eq!(*h.seen.body.lock().unwrap(), before);

            let (status, body) = send(chat_message(false), false).await;
            assert_eq!(status, 200, "{body}");
            let reply: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(reply["type"], "message");
            assert_eq!(reply["content"][0]["text"], "hi");
            assert_eq!(reply["usage"]["input_tokens"], 4);
            let sent = h.seen.body.lock().unwrap().clone().unwrap();
            assert_eq!(
                sent["messages"][0],
                json!({"role": "system", "content": "sys"})
            );
            assert_eq!(
                h.seen.auth.lock().unwrap().as_deref(),
                Some("Bearer sk-chat")
            );

            let (status, body) = send(chat_message(true), false).await;
            assert_eq!(status, 200);
            assert!(body.contains("event: message_start"));
            assert!(body.contains("\"text\":\"he\""));
            assert!(body.contains("event: message_stop"));

            let (status, body) = send(message("resp/m1", false), false).await;
            assert_eq!(status, 400, "{body}");
            assert!(body.contains("\"type\":\"error\""));

            let count: Value = reqwest::Client::new()
                .post(format!("{}/messages/count_tokens", h.base))
                .header("x-api-key", &h.token)
                .json(&message("anth/m1", false))
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            assert!(count["input_tokens"].as_u64().unwrap() >= 1);
        });

        let mut records = Vec::new();
        for _ in 0..50 {
            records = h.gateway.recent_requests(10).unwrap();
            if records.len() == 6 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(records.len(), 6, "{records:?}");
        let find = |provider: &str, stream: bool| {
            records
                .iter()
                .find(|record| record.provider == provider && record.stream == stream && record.ok)
                .unwrap_or_else(|| panic!("missing {provider} stream={stream}: {records:?}"))
        };
        let whole = find("anth", false);
        assert_eq!(
            (
                whole.input,
                whole.output,
                whole.cache_read,
                whole.cache_write
            ),
            (7, 2, 500, 60)
        );
        assert_eq!(whole.agent.as_deref(), Some("claude-code"));
        let streamed = find("anth", true);
        assert_eq!(
            (streamed.input, streamed.output, streamed.cache_read),
            (9, 15, 700)
        );
        let converted = find("chat", true);
        assert_eq!(
            (converted.input, converted.output, converted.cache_read),
            (8, 4, 32)
        );

        assert!(h
            .gateway
            .check_agent_wire("claude-code", "resp/m1")
            .is_err());
        assert!(h.gateway.check_agent_wire("claude-code", "chat/m1").is_ok());
        assert!(h.gateway.check_agent_wire("claude-code", "anth/m1").is_ok());
        assert!(h.gateway.check_agent_wire("codex", "anth/m1").is_err());
        assert!(h.gateway.check_agent_wire("opencode", "group/any").is_ok());
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn foreign_host_header_is_rejected() {
        let h = harness("host");
        let status = tauri::async_runtime::block_on(async {
            reqwest::Client::new()
                .get(format!("{}/models", h.base))
                .header("host", "evil.example:3462")
                .bearer_auth(&h.token)
                .send()
                .await
                .unwrap()
                .status()
                .as_u16()
        });
        assert_eq!(status, 403);
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn gemini_endpoints_convert_to_chat() {
        let h = harness("gemini");
        let root = h.base.trim_end_matches("/v1").to_string();
        let ask = json!({"contents": [{"role": "user", "parts": [{"text": "hi"}]}]});
        let client = reqwest::Client::new();
        let call = |path: &str, auth: Option<(&'static str, String)>| {
            let mut request = client
                .post(format!("{root}{path}"))
                .header(
                    "user-agent",
                    "GeminiCLI/0.62.0/chat/m1 (darwin; arm64; terminal)",
                )
                .json(&ask);
            if let Some((name, value)) = auth {
                request = request.header(name, value);
            }
            request.send()
        };
        tauri::async_runtime::block_on(async {
            let denied = call("/v1beta/models/chat/m1:generateContent", None)
                .await
                .unwrap();
            assert_eq!(denied.status().as_u16(), 401);
            let error: Value = denied.json().await.unwrap();
            assert_eq!(error["error"]["status"], "UNAUTHENTICATED");

            let unprefixed = call(
                "/v1beta/models/gemini-2.5-flash-lite:generateContent",
                Some(("x-goog-api-key", h.token.clone())),
            )
            .await
            .unwrap();
            assert_eq!(unprefixed.status().as_u16(), 400);

            let whole = call(
                "/v1beta/models/chat/m1:generateContent",
                Some(("x-goog-api-key", h.token.clone())),
            )
            .await
            .unwrap();
            assert_eq!(whole.status().as_u16(), 200);
            let reply: Value = whole.json().await.unwrap();
            assert_eq!(reply["candidates"][0]["content"]["parts"][0]["text"], "hi");
            assert_eq!(reply["usageMetadata"]["cachedContentTokenCount"], 8);
            let sent = h.seen.body.lock().unwrap().clone().unwrap();
            assert_eq!(sent["model"], "m1");
            assert_eq!(sent["messages"][0]["content"], "hi");

            let helper = call(
                "/v1beta/models/gemini-2.5-flash-lite:generateContent",
                Some(("x-goog-api-key", h.token.clone())),
            )
            .await
            .unwrap();
            assert_eq!(
                helper.status().as_u16(),
                400,
                "bare model must never reuse another client's last model"
            );

            let path = format!(
                "/v1beta/models/chat/m1:streamGenerateContent?alt=sse&key={}",
                h.token
            );
            let streamed = call(&path, None).await.unwrap().text().await.unwrap();
            assert!(streamed.contains("\"text\":\"he\""), "{streamed}");
            assert!(streamed.contains("\"finishReason\":\"STOP\""));

            let counted: Value = call(
                "/v1beta/models/chat/m1:countTokens",
                Some(("x-goog-api-key", h.token.clone())),
            )
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
            assert_eq!(counted["totalTokens"], 1);

            let missing = call(
                "/v1beta/models/nobody/m1:generateContent",
                Some(("x-goog-api-key", h.token.clone())),
            )
            .await
            .unwrap();
            assert_eq!(missing.status().as_u16(), 404);
            let error: Value = missing.json().await.unwrap();
            assert_eq!(error["error"]["status"], "NOT_FOUND");

            let models: Value = client
                .get(format!("{root}/v1beta/models"))
                .header("x-goog-api-key", &h.token)
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            assert_eq!(models["models"][0]["name"], "models/resp/m1");
        });

        let mut records = Vec::new();
        for _ in 0..50 {
            records = h.gateway.recent_requests(10).unwrap();
            if records.len() == 2 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(records.len(), 2, "{records:?}");
        assert!(records.iter().all(|record| record.endpoint == "gemini"));
        assert!(records
            .iter()
            .all(|record| record.agent.as_deref() == Some("gemini-cli")));
        let streamed = records.iter().find(|record| record.stream).unwrap();
        assert_eq!(
            (streamed.input, streamed.output, streamed.cache_read),
            (8, 4, 32)
        );
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn provider_keys_stay_out_of_views_and_files() {
        let h = harness("keys");
        let views = h.gateway.list_providers().unwrap();
        assert!(views.iter().all(|view| view.has_key));
        let serialized = serde_json::to_string(&views).unwrap();
        assert!(!serialized.contains("sk-resp"));
        let file = std::fs::read_to_string(h.dir.join("providers-v1.json")).unwrap();
        assert!(!file.contains("sk-"));

        h.gateway.delete_provider("resp").unwrap();
        assert!(h.secrets.get("provider:resp").unwrap().is_none());
        let reloaded = Gateway::new(&h.dir, h.secrets.clone(), 0);
        assert_eq!(reloaded.providers().len(), 1);
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn codex_config_gets_local_token_and_never_provider_key() {
        let h = harness("codex");
        let codex = CodexConfig::new(h.dir.join("codex-home/config.toml"), &h.dir);
        assert!(h.gateway.codex_preview(&codex, "nobody/m1").is_err());
        assert!(h.gateway.codex_preview(&codex, "no-slash").is_err());
        let preview = h.gateway.codex_preview(&codex, "resp/other").unwrap();
        assert_eq!(
            preview.warnings.len(),
            1,
            "model missing from provider list"
        );
        assert!(!preview.diff.contains(&h.token));

        h.gateway
            .codex_apply(
                &codex,
                CodexApplyInput {
                    model: "resp/m1".into(),
                    expected_version: Some(preview.before_version),
                },
            )
            .unwrap();
        let written = std::fs::read_to_string(h.dir.join("codex-home/config.toml")).unwrap();
        assert!(written.contains(&h.token));
        assert!(written.contains(&format!("base_url = \"{}\"", h.base)));
        assert!(!written.contains("sk-"));
        let inspection = h.gateway.codex_inspect(&codex).unwrap();
        assert!(inspection.points_to_gateway);
        assert!(!serde_json::to_string(&inspection)
            .unwrap()
            .contains(&h.token));

        h.gateway.codex_restore(&codex, false).unwrap();
        assert!(!h.dir.join("codex-home/config.toml").exists());
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[derive(Clone, Copy)]
    enum Behave {
        Ok,
        Status(u16),
        /// 200 SSE that drops the connection after the first event.
        Truncated,
    }

    async fn spawn_scripted(behave: Behave, hits: Arc<std::sync::atomic::AtomicUsize>) -> u16 {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let hits = hits.clone();
                tokio::spawn(async move {
                    let mut request = Vec::new();
                    let mut chunk = [0u8; 8192];
                    loop {
                        let read = stream.read(&mut chunk).await.unwrap_or(0);
                        if read == 0 {
                            return;
                        }
                        request.extend_from_slice(&chunk[..read]);
                        let text = String::from_utf8_lossy(&request).to_string();
                        if let Some(end) = text.find("\r\n\r\n") {
                            let length = text[..end]
                                .lines()
                                .find_map(|line| {
                                    line.to_ascii_lowercase()
                                        .strip_prefix("content-length:")
                                        .map(|value| value.trim().parse::<usize>().unwrap_or(0))
                                })
                                .unwrap_or(0);
                            if request.len() >= end + 4 + length {
                                break;
                            }
                        }
                    }
                    hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    let reply = match behave {
                        Behave::Ok => {
                            let body = json!({"id": "resp_ok", "object": "response", "status": "completed", "output": [],
                                "usage": {"input_tokens": 5, "output_tokens": 2}})
                            .to_string();
                            format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len())
                        }
                        Behave::Status(code) => {
                            let body = r#"{"error":{"message":"scripted"}}"#;
                            format!("HTTP/1.1 {code} Scripted\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len())
                        }
                        Behave::Truncated => {
                            let event = "data: {\"type\":\"response.created\"}\n\n";
                            format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n{:x}\r\n{event}\r\n", event.len())
                        }
                    };
                    let _ = stream.write_all(reply.as_bytes()).await;
                    let _ = stream.flush().await;
                });
            }
        });
        port
    }

    struct RouteHarness {
        gateway: Gateway,
        base: String,
        token: String,
        dir: std::path::PathBuf,
        hits: std::collections::HashMap<String, Arc<std::sync::atomic::AtomicUsize>>,
    }

    impl RouteHarness {
        fn hits(&self, id: &str) -> usize {
            self.hits[id].load(std::sync::atomic::Ordering::SeqCst)
        }
    }

    /// `None` is a closed port, so connecting fails.
    fn route_harness(name: &str, specs: &[(&str, Option<Behave>)]) -> RouteHarness {
        let dir = temp_dir(name);
        let secrets = Arc::new(MemorySecrets::default());
        let gateway = Gateway::new(&dir, secrets.clone(), 0);
        let mut hits = std::collections::HashMap::new();
        for (id, behave) in specs {
            let counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
            let port = match behave {
                Some(behave) => {
                    tauri::async_runtime::block_on(spawn_scripted(*behave, counter.clone()))
                }
                None => std::net::TcpListener::bind("127.0.0.1:0")
                    .unwrap()
                    .local_addr()
                    .unwrap()
                    .port(),
            };
            gateway
                .upsert_provider(provider(id, port, WireApi::Responses))
                .unwrap();
            gateway
                .set_provider_key(SetProviderKeyInput {
                    id: id.to_string(),
                    key: format!("sk-{id}"),
                })
                .unwrap();
            hits.insert(id.to_string(), counter);
        }
        let status = gateway.status();
        RouteHarness {
            base: status.base_url.unwrap(),
            token: secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().unwrap(),
            gateway,
            dir,
            hits,
        }
    }

    fn routing_group(id: &str, strategy: routing::Strategy, members: &[&str]) -> RoutingGroup {
        RoutingGroup {
            id: id.into(),
            name: id.into(),
            strategy,
            members: members.iter().map(|m| m.to_string()).collect(),
            manual_member: None,
            rules: Vec::new(),
            weights: Default::default(),
            session_ttl_secs: 600,
            enabled: true,
        }
    }

    async fn send(h: &RouteHarness, body: Value, session: Option<&str>) -> (u16, String) {
        let mut request = reqwest::Client::new()
            .post(format!("{}/responses", h.base))
            .bearer_auth(&h.token)
            .header("user-agent", "codex_cli_rs/0.160.0")
            .json(&body);
        if let Some(session) = session {
            request = request.header("session_id", session);
        }
        let response = request.send().await.unwrap();
        (response.status().as_u16(), response.text().await.unwrap())
    }

    fn wait_for_records(gateway: &Gateway, count: usize) -> Vec<LedgerRecord> {
        let mut records = Vec::new();
        for _ in 0..100 {
            records = gateway.recent_requests(100).unwrap();
            if records.len() >= count {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        records
    }

    #[test]
    fn routing_group_fails_over_only_before_a_reply_starts() {
        let h = route_harness(
            "route-failover",
            &[
                ("down", None),
                ("busy", Some(Behave::Status(429))),
                ("broken", Some(Behave::Status(503))),
                ("bad", Some(Behave::Status(400))),
                ("trunc", Some(Behave::Truncated)),
                ("ok", Some(Behave::Ok)),
            ],
        );
        use routing::Strategy::Failover;
        for group in [
            routing_group("g", Failover, &["down/m1", "busy/m1", "broken/m1", "ok/m1"]),
            routing_group("h", Failover, &["bad/m1", "ok/m1"]),
            routing_group("t", Failover, &["trunc/m1", "ok/m1"]),
        ] {
            h.gateway.upsert_routing_group(group).unwrap();
        }
        tauri::async_runtime::block_on(async {
            let (status, body) = send(&h, json!({"model": "group/g", "input": "hi"}), None).await;
            assert_eq!(status, 200, "{body}");
            assert_eq!((h.hits("busy"), h.hits("broken"), h.hits("ok")), (1, 1, 1));

            let (status, _) = send(&h, json!({"model": "group/h", "input": "hi"}), None).await;
            assert_eq!(status, 400, "plain 4xx is not retried");
            assert_eq!(h.hits("ok"), 1);

            let (status, body) = send(
                &h,
                json!({"model": "group/t", "input": "hi", "stream": true}),
                None,
            )
            .await;
            assert_eq!(status, 200);
            assert!(body.contains("response.created"));
            assert_eq!(h.hits("trunc"), 1);
            assert_eq!(h.hits("ok"), 1, "a started stream is never switched");

            let models: Value = reqwest::Client::new()
                .get(format!("{}/models", h.base))
                .bearer_auth(&h.token)
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            let ids: Vec<&str> = models["data"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|model| model["id"].as_str())
                .collect();
            assert!(ids.contains(&"group/g") && ids.contains(&"group/t"));
        });

        let decisions = h.gateway.recent_route_decisions(10);
        let failover = decisions.iter().find(|d| d.group == "g").unwrap();
        assert_eq!(failover.chosen.as_deref(), Some("ok/m1"));
        assert_eq!(
            failover
                .attempts
                .iter()
                .map(|a| (a.outcome, a.status))
                .collect::<Vec<_>>(),
            vec![
                ("failed", None),
                ("failed", Some(429)),
                ("failed", Some(503)),
                ("ok", Some(200))
            ]
        );
        let rejected = decisions.iter().find(|d| d.group == "h").unwrap();
        assert_eq!(rejected.chosen, None);
        assert_eq!(rejected.attempts.len(), 1);

        let records = wait_for_records(&h.gateway, 7);
        let served = records.iter().find(|r| r.provider == "ok" && r.ok).unwrap();
        assert_eq!(served.group.as_deref(), Some("g"));
        assert_eq!(served.member.as_deref(), Some("ok/m1"));
        assert_eq!(served.requested_model, "group/g");
        assert_eq!((served.input, served.output), (5, 2));
        assert!(records
            .iter()
            .any(|r| r.provider == "busy" && r.status == 429 && !r.ok));
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn routing_group_keeps_sessions_and_applies_rules() {
        let h = route_harness(
            "route-affinity",
            &[("a", Some(Behave::Ok)), ("b", Some(Behave::Ok))],
        );
        let mut group = routing_group("mix", routing::Strategy::Rotate, &["a/m1", "b/m1"]);
        group.rules.push(routing::RoutingRule {
            condition: routing::RuleCondition::HasImage,
            member: "b/m1".into(),
        });
        h.gateway.upsert_routing_group(group).unwrap();
        tauri::async_runtime::block_on(async {
            for _ in 0..3 {
                let (status, _) =
                    send(&h, json!({"model": "group/mix", "input": "hi"}), Some("s1")).await;
                assert_eq!(status, 200);
            }
            assert!(
                (h.hits("a"), h.hits("b")) == (3, 0) || (h.hits("a"), h.hits("b")) == (0, 3),
                "one session stays on one member"
            );
            let before = (h.hits("a"), h.hits("b"));
            send(&h, json!({"model": "group/mix", "input": "x"}), None).await;
            send(&h, json!({"model": "group/mix", "input": "y"}), None).await;
            assert_eq!(
                (h.hits("a") - before.0, h.hits("b") - before.1),
                (1, 1),
                "rotation"
            );
            let before = (h.hits("a"), h.hits("b"));
            for _ in 0..3 {
                let body =
                    json!({"model": "group/mix", "input": "hi", "prompt_cache_key": "conv-7"});
                assert_eq!(send(&h, body, None).await.0, 200);
            }
            let moved = (h.hits("a") - before.0, h.hits("b") - before.1);
            assert!(
                moved == (3, 0) || moved == (0, 3),
                "a body cache key pins without a session header"
            );
            let image = json!({"model": "group/mix", "input": [{"role": "user", "content": [
                {"type": "input_image", "image_url": "data:image/png;base64,AAAA"}]}]});
            let b_before = h.hits("b");
            send(&h, image, Some("s1")).await;
            assert_eq!(h.hits("b"), b_before + 1, "image rule beats affinity");
        });
        let latest = &h.gateway.recent_route_decisions(1)[0];
        assert_eq!(
            (latest.reason, latest.detail.as_str()),
            ("rule", "含图片输入")
        );
        let codex = CodexConfig::new(h.dir.join("codex-home/config.toml"), &h.dir);
        assert!(h.gateway.codex_preview(&codex, "group/mix").is_ok());
        assert!(h.gateway.codex_preview(&codex, "group/none").is_err());
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn invalid_providers_and_keys_are_rejected() {
        let dir = temp_dir("invalid");
        let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
        let mut bad = provider("Bad_ID", 1, WireApi::Chat);
        assert!(gateway.upsert_provider(bad.clone()).is_err());
        bad.id = "ok".into();
        bad.base_url = "https://user:pw@example.com/v1".into();
        assert!(gateway.upsert_provider(bad).is_err());
        assert!(gateway
            .set_provider_key(SetProviderKeyInput {
                id: "missing".into(),
                key: "sk-x".into()
            })
            .is_err());
        assert!(
            !gateway.status().running,
            "no enabled provider means no listener"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn switched_off_gateway_never_listens_and_stopping_frees_the_port() {
        let dir = temp_dir("switch");
        let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
        gateway.set_enabled(false);
        gateway
            .upsert_provider(provider("a", 1, WireApi::Chat))
            .unwrap();
        gateway.start_if_needed();
        assert!(!gateway.status().running, "switched off: no listener");

        gateway.set_enabled(true);
        let status = gateway.status();
        assert!(status.running, "{status:?}");
        let port = status.port;
        assert!(std::net::TcpListener::bind(("127.0.0.1", port)).is_err());

        gateway.set_enabled(false);
        let status = gateway.status();
        assert!(!status.running && status.base_url.is_none());
        let mut freed = false;
        for _ in 0..100 {
            if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
                freed = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(freed, "port {port} is released after switching off");
        gateway
            .upsert_provider(provider("b", 1, WireApi::Chat))
            .unwrap();
        assert!(
            !gateway.status().running,
            "provider edits do not restart it"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn was_in_use_requires_unrestored_agent_backups() {
        let h = harness("in-use");
        assert!(
            !h.gateway.was_in_use(),
            "enabled providers alone do not count as in use without agent backups"
        );

        let dir = temp_dir("in-use-agent");
        let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
        let mut disabled = provider("off", 1, WireApi::Chat);
        disabled.enabled = false;
        gateway.upsert_provider(disabled).unwrap();
        assert!(
            !gateway.was_in_use(),
            "a disabled provider alone is not use"
        );

        let codex = CodexConfig::new(h.dir.join("codex-home/config.toml"), &h.dir);
        assert!(!h.gateway.was_in_use());
        h.gateway
            .codex_apply(
                &codex,
                CodexApplyInput {
                    model: "resp/m1".into(),
                    expected_version: None,
                },
            )
            .unwrap();
        assert!(
            h.gateway.was_in_use(),
            "Codex backup manifest marks gateway as in use"
        );
        h.gateway
            .upsert_provider(ProviderRecord {
                enabled: false,
                ..provider("resp", 1, WireApi::Responses)
            })
            .unwrap();
        assert!(h.gateway.was_in_use(), "Codex still points at the gateway");
        h.gateway.codex_restore(&codex, false).unwrap();
        assert!(!h.gateway.was_in_use());

        std::fs::create_dir_all(dir.join("agent-backup-v1/opencode")).unwrap();
        assert!(!gateway.was_in_use());
        std::fs::write(dir.join("agent-backup-v1/opencode/manifest.json"), "{}").unwrap();
        assert!(gateway.was_in_use());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&h.dir);
    }

    #[test]
    fn reveal_local_token_is_main_window_only_and_stable() {
        let dir = temp_dir("reveal");
        let secrets = Arc::new(MemorySecrets::default());
        let gateway = Gateway::new(&dir, secrets.clone(), 0);

        for label in ["widget", "wallpaper", "Main", ""] {
            assert_eq!(
                reveal_local_token(label, &gateway).unwrap_err(),
                "网关设置只允许主窗口调用。"
            );
        }
        assert!(
            secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().is_none(),
            "a rejected caller must not even mint the token"
        );

        let token = reveal_local_token("main", &gateway).unwrap();
        assert!(token.starts_with("tl-") && token.len() >= 35);
        assert_eq!(
            secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().as_deref(),
            Some(token.as_str())
        );
        assert_eq!(reveal_local_token("main", &gateway).unwrap(), token);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn routing_feed_is_readable_by_main_and_widgets_only() {
        for label in ["main", "widget", "desktop-widget"] {
            assert!(ensure_routing_feed_label(label).is_ok(), "{label}");
        }
        for label in ["wallpaper", "Main", "widget-evil", ""] {
            assert!(ensure_routing_feed_label(label).is_err(), "{label}");
        }
    }

    #[test]
    fn routing_feed_drops_sessions_errors_and_details() {
        let decision = RouteDecision {
            ts: "2026-10-23T00:00:00Z".into(),
            request_id: "r1".into(),
            group: "coding".into(),
            session: Some("session-secret".into()),
            reason: "failover",
            detail: "detail-secret".into(),
            chosen: Some("b/m".into()),
            attempts: vec![routing::RouteAttempt {
                member: "a/m".into(),
                outcome: "failed",
                status: Some(429),
                error: Some("error-secret".into()),
            }],
            trace: vec![routing::MemberTrace {
                member: "a/m".into(),
                rank: Some(0),
                verdict: "failed",
                reasons: vec!["strategy_first", "rate_limited"],
                detail: Some("detail-secret".into()),
            }],
        };
        let record = LedgerRecord {
            ts: "2026-10-23T00:00:01Z".into(),
            request_id: "att-1".into(),
            logical_request_id: Some("r1".into()),
            agent: Some("codex".into()),
            session: Some("session-secret".into()),
            endpoint: "endpoint-secret".into(),
            provider: "b".into(),
            requested_model: "group/coding".into(),
            upstream_model: "m".into(),
            wire: "responses".into(),
            stream: true,
            status: 200,
            ok: true,
            input: 1,
            output: 1,
            cache_read: 0,
            cache_write: 0,
            latency_ms: 5,
            error: Some("error-secret".into()),
            group: Some("coding".into()),
            member: Some("b/m".into()),
            context: None,
            first_token_ms: None,
        };
        let feed = RoutingFeed {
            running: true,
            decisions: vec![decision.into()],
            requests: vec![record.into()],
        };
        let json = serde_json::to_string(&feed).unwrap();
        assert!(!json.contains("secret"), "{json}");
        let value: Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value["decisions"][0]["attempts"][0]["status"], 429);
        assert_eq!(value["decisions"][0]["chosen"], "b/m");
        assert_eq!(value["requests"][0]["logicalRequestId"], "r1");
        assert_eq!(value["requests"][0]["agent"], "codex");
    }
}
