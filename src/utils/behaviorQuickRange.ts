// 会话页「近 N 天」快选：选中时换成一段含今天的自定义区间，之后再由区间反推是哪个快选。

import type { CustomDateRange, RangeKey } from '../types';
import { localDateKey } from './localDate';

const QUICK_RANGE_DAYS = { threeDays: 3, sevenDays: 7, thirtyDays: 30 } as const;

export type QuickRange = 'today' | keyof typeof QUICK_RANGE_DAYS;

/** 截至 `now` 当天（本机日历）的近 N 天，两端都含。 */
export function quickRangeBounds(id: keyof typeof QUICK_RANGE_DAYS, now: Date): CustomDateRange {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - QUICK_RANGE_DAYS[id] + 1);
  return { start: localDateKey(start), end: localDateKey(now) };
}

/**
 * 当前范围对应哪个快选。只有截止到今天的区间才算「近 N 天」：过了零点，同样的日期就只是普通的
 * 自定义区间（评审 F10）。还没有日期的自定义区间返回 null，调用方保持原来的选择。
 */
export function quickRangeOf(range: RangeKey, customRange: CustomDateRange | null, now: Date): RangeKey | QuickRange | null {
  if (range !== 'custom') return range;
  if (!customRange) return null;
  const match = (Object.keys(QUICK_RANGE_DAYS) as Array<keyof typeof QUICK_RANGE_DAYS>).find((id) => {
    const bounds = quickRangeBounds(id, now);
    return bounds.start === customRange.start && bounds.end === customRange.end;
  });
  return match ?? 'custom';
}
