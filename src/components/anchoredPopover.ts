import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

export const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function focusAfterPopoverTrigger(trigger: HTMLElement) {
  const focusable = [...document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((element) => (
    element.tabIndex >= 0
    && element.getAttribute('aria-hidden') !== 'true'
    && !element.closest('[data-header-popover]')
  ));
  const triggerIndex = focusable.indexOf(trigger);
  if (triggerIndex < 0) {
    trigger.focus();
    return;
  }
  (focusable[triggerIndex + 1] ?? trigger).focus();
}

type AnchoredPopoverStyle = Pick<CSSProperties, 'left' | 'maxHeight' | 'top'>;

/** 弹层的几何输入。两条调用路径的历史边距与水平对齐不同，因此显式传入而不是各写一份算法。 */
export interface PopoverPlacement {
  /** 锚点矩形；只需要水平位置与上下沿。 */
  anchor: { left: number; right: number; top: number; bottom: number };
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  /** 与锚点的垂直间距。 */
  gap: number;
  /** 与视口边缘的最小留白。 */
  edge: number;
  /**
   * 水平对齐：`end` 让弹层右缘贴锚点右缘；`start` 让弹层左缘贴锚点左缘并加上
   * `startOffset`（帮助气泡沿用 −12，让箭头落在按钮中间）。
   */
  align: { kind: 'start'; offset: number } | { kind: 'end' };
}

/**
 * 把弹层放在锚点旁：优先下方，下方放不下且上方够时翻到上方，水平方向夹在视口内。
 *
 * 这是弹层定位的**唯一实现**。此前 `CostHelpButton.placeCostHelp` 与
 * `anchoredPopover.measureAnchoredPopover` 各写一份同样的夹取与翻转逻辑，只有水平对齐
 * 不同——一旦有人只修其中一处的边界条件，两种弹层就会在窄窗口下表现不一致。
 */
export function placeAnchoredPopover(placement: PopoverPlacement): { left: number; top: number } {
  const { anchor, width, height, viewportWidth, viewportHeight, gap, edge, align } = placement;
  const preferredLeft = align.kind === 'end' ? anchor.right - width : anchor.left + align.offset;
  const left = Math.min(
    Math.max(edge, preferredLeft),
    Math.max(edge, viewportWidth - edge - width),
  );
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - height;
  const top = below + height <= viewportHeight - edge || above < edge
    ? Math.max(edge, Math.min(below, viewportHeight - edge - height))
    : above;
  return { left: Math.round(left), top: Math.round(top) };
}


function measureAnchoredPopover(
  anchor: HTMLElement,
  popover: HTMLElement,
  gap: number,
  fallbackWidth: number,
): AnchoredPopoverStyle {
  const edge = 8;
  const anchorRect = anchor.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const viewportWidth = Math.max(document.documentElement.clientWidth, window.innerWidth || 0);
  const viewportHeight = Math.max(document.documentElement.clientHeight, window.innerHeight || 0);
  // Layout size first: the tl-pop-in entrance scales the painted box to 97%
  // on its first frame, which is exactly when this measurement runs.
  const width = popover.offsetWidth || popoverRect.width || Math.min(fallbackWidth, viewportWidth - edge * 2);
  const height = popover.offsetHeight || popoverRect.height;
  return {
    ...placeAnchoredPopover({
      anchor: { left: anchorRect.left, right: anchorRect.right, top: anchorRect.top, bottom: anchorRect.bottom },
      width,
      height,
      viewportWidth,
      viewportHeight,
      gap,
      edge,
      align: { kind: 'end' },
    }),
    maxHeight: Math.max(120, viewportHeight - edge * 2),
  };
}

export function useAnchoredPopover(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  popoverRef: RefObject<HTMLElement | null>,
  gap: number,
  fallbackWidth: number,
): AnchoredPopoverStyle | undefined {
  const [style, setStyle] = useState<AnchoredPopoverStyle>();

  useLayoutEffect(() => {
    if (!open) {
      setStyle(undefined);
      return undefined;
    }
    const update = () => {
      const anchor = anchorRef.current;
      const popover = popoverRef.current;
      if (!anchor || !popover) return;
      setStyle(measureAnchoredPopover(anchor, popover, gap, fallbackWidth));
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [anchorRef, fallbackWidth, gap, open, popoverRef]);

  return style;
}
