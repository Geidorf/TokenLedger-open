import { describe, expect, it } from 'vitest';
import type { StatsQueryContext } from '../types';
import {
  GENERATED_AT_FRESHNESS_MS, sameCostQueryScope, sameFreshnessWindow, sameStringSet,
} from './entityComparability';

/**
 * 实体看板的占比只有在「分子分母来自同一份口径与同一时刻」时才有意义。
 * 这些判定此前是组件内的私有函数，判定错了的后果是**界面照常显示一个精确到小数点
 * 的百分比**——用户无从发现分子分母对不上。所以逐条钉住，尤其是「任意一侧缺失」
 * 与「跨过午夜边界」两种容易被简化掉的情况。
 */
const scope = (overrides: Partial<StatsQueryContext> = {}): StatsQueryContext => ({
  range: 'week',
  start: null,
  end: null,
  timezone: 'Asia/Shanghai',
  machines: ['m1', 'm2'],
  tools: ['claude'],
  models: [],
  search: '',
  ...overrides,
} as StatsQueryContext);

describe('实体占比的可比性判定', () => {
  it('字符串集合按内容比较，与顺序无关、与重复项数量有关', () => {
    expect(sameStringSet(['b', 'a'], ['a', 'b'])).toBe(true);
    expect(sameStringSet(['a', 'a'], ['a'])).toBe(false);
    expect(sameStringSet(undefined, [])).toBe(true);
    expect(sameStringSet(['a'], ['b'])).toBe(false);
  });

  it('口径逐字段相等才算可比，任一字段不同都不可比', () => {
    expect(sameCostQueryScope(scope(), scope())).toBe(true);
    // 顺序不同但内容相同：可比
    expect(sameCostQueryScope(scope({ machines: ['m2', 'm1'] }), scope())).toBe(true);
    expect(sameCostQueryScope(scope({ range: 'month' }), scope())).toBe(false);
    expect(sameCostQueryScope(scope({ timezone: 'UTC' }), scope())).toBe(false);
    expect(sameCostQueryScope(scope({ tools: ['codex'] }), scope())).toBe(false);
    expect(sameCostQueryScope(scope({ models: ['gpt'] }), scope())).toBe(false);
    expect(sameCostQueryScope(scope({ search: 'x' }), scope())).toBe(false);
    // 只有一侧被收窄也要拦下（单向判定会漏掉这种情况）
    expect(sameCostQueryScope(scope({ machines: [] }), scope())).toBe(false);
  });

  it('自定义范围要比到起止日期，其它范围不看起止', () => {
    const custom = scope({ range: 'custom', start: '2026-09-01', end: '2026-09-30' });
    expect(sameCostQueryScope(custom, { ...custom })).toBe(true);
    expect(sameCostQueryScope(custom, { ...custom, end: '2026-09-29' })).toBe(false);
    const week = scope({ start: '2026-09-01', end: '2026-09-30' });
    expect(sameCostQueryScope(week, scope({ start: '2026-01-01', end: '2026-01-02' }))).toBe(true);
  });

  it('任意一侧缺失都判为不可比', () => {
    expect(sameCostQueryScope(null, scope())).toBe(false);
    expect(sameCostQueryScope(scope(), undefined)).toBe(false);
  });

  it('搜索词按去空白后比较', () => {
    expect(sameCostQueryScope(scope({ search: '  ' }), scope({ search: '' }))).toBe(true);
    expect(sameCostQueryScope(scope({ search: ' abc ' }), scope({ search: 'abc' }))).toBe(true);
  });

  it('新鲜度同时看时间差与查询时区里的自然日', () => {
    const base = '2026-09-24T10:00:00Z';
    const within = new Date(Date.parse(base) + GENERATED_AT_FRESHNESS_MS - 1).toISOString();
    const beyond = new Date(Date.parse(base) + GENERATED_AT_FRESHNESS_MS + 1).toISOString();
    expect(sameFreshnessWindow(base, within, 'UTC')).toBe(true);
    expect(sameFreshnessWindow(base, beyond, 'UTC')).toBe(false);
  });

  it('时间差够小但跨过查询时区的午夜，仍判为不可比', () => {
    // 相差 2 分钟（在 5 分钟阈值内），但在东京时区正好跨日。
    const before = '2026-09-24T14:58:00Z'; // 东京 23:58 → 24 日
    const after = '2026-09-24T15:00:00Z';  // 东京 00:00 → 25 日
    expect(sameFreshnessWindow(before, after, 'Asia/Tokyo')).toBe(false);
    // 同一对时间戳在 UTC 下没跨日，所以可比——证明判定确实按查询时区算。
    expect(sameFreshnessWindow(before, after, 'UTC')).toBe(true);
  });

  it('时间戳缺失、不可解析或没有时区都判为不可比', () => {
    const base = '2026-09-24T10:00:00Z';
    expect(sameFreshnessWindow(null, base, 'UTC')).toBe(false);
    expect(sameFreshnessWindow(base, undefined, 'UTC')).toBe(false);
    expect(sameFreshnessWindow(base, base, undefined)).toBe(false);
    expect(sameFreshnessWindow('nope', base, 'UTC')).toBe(false);
  });
});
