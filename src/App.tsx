import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCommandPalette } from './hooks/useCommandPalette';
import { useTheme } from './hooks/useTheme';
import { t, useLang } from './i18n';
import { reportError } from './utils/reportError';

import { AppHeader } from './components/AppHeader';
import { appCommands } from './components/appCommands';
import { CommandPalette } from './components/CommandPalette';
import { LedgerRebuiltNotice } from './components/LedgerRebuiltNotice';
import { DashboardTab, dashboardQueryIdentity } from './components/DashboardTab';
import { BehaviorAnalysisView } from './components/BehaviorAnalysisView';
import { UsagePage } from './components/usage/UsagePage';
import { usageSubForTab } from './utils/usageNavigation';
import { UsageAllowancesView } from './components/usage/UsageAllowancesView';
import { UsageToolbar } from './components/usage/UsageToolbar';
import { LoadingSkeleton } from './components/LoadingSkeleton';
import { lazy } from './components/lazy';
import { Sidebar } from './components/Sidebar';
import { ToastRegion, toastAutoDismissMs } from './components/Toast';
import { dismissActiveToast, enqueueToast, type QueuedToast } from './utils/toastQueue';
import { ConfirmDialog } from './components/ConfirmDialog';
import { FirstRunGuide } from './features/onboarding/FirstRunGuide';
import { readOnboardingVisibility } from './features/onboarding/onboardingState';
import {
  cloudStatsIdentity,
  hasCloudCapability,
  showsWindowsLockscreenControls,
} from './utils/frontendContracts';

import {
  AppSettings,
  BusyState,
  isModelTab,
  Tab,
  ToastAction,
  ToastMessage,
  ToastType,
  UsageDetailsResponse,
  isUsageTab,
} from './types';
import type { DetailFilters } from './types';
import type { EntitySelection } from './hooks/useEntityDashboard';

import { readPersistedCloudSetup, useCloud } from './hooks/useCloud';
import { useCloudLifecycle } from './hooks/useCloudLifecycle';
import { useQuota } from './hooks/useQuota';
import { useSettings } from './hooks/useSettings';
import { usePriceEditor } from './hooks/usePriceEditor';
import { useDataMaintenance } from './hooks/useDataMaintenance';
import { announceUsageCsv } from './hooks/usageCsvExport';
import { useTokenMode } from './hooks/useTokenMode';
import { useAppVersion } from './hooks/useAppVersion';
import { EMPTY_DETAIL_FILTERS, useUsageDetails } from './hooks/useUsageDetails';
import { useEntityDashboard } from './hooks/useEntityDashboard';
import { useStats } from './hooks/useStats';
import { useBehaviorAnalysis } from './hooks/useBehaviorAnalysis';
import { useProjectDimension } from './hooks/useProjectDimension';
import { requestProjectDimensionFocus } from './utils/projectDimension';
import { legacySettingsRedirect } from './utils/settingsNavigation';
import { directTabFromHash, useHashNavigation } from './hooks/useHashNavigation';
import { isRealSessionId, openSessionDetail, useSessionDetailRoute } from './features/sessionDetail/sessionDetailRoute';
import { errorMessage } from './utils/errorText';
import { behaviorDayRange, dayDrillCopy, useDayDrill } from './hooks/useDayDrill';
import type { ConfirmationRequest, RequestConfirmation } from './utils/confirmation';
import { useNativeEvents } from './hooks/useNativeEvents';
import { useBackendLanguage } from './hooks/useBackendLanguage';
import { focusWhenMounted } from './utils/focusWhenMounted';

const EntityDashboardModal = lazy(() => import('./components/EntityDashboardModal'));
const SessionDetailPage = lazy(() => import('./features/sessionDetail/SessionDetailPage'));
const LiveWallpaperView = lazy(() => import('./components/LiveWallpaperView').then((module) => ({ default: module.LiveWallpaperView })));
const LogsTable = lazy(() => import('./components/LogsTable'));
const GatewayQuitGuard = lazy(() => import('./features/gateway/GatewayQuitGuard'));
const ModelWorkspaceContent = lazy(() => import('./features/gateway/ModelWorkspace'));
const ModelWorkspaceHeader = lazy(() => import('./features/gateway/ModelWorkspace').then((module) => ({ default: module.ModelWorkspaceHeader })));
const SettingsTab = lazy(() => import('./components/SettingsTab'));
const ShareCardModal = lazy(() => import('./components/ShareCardModal'));
const WidgetView = lazy(() => import('./components/WidgetView'));
const PeriodReportView = lazy(() => import('./components/report/PeriodReportView'));

function currentTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function initialTabFromLocation(): Tab {
  const redirect = legacySettingsRedirect(window.location.hash);
  if (redirect) {
    window.history.replaceState(null, '', `#${redirect}`);
    return 'settings';
  }
  const directTab = directTabFromHash(window.location.hash);
  if (directTab) return directTab;
  return window.location.hash.startsWith('#settings-') ? 'settings' : 'dashboard';
}

