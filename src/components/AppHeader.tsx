import { Check, ChevronLeft, ChevronRight, Cloud, SlidersHorizontal, Smartphone, Sun, Moon, Circle, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useMovedItems } from '../hooks/useMovedItems';
import { useSegmentedIndicator } from '../hooks/useSegmentedIndicator';
import { useExitTransition } from '../hooks/useExitTransition';
import { isUsageTab, type CloudStatus, type DataScope, type Tab, type ThemeMode } from '../types';
import { focusAfterPopoverTrigger, useAnchoredPopover } from './anchoredPopover';
import { USAGE_SUB_OPTIONS, USAGE_SUB_TABS, usageSubLabelForTab } from '../utils/usageNavigation';
import { reportError } from '../utils/reportError';
import { getLang, localized, t, useLang } from '../i18n';
import { localeForLang } from '../utils/format';
import { prefersReducedMotion } from '../utils/motion';
import { useUpdateNoticeVisible } from '../hooks/useUpdateCheck';
import { UpdateNotice } from './UpdateNotice';
import { ActionLabel } from './ActionLabel';

const THEME_LABELS: Record<ThemeMode, string> = localized({
  auto: 'header.theme.auto',
  light: 'header.theme.light',
  dark: 'header.theme.dark',
});

function scrollHeaderElement(element: HTMLElement, left: number, behavior: ScrollBehavior) {
  if (typeof element.scrollTo === 'function') {
    element.scrollTo({ left, behavior });
  } else {
    element.scrollLeft = left;
  }
}

export interface HeaderDataStatus {
  loading: boolean;
  stale: boolean;
  lastRefreshedAt?: string | null;
  /** 数据库信息未读到或读取失败时为 null（未知），不得显示为 0（GLB-01，T10.180）。 */
  unsyncedRecords: number | null;
  cloudCapabilityVerified: boolean;
  cloudFirstSyncCompleted: boolean;
}

interface AppHeaderProps {
  activeTab?: Tab;
  dataScope: DataScope;
  cloudStatus: CloudStatus;
  onScopeChange: (scope: DataScope) => void;
  onCloudScope: () => void;
  /**
   * 「云端汇总」此刻切不过去的原因，在按钮旁原位说明（评审 I2）：`checking` 是正在替用户读登录状态，
   * `unavailable` 是读完仍未登录或没读到。不传就不显示。
   */
  cloudScopeNotice?: 'checking' | 'unavailable' | null;
  /** 读登录状态失败时的原因；有它就照实显示，不写成「未登录」。 */
  cloudStatusError?: string;
  onDismissCloudScopeNotice?: () => void;
  /** 去设置的「云端账户」分区。 */
  onOpenCloudSettings?: () => void;
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  dataStatus: HeaderDataStatus;
  /** 用量子页的二级分段；不传时退回只读标题。 */
  onTabChange?: (tab: Tab) => void;
  /**
   * 设置页的「回到用量」。顶栏没有一级分段时（模型接入关闭，评审 I1）由 App 传入：
   * 那时设置页是唯一离开用量的地方，回程要写在页头上，不能只靠记住齿轮旁边曾有个分段。
   */
  onBackToUsage?: () => void;
}

// This is the single window-drag contract for the desktop shell. Tauri's
// native drag-region listener must not be mixed with these handlers: the
// manual API is retained because it also works when the macOS window is
// already focused. Keep controls and scrollable areas inside an explicit
// block, while the remaining header/sidebar surface can initiate a drag.
const WINDOW_DRAG_BLOCK_SELECTOR = [
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="option"]',
  '[data-window-drag-block]',
  '.tl-scrollbar',
].join(',');

type WindowGestureEvent = Pick<
  ReactMouseEvent<HTMLElement>,
  'button' | 'currentTarget' | 'defaultPrevented' | 'detail' | 'target'
>;

/** Pure event guard exported so the drag/no-drag boundary can be unit tested. */
export function isWindowGesture(event: WindowGestureEvent, detail: 1 | 2): boolean {
  if (
    event.defaultPrevented
    || event.button !== 0
    || event.detail !== detail
    || typeof Element === 'undefined'
    || !(event.target instanceof Element)
    || !(event.currentTarget instanceof Element)
    || !event.currentTarget.contains(event.target)
  ) {
    return false;
  }

  return event.target.closest(WINDOW_DRAG_BLOCK_SELECTOR) === null;
}

