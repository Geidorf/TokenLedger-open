import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ListTree } from 'lucide-react';
import { useLang } from '../../i18n';
import { DASHBOARD_CARDS, type DashboardCardId } from '../../utils/dashboardLayout';

const english: Record<DashboardCardId, string> = {
  metrics: 'Metrics', quotaHighlights: 'Quota highlights', trend: 'Trend', quota: 'Quota details',
  split: 'Breakdown', anomaly: 'Anomalies', budget: 'Budget', insights: 'Spend insights',
  context: 'Context mix', temporal: 'Time of usage', heatmap: 'Heatmap', tools: 'Agent usage',
};

// 仅在展开/选择时查询所属看板，不订阅图表更新。DOM 顺序即用户排序，
// 空卡（含异步载入后返回 null 的卡片）和隐藏卡不应成为目的地。
function availableCards(root: HTMLElement) {
  const cards = root.closest('.dashboard-stack')?.querySelectorAll<HTMLElement>(
    '.dashboard-layout-grid > [data-layout-card]:not([data-hidden]):not([data-empty])',
  );
  return Array.from(cards ?? []).filter(card => card.querySelector('.dashboard-layout-card-body')?.childElementCount);
}

export function DashboardJump() {
  const en = useLang() === 'en';
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [items, setItems] = useState<DashboardCardId[] | null>(null);
  const open = items !== null;
  const title = en ? 'Jump to card' : '定位卡片';

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setItems(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function jump(id: DashboardCardId) {
    const target = rootRef.current && availableCards(rootRef.current).find(card => card.dataset.layoutCard === id);
    setItems(null);
    if (!target) {
      buttonRef.current?.focus();
      return;
    }
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', inline: 'nearest' });
  }

  return (
    <div className="dashboard-jump" ref={rootRef}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setItems(null); }}
      onKeyDown={event => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setItems(null);
          buttonRef.current?.focus();
        }
      }}>
      <button type="button" className="ghost-inline" ref={buttonRef} aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={event => setItems(open ? null : availableCards(event.currentTarget).map(card => card.dataset.layoutCard as DashboardCardId))}>
        <ListTree size={16} aria-hidden="true" />{title}<ChevronDown size={13} aria-hidden="true" />
      </button>
      {items && (
        <div className="dashboard-jump-panel" id={panelId} role="group" aria-label={title}>
          {!items.length && <span>{en ? 'No visible cards' : '当前没有可定位的卡片'}</span>}
          {items.map((id, index) => (
            <button key={id} type="button" onClick={() => jump(id)}>
              <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              {en ? english[id] : DASHBOARD_CARDS[id].label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
