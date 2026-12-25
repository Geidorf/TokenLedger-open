import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { DASHBOARD_CARD_WIDTH_LABELS, type DashboardCardId, type DashboardCardWidth } from '../utils/dashboardLayout';
import '../styles/dashboardDisplayPreferences.css';
import { t } from '../i18n';
import { FOCUSABLE_SELECTOR, focusablesWithin } from '../utils/focusTrap';
import { watchOutsidePress } from '../utils/outsidePress';
import { useModalDialogFocus } from '../hooks/useModalDialogFocus';
import { useMovedItems } from '../hooks/useMovedItems';
import { useSegmentedIndicator } from '../hooks/useSegmentedIndicator';
import { ActionLabel } from './ActionLabel';
import { useExitTransition } from '../hooks/useExitTransition';
import { MoveButtons } from './MoveButtons';

export interface DisplayPreferenceItem {
  id: string;
  label: string;
  visible: boolean;
  /** 只有首页卡片有宽度。 */
  width?: DashboardCardWidth;
  widths?: readonly DashboardCardWidth[];
}

interface DashboardDisplayPreferencesDialogProps {
  open: boolean;
  modules: DisplayPreferenceItem[];
  sources: DisplayPreferenceItem[];
  onClose: () => void;
  onReset: () => void | Promise<void>;
  onModuleVisible: (id: DashboardCardId, visible: boolean) => void;
  onModuleMove: (id: DashboardCardId, direction: -1 | 1) => void;
  onModuleWidth: (id: DashboardCardId, width: DashboardCardWidth) => void;
  onSourceVisible: (id: string, visible: boolean) => void;
  onSourceMove: (id: string, direction: -1 | 1) => void;
}