export async function handleWindowDragMouseDown(event: ReactMouseEvent<HTMLElement>) {
  // The second press in a double-click is handled separately so one gesture
  // can never issue both startDragging and toggleMaximize.
  if (!isWindowGesture(event, 1)) return;

  event.preventDefault();
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().startDragging();
  } catch (error) {
    // 拖动失败是系统层拒绝，不弹提示：走统一出口即可。
    reportError(error, 'window-drag');
  }
}

export async function handleWindowDragDoubleClick(event: ReactMouseEvent<HTMLElement>) {
  if (!isWindowGesture(event, 2)) return;

  event.preventDefault();
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().toggleMaximize();
  } catch (error) {
    reportError(error, 'window-maximize');
  }
}

/** Keep the cloud snapshot cutoff distinct from the local refresh timestamp. */
export function formatHeaderFreshnessLabel(
  dataScope: DataScope,
  refreshDate: string | null,
  refreshTime: string | null,
): string {
  if (!refreshDate || !refreshTime) {
    return t(dataScope === 'cloud' ? 'header.fresh.cloudUnknown' : 'header.fresh.localUnknown');
  }
  return dataScope === 'cloud'
    ? t('header.fresh.cloud', { date: refreshDate, time: refreshTime })
    : t('header.fresh.local', { date: refreshDate, time: refreshTime });
}

