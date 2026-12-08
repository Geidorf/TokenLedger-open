import { describe, expect, it } from 'vitest';
import { addCivilDays, civilDateInZone, civilDayFromValue, civilDaysBetween, monthBounds, weekBounds } from './civilDate';

/**
 * 公历日算术。这些实现此前在两处各写一份（预测与用量分析），连 `DAY_MS` 都是两份；
 * 其中「自然周从周一开始」是产品规则（DESIGN §3），两处一致纯属巧合。
 * 这里把边界逐条钉住：闰年、大小月、夏令时切换、跨年与非法日期。
 */
describe('公历日算术', () => {
  it('月界按公历计算，覆盖闰年与大小月', () => {
    expect(monthBounds('2026-02-10')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(monthBounds('2028-02-29')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(monthBounds('2026-04-30')).toEqual({ start: '2026-04-01', end: '2026-04-30' });
    expect(monthBounds('2026-12-31')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(monthBounds('2026-02-30')).toBeNull();
  });

  it('自然周从周一开始，周日属于上一个周一', () => {
    expect(weekBounds('2026-09-24')).toEqual({ start: '2026-09-21', end: '2026-09-27' });
    expect(weekBounds('2026-09-21')).toEqual({ start: '2026-09-21', end: '2026-09-27' });
    expect(weekBounds('2026-09-27')).toEqual({ start: '2026-09-21', end: '2026-09-27' });
    expect(weekBounds('2026-10-01')).toEqual({ start: '2026-09-28', end: '2026-10-04' });
  });

  it('夏令时切换日仍算一天，天数与宿主时区无关', () => {
    expect(civilDaysBetween('2026-03-01', '2026-03-31')).toBe(30);
    expect(civilDaysBetween('2026-11-01', '2026-11-02')).toBe(1);
    expect(civilDaysBetween('2026-03-08', '2026-03-09')).toBe(1);
    expect(civilDaysBetween('2026-09-30', '2026-09-01')).toBe(-29);
    expect(civilDaysBetween('2026-09-31', '2026-10-01')).toBeNull();
  });

  it('加减天数跨月、跨年、跨闰日都按公历推进', () => {
    expect(addCivilDays('2026-09-30', 1)).toBe('2026-10-01');
    expect(addCivilDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addCivilDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addCivilDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addCivilDays('2026-09-24', 0)).toBe('2026-09-24');
    expect(addCivilDays('2026-02-30', 1)).toBeNull();
  });

  it('毫秒值与日期键可以互相还原', () => {
    const value = Date.UTC(2026, 8, 24);
    expect(civilDayFromValue(value)).toBe('2026-09-24');
    expect(civilDaysBetween('2026-09-24', civilDayFromValue(value))).toBe(0);
  });

  it('时区里的公历日按该时区切，而不是按 UTC 或本机时区', () => {
    // 2026-09-24T23:30Z 在 UTC 是 24 日，在东京已经是 25 日，在洛杉矶还是 24 日。
    const late = '2026-09-24T23:30:00Z';
    expect(civilDateInZone(late, 'UTC')).toBe('2026-09-24');
    expect(civilDateInZone(late, 'Asia/Tokyo')).toBe('2026-09-25');
    expect(civilDateInZone(late, 'America/Los_Angeles')).toBe('2026-09-24');
    // 反向：凌晨的 UTC 时间在洛杉矶仍是前一天。
    expect(civilDateInZone('2026-09-24T02:00:00Z', 'America/Los_Angeles')).toBe('2026-09-23');
  });

  it('时间戳或时区不可用时返回 null，不回退到本机时区', () => {
    expect(civilDateInZone('not-a-date', 'UTC')).toBeNull();
    expect(civilDateInZone('2026-09-24T00:00:00Z', 'Not/AZone')).toBeNull();
  });
});
