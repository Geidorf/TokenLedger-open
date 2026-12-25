import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CustomDateRange, RangeKey } from '../types';
import { useHeldFrame, type RangeFrame } from './useHeldFrame';

interface Frame extends RangeFrame { label: string }
interface Props {
  current: Frame | null;
  range: RangeKey;
  customRange?: CustomDateRange | null;
  filter?: string;
  identity?: string;
  failed?: boolean;
}

const today: Frame = { label: '今日数据', range: 'today', customRange: null };
const week: Frame = { label: '本周数据', range: 'week', customRange: null };
const august: CustomDateRange = { start: '2026-08-01', end: '2026-08-31' };

function mount(initialProps: Props) {
  return renderHook(({ current, range, customRange = null, filter, identity = 'local', failed = false }: Props) => (
    useHeldFrame(current, { identity, failed, range, customRange, filter })
  ), { initialProps });
}

describe('useHeldFrame', () => {
  it('换范围而结果未到时留着旧帧；持有期间再换范围仍是最初那一帧；到数后换新', () => {
    const { result, rerender } = mount({ current: today, range: 'today' });
    expect(result.current).toEqual({ frame: today, held: false });
    rerender({ current: null, range: 'week' });
    expect(result.current).toEqual({ frame: today, held: true });
    rerender({ current: null, range: 'month' });
    expect(result.current).toEqual({ frame: today, held: true });
    rerender({ current: week, range: 'week' });
    expect(result.current).toEqual({ frame: week, held: false });
  });

  it('自定义区间按起止日期判断，同一区间的新对象不算换范围', () => {
    const frame: Frame = { label: '八月', range: 'custom', customRange: august };
    const moved = mount({ current: frame, range: 'custom', customRange: august });
    moved.rerender({ current: null, range: 'custom', customRange: { start: '2026-09-01', end: '2026-09-30' } });
    expect(moved.result.current).toEqual({ frame, held: true });
    const same = mount({ current: frame, range: 'custom', customRange: august });
    same.rerender({ current: null, range: 'custom', customRange: { ...august } });
    expect(same.result.current).toEqual({ frame: null, held: false });
  });

  it('范围不变、只换了筛选也留着旧帧，直到新结果来', () => {
    const all: Frame = { ...today, label: '全部项目', filter: '' };
    const one: Frame = { ...today, label: '一个项目', filter: 'app' };
    const { result, rerender } = mount({ current: all, range: 'today', filter: '' });
    rerender({ current: null, range: 'today', filter: 'app' });
    expect(result.current).toEqual({ frame: all, held: true });
    rerender({ current: one, range: 'today', filter: 'app' });
    expect(result.current).toEqual({ frame: one, held: false });
  });

  it.each<[string, Omit<Props, 'current'>]>([
    ['加载失败', { range: 'week', failed: true }],
    ['换作用域', { range: 'week', identity: 'cloud' }],
    ['换作用域而范围不变', { range: 'today', identity: 'cloud' }],
    ['范围不变而结果被清空', { range: 'today' }],
  ])('%s时丢掉旧帧，之后再换范围也不会翻出来', (_name, next) => {
    const { result, rerender } = mount({ current: today, range: 'today' });
    rerender({ current: null, ...next });
    expect(result.current).toEqual({ frame: null, held: false });
    rerender({ current: null, range: 'month' });
    expect(result.current).toEqual({ frame: null, held: false });
  });

  it('持有期间换身份立即丢帧', () => {
    const { result, rerender } = mount({ current: today, range: 'today', identity: 'cloud|a' });
    rerender({ current: null, range: 'week', identity: 'cloud|a' });
    expect(result.current.held).toBe(true);
    rerender({ current: null, range: 'week', identity: 'cloud|b' });
    expect(result.current).toEqual({ frame: null, held: false });
  });

  it('同一帧换了身份后按新身份留帧', () => {
    const { result, rerender } = mount({ current: today, range: 'today', identity: 'a' });
    rerender({ current: today, range: 'today', identity: 'b' });
    rerender({ current: null, range: 'week', identity: 'b' });
    expect(result.current).toEqual({ frame: today, held: true });
  });
});
