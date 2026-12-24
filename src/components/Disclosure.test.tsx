import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Disclosure, DisclosureDetails, DisclosureRow } from './Disclosure';

interface PlayedAnimation {
  target: Element;
  frames: Keyframe[];
  cancelled: boolean;
  progress: number;
  onfinish: (() => void) | null;
}

/** jsdom 没有 Web Animations、`inert` 与布局；这里补上最小的一套，时间由用例推进。 */
let played: PlayedAnimation[] = [];
let boxes = new Map<Element, { top: number; height: number }>();
const animatePrototype = Element.prototype as { animate?: unknown };
const inertPrototype = HTMLElement.prototype as { inert?: unknown };

function withAnimations() {
  document.documentElement.style.setProperty('--motion-pop', '150ms');
  document.documentElement.style.setProperty('--ease-out-quart', 'ease-out');
  Object.defineProperty(inertPrototype, 'inert', {
    configurable: true,
    get(this: HTMLElement) { return this.hasAttribute('inert'); },
    set(this: HTMLElement, value: boolean) { this.toggleAttribute('inert', value); },
  });
  animatePrototype.animate = function animate(this: Element, frames: Keyframe[]) {
    const entry: PlayedAnimation = { target: this, frames, cancelled: false, progress: 0, onfinish: null };
    played.push(entry);
    return Object.assign(entry, {
      cancel: () => { entry.cancelled = true; },
      effect: { getComputedTiming: () => ({ progress: entry.progress }) },
    });
  };
}

const boxOf = (element: Element) => boxes.get(element) ?? { top: 100, height: 200 };
const live = () => played.filter((animation) => !animation.cancelled);
const finish = () => act(() => { live().forEach((animation) => animation.onfinish?.()); });
const heights = (animation: PlayedAnimation) => animation.frames.map((frame) => frame.height);

beforeEach(() => {
  played = [];
  boxes = new Map();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    const { top, height } = boxOf(this);
    return { x: 0, y: top, left: 0, right: 0, width: 0, top, height, bottom: top + height, toJSON: () => ({}) };
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function offset(this: HTMLElement) { return boxOf(this).height; });
});

afterEach(() => {
  delete animatePrototype.animate;
  delete inertPrototype.inert;
  document.documentElement.removeAttribute('style');
  vi.restoreAllMocks();
});

describe('Disclosure', () => {
  it('没有动画能力时直接到终态，收着的内容不在文档里', () => {
    const view = render(<Disclosure open={false}>内容</Disclosure>);
    expect(screen.queryByText('内容')).toBeNull();
    view.rerender(<Disclosure open>内容</Disclosure>);
    expect(screen.getByText('内容')).toBeVisible();
    view.rerender(<Disclosure open={false}>内容</Disclosure>);
    expect(screen.queryByText('内容')).toBeNull();
  });

  it('收起途中内容停在最后的样子、不能再被操作，播完才移除', () => {
    withAnimations();
    const view = render(<Disclosure open>读取失败</Disclosure>);
    expect(played).toHaveLength(0);

    view.rerender(<Disclosure open={false}>{null}</Disclosure>);
    const region = screen.getByText('读取失败');
    expect(region).toHaveAttribute('inert');
    expect(heights(live()[0])).toEqual(['200px', '0px']);

    finish();
    expect(screen.queryByText('读取失败')).toBeNull();
  });

  it('中途反向从当前高度继续，播完恢复成普通区块', () => {
    withAnimations();
    const view = render(<Disclosure open={false}>内容</Disclosure>);
    view.rerender(<Disclosure open>内容</Disclosure>);
    const region = screen.getByText('内容');
    expect(heights(live()[0])).toEqual(['0px', '200px']);

    // 收到一半：第一次读到的是途中的高度，取消动画之后才是完整高度。
    boxes.set(region, { top: 100, height: 80 });
    const running = live()[0] as PlayedAnimation & { cancel: () => void };
    const cancel = running.cancel;
    running.cancel = () => { cancel(); boxes.set(region, { top: 100, height: 200 }); };
    view.rerender(<Disclosure open={false}>内容</Disclosure>);
    expect(running.cancelled).toBe(true);
    expect(heights(live()[0])).toEqual(['80px', '0px']);

    view.rerender(<Disclosure open>内容</Disclosure>);
    expect(region).not.toHaveAttribute('inert');
    finish();
    expect(live()).toHaveLength(0);
    expect(region.dataset.moving).toBeUndefined();
  });

  it('比屏幕长的内容只走看得见的那一截', () => {
    withAnimations();
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 300, height: 9000 } as DOMRect);
    const view = render(<Disclosure open={false}>很长</Disclosure>);
    view.rerender(<Disclosure open>很长</Disclosure>);
    expect(heights(live()[0])).toEqual(['0px', `${window.innerHeight - 300}px`]);
  });

  it('只有写了 appear 的，挂载时就开着也播一次', () => {
    withAnimations();
    render(<><Disclosure open>原有</Disclosure><Disclosure open appear>新来</Disclosure></>);
    expect(live().map((animation) => animation.target.textContent)).toEqual(['新来']);
  });

  it('收着时不计算内容', () => {
    const content = vi.fn(() => '现算');
    const view = render(<Disclosure open={false}>{content}</Disclosure>);
    expect(content).not.toHaveBeenCalled();
    view.rerender(<Disclosure open>{content}</Disclosure>);
    expect(screen.getByText('现算')).toBeInTheDocument();
  });
});

