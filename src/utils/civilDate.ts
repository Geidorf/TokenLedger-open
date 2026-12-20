// 公历日期（`YYYY-MM-DD` 键）的算术。
//
// 三个概念必须分清，混用会让日桶错位一天：
// - **公历日**（本文件）：与时区无关的日历日，`2026-09-24` 就是那一天，没有本地/UTC 之分；
// - **主机本地日历日**（`utils/localDate.ts`）：按运行机器的时区取「今天」；
// - **选定时区的今天**（`useBehaviorAnalysis.selectedZoneDay`）：按用户选的统计时区取。
//
// 这些函数此前分散在 `utils/forecast.ts` 与 `utils/insightRules.ts` 里各写一份：
// `civilDate` / `civilDayFromValue`、`addCivilDays`、`monthBounds`、`weekBounds`，
// 连 `DAY_MS` 都是两份。其中「自然周从周一开始」是产品规则（DESIGN §3），
// 两处实现相同纯属巧合——任何一处改了边界，预测与用量分析就会对不上同一周。

import { isoCalendarDayValue } from './contracts/statsQuery';

/** 一天的毫秒数。公历日算术按固定 86_400_000 推进，不看夏令时。 */
export const DAY_MS = 86_400_000;

/** 公历日的毫秒值 → `YYYY-MM-DD` 键。 */
export function civilDayFromValue(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

/** 在公历日上加减天数；输入不是合法日期键时返回 `null`。 */
export function addCivilDays(date: string, days: number): string | null {
  const value = isoCalendarDayValue(date);
  return value === null ? null : civilDayFromValue(value + days * DAY_MS);
}

/** 两个公历日期之间相差的天数；按 UTC 公历计算，与宿主时区和夏令时无关。 */
export function civilDaysBetween(from: string, to: string): number | null {
  const start = isoCalendarDayValue(from);
  const end = isoCalendarDayValue(to);
  if (start === null || end === null) return null;
  return Math.round((end - start) / DAY_MS);
}

/** 所在自然月（公历）的起止；闰年与大小月按公历计算。 */
export function monthBounds(date: string): { start: string; end: string } | null {
  const value = isoCalendarDayValue(date);
  if (value === null) return null;
  const probe = new Date(value);
  const year = probe.getUTCFullYear();
  const month = probe.getUTCMonth();
  return {
    start: civilDayFromValue(Date.UTC(year, month, 1)),
    end: civilDayFromValue(Date.UTC(year, month + 1, 0)),
  };
}

/** 所在自然周的起止（周一开始，周日属于上一个周一）。 */
export function weekBounds(date: string): { start: string; end: string } | null {
  const value = isoCalendarDayValue(date);
  if (value === null) return null;
  const offset = (new Date(value).getUTCDay() + 6) % 7;
  return {
    start: civilDayFromValue(value - offset * DAY_MS),
    end: civilDayFromValue(value + (6 - offset) * DAY_MS),
  };
}

/**
 * 把 ISO 时间戳换算成给定时区下的公历日期（`YYYY-MM-DD`）。
 *
 * 与上面那些「按 UTC 日切」的函数的区别：这里要的是**某个时区里的自然日**，
 * 所以必须走 `Intl.DateTimeFormat` 的 `timeZone`。用途是判断两个时间戳是否落在
 * 同一自然日——例如「entity 与全局两次抓取相隔不到 5 分钟，但恰好跨过了查询时区
 * 的午夜边界」，此时两者的日聚合口径已经不同。
 *
 * 解析失败、时区名非法或 `Intl` 抛错一律返回 `null`，由调用方决定怎么处理；
 * 不猜、不回退到本地时区。
 */
export function civilDateInZone(iso: string, timezone: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(ms);
    const part = (type: string) => parts.find((item) => item.type === type)?.value;
    const year = part('year');
    const month = part('month');
    const day = part('day');
    return year && month && day ? `${year}-${month}-${day}` : null;
  } catch {
    return null;
  }
}
