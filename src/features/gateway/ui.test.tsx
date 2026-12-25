import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { CopyButton, Sheet } from './ui';

function Harness({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>打开</button><button>后台</button>{open && <Sheet title={title} subtitle="说明" icon={null} onClose={() => setOpen(false)}><label>名称<input /></label><button>保存</button></Sheet>}</>;
}

describe('共享 Sheet 键盘与背景隔离', () => {
  it.each(['供应商', 'Agent', '路由'])('%s 初始焦点、Tab 环、Escape 和触发点恢复', (title) => {
    render(<Harness title={title} />);
    const trigger = screen.getByRole('button', { name: '打开' });
    trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: title });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveFocus();
    expect(trigger.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(trigger.parentElement?.inert).toBe(true);
    screen.getByRole('button', { name: '保存' }).focus(); fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: '保存' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull(); expect(trigger).toHaveFocus();
    expect(trigger.parentElement?.inert).not.toBe(true);
  });

  it('遮罩点击关闭，弹层内部点击不关闭', () => {
    render(<Harness title="供应商" />);
    fireEvent.click(screen.getByRole('button', { name: '打开' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(dialog); expect(dialog).toBeInTheDocument();
    fireEvent.click(dialog.parentElement!); expect(screen.queryByRole('dialog')).toBeNull();
  });
});

it('分两步走的 Sheet：往下走和退回去各有方向，刚打开时没有；换步后停在写明的那一处', async () => {
  const sheet = (step: number) => (
    <Sheet title="添加" subtitle="" icon={null} step={step} onClose={() => {}}>
      {step ? <div key="form"><input aria-label="名称" /><input aria-label="key" data-initial-focus /></div> : <button key="pick">OpenAI</button>}
    </Sheet>
  );
  const { rerender } = render(sheet(0));
  const dialog = screen.getByRole('dialog');
  expect(dialog).not.toHaveAttribute('data-turn');
  screen.getByRole('button', { name: 'OpenAI' }).focus();
  rerender(sheet(1));
  expect(dialog).toHaveAttribute('data-turn', 'next');
  await waitFor(() => expect(screen.getByLabelText('key')).toHaveFocus());
  rerender(sheet(0));
  expect(dialog).toHaveAttribute('data-turn', 'back');
});

function NestedHarness() {
  const [confirming, setConfirming] = useState(false);
  return <Sheet title="编辑" subtitle="" icon={null} onClose={() => {}}><button onClick={() => setConfirming(true)}>删除</button>{confirming && <ConfirmDialog title="确认删除" description="确认" onCancel={() => setConfirming(false)} onConfirm={() => setConfirming(false)} />}</Sheet>;
}

it('共享 Sheet 中的现有删除确认可取得焦点，Escape 只关闭顶层确认', async () => {
  render(<NestedHarness />);
  const trigger = screen.getByRole('button', { name: '删除' });
  trigger.focus(); fireEvent.click(trigger);
  const confirm = screen.getByRole('alertdialog', { name: '确认删除' });
  await waitFor(() => expect(within(confirm).getByRole('button', { name: '取消' })).toHaveFocus());
  const sheet = screen.getByRole('dialog', { hidden: true });
  expect(sheet.parentElement?.inert).toBe(true);
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await waitFor(() => expect(screen.getByRole('dialog', { name: '编辑' })).toBeInTheDocument());
  expect(trigger).toHaveFocus();
});

describe('CopyButton', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('复制失败时给出明确反馈，连续点击同状态时重启计时与 aria-live 播报', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(16);
      return 1;
    });

    render(<CopyButton text="http://127.0.0.1:3462/v1" label="复制地址" />);
    const btn = screen.getByRole('button', { name: '复制地址' });

    // 1. 剪贴板写入失败 -> 显示 failed 状态与播报
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });
    expect(btn).toHaveAttribute('data-copy-state', 'failed');
    expect(btn).toHaveAttribute('title', expect.stringContaining('复制失败'));
    expect(screen.getByRole('status')).toHaveTextContent(/复制失败/);

    // 2. 成功复制 -> 进入 copied 状态
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });
    expect(btn).toHaveAttribute('data-copy-state', 'copied');
    expect(screen.getByRole('status')).toHaveTextContent('已复制');

    // 3. 900ms 后再次点击同状态 -> 重启 1200ms 计时，原本 1200ms 到点不会提前回落 idle
    act(() => { vi.advanceTimersByTime(900); });
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });
    act(() => { vi.advanceTimersByTime(500); });
    expect(btn).toHaveAttribute('data-copy-state', 'copied');
    expect(screen.getByRole('status')).toHaveTextContent('已复制');

    // 超过新一轮 1200ms 后正常归位
    act(() => { vi.advanceTimersByTime(800); });
    expect(btn).toHaveAttribute('data-copy-state', 'idle');
  });

  it('连续点击时乱序返回的旧剪贴板 Promise 不覆盖最新一次结果', async () => {
    let rejectFirst!: (reason?: unknown) => void;
    let resolveSecond!: () => void;
    const writeText = vi.fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((_res, rej) => { rejectFirst = rej; }))
      .mockImplementationOnce(() => new Promise<void>((res) => { resolveSecond = res; }));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(<CopyButton text="abc" label="复制" />);
    const btn = screen.getByRole('button', { name: '复制' });

    fireEvent.click(btn);
    fireEvent.click(btn);

    // 第二次先成功
    await act(async () => {
      resolveSecond();
      await Promise.resolve();
    });
    expect(btn).toHaveAttribute('data-copy-state', 'copied');

    // 第一次迟到失败 -> 必须忽略，不覆盖已成功的 copied 状态
    await act(async () => {
      rejectFirst(new Error('late failure'));
      await Promise.resolve();
    });
    expect(btn).toHaveAttribute('data-copy-state', 'copied');
  });
});
