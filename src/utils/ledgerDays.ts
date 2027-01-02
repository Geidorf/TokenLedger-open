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
