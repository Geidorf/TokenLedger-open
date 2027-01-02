import { describe, expect, it } from 'vitest';
import type { QuotaWindowSnapshot } from '../types';
import { quotaHeadline, sortQuotaGroups, type QuotaHeadlineGroup } from './quotaHeadline';

const MINUTE = 60_000;
const NOW = Date.parse('2026-09-24T10:00:00Z');
const WEEK = 10_080;

function quotaWindow(used: number, { minutes = WEEK, elapsed = 0.5, ...rest }: Partial<QuotaWindowSnapshot> & { minutes?: number; elapsed?: number } = {}): QuotaWindowSnapshot {
  const observedAt = new Date(NOW).toISOString();
  return {
    providerId: 'openai-codex-local', windowId: minutes === WEEK ? 'seven-day' : 'five-hour', windowLabel: minutes === WEEK ? '7-day' : '5-hour',
    scope: 'consumer-subscription', source: 'local-authorized', status: 'ok',
    used, limit: 100, remaining: 100 - used, unit: 'percent', windowMinutes: minutes,
    resetsAt: new Date(NOW + minutes * (1 - elapsed) * MINUTE + 7_000).toISOString(),
    observedAt, fetchedAt: observedAt, staleAfterSeconds: 900, ...rest,
  };
}
const group = (name: string, windows: QuotaWindowSnapshot[], capability: QuotaHeadlineGroup['capability'] = 'stable'): QuotaHeadlineGroup => (
  { key: name, sourceKey: name, name, capability, windows });
const say = (...groups: QuotaHeadlineGroup[]) => quotaHeadline(groups, NOW)?.text;

describe('quotaHeadline：额度页的第一句话', () => {
  it('有撑不到重置的，先说它几点用完，再说重活换谁', () => {
    const groups = [group('Codex', [quotaWindow(20)]), group('Claude', [quotaWindow(70)])];
    expect(say(...groups)).toMatch(/^Claude 每周额度照此速度，周[五六] \d\d:00 前后用完，比重置早 2 天。重活先放 Codex，它的每周额度到重置还能剩约 60%。$/);
    expect(quotaHeadline(groups, NOW)?.forecast).toBe(true);
    expect(sortQuotaGroups(groups, NOW).map(({ name }) => name)).toEqual(['Claude', 'Codex']);
  });

  it('已经用完的排在最前；没有别家撑得到重置时不硬推荐', () => {
    const text = say(group('Codex', [quotaWindow(70)]), group('Claude', [quotaWindow(100)]));
    expect(text).toMatch(/^Claude 每周额度已用完，.+ 恢复。$/);
  });

  it('换谁用：同一家的别的窗口、自己也有窗口撑不到的，都不推荐', () => {
    const other = group('Codex', [quotaWindow(10), quotaWindow(90, { minutes: 300 })]);
    expect(say(group('Claude', [quotaWindow(20, { minutes: 300 }), quotaWindow(70)]), other)).not.toContain('重活');
  });

  it('都够用时一句话说完；有推算不了的就不说「所有」', () => {
    expect(say(group('Codex', [quotaWindow(20)]))).toBe('所有额度都够用到重置。');
    expect(say(group('Codex', [quotaWindow(20)]), group('Antigravity', [quotaWindow(20)], 'experimental'))).toBe('能推算的额度都够用到重置。');
  });

  it('有窗口只剩旧读数或读取失败时，不说「所有」，也不推荐那一家', () => {
    for (const status of ['stale', 'error'] as const) {
      const partly = group('Codex', [quotaWindow(20, { minutes: 300 }), quotaWindow(60, { status })]);
      expect(say(partly)).toBe('能推算的额度都够用到重置。');
      expect(say(group('Claude', [quotaWindow(70)]), partly)).not.toContain('重活');
    }
  });

  it('一个都推算不了时只说最紧的；旧读数不下结论', () => {
    expect(quotaHeadline([group('Antigravity', [quotaWindow(60)], 'experimental')], NOW)).toEqual({ text: '最紧的是 Antigravity 每周额度，还剩 40%。', forecast: false });
    expect(say(group('Codex', [quotaWindow(60, { status: 'stale' })]))).toBeUndefined();
    expect(say()).toBeUndefined();
  });
});
