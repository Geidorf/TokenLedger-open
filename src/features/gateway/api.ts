import { invoke } from '@tauri-apps/api/core';
import type { AppSettings } from '../../types';
import type { AgentApplyResult, AgentInspection, AgentPreview, AgentRestoreResult, CodexInspection, CoolingMember, GatewayPortChange, GatewayStatus, HealthReport, LedgerRecord, ProbeSettings, ProviderRecord, ProviderView, RequestLogPage, RequestLogQuery, RouteDecision, RoutingGroup, SpeedReport } from './types';

export const gatewayStatus = () => invoke<GatewayStatus>('gateway_status');

/** 模型接入总开关（U-112）：落盘并启停网关监听，返回最新设置；不改任何 Agent 配置。 */
export const setModelAccess = (enabled: boolean) => invoke<AppSettings>('gateway_set_model_access', { enabled });

/** 临时暂停：停止监听但不改总开关，恢复时按当前总开关重新起监听。返回落盘后的设置。 */
export const setGatewayPaused = (paused: boolean) =>
  invoke<AppSettings>('gateway_set_paused', { paused });

/** 改端口：落盘、重启监听，并把已接管的 Agent 换到新地址；被占用时抛错。同一端口再存一次会重试没换成的。 */
export const setGatewayPort = (port: number) => invoke<GatewayPortChange>('gateway_set_port', { port });

/** 已接手原生侧发来的退出询问；不应答它会自己退出。 */
export const quitPromptReady = () => invoke<void>('app_quit_prompt_ready');

/** 立即退出应用。 */
export const quitApp = () => invoke<void>('app_quit');

/** 把仍有网关备份清单的 Agent 配置恢复原样，返回恢复的个数。 */
export const restoreConnectedAgents = () => invoke<number>('gateway_restore_connected_agents');

export const listProviders = () => invoke<ProviderView[]>('gateway_list_providers');

export const upsertProvider = (provider: ProviderRecord) =>
  invoke<ProviderView[]>('gateway_upsert_provider', { provider });

/** An empty key deletes the stored key. There is no command to read it back. */
export const setProviderKey = (id: string, key: string) =>
  invoke<void>('gateway_set_provider_key', { input: { id, key } });

export const deleteProvider = (id: string) => invoke<ProviderView[]>('gateway_delete_provider', { id });

/** The full local token, only for an explicit copy click: hand it to the clipboard and drop it. */
export const revealLocalToken = () => invoke<string>('gateway_reveal_local_token');

export const recentRequests = (limit = 50) => invoke<LedgerRecord[]>('gateway_recent_requests', { limit });

/** 请求日志一页（筛选、搜索、分页）；只有元数据，费用按本机价格表估算。 */
export const requestLog = (query: RequestLogQuery) => invoke<RequestLogPage>('gateway_request_log', { query });

/** 按同一筛选导出全部匹配请求到应用数据目录下的固定 CSV 文件。 */
export const exportRequestLog = (query: RequestLogQuery) =>
  invoke<{ message: string; path: string }>('gateway_request_log_export', { query });

export const listRoutingGroups = () => invoke<RoutingGroup[]>('gateway_list_routing_groups');

export const upsertRoutingGroup = (group: RoutingGroup) =>
  invoke<RoutingGroup[]>('gateway_upsert_routing_group', { group });

export const deleteRoutingGroup = (id: string) => invoke<RoutingGroup[]>('gateway_delete_routing_group', { id });

export const modelSpeed = () => invoke<SpeedReport>('gateway_model_speed');
export const providerHealth = () => invoke<HealthReport>('gateway_provider_health');

export const setHealthProbe = (settings: ProbeSettings) =>
  invoke<ProbeSettings>('gateway_set_health_probe', { enabled: settings.enabled, intervalMins: settings.intervalMins });

export const probeProviders = () => invoke<HealthReport>('gateway_probe_providers');

export const routingCooldowns = () => invoke<CoolingMember[]>('gateway_routing_cooldowns');

export const recentRouteDecisions = (limit = 30) =>
  invoke<RouteDecision[]>('gateway_recent_route_decisions', { limit });

export const codexInspect = () => invoke<CodexInspection>('gateway_codex_inspect');

export const codexPreview = (model: string) => invoke<AgentPreview>('gateway_codex_preview', { model });

export const codexApply = (model: string, expectedVersion?: string) =>
  invoke<AgentApplyResult>('gateway_codex_apply', { input: { model, expectedVersion } });

export const codexRestore = (force = false) => invoke<AgentRestoreResult>('gateway_codex_restore', { force });

export const agentInspect = (agent: string) => invoke<AgentInspection>('gateway_agent_inspect', { agent });

export const agentPreview = (agent: string, model: string) => invoke<AgentPreview>('gateway_agent_preview', { agent, model });

export const agentApply = (agent: string, model: string, expectedVersion?: string) =>
  invoke<AgentApplyResult>('gateway_agent_apply', { input: { agent, model, expectedVersion } });

export const agentRestore = (agent: string, force = false) => invoke<AgentRestoreResult>('gateway_agent_restore', { agent, force });


export const legacyInspect = () => invoke<import('./types').LegacyInspection>('gateway_legacy_inspect');
export const legacyRestore = (receiptId: string, expectedVersion: string, keepCurrent = false) =>
  invoke<import('./types').LegacyInspection>('gateway_legacy_restore', { input: { receiptId, expectedVersion, keepCurrent } });

// 内容采样只返回给主窗口。读取结果不进入日志、缓存或持久化存储。
export const contentSamplingStatus = () =>
  invoke<import('./types').ContentSamplingStatus>('gateway_content_sampling_status');

export const setContentSampling = (input: import('./types').ContentSamplingInput) =>
  invoke<import('./types').ContentSamplingStatus>('gateway_set_content_sampling', { input });

export const readContentSample = (id: string) =>
  invoke<import('./types').ContentSample>('gateway_read_content_sample', { id });

/** `null` 删除全部已有样本。 */
export const deleteContentSamples = (ids: string[] | null) =>
  invoke<import('./types').ContentSamplingStatus>('gateway_delete_content_samples', { ids });
