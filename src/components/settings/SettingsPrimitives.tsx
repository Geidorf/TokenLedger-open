import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { Check, ChevronDown, ShieldCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { t, useLang } from '../../i18n';
import { watchOutsidePress } from '../../utils/outsidePress';
import { expectInlineSaveFeedback } from '../../utils/settingsSaveFeedback';

interface SettingsSectionProps {
  id: string;
  title: string;
  children: React.ReactNode;
}

/**
 * A settings section is only the anchor target + heading. Each section composes
 * its own cards/groups so we can mix rows, info cards, disclosures and danger
 * zones without forcing everything through one row container.
 *
 * 保存方式不再写在标题下面（评审 I11）：能自动保存的行各自回应「已保存」，
 * 需要点按钮的那一组在按钮旁用 `SettingsSubmitNote` 说明原因。
 */
export function SettingsSection({ id, title, children }: SettingsSectionProps) {
  useLang();
  const titleId = `settings-${id}-title`;
  return (
    <section className="settings-section" id={`settings-${id}`} tabIndex={-1} aria-labelledby={titleId}>
      <h2 className="settings-section-title" id={titleId}>{title}</h2>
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
export function SettingsCard({ id, title, description, children }: { id?: string; title?: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="settings-card" id={id} tabIndex={id ? -1 : undefined}>
      {title && <h3 className="settings-card-title">{title}</h3>}
      {description && <p className="settings-card-description">{description}</p>}
      {children}
    </div>
  );
}

/** 一行自动保存设置的回应：保存中不单独显示（控件自己有忙碌态），只说结果。 */
export type SaveFeedback =
  | { state: 'saved' }
  | { state: 'failed'; retry: () => void }
  | null;

const SAVED_VISIBLE_MS = 2400;

/** 保存期间控件会被禁用，浏览器随之收走焦点；多久之内恢复可用就把焦点还回去。 */
const REFOCUS_WINDOW_MS = 5000;

/**
 * 把焦点交给这一行的控件，并在保存期间守住它：控件被禁用时焦点会掉到页面上，
 * 等它恢复可用、而用户又没把焦点移到别处时再还回去。
 */
function focusThroughSave(control: HTMLElement) {
  control.focus();
  if (typeof MutationObserver === 'undefined') return;
  const observer = new MutationObserver(() => {
    if (!control.isConnected) return stop();
    if ((control as HTMLInputElement).disabled) return;
    const active = document.activeElement;
    if (!active || active === document.body) control.focus();
    if (document.activeElement === control || (active && active !== document.body)) stop();
  });
  const timer = window.setTimeout(() => observer.disconnect(), REFOCUS_WINDOW_MS);
  function stop() {
    observer.disconnect();
    window.clearTimeout(timer);
  }
  observer.observe(control, { attributes: true, attributeFilter: ['disabled'] });
}

/**
 * 自动保存的结果，贴在控件左边：成功是一句会自己消失的「已保存」，失败留在原位并给「重试」。
 * 失败的具体原因仍由全局提示说明，这里负责的是「哪一项没存上」。
 */
function SettingsSaveStatus({ feedback, label }: { feedback: SaveFeedback; label: string }) {
  useLang();
  if (!feedback) return null;
  if (feedback.state === 'saved') {
    return (
      <span className="settings-save-status is-saved" role="status" aria-live="polite">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        {t('settings.autosave.saved')}
      </span>
    );
  }
  return (
    <span className="settings-save-status is-failed" role="alert">
      {t('settings.autosave.failed')}
      <button
        type="button"
        className="settings-save-retry"
        aria-label={t('settings.autosave.retryAria', { label })}
        onClick={(event) => {
          // 「重试」一点下去这句话就撤了；把焦点交给这一行的控件，键盘用户不至于掉回页面开头。
          const control = event.currentTarget
            .closest('.settings-row')
            ?.querySelector<HTMLElement>('.settings-row-control :is(select, input, textarea, button):not(.settings-save-retry)');
          feedback.retry();
          if (control) focusThroughSave(control);
        }}
      >
        {t('settings.autosave.retry')}
      </button>
    </span>
  );
}

/**
 * 需要点按钮才生效的一组字段，在按钮旁说明原因（凭据、会联网、要一起校验）。
 * 放在 `SettingsActionRow` 里、按钮之前。
 */
export function SettingsSubmitNote({ children }: { children: React.ReactNode }) {
  return <span className="settings-submit-note">{children}</span>;
}

/**
 * 非开关控件（下拉、文本）的自动保存回应。`onSettingChange` 实际返回「是否存上」
 * （`useSettings.updateSetting`）；返回空值的调用方（测试替身、纯本机偏好）不显示回应。
 *
 * 用它发起的保存会告诉 `useSettings`「这一项有原位回应」，成功时不再弹全局提示。
 */
export function useSettingAutoSave<Key extends string>(
  onSettingChange: (key: never, value: never) => unknown,
) {
  const [states, setStates] = useState<Partial<Record<Key, 'saved' | 'failed'>>>({});
  const attempts = useRef(new Map<Key, { value: unknown; id: number }>());
  const timers = useRef(new Map<Key, number>());
  const handler = useRef(onSettingChange);
  handler.current = onSettingChange;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const pending = timers.current;
    return () => {
      mounted.current = false;
      pending.forEach((timer) => window.clearTimeout(timer));
      pending.clear();
    };
  }, []);

  const settle = useCallback((key: Key, state: 'saved' | 'failed' | null) => {
    if (!mounted.current) return;
    const timer = timers.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(key);
    setStates((previous) => {
      if (previous[key] === (state ?? undefined)) return previous;
      const next = { ...previous };
      if (state) next[key] = state;
      else delete next[key];
      return next;
    });
    if (state === 'saved') {
      timers.current.set(key, window.setTimeout(() => settle(key, null), SAVED_VISIBLE_MS));
    }
  }, []);

  const change = useCallback((key: Key, value: unknown) => {
    const id = (attempts.current.get(key)?.id ?? 0) + 1;
    attempts.current.set(key, { value, id });
    settle(key, null);
    expectInlineSaveFeedback();
    let result: unknown;
    try {
      result = (handler.current as (key: Key, value: unknown) => unknown)(key, value);
    } catch {
      result = false;
    }
    const finish = (outcome: unknown) => {
      if (attempts.current.get(key)?.id !== id) return;
      if (outcome === true) settle(key, 'saved');
      else if (outcome === false) settle(key, 'failed');
    };
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      void (result as PromiseLike<unknown>).then(finish, () => finish(false));
    } else {
      finish(result);
    }
  }, [settle]);

  const feedbackFor = useCallback((key: Key): SaveFeedback => {
    const state = states[key];
    if (state === 'saved') return { state: 'saved' };
    if (state === 'failed') {
      return { state: 'failed', retry: () => change(key, attempts.current.get(key)?.value) };
    }
    return null;
  }, [change, states]);

  return { change, feedbackFor };
}

