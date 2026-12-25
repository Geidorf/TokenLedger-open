import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubWebAnimations } from '../../tests/webAnimations';
import { useMovedItems } from './useMovedItems';

/** 每项的位置按它在列表里的序号算；`offsets` 是正在滑动时眼前的偏移，`pushed` 是满三项时整块被上面的内容推下多少。 */
const ROW = 100;
let pushed = 0;
const animations = stubWebAnimations();
let offsets: Record<string, number> = {};

const resized = vi.fn();
let rearrange: (change: () => void) => void;

function List({ items, note = '', heads = false, follow, nested }: { items: string[]; note?: string; heads?: boolean; follow?: boolean | 'after'; nested?: boolean }) {
  const ref = useRef<HTMLUListElement>(null);
  rearrange = useMovedItems(ref, items.join() + (heads ? '|heads' : ''), { anchorOf: (item) => item.querySelector('.body'), resized, follow, nested });
  if (items.length === 0) return null;
  return <ul ref={ref} data-heads={heads || undefined} style={follow === 'after' ? { marginBottom: 14 } : undefined}>{items.map((item) => <li key={item} data-item={item}><p className="body">{item}{note}</p></li>)}</ul>;
}

const moves = () => Object.fromEntries(animations.live().map(({ target, frames }) => [(target as HTMLElement).dataset.item, frames[0].transform ?? `opacity ${frames[0].opacity}`]));

beforeEach(() => {
  offsets = {};
  pushed = 0;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function place(this: Element) {
    const list = this.closest('ul')!;
    const origin = list.childElementCount > 2 ? pushed : 0;
    if (this === list) return { left: 0, top: origin, bottom: origin + list.childElementCount * ROW, height: list.childElementCount * ROW + (offsets.整块 ?? 0) } as DOMRect;
    const item = this.closest<HTMLElement>('[data-item]')!;
    if (item.hidden) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } as DOMRect;
    const siblings = Array.from(item.parentElement!.children).filter((sibling) => !(sibling as HTMLElement).hidden);
    const head = item.parentElement!.dataset.heads ? 30 : 0;
    const rowTop = origin + siblings.indexOf(item) * (ROW + head) + (offsets[item.dataset.item!] ?? 0);
    const top = this === item ? rowTop : rowTop + head;
    const height = this === item ? head + ROW : ROW;
    return { left: 0, top, right: 10, bottom: top + height, width: 10, height } as DOMRect;
  });
});

afterEach(() => {
  animations.restore();
  vi.restoreAllMocks();
  resized.mockClear();
});

