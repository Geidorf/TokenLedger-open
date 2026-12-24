import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Disclosure, DisclosureChevron } from '../Disclosure';
import { Switch } from '../Switch';
import { useMovedItems } from '../../hooks/useMovedItems';
import { t, useLang } from '../../i18n';
import { watchOutsidePress } from '../../utils/outsidePress';

interface SettingsSectionProps {
  id: string;
  title: string;
  saveMode?: "automatic" | "wallpaper" | "explicit";
  children: React.ReactNode;
}

/**
 * A settings section is only the anchor target + heading. Each section composes
 * its own cards/groups so we can mix rows, info cards, disclosures and danger
 * zones without forcing everything through one row container.
 */
const SETTINGS_SAVE_MESSAGES = {
  automatic: 'settingsTab.saveAutomatic',
  wallpaper: 'settingsTab.saveWallpaper',
  explicit: 'settingsTab.saveExplicit',
} as const;

export function SettingsSection({ id, title, saveMode, children }: SettingsSectionProps) {
  useLang();
  const titleId = `settings-${id}-title`;
  return (
    <section className="settings-section" id={`settings-${id}`} tabIndex={-1} aria-labelledby={titleId}>
      <h2 className="settings-section-title" id={titleId}>{title}</h2>
      {saveMode && <p className="settings-save-note">{t(SETTINGS_SAVE_MESSAGES[saveMode])}</p>}
      {children}
    </section>
  );
}

export function SettingsGroup({ children }: { children: React.ReactNode }) {
  return <div className="settings-group">{children}</div>;
}

/**
 * `description` 用于卡片标题不足以说清"这张卡管的是什么东西"的场合——例如桌面端
 * 两块挂件（托盘挂件 / 桌面小组件）光靠标题分不清，逐条开关的 hint 又只能解释
 * 单个开关的行为。省略时卡片外观与以前完全一致。
 */
export function SettingsCard({ title, description, children }: { title?: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="settings-card">
      {title && <h3 className="settings-card-title">{title}</h3>}
      {description && <p className="settings-card-description">{description}</p>}
      {children}
    </div>
  );
}

interface SettingsRowProps {
  label: string;
  hint?: string;
  hintId?: string;
  icon?: LucideIcon;
  children: React.ReactNode;
  danger?: boolean;
  wideControl?: boolean;
  busy?: boolean;
}

