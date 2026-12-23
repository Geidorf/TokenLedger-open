//! 焦点在弹层/对话框内的边界：可聚焦元素、Tab 环绕。
//!
//! 这里只放**纯 DOM** 的判断——它既被组件用（`anchoredPopover` 的弹层），也被 `src/hooks/` 里的
//! 模态框焦点 hook 用。放在组件目录下会让 `hooks` 反向依赖 `components`（架构判据禁止），
//! 放在 `utils` 下则两边都能用，且不需要 React。

import { focusWrapTarget } from './frontendContracts';

export const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * 弹层/对话框内可聚焦的元素。选择器只有 `FOCUSABLE_SELECTOR` 一份；这里额外做两件每处都要做的事：
 * 过滤 `hidden`（隐藏按钮不该进 Tab 序列），以及只在给定根节点内查找。
 *
 * 此前多个对话框各自把同一串选择器字面量抄了一遍（与 `FOCUSABLE_SELECTOR` 内容相同、顺序不同），
 * 另有三处只取按钮、加 `pre[tabindex]` 或加 `select`——那些是**有意收窄**，继续传自定义选择器即可。
 */
export function focusablesWithin(root: Element, selector: string = FOCUSABLE_SELECTOR): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector))
    .filter((element) => !element.hasAttribute('hidden'));
}

/**
 * 按给定序列逐个移动焦点并首尾环绕；焦点不在序列里时从头（`Shift+Tab` 从尾）开始。
 * `trapTabKey` 只管首尾、中间交给浏览器；这里连中间也自己走，供需要自定顺序的对话框用。
 */
export function stepTabKey(event: KeyboardEvent, sequence: HTMLElement[]): void {
  if (event.key !== 'Tab' || sequence.length === 0) return;
  const current = sequence.indexOf(document.activeElement as HTMLElement);
  const next = event.shiftKey
    ? (current <= 0 ? sequence.length - 1 : current - 1)
    : (current + 1) % sequence.length;
  event.preventDefault();
  sequence[next].focus();
}

/**
 * 把 `Tab` / `Shift+Tab` 收在对话框内。
 *
 * 三个对话框此前各写一遍这段组装（取可聚焦元素 → 算环绕目标 → 聚焦），而**边界处理各不相同**：
 * 可聚焦元素为空时，一处把焦点还给对话框、另两处直接放行。同一个键盘操作在三个弹窗里有三种行为，
 * 而这种差异不会有任何测试变红——它只在「弹窗里恰好没有可聚焦元素」时体现。
 *
 * 选择与环绕规则仍由 `FOCUSABLE_SELECTOR` 与 `focusWrapTarget` 各管一处，这里只负责组装。
 */
export function trapTabKey(event: KeyboardEvent, dialog: Element | null, selector?: string): void {
  if (event.key !== 'Tab' || !dialog) return;
  // 两处对话框有意收窄可选范围（只收按钮、或加上 `pre[tabindex]` 让代码块可聚焦），
  // 通过 `selector` 传进来；环绕规则仍只有一份。
  const focusable = selector ? focusablesWithin(dialog, selector) : focusablesWithin(dialog);
  if (focusable.length === 0) {
    // 没有可聚焦元素时把焦点留在对话框上，Tab 不逃到背后的页面。
    event.preventDefault();
    if (dialog instanceof HTMLElement) dialog.focus({ preventScroll: true });
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const wrapTarget = focusWrapTarget(
    event.shiftKey ? 'backward' : 'forward',
    document.activeElement === first,
    document.activeElement === last,
  );
  if (wrapTarget === 'last') {
    event.preventDefault();
    last.focus();
  } else if (wrapTarget === 'first') {
    event.preventDefault();
    first.focus();
  }
}