function PreferenceRows({ kind, items, onVisible, onMove, onWidth }: {
  kind: 'card' | 'source'; items: DisplayPreferenceItem[];
  onVisible: (id: string, visible: boolean) => void; onMove: (id: string, direction: -1 | 1) => void;
  onWidth?: (id: string, width: DashboardCardWidth) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useMovedItems(listRef, items.map(item => item.id).join());
  const visibleCount = items.filter(item => item.visible).length;
  const kindWord = t(kind === 'card' ? 'displayPref.kind.card' : 'displayPref.kind.source');
  // 分两条键而不是用「一{kind}」：中文要区分「一张」与「一个」。
  const keep = t(kind === 'card' ? 'displayPref.keepOne.card' : 'displayPref.keepOne.source');
  return <div ref={listRef} className="dashboard-preference-list" aria-label={t('displayPref.listAria', { kind: kindWord })}>
    {items.map((item, index) => <div className="dashboard-preference-row" key={item.id}>
      <button type="button" className="dashboard-preference-toggle" role="switch" aria-checked={item.visible}
        disabled={item.visible && visibleCount === 1}
        title={item.visible && visibleCount === 1 ? keep : undefined}
        aria-label={item.visible && visibleCount === 1
          ? t('displayPref.onlyOne', { keep, label: item.label })
          : t('displayPref.visibilityToggle', { action: item.visible ? t('displayPref.hide') : t('displayPref.show'), kind: kindWord, label: item.label })}
        onClick={() => onVisible(item.id, !item.visible)}>
        <span aria-hidden="true">{item.visible ? t('displayPref.show') : t('displayPref.hide')}</span>
      </button>
      <span className="dashboard-preference-label">{item.label}</span>
      {onWidth && item.widths && item.widths.length > 1 && item.visible && <select className="dashboard-preference-width"
        aria-label={t('displayPref.widthAria', { kind: kindWord, label: item.label })} value={item.width} onChange={event => onWidth(item.id, event.target.value as DashboardCardWidth)}>
        {item.widths.map(width => <option key={width} value={width}>{DASHBOARD_CARD_WIDTH_LABELS[width]}</option>)}
      </select>}
      <div className="dashboard-preference-move">
        <MoveButtons index={index} count={items.length} onMove={(by) => onMove(item.id, by)}
          up={t('displayPref.moveUp', { kind: kindWord, label: item.label })}
          down={t('displayPref.moveDown', { kind: kindWord, label: item.label })} />
      </div>
    </div>)}
  </div>;
}

function tryFocusElement(element: HTMLElement | null | undefined): boolean {
  if (!element || !element.isConnected) return false;
  if ('disabled' in element && Boolean((element as HTMLButtonElement).disabled)) return false;
  element.focus();
  return document.activeElement === element;
}

function isPointerTargetFocusable(target: EventTarget | null, dialog: HTMLElement | null): boolean {
  if (!(target instanceof Element) || !dialog || !dialog.contains(target)) return false;
  const focusable = target.closest(FOCUSABLE_SELECTOR);
  return focusable !== null && dialog.contains(focusable);
}

type PreferencePanel = 'modules' | 'sources';

/** 未选中的标签（tabindex=-1）由方向键到达，不占 Tab 的一站。 */
const tabStops = (dialog: HTMLElement) => focusablesWithin(dialog).filter(element => element.tabIndex >= 0);

/** 选中的标签跨开关保留；其余状态随弹窗卸载清空。 */
export function DashboardDisplayPreferencesDialog({ open, ...props }: DashboardDisplayPreferencesDialogProps) {
  const [activePanel, setActivePanel] = useState<PreferencePanel>('modules');
  return open ? <PreferencesDialog {...props} activePanel={activePanel} setActivePanel={setActivePanel} /> : null;
}

function PreferencesDialog(props: Omit<DashboardDisplayPreferencesDialogProps, 'open'> & {
  activePanel: PreferencePanel;
  setActivePanel: (panel: PreferencePanel) => void;
}) {
  const { onClose, onReset, activePanel, setActivePanel } = props;
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const doneRef = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  useExitTransition(overlayRef);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);
  const resetCancelRef = useRef<HTMLButtonElement>(null);
  const resetConfirmGroupRef = useRef<HTMLSpanElement>(null);
  const resettingRef = useRef(false);
  const pendingResetFocusRef = useRef<'cancel' | 'trigger' | 'trigger-async' | 'restore-if-lost' | null>(null);
  const tabRefs = useRef<Record<PreferencePanel, HTMLButtonElement | null>>({ modules: null, sources: null });
  const tabIndicatorRef = useSegmentedIndicator<HTMLDivElement>();
  // 随弹窗一起出现的那一页不再单独入场。
  const [switched, setSwitched] = useState(false);

  const { dialogRef, cancelRef: closeRef } = useModalDialogFocus({
    onEscape: () => (confirmingReset ? cancelResetConfirm() : onClose()),
    tabSequence: tabStops,
  });

  const restoreFocusInDialog = useCallback(() => {
    if (tryFocusElement(resetTriggerRef.current)) return;
    if (tryFocusElement(doneRef.current)) return;
    if (tryFocusElement(closeRef.current)) return;
    tryFocusElement(dialogRef.current);
  }, [closeRef, dialogRef]);

  const dismissResetConfirm = useCallback((mode: 'none' | 'trigger' | 'restore-if-lost' = 'none') => {
    if (resettingRef.current) return;
    pendingResetFocusRef.current = mode === 'none' ? null : mode;
    setConfirmingReset(false);
  }, []);

  const cancelResetConfirm = useCallback(() => {
    if (resettingRef.current) return;
    pendingResetFocusRef.current = 'trigger';
    setConfirmingReset(false);
  }, []);

  const requestResetConfirm = useCallback(() => {
    if (resettingRef.current) return;
    pendingResetFocusRef.current = 'cancel';
    setConfirmingReset(true);
  }, []);

  const handleConfirmReset = useCallback(async () => {
    if (resettingRef.current) return;
    resettingRef.current = true;
    setResetting(true);
    try {
      await onReset();
    } finally {
      resettingRef.current = false;
      setResetting(false);
      const active = document.activeElement;
      const group = resetConfirmGroupRef.current;
      const dialog = dialogRef.current;
      const mayRestore = !active
        || active === document.body
        || active === document.documentElement
        || (group !== null && group.contains(active))
        || (dialog !== null && active === dialog);
      pendingResetFocusRef.current = mayRestore ? 'trigger-async' : null;
        setConfirmingReset(false);
    }
  }, [dialogRef, onReset]);

  useEffect(() => {
    if (!confirmingReset) return undefined;
    return watchOutsidePress({
      group: () => resetConfirmGroupRef.current,
      isBusy: () => resettingRef.current,
      onPress: (target) => {
        const dialog = dialogRef.current;
        // 点击遮罩外层会走 onClose；点击弹窗内不可聚焦目标（空白区/禁用控件）时，
        // 原按钮卸载会让焦点掉到 BODY，须显式归还到弹窗内稳定控件；点击可聚焦目标时
        // 仅在浏览器未交接焦点时兜底救回，不抢合法控件的焦点。
        if (!dialog || !dialog.contains(target)) {
          dismissResetConfirm('none');
        } else if (isPointerTargetFocusable(target, dialog)) {
          dismissResetConfirm('restore-if-lost');
        } else {
          dismissResetConfirm('trigger');
        }
      },
      onFocus: () => dismissResetConfirm('none'),
    });
  }, [confirmingReset, dialogRef, dismissResetConfirm]);

  useEffect(() => {
    const pending = pendingResetFocusRef.current;
    if (!pending) return undefined;
    if (pending === 'cancel' && confirmingReset) {
      pendingResetFocusRef.current = null;
      tryFocusElement(resetCancelRef.current);
      return undefined;
    }
    if (!confirmingReset && pending === 'restore-if-lost') {
      pendingResetFocusRef.current = null;
      const timer = window.setTimeout(() => {
        const active = document.activeElement;
        const dialog = dialogRef.current;
        if (!dialog || !dialog.isConnected) return;
        if (!active || active === document.body || active === document.documentElement || !dialog.contains(active)) {
          restoreFocusInDialog();
        }
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if ((pending === 'trigger' || pending === 'trigger-async') && !confirmingReset) {
      pendingResetFocusRef.current = null;
      if (pending === 'trigger-async') {
        const active = document.activeElement;
        const dialog = dialogRef.current;
        if (active && active !== document.body && active !== document.documentElement && active !== dialog) {
          return undefined;
        }
      }
      restoreFocusInDialog();
    }
    return undefined;
  }, [confirmingReset, dialogRef, restoreFocusInDialog]);

  const selectPanel = (panel: PreferencePanel, focus = false) => {
    if (focus) tabRefs.current[panel]?.focus();
    setSwitched(true);
    setActivePanel(panel);
  };
  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    selectPanel(activePanel === 'modules' ? 'sources' : 'modules', true);
  };
  const dialog = <div ref={overlayRef} className="modal-overlay dashboard-preferences-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className="modal-content dashboard-preferences-dialog" role="dialog" aria-modal="true" aria-labelledby="dashboard-preferences-title" tabIndex={-1}>
      <header className="modal-header dashboard-preferences-header"><div><SlidersHorizontal aria-hidden="true" /><h2 id="dashboard-preferences-title">{t('displayPref.title')}</h2><p>{t('displayPref.description')}</p></div>
        <button ref={closeRef} type="button" className="modal-close" aria-label={t('displayPref.close')} onClick={onClose}><X aria-hidden="true" /></button></header>
      <div ref={tabIndicatorRef} className="dashboard-preferences-tabs tl-seg" role="tablist" aria-label={t('displayPref.tabsAria')}>
        <button ref={element => { tabRefs.current.modules = element; }} type="button" role="tab" id="dashboard-preferences-modules-tab"
          aria-selected={activePanel === 'modules'} aria-controls="dashboard-preferences-modules-panel" tabIndex={activePanel === 'modules' ? 0 : -1}
          onClick={() => selectPanel('modules')} onKeyDown={handleTabKeyDown}>{t('displayPref.tab.modules')}</button>
        <button ref={element => { tabRefs.current.sources = element; }} type="button" role="tab" id="dashboard-preferences-sources-tab"
          aria-selected={activePanel === 'sources'} aria-controls="dashboard-preferences-sources-panel" tabIndex={activePanel === 'sources' ? 0 : -1}
          onClick={() => selectPanel('sources')} onKeyDown={handleTabKeyDown}>{t('displayPref.tab.sources')}</button>
      </div>
      <section key={activePanel} className="dashboard-preferences-panel" data-switched={switched || undefined} role="tabpanel" id={`dashboard-preferences-${activePanel}-panel`}
        aria-labelledby={`dashboard-preferences-${activePanel}-tab`}>
        {activePanel === 'modules' ? <><h3>{t('displayPref.tab.modules')}</h3><p className="dashboard-preferences-note">{t('displayPref.modulesNote')}</p><PreferenceRows kind="card" items={props.modules} onVisible={(id, visible) => props.onModuleVisible(id as DashboardCardId, visible)} onMove={(id, direction) => props.onModuleMove(id as DashboardCardId, direction)} onWidth={(id, width) => props.onModuleWidth(id as DashboardCardId, width)} /></>
          : <><h3>{t('displayPref.tab.sources')}</h3>{props.sources.length ? <PreferenceRows kind="source" items={props.sources} onVisible={props.onSourceVisible} onMove={props.onSourceMove} /> : <p className="dashboard-preferences-empty">{t('displayPref.emptySources')}</p>}</>}
      </section>
      <footer className="dashboard-preferences-footer">
        {confirmingReset ? (
          <span
            ref={resetConfirmGroupRef}
            className="dashboard-preferences-reset-confirm"
            role="group"
            aria-label={t('displayPref.resetConfirmGroup')}
          >
            <button
              ref={resetCancelRef}
              type="button"
              className="ghost-inline"
              disabled={resetting}
              onClick={cancelResetConfirm}
            >
              {t('displayPref.resetCancel')}
            </button>
            <button
              type="button"
              className="danger-inline"
              disabled={resetting}
              aria-busy={resetting || undefined}
              onClick={() => void handleConfirmReset()}
            >
              <ActionLabel now={resetting && { text: t('displayPref.resetting') }}>{t('displayPref.resetConfirm')}</ActionLabel>
            </button>
          </span>
        ) : (
          <button
            ref={resetTriggerRef}
            type="button"
            className="ghost-inline"
            onClick={requestResetConfirm}
          >
            <RotateCcw size={15} aria-hidden="true" />{t('displayPref.reset')}
          </button>
        )}
        <button ref={doneRef} type="button" className="secondary-inline" onClick={onClose}>{t('displayPref.done')}</button>
      </footer>
    </section>
  </div>;

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
