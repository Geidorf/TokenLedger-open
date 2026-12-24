import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Eye, EyeOff, GripVertical } from 'lucide-react';
import { IconSwap } from '../ActionLabel';
import {
  DASHBOARD_CARDS,
  DASHBOARD_CARD_WIDTH_LABELS,
  type DashboardCardId,
  type DashboardCardWidth,
  type DashboardLayoutCard,
} from '../../utils/dashboardLayout';
import { useMovedItems } from '../../hooks/useMovedItems';
import { useSegmentedIndicator } from '../../hooks/useSegmentedIndicator';
import { motionTiming } from '../../utils/motion';
import { scrollToElement } from '../../utils/scrollToElement';
import { localized, t, useT } from '../../i18n';

interface DashboardLayoutGridProps {
  /** 当前布局里能渲染的卡片，已按布局顺序排好。 */
  cards: DashboardLayoutCard[];
  editing: boolean;
  /** 卡片内容；返回 null 表示这张卡片在当前范围或口径下没有内容。 */
  renderCard: (id: DashboardCardId) => ReactNode;
  /** 卡片眼下画的是哪一段时间：换了一段，有的卡片高矮会变，后面的从原处滑到新位置。 */
  period?: string;
  /** 这张卡片还是上一个时间段的内容，新的正在路上。 */
  isHeld?: (id: DashboardCardId) => boolean;
  /** 编辑时没有内容的卡片显示的说明。 */
  emptyNote: (id: DashboardCardId) => string;
  onMove: (id: DashboardCardId, targetIndex: number) => void;
  onVisible: (id: DashboardCardId, visible: boolean) => void;
  onWidth: (id: DashboardCardId, width: DashboardCardWidth) => void;
  /** 查看时一张有内容的卡片都没有（例如只留了热力图又切到今日）时，空状态里的「编辑布局」。 */
  onEdit?: () => void;
}

// 模块级表用 `localized` 取 getter，不要在这里直接调 `t()`——那会在模块加载时把语言冻住。
const WIDTH_SHORT: Record<DashboardCardWidth, string> = {
  ...localized({ full: 'layoutGrid.widthShort.full' }),
  half: '½',
  third: '⅓',
};

/** 一张卡片能选的几档宽度，选中的底块滑过去。 */
function WidthOptions({ label, widths, width, onWidth }: {
  label: string; widths: readonly DashboardCardWidth[]; width: DashboardCardWidth; onWidth: (width: DashboardCardWidth) => void;
}) {
  const indicatorRef = useSegmentedIndicator<HTMLDivElement>();
  return (
    <div ref={indicatorRef} className="segmented dashboard-layout-width tl-seg" role="group" aria-label={label}>
      {widths.map(option => (
        <button key={option} type="button" aria-pressed={option === width}
          aria-label={DASHBOARD_CARD_WIDTH_LABELS[option]} title={DASHBOARD_CARD_WIDTH_LABELS[option]}
          onClick={() => onWidth(option)}>
          {WIDTH_SHORT[option]}
        </button>
      ))}
    </div>
  );
}

/** 卡片（空着时看它后面那张）已经在画面上沿以外：这里多一张少一张由浏览器补滚动，画面里的不动。 */
function isAboveView(card: Element): boolean {
  let edge: Element | null = card;
  while (edge && edge.getClientRects().length === 0) edge = edge.nextElementSibling;
  const view = card.closest('.app-content');
  return Boolean(edge && view && edge.getBoundingClientRect().top < view.getBoundingClientRect().top);
}

// WebKit 在懒加载的卡片内容后到时不一定会重新计算 :has(:empty)。
// 只监听单个 body 的直接子节点，不能让一次图表内部重绘触发整屏卡片扫描。
function observeCardBody(body: HTMLDivElement, rearrange: (change: () => void) => void) {
  const card = body.parentElement!;
  const isEmpty = () => body.childElementCount === 0;
  card.toggleAttribute('data-empty', isEmpty());
  const observer = new MutationObserver(() => {
    if (isEmpty() === card.hasAttribute('data-empty')) return;
    const mark = () => { card.toggleAttribute('data-empty', isEmpty()); };
    if (isAboveView(card)) mark();
    else rearrange(mark);
  });
  observer.observe(body, { childList: true });
  return () => {
    observer.disconnect();
    card.removeAttribute('data-empty');
  };
}

