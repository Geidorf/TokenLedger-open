import { prefersReducedMotion } from './motion';

/** 超过这么多屏就直接到，不让整页内容从眼前飞过去。 */
const FAR_SCREENS = 1.5;

export const isFar = (distance: number) => Math.abs(distance) > window.innerHeight * FAR_SCREENS;

/** 露出一点也算。 */
export function isOnScreen(element: Element): boolean {
  const { top, bottom } = element.getBoundingClientRect();
  return bottom >= 0 && top <= window.innerHeight;
}

/** 嵌在自己会滚动的列表里时，列表和整页各走各的，各算各的距离：有一层太远就算远。 */
function isFarAway(element: Element): boolean {
  let { top } = element.getBoundingClientRect();
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    const edge = box.getBoundingClientRect();
    const reached = Math.min(Math.max(top, edge.top), edge.bottom);
    if (isFar(top - reached)) return true;
    top = reached;
  }
  return isFar(top);
}

/** 在同一页里带人走到某一处：近的滑过去，看得出是往哪边走；远的和要求减少动态效果时直接到。 */
export function scrollToElement(element: Element | null | undefined, block: ScrollLogicalPosition = 'start') {
  if (!element) return;
  element.scrollIntoView?.({ block, behavior: prefersReducedMotion() || isFarAway(element) ? 'auto' : 'smooth' });
}

/** 正在滚动的那一层：从这个元素自己往外找，都没有就是整个文档。 */
export function verticalScroller(start: Element | null | undefined): Element {
  for (let node = start; node && node !== document.body; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/u.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement ?? document.documentElement;
}
