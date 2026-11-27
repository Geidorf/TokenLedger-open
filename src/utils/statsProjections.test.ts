import { describe, expect, it } from 'vitest';
import { snapshotRangeKey } from './statsProjections';

// 快照键的时区语义：同一对起止日期、同一个“本月”，在不同时区下是两段不同的绝对时间；
// 快照键必须能区分它们，否则失败回落的“最近可信数据”会拿另一个时区的那段冒充。
describe('snapshotRangeKey（T10.185：custom 带时区；T10.200：预设也带，评审 P3-3）', () => {
  it('同一对起止日期在不同时区下产生不同的键，防止互相冒充“最近可信数据”', () => {
    const bounds = { start: '2026-07-01', end: '2026-07-14' };
    const shanghai = snapshotRangeKey('custom', bounds, 'Asia/Shanghai');
    const losAngeles = snapshotRangeKey('custom', bounds, 'America/Los_Angeles');
    expect(shanghai).not.toBe(losAngeles);
    expect(shanghai).toBe(snapshotRangeKey('custom', { ...bounds }, 'Asia/Shanghai'));
  });

  it('起止日期不同则键不同，与已有行为一致', () => {
    const a = snapshotRangeKey('custom', { start: '2026-07-01', end: '2026-07-14' }, 'Asia/Shanghai');
    const b = snapshotRangeKey('custom', { start: '2026-07-02', end: '2026-07-14' }, 'Asia/Shanghai');
    expect(a).not.toBe(b);
  });

  it('预设范围的键也带时区：同一个“本月”在两个时区下是两段不同的时间（T10.185 评审 P3-3）', () => {
    expect(snapshotRangeKey('month', null, 'Asia/Shanghai')).toBe('month::Asia/Shanghai');
    expect(snapshotRangeKey('month', null, 'America/Los_Angeles')).toBe('month::America/Los_Angeles');
    expect(snapshotRangeKey('today', null, 'Asia/Shanghai')).not.toBe(snapshotRangeKey('today', null, 'UTC'));
  });

  it('自定义范围尚未选定日期时回退到 custom:unset，不受时区影响', () => {
    expect(snapshotRangeKey('custom', null, 'Asia/Shanghai')).toBe('custom:unset');
  });
});
