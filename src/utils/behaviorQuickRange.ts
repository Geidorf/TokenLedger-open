// 会话页「近 N 天」快选：选中时换成一段含今天的自定义区间，之后再由区间反推是哪个快选。

import type { CustomDateRange, RangeKey } from '../types';
import { localDateKey, userDay } from './localDate';

const QUICK_RANGE_DAYS = { threeDays: 3, sevenDays: 7, thirtyDays: 30 } as const;

export type QuickRange = 'today' | keyof typeof QUICK_RANGE_DAYS;

/**
 * 截至现在的近 N 天，两端都含。从用户的「今天」往回数；自定义区间按日历日截止，所以过了零点、
 * 还没到起始时刻时，末尾写日历上的今天，才不漏掉零点后的用量。
 */
export function quickRangeBounds(id: keyof typeof QUICK_RANGE_DAYS, now: Date, dayStartHour: number): CustomDateRange {
  const start = userDay(now, dayStartHour);
  start.setDate(start.getDate() - QUICK_RANGE_DAYS[id] + 1);
  return { start: localDateKey(start), end: localDateKey(now) };
}

/**
 * 当前范围对应哪个快选。只有截止到今天的区间才算「近 N 天」：换了一天，同样的日期就只是普通的
 * 自定义区间（评审 F10）。还没有日期的自定义区间返回 null，调用方保持原来的选择。
 */
export function quickRangeOf(range: RangeKey, customRange: CustomDateRange | null, now: Date, dayStartHour: number): RangeKey | QuickRange | null {
  if (range !== 'custom') return range;
  if (!customRange) return null;
  const match = (Object.keys(QUICK_RANGE_DAYS) as Array<keyof typeof QUICK_RANGE_DAYS>).find((id) => {
    const bounds = quickRangeBounds(id, now, dayStartHour);
    return bounds.start === customRange.start && bounds.end === customRange.end;
  });
  return match ?? 'custom';
}
