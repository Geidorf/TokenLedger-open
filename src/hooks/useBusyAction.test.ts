import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useBusyAction } from './useBusyAction';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

describe('useBusyAction', () => {
  it('执行期间记下动作名，结束后复位并交回任务结果', async () => {
    const { result } = renderHook(() => useBusyAction<'save'>());
    const pending = deferred<number>();
    let returned!: Promise<number | undefined>;
    act(() => { returned = result.current.run('save', () => pending.promise); });
    expect(result.current.busy).toBe('save');
    await act(async () => { pending.resolve(7); await returned; });
    expect(await returned).toBe(7);
    expect(result.current.busy).toBeNull();
  });

  it('忙碌时丢弃第二次调用，同一次渲染里的连点也不例外；结束后可以再执行', async () => {
    const { result } = renderHook(() => useBusyAction<'save'>());
    const pending = deferred<void>();
    const task = vi.fn(() => pending.promise);
    const { run } = result.current;
    act(() => { void run('save', task); void run('save', task); });
    expect(task).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(); await pending.promise; });
    await act(async () => { await run('save', task); });
    expect(task).toHaveBeenCalledTimes(2);
  });

  it('默认把失败留在 error，下一次执行先清空', async () => {
    const { result } = renderHook(() => useBusyAction<'save'>());
    await act(async () => { await result.current.run('save', () => Promise.reject(new Error('磁盘已满'))); });
    expect(result.current.error).toBe('磁盘已满');
    expect(result.current.busy).toBeNull();
    await act(async () => { await result.current.run('save', async () => undefined); });
    expect(result.current.error).toBe('');
  });

  it('传了 onError 时失败只交给最新的回调，并带上动作名', async () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { result, rerender } = renderHook(({ onError }) => useBusyAction<'save' | 'probe'>({ onError }), { initialProps: { onError: first } });
    const pending = deferred<void>();
    let returned!: Promise<void | undefined>;
    act(() => { returned = result.current.run('probe', () => pending.promise); });
    rerender({ onError: latest });
    await act(async () => { pending.reject(new Error('超时')); await returned; });
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith('超时', 'probe');
    expect(result.current.error).toBe('');
    expect(result.current.busy).toBeNull();
  });

  it('run 的身份不随忙碌态变化；卡片不可见时不执行', async () => {
    const { result, rerender } = renderHook(({ isActive }) => useBusyAction<'save'>({ isActive }), { initialProps: { isActive: true } });
    const { run } = result.current;
    await act(async () => { await run('save', async () => undefined); });
    expect(result.current.run).toBe(run);
    rerender({ isActive: false });
    const task = vi.fn(async () => undefined);
    await act(async () => { await result.current.run('save', task); });
    expect(task).not.toHaveBeenCalled();
  });
});
