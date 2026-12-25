import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { Activity, CheckCircle, TriangleAlert, X } from 'lucide-react';
import type { ToastMessage, ToastType } from '../types';
import { t, useLang } from '../i18n';
import type { QueuedToast } from '../utils/toastQueue';
import { useExitTransition } from '../hooks/useExitTransition';

interface ToastProps {
  message: ToastMessage;
  pendingCount?: number;
  onDismiss?: () => void;
  onPauseChange?: (paused: boolean) => void;
}

const ICONS: Record<ToastType, typeof CheckCircle> = {
  success: CheckCircle,
  warning: TriangleAlert,
  error: TriangleAlert,
  info: Activity,
};

const ALERT_TYPES: ToastType[] = ['error', 'warning'];

/** 带按钮的提示多留一会儿，来得及点。 */
export function toastAutoDismissMs({ type, action }: ToastMessage): number {
  if (action) return 9000;
  return type === 'error' || type === 'warning' ? 6000 : 4200;
}

function isFocusableCandidate(element: HTMLElement | null): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if ('disabled' in element && Boolean((element as HTMLButtonElement).disabled)) return false;
  return element !== document.body;
}

export function Toast({ message, pendingCount = 0, onDismiss, onPauseChange }: ToastProps) {
  useLang();
  const rootRef = useRef<HTMLDivElement>(null);
  useExitTransition(rootRef);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const pausedRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onPauseChangeRef = useRef(onPauseChange);

  useEffect(() => {
    onPauseChangeRef.current = onPauseChange;
  }, [onPauseChange]);

  const syncPause = () => {
    const next = hoveredRef.current || focusedRef.current;
    if (next !== pausedRef.current) {
      pausedRef.current = next;
      onPauseChangeRef.current?.(next);
    }
  };

  useEffect(() => () => {
    if (pausedRef.current) {
      pausedRef.current = false;
      onPauseChangeRef.current?.(false);
    }
  }, []);

  const handleDismiss = () => {
    const root = rootRef.current;
    // 队列里还有下一条待播时，组件保留挂载并切到下一条，不抢走关闭按钮上的键盘焦点；
    // 关闭最后一条卸载时再归还先前焦点或回落 #main-content。
    if (pendingCount <= 0) {
      if (root && document.activeElement instanceof Node && root.contains(document.activeElement)) {
        const previous = previousFocusRef.current;
        let restored = false;
        if (isFocusableCandidate(previous) && !root.contains(previous)) {
          previous.focus();
          restored = document.activeElement === previous;
        }
        if (!restored) {
          const mainContent = document.getElementById('main-content');
          if (mainContent instanceof HTMLElement) {
            mainContent.focus({ preventScroll: true });
          }
        }
      }
      hoveredRef.current = false;
      focusedRef.current = false;
      syncPause();
    }
    onDismiss?.();
  };

  const Icon = ICONS[message.type];
  const role = ALERT_TYPES.includes(message.type) ? 'alert' : 'status';
  return (
    <div
      ref={rootRef}
      className={`toast toast-${message.type}`}
      role={role}
      onMouseEnter={() => {
        hoveredRef.current = true;
        syncPause();
      }}
      onMouseLeave={() => {
        hoveredRef.current = false;
        syncPause();
      }}
      onFocus={(event) => {
        if (
          event.relatedTarget instanceof HTMLElement
          && !event.currentTarget.contains(event.relatedTarget)
          && isFocusableCandidate(event.relatedTarget)
        ) {
          previousFocusRef.current = event.relatedTarget;
        }
        focusedRef.current = true;
        syncPause();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          focusedRef.current = false;
          syncPause();
        }
      }}
    >
      <Icon className="toast-icon h-4 w-4" aria-hidden="true" />
      <span>{message.text}</span>
      {message.action && (
        <button type="button" className="toast-action" onClick={message.action.run}>
          {message.action.label}
        </button>
      )}
      {pendingCount > 0 && (
        <span className="toast-pending" aria-label={t('ui.toastPending', { count: pendingCount })}>
          +{pendingCount}
        </span>
      )}
      {onDismiss && (
        <button
          type="button"
          className="toast-dismiss"
          aria-label={t('ui.dismissNotice')}
          title={t('ui.dismissNotice')}
          onClick={handleDismiss}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

const CONTROL_SELECTOR = 'button, a, input, select, textarea, summary, [role="button"], [role="switch"]';
const DIALOG_SELECTOR = '[aria-modal="true"]';
/** 提示与窗口边、与控件之间留出的空隙，同 `.toast` 的外边距。 */
const EDGE_GAP = 16;

interface ToastRegionProps extends Omit<ComponentProps<typeof Toast>, 'message'> {
  message: QueuedToast | null;
}

/**
 * 提示浮在内容上，不占版面，所以出现和消失都不推动页面。
 * 平时停在右下角；刚按下或正聚焦的控件就在那里时，这一条改停在顶栏下方，不挡住正在用的控件。
 */
export function ToastRegion({ message, ...toastProps }: ToastRegionProps) {
  const regionRef = useRef<HTMLDivElement>(null);
  // WebKit 点按钮不给焦点，只看 activeElement 会漏掉鼠标操作，所以另记最后一次按下的控件。
  const pressedRef = useRef<Element | null>(null);
  // 最后按的若是对话框里的按钮，它会跟着对话框消失；在用的仍是打开对话框的那一个。
  const openerRef = useRef<Element | null>(null);
  const [edge, setEdge] = useState<'bottom' | 'top'>('bottom');

  useEffect(() => {
    const remember = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest(CONTROL_SELECTOR) ?? null;
      if (control && regionRef.current?.contains(control)) return;
      pressedRef.current = control;
      if (!target?.closest(DIALOG_SELECTOR)) openerRef.current = control;
    };
    document.addEventListener('pointerdown', remember, true);
    return () => document.removeEventListener('pointerdown', remember, true);
  }, []);

  const messageId = message?.id;
  useLayoutEffect(() => {
    const region = regionRef.current;
    const toast = region?.firstElementChild;
    const main = region?.parentElement;
    if (messageId === undefined || !region || !toast || !main) return;
    const box = toast.getBoundingClientRect();
    const bottom = main.getBoundingClientRect().bottom;
    const top = bottom - box.height - EDGE_GAP * 2;
    const focused = document.activeElement?.closest(CONTROL_SELECTOR) ?? null;
    const pressed = pressedRef.current?.isConnected === false ? openerRef.current : pressedRef.current;
    const covered = [pressed, focused].some((control) => {
      if (!control || region.contains(control)) return false;
      const rect = control.getBoundingClientRect();
      return rect.width > 0 && rect.bottom > top && rect.top < bottom && rect.right > box.left - EDGE_GAP && rect.left < box.right + EDGE_GAP;
    });
    setEdge(covered ? 'top' : 'bottom');
  }, [messageId]);

  return (
    <div ref={regionRef} className="toast-region" data-edge={edge} aria-live="polite" aria-atomic="true">
      {message && <Toast message={message} {...toastProps} />}
    </div>
  );
}
