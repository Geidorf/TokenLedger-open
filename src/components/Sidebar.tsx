import { Cloud, Image as ImageIcon, Monitor, RefreshCw, Settings } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { IconSwap, SpinIcon } from './ActionLabel';
import { TokenLedgerIcon } from './brand/TokenLedgerIcon';
import type { Tab, CloudStatus } from '../types';
import { isUsageTab } from '../types';
import { showsWindowsLockscreenControls } from '../utils/frontendContracts';
import { useSegmentedIndicator } from '../hooks/useSegmentedIndicator';
import { useExitTransition } from '../hooks/useExitTransition';
import { useMovedItems } from '../hooks/useMovedItems';
import { handleWindowDragDoubleClick, handleWindowDragMouseDown } from './AppHeader';
import { t, useLang } from '../i18n';

type WallpaperTarget = 'desktop' | 'lockscreen';

interface SidebarProps {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  busy: { scan: boolean; sync: boolean };
  cloudAuthenticated: boolean;
  cloudStatusKnown?: boolean;
  cloudCapabilityVerified: boolean;
  cloudReady: boolean;
  /** 数据库信息未读到或读取失败时为 null（未知），不得显示为 0（GLB-01，T10.180）。 */
  pendingUploads: number | null;
  cloudStatus: CloudStatus;
  onScan: () => void;
  onSync: () => void;
  onCheckCloudStatus?: () => void;
  onWallpaper: (target: WallpaperTarget) => void;
  wallpaperBusy: boolean;
  appVersion: string;
  /**
   * 模型接入总开关（U-112）。只有明确打开时才出现一级分段（用量、Agent、供应商、网关、路由）；
   * 关闭或设置还没读到时只剩「用量」一页，一页不成导航，整条分段不画（评审 I1）。
   */
  modelAccessEnabled?: boolean;
}

export interface CloudSidebarStatusCopy {
  label: string;
  compactLabel: string;
}

export function cloudSidebarStatusCopy({
  authenticated,
  capabilityVerified,
  ready,
  pendingUploads,
  statusKnown = true,
}: {
  authenticated: boolean;
  capabilityVerified: boolean;
  ready: boolean;
  /** 数据库信息未读到或读取失败时为 null（未知），不得当作 0（GLB-01，T10.180）。 */
  pendingUploads: number | null;
  statusKnown?: boolean;
}): CloudSidebarStatusCopy {
  if (!statusKnown) {
    return { label: t('shell.cloud.unknown'), compactLabel: t('shell.cloud.unknownShort') };
  }
  if (!authenticated) {
    return { label: t('shell.cloud.signedOut'), compactLabel: t('shell.cloud.signedOutShort') };
  }
  if (!capabilityVerified) {
    return { label: t('shell.cloud.unverified'), compactLabel: t('shell.cloud.unverifiedShort') };
  }
  if (!ready) {
    return { label: t('shell.cloud.unsynced'), compactLabel: t('shell.cloud.unsyncedShort') };
  }
  if (pendingUploads === null) {
    return { label: t('shell.cloud.pendingUnknown'), compactLabel: t('shell.cloud.pendingUnknownShort') };
  }
  if (pendingUploads > 0) {
    return { label: t('shell.cloud.pending', { count: pendingUploads }), compactLabel: t('shell.cloud.pendingShort') };
  }
  return { label: t('shell.cloud.ready'), compactLabel: t('shell.cloud.readyShort') };
}

interface NavItem {
  id: Tab;
  label: string;
  matches: (tab: Tab) => boolean;
}

/**
 * 顶栏一级分段顺序：用量在最前，其后是模型接入的 Agent、供应商、网关、路由；设置收进右侧齿轮。
 * 用量的子页（概览、请求、会话、额度、报告）由页头的二级分段切换（见 AppHeader）。
 */
