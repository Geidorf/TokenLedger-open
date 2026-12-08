import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNowTick } from './useNowTick';

const START = Date.parse('2026-10-06T08:00:00Z');

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  setVisibility('visible');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

describe('useNowTick', () => {
  it('挂载即给出当前时间，之后按缺省 60 秒对齐', () => {
    const { result } = renderHook(() => useNowTick());
    expect(result.current).toBe(START);
    act(() => { vi.advanceTimersByTime(59_999); });
    expect(result.current).toBe(START);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(START + 60_000);
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(result.current).toBe(START + 180_000);
  });

  it('间隔可配置：30 秒的调用方按 30 秒走', () => {
    const { result } = renderHook(() => useNowTick(30_000));
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(result.current).toBe(START + 30_000);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toBe(START + 90_000);
  });

  it('页面隐藏时停表，恢复可见立即对齐到当前时间', () => {
    const { result } = renderHook(() => useNowTick());
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toBe(START + 60_000);

    act(() => { setVisibility('hidden'); });
    act(() => { vi.advanceTimersByTime(10 * 60_000); });
    // 后台十分钟没有唤醒任何渲染：值停在停表那一刻。
    expect(result.current).toBe(START + 60_000);

    act(() => { setVisibility('visible'); });
    // 恢复可见不等下一个整分钟，立刻对齐（而不是补 10 次 tick）。
    expect(result.current).toBe(START + 11 * 60_000);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toBe(START + 12 * 60_000);
  });

  it('隐藏状态下挂载不启表，转可见后开始计时', () => {
    setVisibility('hidden');
    const { result } = renderHook(() => useNowTick());
    expect(result.current).toBe(START);
    act(() => { vi.advanceTimersByTime(5 * 60_000); });
    expect(result.current).toBe(START);

    act(() => { setVisibility('visible'); });
    expect(result.current).toBe(START + 5 * 60_000);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toBe(START + 6 * 60_000);
  });

  it('卸载后清表、移除可见性监听，不再更新', () => {
    const clearInterval = vi.spyOn(window, 'clearInterval');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const { result, unmount } = renderHook(() => useNowTick());
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toBe(START + 60_000);
    const before = result.current;

    unmount();
    expect(clearInterval).toHaveBeenCalled();
    expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    act(() => { vi.advanceTimersByTime(10 * 60_000); });
    expect(result.current).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
    clearInterval.mockRestore();
    removeListener.mockRestore();
  });
});
