import { useEffect, useRef } from 'react';
import { Activity, CheckCircle, TriangleAlert, X } from 'lucide-react';
import type { ToastMessage, ToastType } from '../types';
import { t, useLang } from '../i18n';

interface ToastProps {
  message: ToastMessage;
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

export function toastAutoDismissMs(type: ToastType): number {
  return type === 'error' || type === 'warning' ? 6000 : 4200;
}

function isFocusableCandidate(element: HTMLElement | null): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if ('disabled' in element && Boolean((element as HTMLButtonElement).disabled)) return false;
  return element !== document.body;
}

export function Toast({ message, onDismiss, onPauseChange }: ToastProps) {
  useLang();
  const rootRef = useRef<HTMLDivElement>(null);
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

export default Toast;