// 进出编辑时卡片上方多一条、少一条工具条，位置按正文对齐。
const cardBodyOf = (card: Element) => card.querySelector(':scope > .dashboard-layout-card-body');

const following = new WeakMap<Element, Animation[]>();

// 编辑中改宽、显隐：正文直接排成新的大小，虚线框的右边和底边从眼前的位置收拢或拉开，刚按下的按钮跟着右边走。
function frameFollows(card: Element, was: DOMRect, now: DOMRect, timing: KeyframeAnimationOptions) {
  if (!card.closest('[data-editing="settled"]')) return;
  const frame = getComputedStyle(card, '::before');
  const right = parseFloat(frame.right) - (was.width - now.width);
  const bottom = parseFloat(frame.bottom) - (was.height - now.height);
  for (const animation of following.get(card) ?? []) animation.cancel();
  const rest = { right: frame.right, bottom: frame.bottom };
  const plays = [card.animate([{ right: `${right}px`, bottom: `${bottom}px` }, rest], { ...timing, pseudoElement: '::before' })];
  for (const control of card.querySelectorAll('.dashboard-layout-card-bar > :not(.dashboard-layout-handle)')) {
    plays.push(control.animate([{ transform: `translateX(${parseFloat(rest.right) - right}px)` }, { transform: 'none' }], timing));
  }
  following.set(card, plays);
}

/** 拖到离上下边缘这么近时页面自己往那边滚；越靠边越快，最快每毫秒走多少像素。 */
const EDGE_SCROLL_PX = 56;
const EDGE_SCROLL_SPEED = 0.9;

/**
 * 概览卡片网格。查看时只排卡片；编辑时每张卡片上方多一条工具条：拖动手柄、宽度、显隐。
 * 手柄两种用法：鼠标或触控按住拖动；键盘聚焦后按空格或回车拿起，方向键移动，再按一次放下，Esc 放回原处。
 */
