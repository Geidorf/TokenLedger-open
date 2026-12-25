import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, CircleGauge, LayoutGrid, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useMovedItems } from '../../hooks/useMovedItems';
import { useSegmentedIndicator } from '../../hooks/useSegmentedIndicator';
import { MAX_DASHBOARD_LAYOUTS, MAX_DASHBOARD_LAYOUT_NAME, type DashboardLayout } from '../../utils/dashboardLayout';
import { useT } from '../../i18n';

interface LayoutSwitcherProps {
  layouts: DashboardLayout[];
  activeId: string;
  onSwitch: (id: string) => void;
}

/** 布局切换：一组单选按钮，方向键在布局间移动并立即切换。 */
export function DashboardLayoutSwitcher({ layouts, activeId, onSwitch }: LayoutSwitcherProps) {
  const t = useT();
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const indicatorRef = useSegmentedIndicator<HTMLDivElement>();
  if (layouts.length < 2) return null;
  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = layouts[(index + step + layouts.length) % layouts.length];
    onSwitch(next.id);
    refs.current.get(next.id)?.focus();
  };
  return (
    <div ref={indicatorRef} className="segmented dashboard-layout-switcher tl-seg" role="radiogroup" aria-label={t('layoutBar.switcherAria')}>
      {layouts.map((layout, index) => (
        <button
          key={layout.id}
          ref={element => { if (element) refs.current.set(layout.id, element); else refs.current.delete(layout.id); }}
          type="button"
          role="radio"
          aria-checked={layout.id === activeId}
          tabIndex={layout.id === activeId ? 0 : -1}
          onClick={() => onSwitch(layout.id)}
          onKeyDown={event => onKeyDown(event, index)}
        >
          {layout.name}
        </button>
      ))}
    </div>
  );
}

interface LayoutToolbarProps {
  layout: DashboardLayout;
  layoutCount: number;
  onRename: (name: string) => void;
  onAdd: (name: string) => void;
  onDelete: () => void;
  onReset: () => void;
  onDone: () => void;
  /** 打开「额度来源显示」：概览里显示哪些额度来源、按什么顺序。不传就没有这一项。 */
  onOpenQuotaSources?: () => void;
}

/** 编辑模式的工具条：改名、另存为新布局、删除、额度来源、恢复默认、完成。 */
export function DashboardLayoutToolbar({ layout, layoutCount, onRename, onAdd, onDelete, onReset, onDone, onOpenQuotaSources }: LayoutToolbarProps) {
  const t = useT();
  const nameId = useId();
  const [name, setName] = useState(layout.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const doneRef = useRef<HTMLButtonElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  useMovedItems(actionsRef, String(confirmDelete));
  useEffect(() => { setName(layout.name); setConfirmDelete(false); }, [layout.id, layout.name]);
  const commitName = () => {
    if (name.trim() && name.trim() !== layout.name) onRename(name);
    else setName(layout.name);
  };
  const full = layoutCount >= MAX_DASHBOARD_LAYOUTS;
  return (
    <div className="dashboard-layout-toolbar" role="region" aria-label={t('layoutBar.editorAria')}>
      <div className="dashboard-layout-toolbar-title">
        <LayoutGrid aria-hidden="true" />
        <label htmlFor={nameId}>{t('layoutBar.nameLabel')}</label>
        <input
          id={nameId}
          className="dashboard-layout-name"
          value={name}
          maxLength={MAX_DASHBOARD_LAYOUT_NAME}
          onChange={event => setName(event.target.value)}
          onBlur={commitName}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); commitName(); }
            if (event.key === 'Escape') { event.preventDefault(); setName(layout.name); }
          }}
        />
      </div>
      <p className="dashboard-layout-toolbar-hint">{t('layoutBar.hint')}</p>
      <div ref={actionsRef} className="dashboard-layout-toolbar-actions">
        <button type="button" className="ghost-inline" disabled={full}
          title={full ? t('layoutBar.maxTitle', { count: MAX_DASHBOARD_LAYOUTS }) : undefined}
          onClick={() => onAdd(t('layoutBar.copyName', { name: layout.name }))}>
          <Plus aria-hidden="true" />{t('layoutBar.saveAs')}
        </button>
        {confirmDelete
          ? <span className="dashboard-layout-confirm" role="group" aria-label={t('layoutBar.confirmDeleteAria', { name: layout.name })}>
            <button type="button" className="danger-inline" onClick={() => { setConfirmDelete(false); onDelete(); doneRef.current?.focus(); }}>{t('layoutBar.deleteConfirm')}</button>
            <button type="button" className="ghost-inline" onClick={() => setConfirmDelete(false)}>{t('ui.cancel')}</button>
          </span>
          : <button type="button" className="ghost-inline" disabled={layoutCount <= 1}
            title={layoutCount <= 1 ? t('layoutBar.minTitle') : undefined}
            onClick={() => setConfirmDelete(true)}>
            <Trash2 aria-hidden="true" />{t('layoutBar.delete')}
          </button>}
        {onOpenQuotaSources && (
          <button type="button" className="ghost-inline" aria-haspopup="dialog" onClick={onOpenQuotaSources}>
            <CircleGauge aria-hidden="true" />{t('layoutBar.quotaSources')}
          </button>
        )}
        <button type="button" className="ghost-inline" onClick={onReset}><RotateCcw aria-hidden="true" />{t('layoutBar.reset')}</button>
        <button ref={doneRef} type="button" className="secondary-inline" onClick={onDone}><Check aria-hidden="true" />{t('layoutBar.done')}</button>
      </div>
    </div>
  );
}