function MainApp() {
  // 订阅界面语言：本组件里既有一次性提示（回调里取当前语言即可），
  // 也有渲染期文案（aria-label 与壁纸提示），后者需要语言变化时重渲染。
  useLang();
  useBackendLanguage();
  const theme = useTheme();

  useNativeEvents(async () => {
    const { listen } = await import('@tauri-apps/api/event');
    return listen('single-instance-restore', async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const window = getCurrentWindow();
        await window.show();
        await window.unminimize();
        await window.setFocus();
      } catch (error) {
        // 单次启动恢复失败不影响本次运行：走统一出口，DEV 下留痕，生产不打扰用户。
        reportError(error, 'secondary-launch-restore');
      }
    });
  }, []);

  // Tab & Scroll state
  const [activeTab, setActiveTab] = useState<Tab>(() => initialTabFromLocation());
  const contentRef = useRef<HTMLElement>(null);
  const tabScrollPositions = useRef<Record<Tab, number>>({ dashboard: 0, logs: 0, behavior: 0, allowances: 0, reports: 0, settings: 0, agents: 0, providers: 0, gateway: 0, gatewaylog: 0, routing: 0 });
  const [gatewayRefreshKey, setGatewayRefreshKey] = useState(0);
  const [settingsAnchor, setSettingsAnchor] = useState<string | null>(null);

  // UI feedback state
  const [busy, setBusy] = useState<BusyState>({
    scan: false, sync: false, wallpaper: false, auth: false,
    config: false, settings: false, prices: false, db: false,
  });
  const [shareCardOpen, setShareCardOpen] = useState(false);
  const toastSeqRef = useRef(0);
  const [toastQueue, setToastQueue] = useState<QueuedToast[]>([]);
  const message = toastQueue[0] ?? null;
  const [toastPaused, setToastPaused] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const confirmationResolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const showMessage = useCallback((type: ToastType, text: string, options?: { transient?: boolean; action?: ToastAction }) => {
    const id = ++toastSeqRef.current;
    setToastQueue((current) => enqueueToast(current, { id, type, text, transient: options?.transient, action: options?.action }));
  }, []);
  const setToastMessage = useCallback((next: ToastMessage | null) => {
    if (!next) {
      setToastPaused(false);
      setToastQueue([]);
    } else {
      const id = ++toastSeqRef.current;
      setToastQueue((current) => enqueueToast(current, { id, ...next }));
    }
  }, []);
  const dismissMessage = useCallback((expectedId?: number) => {
    setToastQueue((current) => dismissActiveToast(current, expectedId));
  }, []);
  // 每周一 / 每月 1 日后台生成报告提醒时（`period_report.rs`），开着的窗口也提示一次。
  useNativeEvents(async () => {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<{ kind?: string }>('period-report-ready', (event) => {
      showMessage('info', t(event.payload?.kind === 'month' ? 'app.reportReady.month' : 'app.reportReady.week'));
    });
  }, [showMessage]);
  const requestConfirmation = useCallback<RequestConfirmation>((request) => new Promise((resolve) => {
    confirmationResolverRef.current?.(false);
    confirmationResolverRef.current = resolve;
    setConfirmation(request);
  }), []);
  const settleConfirmation = useCallback((confirmed: boolean) => {
    const resolve = confirmationResolverRef.current;
    confirmationResolverRef.current = null;
    setConfirmation(null);
    resolve?.(confirmed);
  }, []);

  useEffect(() => () => {
    confirmationResolverRef.current?.(false);
    confirmationResolverRef.current = null;
  }, []);

  const changeTab = useCallback((next: Tab, reset = false) => {
    setActiveTab((currentTab) => {
      if (next === currentTab) {
        if (reset && contentRef.current) contentRef.current.scrollTop = 0;
        return currentTab;
      }
      if (contentRef.current) tabScrollPositions.current[currentTab] = contentRef.current.scrollTop;
      if (reset) tabScrollPositions.current[next] = 0;
      window.requestAnimationFrame(() => {
        if (contentRef.current) contentRef.current.scrollTop = tabScrollPositions.current[next];
      });
      return next;
    });
  }, []);

  /** 打开设置页并滚到指定分区。 */
  const openSettings = useCallback((anchor: string) => {
    setSettingsAnchor(anchor);
    changeTab('settings');
  }, [changeTab]);

  // 挂件/桌面小组件里的“设置”：原生侧拉起主窗口后广播 `open-settings`，
  // 这里切到设置页并滚到对应分区（T10.110）。
  useNativeEvents(async () => {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<{ anchor?: string }>('open-settings', (event) => {
      const anchor = event.payload?.anchor;
      openSettings(legacySettingsRedirect(anchor) || anchor || 'settings-scan');
    });
  }, [openSettings]);

  useHashNavigation(changeTab);
  const sessionDetail = useSessionDetailRoute(activeTab, changeTab);

  // 1. Cloud Hook
  // useCloud 要在统计、明细与实体看板之前建立，清理它们的动作因此经 ref 转交（见下方的转交 effect）。
  const resetCloudViewsRef = useRef<() => void>(() => {});
  const resetCloudViews = useCallback(() => resetCloudViewsRef.current(), []);

  const cloud = useCloud({
    showMessage,
    onClearCloudScopedState: resetCloudViews,
    currentTimezone,
  });

  // 2. Settings Hook
  const settings = useSettings({
    showMessage,
    confirm: requestConfirmation,
    loadQuotas: () => quota.loadQuotas(),
    loadQuotaSyncStatus: () => quota.loadQuotaSyncStatus(),
    cloudStatus: cloud.cloudStatus,
    cloudSetup: cloud.cloudSetup,
    openSettings,
    setBusy,
  });

  const reloadStats = () => statsHook.loadStats();
  const prices = usePriceEditor({ showMessage, confirm: requestConfirmation, setBusy, loadStats: reloadStats });
  const maintenance = useDataMaintenance({ showMessage, confirm: requestConfirmation, setBusy, loadStats: reloadStats, currentTimezone });
  const { showTotalTokens, toggleTokenMode } = useTokenMode();
  const appVersion = useAppVersion();

  // 3. Quota Hook
  const quota = useQuota({
    showMessage,
    confirm: requestConfirmation,
    loadSettings: settings.loadSettings,
    saveSettings: settings.saveSettings,
    setBusy,
  });

  // 4. Stats Hook. Declared before the detail hooks so they can consume its
  // real query context; the detail/entity callbacks useStats needs from them
  // are forwarded through refs to break the declaration cycle.
  const refreshDetailsRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const setDetailFiltersRef = useRef<React.Dispatch<React.SetStateAction<DetailFilters>>>(() => {});
  const setDetailsRef = useRef<React.Dispatch<React.SetStateAction<UsageDetailsResponse | null>>>(() => {});
  const setEntitySelectionRef = useRef<React.Dispatch<React.SetStateAction<EntitySelection | null>>>(() => {});
  const forwardRefreshDetails = useCallback(() => refreshDetailsRef.current(), []);
  const forwardSetDetailFilters = useCallback<React.Dispatch<React.SetStateAction<DetailFilters>>>(
    (value) => setDetailFiltersRef.current(value),
    [],
  );
  const forwardSetDetails = useCallback<React.Dispatch<React.SetStateAction<UsageDetailsResponse | null>>>(
    (value) => setDetailsRef.current(value),
    [],
  );
  const forwardSetEntitySelection = useCallback<React.Dispatch<React.SetStateAction<EntitySelection | null>>>(
    (value) => setEntitySelectionRef.current(value),
    [],
  );

  const statsHook = useStats({
    showMessage,
    activeCloudConfig: cloud.activeCloudConfig,
    cloudStatus: cloud.cloudStatus,
    cloudStatusKnown: cloud.cloudStatusKnown,
    appSettings: settings.appSettings,
    setCloudSetup: cloud.setCloudSetup,
    refreshCloudStatus: cloud.refreshCloudStatus,
    loadDbInfo: maintenance.loadDbInfo,
    loadQuotaSyncStatus: quota.loadQuotaSyncStatus,
    loadSettings: async () => { await settings.loadSettings(); },
    activeTab,
    refreshDetails: forwardRefreshDetails,
    setDetailFilters: forwardSetDetailFilters,
    setDetails: forwardSetDetails,
    setEntitySelection: forwardSetEntitySelection,
    showTotalTokens,
    openSettings,
    setBusy,
    currentTimezone,
  });

  // T10.163 复核修复（P2-1/P2-2/R2-2）：EntityDashboardModal 的「占总预估
  // 费用」需要一个与实体查询同源的全局总数做分母；这里只搭桥传值（含
  // generatedAt），逐字段可比性判定与新鲜度比较都在 EntityDashboardModal
  // 内部（sameCostQueryScope / sameFreshnessWindow）完成。R2-2 更正：上一版
  // 这里写"Stats v2 契约没有给实体看板自身的新鲜度字段"不成立——本地与云端
  // 的实体看板响应都带 meta.generatedAt，详见本任务日志复核修复 R2-2 小节与
  // 组件内文档注释。
  const globalCostContext = useMemo(() => (
    statsHook.stats
      ? {
          totalCost: statsHook.stats.summary.totalCost,
          query: statsHook.stats.meta?.query ?? null,
          scope: statsHook.dataScope,
          stale: statsHook.stats.meta?.stale ?? false,
          generatedAt: statsHook.stats.meta?.generatedAt ?? null,
        }
      : null
  ), [statsHook.stats, statsHook.dataScope]);

  const behaviorAnalysis = useBehaviorAnalysis({
    scope: statsHook.dataScope,
    range: statsHook.range,
    customRange: statsHook.customRange,
    timezone: currentTimezone(),
    dayStartHour: settings.appSettings.day_rollover_hour,
    active: activeTab === 'behavior',
  });
  const projectDimension = useProjectDimension(activeTab === 'behavior');

  // react-hooks/exhaustive-deps 无法把 `statsHook.loadStats` 这类成员访问收窄成
  // 稳定引用，只会要求把整个 statsHook 放进依赖数组——而 hook 每次渲染都返回新
  // 对象，那等于让下面的 effect 每帧重跑。先解构出具体成员，依赖既精确又可被
  // 规则静态验证。
  const { triggerSync } = statsHook;
  const { refreshCloudStatus } = cloud;

  // 5. Usage Details Hook, on the stats hook's real query context.
  const usageDetails = useUsageDetails({
    dataScope: statsHook.dataScope,
    range: statsHook.range,
    customRange: statsHook.customRange,
    deviceFilter: statsHook.deviceFilter,
    stats: statsHook.stats,
    statsError: statsHook.statsError,
    currentTimezone,
  });

  // 6. Entity Dashboard Hook
  const entityDashboard = useEntityDashboard({
    dataScope: statsHook.dataScope,
    range: statsHook.range,
    customRange: statsHook.customRange,
    deviceFilter: statsHook.deviceFilter,
    activeTab,
    detailFilters: usageDetails.detailFilters,
    setDetailFilters: usageDetails.setDetailFilters,
    stats: statsHook.stats,
    currentTimezone,
    setMessage: setToastMessage,
    changeTab,
  });

  // 7. Overview day drill-down (audit P0-1): a single-day custom range with
  // cleared filters, plus the remembered origin behind the details page's
  // "return" chip.
  const dayDrill = useDayDrill({
    scope: statsHook.dataScope,
    activeTab,
    range: statsHook.range,
    customRange: statsHook.customRange,
    filters: usageDetails.detailFilters,
    changeRange: statsHook.changeRange,
    setFilters: usageDetails.setDetailFilters,
    changeTab,
  });

  // Keep the forwarders pointed at the latest hook instances.
  useEffect(() => {
    refreshDetailsRef.current = usageDetails.refreshDetails;
    setDetailFiltersRef.current = usageDetails.setDetailFilters;
    setDetailsRef.current = usageDetails.setDetails;
    setEntitySelectionRef.current = entityDashboard.setEntitySelection;
    resetCloudViewsRef.current = () => {
      statsHook.resetStats();
      usageDetails.resetDetails();
      entityDashboard.resetEntity();
    };
  });

  const { signOut } = useCloudLifecycle({
    activeTab,
    cloud,
    quota,
    stats: statsHook,
    details: usageDetails,
    entity: entityDashboard,
    resetCloudViews,
    loadSettings: settings.loadSettings,
    loadPrices: prices.loadPrices,
    loadDbInfo: maintenance.loadDbInfo,
    showMessage,
    setBusy,
  });

  // 没读登录状态之前，后端状态里的 configured 还是初值，所以看本机保存的连接配置。
  // 用已保存的那份（activeCloudConfig），不用输入框里的草稿（cloudConfig）：填到一半不算「已配置」，
  // 云端账户分区也就不会拿草稿去读钥匙串。
  const cloudConfigured = Boolean(cloud.activeCloudConfig.supabase_url && cloud.activeCloudConfig.supabase_key);

  const checkCloudStatusAndOpenSettings = useCallback(() => {
    openSettings('settings-cloud');
    void refreshCloudStatus();
  }, [openSettings, refreshCloudStatus]);

  // Tab-dependent loaders. Details reload whenever the query identity changes
  // (scope/range/device/filters/cloud capability); keyed on the capability bit
  // rather than the stats object so periodic stats refreshes don't reset the
  // user's pagination position.
  const cloudDetailsCapable = hasCloudCapability(statsHook.stats, 'detailPagination');
  // 只有云端明细要等统计；别的时候后台刷新统计失败，不该清掉正在看的明细。
  const detailsBlockedBy = statsHook.dataScope === 'cloud' && !cloudDetailsCapable ? statsHook.statsError : '';
  useEffect(() => {
    if (activeTab !== 'logs') return;
    void usageDetails.loadDetails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeTab,
    statsHook.dataScope,
    statsHook.range,
    statsHook.customRange,
    statsHook.deviceFilter,
    usageDetails.detailFilters,
    cloudDetailsCapable,
    // 云端 stats 从「未到达」转为「失败」时 cloudDetailsCapable 两端都是 false，
    // 不会变化；没有这一项，明细会一直卡在“读取中”，看不到真实错误也没有重试
    // 入口（T10.180 独立评审 P2-1）。
    detailsBlockedBy,
  ]);

  useEffect(() => {
    if (activeTab === 'settings' && !prices.pricesDirty) void prices.loadPrices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Toast 队列清空时在副作用中复位暂停标记，保持队列 state updater 纯函数
  useEffect(() => {
    if (!message) setToastPaused(false);
  }, [message]);

  // Toast message auto-clear (bounded queue; pauses on hover/focus; old timer token never closes a newer notice)
  useEffect(() => {
    if (!message || toastPaused) return undefined;
    const activeId = message.id;
    const timer = window.setTimeout(() => {
      setToastQueue((current) => dismissActiveToast(current, activeId));
    }, toastAutoDismissMs(message));
    return () => window.clearTimeout(timer);
  }, [message, toastPaused]);

  const focusMainContent = () => {
    const content = contentRef.current;
    if (!content) return;
    content.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    content.focus({ preventScroll: true });
  };

  const handleSkipToMainContent = (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    focusMainContent();
  };

  const handleSkipToMainContentKeyDown = (event: React.KeyboardEvent<HTMLAnchorElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    focusMainContent();
  };

  const openQuotaSettings = useCallback(() => openSettings('settings-quota'), [openSettings]);
  const openBudgetSettings = useCallback(() => openSettings('settings-budget'), [openSettings]);
  const openCloudSettings = useCallback(() => openSettings('settings-cloud'), [openSettings]);

  const handleOpenShareCard = useCallback(() => {
    if (statsHook.stats) {
      setShareCardOpen(true);
    } else {
      showMessage('warning', t('app.info.noStats'));
    }
  }, [showMessage, statsHook.stats]);

  // 行为页排行下钻（T10.164，审计 Q9）：工具行打开该工具的专属看板；会话行进入明细，筛选由
  // 行为页给出（按会话 ID 搜索并限定该工具——同一会话 ID 在不同工具下是不同会话）。两者默认
  // 沿用全局时间范围；本次结果的预设窗口已被日历越过（如跨过午夜）时，行为页一并给出分析时的
  // 日期，这里先切成该自定义区间，打开的页面才含排行里计入的记录（评审 F2）。逐轮分析抽屉由
  // 行为页自己打开。
  const { openEntity } = entityDashboard;
  const { setDetailFilters } = usageDetails;
  const { changeRange } = statsHook;
  const openBehaviorTool = useCallback((tool: string, analysedRange: { start: string; end: string } | null) => {
    if (analysedRange) changeRange('custom', analysedRange);
    openEntity('tool', tool);
  }, [changeRange, openEntity]);
  const openBehaviorSessionDetails = useCallback((drill: { filters: DetailFilters; range: { start: string; end: string } | null }) => {
    if (drill.range) changeRange('custom', drill.range);
    setDetailFilters(drill.filters);
    changeTab('logs', true);
    // The pressed row unmounts with the behavior page; move focus to the details
    // heading once the lazy page mounts so keyboard users keep their place.
    focusWhenMounted('details-page-title');
  }, [changeRange, changeTab, setDetailFilters]);

  // 会话排行的行打开会话详情；详情里的「在请求明细中查看」再按会话筛选明细。
  const openBehaviorSession = useCallback((drill: { session: { id: string; tool: string } }) => {
    openSessionDetail({ sessionId: drill.session.id, tool: drill.session.tool });
  }, []);
  // 详情里翻前后一个，按会话列表当前的排序走。
  const behaviorSessions = behaviorAnalysis.data?.sessions;
  const sessionSiblings = useMemo(
    () => (behaviorSessions ?? []).filter((session) => isRealSessionId(session.id)).map((session) => ({ sessionId: session.id, tool: session.tool })),
    [behaviorSessions],
  );
  const { selectLocalScope } = statsHook;
  const openSessionRequests = useCallback((target: { sessionId: string; tool: string | null; range: { start: string; end: string } | null }) => {
    // 详情读的是本机账本；云端只有小时汇总、没有会话 ID，所以明细也要回到本机范围。
    selectLocalScope();
    openBehaviorSessionDetails({
      filters: { tools: target.tool ? [target.tool] : [], models: [], machines: [], search: target.sessionId },
      range: target.range,
    });
  }, [openBehaviorSessionDetails, selectLocalScope]);

  const syncCloudStatus = cloud.cloudStatus;
  const syncCloudStatusKnown = cloud.cloudStatusKnown;
  const syncCloudSetup = cloud.cloudSetup;
  const syncCloudConfig = cloud.activeCloudConfig;
  const syncRefreshCloudStatus = cloud.refreshCloudStatus;
  const triggerCloudSync = useCallback(async () => {
    let currentStatus = syncCloudStatus;
    if (!syncCloudStatusKnown) {
      currentStatus = await syncRefreshCloudStatus(true);
    }
    if (!currentStatus.authenticated) {
      openCloudSettings();
      showMessage('info', t('app.info.signInFirst'));
      return;
    }
    const capabilityVerified = syncCloudStatusKnown
      ? syncCloudSetup.capabilityVerified
      : readPersistedCloudSetup(cloudStatsIdentity(syncCloudConfig.supabase_url, currentStatus.userId)).capabilityVerified;
    if (!capabilityVerified) {
      openCloudSettings();
      showMessage('info', t('app.info.verifyStats'));
      return;
    }
    void triggerSync();
  }, [syncCloudStatus, syncCloudStatusKnown, syncCloudSetup.capabilityVerified, syncCloudConfig.supabase_url, syncRefreshCloudStatus, openCloudSettings, showMessage, triggerSync]);

  // 待上传数：数据库信息未读到或读取失败时为 null（未知），不得写成 0（GLB-01）。
  // 侧栏、顶栏与总览共用同一次计算，避免三处口径分叉（T10.180）。
  const pendingUploadCount = maintenance.dbInfo && !maintenance.dbInfoError ? maintenance.dbInfo.unsyncedRecords : null;
  // 本机账本行数；未读到或读取失败时为 null，空态与新手引导都不据此下结论。
  const localRecordCount = maintenance.dbInfo && !maintenance.dbInfoError ? maintenance.dbInfo.totalRecords : null;
  const localLedgerEmpty = localRecordCount === 0;
  // 首次使用（评审 P6）：没见过引导、账本 0 行的电脑，由引导请 App 读一次本机日志。后端冷启动扫描
  // 若还在跑，这次调用并进同一趟，结束时一起返回。从启动到这趟读完之间，看板原位显示「正在读取本机
  // 日志…」而不是空状态；`pending` 盖住「账本刚读到 0 行、扫描还没发起」的那一帧。
  const [firstRunRead, setFirstRunRead] = useState<'pending' | 'reading' | 'done'>(
    () => (readOnboardingVisibility() === null ? 'pending' : 'done'),
  );
  const triggerScanRef = useRef(statsHook.triggerScan);
  triggerScanRef.current = statsHook.triggerScan;
  const startFirstRunRead = useCallback(() => {
    setFirstRunRead('reading');
    void triggerScanRef.current({ quiet: true }).finally(() => setFirstRunRead('done'));
  }, []);
  const readingLocalLogs = localLedgerEmpty && (firstRunRead !== 'done' || busy.scan);
  // 模型接入总开关（U-112）；undefined 表示设置还没读到，不据此跳页。
  const modelAccessEnabled = settings.appSettings.model_access_enabled;
  // 总开关关着时这四页没有可看的内容，顶栏也不给入口（评审 I1）。旧 hash、深链、引导与别处的
  // changeTab 仍可能把 activeTab 指到它们：统一在这里改落到设置的「模型接入」分区并说一句原因，
  // 那里有开关本身，打开后四页立刻可进。设置还没读到（undefined）时不下结论，先画骨架。
  const modelTabBlocked = isModelTab(activeTab) && modelAccessEnabled !== true;
  useEffect(() => {
    if (!isModelTab(activeTab) || modelAccessEnabled !== false) return;
    if (directTabFromHash(window.location.hash) === activeTab) {
      window.history.replaceState(null, '', '#settings-model-access');
    }
    openSettings('settings-model-access');
    showMessage('info', t('app.info.modelAccessOff'));
  }, [activeTab, modelAccessEnabled, openSettings, showMessage]);
  const { noteSavedFields } = settings;

  const { paletteOpen, openPalette, closePalette } = useCommandPalette();
  const handleModelAccessChanged = useCallback((next: AppSettings) => {
    noteSavedFields({
      model_access_enabled: next.model_access_enabled,
      model_access_version: next.model_access_version,
    });
  }, [noteSavedFields]);

  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href="#main-content"
        onClick={handleSkipToMainContent}
        onKeyDown={handleSkipToMainContentKeyDown}
      >
        {t('app.skipToMain')}
      </a>
      <Sidebar
        activeTab={activeTab}
        onTabChange={changeTab}
        busy={busy}
        dataScope={statsHook.dataScope}
        dataStatus={{
          loading: statsHook.statsLoading || busy.scan || busy.sync,
          stale: Boolean(statsHook.stats?.meta?.stale),
          lastRefreshedAt: statsHook.stats?.meta?.lastRefreshedAt || statsHook.stats?.meta?.generatedAt || statsHook.refreshCompletedAt,
          unsyncedRecords: pendingUploadCount,
          cloudCapabilityVerified: cloud.cloudSetup.capabilityVerified,
          cloudFirstSyncCompleted: cloud.cloudSetup.firstSyncCompleted,
        }}
        cloudConfigured={cloudConfigured}
        cloudAuthenticated={cloud.cloudStatus.authenticated}
        cloudStatusKnown={cloud.cloudStatusKnown}
        cloudCapabilityVerified={cloud.cloudSetup.capabilityVerified}
        cloudReady={cloud.cloudStatus.authenticated && cloud.cloudSetup.capabilityVerified && cloud.cloudSetup.firstSyncCompleted}
        pendingUploads={pendingUploadCount}
        onScan={statsHook.triggerScan}
        onSync={triggerCloudSync}
        onCheckCloudStatus={checkCloudStatusAndOpenSettings}
        onOpenCloudSettings={openCloudSettings}
        onOpenPalette={openPalette}
        appVersion={appVersion}
        modelAccessEnabled={modelAccessEnabled}
      />
      <main className="app-main">
        {modelTabBlocked ? null : isModelTab(activeTab) ? (
          <Suspense fallback={null}>
            <ModelWorkspaceHeader page={activeTab} onPage={changeTab} refreshKey={gatewayRefreshKey} />
          </Suspense>
        ) : <AppHeader
          activeTab={activeTab}
          dataScope={statsHook.dataScope}
          cloudStatus={cloud.cloudStatus}
          onScopeChange={statsHook.selectLocalScope}
          onCloudScope={statsHook.selectCloudScope}
          cloudScopeNotice={statsHook.cloudScopeNotice}
          cloudStatusError={cloud.cloudStatusError}
          onDismissCloudScopeNotice={statsHook.dismissCloudScopeNotice}
          onOpenCloudSettings={openCloudSettings}
          themeMode={theme.mode}
          onThemeChange={theme.set}
          onTabChange={changeTab}
        />}
        <ToastRegion message={message} pendingCount={Math.max(0, toastQueue.length - 1)} onDismiss={() => dismissMessage(message?.id)} onPauseChange={setToastPaused} />
        <section id="main-content" ref={contentRef} className="app-content tl-scrollbar" tabIndex={-1} aria-label={t('app.aria.mainContent')}>
          {activeTab === 'dashboard' && <LedgerRebuiltNotice onOpenBackup={() => openSettings('settings-backup')} />}
          {isUsageTab(activeTab) && (
            <UsagePage
              sub={usageSubForTab(activeTab) ?? 'overview'}
              toolbar={(activeTab === 'dashboard' || activeTab === 'logs') && (
                <UsageToolbar
                  variant={activeTab === 'logs' ? 'requests' : 'overview'}
                  dataScope={statsHook.dataScope}
                  range={statsHook.range}
                  customRange={statsHook.customRange}
                  onRangeChange={statsHook.changeRange}
                  dayStartHour={settings.appSettings.day_rollover_hour}
                  deviceFilter={statsHook.deviceFilter}
                  deviceList={statsHook.deviceList}
                  onDeviceFilterChange={statsHook.changeHeaderDevice}
                  onOpenShareCard={handleOpenShareCard}
                />
              )}
              overview={activeTab === 'dashboard' && (
                <DashboardTab
                  hasPageTitle
                  dayStartHour={settings.appSettings.day_rollover_hour}
                  stats={statsHook.stats}
                  statsLoading={statsHook.statsLoading}
                  statsError={statsHook.statsError}
                  statsErrorAction={statsHook.statsErrorAction}
                  scanBusy={busy.scan}
                  readingLocalLogs={readingLocalLogs}
                  firstUse={localLedgerEmpty}
                  ledgerHasRecords={localRecordCount !== null && localRecordCount > 0}
                  onShowAllTime={() => statsHook.changeRange('all')}
                  syncBusy={busy.sync}
                  activeTools={statsHook.activeTools}
                  topModels={statsHook.topModels}
                  allModels={statsHook.allModels}
                  showTotalTokens={showTotalTokens}
                  onToggleTokenMode={toggleTokenMode}
                  onRangeChange={statsHook.changeRange}
                  timezone={currentTimezone()}
                  range={statsHook.range}
                  customRange={statsHook.customRange}
                  scope={statsHook.dataScope}
                  queryIdentity={dashboardQueryIdentity(statsHook.dataScope, statsHook.deviceFilter, cloud.cloudIdentity)}
                  cloudAuthenticated={cloud.cloudStatus.authenticated}
                  cloudCapabilityVerified={cloud.cloudSetup.capabilityVerified}
                  quotaProviders={quota.quotaProviders}
                  quotaLoading={quota.quotaLoading}
                  quotaError={quota.quotaError}
                  unsyncedRecords={pendingUploadCount}
                  onToolClick={entityDashboard.openToolEntity}
                  onModelClick={entityDashboard.openModelEntity}
                  onScan={statsHook.triggerScan}
                  onSync={triggerCloudSync}
                  onOpenCloudSettings={openCloudSettings}
                  onRetryStats={() => void statsHook.loadStats()}
                  onRelogin={() => void (async () => {
                    await signOut();
                    openCloudSettings();
                  })()}
                  onViewLocal={() => {
                    statsHook.selectLocalScope();
                    showMessage('info', t('app.info.switchedLocal'));
                  }}
                  onOpenQuotaSettings={openQuotaSettings}
                  onOpenBudgetSettings={openBudgetSettings}
                  refreshCompletedAt={statsHook.refreshCompletedAt}
                  onSelectDate={dayDrill.drillIntoDay}
                  onOpenAllowances={() => changeTab('allowances')}
                  onOpenSessions={() => changeTab('behavior')}
                />
              )}
              requests={activeTab === 'logs' && (
                <Suspense fallback={<LoadingSkeleton className="h-64" />}>
                <LogsTable
                  details={usageDetails.details}
                  filters={usageDetails.detailFilters}
                  loading={usageDetails.detailsLoading}
                  loadingMore={usageDetails.detailsLoadingMore}
                  error={usageDetails.detailsError}
                  scope={statsHook.dataScope}
                  range={statsHook.range}
                  customRange={statsHook.customRange}
                  dayStartHour={settings.appSettings.day_rollover_hour}
                  onFilterChange={usageDetails.updateDetailFilter}
                  onClearFilters={() => usageDetails.setDetailFilters(EMPTY_DETAIL_FILTERS)}
                  onRetry={() => void usageDetails.loadDetails()}
                  onLoadMore={() => void usageDetails.loadDetails(usageDetails.details?.nextCursor || null, true)}
                  update={usageDetails.detailsUpdate}
                  onApplyUpdate={usageDetails.applyDetailsUpdate}
                  onOpenEntity={entityDashboard.openEntity}
                  dayDrill={dayDrill.dayDrill ? dayDrillCopy(dayDrill.dayDrill) : null}
                  onReturnFromDayDrill={dayDrill.returnFromDayDrill}
                  hasPageTitle
                  ledgerEmpty={statsHook.dataScope === 'local' && localLedgerEmpty}
                  onScan={() => void statsHook.triggerScan()}
                  scanBusy={busy.scan}
                  exporting={usageDetails.detailsExporting}
                  onExportCsv={() => {
                    usageDetails.exportDetailsCsv()
                      .then((file) => announceUsageCsv(showMessage, file))
                      .catch((err) => showMessage('error', t('app.error.exportCsv', { error: errorMessage(err) })));
                  }}
                />
                </Suspense>
              )}
              sessions={activeTab === 'behavior' && (sessionDetail.ref ? (
                <Suspense fallback={null}>
                  <SessionDetailPage
                    sessionRef={sessionDetail.ref}
                    timezone={currentTimezone()}
                    onBack={sessionDetail.close}
                    siblings={sessionSiblings}
                    onOpenRequests={openSessionRequests}
                  />
                </Suspense>
              ) : (
                <BehaviorAnalysisView
                  hasPageTitle
                  data={behaviorAnalysis.data}
                  loading={behaviorAnalysis.loading}
                  refreshing={behaviorAnalysis.refreshing}
                  updatedAt={behaviorAnalysis.updatedAt}
                  onOpenTool={openBehaviorTool}
                  onOpenSession={openBehaviorSession}
                  error={behaviorAnalysis.error}
                  scope={statsHook.dataScope}
                  range={statsHook.range}
                  customRange={statsHook.customRange}
                  dayStartHour={settings.appSettings.day_rollover_hour}
                  onRangeChange={statsHook.changeRange}
                  onRetry={() => void behaviorAnalysis.reload()}
                  onViewLocal={statsHook.selectLocalScope}
                  projectFilter={behaviorAnalysis.projectFilter}
                  onProjectFilterChange={behaviorAnalysis.setProjectFilter}
                  onOpenProjectSettings={() => {
                    requestProjectDimensionFocus();
                    openSettings('settings-data');
                  }}
                  onRebuildProjectIndex={() => { void projectDimension.rebuild(); }}
                  projectBackfill={projectDimension.status?.backfill ?? null}
                  onScan={() => void statsHook.triggerScan()}
                  scanBusy={busy.scan}
                  ledgerEmpty={localLedgerEmpty}
                  onSelectDate={(date) => {
                    statsHook.changeRange('custom', behaviorDayRange(date, statsHook.range, statsHook.customRange, settings.appSettings.day_rollover_hour));
                    usageDetails.setDetailFilters(EMPTY_DETAIL_FILTERS);
                    changeTab('logs', true);
                  }}
                />
              ))}
              allowances={activeTab === 'allowances' && (
                <UsageAllowancesView
                  providers={quota.quotaProviders}
                  loading={quota.quotaLoading}
                  error={quota.quotaError}
                  quotaSyncStatus={quota.quotaSyncStatus}
                  onRefresh={() => void quota.loadQuotas(cloud.cloudStatusKnown && cloud.cloudStatus.authenticated, true)}
                  onSyncNow={() => void quota.syncQuotaSnapshotsNow()}
                  onOpenSettings={openQuotaSettings}
                  onNotify={(text) => showMessage('info', text)}
                />
              )}
              reports={activeTab === 'reports' && (
                <Suspense fallback={<LoadingSkeleton className="h-64" />}>
                  <PeriodReportView
                    scope={statsHook.dataScope}
                    timezone={currentTimezone()}
                    quotaProviders={quota.quotaProviders}
                    appVersion={appVersion}
                    onNotify={showMessage}
                  />
                </Suspense>
              )}
            />
          )}
          {modelTabBlocked && <LoadingSkeleton className="h-64" />}
          {isModelTab(activeTab) && !modelTabBlocked && (
            <Suspense fallback={<LoadingSkeleton className="h-64" />}>
              <ModelWorkspaceContent
                page={activeTab}
                onPage={changeTab}
                onNotify={showMessage}
                onConfirm={requestConfirmation}
                onChanged={() => setGatewayRefreshKey((value) => value + 1)}
              />
            </Suspense>
          )}
          {activeTab === 'settings' && (
            <Suspense fallback={<LoadingSkeleton className="h-64" />}>
              <SettingsTab
                modelAccess={{
                  enabled: modelAccessEnabled,
                  onChanged: handleModelAccessChanged,
                  onNotify: (text) => showMessage('error', text),
                  // 运行时三件套要区分「已保存/已恢复」与「失败」，否则成功也弹红条。
                  onNotifyResult: (type, text) => showMessage(type, text),
                  quitProtection: { value: settings.appSettings.gateway_quit_protection, onChange: (value) => settings.updateSetting('gateway_quit_protection', value) },
                }}
                settingsAnchor={settingsAnchor}
                onSettingsAnchorHandled={() => setSettingsAnchor(null)}
                cloud={{
                  cloudConfig: cloud.cloudConfig,
                  cloudStatus: cloud.cloudStatus,
                  statusKnown: cloud.cloudStatusKnown,
                  statusChecking: cloud.cloudStatusChecking,
                  statusError: cloud.cloudStatusError,
                  authForm: cloud.authForm,
                  busy,
                  onConfigChange: (config) => {
                    cloud.setCloudConfig(config);
                    cloud.setCloudConfigError('');
                  },
                  onAuthFormChange: (form) => {
                    cloud.setAuthForm(form);
                    cloud.setCloudAuthError('');
                  },
                  onClearPassword: cloud.clearAuthPassword,
                  onSaveConfig: (e) => cloud.saveConfig(e, setBusy),
                  onSync: triggerCloudSync,
                  onSignIn: () => cloud.submitAuth('signIn', setBusy, quota.loadQuotaSyncStatus),
                  onSignUp: () => cloud.submitAuth('signUp', setBusy, quota.loadQuotaSyncStatus),
                  onSignOut: signOut,
                  // 分区自动读取带 silent：失败只在分区内原位显示，不再另弹一条提示。
                  onCheckStatus: (options) => void cloud.refreshCloudStatus(options?.silent === true),
                  configError: cloud.cloudConfigError,
                  authError: cloud.cloudAuthError,
                  setup: {
                    configured: cloudConfigured,
                    authenticated: cloud.cloudStatus.authenticated,
                    capabilityVerified: cloud.cloudSetup.capabilityVerified,
                    firstSyncCompleted: cloud.cloudSetup.firstSyncCompleted,
                    validating: cloud.cloudSetup.validating,
                    lastError: cloud.cloudSetup.lastError,
                  },
                  onValidateCapability: () => void cloud.verifyCloudCapability(),
                }}
                quota={{
                  appSettings: settings.appSettings,
                  cloudStatus: cloud.cloudStatus,
                  quotaProviders: quota.quotaProviders,
                  quotaSyncStatus: quota.quotaSyncStatus,
                  busy,
                  onSettingChange: settings.updateSetting,
                  onLocalQuotaReadingChange: (providerId, enabled) => void quota.changeLocalQuotaReading(providerId, enabled),
                  onReadLocalQuota: (providerId) => void quota.readLocalQuota(providerId),
                  onQuotaSyncToggle: (enabled) => void quota.toggleQuotaSnapshotSync(enabled),
                  onQuotaSyncNow: () => void quota.syncQuotaSnapshotsNow(),
                  onDeleteQuotaProvider: (providerId, scope) => quota.deleteQuotaSnapshotProvider(providerId, scope),
                  onClearQuotaSnapshots: () => quota.clearQuotaSnapshots(),
                  onConfirm: requestConfirmation,
                  onCustomQuotaChanged: () => {
                    void Promise.all([settings.loadSettings(), quota.loadQuotas(), quota.loadQuotaSyncStatus()]);
                  },
                }}
                wallpaper={{
                  appSettings: settings.appSettings,
                  busy,
                  deviceList: statsHook.deviceList,
                  cloudWallpaperReady: cloud.cloudStatus.authenticated
                    && cloud.cloudSetup.capabilityVerified
                    && cloud.cloudSetup.firstSyncCompleted,
                  cloudWallpaperHint: !cloud.cloudStatus.authenticated
                    ? t('app.wallpaperHint.signIn')
                    : !cloud.cloudSetup.capabilityVerified
                      ? t('app.wallpaperHint.verify')
                      : t('app.wallpaperHint.firstSync'),
                  onSettingChange: settings.updateSetting,
                  onSettingChangeDebounced: settings.updateSettingDebounced,
                  onFlushSettingChange: settings.flushSettings,
                  onConsentDecision: (restoreHistoricalChoices) => void settings.resolveWallpaperConsent(restoreHistoricalChoices),
                  onCleanupWallpaper: settings.cleanupWallpaper,
                  wallpaperError: settings.wallpaperError,
                  onOpenCloudSection: () => { window.location.hash = 'settings-cloud'; },
                  onRefreshWallpaper: settings.refreshWallpaper,
                }}
                scanStartup={{
                  appSettings: settings.appSettings,
                  busy,
                  onSettingChange: settings.updateSetting,
                  onSettingChangeDebounced: settings.updateSettingDebounced,
                  onFlushSettingChange: settings.flushSettings,
                }}
                widget={{
                  appSettings: settings.appSettings,
                  busy,
                  quotaProviders: quota.quotaProviders,
                  onSettingChange: settings.updateSetting,
                }}
                pricing={{
                  pricesText: prices.pricesText,
                  pricesError: prices.pricesError,
                  pricesLoadError: prices.pricesLoadError,
                  pricesLoading: prices.pricesLoading,
                  pricesDirty: prices.pricesDirty,
                  busy,
                  onPricesChange: prices.editPrices,
                  onReloadPrices: prices.loadPrices,
                  onSavePrices: prices.savePrices,
                  onResetPrices: prices.resetPrices,
                  onImportModelsDevPrice: prices.importModelsDevPrice,
                }}
                dataHelp={{
                  dayRollover: {
                    value: settings.appSettings.day_rollover_hour,
                    disabled: busy.settings,
                    onChange: (hour) => settings.updateSetting('day_rollover_hour', hour),
                  },
                  dbInfo: maintenance.dbInfo,
                  dbInfoError: maintenance.dbInfoError,
                  cloudSetup: {
                    configured: cloudConfigured,
                    authenticated: cloud.cloudStatus.authenticated,
                    capabilityVerified: cloud.cloudSetup.capabilityVerified,
                    firstSyncCompleted: cloud.cloudSetup.firstSyncCompleted,
                  },
                  cleanupDate: maintenance.cleanupDate,
                  busy,
                  onExport: maintenance.exportCsv,
                  onReclaimSpace: maintenance.reclaimDbSpace,
                  onOpenShareCard: handleOpenShareCard,
                  onRefreshDb: maintenance.loadDbInfo,
                  onCleanupDateChange: maintenance.setCleanupDate,
                  onCleanup: maintenance.runCleanup,
                  onResetSync: maintenance.resetSyncStatus,
                  appSettings: settings.appSettings,
                  onSettingChange: settings.updateSetting,
                }}
              />
            </Suspense>
          )}
        </section>
      </main>
      <Suspense fallback={null}>
        {entityDashboard.entitySelection && (
          <EntityDashboardModal
            selection={entityDashboard.entitySelection}
            range={statsHook.range}
            customRange={statsHook.customRange}
            scope={statsHook.dataScope}
            data={entityDashboard.entityDashboard}
            loading={entityDashboard.entityLoading}
            error={entityDashboard.entityError}
            onClose={() => entityDashboard.setEntitySelection(null)}
            onRetry={() => entityDashboard.setEntityRetryNonce((value) => value + 1)}
            onOpenDetails={entityDashboard.openEntityDetails}
            onOpenEntity={entityDashboard.openNestedEntity}
            globalCostContext={globalCostContext}
          />
        )}
        {shareCardOpen && statsHook.stats && (
          <ShareCardModal
            onClose={() => setShareCardOpen(false)}
            stats={statsHook.stats}
            range={statsHook.range}
            scope={statsHook.dataScope}
            appVersion={appVersion}
            onNotify={showMessage}
          />
        )}
      </Suspense>
      {paletteOpen && (
        <CommandPalette
          onClose={closePalette}
          commands={appCommands({
            modelAccessEnabled: modelAccessEnabled === true,
            cloudConfigured,
            lockscreen: showsWindowsLockscreenControls(),
            openTab: changeTab,
            openSettings,
            changeRange: (next) => { changeTab('dashboard', true); statsHook.changeRange(next); },
            scan: () => void statsHook.triggerScan(),
            sync: () => void triggerCloudSync(),
            wallpaper: (target) => void statsHook.triggerWallpaper(target),
            setTheme: theme.set,
            share: handleOpenShareCard,
          })}
        />
      )}
      <Suspense fallback={null}><GatewayQuitGuard onNotify={showMessage} /></Suspense>
      <FirstRunGuide
        facts={{
          totalRecords: localRecordCount,
          modelAccessEnabled,
          cloudAuthenticated: cloud.cloudStatusKnown && cloud.cloudStatus.authenticated,
          cloudCapabilityVerified: cloud.cloudSetup.capabilityVerified,
          cloudFirstSyncCompleted: cloud.cloudSetup.firstSyncCompleted,
          routingPublishEnabled: settings.appSettings.routing_publish_enabled === true,
        }}
        scanBusy={busy.scan}
        syncBusy={busy.sync}
        settingsBusy={busy.settings}
        gatewayRefreshKey={gatewayRefreshKey}
        onScan={() => void statsHook.triggerScan()}
        onFirstRun={startFirstRunRead}
        onSync={() => void triggerCloudSync()}
        onModelAccessChanged={handleModelAccessChanged}
        onEnablePhoneRouting={() => settings.updateSetting('routing_publish_enabled', true)}
        onOpenProviders={() => changeTab('providers')}
        onOpenGateway={() => changeTab('gateway')}
        latestError={message?.type === 'error' ? message.text : ''}
        onOpenCloudSettings={openCloudSettings}
        onNotify={(text) => showMessage('error', text)}
      />
      {confirmation && (
        <ConfirmDialog
          {...confirmation}
          onCancel={() => settleConfirmation(false)}
          onConfirm={() => settleConfirmation(true)}
        />
      )}
    </div>
  );
}

function WallpaperApp() {
  useEffect(() => {
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';
    const root = document.getElementById('root');
    if (root) root.style.background = 'transparent';
    document.body.className = '';
  }, []);

  return (
    <Suspense fallback={null}>
      <LiveWallpaperView />
    </Suspense>
  );
}

function App() {
  if (window.location.search.includes('view=widget')) {
    return (
      <Suspense fallback={null}>
        <WidgetView />
      </Suspense>
    );
  }
  if (window.location.search.includes('view=wallpaper')) return <WallpaperApp />;
  return <MainApp />;
}

export default App;
