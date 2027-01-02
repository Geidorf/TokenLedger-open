import type { StatsData } from '../types';
import { cacheHitRate, effectiveTokenTotal, effectiveTokens } from '../types';
import { splitModelCacheRead } from './modelDistribution';
import { localized } from '../i18n';

/**
 * 统一「Split by」（按维度拆分）：同一份 StatsData 按 Agent、模型或设备拆分，
 * 选中一项后其他维度随之收窄。只用契约已有字段，不推断：
 * - Agent × 模型的交叉只有 `tools[].models` 里的有效 Token，没有记录数与费用；
 * - 设备只有 `machineDistribution` 的整体构成，不能与 Agent、模型交叉；
 * - 账号（网关供应商）只有本机 `providers`（契约 §2.7），只含经网关的记录，同样不与其他维度交叉。
 * 交叉取不到的指标标为不可得，不按 0 显示。
 */
export type SplitDimension = 'agent' | 'model' | 'device' | 'account';
export type SplitMetric = 'tokens' | 'requests' | 'cost';

export interface SplitFocus {
  dimension: SplitDimension;
  id: string;
}

export interface SplitRow {
  id: string;
  /** 当前指标的值；交叉取不到时为 null。 */
  value: number | null;
  /** 占当前列表合计的比例；value 为 null 时为 null。 */
  share: number | null;
  tokens: number;
  requests: number | null;
  cost: number | null;
  /** 缓存命中率 = 缓存读 ÷（输入 + 缓存读）；读写拆分不可证明或是交叉行时为 null。 */
  cacheHit: number | null;
}

export interface SplitResult {
  rows: SplitRow[];
  /** 当前维度与焦点下可用的指标；其余指标在界面上禁用并说明原因。 */
  metrics: SplitMetric[];
  /** 焦点存在但当前维度不能随之收窄（设备 × 其他维度）。 */
  focusIgnored: boolean;
}

export const SPLIT_DIMENSION_LABELS: Record<SplitDimension, string> = localized({
  agent: 'split.dim.agent',
  model: 'split.dim.model',
  device: 'split.dim.device',
  account: 'split.dim.account',
});

const SPLIT_METRIC_LABELS: Record<SplitMetric, string> = localized({
  tokens: 'split.metric.tokens',
  requests: 'split.metric.requests',
  cost: 'split.metric.cost',
});

// label 是 getter，跟随界面语言。
export const SPLIT_DIMENSIONS: { id: SplitDimension; readonly label: string }[] = (['agent', 'model', 'device', 'account'] as const)
  .map((id) => ({ id, get label() { return SPLIT_DIMENSION_LABELS[id]; } }));

export const SPLIT_METRICS: { id: SplitMetric; readonly label: string }[] = (['tokens', 'requests', 'cost'] as const)
  .map((id) => ({ id, get label() { return SPLIT_METRIC_LABELS[id]; } }));

const ALL_METRICS: SplitMetric[] = ['tokens', 'requests', 'cost'];

/**
 * 输出速度（tok/s）：输出 Token ÷ 整次请求耗时。耗时只有网关记录带（含首字等待），
 * 所以这是偏保守的整体速度；没有耗时或没有输出时不可得。
 */
export function outputTokensPerSecond(output: number | undefined, latencyMs: number | undefined): number | null {
  if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs) || latencyMs <= 0) return null;
  if (typeof output !== 'number' || !Number.isFinite(output) || output <= 0) return null;
  return output / (latencyMs / 1000);
}

/** 只有缓存读写之和等于缓存合计（拆分可证明）时才给命中率，与模型分布的口径一致。 */
function provenCacheHit(source: { input?: number; cached?: number; cacheRead?: number; cacheWrite?: number }): number | null {
  const { cacheRead } = splitModelCacheRead({ cached: source.cached ?? 0, cacheRead: source.cacheRead, cacheWrite: source.cacheWrite });
  return cacheRead === null ? null : cacheHitRate(source.input, cacheRead);
}

function metricValue(row: Omit<SplitRow, 'value' | 'share'>, metric: SplitMetric): number | null {
  if (metric === 'tokens') return row.tokens;
  if (metric === 'requests') return row.requests;
  return row.cost;
}

