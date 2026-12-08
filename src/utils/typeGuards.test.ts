import { describe, expect, it } from 'vitest';
import { isRecord } from './typeGuards';

/**
 * 同一份判断此前有 5 处实现。任何一处被改成「也接受数组」都会悄悄改变 JSON 解析行为，
 * 因此把边界钉在这里：对象算、数组不算、null 与原始值不算。
 */
describe('isRecord', () => {
  it('普通对象与无原型对象算', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
  });

  it('数组、null、原始值不算', () => {
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord('text')).toBe(false);
    expect(isRecord(0)).toBe(false);
    expect(isRecord(true)).toBe(false);
  });

  it('函数不算（后端 JSON 里不可能出现，按形状拒绝）', () => {
    expect(isRecord(() => undefined)).toBe(false);
  });
});
