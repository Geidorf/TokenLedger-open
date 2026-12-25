import { Children, isValidElement, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Disclosure, DisclosureChevron, DisclosureNote } from '../Disclosure';
import { Switch } from '../Switch';
import { useMovedItems } from '../../hooks/useMovedItems';
import { t, useLang } from '../../i18n';
import { watchOutsidePress } from '../../utils/outsidePress';
import { isOnScreen, scrollToElement } from '../../utils/scrollToElement';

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
  /** 省略时这一行只有一句话：不留控件的位置，说明用满整行。 */
  children?: React.ReactNode;
  danger?: boolean;
  wideControl?: boolean;
  busy?: boolean;
}

/** 说明换了说法、行数跟着变时，高度滑过去：下面的行不一下跳开。 */
function RowHint({ id, text }: { id?: string; text: string }) {
  const line = useRef<HTMLDivElement>(null);
  useMovedItems(line, text, { follow: true });
  return <div ref={line} className="settings-row-hint" id={id}>{text}</div>;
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
          {hint && <RowHint id={hintId} text={hint} />}
        </div>
      </div>
      {children && <div className="settings-row-control">{children}</div>}
    </div>
  );
}

/**
 * 一列东西空着时的那一行。读到之前先照它占好位置、不出声：读完真是空的，下面的卡片一动不动。
 */
export function SettingsEmptyRow({ loaded, empty, className = '', ...row }: SettingsRowProps & { loaded: boolean; empty: boolean; className?: string }) {
  return (
    <>
      {!loaded && <div className={`${className} invisible`} aria-hidden="true"><SettingsRow {...row} /></div>}
      <Disclosure className={className} open={loaded && empty} ready={loaded}><SettingsRow {...row} /></Disclosure>
    </>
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

interface SettingsActionRowProps {
  children: React.ReactNode;
  busy?: boolean;
  /** 没办成的原因。 */
  error?: string | false | null;
  /** 输入框的 `aria-describedby` 要指向原因时写。 */
  errorId?: string;
  /** 办成了什么，可以带一个顺手的后续操作。 */
  note?: React.ReactNode;
}

/**
 * 一行操作按钮：多出或少掉一个时，其余的滑到新位置，不从手下一下跳开。
 * 按下去的结果写在按钮下面：按钮留在原处，好再按一次；结果落在窗口外时跟着滚出来。
 */
export function SettingsActionRow({ children, busy, error, errorId, note }: SettingsActionRowProps) {
  const row = useRef<HTMLDivElement>(null);
  useMovedItems(row, Children.toArray(children).map((child) => (isValidElement(child) ? child.key : '')).join());
  const pressed = useRef(false);
  // 不是按出来的（打开页面时读到的状态）不滚；按完已经去看别处了，也不把人拉回来。
  const reveal = (result: HTMLElement) => {
    if (!pressed.current) return;
    pressed.current = false;
    if (row.current && isOnScreen(row.current)) scrollToElement(result, 'nearest');
  };
  return (
    <>
      <div ref={row} className="settings-action-row" aria-busy={busy || undefined} onClickCapture={() => { pressed.current = true; }}>{children}</div>
      <DisclosureNote className="settings-action-result" id={errorId} role="alert" onOpened={reveal}>{error}</DisclosureNote>
      <DisclosureNote className="settings-action-result" role="status" onOpened={reveal}>{note}</DisclosureNote>
    </>
  );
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
  /** 里面有正在用的东西就先展开着。只在没人动过时算数，算过一次就定下来：里面最后一个关掉时不从手下收走。 */
  defaultOpen?: boolean;
  /**
   * 对应的开关开着几个。比上一次多，说明刚有人打开了一个，面板跟着展开一次，把边界说明亮出来；
   * 关掉一个不展开。
   */
  openSignal?: number;
  /** 上面两项读到了没有。第一次读到的只当起点、直接就位，不在人眼前自己滑开。 */
  ready?: boolean;
  decorative?: boolean;
}

export function DisclosurePanel({ title = t('settings.disclosure.default'), ariaLabel, children, defaultOpen = false, openSignal, ready = true, decorative }: DisclosurePanelProps) {
  const [chosen, setOpen] = useState(ready ? defaultOpen : null);
  if (chosen === null && ready) setOpen(defaultOpen);
  const open = chosen ?? false;
  const bodyId = useId();
  const lastSignal = useRef(ready ? openSignal : undefined);
  useEffect(() => {
    if (!ready || openSignal === undefined) return;
    if (lastSignal.current !== undefined && openSignal > lastSignal.current) setOpen(true);
    lastSignal.current = openSignal;
  }, [openSignal, ready]);
  return (
    <div className="settings-disclosure">
      <button
        className="settings-disclosure-trigger tl-row"
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        aria-label={ariaLabel ?? title}
        onClick={() => setOpen(!open)}
      >
        {!decorative && <ShieldCheck className="settings-disclosure-lead h-3.5 w-3.5" />}
        <span className="settings-disclosure-title">{title}</span>
        <DisclosureChevron open={open} />
      </button>
      <Disclosure open={open} ready={ready} id={bodyId}>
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
