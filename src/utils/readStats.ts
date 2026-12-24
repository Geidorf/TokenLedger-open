import { invoke } from '@tauri-apps/api/core';
import type { DataScope, StatsData, StatsQueryContext } from '../types';
import { parseStatsDataContract, queryEchoMatches } from './contracts/statsQuery';

interface StatsReadRequest {
  scope: DataScope;
  /** `normalizeStatsQuery` 的结果；预设范围没有起止日期，序列化后请求里也没有这两项。 */
  query: StatsQueryContext;
  /** 默认全部设备。按设备读时与 `query.machines` 一起由 `scopeMachineSelection` 给出。 */
  deviceFilter?: string;
}

/**
 * 响应里回显的查询与请求对不上时怎么办，各调用方不同：
 * - `ignore`：不看回显；
 * - `ifPresent`：带了回显才核对（旧后端不带）；
 * - `required`：没有回显也算对不上。
 */
type StatsEchoPolicy = 'ignore' | { check: 'ifPresent' | 'required'; mismatch: string };

/** 读一份统计：`get_cached_stats` 的请求形状、响应校验与回显核对只在这里。 */
export async function readStats(
  { scope, query, deviceFilter = 'all_cloud' }: StatsReadRequest,
  echo: StatsEchoPolicy,
): Promise<StatsData> {
  const stats = parseStatsDataContract(await invoke<unknown>('get_cached_stats', {
    scope,
    deviceFilter,
    range: query.range,
    start: query.start,
    end: query.end,
    byDayStart: query.byDayStart,
    timezone: query.timezone,
    machines: query.machines,
    tools: query.tools,
    models: query.models,
    search: query.search,
    tokenMode: query.tokenMode,
  }));
  if (echo === 'ignore') return stats;
  const echoed = stats.meta?.query;
  const mismatched = echoed ? !queryEchoMatches(echoed, query) : echo.check === 'required';
  if (mismatched) throw new Error(echo.mismatch);
  return stats;
}
