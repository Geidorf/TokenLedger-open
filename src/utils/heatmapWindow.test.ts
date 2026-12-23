import { describe, expect, it } from 'vitest';
import { showsYearHeatmap } from './heatmapWindow';

describe('showsYearHeatmap', () => {
  it('全年与全部画，今日、本周、本月不画', () => {
    expect((['today', 'week', 'month', 'year', 'all'] as const).filter((range) => showsYearHeatmap(range, null))).toEqual(['year', 'all']);
  });

  it('自定义区间超过 31 天才画；没有日期或日期无效不画', () => {
    expect(showsYearHeatmap('custom', { start: '2026-08-01', end: '2026-08-31' })).toBe(false);
    expect(showsYearHeatmap('custom', { start: '2026-08-01', end: '2026-09-01' })).toBe(true);
    expect(showsYearHeatmap('custom', { start: '2026-09-01', end: '2026-08-01' })).toBe(false);
    expect(showsYearHeatmap('custom', null)).toBe(false);
  });
});