export function DashboardLayoutGrid({ cards, editing, renderCard, period = '', isHeld, emptyNote, onMove, onVisible, onWidth, onEdit }: DashboardLayoutGridProps) {
  const [dropTarget, setDropTarget] = useState<{ id: DashboardCardId; after: boolean; axis: 'x' | 'y' } | null>(null);
  const [draggingId, setDraggingId] = useState<DashboardCardId | null>(null);
  const [grabbed, setGrabbed] = useState<{ id: DashboardCardId; from: number } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // 重排会让浏览器重新插入被挪动的卡片，它身上的入场动画也会重播；工具条淡入过一次就收掉。
  const [settled, setSettled] = useState(false);
  const handleRefs = useRef(new Map<DashboardCardId, HTMLButtonElement>());
  const refocusRef = useRef<DashboardCardId | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  useEffect(() => {
    if (!editing) {
      activeDragCleanupRef.current?.();
      setGrabbed(null);
      setSettled(false);
    }
  }, [editing]);

  useEffect(() => () => {
    activeDragCleanupRef.current?.();
  }, []);
  // 「至少保留一张」按当前真有内容的可见卡片算：热力图在短范围、Context 没有网关构成时都不渲染。
  const contents = new Map<DashboardCardId, ReactNode>();
  for (const item of cards) {
    if (!item.visible) continue;
    const content = renderCard(item.id);
    if (content != null) contents.set(item.id, content);
  }
  const shownCount = contents.size;

  const order = cards.map(item => item.id);
  const arrangement = `${period}|${editing ? 'edit' : 'view'}|${cards.map(item => `${item.id}:${item.visible ? 1 : 0}:${item.width}`).join('|')}`;

  // 键盘移动后 React 会挪动 DOM 节点，焦点可能丢；挪完把焦点放回同一个手柄，页面跟着它走，不让拿着的卡片跑出画面。
  useLayoutEffect(() => {
    const id = refocusRef.current;
    if (!id) return;
    refocusRef.current = null;
    const handle = handleRefs.current.get(id);
    if (handle && document.activeElement !== handle) handle.focus({ preventScroll: true });
    scrollToElement(handle?.closest('[data-layout-card]'), 'nearest');
  });

  const rearrange = useMovedItems(gridRef, arrangement, { anchorOf: cardBodyOf, resized: frameFollows });
  const cardBodyRef = useCallback((body: HTMLDivElement | null) => (body ? observeCardBody(body, rearrange) : undefined), [rearrange]);

  const translate = useT();
  const labelOf = (id: DashboardCardId) => DASHBOARD_CARDS[id].label;
  const positionText = (id: DashboardCardId, list: readonly DashboardCardId[] = order) =>
    t('layoutGrid.position', { index: list.indexOf(id) + 1, total: list.length });

  const moveBy = (id: DashboardCardId, target: number) => {
    const current = order.indexOf(id);
    const to = Math.max(0, Math.min(order.length - 1, target));
    if (to === current) return;
    const next = [...order];
    next.splice(current, 1);
    next.splice(to, 0, id);
    refocusRef.current = id;
    onMove(id, to);
    setAnnouncement(t('layoutGrid.positionAnnounce', {
      label: labelOf(id),
      index: next.indexOf(id) + 1,
      total: next.length,
    }));
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, id: DashboardCardId) => {
    const index = order.indexOf(id);
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (grabbed?.id === id) {
        setGrabbed(null);
        setAnnouncement(t('layoutGrid.dropped', { label: labelOf(id), position: positionText(id) }));
      } else {
        setGrabbed({ id, from: index });
        setAnnouncement(t('layoutGrid.grabbed', { label: labelOf(id), position: positionText(id) }));
      }
      return;
    }
    if (event.key === 'Escape' && grabbed?.id === id) {
      event.preventDefault();
      event.stopPropagation();
      if (grabbed.from !== index) {
        refocusRef.current = id;
        onMove(id, grabbed.from);
      }
      setGrabbed(null);
      setAnnouncement(t('layoutGrid.moveCanceled', { label: labelOf(id), index: grabbed.from + 1 }));
      return;
    }
    if (grabbed?.id !== id) return;
    const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1
      : event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : 0;
    if (step) { event.preventDefault(); moveBy(id, index + step); return; }
    if (event.key === 'Home') { event.preventDefault(); moveBy(id, 0); return; }
    if (event.key === 'End') { event.preventDefault(); moveBy(id, order.length - 1); }
  };

  const handleBlur = (id: DashboardCardId) => {
    // 移动途中节点被挪动造成的失焦不算放下。
    if (refocusRef.current === id) return;
    if (grabbed?.id === id) setGrabbed(null);
  };

  // 拖动时名牌贴着指针走，卡片留在原位，落点画在目标卡片边上；松手才重排，命中测试不会被移动中的卡片干扰。
  // 严格按起拖 pointerId 隔离，并在退出编辑、卸载、pointercancel 或 lostpointercapture 时幂等终止。
  const startPointerDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: DashboardCardId) => {
    if (event.button !== 0 || !editingRef.current) return;
    event.preventDefault();
    activeDragCleanupRef.current?.();
    const handle = event.currentTarget;
    const activePointerId = event.pointerId;
    try {
      handle.setPointerCapture?.(activePointerId);
    } catch {
      // 合成事件或不支持 pointer capture 的环境忽略
    }
    const grid = handle.closest('.dashboard-layout-grid');
    const scroller = handle.closest('.app-content');
    const chip = handle.querySelector<HTMLElement>('.dashboard-layout-chip');
    const start = { x: event.clientX, y: event.clientY, scroll: scroller?.scrollTop ?? 0 };
    let pointer = { x: event.clientX, y: event.clientY };
    let edgeScroll = 0;
    let target: { id: DashboardCardId; after: boolean; axis: 'x' | 'y' } | null = null;
    let finished = false;
    setGrabbed(null);
    setDraggingId(id);
    const place = () => {
      if (!chip) return;
      const scrolled = (scroller?.scrollTop ?? 0) - start.scroll;
      chip.style.transform = `translate(${pointer.x - start.x}px, ${pointer.y - start.y + scrolled}px)`;
    };
    const scrollNearEdge = (now: number, last = now) => {
      edgeScroll = 0;
      if (finished || !scroller) return;
      const box = scroller.getBoundingClientRect();
      const past = Math.min(0, pointer.y - box.top - EDGE_SCROLL_PX) + Math.max(0, pointer.y - box.bottom + EDGE_SCROLL_PX);
      if (past === 0) return;
      const pace = Math.max(-1, Math.min(1, past / EDGE_SCROLL_PX));
      scroller.scrollTop += pace * EDGE_SCROLL_SPEED * (now - last);
      edgeScroll = requestAnimationFrame(next => scrollNearEdge(next, now));
    };
    const onScroll = () => { place(); findTarget(); };
    const onPointerMove = (move: PointerEvent) => {
      if (move.pointerId !== activePointerId || !editingRef.current) return;
      pointer = { x: move.clientX, y: move.clientY };
      place();
      findTarget();
      if (edgeScroll === 0) scrollNearEdge(performance.now());
    };
    const findTarget = () => {
      const elements = Array.from(grid?.querySelectorAll<HTMLElement>('[data-layout-card]') ?? []);
      const hit = elements.find(element => {
        const rect = element.getBoundingClientRect();
        return pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
      });
      if (!hit) return;
      // 拖回自己身上：放弃之前的落点，松手不改顺序。
      if (hit.dataset.layoutCard === id) {
        if (target) { target = null; setDropTarget(null); }
        return;
      }
      const rect = hit.getBoundingClientRect();
      // 按实际排版判断：独占一行（含窄窗口下退回全宽的半宽卡片）按上下半边，和别的卡片并排时按左右半边。
      const gridWidth = grid?.getBoundingClientRect().width ?? rect.width;
      const axis: 'x' | 'y' = rect.width >= gridWidth * 0.9 ? 'y' : 'x';
      const after = axis === 'x' ? pointer.x > rect.left + rect.width / 2 : pointer.y > rect.top + rect.height / 2;
      const next = { id: hit.dataset.layoutCard as DashboardCardId, after, axis };
      if (target && target.id === next.id && target.after === next.after) return;
      target = next;
      setDropTarget(next);
    };
    const cancelOrFinishDrag = (commit: boolean) => {
      if (finished) return;
      finished = true;
      if (activeDragCleanupRef.current === abortDrag) {
        activeDragCleanupRef.current = null;
      }
      cancelAnimationFrame(edgeScroll);
      scroller?.removeEventListener('scroll', onScroll);
      // 名牌从指针松开的地方滑回自己的卡片；卡片若换了位置，也同时滑过去。
      const held = chip?.style.transform;
      const timing = held ? motionTiming('--motion-indicator', '--ease-out-expo') : null;
      if (chip) chip.style.transform = '';
      if (chip && held && timing) chip.animate([{ transform: held }, { transform: 'none' }], timing);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('keydown', onEscape, true);
      handle.removeEventListener('lostpointercapture', onLostCapture);
      try {
        if (handle.hasPointerCapture?.(activePointerId)) {
          handle.releasePointerCapture?.(activePointerId);
        }
      } catch {
        // 节点已卸载或未持有捕获时忽略
      }
      setDropTarget(null);
      setDraggingId(null);
      if (!commit || !editingRef.current || !target) return;
      const rest = order.filter(item => item !== id);
      const to = rest.indexOf(target.id) + (target.after ? 1 : 0);
      if (to === order.indexOf(id)) return;
      rest.splice(to, 0, id);
      onMove(id, to);
      setAnnouncement(t('layoutGrid.pointerMoved', { label: labelOf(id), position: positionText(id, rest) }));
    };
    const abortDrag = () => cancelOrFinishDrag(false);
    const onPointerUp = (up: PointerEvent) => {
      if (up.pointerId !== activePointerId) return;
      cancelOrFinishDrag(true);
    };
    const onPointerCancel = (cancel: PointerEvent) => {
      if (cancel.pointerId !== activePointerId) return;
      cancelOrFinishDrag(false);
    };
    const onLostCapture = (lost: PointerEvent) => {
      if (lost.pointerId !== activePointerId) return;
      cancelOrFinishDrag(false);
    };
    const onEscape = (key: KeyboardEvent) => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      key.stopPropagation();
      cancelOrFinishDrag(false);
    };
    activeDragCleanupRef.current = abortDrag;
    scroller?.addEventListener('scroll', onScroll);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('keydown', onEscape, true);
    handle.addEventListener('lostpointercapture', onLostCapture);
  };

  return (
    <div className="dashboard-layout" data-editing={editing ? (settled ? 'settled' : 'entering') : undefined}
      onAnimationEnd={event => { if ((event.target as Element).matches('.dashboard-layout-card-bar')) setSettled(true); }}>
      <div ref={gridRef} className="dashboard-layout-grid" role={editing ? 'list' : undefined} aria-label={editing ? translate('layoutGrid.gridLabel') : undefined}>
        {cards.map((item, index) => {
          const { id } = item;
          const content = contents.get(id) ?? null;
          if (!editing && (!item.visible || content === null)) return null;
          const label = labelOf(id);
          const widths = DASHBOARD_CARDS[id].widths;
          const lastVisible = item.visible && content !== null && shownCount <= 1;
          return (
            <div key={id} className="dashboard-layout-card" tabIndex={editing ? undefined : -1} data-layout-card={id} data-width={item.width}
              data-hidden={!item.visible || undefined} data-dragging={draggingId === id || undefined}
              data-grabbed={grabbed?.id === id || undefined}
              data-drop={dropTarget?.id === id ? (dropTarget.after ? 'after' : 'before') : undefined}
              data-drop-axis={dropTarget?.id === id ? dropTarget.axis : undefined} role={editing ? 'listitem' : undefined}>
              {editing && (
                <div className="dashboard-layout-card-bar">
                  <button
                    type="button"
                    className="dashboard-layout-handle"
                    ref={element => { if (element) handleRefs.current.set(id, element); else handleRefs.current.delete(id); }}
                    aria-label={translate('layoutGrid.moveHandle', { label, position: positionText(id) })}
                    aria-pressed={grabbed?.id === id}
                    aria-describedby="dashboard-layout-handle-hint"
                    onPointerDown={event => startPointerDrag(event, id)}
                    onKeyDown={event => handleKeyDown(event, id)}
                    onBlur={() => handleBlur(id)}
                  >
                    <span className="dashboard-layout-chip">
                      <GripVertical aria-hidden="true" />
                      <b className="overview-card-position" aria-hidden="true">{index + 1}</b>
                      <span>{label}</span>
                    </span>
                  </button>
                  {item.visible && widths.length > 1 && (
                    <WidthOptions label={translate('layoutGrid.widthGroup', { label })} widths={widths} width={item.width}
                      onWidth={width => onWidth(id, width)} />
                  )}
                  <button
                    type="button"
                    className="dashboard-layout-visibility"
                    disabled={lastVisible}
                    title={lastVisible ? translate('layoutGrid.keepOne') : undefined}
                    aria-label={lastVisible
                      ? translate('layoutGrid.keepOneLabel', { label })
                      : translate(item.visible ? 'layoutGrid.hideCard' : 'layoutGrid.showCard', { label })}
                    onClick={() => onVisible(id, !item.visible)}
                  >
                    <IconSwap icon={Eye} to={EyeOff} active={item.visible} />
                    <span>{translate(item.visible ? 'layoutGrid.hide' : 'layoutGrid.show')}</span>
                  </button>
                </div>
              )}
              {editing && !item.visible
                ? <p className="dashboard-layout-note">{translate('layoutGrid.hiddenNote')}</p>
                : content === null
                  ? <p className="dashboard-layout-note">{emptyNote(id)}</p>
                  : <div ref={cardBodyRef} className="dashboard-layout-card-body tl-held" data-held={isHeld?.(id) || undefined} inert={editing || undefined}>{content}</div>}
            </div>
          );
        })}
      </div>
      {!editing && shownCount === 0 && (
        <section className="panel empty-panel dashboard-layout-empty" aria-label={translate('layoutGrid.emptyAria')}>
          <div>
            <h2>{translate('layoutGrid.emptyTitle')}</h2>
            <p>{translate('layoutGrid.emptyBody')}</p>
          </div>
          {onEdit && <button type="button" className="secondary-inline" onClick={onEdit}>{translate('layoutGrid.editLayout')}</button>}
        </section>
      )}
      {editing && <p id="dashboard-layout-handle-hint" className="sr-only">{translate('layoutGrid.handleHint')}</p>}
      <div className="sr-only" role="status" aria-live="assertive">{announcement}</div>
    </div>
  );
}