const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', get label() { return t('shell.nav.usage'); }, matches: isUsageTab },
  { id: 'agents', get label() { return t('shell.nav.agents'); }, matches: (tab) => tab === 'agents' },
  { id: 'providers', get label() { return t('shell.nav.providers'); }, matches: (tab) => tab === 'providers' },
  { id: 'gateway', get label() { return t('shell.nav.gateway'); }, matches: (tab) => tab === 'gateway' || tab === 'gatewaylog' },
  { id: 'routing', get label() { return t('shell.nav.routing'); }, matches: (tab) => tab === 'routing' },
];

/** 一级分段。「模型接入」一开它淡入，一关在原处淡出：这份副本不占位，顶栏不会为它多出一行。 */
function PageSwitch({ activeTab, onTabChange }: Pick<SidebarProps, 'activeTab' | 'onTabChange'>) {
  // The active page's thumb slides between segments (T10.150); items keep aria-current.
  const indicatorRef = useSegmentedIndicator<HTMLElement>('[aria-current="page"]');
  const nav = useRef<HTMLElement | null>(null);
  useExitTransition(nav, true, { pinned: true });
  const attach = useCallback((element: HTMLElement | null) => {
    nav.current = element;
    indicatorRef(element);
  }, [indicatorRef]);
  return (
    <nav
      ref={attach}
      className="topbar-nav tl-seg"
      data-window-drag-block
      aria-label={t('shell.nav.aria')}
    >
      {NAV_ITEMS.map((item) => {
        const current = item.matches(activeTab);
        return (
          <button
            key={item.id}
            type="button"
            className={`topbar-nav-item${current ? ' is-active' : ''}`}
            aria-current={current ? 'page' : undefined}
            onClick={() => onTabChange(current ? activeTab : item.id)}
          >
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}

/** 同步还差哪一步。办完了它在原处淡掉，左边的云端状态滑过来补位。 */
function SyncRecovery({ hint, label, action, onClick }: { hint: string; label: string; action: string; onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useExitTransition(button, true, { pinned: true });
  return (
    <>
      <span id="sidebar-sync-recovery-hint" className="sr-only">{hint}</span>
      <button
        ref={button}
        className="topbar-text-btn"
        type="button"
        aria-label={action}
        data-tooltip={label}
        title={action}
        onClick={onClick}
      >
        {label}
      </button>
    </>
  );
}

/**
 * Only a real macOS Tauri window has the NSVisualEffectView behind the
 * webview. Browser fixtures (including mockIPC, which has no window
 * metadata) get the opaque bar instead of a translucent slab.
 */
function hasNativeVibrancy() {
  if (typeof window === 'undefined' || document.documentElement.dataset.platform !== 'macos') return false;
  const internals = (window as Window & { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__;
  return Boolean(internals?.metadata?.currentWindow?.label);
}

/**
 * 窗口顶栏：左侧品牌，中间一级页面分段（模型接入打开时才有），右侧扫描、同步、
 * 壁纸与设置等全局图标动作。整条栏是窗口拖动区，控件除外。
 */
export function Sidebar({
  activeTab,
  onTabChange,
  busy,
  cloudAuthenticated,
  cloudStatusKnown = true,
  cloudCapabilityVerified,
  cloudReady,
  pendingUploads,
  onScan,
  onSync,
  onCheckCloudStatus,
  onWallpaper,
  wallpaperBusy,
  appVersion,
  modelAccessEnabled,
}: SidebarProps) {
  const showLockscreenControls = showsWindowsLockscreenControls();
  const [nativeVibrancy] = useState(hasNativeVibrancy);
  // 此刻没用的就不出现（评审 I1）：总开关关着时这四页没有内容可看，入口留在设置的「模型接入」分区；
  // 深链与旧 hash 由 App 改落到那个分区并说明，不会白屏。
  const showNav = modelAccessEnabled === true;
  // Labels read the current language directly; subscribing re-renders the bar when it changes.
  useLang();

  const statusLive = busy.scan || busy.sync;
  const { label: cloudStatusLabel, compactLabel: compactCloudStatusLabel } = cloudSidebarStatusCopy({
    authenticated: cloudAuthenticated,
    capabilityVerified: cloudCapabilityVerified,
    ready: cloudReady,
    pendingUploads,
    statusKnown: cloudStatusKnown,
  });
  const syncDisabled = busy.sync || !cloudStatusKnown || !cloudAuthenticated || !cloudCapabilityVerified;
  // 两枚壁纸按钮共用一个忙标记：点了哪一枚就哪一枚转，另一枚只是暂时按不了。
  // 从设置里开始的写入没有点这里，两枚都转。
  const [pressedWallpaper, setPressedWallpaper] = useState<WallpaperTarget | null>(null);
  if (!wallpaperBusy && pressedWallpaper) setPressedWallpaper(null);
  const writingWallpaper = (target: WallpaperTarget) => wallpaperBusy && (!pressedWallpaper || pressedWallpaper === target);
  const startWallpaper = (target: WallpaperTarget) => {
    setPressedWallpaper(target);
    onWallpaper(target);
  };
  const wallpaperActionTitle = wallpaperBusy ? t('shell.wallpaper.busy') : t('shell.wallpaper.desktop');
  const lockscreenWallpaperActionTitle = wallpaperBusy ? t('shell.wallpaper.busy') : t('shell.wallpaper.lockscreen');
  const scanActionAriaLabel = busy.scan ? t('shell.scan.busy') : t('shell.scan.aria');
  const scanActionTitle = busy.scan ? t('shell.scan.busy') : t('shell.scan.title');
  const syncActionAriaLabel = busy.sync
    ? t('shell.sync.busy')
    : !cloudStatusKnown
      ? t('shell.sync.checkFirst')
      : t('shell.sync.now');
  const syncActionTitle = busy.sync
    ? t('shell.sync.busy')
    : !cloudStatusKnown
      ? t('shell.sync.checkInSettings')
      : !cloudAuthenticated
      ? t('shell.sync.signInFirst')
      : !cloudCapabilityVerified
        ? t('shell.sync.verifyFirst')
        : t('shell.sync.nowTitle');
  const syncRecoveryHint = !busy.sync && !cloudStatusKnown
    ? t('shell.sync.hintCheck')
    : !busy.sync && !cloudAuthenticated
    ? t('shell.sync.hintSignIn')
    : !busy.sync && !cloudCapabilityVerified
      ? t('shell.sync.hintVerify')
      : null;
  const syncRecoveryAriaLabel = !cloudStatusKnown
    ? t('shell.sync.recoverCheck')
    : !cloudAuthenticated
    ? t('shell.sync.recoverSignIn')
    : t('shell.sync.recoverVerify');
  const syncRecoveryLabel = t(!cloudStatusKnown ? 'shell.sync.recoverCheckShort' : !cloudAuthenticated ? 'shell.sync.recoverSignInShort' : 'shell.sync.recoverVerifyShort');
  const settingsActive = activeTab === 'settings';
  // 云端走到哪一步，右边这一组就有多宽；窄窗里它一变，中间的页签也得让一让。
  const cloudStanding = [compactCloudStatusLabel, syncRecoveryHint && syncRecoveryLabel].join();
  const bar = useRef<HTMLElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  useMovedItems(bar, cloudStanding);
  useMovedItems(actions, cloudStanding, { nested: true });

  return (
    <header
      ref={bar}
      className="app-topbar window-drag-surface"
      data-vibrancy={nativeVibrancy ? 'native' : undefined}
      data-nav={showNav ? 'pages' : 'none'}
      onMouseDown={handleWindowDragMouseDown}
      onDoubleClick={handleWindowDragDoubleClick}
    >
      <div className="topbar-brand" title={`TokenLedger${appVersion ? ` v${appVersion}` : ''} · ${t('shell.brand')}`}>
        <TokenLedgerIcon className="topbar-logo-mark" />
        <span className="topbar-title">TokenLedger</span>
      </div>

      {showNav && <PageSwitch activeTab={activeTab} onTabChange={onTabChange} />}

      <div ref={actions} className="topbar-actions" data-window-drag-block>
        <div
          className="topbar-status"
          id="sidebar-cloud-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          title={cloudStatusLabel}
        >
          <span
            className={`sidebar-status-dot ${cloudReady ? 'is-online' : cloudAuthenticated ? 'is-warning' : 'is-offline'}${statusLive ? ' tl-live-dot' : ''}`}
            aria-hidden="true"
          />
          <span className="sr-only">{cloudStatusLabel}</span>
          <span className="topbar-status-label" aria-hidden="true">{compactCloudStatusLabel}</span>
        </div>
        {syncRecoveryHint && (
          <SyncRecovery
            hint={syncRecoveryHint}
            label={syncRecoveryLabel}
            action={syncRecoveryAriaLabel}
            onClick={() => {
              if (!cloudStatusKnown && onCheckCloudStatus) {
                onCheckCloudStatus();
              } else {
                onTabChange('settings');
              }
            }}
          />
        )}
        <button
          type="button"
          className="topbar-icon-btn"
          aria-label={scanActionAriaLabel}
          data-tooltip={scanActionTitle}
          disabled={busy.scan}
          aria-busy={busy.scan || undefined}
          onClick={onScan}
          title={scanActionTitle}
        >
          <SpinIcon icon={RefreshCw} busy={busy.scan} />
        </button>
        <button
          type="button"
          className="topbar-icon-btn"
          aria-label={syncActionAriaLabel}
          data-tooltip={syncActionTitle}
          disabled={syncDisabled}
          aria-busy={busy.sync || undefined}
          aria-describedby={syncRecoveryHint ? 'sidebar-sync-recovery-hint' : undefined}
          onClick={onSync}
          title={syncActionTitle}
        >
          <IconSwap icon={Cloud} active={busy.sync} />
        </button>
        <span className="topbar-divider" aria-hidden="true" />
        <div className="topbar-tools" role="group" aria-label={t('shell.tools')} aria-busy={wallpaperBusy || undefined}>
          {/* T10.123 删除了「桌面挂件」按钮：它与单击托盘图标完全等价；两块挂件的开关在设置 →「桌面挂件」分区。 */}
          <button
            type="button"
            className="topbar-icon-btn"
            aria-label={writingWallpaper('desktop') ? t('shell.wallpaper.desktopBusy') : t('shell.wallpaper.desktopAction')}
            disabled={wallpaperBusy}
            aria-busy={writingWallpaper('desktop') || undefined}
            title={wallpaperActionTitle}
            onClick={() => startWallpaper('desktop')}
          >
            <IconSwap icon={ImageIcon} active={writingWallpaper('desktop')} />
          </button>
          {showLockscreenControls && (
            <button
              type="button"
              className="topbar-icon-btn"
              aria-label={writingWallpaper('lockscreen') ? t('shell.wallpaper.lockscreenBusy') : t('shell.wallpaper.lockscreenAction')}
              disabled={wallpaperBusy}
              aria-busy={writingWallpaper('lockscreen') || undefined}
              title={lockscreenWallpaperActionTitle}
              onClick={() => startWallpaper('lockscreen')}
            >
              <IconSwap icon={Monitor} active={writingWallpaper('lockscreen')} />
            </button>
          )}
        </div>
        <button
          type="button"
          className={`topbar-icon-btn${settingsActive ? ' is-active' : ''}`}
          aria-label={t('shell.settings')}
          aria-current={settingsActive ? 'page' : undefined}
          title={t('shell.settings')}
          onClick={() => onTabChange('settings')}
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
