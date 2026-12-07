import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { DASHBOARD_CARD_WIDTH_LABELS, type DashboardCardId, type DashboardCardWidth } from '../utils/dashboardLayout';
import '../styles/dashboardDisplayPreferences.css';
import { t } from '../i18n';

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
  const visibleCount = items.filter(item => item.visible).length;
  const kindWord = t(kind === 'card' ? 'displayPref.kind.card' : 'displayPref.kind.source');
  // 分两条键而不是用「一{kind}」：中文要区分「一张」与「一个」。
  const keep = t(kind === 'card' ? 'displayPref.keepOne.card' : 'displayPref.keepOne.source');
  return <div className="dashboard-preference-list" aria-label={t('displayPref.listAria', { kind: kindWord })}>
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
        <button type="button" aria-label={t('displayPref.moveUp', { kind: kindWord, label: item.label })} disabled={index === 0} onClick={() => onMove(item.id, -1)}><ArrowUp /></button>
        <button type="button" aria-label={t('displayPref.moveDown', { kind: kindWord, label: item.label })} disabled={index === items.length - 1} onClick={() => onMove(item.id, 1)}><ArrowDown /></button>
      </div>
    </div>)}
  </div>;
}

const DIALOG_FOCUSABLE_SELECTOR = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

function tryFocusElement(element: HTMLElement | null | undefined): boolean {
  if (!element || !element.isConnected) return false;
  if ('disabled' in element && Boolean((element as HTMLButtonElement).disabled)) return false;
  element.focus();
  return document.activeElement === element;
}

function isPointerTargetFocusable(target: EventTarget | null, dialog: HTMLElement | null): boolean {
  if (!(target instanceof Element) || !dialog || !dialog.contains(target)) return false;
  const focusable = target.closest(DIALOG_FOCUSABLE_SELECTOR);
  return focusable !== null && dialog.contains(focusable);
}

