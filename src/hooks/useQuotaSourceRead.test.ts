import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuotaSourceRead } from './useQuotaSourceRead';

const CLAUDE = 'anthropic-claude-consumer';
const ANTIGRAVITY = 'google-antigravity-consumer';
const onRead = vi.fn();

function renderRead(initialSettingsBusy = false) {
  return renderHook(
    ({ settingsBusy }: { settingsBusy: boolean }) => useQuotaSourceRead({
      settingsBusy,
      onRead,
    }),
    { initialProps: { settingsBusy: initialSettingsBusy } },
  );
}

describe('useQuotaSourceRead', () => {
  beforeEach(() => {
    onRead.mockReset();
  });

  it('读取 Claude 时只记 Claude 的在途标记并转交上层授权', () => {
    const { result } = renderRead();

    act(() => result.current.read(CLAUDE));

    expect(onRead.mock.calls).toEqual([[CLAUDE]]);
    expect(result.current.active).toBe(CLAUDE);
    expect(result.current.busyFor(CLAUDE)).toBe(false);
    expect(result.current.busyFor(ANTIGRAVITY)).toBe(false);
  });

  it('上层开始保存后对应的读取按钮才显示忙碌', () => {
    const { result, rerender } = renderRead();

    act(() => result.current.read(ANTIGRAVITY));
    rerender({ settingsBusy: true });

    expect(result.current.busyFor(ANTIGRAVITY)).toBe(true);
    expect(result.current.busyFor(CLAUDE)).toBe(false);
  });

  it('上层保存结束后自动释放读取态', () => {
    const { result, rerender } = renderRead();

    act(() => result.current.read(CLAUDE));
    rerender({ settingsBusy: true });
    expect(result.current.busyFor(CLAUDE)).toBe(true);

    rerender({ settingsBusy: false });

    expect(result.current.active).toBeNull();
    expect(result.current.busyFor(CLAUDE)).toBe(false);
  });

  it('上层正忙时不重复触发读取', () => {
    const { result } = renderRead(true);

    act(() => result.current.read(CLAUDE));
    act(() => result.current.read(CLAUDE));

    expect(onRead).not.toHaveBeenCalled();
    expect(result.current.active).toBeNull();
  });
});
