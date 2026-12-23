import { describe, expect, it } from 'vitest';
import { quickRangeBounds, quickRangeOf } from './behaviorQuickRange';

const now = new Date(2026, 2, 2, 23, 30);

describe('近 N 天快选', () => {
  it('含今天，跨月按日历往前数', () => {
    expect(quickRangeBounds('threeDays', now)).toEqual({ start: '2026-02-28', end: '2026-03-02' });
    expect(quickRangeBounds('thirtyDays', now)).toEqual({ start: '2026-02-01', end: '2026-03-02' });
  });

  it.each(['threeDays', 'sevenDays', 'thirtyDays'] as const)('%s 换成区间后还认得回来，过了零点就只是自定义区间', (id) => {
    const bounds = quickRangeBounds(id, now);
    expect(quickRangeOf('custom', bounds, now)).toBe(id);
    expect(quickRangeOf('custom', bounds, new Date(2026, 2, 3, 0, 1))).toBe('custom');
  });

  it('预设范围原样返回；没有日期的自定义区间不作判断', () => {
    expect(quickRangeOf('week', { start: '2026-02-28', end: '2026-03-02' }, now)).toBe('week');
    expect(quickRangeOf('custom', null, now)).toBeNull();
  });
});