/** 开关点下去之后多久还没看到忙碌态，就当这次点击没有发起保存（例如弹了确认框被取消）。 */
const TOGGLE_PENDING_GRACE_MS = 1500;

/**
 * 开关行自己判断「存上了没有」：点下去记住目标值，忙碌结束后值等于目标就是已保存，
 * 忙碌过却没变成目标值就是没存上。各处开关的保存入口不一样（通用设置、预算、Webhook、
 * 项目维度……），但都有 `checked` 与 `busy`，所以判据放在行里，调用方不用接线。
 */
function useToggleSaveFeedback(checked: boolean, busy: boolean, onChange: (checked: boolean) => void): {
  feedback: SaveFeedback;
  request: (next: boolean) => void;
} {
  const [state, setState] = useState<'saved' | 'failed' | null>(null);
  const pending = useRef<{ value: boolean; sawBusy: boolean } | null>(null);
  const failedValue = useRef(false);
  const graceTimer = useRef<number | null>(null);
  const savedTimer = useRef<number | null>(null);
  const clearTimer = (timer: { current: number | null }) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => () => {
    clearTimer(graceTimer);
    clearTimer(savedTimer);
  }, []);

  useEffect(() => {
    const attempt = pending.current;
    if (!attempt) return;
    if (busy) {
      attempt.sawBusy = true;
      clearTimer(graceTimer);
      return;
    }
    if (checked === attempt.value) {
      pending.current = null;
      clearTimer(graceTimer);
      clearTimer(savedTimer);
      setState('saved');
      savedTimer.current = window.setTimeout(() => setState(null), SAVED_VISIBLE_MS);
    } else if (attempt.sawBusy) {
      pending.current = null;
      failedValue.current = attempt.value;
      setState('failed');
    }
  }, [busy, checked]);

  const request = useCallback((next: boolean) => {
    pending.current = { value: next, sawBusy: false };
    clearTimer(graceTimer);
    clearTimer(savedTimer);
    setState(null);
    graceTimer.current = window.setTimeout(() => {
      if (pending.current && !pending.current.sawBusy) pending.current = null;
    }, TOGGLE_PENDING_GRACE_MS);
    expectInlineSaveFeedback();
    onChange(next);
  }, [onChange]);

  const feedback: SaveFeedback = state === 'saved'
    ? { state: 'saved' }
    : state === 'failed'
      ? { state: 'failed', retry: () => request(failedValue.current) }
      : null;
  return { feedback, request };
}