function BackToUsage({ onBack }: { onBack: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useExitTransition(button, true, { pinned: true });
  return (
    <button ref={button} type="button" className="toolbar-back" data-window-drag-block onClick={onBack}>
      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      {t('header.backToUsage')}
    </button>
  );
}

/** 设置页头。「模型接入」在这一页里开关时，「用量」这枚返回来了又走，标题滑过去让位。 */
function SettingsHeading({ title, onBack }: { title: string; onBack?: () => void }) {
  const line = useRef<HTMLDivElement>(null);
  useMovedItems(line, String(Boolean(onBack)));
  return (
    <div ref={line} className="contents">
      {onBack && <BackToUsage onBack={onBack} />}
      <div className="toolbar-title truncate">{title}</div>
    </div>
  );
}

export function AppHeader({
  activeTab = 'dashboard',
  dataScope,
  cloudStatus,
  onScopeChange,
  onCloudScope,
  cloudScopeNotice = null,
  cloudStatusError = '',
  onDismissCloudScopeNotice,
  onOpenCloudSettings,
  themeMode,
  onThemeChange,
  dataStatus,
  onTabChange,
  onBackToUsage,
}: AppHeaderProps) {
  // Labels read the current language directly; subscribing re-renders the header when it changes.
  useLang();
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement>(null);
  const themePopoverRef = useRef<HTMLDivElement>(null);
  const themeButtonRef = useRef<HTMLButtonElement>(null);
  const themeOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const headerControlsRef = useRef<HTMLDivElement>(null);
  const headerControlsCueRef = useRef<HTMLButtonElement>(null);
  const [hasMoreHeaderControls, setHasMoreHeaderControls] = useState(false);
  // 窄窗口（页头放不下一行时，见 shell.css）把「数据范围 + 主题」收进一枚按钮后面的浮层，
  // 固定区因此只占一行（评审 V3）。宽窗口里这枚按钮不显示，控件照常排在页头右侧；
  // 浮层就是同一组控件换了位置，不另画一份。
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  // 新版本提示排在这组控件最前面；窄窗口里它跟着收进浮层，按钮上画一个小圆点说明里面有东西，
  // 页头仍只占一行。
  const updateNoticeVisible = useUpdateNoticeVisible();
  const viewMenuButtonRef = useRef<HTMLButtonElement>(null);
  const headerControlsShellRef = useRef<HTMLDivElement>(null);
  // 提示在展开的浮层里来去时，下面的控件与浮层的高度跟着滑过去。
  useMovedItems(headerControlsShellRef, String(updateNoticeVisible), { follow: true });
  // One sliding selection pill per segmented group (T10.150); aria-pressed stays the source of truth.
  const scopeIndicatorRef = useSegmentedIndicator<HTMLDivElement>();
  const usageIndicatorRef = useSegmentedIndicator<HTMLElement>('[aria-current="page"]');
  const isSettingsSurface = activeTab === 'settings';
  const usageSurface = isUsageTab(activeTab);
  // 用量三个子页共用一个顶栏：元素、健康状态与命令不随子页变化（T10.276），标题是「用量 · 子页」
  // 面包屑（U-101，T10.277）。子页部分对读屏隐藏：内容区已用同一名称作可访问名称。
  const usageCrumb = usageSurface ? usageSubLabelForTab(activeTab) : null;
  const headerTitle = activeTab === 'settings' ? t('header.title.settings') : t('shell.nav.usage');
  // 副标题只保留标题给不出的信息。原来三种取值分别是「连接、额度、壁纸与数据管理」
  // 「检索本地与云端的完整使用记录」「仅此电脑的使用记录」——都是把标题换句话再说一遍，
  // 叠在页内标题上就变成同一件事写四行。登录后的邮箱是标题里没有的，留下。
  const headerSubtitle = !isSettingsSurface && cloudStatus.authenticated
    ? cloudStatus.email
    : '';
  const headerControlsLabel = isSettingsSurface
    ? t('header.controls.settings')
    : t('header.controls.usage');
  const themePopoverStyle = useAnchoredPopover(themeMenuOpen, themeButtonRef, themePopoverRef, 8, 164);
  const cloudScopeButtonRef = useRef<HTMLButtonElement>(null);
  const cloudNoticeRef = useRef<HTMLDivElement>(null);
  const cloudNoticeActionRef = useRef<HTMLButtonElement>(null);
  // 设置页没有数据范围开关，说明也不跟过去。
  const cloudNotice = isSettingsSurface ? null : cloudScopeNotice;
  const cloudNoticeStyle = useAnchoredPopover(cloudNotice !== null, cloudScopeButtonRef, cloudNoticeRef, 8, 300);
  useExitTransition(cloudNoticeRef, cloudNotice !== null);
  useExitTransition(themePopoverRef, themeMenuOpen);

  useEffect(() => {
    if (cloudNotice === null) return undefined;
    const dismiss = () => onDismissCloudScopeNotice?.();
    const closeFromOutside = (event: Event) => {
      if (
        event.target instanceof Node
        && !cloudNoticeRef.current?.contains(event.target)
        && !cloudScopeButtonRef.current?.contains(event.target)
      ) dismiss();
    };
    const closeFromEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const inside = cloudNoticeRef.current?.contains(document.activeElement);
      dismiss();
      if (inside) cloudScopeButtonRef.current?.focus();
    };
    document.addEventListener('mousedown', closeFromOutside);
    document.addEventListener('keydown', closeFromEscape);
    return () => {
      document.removeEventListener('mousedown', closeFromOutside);
      document.removeEventListener('keydown', closeFromEscape);
    };
  }, [cloudNotice, onDismissCloudScopeNotice]);

  // 说明挂在 body 末尾，键盘走不到；可以去登录时把焦点交给那个动作，Esc 再还给「云端汇总」。
  useEffect(() => {
    if (cloudNotice !== 'unavailable') return undefined;
    const frame = window.requestAnimationFrame(() => cloudNoticeActionRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [cloudNotice]);

  useEffect(() => {
    if (!themeMenuOpen) return undefined;
    const closeFromOutside = (event: Event) => {
      if (
        event.target instanceof Node
        && !themeMenuRef.current?.contains(event.target)
        && !themePopoverRef.current?.contains(event.target)
      ) {
        setThemeMenuOpen(false);
      }
    };
    const closeFromEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setThemeMenuOpen(false);
      themeButtonRef.current?.focus();
    };
    document.addEventListener('mousedown', closeFromOutside);
    document.addEventListener('focusin', closeFromOutside);
    document.addEventListener('keydown', closeFromEscape);
    return () => {
      document.removeEventListener('mousedown', closeFromOutside);
      document.removeEventListener('focusin', closeFromOutside);
      document.removeEventListener('keydown', closeFromEscape);
    };
  }, [themeMenuOpen]);

  useEffect(() => {
    if (!viewMenuOpen) return undefined;
    const closeFromOutside = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        headerControlsShellRef.current?.contains(target)
        || viewMenuButtonRef.current?.contains(target)
        // 主题菜单与云端说明挂在 body 末尾，它们属于这块浮层里的控件。
        || target.closest('[data-header-popover]')
      ) return;
      setViewMenuOpen(false);
    };
    const closeFromEscape = (event: KeyboardEvent) => {
      // 里面的主题菜单或云端说明开着时，Esc 先归它们。
      if (event.key !== 'Escape' || document.querySelector('[data-header-popover]:not([data-leaving])')) return;
      setViewMenuOpen(false);
      viewMenuButtonRef.current?.focus();
    };
    document.addEventListener('mousedown', closeFromOutside);
    document.addEventListener('keydown', closeFromEscape);
    const frame = window.requestAnimationFrame(() => {
      headerControlsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"], button')?.focus();
    });
    return () => {
      document.removeEventListener('mousedown', closeFromOutside);
      document.removeEventListener('keydown', closeFromEscape);
      window.cancelAnimationFrame(frame);
    };
  }, [viewMenuOpen]);

  // 换页就收起：浮层里的选择属于刚才那一页的上下文。
  useEffect(() => { setViewMenuOpen(false); }, [activeTab]);

  useEffect(() => {
    if (!themeMenuOpen) return undefined;
    const selectedIndex = (Object.keys(THEME_LABELS) as ThemeMode[]).indexOf(themeMode);
    const frame = window.requestAnimationFrame(() => themeOptionRefs.current[selectedIndex]?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [themeMenuOpen, themeMode]);

  useEffect(() => {
    const controls = headerControlsRef.current;
    if (!controls) return;
    // Each surface has a different first-frame command priority. Do not carry
    // a previous surface's horizontal position into the next task.
    // jsdom and older embedded WebViews may expose scrollLeft without the
    // smooth scrolling helper. Reset the position without making a benign
    // surface switch crash the whole shell.
    scrollHeaderElement(controls, 0, 'auto');
  }, [activeTab]);

  useEffect(() => {
    const controls = headerControlsRef.current;
    if (!controls) return undefined;

    const updateScrollHint = () => {
      const hasMore = controls.scrollWidth - controls.clientWidth - controls.scrollLeft > 2;
      if (!hasMore && document.activeElement === headerControlsCueRef.current) {
        const focusable = [...controls.querySelectorAll<HTMLElement>(
          'button, select, input, textarea, a[href], [tabindex]:not([tabindex="-1"])',
        )];
        focusable[focusable.length - 1]?.focus();
      }
      setHasMoreHeaderControls(hasMore);
    };

    const keepFocusedControlVisible = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !controls.contains(target)) return;
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
      }
      updateScrollHint();
    };

    updateScrollHint();
    controls.addEventListener('scroll', updateScrollHint, { passive: true });
    controls.addEventListener('focusin', keepFocusedControlVisible);
    window.addEventListener('resize', updateScrollHint);
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollHint);
    resizeObserver?.observe(controls);

    return () => {
      controls.removeEventListener('scroll', updateScrollHint);
      controls.removeEventListener('focusin', keepFocusedControlVisible);
      window.removeEventListener('resize', updateScrollHint);
      resizeObserver?.disconnect();
    };
  }, [activeTab, dataScope]);

  const scrollHeaderControlsForward = () => {
    const controls = headerControlsRef.current;
    if (!controls) return;
    const maxScrollLeft = Math.max(0, controls.scrollWidth - controls.clientWidth);
    const nextScrollLeft = Math.min(
      maxScrollLeft,
      controls.scrollLeft + Math.max(160, Math.round(controls.clientWidth * 0.72)),
    );
    scrollHeaderElement(
      controls,
      nextScrollLeft,
      prefersReducedMotion() ? 'auto' : 'smooth',
    );
  };

  const handleHeaderControlsCueKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    scrollHeaderControlsForward();
  };

  const handleThemeMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const keys = Object.keys(THEME_LABELS) as ThemeMode[];
    if (event.key === 'Tab') {
      event.preventDefault();
      setThemeMenuOpen(false);
      if (themeButtonRef.current) {
        if (event.shiftKey) themeButtonRef.current.focus();
        else focusAfterPopoverTrigger(themeButtonRef.current);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setThemeMenuOpen(false);
      themeButtonRef.current?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = themeOptionRefs.current.findIndex((option) => option === document.activeElement);
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? keys.length - 1
        : event.key === 'ArrowDown'
          ? (currentIndex + 1 + keys.length) % keys.length
          : (currentIndex - 1 + keys.length) % keys.length;
    themeOptionRefs.current[nextIndex]?.focus();
  };

  const refreshedAt = dataStatus.lastRefreshedAt ? new Date(dataStatus.lastRefreshedAt) : null;
  const hasRefreshTimestamp = refreshedAt && !Number.isNaN(refreshedAt.getTime());
  const refreshTime = hasRefreshTimestamp
    ? refreshedAt.toLocaleTimeString(localeForLang(getLang()), { hour: '2-digit', minute: '2-digit' })
    : null;
  const refreshDate = hasRefreshTimestamp
    ? `${refreshedAt.getMonth() + 1}/${refreshedAt.getDate()}`
    : null;
  const refreshLabel = formatHeaderFreshnessLabel(dataScope, refreshDate, refreshTime);
  const staleLabel = hasRefreshTimestamp
    ? t('header.stale', { date: refreshDate ?? '', time: refreshTime ?? '' })
    : t('header.staleUnknown');
  const settledLabel = dataScope === 'cloud' && !dataStatus.cloudCapabilityVerified
    ? t('header.health.unverified')
    : dataScope === 'cloud' && !dataStatus.cloudFirstSyncCompleted
      ? t('header.health.unsynced')
      : dataScope === 'cloud' && dataStatus.unsyncedRecords === null
        ? t('header.health.pendingUnknown')
        : dataScope === 'cloud' && dataStatus.unsyncedRecords !== null && dataStatus.unsyncedRecords > 0
          ? t('header.health.pending', { count: dataStatus.unsyncedRecords })
          : dataStatus.stale
            ? staleLabel
            : refreshLabel;
  const healthLabel = dataStatus.loading ? t('header.health.loading') : settledLabel;
  const healthTone = dataStatus.loading
    || dataStatus.stale
    || (dataScope === 'cloud' && dataStatus.unsyncedRecords === null)
    || (dataStatus.unsyncedRecords !== null && dataStatus.unsyncedRecords > 0)
    ? 'is-warning'
    : dataScope === 'cloud' && (!dataStatus.cloudCapabilityVerified || !dataStatus.cloudFirstSyncCompleted)
      ? 'is-warning'
      : 'is-ready';
  // 换到还没读过的范围，手里就没有时间了：读的途中留着上一次的说法，不先换成「刷新时间未知」。
  // 本机与云端各说各的，不拿一边的时间给另一边用。
  const settled = useRef<{ scope: DataScope; label: string; at: string | null } | null>(null);
  if (!dataStatus.loading) {
    const timed = hasRefreshTimestamp && (settledLabel === refreshLabel || settledLabel === staleLabel);
    settled.current = { scope: dataScope, label: settledLabel, at: (timed && dataStatus.lastRefreshedAt) || null };
  }
  const freshness = settled.current?.scope === dataScope ? settled.current : null;

  const viewMenuScope = t(dataScope === 'cloud' ? 'header.scope.cloud' : 'header.scope.localButton');
  const viewMenuLabel = updateNoticeVisible
    ? t('header.viewMenuWithUpdate', { scope: viewMenuScope })
    : t('header.viewMenu', { scope: viewMenuScope });

  return (
    <header
      className="app-header window-drag-surface"
      data-surface={usageSurface ? 'usage' : activeTab}
      data-update-notice={updateNoticeVisible ? '' : undefined}
      onMouseDown={handleWindowDragMouseDown}
      onDoubleClick={handleWindowDragDoubleClick}
    >
      <div className="toolbar-brand min-w-0">
        {isSettingsSurface ? <SettingsHeading title={headerTitle} onBack={onBackToUsage} /> : usageSurface && onTabChange ? (
          <nav ref={usageIndicatorRef} className="usage-subnav tl-seg" data-window-drag-block aria-label={t('header.subnav')}>
            {USAGE_SUB_OPTIONS.map((option) => {
              const tab = USAGE_SUB_TABS[option.id];
              const current = activeTab === tab;
              return (
                <button
                  key={option.id}
                  type="button"
                  className={current ? 'active' : ''}
                  aria-current={current ? 'page' : undefined}
                  title={t('header.subnavTitle', { page: option.label })}
                  onClick={() => onTabChange(tab)}
                >
                  {option.label}
                </button>
              );
            })}
          </nav>
        ) : (
          <div className="toolbar-title truncate">
            {usageCrumb ? (
              <>
                <span className="toolbar-title-parent">{headerTitle}</span>
                <span className="toolbar-title-crumb" aria-hidden="true">
                  <span className="toolbar-title-sep"> · </span>{usageCrumb}
                </span>
              </>
            ) : headerTitle}
          </div>
        )}
        {headerSubtitle && (
          <div className="toolbar-subtitle truncate">
            {headerSubtitle}
          </div>
        )}
        {/* 数据新鲜度说的是看板/明细读到的那份统计数据，设置页没有这回事。行为分析结果自己的
            「正在刷新… / 更新于」仍只写在页内，顶栏这枚胶囊在三个子页一致（T10.276）。 */}
        {!isSettingsSurface && <div className={`toolbar-health ${healthTone}`} role="status" aria-live="polite" title={`${t(dataScope === 'cloud' ? 'header.scope.cloud' : 'header.scope.local')} · ${healthLabel}`}>
          <span className={`toolbar-health-dot${dataStatus.loading ? ' tl-live-dot' : ''}`} aria-hidden="true" />
          <span>{t(dataScope === 'cloud' ? 'header.scope.cloud' : 'header.scope.local')}</span>
          <span className="toolbar-health-label">
            {/* 换一次范围就重读一次，多半眨眼就完：读得久了才改口，不来回闪。 */}
            <ActionLabel align="start" now={dataStatus.loading && { text: healthLabel, icon: null, busy: freshness !== null }}>
              {freshness?.at ? <time dateTime={freshness.at}>{freshness.label}</time> : freshness?.label ?? settledLabel}
            </ActionLabel>
          </span>
        </div>}
      </div>

      {!isSettingsSurface && (
        <button
          ref={viewMenuButtonRef}
          type="button"
          className="icon-command header-view-toggle"
          data-window-drag-block
          aria-label={viewMenuLabel}
          title={viewMenuLabel}
          data-update-available={updateNoticeVisible ? '' : undefined}
          aria-haspopup="true"
          aria-expanded={viewMenuOpen}
          aria-controls="header-controls"
          onClick={() => setViewMenuOpen((open) => !open)}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <div ref={headerControlsShellRef} className="header-controls-shell" data-open={viewMenuOpen ? '' : undefined} data-window-drag-block>
        <UpdateNotice />
        <div
          ref={headerControlsRef}
          id="header-controls"
          className="header-controls"
          role="group"
          aria-label={headerControlsLabel}
          data-window-drag-block
        >
        {!isSettingsSurface && <>
        <div ref={scopeIndicatorRef} className="segmented tl-seg" role="group" aria-label={t('header.scope.aria')}>
          <button
            className={dataScope === 'local' ? 'active' : ''}
            aria-pressed={dataScope === 'local'}
            onClick={() => onScopeChange('local')}
          >
            <Smartphone className="h-3.5 w-3.5" />
            {t('header.scope.localButton')}
          </button>
          <button
            className={dataScope === 'cloud' ? 'active' : ''}
            ref={cloudScopeButtonRef}
            aria-pressed={dataScope === 'cloud'}
            aria-describedby={cloudNotice ? 'cloud-scope-notice-text' : undefined}
            onClick={onCloudScope}
          >
            <Cloud className="h-3.5 w-3.5" />
            {t('header.scope.cloud')}
          </button>
        </div>
        {cloudNotice && createPortal(
          <div
            ref={cloudNoticeRef}
            className="cloud-scope-notice"
            data-header-popover
            data-state={cloudNotice}
            style={cloudNoticeStyle}
          >
            <p id="cloud-scope-notice-text" className="cloud-scope-notice-text" role="status">
              {cloudNotice === 'checking'
                ? t('header.scope.cloudChecking')
                : cloudStatusError || t('header.scope.cloudSignedOut')}
            </p>
            {cloudNotice === 'unavailable' && (
              <div className="cloud-scope-notice-actions">
                <button
                  ref={cloudNoticeActionRef}
                  className="secondary-inline"
                  type="button"
                  onClick={() => {
                    onDismissCloudScopeNotice?.();
                    onOpenCloudSettings?.();
                  }}
                >
                  {t('header.scope.openCloudAccount')}
                </button>
                <button
                  className="icon-command cloud-scope-notice-close"
                  type="button"
                  aria-label={t('header.scope.dismissNotice')}
                  title={t('header.scope.dismissNotice')}
                  onClick={() => {
                    onDismissCloudScopeNotice?.();
                    cloudScopeButtonRef.current?.focus();
                  }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}

        </>}

        <div className="theme-menu" ref={themeMenuRef}>
          <button
            ref={themeButtonRef}
            className="icon-command theme-toggle"
            title={t('header.theme.current', { mode: THEME_LABELS[themeMode] })}
            aria-label={t('header.theme.current', { mode: THEME_LABELS[themeMode] })}
            aria-haspopup="menu"
            aria-expanded={themeMenuOpen}
            onClick={() => setThemeMenuOpen((open) => !open)}
          >
            {themeMode === 'light' ? <Sun className="h-4 w-4" /> : themeMode === 'dark' ? <Moon className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
            <span>{t('header.theme.label')}</span>
            <span className="theme-mode-label">{THEME_LABELS[themeMode]}</span>
          </button>
          {themeMenuOpen && createPortal(
            <div
              className="theme-menu-popover"
              data-header-popover
              ref={themePopoverRef}
              role="menu"
              aria-label={t('header.theme.menu')}
              style={themePopoverStyle}
              onKeyDown={handleThemeMenuKeyDown}
            >
              <div className="theme-menu-heading">{t('header.theme.menu')}</div>
              {(Object.keys(THEME_LABELS) as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  ref={(element) => { themeOptionRefs.current[(Object.keys(THEME_LABELS) as ThemeMode[]).indexOf(mode)] = element; }}
                  className="theme-menu-option"
                  role="menuitemradio"
                  aria-checked={themeMode === mode}
                  tabIndex={themeMode === mode ? 0 : -1}
                  onClick={(event) => {
                    onThemeChange(mode);
                    setThemeMenuOpen(false);
                    themeButtonRef.current?.focus();
                    // Pointer users should return to the leading context controls
                    // after choosing a theme; keyboard users keep the focused
                    // trigger in view so the next Tab step remains predictable.
                    if (event.detail > 0) {
                      window.requestAnimationFrame(() => {
                        const controls = headerControlsRef.current;
                        if (controls) scrollHeaderElement(controls, 0, 'auto');
                      });
                    }
                  }}
                >
                  {mode === 'light' ? <Sun className="h-4 w-4" /> : mode === 'dark' ? <Moon className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
                  <span>{THEME_LABELS[mode]}</span>
                  {themeMode === mode && <Check className="theme-menu-check h-4 w-4" aria-hidden="true" />}
                </button>
              ))}
            </div>,
            document.body,
          )}
        </div>
        </div>
        <button
          ref={headerControlsCueRef}
          className={`header-controls-scroll-cue${hasMoreHeaderControls ? ' is-visible' : ''}`}
          type="button"
          aria-label={t('header.moreControls')}
          title={t('header.moreControls')}
          aria-controls="header-controls"
          aria-hidden={!hasMoreHeaderControls}
          tabIndex={hasMoreHeaderControls ? 0 : -1}
          onClick={scrollHeaderControlsForward}
          onKeyDown={handleHeaderControlsCueKeyDown}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
