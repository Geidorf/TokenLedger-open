import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import '../styles/dashboardDisplayPreferences.css';
import { t } from '../i18n';
import { FOCUSABLE_SELECTOR, focusablesWithin } from '../utils/focusTrap';
import { watchOutsidePress } from '../utils/outsidePress';
import { useModalDialogFocus } from '../hooks/useModalDialogFocus';
import { useMovedItems } from '../hooks/useMovedItems';
import { ActionLabel } from './ActionLabel';
import { useExitTransition } from '../hooks/useExitTransition';
import { MoveButtons } from './MoveButtons';

export interface DisplayPreferenceItem {
  id: string;
  label: string;
  visible: boolean;
}

/**
 * 概览里显示哪些额度来源、按什么顺序。卡片本身的显示、宽度与顺序在「编辑布局」里调，
 * 这里不再有第二份（评审 I6）；入口在编辑布局的工具条里。
 */
interface DashboardDisplayPreferencesDialogProps {
  open: boolean;
  sources: DisplayPreferenceItem[];
  onClose: () => void;
  onReset: () => void | Promise<void>;
  onSourceVisible: (id: string, visible: boolean) => void;
  onSourceMove: (id: string, direction: -1 | 1) => void;
}

function PreferenceRows({ items, onVisible, onMove }: {
  items: DisplayPreferenceItem[];
  onVisible: (id: string, visible: boolean) => void; onMove: (id: string, direction: -1 | 1) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useMovedItems(listRef, items.map(item => item.id).join());
  const visibleCount = items.filter(item => item.visible).length;
  const keep = t('displayPref.keepOne.source');
  return <div ref={listRef} className="dashboard-preference-list" aria-label={t('displayPref.listAria')}>
    {items.map((item, index) => <div className="dashboard-preference-row" key={item.id}>
      <button type="button" className="dashboard-preference-toggle" role="switch" aria-checked={item.visible}
        disabled={item.visible && visibleCount === 1}
        title={item.visible && visibleCount === 1 ? keep : undefined}
        aria-label={item.visible && visibleCount === 1
          ? t('displayPref.onlyOne', { keep, label: item.label })
          : t('displayPref.visibilityToggle', { action: item.visible ? t('displayPref.hide') : t('displayPref.show'), label: item.label })}
        onClick={() => onVisible(item.id, !item.visible)}>
        <span aria-hidden="true">{item.visible ? t('displayPref.show') : t('displayPref.hide')}</span>
      </button>
      <span className="dashboard-preference-label">{item.label}</span>
      <div className="dashboard-preference-move">
        <MoveButtons index={index} count={items.length} onMove={(by) => onMove(item.id, by)}
          up={t('displayPref.moveUp', { label: item.label })}
          down={t('displayPref.moveDown', { label: item.label })} />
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

export function DashboardDisplayPreferencesDialog({ open, ...props }: DashboardDisplayPreferencesDialogProps) {
  return open ? <PreferencesDialog {...props} /> : null;
}

function PreferencesDialog(props: Omit<DashboardDisplayPreferencesDialogProps, 'open'>) {
  const { onClose, onReset } = props;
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

  const { dialogRef, cancelRef: closeRef } = useModalDialogFocus({
    onEscape: () => (confirmingReset ? cancelResetConfirm() : onClose()),
    // 逐个走而不是只在首尾环绕：焦点意外落到弹窗外时，下一次 Tab 也收回弹窗里。
    tabSequence: focusablesWithin,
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

  const dialog = <div ref={overlayRef} className="modal-overlay dashboard-preferences-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className="modal-content dashboard-preferences-dialog" role="dialog" aria-modal="true" aria-labelledby="dashboard-preferences-title" tabIndex={-1}>
      <header className="modal-header dashboard-preferences-header"><div><SlidersHorizontal aria-hidden="true" /><h2 id="dashboard-preferences-title">{t('displayPref.title')}</h2><p>{t('displayPref.description')}</p></div>
        <button ref={closeRef} type="button" className="modal-close" aria-label={t('displayPref.close')} onClick={onClose}><X aria-hidden="true" /></button></header>
      <section className="dashboard-preferences-panel" aria-labelledby="dashboard-preferences-title">
        {props.sources.length
          ? <PreferenceRows items={props.sources} onVisible={props.onSourceVisible} onMove={props.onSourceMove} />
          : <p className="dashboard-preferences-empty">{t('displayPref.emptySources')}</p>}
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
