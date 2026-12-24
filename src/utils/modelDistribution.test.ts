import { describe, expect, it } from 'vitest';
import golden from '../../fixtures/model-cost-distribution-v1/cases.json';
import goldenSplit from '../../fixtures/model-cache-split-v1/cases.json';
import type { ModelStat } from '../types';
import { formatCacheReuse } from './format';
import { modelCacheBreakdown, modelCostDistribution, splitModelCacheRead } from './modelDistribution';

function model(overrides: Partial<ModelStat> = {}): ModelStat {
  return { name: 'gpt-test', total: 1000, requests: 10, cost: 1.0, ...overrides };
}

// 跨端黄金用例：桌面与安卓读同一份 fixtures/model-cost-distribution-v1/cases.json。
// 两端是同一业务规则的两套实现，改规则必须两端一起过。
describe('modelCostDistribution 跨端黄金用例', () => {
  for (const item of golden.cases) {
    it(item.name, () => {
      const rows = modelCostDistribution(
        item.models.map((raw) => {
          // fixture 的 JSON 推断成联合类型（只有部分用例带 cacheRead/cacheWrite），
          // 先收成统一形状再逐字段读。
          const m = raw as {
            name: string;
            cost: number | null;
            input: number;
            output: number;
            cached: number;
            cacheRead?: number;
            cacheWrite?: number;
            requests: number;
          };
          return model({
            name: m.name,
            cost: m.cost ?? undefined,
            input: m.input,
            output: m.output,
            cached: m.cached,
            cacheRead: m.cacheRead ?? undefined,
            cacheWrite: m.cacheWrite ?? undefined,
            requests: m.requests,
            total: m.input + m.output + m.cached,
          });
        }),
        item.summaryTotalCost ?? undefined,
      );
      expect(rows.map((row) => row.model.name)).toEqual(item.expectedOrder);
      for (const want of item.expected) {
        const row = rows.find((candidate) => candidate.model.name === want.name);
        expect(row, want.name).toBeDefined();
        if ('cost' in want) expect(row!.cost).toBe(want.cost);
        if ('costSharePercent' in want) expect(row!.costSharePercent).toBe(want.costSharePercent);
        if ('effectiveTokens' in want) expect(row!.effectiveTokens).toBe(want.effectiveTokens);
        if ('cacheReusePercent' in want) expect(formatCacheReuse(row!.cacheReuse)).toBe(want.cacheReusePercent === null ? '不可得' : `${want.cacheReusePercent!.toFixed(1)}%`);
      }
    });
  }
});

describe('modelCostDistribution', () => {
  it('按预估成本降序并计算金额占比', () => {
    const rows = modelCostDistribution([
      model({ name: 'cheap', cost: 1, input: 100, output: 100 }),
      model({ name: 'expensive', cost: 9, input: 100, output: 100 }),
    ]);
    expect(rows.map((row) => row.model.name)).toEqual(['expensive', 'cheap']);
    expect(rows[0].costSharePercent).toBe(90);
    expect(rows[1].costSharePercent).toBe(10);
    expect(rows[0].effectiveTokens).toBe(200);
  });

  it('保留来源明确给出的真实零成本，不与未知成本混淆', () => {
    const rows = modelCostDistribution([
      model({ name: 'empty', total: 0, cost: 0, input: 0, output: 0, cached: 0 }),
      model({ name: 'real', cost: 2, input: 10, output: 20 }),
    ]);
    expect(rows.map((row) => row.model.name)).toEqual(['real', 'empty']);
    expect(rows[1].cost).toBe(0);
  });

  it('有效/全部口径共用同一份复用率', () => {
    const rows = modelCostDistribution([
      model({ name: 'm', cost: 1, input: 200, output: 50, cached: 1300, cacheRead: 800, cacheWrite: 500 }),
    ]);
    expect(rows[0].cacheReuse).toBe(0.8); // 800/(200+800)
  });

  it('保留未知成本并排在已知成本之后，不伪装成免费', () => {
    const rows = modelCostDistribution([
      model({ name: 'unknown', cost: undefined, input: 400, output: 100 }),
      model({ name: 'free', cost: 0, input: 200, output: 50 }),
      model({ name: 'known', cost: 2, input: 100, output: 50 }),
    ], 2);
    expect(rows.map((row) => row.model.name)).toEqual(['known', 'free', 'unknown']);
    expect(rows[1].cost).toBe(0);
    expect(rows[1].costSharePercent).toBe(0);
    expect(rows[2].cost).toBeNull();
    expect(rows[2].costSharePercent).toBeNull();
  });

  it('用汇总成本作分母，保留未归属金额而非把已知行重归一到 100%', () => {
    const rows = modelCostDistribution([
      model({ name: 'known', cost: 2, input: 100, output: 50 }),
    ], 10);
    expect(rows[0].costSharePercent).toBe(20);
  });
});

describe('modelCacheBreakdown', () => {
  it('有读写拆分时输出四段', () => {
    const breakdown = modelCacheBreakdown(
      model({ input: 200, output: 50, cached: 1300, cacheRead: 800, cacheWrite: 500 }),
    );
    expect(breakdown.hasReadWriteSplit).toBe(true);
    expect(breakdown.segments.map((segment) => segment.kind)).toEqual([
      'input', 'output', 'cacheRead', 'cacheWrite',
    ]);
    const cacheRead = breakdown.segments.find((segment) => segment.kind === 'cacheRead');
    expect(cacheRead?.tokens).toBe(800); // 1300 - 500
  });

  it('无读写拆分时降级为缓存合计', () => {
    const breakdown = modelCacheBreakdown(
      model({ input: 200, output: 50, cached: 1300 }),
    );
    expect(breakdown.hasReadWriteSplit).toBe(false);
    expect(breakdown.segments.map((segment) => segment.kind)).toEqual([
      'input', 'output', 'cacheCombined',
    ]);
  });
});

describe('splitModelCacheRead', () => {
  it('仅接受与 cached 完全一致的显式读写拆分', () => {
    expect(splitModelCacheRead({ cached: 1300, cacheRead: 800, cacheWrite: 500 })).toEqual({
      cacheRead: 800,
      cacheWrite: 500,
    });
  });

  it('任一侧缺失时返回 null，不从合计反推另一侧', () => {
    expect(splitModelCacheRead({ cached: 1300 })).toEqual({ cacheRead: null, cacheWrite: null });
    expect(splitModelCacheRead({ cached: 1300, cacheRead: 800 })).toEqual({ cacheRead: null, cacheWrite: null });
    expect(splitModelCacheRead({ cached: 1300, cacheWrite: 500 })).toEqual({ cacheRead: null, cacheWrite: null });
  });
});

describe('splitModelCacheRead 跨端黄金用例', () => {
  for (const item of goldenSplit.cases) {
    it(item.name, () => {
      const result = splitModelCacheRead({
        cached: item.cached,
        cacheRead: item.cacheRead ?? undefined,
        cacheWrite: item.cacheWrite ?? undefined,
      });
      expect(result.cacheRead !== null && result.cacheWrite !== null).toBe(item.expectSplit);
      expect(result.cacheRead).toBe(item.expectRead);
      expect(result.cacheWrite).toBe(item.expectWrite);
    });
  }
});
