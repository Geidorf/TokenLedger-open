import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { motionTiming } from '../utils/motion';

const onScreen = (rect: DOMRect) => rect.bottom > 0 && rect.top < window.innerHeight;

/** 这一块占多高：后面的内容从哪里接着排。 */
const spanOf = (box: Element) => box.getBoundingClientRect().height + (Number.parseFloat(getComputedStyle(box).marginBottom) || 0);

const samePlace = (a: DOMRect, b: DOMRect) => (['left', 'top', 'width', 'height'] as const).every((side) => Math.abs(a[side] - b[side]) < 1);

/**
 * 同一批东西换了排列（重排、改宽、显隐、进出编辑）时，留下来的各自从原处滑到新位置、新来的就地淡入，不是一帧跳过去。
 *
 * - `arrangement` 变了才动。起点取改动前那一刻屏幕上的位置，滚动过、上一次还没滑完都算在内，
 *   所以连着换几次也不会先跳一下；
 * - 排版一步到位，只用 transform 追上去；前后都在屏幕外的不动，减少动态效果时直接到位；
 * - 新来的正好顶了离开的那一项的位置（名次固定的几格换了人），就地换上，不先空一下；
 * - 项里多了或少了一截时，用 `anchorOf` 指出该对齐哪一部分（例如卡片上方多了工具条，对齐卡片正文）；
 * - 项自己变了大小时，排版同样一步到位，`resized` 可以让边框一类的装饰从原来的大小跟过来；
 * - 会换行的小块（几格指标、一段换了说法的说明），写 `follow`：整块的高度一起走，下面的内容跟着移。
 *   用弹性盒折行的写上 `align-content: flex-start`，不然变矮的途中只剩一行，会先掉到中间；
 * - 里面有图表的块写 `follow: 'after'`：块一步到位，只让后面的内容滑开。图表每改一次尺寸就要整张重画，
 *   跟着高度走会掉帧；
 * - 整块自己也正被外面一组带着滑时写 `nested`：只追它在这一块里挪了多少。外面那一段再算一遍，
 *   每一项都会先往反方向跳出去一截。
 *
 * 不经过渲染、直接改在文档上的变化（一张空着的卡片等来了内容），交给返回的函数去做，效果相同。
 */
export function useMovedItems(
  container: RefObject<HTMLElement | null>,
  arrangement: string,
  { anchorOf = () => null, resized, follow = false, nested = false }: {
    anchorOf?: (item: Element) => Element | null;
    resized?: (item: Element, was: DOMRect, now: DOMRect, timing: { duration: number; easing: string }) => void;
    follow?: boolean | 'after';
    nested?: boolean;
  } = {},
) {
  const before = useRef<Map<Element, DOMRect> | null>(null);
  const shown = useRef(arrangement);
  const running = useRef(new Map<Element, Animation>());
  const options = useRef({ anchorOf, resized, follow, nested });
  options.current = { anchorOf, resized, follow, nested };

  const measure = useCallback(() => {
    const places = new Map<Element, DOMRect>();
    if (container.current && (options.current.follow || options.current.nested)) {
      const { left, top } = container.current.getBoundingClientRect();
      places.set(container.current, { left, top, height: spanOf(container.current) } as DOMRect);
    }
    for (const item of container.current?.children ?? []) {
      const anchor = options.current.anchorOf(item);
      for (const part of anchor ? [item, anchor] : [item]) places.set(part, part.getBoundingClientRect());
    }
    return places;
  }, [container]);

  if (shown.current !== arrangement) {
    shown.current = arrangement;
    // 整列这一刻才出现的，没有原处可言，怎么来归它外面那一层管。
    before.current = container.current && measure();
  }

  const play = useCallback((from: Map<Element, DOMRect>) => {
    const { anchorOf, resized, follow, nested } = options.current;
    for (const animation of running.current.values()) animation.cancel();
    running.current.clear();
    const timing = motionTiming('--motion-indicator', '--ease-out-expo');
    if (!timing) return;
    // 先全部量完再播，中途不来回触发排版。
    const box = container.current;
    const place = box ? from.get(box) : undefined;
    const carried = { x: 0, y: 0 };
    if (box && place && nested) {
      const { left, top } = box.getBoundingClientRect();
      carried.x = left - place.left;
      carried.y = top - place.top;
    }
    const left = [...from].filter(([part]) => !part.isConnected).map(([, rect]) => rect);
    const plays: Array<[Element, Keyframe[]]> = [];
    const sizes: Array<[Element, DOMRect, DOMRect]> = [];
    for (const item of container.current?.children ?? []) {
      const anchor = anchorOf(item);
      const part = anchor && from.has(anchor) ? anchor : item;
      const was = from.get(part);
      const now = part.getBoundingClientRect();
      if (now.width === 0 && now.height === 0) continue;
      if (!was || (was.width === 0 && was.height === 0)) {
        if (onScreen(now) && !left.some((was) => samePlace(was, now))) plays.push([item, [{ opacity: 0 }, {}]]);
        continue;
      }
      if (resized) sizes.push([item, from.get(item)!, item.getBoundingClientRect()]);
      const x = was.left - now.left + carried.x;
      const y = was.top - now.top + carried.y;
      if ((Math.abs(x) >= 0.5 || Math.abs(y) >= 0.5) && (onScreen(was) || onScreen(now))) {
        plays.push([item, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }]]);
      }
    }
    if (box && place && follow) {
      const change = place.height - spanOf(box);
      const style = getComputedStyle(box);
      const settled = follow === 'after' ? Number.parseFloat(style.marginBottom) || 0 : box.getBoundingClientRect().height;
      const property = follow === 'after' ? 'marginBottom' : 'height';
      // 自己会滚动、最后又放得下的列表，长高的途中不闪一下滚动条。
      const clip = box.scrollHeight <= box.clientHeight && /auto|scroll/u.test(style.overflowY) ? { overflow: 'hidden' } : {};
      if (Math.abs(change) >= 0.5) plays.push([box, [{ ...clip, [property]: `${settled + change}px` }, { ...clip, [property]: `${settled}px` }]]);
    }
    for (const [item, frames] of plays) {
      const animation = item.animate(frames, timing);
      running.current.set(item, animation);
      animation.onfinish = () => { running.current.delete(item); };
    }
    for (const [item, was, now] of sizes) {
      if (Math.abs(was.width - now.width) >= 0.5 || Math.abs(was.height - now.height) >= 0.5) resized?.(item, was, now, timing);
    }
  }, [container]);

  useLayoutEffect(() => {
    const from = before.current;
    before.current = null;
    if (from) play(from);
  }, [arrangement, play]);

  return useCallback((change: () => void) => {
    const from = measure();
    change();
    play(from);
  }, [measure, play]);
}