export function DashboardDisplayPreferencesDialog(props: DashboardDisplayPreferencesDialogProps) {
  const { open, onClose, onReset } = props;
  const [activePanel, setActivePanel] = useState<'modules' | 'sources'>('modules');
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);
  const resetCancelRef = useRef<HTMLButtonElement>(null);
  const resetConfirmGroupRef = useRef<HTMLSpanElement>(null);
  const confirmingResetRef = useRef(false);
  const resettingRef = useRef(false);
  const pointerInsideResetRef = useRef(false);
  const pendingResetFocusRef = useRef<'cancel' | 'trigger' | 'trigger-async' | 'restore-if-lost' | null>(null);
  const tabRefs = useRef<Record<'modules' | 'sources', HTMLButtonElement | null>>({ modules: null, sources: null });

  const restoreFocusInDialog = useCallback(() => {
    if (tryFocusElement(resetTriggerRef.current)) return;
    if (tryFocusElement(doneRef.current)) return;
    if (tryFocusElement(closeRef.current)) return;
    tryFocusElement(dialogRef.current);
  }, []);

  const dismissResetConfirm = useCallback((mode: 'none' | 'trigger' | 'restore-if-lost' = 'none') => {
    if (resettingRef.current) return;
    pendingResetFocusRef.current = mode === 'none' ? null : mode;
    confirmingResetRef.current = false;
    setConfirmingReset(false);
  }, []);

  const cancelResetConfirm = useCallback(() => {
    if (resettingRef.current) return;
    pendingResetFocusRef.current = 'trigger';
    confirmingResetRef.current = false;
    setConfirmingReset(false);
  }, []);

  const requestResetConfirm = useCallback(() => {
    if (resettingRef.current) return;
    pendingResetFocusRef.current = 'cancel';
    confirmingResetRef.current = true;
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
      confirmingResetRef.current = false;
      setConfirmingReset(false);
    }
  }, [onReset]);

  useEffect(() => {
    if (!open) {
      confirmingResetRef.current = false;
      resettingRef.current = false;
      pendingResetFocusRef.current = null;
      setConfirmingReset(false);
      setResetting(false);
      return;
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (confirmingResetRef.current) {
          event.preventDefault();
          event.stopPropagation();
          cancelResetConfirm();
          return;
        }
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR) || []);
      if (!focusable.length) return;
      const index = focusable.indexOf(document.activeElement as HTMLElement);
      if (index === -1) {
        event.preventDefault();
        focusable[event.shiftKey ? focusable.length - 1 : 0].focus();
        return;
      }
      if ((!event.shiftKey && index === focusable.length - 1) || (event.shiftKey && index === 0)) {
        event.preventDefault();
        focusable[event.shiftKey ? focusable.length - 1 : 0].focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); previous?.focus(); };
  }, [open, onClose, cancelResetConfirm]);

  useEffect(() => {
    if (!open || !confirmingReset) return undefined;
    let resetTimer: number | null = null;
    const clearInsideFlag = () => {
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
      pointerInsideResetRef.current = false;
    };
    const onPointerDown = (event: Event) => {
      if (resettingRef.current) return;
      const group = resetConfirmGroupRef.current;
      const dialog = dialogRef.current;
      if (!(event.target instanceof Node) || !group) return;
      if (group.contains(event.target)) {
        pointerInsideResetRef.current = true;
        if (resetTimer !== null) window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(clearInsideFlag, 0);
      } else {
        clearInsideFlag();
        // 点击遮罩外层会走 onClose；点击弹窗内不可聚焦目标（空白区/禁用控件）时，
        // 原按钮卸载会让焦点掉到 BODY，须显式归还到弹窗内稳定控件；点击可聚焦目标时
        // 仅在浏览器未交接焦点时兜底救回，不抢合法控件的焦点。
        if (!dialog || !dialog.contains(event.target)) {
          dismissResetConfirm('none');
        } else if (isPointerTargetFocusable(event.target, dialog)) {
          dismissResetConfirm('restore-if-lost');
        } else {
          dismissResetConfirm('trigger');
        }
      }
    };
    const onFocusIn = (event: Event) => {
      if (resettingRef.current || pointerInsideResetRef.current) return;
      const group = resetConfirmGroupRef.current;
      if (event.target instanceof Node && group && !group.contains(event.target)) {
        dismissResetConfirm('none');
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      clearInsideFlag();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [open, confirmingReset, dismissResetConfirm]);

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
  }, [confirmingReset, restoreFocusInDialog]);

  const selectPanel = (panel: 'modules' | 'sources', focus = false) => {
    if (focus) tabRefs.current[panel]?.focus();
    setActivePanel(panel);
  };
  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    selectPanel(activePanel === 'modules' ? 'sources' : 'modules', true);
  };
  if (!open) return null;
  const dialog = <div className="modal-overlay dashboard-preferences-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className="modal-content dashboard-preferences-dialog" role="dialog" aria-modal="true" aria-labelledby="dashboard-preferences-title" tabIndex={-1}>
      <header className="modal-header dashboard-preferences-header"><div><SlidersHorizontal aria-hidden="true" /><h2 id="dashboard-preferences-title">{t('displayPref.title')}</h2><p>{t('displayPref.description')}</p></div>
        <button ref={closeRef} type="button" className="modal-close" aria-label={t('displayPref.close')} onClick={onClose}><X /></button></header>
      <div className="dashboard-preferences-tabs" role="tablist" aria-label={t('displayPref.tabsAria')}>
        <button ref={element => { tabRefs.current.modules = element; }} type="button" role="tab" id="dashboard-preferences-modules-tab"
          aria-selected={activePanel === 'modules'} aria-controls="dashboard-preferences-modules-panel" tabIndex={activePanel === 'modules' ? 0 : -1}
          onClick={() => selectPanel('modules')} onKeyDown={handleTabKeyDown}>{t('displayPref.tab.modules')}</button>
        <button ref={element => { tabRefs.current.sources = element; }} type="button" role="tab" id="dashboard-preferences-sources-tab"
          aria-selected={activePanel === 'sources'} aria-controls="dashboard-preferences-sources-panel" tabIndex={activePanel === 'sources' ? 0 : -1}
          onClick={() => selectPanel('sources')} onKeyDown={handleTabKeyDown}>{t('displayPref.tab.sources')}</button>
      </div>
      <section className="dashboard-preferences-panel" role="tabpanel" id={`dashboard-preferences-${activePanel}-panel`}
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
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              cancelResetConfirm();
            }}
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
              {resetting ? t('displayPref.resetting') : t('displayPref.resetConfirm')}
            </button>
          </span>
        ) : (
          <button
            ref={resetTriggerRef}
            type="button"
            className="ghost-inline"
            onClick={requestResetConfirm}
          >
            <RotateCcw />{t('displayPref.reset')}
          </button>
        )}
        <button ref={doneRef} type="button" className="secondary-inline" onClick={onClose}>{t('displayPref.done')}</button>
      </footer>
    </section>
  </div>;

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
