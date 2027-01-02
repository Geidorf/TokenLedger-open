import { getLang, t } from '../i18n';
import { localeForLang } from './format';
import { localDateKey, userDay } from './localDate';

export interface LedgerDay<T> {
  /** `YYYY-MM-DD`；时间认不出来的放在空串那一组。 */
  key: string;
  items: T[];
  /** 这一组费用合计；有一条费用不可得就不给，免得写小了。 */
  cost: number | null;
}

/** 已按时间倒序的记录按天分组，挨着的同一天归一组。一天从 `dayStartHour` 点开始，和时间段的分法一致。 */
export function groupByDay<T extends { timestamp: string; cost?: number | null }>(items: readonly T[], dayStartHour: number): LedgerDay<T>[] {
  const days = new Map<string, LedgerDay<T>>();
  for (const item of items) {
    const at = new Date(item.timestamp);
    const key = Number.isNaN(at.getTime()) ? '' : localDateKey(userDay(at, dayStartHour));
    const day = days.get(key) ?? { key, items: [], cost: 0 };
    day.items.push(item);
    day.cost = day.cost === null || item.cost == null ? null : day.cost + item.cost;
    days.set(key, day);
  }
  return [...days.values()];
}

/**
 * 这一天是不是被时间段截掉了一截。本月、今年和自定义日期从零点取到零点，
 * 一天却从 `dayStartHour` 点开始：头一天之前、最后一天之后都会剩半天，合计不能当成全天。
 */
export function isClippedDay(key: string, query: { range: string; start?: string | null; end?: string | null }, dayStartHour: number, now = new Date()): boolean {
  if (dayStartHour === 0 || !key) return false;
  const today = localDateKey(now);
  if (query.range === 'month') return key < `${today.slice(0, 7)}-01`;
  if (query.range === 'year') return key < `${today.slice(0, 4)}-01-01`;
  if (query.range !== 'custom') return false;
  return Boolean((query.start && key < query.start) || (query.end && (key > query.end || (key === query.end && today > query.end))));
}

/** 一天的标题：今天、昨天直接这么写，别的写日期和星期，不是今年的带年份。 */
export function ledgerDayTitle(key: string, dayStartHour: number, now = new Date()): string {
  if (!key) return t('format.timeUnknown');
  const today = userDay(now, dayStartHour);
  if (key === localDateKey(today)) return t('usageAnomaly.today');
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (key === localDateKey(yesterday)) return t('usageAnomaly.yesterday');
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(localeForLang(getLang()), {
    ...(year !== today.getFullYear() && { year: 'numeric' }), month: 'long', day: 'numeric', weekday: 'short',
  }).format(new Date(year, month - 1, day, 12));
}
