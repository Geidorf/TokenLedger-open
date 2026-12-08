import { describe, expect, it } from 'vitest';
import { parseRfc3339 } from './rfc3339';

/**
 * 这份解析现在管三处：契约窗口校验（`validateQuotaWindowTimeline`）、重置时间调度
 * （`quotaResetSchedules`）与消耗速度推断（`quotaPace`）。合并前三份的**校验强度不同**，
 * 所以这里把「算不算合法时刻」逐条钉死，避免下次合并又退回宽松解释。
 */
describe('parseRfc3339', () => {
  it('解析带 Z 的时间戳', () => {
    expect(parseRfc3339('2026-07-15T14:30:00Z')).toBe(Date.parse('2026-07-15T14:30:00Z'));
  });

  it('解析带偏移的时间戳，结果与 UTC 表示一致', () => {
    expect(parseRfc3339('2026-07-15T22:30:00+08:00')).toBe(Date.parse('2026-07-15T14:30:00Z'));
  });

  it('小数秒截到毫秒：超长小数不会因引擎差异得到不同结果', () => {
    expect(parseRfc3339('2026-07-15T14:30:00.123456789Z')).toBe(Date.parse('2026-07-15T14:30:00.123Z'));
    expect(parseRfc3339('2026-07-15T14:30:00.5Z')).toBe(Date.parse('2026-07-15T14:30:00.500Z'));
  });

  it('拒绝不存在的日期，而不是顺延到下一天', () => {
    // Date.parse('2026-02-30T00:00:00Z') 在 V8 会得到 3 月 2 日；这里必须返回 null。
    expect(parseRfc3339('2026-02-30T00:00:00Z')).toBeNull();
    expect(parseRfc3339('2025-02-29T00:00:00Z')).toBeNull();
    expect(parseRfc3339('2026-04-31T00:00:00Z')).toBeNull();
  });

  it('接受闰年 2 月 29 日', () => {
    expect(parseRfc3339('2028-02-29T00:00:00Z')).not.toBeNull();
  });

  it('拒绝越界的时分秒与时区偏移', () => {
    for (const invalid of [
      '2026-07-15T24:00:00Z',
      '2026-07-15T14:60:00Z',
      '2026-07-15T14:30:60Z',
      '2026-07-15T14:30:00+24:00',
      '2026-07-15T14:30:00+08:60',
      '2026-13-01T00:00:00Z',
      '2026-00-01T00:00:00Z',
      '2026-01-00T00:00:00Z',
    ]) {
      expect(parseRfc3339(invalid), invalid).toBeNull();
    }
  });

  it('拒绝形状不对或非字符串的输入', () => {
    for (const invalid of [
      '',
      '2026-07-15',
      '2026-07-15 14:30:00Z',
      '2026-07-15T14:30:00',
      '2026-07-15T14:30:00.123',
      null,
      undefined,
      42,
      {},
    ]) {
      expect(parseRfc3339(invalid as unknown), String(invalid)).toBeNull();
    }
  });
});
