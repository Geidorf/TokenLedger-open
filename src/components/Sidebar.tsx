import { ChartColumn, Cloud, Gauge, Plug, RefreshCw, ScrollText, Search, Settings, type LucideIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { SpinIcon } from './ActionLabel';
import { TokenLedgerIcon } from './brand/TokenLedgerIcon';
import type { DataScope, Tab } from '../types';
import { useSegmentedIndicator } from '../hooks/useSegmentedIndicator';
import { useExitTransition } from '../hooks/useExitTransition';
import { useMovedItems } from '../hooks/useMovedItems';
import { handleWindowDragDoubleClick, handleWindowDragMouseDown } from './AppHeader';
import { DataFreshness, type HeaderDataStatus } from './DataFreshness';
import { navGroupForTab, type NavGroup } from '../utils/usageNavigation';
import { paletteShortcut } from '../utils/shortcut';
import { t, useLang } from '../i18n';

interface SidebarProps {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  busy: { scan: boolean; sync: boolean };
  dataScope: DataScope;
  dataStatus: HeaderDataStatus;
  /** 本机保存过云端连接。没连过云端的人看不到云端这一行，要连去设置。 */
  cloudConfigured: boolean;
  cloudAuthenticated: boolean;
  cloudStatusKnown?: boolean;
  cloudCapabilityVerified: boolean;
  cloudReady: boolean;
  /** 数据库信息未读到或读取失败时为 null（未知），不得显示为 0（GLB-01，T10.180）。 */
  pendingUploads: number | null;
  onScan: () => void;
  onSync: () => void;
  onCheckCloudStatus: () => void;
  onOpenCloudSettings: () => void;
  onOpenPalette: () => void;
  appVersion: string;
  /**
   * 模型接入总开关（U-112）。只有明确打开时才出现「接入」；关闭或设置还没读到时不画（评审 I1），
   * 入口留在设置的「模型接入」分区，深链与旧 hash 由 App 改落到那里。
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
  group: Exclude<NavGroup, 'settings'>;
  readonly label: string;
  icon: LucideIcon;
  first: Tab;
}

const NAV_ITEMS: NavItem[] = [
  { group: 'overview', get label() { return t('shell.nav.overview'); }, icon: ChartColumn, first: 'dashboard' },
  { group: 'allowances', get label() { return t('shell.nav.allowances'); }, icon: Gauge, first: 'allowances' },
  { group: 'ledger', get label() { return t('shell.nav.ledger'); }, icon: ScrollText, first: 'logs' },
  { group: 'access', get label() { return t('shell.nav.access'); }, icon: Plug, first: 'agents' },
];

function NavButton({ icon: Icon, label, current, onClick }: { icon: LucideIcon; label: string; current: boolean; onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // 「模型接入」一关，这一项在原处淡出。
  useExitTransition(button, true, { pinned: true });
  return (
    <button ref={button} type="button" className="side-item" title={label} aria-current={current ? 'page' : undefined} onClick={onClick}>
      <Icon aria-hidden="true" />
      <span>{label}</span>
    </button>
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

/** 云端走到哪一步，以及此刻按下去会做什么：能同步就同步，差一步就去补那一步。 */
function CloudRow({ busy, authenticated, statusKnown, verified, ready, pendingUploads, onSync, onCheck, onOpenSettings }: {
  busy: boolean;
  authenticated: boolean;
  statusKnown: boolean;
  verified: boolean;
  ready: boolean;
  pendingUploads: number | null;
  onSync: () => void;
  onCheck: () => void;
  onOpenSettings: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useExitTransition(row, true, { pinned: true });
  const { label, compactLabel } = cloudSidebarStatusCopy({
    authenticated, capabilityVerified: verified, ready, pendingUploads, statusKnown,
  });
  const action = busy ? { label: t('shell.sync.busy'), run: onSync }
    : !statusKnown ? { label: t('shell.sync.recoverCheck'), run: onCheck }
      : !authenticated ? { label: t('shell.sync.recoverSignIn'), run: onOpenSettings }
        : !verified ? { label: t('shell.sync.recoverVerify'), run: onOpenSettings }
          : { label: t('shell.sync.now'), run: onSync };
  const tone = ready ? 'is-online' : authenticated ? 'is-warning' : 'is-offline';
  return (
    <div ref={row} className="side-status">
      <button type="button" className="side-status-btn" aria-label={action.label} title={action.label} disabled={busy} aria-busy={busy || undefined} onClick={action.run}>
        <SpinIcon icon={busy ? RefreshCw : Cloud} busy={busy} />
      </button>
      <div className="side-status-text" id="sidebar-cloud-status" role="status" aria-live="polite" aria-atomic="true" title={label}>
        <span className={`sidebar-status-dot ${tone}${busy ? ' tl-live-dot' : ''}`} aria-hidden="true" />
        <span className="sr-only">{label}</span>
        <span aria-hidden="true">{t('shell.cloud.row', { status: compactLabel })}</span>
      </div>
    </div>
  );
}

/**
 * 侧栏：品牌、搜索或跳转、一级入口、设置，最下面是这份数据有多新。窄窗口收成一列图标，
 * 手机宽度落到窗口底部。空白处可以拖动窗口。
 */
export function Sidebar({
  activeTab,
  onTabChange,
  busy,
  dataScope,
  dataStatus,
  cloudConfigured,
  cloudAuthenticated,
  cloudStatusKnown = true,
  cloudCapabilityVerified,
  cloudReady,
  pendingUploads,
  onScan,
  onSync,
  onCheckCloudStatus,
  onOpenCloudSettings,
  onOpenPalette,
  appVersion,
  modelAccessEnabled,
}: SidebarProps) {
  // Labels read the current language directly; subscribing re-renders the bar when it changes.
  useLang();
  const [nativeVibrancy] = useState(hasNativeVibrancy);
  const group = navGroupForTab(activeTab);
  // 每一组回到上次看的那一页，不必每回从第一页找起。
  const lastPage = useRef<Partial<Record<NavGroup, Tab>>>({});
  lastPage.current[group] = activeTab;
  // The active page's thumb slides between rows (T10.150); items keep aria-current.
  const indicatorRef = useSegmentedIndicator<HTMLElement>('[aria-current="page"]');
  const foot = useRef<HTMLDivElement>(null);
  useMovedItems(foot, String(cloudConfigured));
  const items = NAV_ITEMS.filter((item) => item.group !== 'access' || modelAccessEnabled === true);
  const scanLabel = busy.scan ? t('shell.scan.busy') : t('shell.scan.aria');
  const shortcut = paletteShortcut();

  return (
    <aside
      className="app-sidebar window-drag-surface"
      data-vibrancy={nativeVibrancy ? 'native' : undefined}
      onMouseDown={handleWindowDragMouseDown}
      onDoubleClick={handleWindowDragDoubleClick}
    >
      <div className="side-brand" title={`TokenLedger${appVersion ? ` v${appVersion}` : ''} · ${t('shell.brand')}`}>
        <TokenLedgerIcon className="side-logo" />
        <span className="side-title">TokenLedger</span>
      </div>

      <button type="button" className="side-search" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" title={`${t('palette.open')} ${shortcut}`} onClick={onOpenPalette}>
        <Search aria-hidden="true" />
        <span>{t('palette.open')}</span>
        <kbd aria-hidden="true">{shortcut}</kbd>
      </button>

      <nav ref={indicatorRef} className="side-nav tl-seg" aria-label={t('shell.nav.aria')}>
        {items.map((item) => (
          <NavButton
            key={item.group}
            icon={item.icon}
            label={item.label}
            current={group === item.group}
            onClick={() => onTabChange(group === item.group ? activeTab : lastPage.current[item.group] ?? item.first)}
          />
        ))}
        <NavButton icon={Settings} label={t('shell.settings')} current={group === 'settings'} onClick={() => onTabChange('settings')} />
      </nav>

      <div ref={foot} className="side-foot">
        {cloudConfigured && (
          <CloudRow
            busy={busy.sync}
            authenticated={cloudAuthenticated}
            statusKnown={cloudStatusKnown}
            verified={cloudCapabilityVerified}
            ready={cloudReady}
            pendingUploads={pendingUploads}
            onSync={onSync}
            onCheck={onCheckCloudStatus}
            onOpenSettings={onOpenCloudSettings}
          />
        )}
        <div className="side-status">
          <button type="button" className="side-status-btn" aria-label={scanLabel} title={scanLabel} disabled={busy.scan} aria-busy={busy.scan || undefined} onClick={onScan}>
            <SpinIcon icon={RefreshCw} busy={busy.scan} />
          </button>
          <DataFreshness dataScope={dataScope} dataStatus={dataStatus} />
        </div>
      </div>
    </aside>
  );
}
