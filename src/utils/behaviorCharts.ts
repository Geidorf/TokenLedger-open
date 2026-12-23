// 会话页五张柱状图的 ECharts 配置。组件只负责取数、记住图例选择和下钻；画哪些系列、怎么归并在这里。

import { formatAxisTokens, formatTokens } from './format';
import { barSeriesStyle, getChartAnimation, getChartGrid, getChartTooltip, type ChartThemeTokens } from './chartTheme';

/** 单独成系列的模型数；其余并进一条「其他模型」。 */
const TOP_MODEL_COUNT = 6;

interface ChartFrame {
  theme: ChartThemeTokens;
  palette: readonly string[];
  /** 横轴类目，按显示顺序。 */
  buckets: string[];
  bucketLabel?: (bucket: string) => string;
  gridTop: number;
  barMaxWidth: number;
}

function categoryAxis({ theme, buckets, bucketLabel }: Omit<ChartFrame, 'palette'>) {
  return {
    type: 'category', data: buckets,
    axisLabel: { color: theme.textSecondary, hideOverlap: true, formatter: bucketLabel },
    axisLine: { lineStyle: { color: theme.borderStrong } },
    axisTick: { show: false },
  };
}

function countAxis(theme: ChartThemeTokens, formatter: (value: number) => string) {
  return {
    type: 'value', minInterval: 1,
    axisLabel: { color: theme.textSecondary, formatter },
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: theme.borderFaint } },
  };
}

export interface SingleBarInput extends Omit<ChartFrame, 'palette'> {
  color: string;
  data: Array<number | { value: number }>;
  /** 纵轴写法；缺省按 Token，提示框也带单位。 */
  countLabel?: (value: number) => string;
  gridBottom?: number;
}

/** 单系列柱状图。`barMaxWidth` 防止只有一个类目时柱子撑成整块（5.5 图表规格）。 */
export function singleBarOption({ color, data, countLabel, gridBottom = 32, ...frame }: SingleBarInput) {
  const { theme } = frame;
  return {
    color: [color],
    ...getChartAnimation(theme.reduceMotion),
    tooltip: getChartTooltip(theme, {
      trigger: 'axis',
      ...(countLabel ? {} : { valueFormatter: (value: number) => `${formatTokens(value)} Tokens` }),
    }),
    grid: getChartGrid({ top: frame.gridTop, bottom: gridBottom }),
    xAxis: categoryAxis(frame),
    yAxis: countAxis(theme, countLabel ?? formatAxisTokens),
    series: [{ type: 'bar', barMaxWidth: frame.barMaxWidth, itemStyle: barSeriesStyle(color, 'vertical').itemStyle, data }],
  };
}

export interface ModelStackInput<Row> extends ChartFrame {
  rows: readonly Row[];
  bucketOf: (row: Row) => string;
  /** 「其他模型」既是图例名也是系列名，由调用方按界面语言给。 */
  otherLabel: string;
  /** 记住的图例选择（系列名 → 是否显示），重建配置后恢复。 */
  legendSelected: Record<string, boolean>;
}

/** 按模型堆叠的柱状图：Token 最多的几个模型各成一条，其余归并。 */
export function modelStackOption<Row extends { model: string; tokens: number }>({
  rows, bucketOf, otherLabel, legendSelected, ...frame
}: ModelStackInput<Row>) {
  const { theme, palette, buckets } = frame;
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.model, (totals.get(row.model) || 0) + row.tokens);
  const topModels = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)!).slice(0, TOP_MODEL_COUNT);
  const topSet = new Set(topModels);
  const models = totals.size > topModels.length ? [...topModels, otherLabel] : topModels;
  const cells = new Map<string, number>();
  for (const row of rows) {
    const key = `${bucketOf(row)}|${topSet.has(row.model) ? row.model : otherLabel}`;
    cells.set(key, (cells.get(key) || 0) + row.tokens);
  }
  return {
    color: palette,
    ...getChartAnimation(theme.reduceMotion),
    tooltip: getChartTooltip(theme, { trigger: 'axis' }),
    legend: { top: 0, textStyle: { color: theme.textSecondary }, selectedMode: true, selected: legendSelected },
    grid: getChartGrid({ top: frame.gridTop, bottom: 32 }),
    xAxis: categoryAxis(frame),
    yAxis: countAxis(theme, formatAxisTokens),
    series: models.map((model, index) => ({
      name: model,
      type: 'bar',
      stack: 'tokens',
      barMaxWidth: frame.barMaxWidth,
      itemStyle: { color: barSeriesStyle(palette[index % palette.length], 'vertical').itemStyle.color },
      data: buckets.map((bucket) => cells.get(`${bucket}|${model}`) || 0),
    })),
  };
}
