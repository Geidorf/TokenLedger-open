import { afterEach, describe, expect, it } from 'vitest';
import type { QuotaWindowSnapshot } from '../types';
import { setLangPreference } from '../i18n';
import { describeQuotaBlock, formatReset, quotaBlocker } from './quotaDisplay';
import { readQuotaWindow } from './quotaOverview';

// 2026-12-24 周四 22:00（本机时区）。
const NOW = new Date(2026, 11, 24, 22, 0).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

function quota(windowId: string, windowMinutes: number | undefined, used: number, resetsAt?: string, extra: Partial<QuotaWindowSnapshot> = {}): QuotaWindowSnapshot {
  const observedAt = new Date(NOW - 60_000).toISOString();
  return {
    providerId: 'anthropic-claude-consumer', windowId, windowLabel: windowId === 'five-hour' ? '5-hour' : '7-day', windowMinutes,
    scope: 'consumer-subscription', source: 'local-authorized', status: 'ok',
    used, limit: 100, remaining: 100 - used, unit: 'percent',
    observedAt, fetchedAt: observedAt, resetsAt, staleAfterSeconds: 900, ...extra,
  };
}
const block = (window: QuotaWindowSnapshot, siblings = [window], now = NOW) => (
  describeQuotaBlock(readQuotaWindow(window, now)!, quotaBlocker(window, siblings, now), now)
);

afterEach(() => setLangPreference('zh'));

describe('额度用不了时的说法', () => {
  it('用完写几点恢复：当天只写钟点，一周内写星期，再远写日期', () => {
    expect(block(quota('five-hour', 300, 100, at(24, 23, 30)))?.text).toBe('已用完，23:30 恢复');
    expect(block(quota('five-hour', 300, 100, at(25, 0, 20)))?.text).toBe('已用完，周五 00:20 恢复');
    expect(block(quota('seven-day', 10_080, 100, at(27, 10)))?.text).toBe('已用完，周日 10:00 恢复');
    expect(block(quota('seven-day', 10_080, 100, at(31, 10)))?.text).toBe('已用完，12/31 10:00 恢复');
  });

  it('没有重置时间时说不知道；还剩 1% 不算用完', () => {
    expect(block(quota('five-hour', 300, 100))?.text).toBe('已用完，恢复时间未知');
    expect(block(quota('five-hour', 300, 99, at(24, 23)))).toBeNull();
  });

  it('读数过期但还没到重置时间仍是用完；过了重置时间或没有重置时间的旧读数不下结论', () => {
    const later = NOW + 40 * 60_000;
    expect(block(quota('five-hour', 300, 100, at(24, 23)), undefined, later)?.text).toBe('已用完，23:00 恢复');
    expect(block(quota('five-hour', 300, 100, at(24, 22, 30)), undefined, later)).toBeNull();
    expect(block(quota('five-hour', 300, 100), undefined, later)).toBeNull();
  });

  it('每周用完时 5 小时窗口写明被卡住，恢复时间按更晚的算；反过来不影响每周', () => {
    const weekly = quota('seven-day', 10_080, 100, at(27, 10));
    const open = quota('five-hour', 300, 34, at(25, 0, 20));
    expect(block(open, [open, weekly])).toMatchObject({ self: false, text: '每周已用完，周日 10:00 恢复' });
    const empty = quota('five-hour', 300, 100, at(25, 0, 20));
    expect(block(empty, [empty, weekly])).toMatchObject({ self: true, text: '已用完，周日 10:00 恢复' });
    const weeklyLeft = quota('seven-day', 10_080, 50, at(27, 10));
    expect(block(weeklyLeft, [empty, weeklyLeft])).toBeNull();
    expect(block(empty, [empty, weeklyLeft])?.text).toBe('已用完，周五 00:20 恢复');
  });

  it('别的模型分组或时长认不出的窗口用完，不牵连这一个', () => {
    const open = quota('five-hour', 300, 34, at(25, 0, 20));
    const opus = quota('opus-weekly', 10_080, 100, at(27, 10), { windowLabel: 'Opus · weekly' });
    const unknown = quota('token-plan', undefined, 100, at(27, 10));
    expect(block(open, [open, opus, unknown])).toBeNull();
  });

  it('英文同样完整', () => {
    setLangPreference('en');
    expect(block(quota('five-hour', 300, 100, at(25, 0, 20)))?.text).toBe('Used up, back Fri 00:20');
  });
});

describe('重置时间', () => {
  it('24 小时内写钟点和还有多久，更远写哪天几点', () => {
    expect(formatReset(at(25, 0, 51), NOW)).toBe('周五 00:51 重置（2 小时 51 分后）');
    expect(formatReset(at(24, 22, 38), NOW)).toBe('22:38 重置（38 分钟后）');
    expect(formatReset(at(27, 10), NOW)).toBe('周日 10:00 重置');
    expect(formatReset(undefined, NOW)).toBe('重置时间未知');
  });
});