describe('DisclosureDetails', () => {
  it('仍是原生 details：收起播完才关上', () => {
    withAnimations();
    const onToggle = vi.fn();
    const { container } = render(<DisclosureDetails summary={(open) => (open ? '收起' : '展开')} onToggle={onToggle}>细节</DisclosureDetails>);
    const details = container.querySelector('details')!;
    const summary = container.querySelector('summary')!;
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(summary).toHaveTextContent('收起');
    finish();

    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(details.dataset.open).toBeUndefined();
    finish();
    expect(details.open).toBe(false);
    expect(onToggle.mock.calls).toEqual([[true], [false]]);
  });
});

describe('DisclosureRow', () => {
  const table = (open: string | null) => (
    <div className="tl-drawer-frame">
      <table>
        <tbody>
          {['甲', '乙', '丙'].map((name) => [
            <tr key={name}><td>{name}</td></tr>,
            <DisclosureRow key={`${name}-detail`} open={open === name} colSpan={1}>{() => `${name}的详情`}</DisclosureRow>,
          ])}
        </tbody>
      </table>
    </div>
  );
  const settle = () => act(async () => { await Promise.resolve(); });

  it('没有动画能力时直接插入、移除这一行', () => {
    const view = render(table('甲'));
    expect(screen.getByText('甲的详情')).toBeInTheDocument();
    view.rerender(table(null));
    expect(screen.queryByText('甲的详情')).toBeNull();
  });

  it('展开时下方的行滑到新位置，上方的行不动', async () => {
    withAnimations();
    const view = render(table(null));
    view.rerender(table('乙'));
    await settle();
    const moved = live().filter((animation) => animation.target.tagName === 'TR').map((animation) => animation.target.textContent);
    expect(moved).toEqual(['丙']);
    expect(screen.getByText('乙的详情').closest('tr')).not.toHaveAttribute('inert');
    finish();
    expect(live()).toHaveLength(0);
  });

  it('换一行时两处并成一次移动，收起的那一行播完才移除', async () => {
    withAnimations();
    const view = render(table('甲'));
    view.rerender(table('丙'));
    await settle();
    const closing = screen.getByText('甲的详情').closest('tr')!;
    expect(closing).toHaveAttribute('inert');
    // 同一批动画只登记一次收尾。
    expect(live().filter((animation) => animation.onfinish)).toHaveLength(1);

    finish();
    expect(screen.queryByText('甲的详情')).toBeNull();
    expect(screen.getByText('丙的详情')).toBeInTheDocument();
  });

  it('整张表卸载时不留下动画', async () => {
    withAnimations();
    const view = render(table(null));
    view.rerender(table('甲'));
    await settle();
    expect(live().length).toBeGreaterThan(0);
    view.unmount();
    expect(live()).toHaveLength(0);
  });
});
