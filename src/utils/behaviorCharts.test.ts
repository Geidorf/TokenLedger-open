import { describe, expect, it } from 'vitest';
import { modelStackOption, singleBarOption } from './behaviorCharts';
import { getChartThemeTokens } from './chartTheme';

const theme = getChartThemeTokens();
const palette = ['#111111', '#222222', '#333333'];

function stack(rows: Array<{ hour: number; model: string; tokens: number }>, buckets = ['0', '1']) {
  return modelStackOption({
    theme, palette, buckets, rows, bucketOf: (row) => String(row.hour),
    otherLabel: '其他模型', legendSelected: { m1: false }, gridTop: 54, barMaxWidth: 24,
  });
}

describe('modelStackOption', () => {
  it('没有记录时没有系列', () => {
    expect(stack([]).series).toEqual([]);
  });

  it('按总量排序，同一时段同一模型相加，没有记录的时段是 0', () => {
    const { series } = stack([
      { hour: 0, model: 'small', tokens: 5 },
      { hour: 1, model: 'big', tokens: 10 },
      { hour: 1, model: 'big', tokens: 20 },
    ]);
    expect(series.map(({ name, data }) => [name, data])).toEqual([['big', [0, 30]], ['small', [5, 0]]]);
  });

  it('恰好 6 个模型不出现「其他模型」；第 7 个起并进去，时段合计不变', () => {
    const rows = Array.from({ length: 8 }, (_, index) => ({ hour: index % 2, model: `m${index + 1}`, tokens: 100 - index }));
    expect(stack(rows.slice(0, 6)).series.map(({ name }) => name)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']);
    const { series } = stack(rows);
    expect(series[6]).toMatchObject({ name: '其他模型', data: [94, 93] });
    expect(series).toHaveLength(7);
    const total = series.flatMap(({ data }) => data).reduce((sum, value) => sum + value, 0);
    expect(total).toBe(rows.reduce((sum, row) => sum + row.tokens, 0));
  });

  it('系列多于色板时循环取色；图例选择原样带回；显示窗口外的时段不画', () => {
    const rows = Array.from({ length: 4 }, (_, index) => ({ hour: 0, model: `m${index + 1}`, tokens: 10 - index }));
    const option = stack(rows, ['1']);
    expect(option.series[3].itemStyle).toEqual(option.series[0].itemStyle);
    expect(option.series[1].itemStyle).not.toEqual(option.series[0].itemStyle);
    expect(option.legend.selected).toEqual({ m1: false });
    expect(option.series.every(({ data }) => data.length === 1 && data[0] === 0)).toBe(true);
  });
});

describe('singleBarOption', () => {
  const base = { theme, color: '#111111', buckets: ['a'], data: [1_500], gridTop: 20, barMaxWidth: 36 };

  it('缺省按 Token：提示框带单位', () => {
    const { tooltip, yAxis } = singleBarOption(base);
    expect(tooltip.formatter([{ axisValueLabel: '01', value: 1_500, color: '#000000' }])).toContain('<strong>1.5K Tokens</strong>');
    expect(yAxis.axisLabel.formatter(1_500)).toContain('K');
  });

  it('给了纵轴写法时按记录数，不再标 Token', () => {
    const { tooltip, yAxis } = singleBarOption({ ...base, countLabel: String });
    expect(tooltip.formatter([{ axisValueLabel: '01', value: 1_500, color: '#000000' }])).toContain('<strong>1,500</strong>');
    expect(yAxis.axisLabel.formatter(1_500)).toBe('1500');
  });
});
