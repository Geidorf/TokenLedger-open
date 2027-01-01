// Mirrors src-tauri/src/gateway (camelCase over IPC). Provider keys never
// appear here: the frontend can set or delete a key, never read one back.

import type { AgentBackup, AppSettings, RequestContext, ShowMessage } from '../../types';

/**
 * 网关工作区里「弹一条提示」的回调签名。
 *
 * 此前 `AgentsPage` / `ProvidersPage` / `RoutingPage` / `RequestLogPage` / `ContentSamplingPanel` 与
 * `ModelWorkspace` 六个文件各自手写一遍 `(type: ToastType, text: string) => void`。这类签名
 * 写错不会有任何测试变红——比如某处把 `text` 写成可选、或把 `ToastType` 换成 `string`，
 * 调用方仍能编译，只在运行时少传一个参数。`onConfirm` 已经有权威类型 `RequestConfirmation`
 * （8 处都在用），`onNotify` 缺的正是同一个东西。
 */
/** 网关工作区用的提示回调；权威定义在 `src/types.ts` 的 [ShowMessage]（hooks 也要用它）。 */
export type GatewayNotify = ShowMessage;

/** 供应商上游协议；与 `src-tauri/src/gateway/store.rs::WireApi` 逐个对应，`helpers.test.ts` 校验。 */
export type WireApi = 'responses' | 'chat' | 'anthropic';
/** 供应商鉴权方式；与 `store.rs::AuthMode` 对应，同样由 `helpers.test.ts` 校验。 */
export type AuthMode = 'key' | 'none';

export interface GatewayStatus {
  running: boolean;
  /** 临时暂停：停监听但不动总开关。 */
  paused: boolean;
  port: number;
  baseUrl?: string | null;
  tokenHint?: string | null;
  error?: string | null;
  providerCount: number;
  enabledCount: number;
  /** 正在处理（响应体未读完也算）的请求数；没在监听时为 0。旧版后端没有这个字段。 */
  activeRequests?: number;
  /** 同时处理的请求上限；超出的请求直接收到 503。旧版后端没有这个字段。 */
  maxActiveRequests?: number;
}

export interface ProviderRecord {
  id: string;
  name: string;
  baseUrl: string;
  wire: WireApi;
  authMode?: AuthMode;
  models: string[];
  enabled: boolean;
}

export interface ProviderView extends ProviderRecord {
  hasKey: boolean;
  /** 预算已用完，路由组暂时把它排到最后。 */
  overBudget?: boolean;
}

export interface LedgerRecord {
  ts: string;
  requestId: string;
  /** 同一逻辑请求可有多个计费尝试；兼容旧账本。 */
  logicalRequestId?: string | null;
  agent?: string | null;
  session?: string | null;
  endpoint: string;
  provider: string;
  requestedModel: string;
  upstreamModel: string;
  wire: string;
  stream: boolean;
  status: number;
  ok: boolean;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  latencyMs: number;
  error?: string | null;
  group?: string | null;
  member?: string | null;
  /** Prompt 各部分的大小，不含内容。 */
  context?: RequestContext | null;
  /** 本次尝试从开始到首个输出事件的毫秒数，仅流式。 */
  firstTokenMs?: number | null;
}

export type RoutingStrategy = 'failover' | 'rotate' | 'manual' | 'weighted';

export type RuleCondition =
  | { kind: 'hasImage' }
  | { kind: 'inputCharsOver'; chars: number }
  | { kind: 'reasoningEffort'; efforts: string[] }
  | { kind: 'agent'; agents: string[] }
  | { kind: 'timeWindow'; start: string; end: string }
  | { kind: 'compact' };

export type RuleKind = RuleCondition['kind'];

export interface RoutingRule {
  condition: RuleCondition;
  member: string;
}

export interface RoutingGroup {
  id: string;
  name: string;
  strategy: RoutingStrategy;
  members: string[];
  manualMember?: string | null;
  rules: RoutingRule[];
  /** Member → weight 1–100 for `weighted`; a missing member weighs 1. */
  weights?: Record<string, number>;
  sessionTtlSecs: number;
  enabled: boolean;
}

/** A member tried after the others for now because it recently failed. */
export interface CoolingMember {
  member: string;
  remainingSecs: number;
  failures: number;
}

export type HealthStatus = 'healthy' | 'degraded' | 'down' | 'idle';

/** Passive health from the gateway's own ledger over the last day. */
export interface HealthStats {
  requests: number;
  ok: number;
  successRate: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  rateLimited: number;
  skipped: number;
  /** Trace reason codes (see TRACE_REASON_LABEL), most frequent first. */
  codes: { code: string; count: number }[];
  statuses: { status: number; count: number }[];
  lastOkAt: string | null;
  lastFailureAt: string | null;
}

