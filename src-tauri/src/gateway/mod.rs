//! Local model gateway (T10.263): one OpenAI-compatible endpoint on
//! 127.0.0.1 that routes `provider_id/model` to the configured upstream,
//! converts Responses requests for Chat-only providers, and keeps a usage
//! ledger. Agents only ever see the local token, never a provider key.

mod agent_config;
mod agents;
mod anthropic;
mod codex_config;
pub(crate) mod config_file;
mod content_capture;
mod content_sampling;
pub(crate) mod content_sampling_commands;
mod content_sanitize;
mod content_stream;
mod context_size;
mod convert;
mod gemini;
mod health;
mod ledger;
mod legacy_restore;
mod policy;
mod probe;
mod protocol;
pub mod request_log;
mod routing;
mod routing_health;
mod server;
mod speed;
mod sse;
mod store;
mod upstream;

use crate::poisoned_lock;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex, RwLock};

pub use agent_config::{
    AgentApplyResult, AgentBackupView, AgentInspection, AgentPreview, AgentRestoreResult,
};
use agent_config::{AgentConfig, AgentTarget};
pub use codex_config::{CodexConfig, CodexInspection};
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
pub use speed::SpeedReport;
#[cfg(test)]
pub use store::MemorySecrets;
use store::{ensure_local_token, provider_account, ProviderStore};
pub(crate) use store::{load_providers_readonly, read_provider_key};
pub use store::{
    valid_id, validate_provider, AuthMode, KeyringSecrets, ProviderRecord, SecretStore, WireApi,
};

/// 取互斥锁，忽略"中毒"状态：网关的状态锁只在写坏内部不变式时才可能中毒，而那是 bug 而不是
/// 需要向上传播的错误——继续用内部值比 panic 更能保住用户正在跑的代理。
///
/// 这段实现曾在 `probe`、`routing`、`routing_health` 各写一份；它定义的是**网关的锁语义**，
/// 所以归到模块根。
pub(super) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    poisoned_lock::lock(mutex)
}

pub const DEFAULT_PORT: u16 = 3462;
/// Codex 有自己的配置写入器，不在 `agents::AGENTS` 里。
const CODEX: &str = "codex";
const MAX_KEY_LENGTH: usize = 4096;
/// Providers probed at the same time in one round.
const PROBE_CONCURRENCY: usize = 4;

