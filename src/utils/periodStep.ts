import type { CustomDateRange, RangeKey } from '../types';
import { getLang, t } from '../i18n';
import { localeForLang } from './format';
import { localDateKey, userDay } from './localDate';
import { formatCustomRangeLabel, rangeControlLabel } from './rangeDisplay';

/**
 * 「往前一段 / 往后一段」。预设范围就是它那一段日历；自定义区间若正好是一整天、一整周、一整月或一整年，
 * 按同一种跨度走，否则按自己的天数走。走回「现在」所在的那一段时换回预设，不留一个写死日期的「自定义」。
 */
export type PeriodUnit = 'day' | 'week' | 'month' | 'year' | 'span';

export interface PeriodTarget {
  range: RangeKey;
  bounds: CustomDateRange | null;
}

interface PeriodFrame {
  unit: PeriodUnit;
  start: Date;
  /** 含最后一天。 */
  end: Date;
}

const PRESET: Record<Exclude<PeriodUnit, 'span'>, RangeKey> = { day: 'today', week: 'week', month: 'month', year: 'year' };

const noon = (year: number, month: number, day: number) => new Date(year, month, day, 12);
const addDays = (date: Date, days: number) => noon(date.getFullYear(), date.getMonth(), date.getDate() + days);
const fromKey = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  return noon(year, month - 1, day);
};
const same = (a: Date, b: Date) => localDateKey(a) === localDateKey(b);
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000);

function frameAround(unit: Exclude<PeriodUnit, 'span'>, day: Date): PeriodFrame {
  const [y, m, d] = [day.getFullYear(), day.getMonth(), day.getDate()];
  if (unit === 'day') return { unit, start: noon(y, m, d), end: noon(y, m, d) };
  if (unit === 'week') {
    const start = addDays(day, -((day.getDay() + 6) % 7));
    return { unit, start, end: addDays(start, 6) };
  }
  if (unit === 'month') return { unit, start: noon(y, m, 1), end: noon(y, m + 1, 0) };
  return { unit, start: noon(y, 0, 1), end: noon(y, 11, 31) };
}

/** 「现在」属于哪一天：一天从几点开始只管日和周，月和年始终在日历零点换。 */
const todayFor = (unit: PeriodUnit, now: Date, dayStartHour: number) => userDay(now, unit === 'month' || unit === 'year' ? 0 : dayStartHour);

/** 当前看的是哪一段；「全部」没有前后，返回 null。 */
function periodFrame(range: RangeKey, customRange: CustomDateRange | null | undefined, now: Date, dayStartHour = 0): PeriodFrame | null {
  if (range === 'today') return frameAround('day', todayFor('day', now, dayStartHour));
  if (range === 'week' || range === 'month' || range === 'year') return frameAround(range, todayFor(range, now, dayStartHour));
  if (range !== 'custom' || !customRange) return null;
  const [start, end] = [fromKey(customRange.start), fromKey(customRange.end)];
  for (const unit of ['day', 'week', 'month', 'year'] as const) {
    const whole = frameAround(unit, start);
    if (same(whole.start, start) && same(whole.end, end)) return whole;
  }
  return { unit: 'span', start, end };
}

/** 往前（-1）或往后（1）一段；那一段还没到，返回 null。 */
export function stepPeriod(
  range: RangeKey,
  customRange: CustomDateRange | null | undefined,
  direction: -1 | 1,
  now: Date,
  dayStartHour = 0,
): PeriodTarget | null {
  const frame = periodFrame(range, customRange, now, dayStartHour);
  if (!frame) return null;
  const { unit, start, end } = frame;
  // 从「今日」往前走沿用它的分法，前一天的末尾正好接上今天的开头；自己挑的单日是日历日，翻页不改它的分法。
  const byDayStart = unit === 'day' && dayStartHour > 0 && (range === 'today' || customRange?.byDayStart === true);
  const calendarDay = unit === 'day' && !byDayStart;
  const today = todayFor(unit, now, calendarDay ? 0 : dayStartHour);
  const length = daysBetween(start, end) + 1;
  const next: PeriodFrame = unit === 'span'
    ? { unit, start: addDays(start, direction * length), end: addDays(end, direction * length) }
    : frameAround(unit, direction < 0 ? addDays(start, -1) : addDays(end, 1));
  if (localDateKey(next.start) > localDateKey(today)) return null;
  // 日历日的今天和「今日」不是同一段时，仍写日历日。
  if (unit !== 'span' && !(calendarDay && dayStartHour > 0) && same(next.start, frameAround(unit, today).start)) return { range: PRESET[unit], bounds: null };
  const bounds: CustomDateRange = { start: localDateKey(next.start), end: localDateKey(next.end) };
  return { range: 'custom', bounds: byDayStart ? { ...bounds, byDayStart: true } : bounds };
}

/** 标题：预设写「今日」「本周」并带日期，别的直接写日期。 */
export function periodTitle(range: RangeKey, customRange: CustomDateRange | null | undefined, now: Date, dayStartHour = 0): { name: string; dates: string } {
  const frame = periodFrame(range, customRange, now, dayStartHour);
  if (!frame) return { name: rangeControlLabel(range, customRange), dates: '' };
  const { unit, start, end } = frame;
  const name = range === 'custom' ? '' : rangeControlLabel(range, null);
  const en = getLang() === 'en';
  if (unit === 'year') return { name, dates: en ? String(start.getFullYear()) : t('period.year', { year: start.getFullYear() }) };
  if (unit === 'month') {
    return { name, dates: en
      ? new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(start)
      : t('period.month', { year: start.getFullYear(), month: start.getMonth() + 1 }) };
  }
  const label = formatCustomRangeLabel(localDateKey(start), localDateKey(end));
  if (unit !== 'day') return { name, dates: label };
  return { name, dates: `${label} ${new Intl.DateTimeFormat(localeForLang(getLang()), { weekday: 'short' }).format(start)}` };
}
