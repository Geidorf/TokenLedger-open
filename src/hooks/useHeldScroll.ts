import { useLayoutEffect, useRef, type RefObject } from 'react';
import { motionTiming } from '../utils/motion';
import { isFar, verticalScroller } from '../utils/scrollToElement';

/**
 * 列表换成更短的一批（筛选、换时间段）时整页忽然变矮，正滚在下面的人，眼前的一切会一帧被拽走一截。
 * 先在页尾垫上缺的那一截、留住滚动位置，再收上来：看得出是下面短了，不是换了一页。
 *
 * `page` 是这一页的最外层，`shown` 是正显示的那一批，换了才量。滚动位置丢不掉时什么也不做；
 * 没收完又变短，从眼前的位置接着走；短了太多（见 `isFar`）或减少动态效果时直接到位。
 */
export function useHeldScroll(page: RefObject<HTMLElement | null>, shown: unknown) {
  const last = useRef(shown);
  const before = useRef<{ scroller: Element; top: number; below: number; height: number } | null>(null);
  const running = useRef<Animation | null>(null);

  if (last.current !== shown) {
    last.current = shown;
    const scroller = page.current && verticalScroller(page.current.parentElement);
    before.current = scroller && scroller.scrollTop > 0 ? {
      scroller,
      top: scroller.scrollTop,
      // 视野以下还没滚到的，先拿它抵。
      below: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
      height: page.current!.offsetHeight,
    } : null;
  }

  useLayoutEffect(() => {
    const from = before.current;
    before.current = null;
    const element = page.current;
    const timing = motionTiming('--motion-indicator', '--ease-out-expo');
    if (!from || !element || !timing) return;
    running.current?.cancel();
    const lost = from.height - element.offsetHeight - from.below;
    // 剩下的不满一屏时回到页首就停：余下那截垫高看不见，不算进要走的路。
    const way = Math.min(lost, from.top);
    if (way < 1 || isFar(way)) return;
    const settled = Number.parseFloat(getComputedStyle(element).paddingBottom) || 0;
    const animation = element.animate([{ paddingBottom: `${settled + lost}px` }, { paddingBottom: `${settled + lost - way}px` }], timing);
    running.current = animation;
    // 换上新行的第一帧最慢，有的引擎从调用那一刻就开始算时间：停在起点，等它画出来再走，不会一露面就快到头。
    animation.pause();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (running.current === animation && animation.playState === 'paused') animation.play();
    }));
    from.scroller.scrollTop = from.top;
  }, [page, shown]);
}