interface SettingsRowProps {
  label: string;
  hint?: string;
  hintId?: string;
  icon?: LucideIcon;
  children: React.ReactNode;
  danger?: boolean;
  /** 多行输入、成组字段或一排按钮：控件另起一行、占满整行宽度。 */
  wideControl?: boolean;
  /** 控件很小（开关）：任何宽度下都留在说明右侧，不换行。 */
  compactControl?: boolean;
  busy?: boolean;
  /** 自动保存的结果；显示在控件左侧。 */
  saveFeedback?: SaveFeedback;
}

/**
 * 设置行只有两种版式（评审 V7）：默认「左说明、右控件」；`wideControl` 时控件另起一行并占满
 * 整行。窄窗口下默认行仍是左右排，只有在放不下输入框时才上下叠，开关行（`compactControl`）
 * 永远不叠。
 */
export function SettingsRow({ label, hint, hintId, icon: Icon, children, danger, wideControl, compactControl, busy: rowBusy, saveFeedback = null }: SettingsRowProps) {
  return (
    <div
      className={`settings-row ${danger ? 'settings-row-danger' : ''} ${wideControl ? 'settings-row-wide-control' : ''} ${compactControl ? 'settings-row-compact' : ''}`}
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
        {/* 整行宽的控件左边没有位置，回应放到说明这一行的右端。 */}
        {wideControl && <SettingsSaveStatus feedback={saveFeedback} label={label} />}
      </div>
      <div className="settings-row-control">
        {!wideControl && <SettingsSaveStatus feedback={saveFeedback} label={label} />}
        {children}
      </div>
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
  const actionLabel = busy ? t('settings.toggle.savingAria', { label }) : label;
  const { feedback, request } = useToggleSaveFeedback(checked, busy, onChange);
  return (
    <SettingsRow label={label} hint={hint} hintId={hint ? hintId : undefined} icon={icon} busy={busy} compactControl>
      <div className="settings-toggle-control">
        {busy
          ? <span className="settings-toggle-feedback" role="status" aria-live="polite">{t('settings.toggle.saving')}</span>
          : <SettingsSaveStatus feedback={feedback} label={label} />}
        <button
          className={`sf-switch${busy ? ' is-busy' : ''}`}
          type="button"
          role="switch"
          aria-label={actionLabel}
          aria-describedby={hint ? hintId : undefined}
          aria-checked={checked}
          aria-busy={busy || undefined}
          title={busy ? t('settings.toggle.savingTitle', { label }) : undefined}
          disabled={disabled}
          onClick={() => request(!checked)}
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
        className="settings-disclosure-trigger"
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        aria-label={ariaLabel ?? title}
        onClick={() => setOpen((value) => !value)}
      >
        {!decorative && <ShieldCheck className="settings-disclosure-lead h-3.5 w-3.5" />}
        <span className="settings-disclosure-title">{title}</span>
        <ChevronDown className={`settings-disclosure-caret ${open ? 'is-expanded' : ''}`} />
      </button>
      {open && (
        <div className="settings-disclosure-body" id={bodyId}>
          {children}
        </div>
      )}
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
