import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuotaSourceRead } from './useQuotaSourceRead';

const onReadClaude = vi.fn();
const onReadAntigravity = vi.fn();

function renderRead(initialSettingsBusy = false) {
  return renderHook(
    ({ settingsBusy }: { settingsBusy: boolean }) => useQuotaSourceRead({
      settingsBusy,
      onReadClaude,
      onReadAntigravity,
    }),
    { initialProps: { settingsBusy: initialSettingsBusy } },
  );
}

describe('useQuotaSourceRead', () => {
  beforeEach(() => {
    onReadClaude.mockReset();
    onReadAntigravity.mockReset();
  });

  it('读取 Claude 时只记 Claude 的在途标记并转交上层授权', () => {
    const { result } = renderRead();

    act(() => result.current.read('claude'));

    expect(onReadClaude).toHaveBeenCalledTimes(1);
    expect(onReadAntigravity).not.toHaveBeenCalled();
    expect(result.current.active).toBe('claude');
    expect(result.current.busyFor('claude')).toBe(false);
    expect(result.current.busyFor('antigravity')).toBe(false);
  });

  it('上层开始保存后对应的读取按钮才显示忙碌', () => {
    const { result, rerender } = renderRead();

    act(() => result.current.read('antigravity'));
    rerender({ settingsBusy: true });

    expect(result.current.busyFor('antigravity')).toBe(true);
    expect(result.current.busyFor('claude')).toBe(false);
  });

  it('上层保存结束后自动释放读取态', () => {
    const { result, rerender } = renderRead();

    act(() => result.current.read('claude'));
    rerender({ settingsBusy: true });
    expect(result.current.busyFor('claude')).toBe(true);

    rerender({ settingsBusy: false });

    expect(result.current.active).toBeNull();
    expect(result.current.busyFor('claude')).toBe(false);
  });

  it('上层正忙时不重复触发读取', () => {
    const { result } = renderRead(true);

    act(() => result.current.read('claude'));
    act(() => result.current.read('claude'));

    expect(onReadClaude).not.toHaveBeenCalled();
    expect(result.current.active).toBeNull();
  });
});
