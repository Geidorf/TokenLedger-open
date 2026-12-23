// 年热力图的窗口与覆盖率语义：给定范围、自定义区间与快照时区，决定画哪一年、哪一天算“今天”、
// 覆盖率该怎么用一句话说清。
//
// 这段此前住在 `src/components/YearHeatmap.tsx` 里，由同一特性下的 `HeatmapSection` 跨组件
// import——组件彼此依赖只为拿一条派生逻辑。归到 `utils/` 之后，窗口判定与文案可以单独测，
// 两个组件都只负责画。
//
// 依赖方向：`utils` 不得依赖 `components`（架构门禁会拦）。

import type { CustomDateRange, RangeKey } from '../types';
import { customRangeSpanDays } from './frontendContracts';
import { localDateKey } from './localDate';
import { t } from '../i18n';
import type { InsightTimeContext } from './insightRules';
/** 概览要不要画日历热力：全年与全部总是画；自定义区间超过 31 天才画，更短的看趋势与节奏即可。 */
export function showsYearHeatmap(range: RangeKey, customRange: CustomDateRange | null): boolean {
  if (range === 'custom') return (customRangeSpanDays(customRange?.start, customRange?.end) ?? 0) > 31;
  return range === 'year' || range === 'all';
}

/** 日期键形状（`YYYY-MM-DD`）：窗口与覆盖率判定都按它校验，组件渲染也复用同一份。 */
export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export interface HeatmapCoverage {
  start: string | null;
  end: string | null;
}

/**
 * 快照自己的查询截止点（`deriveInsightTimeContext` 的结果）：`cutoffDate` 是快照实际查询到的
 * 最后一个本地日期，`timeZone` 是日期键所在时区。刷新失败时界面沿用旧快照，覆盖只能算到它为止。
 */
export type HeatmapSnapshotCutoff = Pick<InsightTimeContext, 'cutoffDate' | 'timeZone'>;

export interface HeatmapWindow {
  /** 要画的公历年。 */
  year: number;
  /** 今天（YYYY-MM-DD，快照时区；时区未知时用本机日期），晚于它的日期“尚未到来”。 */
  today: string;
  coverage: HeatmapCoverage | null;
}

function civilToday(now: Date, timeZone: string | null | undefined): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
      const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
      const key = `${part('year')}-${part('month')}-${part('day')}`;
      if (DAY_KEY.test(key)) return key;
    } catch {
      // 无效时区：退回本机日期。
    }
  }
  return localDateKey(now);
}

const earliest = (...keys: string[]) => keys.reduce((a, b) => (b < a ? b : a));
const latest = (...keys: string[]) => keys.reduce((a, b) => (b > a ? b : a));

/** 与 Rust `week` 口径一致：周一为一周首日。 */
function mondayOf(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/**
 * 由全局范围与快照自己的截止点推出日历要画的年份、今天与查询覆盖（T10.161）。不发起新查询，
 * 只如实描述这份响应覆盖了哪些日期：
 * - 覆盖终点取快照的截止日，不取本机时钟——刷新失败沿用旧快照时，之后的日期是“未查询”，不是 0；
 *   截止点未知时终点为 null，没有记录的日期一律算未查询。
 * - 自定义范围画区间里最后一个已查询（至少已到来）的日期所在年：往年区间不画空白的今年，
 *   终点晚于今天也不画一整年“尚未到来”。预设范围画今天所在年。
 */
export function resolveHeatmapWindow(
  range: RangeKey | undefined,
  customRange: CustomDateRange | null | undefined,
  snapshot: HeatmapSnapshotCutoff | null | undefined,
  now: Date = new Date(),
): HeatmapWindow {
  const today = civilToday(now, snapshot?.timeZone);
  const todayYear = Number(today.slice(0, 4));
  const cutoff = snapshot && DAY_KEY.test(snapshot.cutoffDate) ? earliest(snapshot.cutoffDate, today) : null;
  // 预设范围的查询窗口按快照截止日所在的年、月、周推算；截止点未知时退回今天，终点仍记为未知。
  const anchor = cutoff ?? today;
  switch (range) {
    case 'custom': {
      const start = customRange?.start;
      const end = customRange?.end;
      if (!start || !end || !DAY_KEY.test(start) || !DAY_KEY.test(end) || start > end) {
        return { year: todayYear, today, coverage: { start: null, end: null } };
      }
      const last = latest(start, earliest(end, today, ...(cutoff ? [cutoff] : [])));
      const coveredEnd = cutoff ? earliest(end, cutoff) : null;
      return {
        year: Number(last.slice(0, 4)),
        today,
        coverage: { start, end: coveredEnd !== null && coveredEnd >= start ? coveredEnd : null },
      };
    }
    case 'all':
      return { year: todayYear, today, coverage: { start: null, end: cutoff } };
    case 'year':
      return { year: todayYear, today, coverage: { start: `${anchor.slice(0, 4)}-01-01`, end: cutoff } };
    case 'month':
      return { year: todayYear, today, coverage: { start: `${anchor.slice(0, 7)}-01`, end: cutoff } };
    case 'week':
      return { year: todayYear, today, coverage: { start: mondayOf(anchor), end: cutoff } };
    case 'today':
      return { year: todayYear, today, coverage: { start: anchor, end: cutoff } };
    default:
      return { year: todayYear, today, coverage: null };
  }
}

/**
 * 查询覆盖只占所画年份一部分时的说明；整年（到今天为止）都查询过时返回空串。
 * 日历正文与读屏摘要共用这一句，避免两处说法不一。`today` 为 YYYY-MM-DD。
 */
export function heatmapCoverageNote(year: number, coverage: HeatmapCoverage | null | undefined, today: string): string {
  if (!coverage) return '';
  if (coverage.end === null) {
    return t('heatmap.cov.unknownEnd');
  }
  const yearStart = `${year}-01-01`;
  const yearEnd = earliest(`${year}-12-31`, today);
  const notes: string[] = [];
  if (yearEnd >= yearStart && ((coverage.start !== null && coverage.start > yearStart) || coverage.end < yearEnd)) {
    notes.push(t('heatmap.cov.partial', { start: coverage.start ?? t('heatmap.cov.earliest'), end: coverage.end }));
  }
  if (coverage.start !== null && coverage.start < yearStart) {
    notes.push(t('heatmap.cov.outside', { year: coverage.start.slice(0, 4) }));
  }
  return notes.length > 0 ? `${notes.join(t('heatmap.cov.join'))}${t('heatmap.cov.end')}` : '';
}
