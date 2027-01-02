import { describe, expect, it } from 'vitest';
import {
  applyPriceToAllHistory,
  latestPriceChange,
  metaAfterEdit,
  movePriceChange,
  offPeakDiscount,
  pricePeriods,
  withdrawPriceChange,
} from './priceSchedule';

const localMorning = new Date(2026, 11, 25, 4).toISOString();
const config = {
  input: 7.5, output: 75, cache_input: 1.5, cache_write: 18.75,
  history: [
    { until: '2026-08-01T00:00:00Z', input: 20 },
    { until: localMorning, input: 15, output: 75, cache_input: 1.5, cache_write: 18.75, set_by: 'user' },
  ],
};

describe('价格段', () => {
  it('按用户本地的日期说现价从哪天起，并认出还没生效的价', () => {
    expect(latestPriceChange(config, Date.parse(localMorning) + 1)).toEqual({ date: '2026-12-25', byUser: true, upcoming: false });
    expect(latestPriceChange(config, Date.parse(localMorning) - 1)?.upcoming).toBe(true);
    expect(latestPriceChange({ input: 1 })).toBeNull();
  });

  it('说清空闲时段按几折、哪几段是高峰', () => {
    const rule = { since: '2026-08-16T16:00:00Z', multiplier: 0.5, peak_hours_utc: [[1, 4], [6, 10]], holidays: [] };
    expect(offPeakDiscount({ input: 1, off_peak: rule })).toEqual({ percent: 50, peakHours: '9:00–12:00、14:00–18:00' });
    expect(offPeakDiscount({ input: 1 })).toBeNull();
    expect(offPeakDiscount({ input: 1, off_peak: null })).toBeNull();
  });

  it('列出每段的单价，段里没写的沿用现价', () => {
    const periods = pricePeriods(config);
    expect(periods.map((period) => period.rates.input)).toEqual([20, 15, 7.5]);
    expect(periods[0].rates.output).toBe(75);
    expect(periods[2]).toMatchObject({ from: '2026-12-25', until: null });
  });

  it('撤回时旧价接着用，更早的段不动', () => {
    expect(withdrawPriceChange(config)).toMatchObject({ input: 15, history: [config.history[0]] });
    expect(withdrawPriceChange({ ...config, history: [config.history[1]] })).not.toHaveProperty('history');
    expect(applyPriceToAllHistory(config)).not.toHaveProperty('history');
  });

  it('撤回时长上下文分档也回到旧的，旧价没有分档时同样', () => {
    const tiers = (input: number) => [{ above_prompt_tokens: 200_000, multipliers: { input } }];
    const withTiers = (old: unknown) => ({ ...config, tiers: tiers(3), history: [{ ...config.history[1], tiers: old }] });
    expect(withdrawPriceChange(withTiers(tiers(2)))).toMatchObject({ tiers: tiers(2) });
    expect(withdrawPriceChange(withTiers([]))).toMatchObject({ tiers: [] });
    // 段里没写分档：一直用的就是现在这份。
    expect(withdrawPriceChange(withTiers(undefined))).toMatchObject({ tiers: tiers(3) });
    // 前后都没有分档的型号不多出一个空字段。
    expect(withdrawPriceChange({ ...config, history: [{ ...config.history[1], tiers: [] }] })).not.toHaveProperty('tiers');
  });

  it('换日期保留钟点，不能早于上一段', () => {
    const moved = movePriceChange(config, '2027-01-05') as typeof config;
    expect(new Date(moved.history[1].until)).toEqual(new Date(2027, 0, 5, 4));
    expect(movePriceChange(config, '2026-07-01')).toBeNull();
    expect(movePriceChange(config, '')).toBeNull();
  });

  it('待核价行逐格记下哪些还是估算', () => {
    const first = metaAfterEdit({ status: 'auto_discovered' }, 'input', true);
    expect(first).toMatchObject({ status: 'user_edited', estimated_fields: ['output', 'cache_input', 'cache_write'] });
    expect(metaAfterEdit(first, 'output', true)).toMatchObject({ estimated_fields: ['cache_input', 'cache_write'] });
    expect(metaAfterEdit(first, 'input', false)).toMatchObject({ estimated_fields: expect.arrayContaining(['input']) });
  });
});
