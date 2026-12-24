import { prefersReducedMotion } from './motion';

/** 超过这么多屏就直接到，不让整页内容从眼前飞过去。 */
const FAR_SCREENS = 1.5;

/** 在同一页里带人走到某一处：近的滑过去，看得出是往哪边走；远的和要求减少动态效果时直接到。 */
export function scrollToElement(element: Element | null | undefined, block: ScrollLogicalPosition = 'start') {
  if (!element) return;
  const far = Math.abs(element.getBoundingClientRect().top) > window.innerHeight * FAR_SCREENS;
  element.scrollIntoView?.({ block, behavior: far || prefersReducedMotion() ? 'auto' : 'smooth' });
}
