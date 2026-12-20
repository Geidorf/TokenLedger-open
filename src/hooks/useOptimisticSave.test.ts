import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useOptimisticSave } from './useOptimisticSave';

interface Value {
  notify: boolean;
}

/** 一个最小的「设置状态」，模拟被三处设置页共享的 saving / error。 */
function harness(run: (next: Value) => Promise<unknown>) {
  let settings: Value = { notify: false };
  let saving = false;
  let error = '';
  const setSettings = vi.fn((next: Value) => { settings = next; });
  const setSaving = vi.fn((next: boolean) => { saving = next; });
  const setError = vi.fn((next: string) => { error = next; });

  const { result } = renderHook(() => useOptimisticSave<Value>({
    settings,
    setSettings,
    setSaving,
    setError,
    run,
    parse: (response) => response as Value,
    failureMessage: '保存失败',
    context: 'test-settings',
  }));

  return {
    save: () => result.current,
    state: () => ({ settings, saving, error }),
    setSettings,
    setSaving,
    setError,
  };
}

describe('useOptimisticSave', () => {
  it('先写本地，再用响应覆盖', async () => {
    const h = harness(async (next) => ({ notify: !next.notify }));
    await act(async () => { await h.save()({ notify: true }); });

    // 第一次写入是乐观值，第二次写入是响应解析出来的值。
    expect(h.setSettings.mock.calls).toEqual([[{ notify: true }], [{ notify: false }]]);
    expect(h.state().saving).toBe(false);
    expect(h.state().error).toBe('');
  });

  it('被更晚的一次保存顶掉时，旧响应不覆盖、也不收尾', async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    const run = vi.fn((next: Value) => {
      if (next.notify) {
        return new Promise<unknown>((resolve) => { resolveFirst = resolve; });
      }
      return Promise.resolve({ notify: false });
    });
    const h = harness(run);
    const save = h.save();

    let first: Promise<boolean> | undefined;
    await act(async () => { first = save({ notify: true }); });
    // 第二次保存开始（世代前进），然后把第一次的响应放出来。
    await act(async () => { await save({ notify: false }); });
    const writesBefore = h.setSettings.mock.calls.length;
    await act(async () => { resolveFirst?.({ notify: true }); await first; });

    // 旧响应被丢弃：调用次数没增加。
    expect(h.setSettings.mock.calls.length).toBe(writesBefore);
    expect(await first).toBe(true);
  });

  it('失败时回滚旧值并报错', async () => {
    const h = harness(async () => { throw new Error('boom'); });
    const ok = await act(async () => h.save()({ notify: true }));

    expect(ok).toBe(false);
    expect(h.setSettings.mock.calls).toEqual([[{ notify: true }], [{ notify: false }]]);
    expect(h.setError).toHaveBeenLastCalledWith('保存失败');
    expect(h.state().saving).toBe(false);
  });
});
