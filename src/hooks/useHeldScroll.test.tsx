import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubWebAnimations } from '../../tests/webAnimations';
import { useHeldScroll } from './useHeldScroll';

const ROW = 100;
const WINDOW = 500;
const animations = stubWebAnimations();
/** 页尾此刻垫着的一截：刚播的那段动画眼前停在哪。 */
let padding = 0;

function Page({ rows }: { rows: string[] }) {
  const page = useRef<HTMLDivElement>(null);
  useHeldScroll(page, rows);
  return <main style={{ overflowY: 'auto' }}><div ref={page}>{rows.map((row) => <p key={row}>{row}</p>)}</div></main>;
}

const rows = (count: number) => Array.from({ length: count }, (_, index) => `第${index}行`);
const contentOf = (scroller: Element) => scroller.querySelectorAll('p').length * ROW + padding;
const glides = () => animations.live().map(({ frames }) => frames.map(({ paddingBottom }) => paddingBottom));

/** 滚动位置和浏览器一样：内容变矮，超出的那一截当场没有了。 */
function open(count: number, top: number) {
  let wanted = top;
  const view = render(<Page rows={rows(count)} />);
  const scroller = view.container.querySelector('main')!;
  Object.defineProperties(scroller, {
    clientHeight: { get: () => WINDOW },
    scrollHeight: { get: () => Math.max(WINDOW, contentOf(scroller)) },
    scrollTop: {
      get: () => { wanted = Math.min(wanted, Math.max(0, contentOf(scroller) - WINDOW)); return wanted; },
      set: (value: number) => { wanted = value; },
    },
  });
  return { scroller, show: (next: number) => view.rerender(<Page rows={rows(next)} />) };
}

beforeEach(() => {
  padding = 0;
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height(this: HTMLElement) {
    return this.querySelectorAll('p').length * ROW + padding;
  });
});

afterEach(() => {
  animations.restore();
  vi.restoreAllMocks();
});

describe('useHeldScroll', () => {
  it('新的一批先画出来一帧，再开始收：第一帧再慢也不会一露面就快到头', async () => {
    animations.install();
    const { show } = open(20, 1200);
    show(16);
    const [glide] = animations.live();
    expect(glide.playState).toBe('paused');
    await vi.waitFor(() => expect(glide.playState).toBe('running'));
  });

  it('滚在下面时列表变短：页尾先垫着缺的那一截，滚动位置不丢', () => {
    animations.install();
    const { scroller, show } = open(20, 1000);
    const playing = vi.spyOn(Element.prototype, 'animate').mockImplementation(function animate(this: Element, frames) {
      padding = Number.parseFloat(String((frames as Keyframe[])[0].paddingBottom));
      return { playState: 'paused', pause: () => {}, play: () => {}, cancel: () => { padding = 0; } } as unknown as Animation;
    });
    show(6);
    expect(playing.mock.calls.map(([frames]) => (frames as Keyframe[]).map(({ paddingBottom }) => paddingBottom))).toEqual([['900px', '0px']]);
    expect(scroller.scrollTop).toBe(1000);

    // 收到还剩 300 时又短了两行：从眼前的位置接着走，不先落到底再撑起来。
    padding = 300;
    expect(scroller.scrollTop).toBe(400);
    show(4);
    expect((playing.mock.calls[1][0] as Keyframe[])[0].paddingBottom).toBe('500px');
    expect(scroller.scrollTop).toBe(400);
  });

  it('下面还没滚到的先抵掉；够抵、在页首、变长、短了太多时都不动', () => {
    animations.install();
    const { show } = open(20, 1200);
    show(16);
    expect(glides()).toEqual([['100px', '0px']]);
    animations.live().forEach((animation) => { animation.cancelled = true; });

    const roomy = open(20, 300);
    roomy.show(15);
    const atTop = open(20, 0);
    atTop.show(2);
    const longer = open(10, 500);
    longer.show(12);
    const far = open(30, 2500);
    far.show(2);
    expect(glides()).toEqual([]);
  });

  it('剩下的不满一屏：只走回到页首的那一段，看不见的垫高不拖着它', () => {
    animations.install();
    const { scroller, show } = open(20, 100);
    show(2);
    expect(glides()).toEqual([['400px', '300px']]);
    padding = 400;
    expect(scroller.scrollTop).toBe(100);
  });

  it('放不了动画（减少动态效果）时交给浏览器，直接到位', () => {
    const { scroller, show } = open(20, 1500);
    show(6);
    expect(scroller.scrollTop).toBe(100);
  });
});
