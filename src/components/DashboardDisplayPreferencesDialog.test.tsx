import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DashboardDisplayPreferencesDialog } from './DashboardDisplayPreferencesDialog';

describe('DashboardDisplayPreferencesDialog', () => {
  it('只列额度来源：最后一个可见来源的开关禁用，移动后焦点留在按钮上；没有卡片分类', () => {
    const onSourceMove = vi.fn();
    const onSourceVisible = vi.fn();
    render(<DashboardDisplayPreferencesDialog open
      sources={[{ id: 'codex:consumer', label: 'Codex', visible: true }, { id: 'claude:consumer', label: 'Claude', visible: false }]}
      onClose={vi.fn()} onReset={vi.fn()} onSourceVisible={onSourceVisible} onSourceMove={onSourceMove} />);
    expect(screen.getByRole('dialog', { name: '额度来源显示' })).toBeInTheDocument();
    // 卡片的显示、宽度与顺序只在「编辑布局」里（评审 I6）。
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '至少保留一个来源可见：Codex' })).toBeDisabled();
    const hidden = screen.getByRole('switch', { name: '显示来源：Claude' });
    expect(hidden).not.toBeChecked();
    fireEvent.click(hidden);
    expect(onSourceVisible).toHaveBeenCalledWith('claude:consumer', true);
    const move = screen.getByRole('button', { name: '下移来源：Codex' });
    move.focus();
    fireEvent.click(move);
    expect(onSourceMove).toHaveBeenCalledWith('codex:consumer', 1);
    expect(move).toHaveFocus();
  });

  it('没有额度来源时写明原因', () => {
    render(<DashboardDisplayPreferencesDialog open sources={[]} onClose={vi.fn()} onReset={vi.fn()} onSourceVisible={vi.fn()} onSourceMove={vi.fn()} />);
    expect(screen.getByText('暂无额度来源；新来源会默认显示在列表末尾。')).toBeInTheDocument();
  });

  it('恢复默认采用行内两步确认并保持完整焦点闭环（进入聚焦取消、Esc/取消归还原按钮、离开收起、异步不抢外部焦点）', async () => {
    let resolveReset!: () => void;
    const onReset = vi.fn(() => new Promise<void>((resolve) => { resolveReset = resolve; }));
    const onClose = vi.fn();
    render(
      <DashboardDisplayPreferencesDialog
        open
        sources={[]}
        onClose={onClose}
        onReset={onReset}
        onSourceVisible={vi.fn()}
        onSourceMove={vi.fn()}
      />,
    );

    // 1. 点击恢复默认 -> 进入确认态并聚焦「取消」，尚未触发 onReset
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    expect(onReset).not.toHaveBeenCalled();
    const cancelBtn = screen.getByRole('button', { name: '取消' });
    expect(cancelBtn).toHaveFocus();

    // 2. 按 Escape 只收起确认态并归还焦点给「恢复默认」，不关闭整个弹窗
    fireEvent.keyDown(cancelBtn, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '恢复默认' })).toHaveFocus();

    // 3. 再次进入确认态并点击「取消」-> 归还焦点给「恢复默认」
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('button', { name: '恢复默认' })).toHaveFocus();

    // 4. 焦点离开确认组（例如切到「完成」）-> 自动收起待确认态且不抢走新焦点
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    const doneBtn = screen.getByRole('button', { name: '完成' });
    act(() => { doneBtn.focus(); });
    expect(screen.queryByRole('button', { name: '确认恢复默认' })).not.toBeInTheDocument();
    expect(doneBtn).toHaveFocus();

    // 5. 异步恢复期间若用户已移焦到外部控件，完成后不得抢走外部焦点
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    fireEvent.click(screen.getByRole('button', { name: '确认恢复默认' }));
    expect(onReset).toHaveBeenCalledOnce();
    // 恢复进行中两个按钮都禁用、焦点在组外：Escape 不收起确认，也不关闭弹窗。
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '恢复中…' })).toBeDisabled();
    act(() => { doneBtn.focus(); });
    await act(async () => { resolveReset(); });
    expect(doneBtn).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('确认态点击弹窗空白区或禁用控件后焦点仍留在弹窗内（绝不掉到 BODY），且 Tab 焦点陷阱正常收口', () => {
    render(
      <DashboardDisplayPreferencesDialog
        open
        sources={[{ id: 'codex:consumer', label: 'Codex', visible: true }]}
        onClose={vi.fn()}
        onReset={vi.fn()}
        onSourceVisible={vi.fn()}
        onSourceMove={vi.fn()}
      />,
    );

    // 1. 点击弹窗空白区（标题文字/头部）-> 收起确认态且焦点归还「恢复默认」，绝不掉到 BODY
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    const heading = screen.getByRole('heading', { name: '额度来源显示' });
    fireEvent.pointerDown(heading);
    fireEvent.mouseDown(heading);
    expect(screen.queryByRole('button', { name: '确认恢复默认' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '恢复默认' })).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);

    // 2. 点击禁用控件（唯一来源的禁用开关）-> 同样收起确认态且焦点归还「恢复默认」，绝不掉到 BODY
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    const disabledSwitch = screen.getByRole('switch', { name: '至少保留一个来源可见：Codex' });
    expect(disabledSwitch).toBeDisabled();
    fireEvent.pointerDown(disabledSwitch);
    fireEvent.mouseDown(disabledSwitch);
    expect(screen.queryByRole('button', { name: '确认恢复默认' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '恢复默认' })).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);

    // 3. 若焦点意外落在弹窗外（如 BODY），正向 Tab 立即收口回弹窗首控件
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('button', { name: '关闭额度来源显示' })).toHaveFocus();
  });
});