export interface HealthBucket {
  start: string;
  requests: number;
  failed: number;
  p95Ms: number | null;
}

export interface ProviderHealth {
  provider: string;
  status: HealthStatus;
  reasons: string[];
  stats: HealthStats;
  models: { model: string; status: HealthStatus; stats: HealthStats }[];
  buckets: HealthBucket[];
  recentFailures: { ts: string; model: string; status: number; code: string; error: string | null }[];
  cooling: CoolingMember[];
  /** Active probes, newest first; empty while probing is off. */
  probes?: ProbeResult[];
}

/** Optional active probe: one `GET …/models` per provider with its own key. Off by default. */
export interface ProbeSettings {
  enabled: boolean;
  intervalMins: number;
}

export interface ProbeResult {
  ts: string;
  ok: boolean;
  status: number | null;
  latencyMs: number;
  /** Trace reason code; `probe_unsupported` when the provider has no model list. */
  code: string;
  error: string | null;
}

export interface ModelSpeed {
  provider: string;
  model: string;
  replies: number;
  /** 输出 Token ÷ 整次耗时，含等首字的时间，与用量页同一口径。 */
  outputTps: number;
  /** 首字等待的中位数；没有流式回复时为 null。 */
  firstTokenMs: number | null;
}

export interface SpeedReport {
  windowDays: number;
  minReplies: number;
  models: ModelSpeed[];
}

export interface HealthReport {
  generatedAt: string;
  windowHours: number;
  probe?: ProbeSettings;
  providers: ProviderHealth[];
}

export interface RouteAttempt {
  member: string;
  outcome: 'ok' | 'rejected' | 'failed' | 'skipped' | string;
  status?: number | null;
  error?: string | null;
}

/**
 * Why one group member was chosen, tried, passed over or left out of a
 * decision. `reasons` are machine codes; unknown codes are shown as is.
 */
export interface MemberTrace {
  member: string;
  /** Position among the candidates; null when left out of the plan. */
  rank?: number | null;
  verdict: 'chosen' | 'failed' | 'rejected' | 'skipped' | 'not_reached' | 'excluded' | string;
  reasons: string[];
  detail?: string | null;
}

export interface RouteDecision {
  ts: string;
  requestId: string;
  group: string;
  session?: string | null;
  reason: 'rule' | 'affinity' | 'failover' | 'rotate' | 'manual' | string;
  detail: string;
  chosen?: string | null;
  attempts: RouteAttempt[];
  /** One entry per group member; absent from builds before the trace existed. */
  trace?: MemberTrace[];
}

/**
 * `gateway_routing_feed`: the redacted view the live routing stage draws in
 * the widget windows (no session, error body, decision detail or tokens).
 */
export type RoutingFeedDecision = Pick<RouteDecision, 'ts' | 'requestId' | 'group' | 'chosen'> & {
  attempts: Array<Pick<RouteAttempt, 'member' | 'outcome' | 'status'>>;
};
export type RoutingFeedRequest = Pick<LedgerRecord, 'ts' | 'requestId' | 'logicalRequestId' | 'agent' | 'provider' | 'requestedModel' | 'upstreamModel' | 'group' | 'status' | 'ok'>;
export interface RoutingFeed {
  running: boolean;
  decisions: RoutingFeedDecision[];
  requests: RoutingFeedRequest[];
}


/** 改端口的结果；`agents` 只列换了地址的和没换成的（带 `error`）。 */
export interface GatewayPortChange {
  settings: AppSettings;
  agents: { agent: string; error: string | null }[];
}

/** Common shape of an Agent config writer's inspection (Codex first). */
export interface AgentInspection {
  agent?: string;
  configPath: string;
  exists: boolean;
  version: string;
  pointsToGateway: boolean;
  /** 接着网关，但写的还是改端口前的地址。 */
  addressOutdated?: boolean;
  model?: string | null;
  backup?: AgentBackup | null;
  warnings: string[];
}

export interface CodexInspection extends AgentInspection {
  modelProvider?: string | null;
  activeProfile?: string | null;
}

export interface AgentPreview {
  configPath: string;
  changed: boolean;
  beforeVersion: string;
  diff: string;
  warnings: string[];
}

export interface AgentApplyResult {
  configPath: string;
  changed: boolean;
  version: string;
  backupCreated: boolean;
}

export interface AgentRestoreResult {
  configPath: string;
  removed: boolean;
  version: string;
}

