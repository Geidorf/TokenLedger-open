import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { motionTiming } from '../utils/motion';

/**
 * 收起途中内容还在画面上，但不能再被 Tab 到、点到、读到，靠的是 `inert`。
 * 没有它的引擎不播收起，直接到终态。
 */
export const canHoldClosing = () => typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;

/**
 * 展开区留下的内容：打开时跟着更新，收起途中停在最后一次打开的样子。
 * 内容要现算的传函数，收着时就不算。
 */
export function useHeldContent(open: boolean, children: ReactNode | (() => ReactNode)): ReactNode {
  const held = useRef<ReactNode>(null);
  if (open) held.current = typeof children === 'function' ? children() : children;
  return held.current;
}

/** 弹性纵列用 `gap` 隔开子项：展开区收到 0 高时这道间距还在，要用负外边距一起收掉。 */
function columnGap(element: HTMLElement): number {
  let parent = element.parentElement;
  if (!parent || parent.childElementCount < 2) return 0;
  let style = getComputedStyle(parent);
  // 表单里常见的 `<fieldset>` 只负责一起锁住，自己不占排版，真正的纵列在它外面。
  while (style.display === 'contents' && parent.parentElement) {
    parent = parent.parentElement;
    style = getComputedStyle(parent);
  }
  return style.display.endsWith('flex') && style.flexDirection === 'column' ? Number.parseFloat(style.rowGap) || 0 : 0;
}

/** 整体缩小的预览里，量到的是缩小后的高度，写回去的要是原来的：返回两者之比，平常是 1。 */
function scaleOf(element: HTMLElement, box: DOMRect): number {
  const scale = box.width && element.offsetWidth ? box.width / element.offsetWidth : 1;
  return Math.abs(scale - 1) > 0.02 ? scale : 1;
}

/**
 * 普通区块的展开与收起：高度从现在的位置走到终点，内容同时淡入淡出，下面的东西跟着连续移动。
 *
 * - `present` 为假时内容不在文档里（或 `<details>` 未打开），收起播完才变假；
 * - 中途反向从当前高度继续，不会先跳到头；
 * - 只走屏幕里看得见的那一截：上千行的表格展开时，屏幕外的部分不参与每一帧；
 * - 挂载时的初始状态不播，除非 `appear`；减少动态效果时直接到终态；
 * - `ready` 为假时还在等第一次读取：读到的直接占好位置、只淡入，不当成新展开的一块往下推；
 * - 展开完、高度定下来时叫一次 `onOpened`；挂载时就开着的、中途又收起的不叫。
 */
export function useDisclosure<T extends HTMLElement>(open: boolean, appear = false, ready = true, onOpened?: (region: T) => void) {
  const region = useRef<T>(null);
  const [present, setPresent] = useState(open);
  const running = useRef<Animation | null>(null);
  const shown = useRef(open && !appear);
  const awaited = useRef(false);
  const opened = useRef(onOpened);
  opened.current = onOpened;
  if (open && !present) setPresent(true);

  useLayoutEffect(() => {
    const element = region.current;
    if (!element || shown.current === open) return;
    shown.current = open;
    const now = running.current ? element.getBoundingClientRect().height : null;
    running.current?.cancel();
    running.current = null;
    delete element.dataset.moving;
    const timing = open || canHoldClosing() ? motionTiming() : null;
    const box = element.getBoundingClientRect();
    const scale = scaleOf(element, box);
    const full = Math.min(box.height, window.innerHeight - box.top) / scale;
    if (!timing || full <= 0) {
      if (open) opened.current?.(element);
      else setPresent(false);
      return;
    }
    const gap = columnGap(element);
    const at = (height: number) => {
      const progress = Math.min(1, height / full);
      return { height: `${height}px`, marginTop: `${-gap * (1 - progress)}px`, opacity: progress };
    };
    const arriving = open && awaited.current;
    if (!arriving) element.dataset.moving = '';
    const animation = element.animate(
      arriving ? [{ opacity: 0 }, { opacity: 1 }] : [at(now === null ? (open ? 0 : full) : now / scale), at(open ? full : 0)],
      { ...timing, fill: 'both' },
    );
    running.current = animation;
    animation.onfinish = () => {
      if (!open) {
        setPresent(false);
        return;
      }
      running.current = null;
      animation.cancel();
      delete element.dataset.moving;
      opened.current?.(element);
    };
  }, [open]);

  useEffect(() => { awaited.current = !ready; }, [ready]);

  // 收完：内容已经离开画面，再撤掉停在 0 高的那一帧。
  useLayoutEffect(() => {
    if (present) return;
    running.current?.cancel();
    running.current = null;
    if (region.current) delete region.current.dataset.moving;
  }, [present]);

  return { region, present };
}
