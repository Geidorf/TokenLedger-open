import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { stubWebAnimations } from '../../../tests/webAnimations';
import { DashboardLayoutGrid } from './DashboardLayoutGrid';
import { moveCardTo, type DashboardCardId, type DashboardLayoutCard } from '../../utils/dashboardLayout';

const START: DashboardLayoutCard[] = [
  { id: 'metrics', visible: true, width: 'full' },
  { id: 'trend', visible: true, width: 'full' },
  { id: 'heatmap', visible: true, width: 'full' },
  { id: 'tools', visible: false, width: 'full' },
];

function Harness({ editing = true, onWidth = vi.fn(), start = START, onEdit }: {
  editing?: boolean; onWidth?: (id: DashboardCardId, width: string) => void; start?: DashboardLayoutCard[]; onEdit?: () => void;
}) {
  const [cards, setCards] = useState(start);
  return <DashboardLayoutGrid
    cards={cards}
    editing={editing}
    renderCard={id => id === 'heatmap' ? null : <div data-testid={`card-${id}`}>{id}</div>}
    emptyNote={() => '当前范围不显示'}
    onMove={(id, index) => setCards(current => moveCardTo(current, id, index))}
    onVisible={(id, visible) => setCards(current => current.map(item => item.id === id ? { ...item, visible } : item))}
    onWidth={onWidth}
    onEdit={onEdit}
  />;
}

const order = () => Array.from(document.querySelectorAll<HTMLElement>('[data-layout-card]')).map(element => element.dataset.layoutCard);