export function SettingsRow({ label, hint, hintId, icon: Icon, children, danger, wideControl, busy: rowBusy }: SettingsRowProps) {
  return (
    <div
      className={`settings-row ${danger ? 'settings-row-danger' : ''} ${wideControl ? 'settings-row-wide-control' : ''}`}
      aria-busy={rowBusy || undefined}
    >
      <div className="settings-row-main">
        {Icon && (
          <span className="settings-row-icon">
            <Icon className="h-3.5 w-3.5" />
          </span>
        )}
        <div className="min-w-0">
          <div className="settings-row-label">{label}</div>
          {hint && <div className="settings-row-hint" id={hintId}>{hint}</div>}
        </div>
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

interface SettingsToggleRowProps {
  label: string;
  hint?: string;
  icon: LucideIcon;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (checked: boolean) => void;
}

export function SettingsToggleRow({ label, hint, icon, checked, disabled, busy = false, onChange }: SettingsToggleRowProps) {
  useLang();
  const hintId = useId();
  return (
    <SettingsRow label={label} hint={hint} hintId={hint ? hintId : undefined} icon={icon}>
      <div className="settings-toggle-control">
        <Switch
          aria-label={label}
          aria-describedby={hint ? hintId : undefined}
          checked={checked}
          disabled={disabled}
          saving={busy}
          savingNote={t('settings.toggle.saving')}
          onChange={onChange}
        />
      </div>
    </SettingsRow>
  );
}

export function SettingsActionRow({ children, busy }: { children: React.ReactNode; busy?: boolean }) {
  return <div className="settings-action-row" aria-busy={busy || undefined}>{children}</div>;
}

interface InfoStatRowProps {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: LucideIcon;
}

/**
 * Read-only statistics presented as an information card. Deliberately not a
 * button and exposes no control affordance so assistive tech and pointer users
 * both read it as static data.
 */
export function InfoStatRow({ label, value, hint, icon: Icon }: InfoStatRowProps) {
  return (
    <div className="settings-info-card">
      {Icon && (
        <span className="settings-info-icon">
          <Icon className="h-3.5 w-3.5" />
        </span>
      )}
      <div className="settings-info-body">
        <div className="settings-info-label">{label}</div>
        <div className="settings-info-value">{value}</div>
        {hint && <div className="settings-info-hint">{hint}</div>}
      </div>
    </div>
  );
}

interface DisclosurePanelProps {
  title?: string;
  ariaLabel?: string;
  children: React.ReactNode;
  /**
   * When this number changes the panel expands itself once. Used to auto-reveal
   * the boundary text the first time the matching switch is turned on.
   */
  openSignal?: number;
  decorative?: boolean;
}

export function DisclosurePanel({ title = t('settings.disclosure.default'), ariaLabel, children, openSignal, decorative }: DisclosurePanelProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const lastSignal = useRef(openSignal);
  useEffect(() => {
    if (openSignal !== undefined && openSignal !== lastSignal.current) {
      lastSignal.current = openSignal;
      setOpen(true);
    }
  }, [openSignal]);
  return (
    <div className="settings-disclosure">
      <button
        className="settings-disclosure-trigger tl-row"
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        aria-label={ariaLabel ?? title}
        onClick={() => setOpen((value) => !value)}
      >
        {!decorative && <ShieldCheck className="settings-disclosure-lead h-3.5 w-3.5" />}
        <span className="settings-disclosure-title">{title}</span>
        <DisclosureChevron open={open} />
      </button>
      <Disclosure open={open} id={bodyId}>
        <div className="settings-disclosure-body">{children}</div>
      </Disclosure>
    </div>
  );
}

export function DangerZone({ title = t('settings.danger.default'), children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="settings-danger-zone">
      <div className="settings-danger-zone-title">{title}</div>
      {children}
    </div>
  );
}

/**
 * Emit a monotonically increasing signal the moment `enabled` transitions from
 * false to true, so a card can auto-expand its boundary disclosure exactly once
 * per enable without re-opening on every unrelated re-render.
 */
export function useFirstEnableSignal(enabled: boolean): number {
  const [signal, setSignal] = useState(0);
  const previous = useRef(enabled);
  useEffect(() => {
    if (enabled && !previous.current) setSignal((value) => value + 1);
    previous.current = enabled;
  }, [enabled]);
  return signal;
}

function tryFocus(element: HTMLElement | null | undefined, options?: FocusOptions): boolean {
  if (!element || !element.isConnected) return false;
  element.focus(options);
  return document.activeElement === element;
}

function focusFirstAvailable(candidates: Array<HTMLElement | null | undefined>): boolean {
  for (const candidate of candidates) {
    if (tryFocus(candidate)) return true;
  }
  return false;
}

interface AsyncFocusGuard {
  rowContainer: HTMLElement | null;
  sectionContainer: HTMLElement | null;
}

function shouldRestoreFocusAfterAsync(
  guard: AsyncFocusGuard,
  group: HTMLElement | null,
): boolean {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return true;
  if (group && group.contains(active)) return true;
  if (guard.rowContainer && guard.rowContainer.contains(active)) return true;
  // WebKit/WKWebView 鼠标点击按钮时可能把焦点落到包含当前行的祖先 <section tabIndex={-1}>
  if (guard.sectionContainer && active === guard.sectionContainer) return true;
  return false;
}

/**
 * 行内两步删除确认的焦点与状态管理：
 * - 点击删除进入确认态时，焦点移至「取消」按钮（防连续回车误删）；
 * - 点击取消或按 Escape 时，焦点归还该行原「删除」按钮；
 * - 焦点离开确认组或执行其他操作时，自动收起待确认态而不抢走新焦点；
 * - 异步删除结束时先校验当前焦点未移到外部控件，再逐个校验可聚焦性并降级至稳定控件。
 */
export function useInlineDeleteConfirm(
  itemIds: readonly string[],
  fallbackFocusRef: RefObject<HTMLElement | null>,
) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const groupRef = useRef<HTMLSpanElement | null>(null);
  const triggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const deletingIdRef = useRef<string | null>(null);
  const pendingFocusRef = useRef<
    | { kind: 'cancel'; id: string }
    | { kind: 'trigger'; id: string; asyncGuard?: AsyncFocusGuard }
    | { kind: 'after-delete'; deletedId: string; candidateIds: string[]; asyncGuard: AsyncFocusGuard }
    | null
  >(null);

  const dismiss = useCallback(() => {
    if (deletingIdRef.current !== null) return;
    pendingFocusRef.current = null;
    setConfirmId(null);
  }, []);

  useEffect(() => {
    if (confirmId !== null && deletingIdRef.current !== confirmId && !itemIds.includes(confirmId)) {
      setConfirmId(null);
    }
  }, [confirmId, itemIds]);

  useEffect(() => {
    if (confirmId === null) return undefined;
    return watchOutsidePress({
      group: () => groupRef.current,
      isBusy: () => deletingIdRef.current !== null,
      onPress: () => dismiss(),
      onFocus: () => dismiss(),
    });
  }, [confirmId, dismiss]);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    if (pending.kind === 'cancel' && confirmId === pending.id) {
      pendingFocusRef.current = null;
      focusFirstAvailable([cancelRef.current]);
    } else if (pending.kind === 'trigger' && confirmId === null) {
      pendingFocusRef.current = null;
      if (pending.asyncGuard !== undefined && !shouldRestoreFocusAfterAsync(pending.asyncGuard, groupRef.current)) {
        return;
      }
      focusFirstAvailable([
        triggerRefs.current.get(pending.id),
        rowRefs.current.get(pending.id),
        fallbackFocusRef.current,
        document.getElementById('main-content'),
      ]);
    } else if (pending.kind === 'after-delete' && !itemIds.includes(pending.deletedId)) {
      pendingFocusRef.current = null;
      if (!shouldRestoreFocusAfterAsync(pending.asyncGuard, groupRef.current)) {
        return;
      }
      const neighborButtons = pending.candidateIds
        .filter((candidate) => itemIds.includes(candidate))
        .map((candidate) => rowRefs.current.get(candidate));
      focusFirstAvailable([
        ...neighborButtons,
        fallbackFocusRef.current,
        document.getElementById('main-content'),
      ]);
    }
  }, [confirmId, itemIds, fallbackFocusRef]);

  const request = useCallback((id: string) => {
    pendingFocusRef.current = { kind: 'cancel', id };
    setConfirmId(id);
  }, []);

  const cancel = useCallback((id: string) => {
    pendingFocusRef.current = { kind: 'trigger', id };
    setConfirmId(null);
  }, []);

  const confirm = useCallback(async (id: string, action: () => Promise<boolean>) => {
    const index = itemIds.indexOf(id);
    const candidateIds = [itemIds[index + 1], itemIds[index - 1]].filter((v): v is string => Boolean(v));
    const rowContainer = groupRef.current?.closest<HTMLElement>('.budget-rule, .alert-webhook-endpoint, .settings-row')
      ?? groupRef.current;
    const asyncGuard: AsyncFocusGuard = {
      rowContainer,
      sectionContainer: rowContainer?.closest<HTMLElement>('section[tabindex="-1"]') ?? null,
    };
    deletingIdRef.current = id;
    try {
      const ok = await action();
      deletingIdRef.current = null;
      const mayRestore = shouldRestoreFocusAfterAsync(asyncGuard, groupRef.current);
      if (ok) {
        pendingFocusRef.current = mayRestore
          ? { kind: 'after-delete', deletedId: id, candidateIds, asyncGuard }
          : null;
        setConfirmId(null);
      } else {
        pendingFocusRef.current = mayRestore ? { kind: 'trigger', id, asyncGuard } : null;
        setConfirmId(null);
      }
    } catch {
      deletingIdRef.current = null;
      const mayRestore = shouldRestoreFocusAfterAsync(asyncGuard, groupRef.current);
      pendingFocusRef.current = mayRestore ? { kind: 'trigger', id, asyncGuard } : null;
      setConfirmId(null);
    }
  }, [itemIds]);

  const bindTrigger = useCallback((id: string) => (element: HTMLButtonElement | null) => {
    if (element) triggerRefs.current.set(id, element);
    else triggerRefs.current.delete(id);
  }, []);

  const bindRowFocus = useCallback((id: string) => (element: HTMLButtonElement | null) => {
    if (element) rowRefs.current.set(id, element);
    else rowRefs.current.delete(id);
  }, []);

  const confirmGroupProps = useCallback((id: string) => ({
    ref: groupRef,
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel(id);
    },
  }), [cancel]);

  return {
    confirmId,
    cancelRef,
    request,
    cancel,
    dismiss,
    confirm,
    bindTrigger,
    bindRowFocus,
    confirmGroupProps,
  };
}

