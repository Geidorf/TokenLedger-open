import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVisiblePoll, useVisibleReconcile } from './useVisiblePoll';

const POLL_MS = 60_000;

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

describe('useVisiblePoll', () => {
  it('可见时按间隔读，隐藏时跳过，回到可见立刻补读并按间隔继续', () => {
    const read = vi.fn();
    renderHook(() => useVisiblePoll(read, { intervalMs: POLL_MS, immediate: true }));

    expect(read).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(2 * POLL_MS); });
    expect(read).toHaveBeenCalledTimes(3);

    act(() => { setVisibility('hidden'); });
    act(() => { vi.advanceTimersByTime(5 * POLL_MS); });
    // 后台五个间隔一次都没读。
    expect(read).toHaveBeenCalledTimes(3);

    act(() => { setVisibility('visible'); });
    // 恢复可见不等下一个间隔，立刻补读一次。
    expect(read).toHaveBeenCalledTimes(4);
    act(() => { vi.advanceTimersByTime(POLL_MS); });
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('immediate 为 false 时挂载不读，第一个间隔才读；enabled 为 false 时连定时器都不装', () => {
    const read = vi.fn();
    const { unmount } = renderHook(() => useVisiblePoll(read, { intervalMs: POLL_MS }));
    expect(read).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(POLL_MS); });
    expect(read).toHaveBeenCalledTimes(1);
    unmount();

    const disabled = vi.fn();
    renderHook(() => useVisiblePoll(disabled, { intervalMs: POLL_MS, enabled: false, immediate: true }));
    expect(disabled).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(3 * POLL_MS); });
    expect(disabled).not.toHaveBeenCalled();
  });

  it('回调身份变化不重建定时器，间隔变化才重新计时', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ read }) => useVisiblePoll(read, { intervalMs: POLL_MS }),
      { initialProps: { read: first } },
    );
    act(() => { vi.advanceTimersByTime(POLL_MS - 20_000); });
    rerender({ read: second });
    act(() => { vi.advanceTimersByTime(20_000); });
    // 定时器没被回调换身份重置：仍然在原定的整分钟触发，且用的是新回调。
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    const { rerender: rerenderMs } = renderHook(
      ({ ms }) => useVisiblePoll(second, { intervalMs: ms }),
      { initialProps: { ms: POLL_MS } },
    );
    act(() => { vi.advanceTimersByTime(POLL_MS - 20_000); });
    rerenderMs({ ms: 10_000 });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('卸载后清掉定时器与可见性监听，不再读', () => {
    const read = vi.fn();
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const { unmount } = renderHook(() => useVisiblePoll(read, { intervalMs: POLL_MS, immediate: true }));
    expect(read).toHaveBeenCalledTimes(1);

    unmount();
    expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(5 * POLL_MS); });
    act(() => { setVisibility('hidden'); });
    act(() => { setVisibility('visible'); });
    expect(read).toHaveBeenCalledTimes(1);
    removeListener.mockRestore();
  });
});

describe('useVisibleReconcile', () => {
  it('没到过期时间就不重读，到了才读一次', () => {
    const reload = vi.fn();
    renderHook(() => useVisibleReconcile(reload, { refreshMs: 5 * 60_000, checkMs: POLL_MS }));

    // 每次检查 60 秒，5 分钟前都不该读。
    act(() => { vi.advanceTimersByTime(4 * POLL_MS); });
    expect(reload).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(POLL_MS); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('crossDay 为 false 时跨本地日不额外重读', () => {
    const reload = vi.fn();
    const start = new Date('2026-11-30T23:59:00');
    vi.setSystemTime(start);
    renderHook(() => useVisibleReconcile(reload, { refreshMs: 60 * 60_000, checkMs: POLL_MS }));

    // 跨过本地午夜，但还没到 refreshMs。
    vi.setSystemTime(new Date('2026-12-01T00:01:00'));
    act(() => { vi.advanceTimersByTime(POLL_MS); });
    expect(reload).not.toHaveBeenCalled();
  });

  it('crossDay 为 true 时跨本地日强制重读一次', () => {
    const reload = vi.fn();
    vi.setSystemTime(new Date('2026-11-30T23:59:00'));
    renderHook(() => useVisibleReconcile(reload, { refreshMs: 60 * 60_000, crossDay: true, checkMs: POLL_MS }));

    vi.setSystemTime(new Date('2026-12-01T00:01:00'));
    act(() => { vi.advanceTimersByTime(POLL_MS); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('隐藏期间不读，回到可见立刻读一次（不看是否过期）', () => {
    const reload = vi.fn();
    renderHook(() => useVisibleReconcile(reload, { refreshMs: 60 * 60_000, checkMs: POLL_MS }));

    setVisibility('hidden');
    act(() => { vi.advanceTimersByTime(10 * POLL_MS); });
    expect(reload).not.toHaveBeenCalled();

    setVisibility('visible');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('enabled 为 false 时连定时器都不装', () => {
    const reload = vi.fn();
    renderHook(() => useVisibleReconcile(reload, { refreshMs: 0, enabled: false, checkMs: POLL_MS }));
    act(() => { vi.advanceTimersByTime(5 * POLL_MS); });
    expect(reload).not.toHaveBeenCalled();
  });
});