describe('DashboardLayoutGrid', () => {
  it.each([true, false])('不为已隐藏卡片构建内容（编辑模式：%s）', editing => {
    const renderCard = vi.fn((id: DashboardCardId) => <div>{id}</div>);
    render(<DashboardLayoutGrid cards={START} editing={editing} renderCard={renderCard}
      emptyNote={() => ''} onMove={vi.fn()} onVisible={vi.fn()} onWidth={vi.fn()} />);
    expect(renderCard).not.toHaveBeenCalledWith('tools');
    expect(renderCard).toHaveBeenCalledWith('trend');
  });

  it('图表内部更新不重查所有卡片，直接内容卸下时仍正确折叠', async () => {
    const view = render(<Harness editing={false} />);
    const trend = screen.getByTestId('card-trend');
    const card = trend.closest('[data-layout-card]')!;
    const grid = card.parentElement!;
    const scan = vi.spyOn(grid, 'querySelectorAll');
    const mark = vi.spyOn(card, 'toggleAttribute');
    await act(async () => { trend.append(document.createElement('canvas')); });
    expect(scan).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
    await act(async () => { trend.remove(); });
    expect(card).toHaveAttribute('data-empty');
    view.unmount();
  });

  it('拖动中切走不截获后续页面的 Escape', () => {
    const view = render(<Harness />);
    const handle = screen.getByRole('button', { name: /移动卡片：趋势/ });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 7 });
    expect(handle.closest('[data-layout-card]')).toHaveAttribute('data-dragging');
    view.unmount();
    expect(fireEvent.keyDown(window, { key: 'Escape' })).toBe(true);
  });

  it('shows only visible cards with content when not editing', () => {
    render(<Harness editing={false} />);
    expect(order()).toEqual(['metrics', 'trend']);
    expect(screen.queryByRole('button', { name: /移动卡片/ })).not.toBeInTheDocument();
  });

  it('moves a card with the keyboard, keeps focus on its handle, and announces the position', () => {
    render(<Harness />);
    expect(order()).toEqual(['metrics', 'trend', 'heatmap', 'tools']);
    const handle = screen.getByRole('button', { name: '移动卡片：趋势，第 2 张，共 4 张' });
    handle.focus();
    fireEvent.keyDown(handle, { key: ' ' });
    expect(handle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('已拿起趋势');
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(order()).toEqual(['trend', 'metrics', 'heatmap', 'tools']);
    expect(screen.getByRole('button', { name: /移动卡片：趋势/ })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('趋势：第 1 张，共 4 张');
    fireEvent.keyDown(screen.getByRole('button', { name: /移动卡片：趋势/ }), { key: 'End' });
    expect(order()).toEqual(['metrics', 'heatmap', 'tools', 'trend']);
    fireEvent.keyDown(screen.getByRole('button', { name: /移动卡片：趋势/ }), { key: 'Enter' });
    expect(screen.getByRole('button', { name: /移动卡片：趋势/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('status')).toHaveTextContent('已放下趋势');
  });

  it('Escape puts a grabbed card back where it started', () => {
    render(<Harness />);
    const handle = screen.getByRole('button', { name: /移动卡片：统计条/ });
    handle.focus();
    fireEvent.keyDown(handle, { key: 'Enter' });
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('button', { name: /移动卡片：统计条/ }), { key: 'ArrowDown' });
    expect(order()).toEqual(['trend', 'heatmap', 'metrics', 'tools']);
    fireEvent.keyDown(screen.getByRole('button', { name: /移动卡片：统计条/ }), { key: 'Escape' });
    expect(order()).toEqual(['metrics', 'trend', 'heatmap', 'tools']);
    expect(screen.getByRole('status')).toHaveTextContent('已取消移动');
  });

  it('arrow keys do nothing until the card is picked up', () => {
    render(<Harness />);
    const handle = screen.getByRole('button', { name: /移动卡片：趋势/ });
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(order()).toEqual(['metrics', 'trend', 'heatmap', 'tools']);
  });

  it('edits width and visibility, shows hidden and empty cards as notes, and protects the last visible card', () => {
    const onWidth = vi.fn();
    render(<Harness onWidth={onWidth} />);
    fireEvent.click(within(screen.getByRole('group', { name: '趋势宽度' })).getByRole('button', { name: '半宽' }));
    expect(onWidth).toHaveBeenCalledWith('trend', 'half');
    // 统计条只有全宽，不显示宽度切换。
    expect(screen.queryByRole('group', { name: '统计条宽度' })).not.toBeInTheDocument();
    expect(screen.getByText('当前范围不显示')).toBeInTheDocument();
    expect(screen.getByText('已隐藏')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '显示卡片：Agent 用量' }));
    expect(screen.getByTestId('card-tools')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '隐藏卡片：趋势' }));
    fireEvent.click(screen.getByRole('button', { name: '隐藏卡片：热力图' }));
    fireEvent.click(screen.getByRole('button', { name: '隐藏卡片：Agent 用量' }));
    expect(screen.getByRole('button', { name: '至少保留一张卡片：统计条' })).toBeDisabled();
    // 编辑时卡片内容不可交互，Tab 只经过工具条。
    expect(screen.getByTestId('card-metrics').parentElement).toHaveAttribute('inert');
  });

  it('counts only cards with content when protecting the last one, and offers editing when nothing renders', () => {
    const onEdit = vi.fn();
    const onlyEmpty: DashboardLayoutCard[] = [
      { id: 'metrics', visible: false, width: 'full' },
      { id: 'heatmap', visible: true, width: 'full' },
      { id: 'trend', visible: true, width: 'full' },
    ];
    const { unmount } = render(<Harness start={onlyEmpty} />);
    // 热力图当前没有内容，趋势是唯一有内容的卡片：不能隐藏；热力图可以隐藏。
    expect(screen.getByRole('button', { name: '至少保留一张卡片：趋势' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '隐藏卡片：热力图' })).toBeEnabled();
    unmount();
    render(<Harness editing={false} start={[{ id: 'heatmap', visible: true, width: 'full' }, { id: 'trend', visible: false, width: 'full' }]} onEdit={onEdit} />);
    const empty = screen.getByRole('region', { name: '当前布局没有可显示的卡片' });
    fireEvent.click(within(empty).getByRole('button', { name: '编辑布局' }));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it('marks a card empty while its component renders nothing and clears it once content arrives', async () => {
    let show: (() => void) | undefined;
    function Late() {
      const [ready, setReady] = useState(false);
      show = () => setReady(true);
      return ready ? <p>loaded</p> : null;
    }
    render(<DashboardLayoutGrid
      cards={[{ id: 'budget', visible: true, width: 'full' }]}
      editing={false}
      renderCard={() => <Late />}
      emptyNote={() => ''}
      onMove={vi.fn()} onVisible={vi.fn()} onWidth={vi.fn()}
    />);
    const card = document.querySelector('[data-layout-card="budget"]')!;
    expect(card).toHaveAttribute('data-empty');
    await act(async () => { show!(); });
    expect(card).not.toHaveAttribute('data-empty');
  });

  it('重排后卡片从原处滑到新位置，没滑完又挪一次时接着眼前的位置走', () => {
    const animations = stubWebAnimations();
    animations.install();
    const tops = new Map<string, number>([['metrics', 0], ['trend', 120], ['heatmap', 240], ['tools', 360]]);
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function place(this: Element) {
      const id = this.closest<HTMLElement>('[data-layout-card]')?.dataset.layoutCard;
      const top = id ? tops.get(id)! : 0;
      return { left: 0, top, right: 400, bottom: top + 100, width: 400, height: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    // 位置在提交时读两次：先是改动前的，再是排好之后的。
    const reorder = (key: string, after: Record<string, number>) => {
      const grid = document.querySelector('.dashboard-layout-grid')!;
      const observer = vi.spyOn(grid, 'insertBefore').mockImplementation(function insert(this: Node, node: Node, child: Node | null) {
        for (const [id, top] of Object.entries(after)) tops.set(id, top);
        return Node.prototype.insertBefore.call(this, node, child) as never;
      });
      fireEvent.keyDown(screen.getByRole('button', { name: /移动卡片：趋势/ }), { key });
      observer.mockRestore();
    };
    const moves = () => Object.fromEntries(animations.live().map(({ target, frames }) => [(target as HTMLElement).dataset.layoutCard, frames[0].transform]));

    try {
      render(<Harness />);
      const handle = screen.getByRole('button', { name: /移动卡片：趋势/ });
      handle.focus();
      fireEvent.keyDown(handle, { key: ' ' });
      reorder('ArrowUp', { trend: 0, metrics: 120 });
      expect(moves()).toEqual({ trend: 'translate(0px, 120px)', metrics: 'translate(0px, -120px)' });

      // 滑到一半：眼前的位置就是下一次的起点。
      tops.set('trend', 40);
      tops.set('metrics', 80);
      reorder('ArrowDown', { trend: 120, metrics: 0 });
      expect(moves()).toEqual({ trend: 'translate(0px, -80px)', metrics: 'translate(0px, 80px)' });
      expect(document.querySelector<HTMLElement>('[data-layout-card="trend"]')!.style.transform).toBe('');
    } finally {
      rect.mockRestore();
      animations.restore();
    }
  });

  it('换了时间段，有的卡片高矮变了，后面的从原处滑到新位置；同一段里的更新不动', () => {
    const animations = stubWebAnimations();
    animations.install();
    // 趋势卡画「今日」时高 300、画「本周」时高 180，热力图排在它后面。
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function place(this: HTMLElement) {
      const trend = document.querySelector('[data-layout-card="trend"]')?.textContent?.includes('本周') ? 180 : 300;
      const id = this.closest<HTMLElement>('[data-layout-card]')?.dataset.layoutCard;
      const top = id === 'heatmap' ? trend : 0;
      const height = id === 'trend' ? trend : 100;
      return { left: 0, top, right: 400, bottom: top + height, width: 400, height } as DOMRect;
    });
    const page = (period: string, note = '') => (
      <DashboardLayoutGrid cards={START} editing={false} period={period} renderCard={id => <div>{id} {period}{note}</div>}
        emptyNote={() => ''} onMove={vi.fn()} onVisible={vi.fn()} onWidth={vi.fn()} />
    );
    try {
      const view = render(page('今日'));
      view.rerender(page('今日', ' 刷新过'));
      expect(animations.all()).toHaveLength(0);
      view.rerender(page('本周'));
      const moved = animations.live().map(({ target, frames }) => [(target as HTMLElement).dataset.layoutCard, frames[0].transform]);
      expect(moved).toEqual([['heatmap', 'translate(0px, 120px)']]);
    } finally {
      rects.mockRestore();
      animations.restore();
    }
  });

  it('严格按 pointerId 隔离拖拽，且退出编辑后其他或原指针抬起绝不提交旧拖拽', () => {
    const onMove = vi.fn();
    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    const rectById = new Map<string, number>([
      ['metrics', 0],
      ['trend', 120],
      ['heatmap', 240],
      ['tools', 360],
    ]);
    HTMLElement.prototype.getBoundingClientRect = function mockRect(this: HTMLElement) {
      const id = this.dataset?.layoutCard;
      const top = id ? (rectById.get(id) ?? 0) : 0;
      return { left: 0, top, right: 400, bottom: top + 100, width: 400, height: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    };

    try {
      const { rerender } = render(
        <DashboardLayoutGrid
          cards={START}
          editing
          renderCard={id => <div data-testid={`card-${id}`}>{id}</div>}
          emptyNote={() => ''}
          onMove={onMove}
          onVisible={vi.fn()}
          onWidth={vi.fn()}
        />,
      );
      const metricsHandle = screen.getByRole('button', { name: /移动卡片：统计条/ });

      // 指针 1 起拖并移到 trend 下半部
      fireEvent.pointerDown(metricsHandle, { button: 0, pointerId: 1, clientX: 20, clientY: 20 });
      const move1 = new Event('pointermove', { bubbles: true });
      Object.defineProperties(move1, {
        pointerId: { value: 1 },
        clientX: { value: 20 },
        clientY: { value: 200 },
      });
      act(() => { window.dispatchEvent(move1); });

      // 非起拖指针 2 抬起 -> 必须忽略，不提交也不结束指针 1
      const up2WhileEditing = new Event('pointerup', { bubbles: true });
      Object.defineProperty(up2WhileEditing, 'pointerId', { value: 2 });
      act(() => { window.dispatchEvent(up2WhileEditing); });
      expect(onMove).not.toHaveBeenCalled();

      // 切 editing=false 结束编辑 -> 拖拽会话被清理，随后指针 1 或指针 2 抬起都绝不触发 onMove
      rerender(
        <DashboardLayoutGrid
          cards={START}
          editing={false}
          renderCard={id => <div data-testid={`card-${id}`}>{id}</div>}
          emptyNote={() => ''}
          onMove={onMove}
          onVisible={vi.fn()}
          onWidth={vi.fn()}
        />,
      );
      for (const pid of [2, 1]) {
        const up = new Event('pointerup', { bubbles: true });
        Object.defineProperty(up, 'pointerId', { value: pid });
        act(() => { window.dispatchEvent(up); });
      }
      expect(onMove).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetRect;
    }
  });
});
