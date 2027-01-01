import { describe, expect, it } from 'vitest';
import type { StatsData } from '../../types';
import { buildStage, selectionRows, selectionTotal, zoomBounds } from './stageModel';
import { stageChartView } from './stageView';

const tool = (name: string, extra: object) => ({ name, input: 0, output: 0, cached: 0, total: 0, cost: 0, requests: 0, ...extra });
const month = {
  summary: { totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, totalCost: 0, totalRequests: 0, avgTokensPerReq: 0 },
  tools: {
    codex: tool('codex', { heatmapCost: { '2026-07-01': 2, '2026-07-03': 4 }, heatmapRequests: { '2026-07-01': 5 } }),
    claude: tool('claude', { heatmapCost: { '2026-07-03': 1 }, heatmapRequests: { '2026-07-03': 7 } }),
  },
  models: { sonnet: tool('sonnet', { heatmap: { '2026-07-03': 30 }, heatmapCost: { '2026-07-03': 1 } }) },
  trends: [{ date: '2026-07-01', codex: 100 }, { date: '2026-07-03', codex: 200, claude: 30 }],
  heatmap: {},
  history: [],
} as unknown as StatsData;
const now = new Date(2026, 6, 15, 14, 30);
const build = (stats: StatsData, options: Partial<Parameters<typeof buildStage>[1]> = {}) => buildStage(stats, {
  range: 'month', metric: 'tokens', focus: null, order: ['codex', 'claude'], now, ...options,
});

