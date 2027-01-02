import { describe, expect, it } from 'vitest';
import { periodTitle, stepPeriod } from './periodStep';

// 2026-07-15 是周三。
const now = new Date(2026, 6, 15, 14, 30);

describe('往前一段、往后一段', () => {
  it('预设按日历走，走回现在时换回预设', () => {
    expect(stepPeriod('today', null, -1, now)).toEqual({ range: 'custom', bounds: { start: '2026-07-14', end: '2026-07-14' } });
    expect(stepPeriod('week', null, -1, now)).toEqual({ range: 'custom', bounds: { start: '2026-07-06', end: '2026-07-12' } });
    expect(stepPeriod('month', null, -1, now)).toEqual({ range: 'custom', bounds: { start: '2026-06-01', end: '2026-06-30' } });
    expect(stepPeriod('year', null, -1, now)).toEqual({ range: 'custom', bounds: { start: '2025-01-01', end: '2025-12-31' } });
    expect(stepPeriod('custom', { start: '2026-07-06', end: '2026-07-12' }, 1, now)).toEqual({ range: 'week', bounds: null });
    expect(stepPeriod('custom', { start: '2026-06-01', end: '2026-06-30' }, 1, now)).toEqual({ range: 'month', bounds: null });
    expect(stepPeriod('custom', { start: '2026-07-14', end: '2026-07-14' }, 1, now)).toEqual({ range: 'today', bounds: null });
  });

  it('还没到的一段走不过去，「全部」没有前后', () => {
    for (const range of ['today', 'week', 'month', 'year', 'all'] as const) expect(stepPeriod(range, null, 1, now)).toBeNull();
    expect(stepPeriod('all', null, -1, now)).toBeNull();
  });

  it('自定义区间按自己的天数走', () => {
    expect(stepPeriod('custom', { start: '2026-07-01', end: '2026-07-03' }, -1, now))
      .toEqual({ range: 'custom', bounds: { start: '2026-06-28', end: '2026-06-30' } });
    expect(stepPeriod('custom', { start: '2026-07-10', end: '2026-07-15' }, 1, now)).toBeNull();
  });

  it('跨月、闰年与周日都落在正确的日历上', () => {
    expect(stepPeriod('custom', { start: '2024-03-01', end: '2024-03-31' }, -1, now)?.bounds).toEqual({ start: '2024-02-01', end: '2024-02-29' });
    expect(stepPeriod('week', null, -1, new Date(2026, 7, 2, 9))?.bounds).toEqual({ start: '2026-07-20', end: '2026-07-26' });
  });

  it('一天从凌晨 4 点开始：3 点时「今日」仍是昨天，往前一天也按起始时刻分', () => {
    const night = new Date(2026, 6, 15, 3);
    expect(stepPeriod('today', null, -1, night, 4)).toEqual({ range: 'custom', bounds: { start: '2026-07-13', end: '2026-07-13', byDayStart: true } });
    expect(stepPeriod('custom', { start: '2026-07-13', end: '2026-07-13', byDayStart: true }, 1, night, 4)).toEqual({ range: 'today', bounds: null });
  });

  it('自己挑的单日翻过去再翻回来，还是日历日', () => {
    const day = (start: string) => ({ start, end: start });
    expect(stepPeriod('custom', day('2026-07-03'), -1, now, 4)?.bounds).toEqual(day('2026-07-02'));
    expect(stepPeriod('custom', day('2026-07-02'), 1, now, 4)?.bounds).toEqual(day('2026-07-03'));
    expect(stepPeriod('custom', day('2026-07-14'), 1, now, 4)).toEqual({ range: 'custom', bounds: day('2026-07-15') });
    expect(stepPeriod('custom', day('2026-07-15'), 1, now, 4)).toBeNull();
    // 凌晨 3 点：日历上已是 15 日，「今日」还是 14 日。
    expect(stepPeriod('custom', day('2026-07-14'), 1, new Date(2026, 6, 15, 3), 4)?.bounds).toEqual(day('2026-07-15'));
    expect(stepPeriod('custom', { ...day('2026-07-03'), byDayStart: true }, -1, now, 4)?.bounds).toEqual({ ...day('2026-07-02'), byDayStart: true });
  });

  it('月和年在日历零点换，不受起始时刻影响', () => {
    const july = new Date(2026, 6, 1, 3);
    expect(periodTitle('month', null, july, 4).dates).toBe('2026年7月');
    expect(stepPeriod('month', null, -1, july, 4)?.bounds).toEqual({ start: '2026-06-01', end: '2026-06-30' });
    expect(stepPeriod('custom', { start: '2026-06-01', end: '2026-06-30' }, 1, july, 4)).toEqual({ range: 'month', bounds: null });
    const newYear = new Date(2027, 0, 1, 3);
    expect(periodTitle('year', null, newYear, 4).dates).toBe('2027年');
    expect(stepPeriod('year', null, -1, newYear, 4)?.bounds).toEqual({ start: '2026-01-01', end: '2026-12-31' });
  });
});

it('标题写清是哪一段', () => {
  expect(periodTitle('today', null, now)).toEqual({ name: '今日', dates: '2026年7月15日 周三' });
  expect(periodTitle('week', null, now)).toEqual({ name: '本周', dates: '7月13日—7月19日' });
  expect(periodTitle('custom', { start: '2026-06-01', end: '2026-06-30' }, now)).toEqual({ name: '', dates: '2026年6月' });
  expect(periodTitle('all', null, now).dates).toBe('');
});
