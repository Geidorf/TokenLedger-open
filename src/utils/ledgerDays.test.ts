import { afterEach, describe, expect, it } from 'vitest';
import { setLangPreference } from '../i18n';
import { groupByDay, isClippedDay, ledgerDayTitle } from './ledgerDays';

const record = (timestamp: string, cost: number | null = 1) => ({ timestamp, cost });

describe('groupByDay', () => {
  it('按起始时刻分天：凌晨三点前算前一天', () => {
    const items = [record('2026-07-15T09:00:00'), record('2026-07-15T02:00:00'), record('2026-07-14T20:00:00')];
    expect(groupByDay(items, 3).map(({ key, items: rows }) => [key, rows.length])).toEqual([['2026-07-15', 1], ['2026-07-14', 2]]);
    expect(groupByDay(items, 0).map(({ key, items: rows }) => [key, rows.length])).toEqual([['2026-07-15', 2], ['2026-07-14', 1]]);
  });

  it('有一条费用不可得，那天就不给合计；时间认不出来的单独一组', () => {
    const days = groupByDay([record('2026-07-15T09:00:00', 2), record('2026-07-15T08:00:00', null), record('2026-07-14T08:00:00', 3), record('?')], 0);
    expect(days.map(({ key, cost }) => [key, cost])).toEqual([['2026-07-15', null], ['2026-07-14', 3], ['', 1]]);
  });
});

describe('isClippedDay', () => {
  const now = new Date(2026, 7, 20, 12);

  it('本月、今年从零点取：一号凌晨算进上个月最后一天，那天只剩半天', () => {
    expect(isClippedDay('2026-07-31', { range: 'month' }, 3, now)).toBe(true);
    expect(isClippedDay('2026-08-01', { range: 'month' }, 3, now)).toBe(false);
    expect(isClippedDay('2025-12-31', { range: 'year' }, 3, now)).toBe(true);
    expect(isClippedDay('2026-07-31', { range: 'month' }, 0, now)).toBe(false);
  });

  it('自定义日期两头都从零点切；结束日就是今天时还没切到', () => {
    const query = { range: 'custom', start: '2026-08-01', end: '2026-08-10' };
    expect(['2026-07-31', '2026-08-01', '2026-08-09', '2026-08-10'].map((key) => isClippedDay(key, query, 3, now))).toEqual([true, false, false, true]);
    expect(isClippedDay('2026-08-20', { range: 'custom', start: '2026-08-01', end: '2026-08-20' }, 3, now)).toBe(false);
  });

  it('本周与总计跟着起始时刻走，不会切掉半天', () => {
    expect(isClippedDay('2026-08-17', { range: 'week' }, 3, now)).toBe(false);
    expect(isClippedDay('2020-01-01', { range: 'all' }, 3, now)).toBe(false);
  });
});

describe('ledgerDayTitle', () => {
  afterEach(() => setLangPreference('zh'));
  const now = new Date(2026, 6, 15, 1, 30);

  it('今天、昨天直接写，并跟着一天的起始时刻走', () => {
    setLangPreference('zh');
    expect(ledgerDayTitle('2026-07-15', 0, now)).toBe('今天');
    expect(ledgerDayTitle('2026-07-14', 0, now)).toBe('昨天');
    expect(ledgerDayTitle('2026-07-14', 3, now)).toBe('今天');
  });

  it('别的日子写日期和星期，不是今年的带年份', () => {
    setLangPreference('zh');
    expect(ledgerDayTitle('2026-07-10', 0, now)).toBe('7月10日周五');
    expect(ledgerDayTitle('2025-12-31', 0, now)).toContain('2025');
    setLangPreference('en');
    expect(ledgerDayTitle('2026-07-10', 0, now)).toBe('Fri, July 10');
  });
});