interface DeletableRowActionsProps {
  id: string;
  deletion: ReturnType<typeof useInlineDeleteConfirm>;
  disabled: boolean;
  /** 删除图标的提示与读法，确认按钮的文字与读法。 */
  labels: { delete: string; deleteAria: string; confirm: string; confirmAria: string };
  onDelete: () => Promise<boolean>;
  /** 这一行别的操作，排在删除前面。 */
  children: React.ReactNode;
}

/** 列表里一行的操作：按下删除换成「确认删除、取消」，前面的按钮滑过去让位。 */
export function DeletableRowActions({ id, deletion, disabled, labels, onDelete, children }: DeletableRowActionsProps) {
  useLang();
  const actions = useRef<HTMLDivElement>(null);
  const confirming = deletion.confirmId === id;
  useMovedItems(actions, String(confirming));
  return (
    <div ref={actions} className="settings-inline-actions">
      {children}
      {confirming ? (
        <span className="settings-inline-confirm" {...deletion.confirmGroupProps(id)}>
          <button type="button" className="danger-inline" disabled={disabled} aria-label={labels.confirmAria} onClick={() => void deletion.confirm(id, onDelete)}>
            {labels.confirm}
          </button>
          <button ref={deletion.cancelRef} type="button" className="ghost-inline" disabled={disabled} onClick={() => deletion.cancel(id)}>
            {t('ui.cancel')}
          </button>
        </span>
      ) : (
        <button ref={deletion.bindTrigger(id)} type="button" className="secondary-inline" disabled={disabled} aria-label={labels.deleteAria} title={labels.delete} onClick={() => deletion.request(id)}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
