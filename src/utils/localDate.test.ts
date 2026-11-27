import { describe, expect, it } from 'vitest';
import { localDateKey } from './localDate';

/**
 * 这份实现此前在 9 个文件里各写一遍。拼错一处会让日桶错位一天，而错位只在跨时区或
 * 月末才暴露——所以要钉住补零与「本地日历日」这两件事。
 */
describe('localDateKey', () => {
  it('补零到两位，月份从 1 开始', () => {
    expect(localDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(localDateKey(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('取主机本地日历日，而不是 UTC 日', () => {
    const localMidnight = new Date(2026, 9, 24, 0, 0, 0);
    expect(localDateKey(localMidnight)).toBe('2026-10-24');
    // 同一天的本地晚间仍然属于同一天（UTC 日期可能已经翻页）。
    const lateEvening = new Date(2026, 9, 24, 23, 59, 59);
    expect(localDateKey(lateEvening)).toBe('2026-10-24');
  });

  it('闰日与月末边界不改写日期', () => {
    expect(localDateKey(new Date(2028, 1, 29))).toBe('2028-02-29');
    expect(localDateKey(new Date(2026, 1, 28))).toBe('2026-02-28');
  });
});
