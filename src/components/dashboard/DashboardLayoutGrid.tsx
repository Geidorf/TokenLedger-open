import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Eye, EyeOff, GripVertical } from 'lucide-react';
import { IconSwap } from '../ActionLabel';
import {
  DASHBOARD_CARDS,
  DASHBOARD_CARD_WIDTH_LABELS,
  type DashboardCardId,
  type DashboardCardWidth,
  type DashboardLayoutCard,
} from '../../utils/dashboardLayout';
import { MOTION_INDICATOR_FALLBACK_MS, prefersReducedMotion } from '../../utils/motion';
import { localized, t, useT } from '../../i18n';

interface DashboardLayoutGridProps {
  /** 当前布局里能渲染的卡片，已按布局顺序排好。 */
  cards: DashboardLayoutCard[];
  editing: boolean;
  /** 卡片内容；返回 null 表示这张卡片在当前范围或口径下没有内容。 */
  renderCard: (id: DashboardCardId) => ReactNode;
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

// WebKit 在懒加载的卡片内容后到时不一定会重新计算 :has(:empty)。
// 只监听单个 body 的直接子节点，不能让一次图表内部重绘触发整屏卡片扫描。
function observeCardBody(body: HTMLDivElement | null) {
  const card = body?.parentElement;
  if (!body || !card) return;
  const mark = () => card.toggleAttribute('data-empty', body.childElementCount === 0);
  mark();
  const observer = new MutationObserver(mark);
  observer.observe(body, { childList: true });
  return () => {
    observer.disconnect();
    card.removeAttribute('data-empty');
  };
}

/**
 * 概览卡片网格。查看时只排卡片；编辑时每张卡片上方多一条工具条：拖动手柄、宽度、显隐。
 * 手柄两种用法：鼠标或触控按住拖动；键盘聚焦后按空格或回车拿起，方向键移动，再按一次放下，Esc 放回原处。
 */
export function DashboardLayoutGrid({ cards, editing, renderCard, emptyNote, onMove, onVisible, onWidth, onEdit }: DashboardLayoutGridProps) {
  const [dropTarget, setDropTarget] = useState<{ id: DashboardCardId; after: boolean; axis: 'x' | 'y' } | null>(null);
  const [draggingId, setDraggingId] = useState<DashboardCardId | null>(null);
  const [grabbed, setGrabbed] = useState<{ id: DashboardCardId; from: number } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const handleRefs = useRef(new Map<DashboardCardId, HTMLButtonElement>());
  const refocusRef = useRef<DashboardCardId | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const prevRectsRef = useRef(new Map<string, DOMRect>());
  const prevOrderKeyRef = useRef('');
  const flipCleanupRef = useRef<Array<() => void>>([]);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  useEffect(() => {
    if (!editing) {
      activeDragCleanupRef.current?.();
      setGrabbed(null);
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
  const orderKey = cards.map(item => `${item.id}:${item.visible ? 1 : 0}:${item.width}`).join('|');

  // 键盘移动后 React 会挪动 DOM 节点，焦点可能丢；挪完把焦点放回同一个手柄。
  useLayoutEffect(() => {
    const id = refocusRef.current;
    if (!id) return;
    refocusRef.current = null;
    const handle = handleRefs.current.get(id);
    if (handle && document.activeElement !== handle) handle.focus();
  });

  // 编辑态卡片重排 / 改宽 / 显隐时的轻量 FLIP 过渡：只操作 transform，可被连续重排随时打断且绝不残留内联 transform。
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const clearInFlight = () => {
      for (const cleanup of flipCleanupRef.current) cleanup();
      flipCleanupRef.current = [];
    };
    clearInFlight();
    if (!grid || !editing) {
      prevRectsRef.current.clear();
      prevOrderKeyRef.current = '';
      return clearInFlight;
    }

    const elements = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-layout-card]'));
    // 先清理可能残余的内联变换，确保拿到真实终态几何坐标
    for (const el of elements) {
      el.style.transition = '';
      el.style.transform = '';
    }

    const nextRects = new Map<string, DOMRect>();
    for (const el of elements) {
      const id = el.dataset.layoutCard;
      if (id) nextRects.set(id, el.getBoundingClientRect());
    }

    const prevRects = prevRectsRef.current;
    const orderChanged = prevOrderKeyRef.current !== '' && prevOrderKeyRef.current !== orderKey;
    prevRectsRef.current = nextRects;
    prevOrderKeyRef.current = orderKey;

    if (!orderChanged || prefersReducedMotion()) return clearInFlight;

    const moved: Array<{ el: HTMLElement; dx: number; dy: number }> = [];
    for (const el of elements) {
      const id = el.dataset.layoutCard;
      if (!id) continue;
      const before = prevRects.get(id);
      const after = nextRects.get(id);
      if (!before || !after) continue;
      if (before.width === 0 && before.height === 0) continue;
      const dx = before.left - after.left;
      const dy = before.top - after.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      moved.push({ el, dx, dy });
    }

    if (moved.length === 0) return clearInFlight;

    for (const { el, dx, dy } of moved) {
      el.style.transition = 'none';
      el.style.transform = `translate3d(${Math.round(dx * 100) / 100}px, ${Math.round(dy * 100) / 100}px, 0)`;
    }
    // 强制一次同步回流，使初始位移生效后再启动归位过渡
    void grid.offsetHeight;

    let rafId: number | null = null;
    const cleanups: Array<() => void> = [];
    const startTransition = () => {
      rafId = null;
      for (const { el } of moved) {
        let done = false;
        let fallbackTimer: number | null = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          el.removeEventListener('transitionend', onEnd);
          el.removeEventListener('transitioncancel', onEnd);
          el.style.transition = '';
          el.style.transform = '';
        };
        const onEnd = (event: TransitionEvent) => {
          if (event.target === el && event.propertyName === 'transform') finish();
        };
        el.style.transition = 'transform var(--motion-indicator) var(--ease-out-expo)';
        el.style.transform = '';
        el.addEventListener('transitionend', onEnd);
        el.addEventListener('transitioncancel', onEnd);
        fallbackTimer = window.setTimeout(finish, MOTION_INDICATOR_FALLBACK_MS);
        cleanups.push(finish);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(startTransition);
    } else {
      startTransition();
    }

    flipCleanupRef.current = [
      () => {
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        for (const finish of cleanups) finish();
        for (const { el } of moved) {
          el.style.transition = '';
          el.style.transform = '';
        }
      },
    ];

    return clearInFlight;
  }, [editing, orderKey]);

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

  // 拖动时卡片不动，只在目标卡片边上画落点；松手才重排，命中测试不会被移动中的卡片干扰。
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
    let target: { id: DashboardCardId; after: boolean; axis: 'x' | 'y' } | null = null;
    let finished = false;
    setGrabbed(null);
    setDraggingId(id);
    const onPointerMove = (move: PointerEvent) => {
      if (move.pointerId !== activePointerId || !editingRef.current) return;
      const elements = Array.from(grid?.querySelectorAll<HTMLElement>('[data-layout-card]') ?? []);
      const hit = elements.find(element => {
        const rect = element.getBoundingClientRect();
        return move.clientX >= rect.left && move.clientX <= rect.right && move.clientY >= rect.top && move.clientY <= rect.bottom;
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
      const after = axis === 'x' ? move.clientX > rect.left + rect.width / 2 : move.clientY > rect.top + rect.height / 2;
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
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('keydown', onEscape, true);
    handle.addEventListener('lostpointercapture', onLostCapture);
  };

  return (
    <div className="dashboard-layout" data-editing={editing || undefined}>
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
                    <GripVertical aria-hidden="true" />
                    <b className="overview-card-position" aria-hidden="true">{index + 1}</b>
                    <span>{label}</span>
                  </button>
                  {item.visible && widths.length > 1 && (
                    <div className="segmented dashboard-layout-width" role="group" aria-label={translate('layoutGrid.widthGroup', { label })}>
                      {widths.map(width => (
                        <button key={width} type="button" aria-pressed={item.width === width}
                          aria-label={DASHBOARD_CARD_WIDTH_LABELS[width]} title={DASHBOARD_CARD_WIDTH_LABELS[width]}
                          onClick={() => onWidth(id, width)}>
                          {WIDTH_SHORT[width]}
                        </button>
                      ))}
                    </div>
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
                  : <div ref={observeCardBody} className="dashboard-layout-card-body" inert={editing || undefined}>{content}</div>}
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