describe('buildStage', () => {
  it('没有用量的日子也占位，这个月没到的日子标成还没到', () => {
    const stage = build(month)!;
    expect(stage.kind).toBe('day');
    expect(stage.bins).toHaveLength(31);
    expect(stage.bins[1].total).toBe(0);
    expect(stage.bins[2]).toMatchObject({ key: '2026-07-03', values: [200, 30], total: 230, future: false });
    expect(stage.bins[14].future).toBe(false);
    expect(stage.bins[15].future).toBe(true);
  });

  it('费用优先用逐桶费用；没有时用各 Agent 逐日费用，不按 Token 摊派', () => {
    expect(build(month, { metric: 'cost' })!.bins[2].values).toEqual([4, 1]);
    const exact = { ...month, trendCosts: [{ date: '2026-07-03', codex: 9, claude: 3 }] } as StatsData;
    expect(build(exact, { metric: 'cost' })!.bins[2].values).toEqual([9, 3]);
  });

  it('云端的全部历史跨好几年时按月画，一笔也不丢', () => {
    const years = { ...month, tools: {}, trends: [{ date: '2023-01-01', codex: 1 }, { date: '2026-07-15', codex: 100 }] } as unknown as StatsData;
    const stage = build(years, { range: 'all' })!;
    expect(stage.kind).toBe('month');
    expect(stage.bins).toHaveLength(43);
    expect(selectionTotal(stage, [0, 42])).toBe(101);
    // 自定义区间最长 731 天：整两年放得下，再长就放大不了。
    expect(zoomBounds(stage, [0, 42], '2026-07-15')).toBeNull();
    expect(zoomBounds(stage, [12, 35], '2026-07-15')).toEqual({ start: '2024-01-01', end: '2025-12-31' });
    expect(zoomBounds(stage, [12, 36], '2026-07-15')).toBeNull();
  });

  it('同期序列截到月中、后面还有记录：费用标为不可得，不把后几天画成零', () => {
    const march = {
      ...month, tools: {}, trends: [{ date: '2026-03-01', codex: 1 }, { date: '2026-03-31', codex: 99 }],
      comparison: {
        window: { kind: 'monthOverMonth', bucket: 'day', currentStart: '2026-02-28T16:00:00+00:00', timezone: 'Asia/Shanghai' },
        current: { series: [{ bucket: '2026-03-01', cost: 1, tokens: 1, requests: 1 }, { bucket: '2026-03-28', cost: 0, tokens: 0, requests: 0 }] }, previous: null,
      },
    } as unknown as StatsData;
    const end = new Date(2026, 2, 31, 12);
    expect(build(march, { metric: 'cost', now: end })!.unavailable).toBe(true);
    expect(build(march, { now: end })!.bins[30].total).toBe(99);
  });

  it('云端的记录数取每个桶的合计；只看一个 Agent 时说明画的是全部', () => {
    const cloud = { ...month, tools: { codex: tool('codex', {}) }, trends: [{ date: '2026-05', codex: 100, __requests: 7 }, { date: '2026-06', codex: 0, __requests: 2 }] } as unknown as StatsData;
    const stage = build(cloud, { range: 'year', metric: 'requests' })!;
    expect(stage).toMatchObject({ unavailable: false, focusIgnored: false, series: [{ id: '' }] });
    expect([stage.bins[4].total, stage.bins[5].total]).toEqual([7, 2]);
    expect(build(cloud, { range: 'year', metric: 'requests', focus: { dimension: 'agent', id: 'codex' } })!.focusIgnored).toBe(true);
    const partial = { ...cloud, trends: [cloud.trends[0], { date: '2026-06', codex: 5 }] } as StatsData;
    expect(build(partial, { range: 'year', metric: 'requests' })!.unavailable).toBe(true);
  });

  it('历史年桶只写月份：补上年份，费用和图上的日期都对得上', () => {
    const old = { ...month, tools: {}, trends: [{ date: '5月', codex: 100 }, { date: '6M', codex: 20 }], trendCosts: [{ date: '5月', codex: 3 }] } as unknown as StatsData;
    const stage = build(old, { range: 'year' })!;
    expect(stage.bins).toHaveLength(12);
    expect(stage.bins[4]).toMatchObject({ key: '2026-05', total: 100 });
    expect(stage.bins[5].total).toBe(20);
    const cost = build(old, { range: 'year', metric: 'cost' })!;
    expect(cost.bins[4].total).toBe(3);
    const view = stageChartView({ model: cost, metric: 'cost', range: 'year', customRange: null, dayStartHour: 0, now, selection: null, colors: new Map() });
    expect(view.bins[4].label).toBe('5月');
    expect(build(old, { range: 'year', now: null })).toBeNull();
  });

  it('旧云端的同期桶只写第几天：按窗口第一天换成日期，轴不会拉长，费用对得上', () => {
    const point = (bucket: string, cost: number) => ({ bucket, cost, tokens: 1, requests: 1 });
    const old = {
      ...month, tools: {}, trends: [{ date: '2026-07-13', codex: 100 }],
      comparison: {
        window: { kind: 'weekOverWeek', bucket: 'day', currentStart: '2026-07-12T16:00:00+00:00', timezone: 'Asia/Shanghai' },
        current: { series: [point('D01', 2), point('D02', 0), point('D03', 3)] }, previous: null,
      },
    } as unknown as StatsData;
    const week = build(old, { range: 'week', metric: 'cost' })!;
    expect(week.bins.map((bin) => bin.key)).toEqual(['13', '14', '15', '16', '17', '18', '19'].map((day) => `2026-07-${day}`));
    expect(week.bins.map((bin) => bin.total)).toEqual([2, 0, 3, 0, 0, 0, 0]);
  });

  it('只看一个模型：用它自己的逐日数据；按小时没有它的记录，就照画全部并说明', () => {
    const focus = { dimension: 'model', id: 'sonnet' } as const;
    const focused = build(month, { focus })!;
    expect(focused.focusIgnored).toBe(false);
    expect(focused.bins[2].total).toBe(30);
    const day = { ...month, trends: [{ date: '09:00', codex: 10 }] } as StatsData;
    const hours = build(day, { focus, range: 'today' })!;
    expect(hours.kind).toBe('hour');
    expect(hours.focusIgnored).toBe(true);
    expect(hours.bins[9].total).toBe(10);
  });
});

describe('选中一段', () => {
  it('合计与列表只算这一段，列表从多到少', () => {
    const stage = build(month)!;
    expect(selectionTotal(stage, [1, 2])).toBe(230);
    expect(selectionRows(month, stage, [0, 2], 'agent', 'tokens')).toEqual([{ id: 'codex', value: 300 }, { id: 'claude', value: 30 }]);
  });

  it('放大只到今天为止；按小时没有更细的一层', () => {
    const stage = build(month)!;
    expect(zoomBounds(stage, [2, 5], '2026-07-15')).toEqual({ start: '2026-07-03', end: '2026-07-06' });
    expect(zoomBounds(stage, [12, 20], '2026-07-15')).toEqual({ start: '2026-07-13', end: '2026-07-15' });
    const hours = build({ ...month, trends: [{ date: '09:00', codex: 10 }] } as StatsData, { range: 'today' })!;
    expect(zoomBounds(hours, [1, 2], '2026-07-15')).toBeNull();
  });
});