/**
 * `costTotal`：费用占比的分母用同范围汇总的总费用（与模型费用分布一致），
 * 有费用没落到任何一行时，已知行不会被放大成 100%。
 */
function finish(rows: Omit<SplitRow, 'value' | 'share'>[], metric: SplitMetric, metrics: SplitMetric[], focusIgnored: boolean, costTotal = 0): SplitResult {
  const effectiveMetric = metrics.includes(metric) ? metric : 'tokens';
  const valued = rows
    .map((row) => ({ ...row, value: metricValue(row, effectiveMetric) }))
    .filter((row) => row.tokens > 0 || (row.value ?? 0) > 0)
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || b.tokens - a.tokens || a.id.localeCompare(b.id));
  const rowTotal = valued.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const total = effectiveMetric === 'cost' ? Math.max(rowTotal, costTotal) : rowTotal;
  return {
    rows: valued.map((row) => ({ ...row, share: row.value === null ? null : total > 0 ? row.value / total : 0 })),
    metrics,
    focusIgnored,
  };
}

function agentRows(stats: StatsData, withCache: boolean) {
  return Object.values(stats.tools || {}).map((tool) => ({
    id: tool.name,
    tokens: effectiveTokens(tool) + (withCache ? tool.cached || 0 : 0),
    requests: tool.requests,
    cost: tool.cost,
    cacheHit: provenCacheHit(tool),
  }));
}

function modelRows(stats: StatsData, withCache: boolean) {
  return Object.values(stats.models || {}).map((model) => ({
    id: model.name,
    tokens: effectiveTokenTotal(model.input, model.output) + (withCache ? model.cached || 0 : 0),
    requests: model.requests,
    cost: typeof model.cost === 'number' ? model.cost : null,
    cacheHit: provenCacheHit(model),
  }));
}

function deviceRows(stats: StatsData, withCache: boolean) {
  return (stats.machineDistribution || []).map((machine) => ({
    id: machine.value,
    tokens: machine.tokens + (withCache ? machine.cachedTokens || 0 : 0),
    requests: machine.requests,
    cost: machine.cost,
    cacheHit: null,
  }));
}

function accountRows(stats: StatsData, withCache: boolean) {
  return Object.values(stats.providers || {}).map((provider) => ({
    id: provider.name,
    tokens: effectiveTokens(provider) + (withCache ? provider.cached || 0 : 0),
    requests: provider.requests,
    cost: provider.cost,
    cacheHit: provenCacheHit(provider),
  }));
}

/** 账号维度可用：本机统计带了至少一个账号。 */
export function accountSplitAvailable(stats: StatsData): boolean {
  return Object.keys(stats.providers || {}).length > 0;
}

/**
 * 用户选过的维度与焦点在当前数据里还能不能用：换了范围或口径后，焦点项可能已不在数据里，此时当没有焦点，
 * 不显示一个空列表；设备或账号维度没有数据时退回按 Agent 拆分。设备是否可用由调用方按作用域与设备筛选判断。
 */
export function availableSplitSelection(
  stats: StatsData,
  { dimension, focus }: { dimension: SplitDimension; focus: SplitFocus | null },
  deviceAvailable: boolean,
): { dimension: SplitDimension; focus: SplitFocus | null } {
  const present: Record<SplitDimension, (id: string) => boolean> = {
    agent: (id) => Boolean(stats.tools?.[id]),
    model: (id) => Boolean(stats.models?.[id]),
    account: (id) => Boolean(stats.providers?.[id]),
    device: (id) => deviceAvailable && (stats.machineDistribution || []).some((machine) => machine.value === id),
  };
  const missing = (dimension === 'device' && !deviceAvailable) || (dimension === 'account' && !accountSplitAvailable(stats));
  return { dimension: missing ? 'agent' : dimension, focus: focus && present[focus.dimension](focus.id) ? focus : null };
}