describe('useMovedItems', () => {
  it('没有动画能力时直接排好，不留内联样式', () => {
    const view = render(<List items={['甲', '乙']} />);
    view.rerender(<List items={['乙', '甲']} />);
    expect(Array.from(view.container.querySelectorAll('li')).map((item) => item.getAttribute('style'))).toEqual([null, null]);
  });

  it('排列变了，留下来的从原处滑过去，新来的就地淡入；内容变了不动', () => {
    animations.install();
    const view = render(<List items={['甲', '乙', '丙']} />);
    view.rerender(<List items={['甲', '乙', '丙']} note="新数字" />);
    expect(animations.all()).toHaveLength(0);

    view.rerender(<List items={['丁', '甲', '丙']} />);
    expect(moves()).toEqual({ 甲: 'translate(0px, -100px)', 丁: 'opacity 0' });
  });

  it('新来的正好顶了离开的那一格，就地换上，不先空一下', () => {
    animations.install();
    const view = render(<List items={['甲', '乙', '丙']} />);
    view.rerender(<List items={['甲', '丁', '丙']} />);
    expect(moves()).toEqual({});
  });

  it('整列这一刻才出现，不各自淡入，归外面那一层管', () => {
    animations.install();
    const view = render(<List items={[]} />);
    view.rerender(<List items={['甲', '乙']} />);
    expect(animations.all()).toHaveLength(0);
  });

  it('没滑完又换一次，从眼前的位置接着走，旧的那段取消', () => {
    animations.install();
    const view = render(<List items={['甲', '乙']} />);
    view.rerender(<List items={['乙', '甲']} />);
    const [first] = animations.live();
    // 滑到一半：甲眼前在 60，乙眼前在 40；旧动画一取消就回到排好的位置。
    offsets = { 甲: -40, 乙: 40 };
    const settle = () => { offsets = {}; };
    for (const animation of animations.live()) {
      const { cancel } = animation as typeof animation & { cancel: () => void };
      Object.assign(animation, { cancel: () => { cancel(); settle(); } });
    }
    view.rerender(<List items={['甲', '乙']} />);
    expect(first.cancelled).toBe(true);
    expect(moves()).toEqual({ 甲: 'translate(0px, 60px)', 乙: 'translate(0px, -60px)' });
  });

  it('项上方多出一截时按指定的部分对齐', () => {
    animations.install();
    const view = render(<List items={['甲', '乙']} />);
    view.rerender(<List items={['甲', '乙']} heads />);
    // 正文：甲 0→30，乙 100→160。
    expect(moves()).toEqual({ 甲: 'translate(0px, -30px)', 乙: 'translate(0px, -60px)' });
  });

  it('项变了大小时告诉调用方从多大变到多大，只换位置的不算', () => {
    animations.install();
    const view = render(<List items={['甲', '乙']} />);
    view.rerender(<List items={['乙', '甲']} />);
    expect(resized).not.toHaveBeenCalled();
    view.rerender(<List items={['乙', '甲']} heads />);
    expect(resized.mock.calls.map(([item, was, now]) => [(item as HTMLElement).dataset.item, was.height, now.height])).toEqual([['乙', 100, 130], ['甲', 100, 130]]);
  });

  it('直接改在文档上的显隐也接得住：收走的让位，回来的淡入，其余滑过去', () => {
    animations.install();
    const view = render(<List items={['甲', '乙', '丙']} />);
    const second = view.container.querySelector<HTMLElement>('[data-item="乙"]')!;
    rearrange(() => { second.hidden = true; });
    expect(moves()).toEqual({ 丙: 'translate(0px, 100px)' });
    animations.live().forEach((animation) => { animation.cancelled = true; });
    rearrange(() => { second.hidden = false; });
    expect(moves()).toEqual({ 乙: 'opacity 0', 丙: 'translate(0px, -100px)' });
  });

  it('写了 follow，整块的高度一起走，中途再变从眼前的高度接着；没写的不动高度', () => {
    animations.install();
    const heights = () => animations.live().filter(({ target }) => target.tagName === 'UL').map(({ frames }) => frames.map(({ height }) => height));
    const view = render(<List items={['甲', '乙']} follow />);
    view.rerender(<List items={['乙', '甲']} follow />);
    expect(heights()).toEqual([]);

    view.rerender(<List items={['乙', '甲', '丙']} follow />);
    expect(heights()).toEqual([['200px', '300px']]);
    // 长到 240 时又收回：旧的那段一取消，量到的就是排好的 200。
    offsets = { 整块: -60 };
    for (const animation of animations.live()) {
      const { cancel } = animation as typeof animation & { cancel: () => void };
      Object.assign(animation, { cancel: () => { cancel(); offsets = {}; } });
    }
    view.rerender(<List items={['乙', '甲']} follow />);
    expect(heights()).toEqual([['240px', '200px']]);

    animations.live().forEach((animation) => { animation.cancelled = true; });
    view.rerender(<List items={['甲']} />);
    expect(heights()).toEqual([]);
  });

  it('自己会滚动的列表，最后放得下就在途中先裁掉，不闪一下滚动条；放不下的滚动条一直在', () => {
    animations.install();
    const frames = () => animations.live().filter(({ target }) => target.tagName === 'UL').map((animation) => animation.frames[0]).pop();
    const view = render(<List items={['甲']} follow />);
    const box = view.container.querySelector('ul')!;
    box.style.overflowY = 'auto';
    view.rerender(<List items={['甲', '乙']} follow />);
    expect(frames()).toEqual({ height: '100px', overflow: 'hidden' });

    vi.spyOn(box, 'scrollHeight', 'get').mockReturnValue(900);
    view.rerender(<List items={['甲', '乙', '丙']} follow />);
    expect(frames()).toEqual({ height: '200px' });
  });

  it('整块自己也被外面带着滑时写 nested，只追每一项在块里挪了多少', () => {
    animations.install();
    pushed = 60;
    const view = render(<List items={['甲', '乙']} nested />);
    view.rerender(<List items={['丙', '甲', '乙']} nested />);
    // 屏幕上各挪了 160，其中 60 是整块往下移的那一截。
    expect(moves()).toEqual({ 丙: 'opacity 0', 甲: 'translate(0px, -100px)', 乙: 'translate(0px, -100px)' });
  });

  it('写了 follow: after，块一步到位，只让下面的内容从原处滑开', () => {
    animations.install();
    const glides = () => animations.live().filter(({ target }) => target.tagName === 'UL').map(({ frames }) => frames);
    const view = render(<List items={['甲', '乙']} follow="after" />);
    view.rerender(<List items={['甲', '乙', '丙']} follow="after" />);
    expect(glides()).toEqual([[{ marginBottom: '-86px' }, { marginBottom: '14px' }]]);
    view.rerender(<List items={['甲']} follow="after" />);
    expect(glides()).toEqual([[{ marginBottom: '214px' }, { marginBottom: '14px' }]]);
  });

  it('前后都不在屏幕上的不播', () => {
    animations.install();
    const many = Array.from({ length: 30 }, (_, index) => `第${index}项`);
    const view = render(<List items={many} />);
    view.rerender(<List items={[...many.slice(1), many[0]]} />);
    const visible = Math.ceil(window.innerHeight / ROW);
    expect(animations.live().length).toBeLessThanOrEqual(visible + 2);
    expect(Object.keys(moves())).toContain('第1项');
    act(() => animations.finish());
  });
});
