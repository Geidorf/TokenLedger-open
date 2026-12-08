import type { StatsQueryContext } from '../types';
import { civilDateInZone } from './civilDate';

/** 与后端统计缓存 TTL 对齐：两侧快照相差超过它就认为可能来自不同时刻。 */
export const GENERATED_AT_FRESHNESS_MS = 5 * 60 * 1000;

/** 两个字符串集合是否逐项相同（顺序无关，重复项按数量计）。 */
export function sameStringSet(a: string[] = [], b: string[] = []): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

/**
 * 占比的分母必须来自与实体查询**逐字段相同**的 canonical 查询，否则两个不同口径的
 * 总数拼出的百分比只会误导用户。
 *
 * 判定是双向逐字段相等（range、自定义起止、时区、machines/tools/models/search 全部一致），
 * 而不是只检查「实体一侧没有被额外收窄」——单向判定在「全局统计反而被收窄」时拦不下来，
 * 那时分子分母同样不可比。
 *
 * 任意一侧缺失或任一字段不同，调用方一律隐藏整项：绝不回退成 0，也不用「不可得」掩饰
 * 「其实不可比较」。
 */
export function sameCostQueryScope(
  entityQuery: StatsQueryContext | null | undefined,
  globalQuery: StatsQueryContext | null | undefined,
): boolean {
  if (!entityQuery || !globalQuery) return false;
  if (entityQuery.range !== globalQuery.range) return false;
  if (entityQuery.range === 'custom' && (entityQuery.start !== globalQuery.start || entityQuery.end !== globalQuery.end)) return false;
  if (entityQuery.timezone !== globalQuery.timezone) return false;
  if (!sameStringSet(entityQuery.machines, globalQuery.machines)) return false;
  if (!sameStringSet(entityQuery.tools, globalQuery.tools)) return false;
  if (!sameStringSet(entityQuery.models, globalQuery.models)) return false;
  if ((entityQuery.search?.trim() || '') !== (globalQuery.search?.trim() || '')) return false;
  return true;
}

/**
 * 两个快照是否够新到可以拼成一个占比。
 *
 * `globalCostContext.stale` 在生产环境恒为 `false`（Rust 只写 `false`，缓存命中原样返回旧
 * 快照里同样是 `false` 的值），所以单靠 `!stale` 从未真正拦下过缓存快照。真正能判断新鲜度
 * 的是 `generatedAt`：一侧缺失、两者相差超过阈值，或在查询时区下已经不是同一个自然日，
 * 就说明分子分母可能来自不同快照——宁可隐藏也不拼一个看似精确、实则对不上的百分比。
 */
export function sameFreshnessWindow(
  entityGeneratedAt: string | null | undefined,
  globalGeneratedAt: string | null | undefined,
  timezone: string | undefined,
): boolean {
  if (!entityGeneratedAt || !globalGeneratedAt || !timezone) return false;
  const entityMs = Date.parse(entityGeneratedAt);
  const globalMs = Date.parse(globalGeneratedAt);
  if (!Number.isFinite(entityMs) || !Number.isFinite(globalMs)) return false;
  if (Math.abs(entityMs - globalMs) > GENERATED_AT_FRESHNESS_MS) return false;
  const entityDay = civilDateInZone(entityGeneratedAt, timezone);
  const globalDay = civilDateInZone(globalGeneratedAt, timezone);
  return entityDay !== null && entityDay === globalDay;
}
