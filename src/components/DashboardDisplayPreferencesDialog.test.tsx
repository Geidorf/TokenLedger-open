import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DashboardDisplayPreferencesDialog } from './DashboardDisplayPreferencesDialog';

describe('DashboardDisplayPreferencesDialog', () => {
  it('disables the final visible module switch and keeps move-button focus after an update', () => {
    const onModuleMove = vi.fn();
    render(<DashboardDisplayPreferencesDialog open modules={[{ id: 'metrics', label: '统计条', visible: true, width: 'full', widths: ['full', 'half'] }]}
      sources={[{ id: 'codex:consumer', label: 'Codex', visible: true }, { id: 'claude:consumer', label: 'Claude', visible: true }]}
      onClose={vi.fn()} onReset={vi.fn()} onModuleVisible={vi.fn()} onModuleMove={onModuleMove} onModuleWidth={vi.fn()}
      onSourceVisible={vi.fn()} onSourceMove={vi.fn()} />);
    expect(screen.getByRole('switch', { name: '至少保留一张卡片可见：统计条' })).toBeDisabled();
    const modulesTab = screen.getByRole('tab', { name: '首页卡片' });
    modulesTab.focus();
    fireEvent.keyDown(modulesTab, { key: 'ArrowRight' });
    const sourcesTab = screen.getByRole('tab', { name: '额度来源' });
    expect(sourcesTab).toHaveFocus();
    expect(sourcesTab).toHaveAttribute('aria-selected', 'true');
    const move = screen.getByRole('button', { name: '下移来源：Codex' });
    move.focus();
    fireEvent.click(move);
    expect(onModuleMove).not.toHaveBeenCalled();
    expect(move).toHaveFocus();
  });

  it('keeps width selects inside the focus trap for Shift+Tab', () => {
    render(<DashboardDisplayPreferencesDialog open
      modules={[{ id: 'metrics', label: '统计条', visible: true, width: 'full', widths: ['full', 'half'] },
        { id: 'trend', label: '趋势', visible: true, width: 'full', widths: ['full', 'half'] }]}
      sources={[]} onClose={vi.fn()} onReset={vi.fn()} onModuleVisible={vi.fn()} onModuleMove={vi.fn()} onModuleWidth={vi.fn()}
      onSourceVisible={vi.fn()} onSourceMove={vi.fn()} />);
    const select = screen.getByRole('combobox', { name: '卡片宽度：趋势' });
    select.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    // 不是第一个可聚焦元素，陷阱不应把焦点绕到末尾的「完成」。
    expect(screen.getByRole('button', { name: '完成' })).not.toHaveFocus();
  });

  it('恢复默认采用行内两步确认并保持完整焦点闭环（进入聚焦取消、Esc/取消归还原按钮、离开收起、异步不抢外部焦点）', async () => {
    let resolveReset!: () => void;
    const onReset = vi.fn(() => new Promise<void>((resolve) => { resolveReset = resolve; }));
    const onClose = vi.fn();
    render(
      <DashboardDisplayPreferencesDialog
        open
        modules={[{ id: 'metrics', label: '统计条', visible: true, width: 'full', widths: ['full', 'half'] }]}
        sources={[]}
        onClose={onClose}
        onReset={onReset}
        onModuleVisible={vi.fn()}
        onModuleMove={vi.fn()}
        onModuleWidth={vi.fn()}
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
        modules={[{ id: 'metrics', label: '统计条', visible: true, width: 'full', widths: ['full', 'half'] }]}
        sources={[]}
        onClose={vi.fn()}
        onReset={vi.fn()}
        onModuleVisible={vi.fn()}
        onModuleMove={vi.fn()}
        onModuleWidth={vi.fn()}
        onSourceVisible={vi.fn()}
        onSourceMove={vi.fn()}
      />,
    );

    // 1. 点击弹窗空白区（标题文字/头部）-> 收起确认态且焦点归还「恢复默认」，绝不掉到 BODY
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    const heading = screen.getByRole('heading', { name: '调整显示' });
    fireEvent.pointerDown(heading);
    fireEvent.mouseDown(heading);
    expect(screen.queryByRole('button', { name: '确认恢复默认' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '恢复默认' })).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);

    // 2. 点击禁用控件（唯一卡片的禁用开关）-> 同样收起确认态且焦点归还「恢复默认」，绝不掉到 BODY
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    const disabledSwitch = screen.getByRole('switch', { name: '至少保留一张卡片可见：统计条' });
    expect(disabledSwitch).toBeDisabled();
    fireEvent.pointerDown(disabledSwitch);
    fireEvent.mouseDown(disabledSwitch);
    expect(screen.queryByRole('button', { name: '确认恢复默认' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '恢复默认' })).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);

    // 3. 若焦点意外落在弹窗外（如 BODY），正向 Tab 立即收口回弹窗首控件
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('button', { name: '关闭调整显示' })).toHaveFocus();
  });
});
