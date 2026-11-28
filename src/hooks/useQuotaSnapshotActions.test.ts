import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useQuotaSnapshotActions } from './useQuotaSnapshotActions';

function triggerButton() {
  const button = document.createElement('button');
  button.textContent = '删除 Codex 云端快照';
  document.body.appendChild(button);
  return button;
}

describe('useQuotaSnapshotActions', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('单个来源删除期间只锁该来源，结束后释放', async () => {
    let settle!: (value: boolean) => void;
    const onDeleteQuotaProvider = vi.fn(() => new Promise<boolean>((resolve) => {
      settle = resolve;
    }));
    const { result } = renderHook(() => useQuotaSnapshotActions({
      settingsBusy: false,
      onDeleteQuotaProvider,
      onClearQuotaSnapshots: vi.fn(),
    }));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.runDelete('openai-codex-local', 'consumer-subscription', triggerButton());
    });

    expect(onDeleteQuotaProvider).toHaveBeenCalledWith('openai-codex-local', 'consumer-subscription');
    expect(result.current.busy).toBe(true);
    expect(result.current.providerBusy('openai-codex-local')).toBe(true);
    expect(result.current.providerBusy('anthropic-claude-consumer')).toBe(false);
    expect(result.current.allBusy).toBe(false);

    await act(async () => {
      settle(true);
      await pending;
    });

    expect(result.current.busy).toBe(false);
    expect(result.current.providerBusy('openai-codex-local')).toBe(false);
  });

  it('动作在途时重复点击被忽略', async () => {
    let settle!: () => void;
    const onDeleteQuotaProvider = vi.fn(() => new Promise<boolean>((resolve) => {
      settle = () => resolve(true);
    }));
    const { result } = renderHook(() => useQuotaSnapshotActions({
      settingsBusy: false,
      onDeleteQuotaProvider,
      onClearQuotaSnapshots: vi.fn(),
    }));
    const trigger = triggerButton();

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.runDelete('openai-codex-local', 'consumer-subscription', trigger);
    });
    act(() => {
      void result.current.runDelete('openai-codex-local', 'consumer-subscription', trigger);
    });

    expect(onDeleteQuotaProvider).toHaveBeenCalledTimes(1);

    await act(async () => {
      settle();
      await pending;
    });
    expect(result.current.busy).toBe(false);
  });

  it('全清期间给出全部来源的忙碌态', async () => {
    let settle!: () => void;
    const onClearQuotaSnapshots = vi.fn(() => new Promise<boolean>((resolve) => {
      settle = () => resolve(true);
    }));
    const { result } = renderHook(() => useQuotaSnapshotActions({
      settingsBusy: false,
      onDeleteQuotaProvider: vi.fn(),
      onClearQuotaSnapshots,
    }));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.runClear(triggerButton());
    });

    expect(result.current.allBusy).toBe(true);
    expect(result.current.busy).toBe(true);
    expect(result.current.providerBusy('openai-codex-local')).toBe(false);

    await act(async () => {
      settle();
      await pending;
    });
    expect(result.current.allBusy).toBe(false);
  });

  it('上层正在保存设置时不发起删除', () => {
    const onDeleteQuotaProvider = vi.fn();
    const { result } = renderHook(() => useQuotaSnapshotActions({
      settingsBusy: true,
      onDeleteQuotaProvider,
      onClearQuotaSnapshots: vi.fn(),
    }));

    act(() => {
      void result.current.runDelete('openai-codex-local', 'consumer-subscription', triggerButton());
    });

    expect(onDeleteQuotaProvider).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(false);
  });

  it('删除抛错也释放动作锁，错误提示交给上层', async () => {
    const onDeleteQuotaProvider = vi.fn(async () => {
      throw new Error('删除失败');
    });
    const { result } = renderHook(() => useQuotaSnapshotActions({
      settingsBusy: false,
      onDeleteQuotaProvider,
      onClearQuotaSnapshots: vi.fn(),
    }));

    await act(async () => {
      await result.current.runDelete('openai-codex-local', 'consumer-subscription', triggerButton());
    });

    expect(result.current.busy).toBe(false);
    expect(result.current.providerBusy('openai-codex-local')).toBe(false);
  });

  it('结束后把键盘焦点还给原触发按钮', async () => {
    let settle!: () => void;
    const onDeleteQuotaProvider = vi.fn(() => new Promise<boolean>((resolve) => {
      settle = () => resolve(true);
    }));
    const { result } = renderHook(() => useQuotaSnapshotActions({
      settingsBusy: false,
      onDeleteQuotaProvider,
      onClearQuotaSnapshots: vi.fn(),
    }));
    const trigger = triggerButton();
    trigger.focus();
    expect(trigger).toHaveFocus();

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.runDelete('openai-codex-local', 'consumer-subscription', trigger);
    });
    act(() => trigger.blur());
    expect(trigger).not.toHaveFocus();

    await act(async () => {
      settle();
      await pending;
    });

    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
