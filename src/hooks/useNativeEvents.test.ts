import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useNativeEvents } from './useNativeEvents';

afterEach(() => {
  cleanup();
});

describe('useNativeEvents', () => {
  it('挂载后安装，卸载时摘掉监听', async () => {
    const stop = vi.fn();
    const install = vi.fn(async () => stop);
    const { unmount } = renderHook(() => useNativeEvents(install, []));

    await waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    expect(stop).not.toHaveBeenCalled();
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('装载还没完成就卸载时，拿到清理函数立刻调用它', async () => {
    // 这条守卫是这段代码存在的理由：`cleanup` 在 await 之后才拿到，那时组件可能已经卸载。
    let resolveInstall: ((stop: () => void) => void) | undefined;
    const stop = vi.fn();
    const install = vi.fn(() => new Promise<() => void>((resolve) => {
      resolveInstall = resolve;
    }));

    const { unmount } = renderHook(() => useNativeEvents(install, []));
    await waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    unmount();

    // 卸载后才拿到清理函数：必须立刻调用，不能挂在一个已经没了的组件上。
    resolveInstall?.(stop);
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  });

  it('装载失败时静默跳过（非 Tauri 环境没有事件桥）', async () => {
    const install = vi.fn(async () => {
      throw new Error('no bridge');
    });
    expect(() => renderHook(() => useNativeEvents(install, []))).not.toThrow();
    await waitFor(() => expect(install).toHaveBeenCalledTimes(1));
  });

  it('装载失败时把原因交给 onError', async () => {
    const cause = new Error('no bridge');
    const onError = vi.fn();
    renderHook(() => useNativeEvents(async () => { throw cause; }, [], onError));
    await waitFor(() => expect(onError).toHaveBeenCalledWith(cause));
  });

  it('不需要监听时可以不装；isActive 在卸载后为 false', async () => {
    renderHook(() => useNativeEvents(() => undefined, []));

    let isActive = () => false;
    const { unmount } = renderHook(() => useNativeEvents(async (active) => {
      isActive = active;
      return () => {};
    }, []));
    expect(isActive()).toBe(true);
    unmount();
    expect(isActive()).toBe(false);
  });

  it('依赖变化时先摘掉旧监听再装新的', async () => {
    const stops = [vi.fn(), vi.fn()];
    let call = 0;
    const install = vi.fn(async () => stops[call++]);
    const { rerender } = renderHook(
      ({ dep }) => useNativeEvents(install, [dep]),
      { initialProps: { dep: 1 } },
    );

    await waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    rerender({ dep: 2 });
    await waitFor(() => expect(install).toHaveBeenCalledTimes(2));
    expect(stops[0]).toHaveBeenCalledTimes(1);
    expect(stops[1]).not.toHaveBeenCalled();
  });
});
