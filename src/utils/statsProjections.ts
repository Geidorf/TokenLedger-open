// 看板统计的纯投影：把一份 `StatsData` 换成排序好、带显示口径的列表或快照键。
//
// 这些函数原先长在 `src/hooks/useStats.ts` 里，于是任何需要「同一份统计换口径重排」的
// 纯模块（例如 `components/usage/usageSummary.ts`）都得 import 一个 React hook 文件。
// 它们不碰 React，也没有副作用，归属 `utils/`；hook 只是它们的调用方。
//
// 口径来源：`docs/contracts/dashboard-stats-v2.md`（有效 Token = 输入 + 输出；
// 缓存读写单列，只在「显示总量」口径里叠加，不改变有效 Token 的定义）。

import type { CustomDateRange, ModelStat, RangeKey, StatsData, ToolStat } from '../types';
import { effectiveTokenTotal, effectiveTokens } from '../types';

/**
 * 快照键必须带上时区：同一个“本月”或同一对起止日期，在两个时区下是两段不同的绝对时间，
 * 失败时回落的“最近可信数据”不能拿另一个时区的那段冒充（T10.185 为 custom 加上时区；
 * T10.200 按 T10.185 评审 P3-3 给预设也加上）。自定义区间还没选日期时回退到 custom:unset。
 */
export function snapshotRangeKey(range: RangeKey, bounds: CustomDateRange | null, timezone: string): string {
  if (range !== 'custom') return `${range}::${timezone}`;
  return bounds ? `custom:${bounds.start}..${bounds.end}${bounds.byDayStart ? ':day-start' : ''}::${timezone}` : 'custom:unset';
}

/**
 * 按 Token 口径排好的工具列表：同一份统计换口径只需重新排序，不必重新请求（T10.200）。
 * useStats 与 DashboardTab 保留的旧画面共用这一份算法，两处不会各算各的。
 */
export function projectActiveTools(stats: StatsData | null, showTotalTokens: boolean): ToolStat[] {
  if (!stats) return [];
  const displayed = (tool: ToolStat) => (showTotalTokens
    ? (tool.input || 0) + (tool.output || 0) + (tool.cached || 0)
    : effectiveTokens(tool));
  return Object.values(stats.tools)
    .filter((tool) => effectiveTokens(tool) > 0 || tool.cached > 0)
    .sort((a, b) => displayed(b) - displayed(a));
}

/**
 * 本期全部模型，按当前 Token 口径的显示值排序并写好 displayTotal。金额分布与用量/费用分布
 * 必须看到全部模型（审计 P0-2）：用得少但单价高的模型按 Token 排在哪里都有可能。
 * 自己没有工具归属的模型，归到用它最多的那个工具。
 */
export function projectAllModels(stats: StatsData | null, showTotalTokens: boolean): ModelStat[] {
  if (!stats) return [];
  const toolByModel = new Map<string, string>();
  Object.values(stats.tools).forEach((tool) => {
    Object.entries(tool.models || {}).forEach(([model, tokens]) => {
      const currentTool = toolByModel.get(model);
      const currentTokens = currentTool ? (stats.tools[currentTool]?.models?.[model] || 0) : -1;
      if (!currentTool || tokens > currentTokens) {
        toolByModel.set(model, tool.name);
      }
    });
  });
  return Object.values(stats.models)
    .map((m) => {
      const input = m.input || 0;
      const output = m.output || 0;
      const cached = m.cached || 0;
      const displayTotal = showTotalTokens ? (input + output + cached) : effectiveTokenTotal(input, output);
      return { ...m, displayTotal, tool: m.tool || toolByModel.get(m.name) };
    })
    .sort((a, b) => b.displayTotal - a.displayTotal);
}

/** 只有 Token 排行图限前 8 个模型。 */
export function projectTopModels(allModels: ModelStat[]): ModelStat[] {
  return allModels.filter((m) => (m.displayTotal ?? 0) > 0).slice(0, 8);
}