struct Shared {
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

mod model;

#[cfg(test)]
pub(crate) use model::RoutingFeedRequest;
pub use model::{
    AgentApplyInput, AgentReaddress, CodexApplyInput, GatewayPortChange, GatewayStatus,
    ProviderView, RoutingFeed, SetProviderKeyInput,
};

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
            return Err(msg!(
                "端口必须大于等于 1024",
                "The port must be 1024 or higher"
            ));
        }
        let current_port = self.port.load(Ordering::SeqCst);
        if current_port == port {
            return Ok(port);
        }
        let was_running = matches!(*poisoned_lock::lock(&self.state), RunState::Running { .. });
        let should_restart = was_running
            || (self.enabled.load(Ordering::SeqCst) && !self.paused.load(Ordering::SeqCst));
        if should_restart {
            match std::net::TcpListener::bind(("127.0.0.1", port)) {
                Ok(probe_listener) => drop(probe_listener),
                Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
                    return Err(msg!(
                        "端口 {port} 已被本机其他程序占用，请更换端口或先关闭占用程序",
                        "Port {port} is in use by another program on this computer. Choose another port or close that program first"
                    ));
                }
                Err(error) => {
                    return Err(msg!(
                        "端口 {port} 不可用：{error}",
                        "Port {port} is not available: {error}"
                    ));
                }
            }
        }
        self.port.store(port, Ordering::SeqCst);
        if should_restart {
            self.stop();
            self.start_if_needed();
            let failed = match &*poisoned_lock::lock(&self.state) {
                RunState::Failed(error) => Some(error.clone()),
                _ => None,
            };
            if let Some(error) = failed {
                // 新端口起不来就回到原端口，Agent 配置还没动过，照旧可用。
                self.port.store(current_port, Ordering::SeqCst);
                self.start_if_needed();
                return Err(error);
            }
        }
        Ok(port)
    }

    /// 改端口后把已接管的 Agent 一起换到新地址。逐个进行，一个失败不影响其余；
    /// 失败的保持原样，再保存一次端口就会重试。只返回改了的和没改成的。
    pub fn readdress_connected_agents(&self) -> Vec<AgentReaddress> {
        let base_url = self.local_base_url();
        self.connected_agents()
            .into_iter()
            .filter_map(|agent| {
                let result = if agent == CODEX {
                    CodexConfig::discover(&self.dir).and_then(|codex| codex.readdress(&base_url))
                } else {
                    self.agent_config(&agent)
                        .and_then(|config| config.readdress(&base_url))
                };
                match result {
                    Ok(false) => None,
                    Ok(true) => Some(AgentReaddress { agent, error: None }),
                    Err(error) => Some(AgentReaddress {
                        agent,
                        error: Some(error),
                    }),
                }
            })
            .collect()
    }

    /// 留有未恢复备份清单的 Agent，Codex 也算一个。
    fn connected_agents(&self) -> Vec<String> {
        let mut agents = agent_config::connected(&self.dir);
        if codex_config::connected(&self.dir) {
            agents.insert(0, CODEX.to_string());
        }
        agents
    }

    /// 停掉网关会不会让某个 Agent 断线。接管过但读不出配置的按会算。
    pub fn has_attached_agents(&self) -> bool {
        self.connected_agents().iter().any(|agent| {
            let attached = if agent == CODEX {
                CodexConfig::discover(&self.dir)
                    .and_then(|codex| self.codex_inspect(&codex))
                    .map(|state| state.points_to_gateway)
            } else {
                self.agent_inspect(agent)
                    .map(|state| state.points_to_gateway)
            };
            attached.unwrap_or(true)
        })
    }

    /// 逐个恢复，一个失败不影响其余；有失败时错误里写明已恢复几个、哪些没恢复。
    pub fn restore_connected_agents(&self) -> Result<usize, String> {
        let mut restored = 0usize;
        let mut errors = Vec::new();
        for agent in self.connected_agents() {
            let result = if agent == CODEX {
                CodexConfig::discover(&self.dir).and_then(|codex| codex.restore(false))
            } else {
                self.agent_restore(&agent, false)
            };
            match result {
                Ok(_) => restored += 1,
                Err(error) => errors.push(error),
            }
        }
        if errors.is_empty() {
            return Ok(restored);
        }
        Err(msg!(
            "已恢复 {restored} 个，{} 个没有恢复：{}",
            "Restored {restored}; {} could not be restored: {}",
            errors.len(),
            errors.join(pick!("；", "; "))
        ))
    }

    fn stop(&self) {
        let mut state = poisoned_lock::lock(&self.state);
        if let Some(run) = poisoned_lock::lock(&self.listener).take() {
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
        !self.connected_agents().is_empty()
    }

    /// 有没有至少一个启用的供应商；没有时 `start_if_needed` 不会启动监听。
    pub fn has_enabled_provider(&self) -> bool {
        self.providers().iter().any(|provider| provider.enabled)
    }

    fn providers(&self) -> Vec<ProviderRecord> {
        poisoned_lock::read(&self.shared.providers).clone()
    }

    /// Recover only application-owned pending journals. With no journal this
    /// never discovers or opens an Agent's configuration.
    pub fn recover_pending_configs(&self) -> Result<(), String> {
        use agent_config::transaction;
        if transaction::pending(&codex_config::backup_dir(&self.dir))? {
            CodexConfig::discover(&self.dir)?.recover_pending()?;
        }
        for agent in agents::ids() {
            if transaction::pending(&agent_config::backup_dir(&self.dir, agent))? {
                self.agent_config(agent)?.recover_pending()?;
            }
        }
        Ok(())
    }

    /// Starts listening once at least one provider is enabled; a no-op when
    /// already running or when model access is switched off.
    pub fn start_if_needed(&self) {
        let mut state = poisoned_lock::lock(&self.state);
        if !self.enabled.load(Ordering::SeqCst)
            || self.paused.load(Ordering::SeqCst)
            || matches!(*state, RunState::Running { .. })
            || !self.providers().iter().any(|provider| provider.enabled)
        {
            return;
        }
        if let Err(error) = self.recover_pending_configs() {
            *state = RunState::Failed(msg!(
                "未完成的配置事务需要处理：{error}",
                "An unfinished config change needs attention: {error}"
            ));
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
                *state = RunState::Failed(msg!(
                    "无法监听 127.0.0.1:{target_port}：{error}",
                    "Could not listen on 127.0.0.1:{target_port}: {error}"
                ));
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
        *poisoned_lock::lock(&self.listener) = Some(ListenerRun {
            task,
            gate,
            listener,
        });
        *state = RunState::Running { port, token_hint };
    }

    pub fn status(&self) -> GatewayStatus {
        let providers = self.providers();
        let configured_port = self.port.load(Ordering::SeqCst);
        let state = poisoned_lock::lock(&self.state);
        let (running, port, token_hint, error) = match &*state {
            RunState::Running { port, token_hint } => (true, *port, Some(token_hint.clone()), None),
            RunState::Failed(error) => (false, configured_port, None, Some(error.clone())),
            RunState::Stopped => (false, configured_port, None, self.load_error.clone()),
        };
        let (active_requests, max_active_requests) = server::active_request_slots();
        GatewayStatus {
            running,
            active_requests: if running { active_requests } else { 0 },
            max_active_requests,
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
                let over_budget = self.shared.router.is_over_budget(&record.id);
                Ok(ProviderView {
                    record,
                    has_key,
                    over_budget,
                })
            })
            .collect()
    }

    pub fn upsert_provider(&self, record: ProviderRecord) -> Result<Vec<ProviderView>, String> {
        let id = record.id.clone();
        let moved = {
            let mut providers = poisoned_lock::write(&self.shared.providers);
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
        self.shared.router.recover_provider(&id);
        self.start_if_needed();
        self.list_providers()
    }

    pub fn set_provider_key(&self, input: SetProviderKeyInput) -> Result<(), String> {
        if !self
            .providers()
            .iter()
            .any(|provider| provider.id == input.id)
        {
            return Err(msg!("找不到这个供应商。", "This provider was not found."));
        }
        let key = input.key.trim();
        let account = provider_account(&input.id);
        if !key.is_empty()
            && (key.len() > MAX_KEY_LENGTH
                || key
                    .chars()
                    .any(|character| character.is_whitespace() || character.is_control()))
        {
            return Err(msg!("API key 格式无效。", "The API key format is invalid."));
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
        self.shared.router.recover_provider(&input.id);
        changed
    }

    pub fn delete_provider(&self, id: &str) -> Result<Vec<ProviderView>, String> {
        {
            let mut providers = poisoned_lock::write(&self.shared.providers);
            let next: Vec<ProviderRecord> = providers
                .iter()
                .filter(|provider| provider.id != id)
                .cloned()
                .collect();
            if next.len() == providers.len() {
                return Err(msg!("找不到这个供应商。", "This provider was not found."));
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
        let state = poisoned_lock::lock(&self.state);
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
                None => Err(msg!(
                    "没有启用的路由组「{group_id}」。",
                    "There is no enabled routing group “{group_id}”."
                )),
            };
        }
        if model.len() > 160 || model.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(msg!(
                "模型名「{model}」无效。",
                "The model name “{model}” is invalid."
            ));
        }
        let (provider, upstream_model) = resolve_enabled_provider(&self.providers(), model)?;
        let mut warnings = Vec::new();
        if !provider.models.is_empty() && !provider.models.contains(&upstream_model) {
            warnings.push(msg!(
                "供应商「{}」的模型列表里没有「{upstream_model}」，请确认上游支持它。",
                "Provider “{}” does not list the model “{upstream_model}”. Check that the upstream supports it.",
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
            (true, WireApi::Responses) => Err(msg!(
                "Claude Code 走 Anthropic 接口，供应商「{}」只提供 Responses，请改选 Chat 或 Anthropic 协议的供应商。",
                "Claude Code uses the Anthropic API, but provider “{}” only offers Responses. Choose a provider with the Chat or Anthropic protocol.",
                provider.name
            )),
            (false, WireApi::Anthropic) => Err(msg!(
                "供应商「{}」只提供 Anthropic 接口，目前只能给 Claude Code 使用。",
                "Provider “{}” only offers the Anthropic API, which currently only Claude Code can use.",
                provider.name
            )),
            _ => Ok(()),
        }
    }

    pub fn codex_inspect(&self, codex: &CodexConfig) -> Result<CodexInspection, String> {
        codex.inspect(&self.local_base_url())
    }

    pub fn codex_preview(&self, codex: &CodexConfig, model: &str) -> Result<AgentPreview, String> {
        let warnings = self.check_agent_model(model)?;
        self.check_agent_wire("codex", model)?;
        let token = self.local_token()?;
        let base_url = self.local_base_url();
        let mut preview = codex.preview(&AgentTarget {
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
    ) -> Result<AgentApplyResult, String> {
        self.check_agent_model(&input.model)?;
        self.check_agent_wire("codex", &input.model)?;
        let token = self.local_token()?;
        let base_url = self.local_base_url();
        let result = codex.apply(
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

    pub fn codex_restore(
        &self,
        codex: &CodexConfig,
        force: bool,
    ) -> Result<AgentRestoreResult, String> {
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

    /// Providers the routing groups should try last, from the budget check.
    pub(crate) fn set_over_budget(&self, providers: std::collections::HashSet<String>) {
        self.shared.router.set_over_budget(providers);
    }

    /// Whether calls were recorded since this was last asked.
    pub(crate) fn take_unchecked_calls(&self) -> bool {
        self.shared.ledger.take_unchecked()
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

    /// How fast each model has answered over the last days.
    pub fn model_speed(&self) -> Result<SpeedReport, String> {
        let since = chrono::Utc::now() - chrono::Duration::days(speed::WINDOW_DAYS);
        Ok(speed::summarize(&self.shared.ledger.since(since)?))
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
            match upstream::read_key_in_background(self.shared.secrets.clone(), account).await {
                Ok(Some(key)) => Some(key),
                // No key: the passive report already says so; never probe keyless.
                _ => return (provider.id, None),
            }
        };
        let Ok(url) = protocol::models_url(&provider) else {
            return (provider.id, None);
        };
        let client = upstream::client(&url);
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

/// 按 `供应商ID/模型` 拆出供应商与上游模型名，并要求该供应商已启用。
///
/// `check_agent_model` 与 `server.rs` 的 `find_provider` 此前各写一遍**逐字相同**的七行
/// 与两条错误文案。漂开时同一次请求会在「校验」与「实际转发」两个阶段给出不同的错，
/// 或者一边放行、一边拒绝——而两条路径的测试各自都绿。
pub(crate) fn resolve_enabled_provider(
    providers: &[ProviderRecord],
    model: &str,
) -> Result<(ProviderRecord, String), String> {
    let (provider_id, upstream_model) = model
        .split_once('/')
        .filter(|(id, rest)| !id.is_empty() && !rest.is_empty())
        .ok_or_else(|| {
            msg!(
                "模型名「{model}」需要写成 供应商ID/模型。",
                "The model name “{model}” must be written as provider-id/model."
            )
        })?;
    let provider = providers
        .iter()
        .find(|provider| provider.id == provider_id && provider.enabled)
        .cloned()
        .ok_or_else(|| {
            msg!(
                "没有启用的供应商「{provider_id}」。",
                "There is no enabled provider “{provider_id}”."
            )
        })?;
    Ok((provider, upstream_model.to_string()))
}

fn ensure_main_label(label: &str) -> Result<(), String> {
    crate::app_windows::require_main(
        label,
        pick!(
            "网关设置只允许主窗口调用。",
            "Only the main window can change gateway settings."
        ),
    )
}

fn ensure_main(window: &tauri::WebviewWindow) -> Result<(), String> {
    ensure_main_label(window.label())
}

/// The routing feed is the one gateway read the widget windows may make.
fn ensure_routing_feed_label(label: &str) -> Result<(), String> {
    crate::app_windows::require_main_or_widget(
        label,
        pick!(
            "实时路由只允许主窗口与挂件读取。",
            "Only the main window and widgets can read live routing."
        ),
    )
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
    poisoned_lock::lock(&settings_state).model_access_enabled = settings.model_access_enabled;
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
) -> Result<GatewayPortChange, String> {
    ensure_main(&window)?;
    let previous = gateway.status().port;
    let port = gateway.set_port(port)?;
    let settings = match crate::settings::update_gateway_port(&app, port) {
        Ok(settings) => settings,
        Err(error) => {
            // 设置没存下就别让监听停在一个重启后会丢的端口上。
            if let Err(rollback) = gateway.set_port(previous) {
                log::warn!("failed to return the gateway to its previous port: {rollback}");
            }
            return Err(error);
        }
    };
    poisoned_lock::lock(&settings_state).gateway_port = settings.gateway_port;
    Ok(GatewayPortChange {
        settings,
        agents: gateway.readdress_connected_agents(),
    })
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
    poisoned_lock::lock(&settings_state).gateway_paused = settings.gateway_paused;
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
) -> Result<AgentPreview, String> {
    ensure_main(&window)?;
    gateway.codex_preview(&CodexConfig::discover(gateway.dir())?, &model)
}

#[tauri::command]
pub fn gateway_codex_apply(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    input: CodexApplyInput,
) -> Result<AgentApplyResult, String> {
    ensure_main(&window)?;
    gateway.codex_apply(&CodexConfig::discover(gateway.dir())?, input)
}

#[tauri::command]
pub fn gateway_codex_restore(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
    force: Option<bool>,
) -> Result<AgentRestoreResult, String> {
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
        .map_err(|error| {
            msg!(
                "读取健康度失败：{error}",
                "Could not read provider health: {error}"
            )
        })?
}

/// Output speed and first-token wait per model, from the local diagnostic
/// ledger; main window only, never contacts an upstream.
#[tauri::command]
pub async fn gateway_model_speed(
    window: tauri::WebviewWindow,
    gateway: tauri::State<'_, Arc<Gateway>>,
) -> Result<SpeedReport, String> {
    ensure_main(&window)?;
    let gateway = Arc::clone(&gateway);
    tauri::async_runtime::spawn_blocking(move || gateway.model_speed())
        .await
        .map_err(|error| {
            msg!(
                "读取模型速度失败：{error}",
                "Could not read model speed: {error}"
            )
        })?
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
        .map_err(|error| {
            msg!(
                "读取健康度失败：{error}",
                "Could not read provider health: {error}"
            )
        })?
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
mod tests;