/**
 * `withCache` 跟随概览的「概览有效 / 概览含缓存」口径（与原模型排行一致）；
 * Agent × 模型交叉只有有效 Token，交叉时始终是有效口径，界面会写明。
 */
export function splitUsage(stats: StatsData, dimension: SplitDimension, metric: SplitMetric, focus: SplitFocus | null, withCache = false): SplitResult {
  const crossFocus = focus && focus.dimension !== dimension ? focus : null;
  const costTotal = stats.summary?.totalCost || 0;
  if (dimension === 'device') return finish(deviceRows(stats, withCache), metric, ALL_METRICS, Boolean(crossFocus), costTotal);
  if (dimension === 'account') return finish(accountRows(stats, withCache), metric, ALL_METRICS, Boolean(crossFocus), costTotal);
  if (crossFocus?.dimension === 'device' || crossFocus?.dimension === 'account') {
    return finish(dimension === 'agent' ? agentRows(stats, withCache) : modelRows(stats, withCache), metric, ALL_METRICS, true, costTotal);
  }
  if (dimension === 'model' && crossFocus?.dimension === 'agent') {
    const models = stats.tools?.[crossFocus.id]?.models || {};
    return finish(Object.entries(models).map(([id, tokens]) => ({ id, tokens, requests: null, cost: null, cacheHit: null })), metric, ['tokens'], false);
  }
  if (dimension === 'agent' && crossFocus?.dimension === 'model') {
    const rows = Object.values(stats.tools || {})
      .map((tool) => ({ id: tool.name, tokens: tool.models?.[crossFocus.id] ?? 0, requests: null, cost: null, cacheHit: null }))
      .filter((row) => row.tokens > 0);
    return finish(rows, metric, ['tokens'], false);
  }
  return finish(dimension === 'agent' ? agentRows(stats, withCache) : modelRows(stats, withCache), metric, ALL_METRICS, false, costTotal);
}

/** 焦点项自己的指标。拆分列表不列零值行，所以直接读它：是零就是零，不可得才是 null。 */
export function focusMetric(stats: StatsData, { dimension, id }: SplitFocus, metric: SplitMetric): number | null {
  const rows = { agent: agentRows, model: modelRows, device: deviceRows, account: accountRows }[dimension](stats, false);
  const row = rows.find((item) => item.id === id);
  return row ? metricValue(row, metric) : null;
}

interface HeatmapSource {
  heatmap?: Record<string, number>;
  heatmapRequests?: Record<string, number>;
  heatmapCost?: Record<string, number>;
}

export interface SplitHeatmapView {
  heatmap: Record<string, number>;
  /** 实际画的指标；来源不带所选指标的逐日数据时退回 Token。 */
  metric: SplitMetric;
  /** 画的是焦点项自己的逐日数据。 */
  focused: boolean;
  /** 所选指标没有逐日数据（云端或旧缓存），已退回 Token。 */
  metricFallback: boolean;
}

function pickHeatmap(source: HeatmapSource, metric: SplitMetric): Record<string, number> | undefined {
  if (metric === 'requests') return source.heatmapRequests;
  if (metric === 'cost') return source.heatmapCost;
  return source.heatmap;
}

/**
 * 热力图同时跟随拆分的焦点与指标：本机统计带逐日记录数与费用（契约 §2.6 可选扩展），
 * 云端与旧缓存只有逐日有效 Token，此时退回 Token 并由调用方说明。
 */
export function splitHeatmapView(stats: StatsData, focus: SplitFocus | null, metric: SplitMetric): SplitHeatmapView {
  const entity: HeatmapSource | undefined = focus?.dimension === 'agent' ? stats.tools?.[focus.id]
    : focus?.dimension === 'model' ? stats.models?.[focus.id]
      : focus?.dimension === 'account' ? stats.providers?.[focus.id] : undefined;
  const source: HeatmapSource = entity?.heatmap ? entity : stats;
  const focused = source === entity;
  const picked = pickHeatmap(source, metric);
  if (picked) return { heatmap: picked, metric, focused, metricFallback: false };
  return { heatmap: source.heatmap ?? {}, metric: 'tokens', focused, metricFallback: metric !== 'tokens' };
}