export interface LegacyInspection {
  profileCount: number;
  receiptId: string | null;
  state: 'none' | 'pending' | 'active' | 'indeterminate' | 'restored' | 'kept';
  configVersion: string | null;
  canRestore: boolean;
  reason: string | null;
}

/** `gateway_request_log` 的筛选；空值表示不限。 */
export interface RequestLogQuery {
  since?: string | null;
  until?: string | null;
  agent?: string | null;
  provider?: string | null;
  model?: string | null;
  /** `ok` | `error` | `4xx` | `5xx` | `retried` | 具体状态码 */
  status?: string | null;
  minLatencyMs?: number | null;
  maxLatencyMs?: number | null;
  search?: string | null;
  offset?: number;
  limit?: number;
}

export interface RequestLogAttempt {
  ts: string;
  requestId: string;
  provider: string;
  upstreamModel: string;
  member?: string | null;
  status: number;
  ok: boolean;
  latencyMs: number;
  firstTokenMs?: number | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  error?: string | null;
  costUsd?: number | null;
}

/** 一条逻辑请求：同一请求的多次尝试（重试、切换）合成一行。只有元数据，没有请求或回复内容。 */
export interface RequestLogEntry {
  id: string;
  startedAt: string;
  ts: string;
  agent?: string | null;
  session?: string | null;
  endpoint: string;
  wire: string;
  stream: boolean;
  requestedModel: string;
  group?: string | null;
  provider: string;
  upstreamModel: string;
  status: number;
  ok: boolean;
  error?: string | null;
  latencyMs: number;
  firstTokenMs?: number | null;
  outputTps?: number | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd?: number | null;
  context?: RequestContext | null;
  retries: number;
  switched: boolean;
  attempts: RequestLogAttempt[];
  decision?: RouteDecision | null;
}

export interface RequestLogPage {
  entries: RequestLogEntry[];
  total: number;
  offset: number;
  retained: number;
  oldest?: string | null;
  facets: { agents: string[]; providers: string[]; models: string[] };
}

export type ContentSamplingMode = 'off' | 'next' | 'filter';

/** 本机加密内容采样的当前状态；sampleIds 是逻辑请求 ID。 */
export interface ContentSamplingStatus {
  mode: ContentSamplingMode;
  paused?: boolean;
  pending?: boolean;
  remaining: number | null;
  expiresAt: string | null;
  agent: string | null;
  group: string | null;
  failuresOnly: boolean;
  sampleIds: string[];
  storedCount: number;
  storedBytes: number;
  error: string | null;
}

export interface ContentSamplingInput {
  mode: ContentSamplingMode;
  count?: number;
  agent?: string | null;
  group?: string | null;
  failuresOnly?: boolean;
  durationHours?: number;
  confirmed?: boolean;
  deleteExisting?: boolean;
}

/** 后端解密后的单条样本；只允许停留在当前详情组件的内存里。 */
export interface ContentSample {
  id: string;
  createdAt: string;
  status: number;
  stream: boolean;
  truncated: boolean;
  request: string;
  response: string;
}

/** `peer_live_snapshot` 的一项：外部网关正在处理的请求（契约 peer-live-v1）。 */
export interface PeerLiveRequest {
  id: number;
  agent: string;
  /** 路由决定前为空。 */
  model: string;
  provider: string;
  started: string;
  ms: number;
  /** `slot` 排队、`rpm` 等配额窗口、`upstream` 已发往上游；未知时为空。 */
  phase: string;
}

/** 最近完成的一次路由的一次尝试。 */
export interface PeerRouteAttempt {
  provider: string;
  /** `rejected`：未发往供应商就被拒绝（如限额）。 */
  outcome: 'ok' | 'failed' | 'rejected';
  /** 失败时的 HTTP 状态码。 */
  status?: number;
}

/** 外部网关最近完成的路由，尝试按先后排列；回退时有多次尝试。 */
export interface PeerRecentRoute {
  id: string;
  agent: string;
  model: string;
  ended: string;
  /** 最多 16 次：前面的尝试加上最后一次，最终结果总在末尾。 */
  attempts: PeerRouteAttempt[];
  /** 中间省略的尝试数，没有省略时不出现。 */
  omitted?: number;
}

export interface PeerLiveSnapshot {
  reachable: boolean;
  port: number;
  requests: number;
  waiting: number;
  tools: number;
  active: PeerLiveRequest[];
  /** 最多 32 条，最新在前；外部网关没运行时也会读取。 */
  recent: PeerRecentRoute[];
}
