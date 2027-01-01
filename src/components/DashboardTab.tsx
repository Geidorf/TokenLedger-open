import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Cloud, LoaderCircle, RefreshCw, Settings, Sparkles, TriangleAlert } from 'lucide-react';
import { requestOpenOnboarding } from '../features/onboarding/onboardingState';
import { ActionLabel } from './ActionLabel';
import { Disclosure, DisclosureNote } from './Disclosure';
import { UsageSplitPanel } from './usage/UsageSplitPanel';
import { availableSplitSelection, splitHeatmapView, type SplitDimension, type SplitFocus, type SplitMetric } from '../utils/usageSplit';
import { LoadingSkeleton } from './LoadingSkeleton';
import { QuotaHighlights } from './QuotaHighlights';
import { providerDisplayName } from '../utils/quotaOverview';
import { DashboardDisplayPreferencesDialog } from './DashboardDisplayPreferencesDialog';
import { DashboardContextBar } from './DashboardContextBar';
import { AnomalyNotice, MoreAnalysis, useMoreAnalysis } from './overview/MoreAnalysis';
import { OverviewStage, type StageRange, type StageSelection } from './overview/OverviewStage';
import { buildStage, selectionRows } from './overview/stageModel';
import { TopSessions } from './overview/TopSessions';
import { projectActiveTools, projectAllModels, projectTopModels } from '../utils/statsProjections';
import type { CustomDateRange, ModelStat, QuotaProviderEnvelope, QuotaScope, RangeKey, StatsData, StatsErrorAction, ToolStat } from '../types';
import { toolColorMap } from '../types';
import { formatLocalDateTime, formatNum } from '../utils/format';
import { localDateKey } from '../utils/localDate';
import { classifyCloudFailure, type CloudFailureKind } from '../utils/frontendContracts';
import { showsYearHeatmap } from '../utils/heatmapWindow';
import { stepPeriod } from '../utils/periodStep';
import { rangeControlLabel } from '../utils/rangeDisplay';
import { toolDisplayName } from '../utils/toolDisplayName';
import { ScanInventoryPanel } from './ScanInventoryPanel';
import { FirstUseLanguage } from './FirstUseLanguage';
import { heldRangeNoticeCopy } from '../utils/heldRangeNotice';
import { useTheme } from '../hooks/useTheme';
import { useHeldFrame, type RangeFrame } from '../hooks/useHeldFrame';
import { effectiveVisibleQuotaSourceKeys, orderQuotaSourceKeys, quotaSourceKey, useDashboardDisplayPreferences } from '../hooks/useDashboardDisplayPreferences';
import { localized, t } from '../i18n';
import './dashboard/Overview.css';
import './overview/overview.css';

const BudgetAlerts = lazy(() => import('./dashboard/BudgetAlerts').then(module => ({ default: module.BudgetAlerts })));

interface DashboardTabProps {
  /** 用量外壳已提供页面标题。 */
  hasPageTitle?: boolean;
  stats: StatsData | null;
  statsLoading: boolean;
  statsError: string;
  statsErrorAction: StatsErrorAction | null;
  scanBusy: boolean;
  /**
   * 本机账本还是 0 行、而首次读取（或一次手动扫描）正在进行：空状态的位置改成「正在读取本机日志…」，
   * 读完仍是空的才给空状态与下一步（评审 P6）。
   */
  readingLocalLogs?: boolean;
  /** 本机账本还是 0 行（首次使用阶段）：读取面板与空状态底部多一个语言入口。 */
  firstUse?: boolean;
  /**
   * 本机账本确知有记录。此时当前范围统计为空只是「这段时间没有」，不是首次使用：
   * 不再显示「扫描一次本机日志」的首次使用空页（模拟用户评审 U1）。
   */
  ledgerHasRecords?: boolean;
  /** 「这段时间没有」时把范围放宽到全部时间。 */
  onShowAllTime?: () => void;
  syncBusy: boolean;
  activeTools: ToolStat[];
  /** Token 排行图用的前 8 个模型。 */
  topModels: ModelStat[];
  /** 本期全部模型：金额分布与用量/费用分布必须用全集（审计 P0-2）。缺省时取 stats.models。 */
  allModels?: ModelStat[];
  showTotalTokens: boolean;
  /** 「更多分析」里切换 Token 含不含缓存；上面的图与列表一律是有效 Token。 */
  onToggleTokenMode: () => void;
  range: RangeKey;
  /** range === 'custom' 时的日期闭区间，用于决定是否展示日历热力。 */
  customRange?: CustomDateRange | null;
  /** 在图上放大、返回、左右滑换一段。 */
  onRangeChange: (range: RangeKey, bounds?: CustomDateRange | null) => void;
  timezone: string;
  scope: 'local' | 'cloud';
  /**
   * 范围以外的查询身份键（口径 + 设备 + 云端账户，由 App 拼好传入）。切到未缓存的范围时只在同一身份下
   * 保留上一帧，身份一变就不带旧数据（T10.181 R-46 P3-4）。缺省时只按 scope 判断。
   */
  queryIdentity?: string;
  cloudAuthenticated: boolean;
  cloudCapabilityVerified: boolean;
  quotaProviders: QuotaProviderEnvelope[];
  quotaLoading: boolean;
  quotaError: string;
  /**
   * 本机待上传记录数；null 表示未知（数据库信息尚未读取或读取失败）。未知不当作 0：横幅只在明确 > 0 时
   * 出现，云端预测把未知与 > 0 一样按来源不完整处理（T10.159 P2-1）。
   */
  unsyncedRecords: number | null;
  onToolClick?: (tool: ToolStat) => void;
  onModelClick?: (model: ModelStat) => void;
  onScan?: () => void;
  onSync: () => void;
  onOpenCloudSettings: () => void;
  onRetryStats: () => void;
  onRelogin: () => void;
  onViewLocal: () => void;
  onOpenQuotaSettings: () => void;
  refreshCompletedAt: string;
  /** 日期下钻：进入该日的单日复盘（审计 P0-1）。 */
  /** `entity` 只在热力图只看某个 Agent、模型或账号时传：单日明细同时按它筛选。 */
  onSelectDate?: (date: string, entity?: { tools: string[]; models: string[]; providers?: string[] }, byDayStart?: boolean) => void;
  /** 用户设的每天起始时刻，0–6 点。 */
  dayStartHour?: number;
  /** 额度全看在「额度」页，概览只留最紧的几项。 */
  onOpenAllowances: () => void;
  onOpenSessions: () => void;
  /** 预算卡片的「设置预算」：打开设置 › 预算提醒。 */
  onOpenBudgetSettings?: () => void;
}

export function cloudSyncRecoveryCopy(setup: {
  authenticated: boolean;
  capabilityVerified: boolean;
}): { title: string; description: string } | null {
  if (!setup.authenticated) {
    return {
      title: t('dashboard.syncCue.signInTitle'),
      description: t('dashboard.syncCue.signInDescription'),
    };
  }
  if (!setup.capabilityVerified) {
    return {
      title: t('dashboard.syncCue.verifyTitle'),
      description: t('dashboard.syncCue.verifyDescription'),
    };
  }
  return null;
}

export function cloudSyncDisabledReason(setup: {
  authenticated: boolean;
  capabilityVerified: boolean;
  busy: boolean;
}): string | null {
  if (setup.busy) return null;
  if (!setup.authenticated) return t('dashboard.syncDisabled.signIn');
  if (!setup.capabilityVerified) return t('dashboard.syncDisabled.verify');
  return null;
}

export function statsErrorRecoveryCopy(
  scope: 'local' | 'cloud',
  error: string,
  action: StatsErrorAction = 'load',
): { title: string; description: string } | null {
  if (!error.trim()) return null;
  return {
    title: scope === 'cloud'
      ? t('dashboard.stale.cloud')
      : action === 'scan'
        ? t('dashboard.stale.scan')
        : t('dashboard.stale.refresh'),
    description: error,
  };
}

/** 看板取数失败的种类（T10.200，T10.185 评审 P3-5）：本机读取、本机扫描，以及 classifyCloudFailure 的云端种类。 */
export type StatsFailureKind = 'local-read' | 'local-scan' | CloudFailureKind;

export function statsFailureKind(
  scope: 'local' | 'cloud',
  error: string,
  action: StatsErrorAction | null,
): StatsFailureKind | null {
  if (!error.trim()) return null;
  if (action === 'scan') return 'local-scan';
  if (scope === 'local') return 'local-read';
  // useStats 写进来的是「标签：原文」，classifyCloudFailure 认得自己的标签，得到的就是 useStats 当时的归类。
  return classifyCloudFailure(error).kind;
}

export type StatsRecoveryAction =
  | 'retry-load'
  | 'retry-scan'
  | 'relogin'
  | 'choose-preset'
  | 'open-cloud-settings'
  | 'view-local';

/**
 * 每种失败给的恢复动作，第一个是主动作（T10.200）。只给这一类失败真正用得上的动作：云端范围受限时
 * 重试必然再失败、重新登录也无关；会话失效时重试没用；云端版本不兼容或权限不足时要去设置里验证。
 * 措辞沿用界面已有的写法（重试加载、重试扫描、重新登录、去设置、临时查看本机）；「选择预设范围」取自
 * 云端范围受限的原文「请切换到“本地机器”或选择预设范围」。
 */
export function statsRecoveryActions(kind: StatsFailureKind): StatsRecoveryAction[] {
  switch (kind) {
    case 'local-scan':
      return ['retry-scan'];
    case 'local-read':
      return ['retry-load'];
    case 'range-unsupported':
      return ['choose-preset', 'view-local'];
    case 'session-expired':
      return ['relogin', 'view-local'];
    case 'capability-missing':
    case 'permission':
      return ['open-cloud-settings', 'view-local'];
    case 'offline':
    case 'service':
      return ['retry-load', 'view-local'];
  }
}

/** 首屏为额度的第一次读取最多等这么久，与「等久了才说正在读取」是同一条线。 */
const QUOTA_GRACE_MS = 120;

/** 范围控件（RangeControl）的无障碍名称；「选择预设范围」把焦点移到这一组的第一个预设上。 */
const RANGE_CONTROL_GROUP_SELECTOR = '[role="group"][data-range-control]';

function focusRangePresets() {
  document.querySelector<HTMLElement>(RANGE_CONTROL_GROUP_SELECTOR)?.querySelector<HTMLButtonElement>('button')?.focus();
}

/**
 * 范围以外的查询身份（T10.181 R-46 P3-4 定义，T10.200 由 App 接线）：口径 + 设备 + 云端账户。本机口径只有
 * 一种身份；云端口径下账户键为空（未登录或身份未确认）也是一种身份，登录或换账户后就不再相同。
 */
export function dashboardQueryIdentity(
  scope: 'local' | 'cloud',
  deviceFilter: string,
  cloudIdentity: string | null,
): string {
  if (scope === 'local') return 'local';
  return `cloud\u001e${cloudIdentity ?? ''}\u001e${deviceFilter}`;
}

export function shouldShowDeviceDistribution(
  scope: 'local' | 'cloud',
  stats: StatsData,
) {
  return scope === 'cloud'
    && (stats.meta?.query?.machines?.length || 0) === 0
    && Array.isArray(stats.machineDistribution)
    && stats.machineDistribution.filter((machine) => machine.tokens > 0).length > 1;
}

/** 最近一次真正显示过的看板数据（T10.181：切到未缓存的范围时留着它，标成加载中）。 */
interface DashboardFrame extends RangeFrame {
  stats: StatsData;
  activeTools: ToolStat[];
  topModels: ModelStat[];
  allModels?: ModelStat[];
  /**
   * 排行与分布的 displayTotal 是按哪种 Token 口径算的（R-46 P3-2）。口径变了，旧帧用同一份 stats 按新口径
   * 重排后再显示（T10.200），不会拿旧口径的排行配新口径的 KPI。
   */
  showTotalTokens: boolean;
}

// 额度来源三档的显示名。写成 `Record<QuotaScope, MessageKey>` 而不是内联三元链：
// 内联链的最后一档是「其他」，将来新增第四个 scope 会**静默显示成「手动预算」**。
const QUOTA_SCOPE_LABELS: Record<QuotaScope, string> = localized({
  'consumer-subscription': 'dashboard.scope.subscription',
  'api-organization': 'dashboard.scope.apiOrganization',
  'manual-budget': 'quota.manualBudget',
});

export function DashboardTab({
  hasPageTitle = false,
  stats: statsProp,
  statsLoading: statsRequestLoading,
  statsError,
  statsErrorAction,
  scanBusy,
  readingLocalLogs = false,
  firstUse = false,
  ledgerHasRecords = false,
  onShowAllTime,
  syncBusy,
  activeTools: activeToolsProp,
  topModels: topModelsProp,
  allModels: allModelsProp,
  showTotalTokens,
  onToggleTokenMode,
  range: rangeProp,
  customRange: customRangeProp = null,
  onRangeChange,
  timezone,
  scope,
  queryIdentity,
  cloudAuthenticated,
  cloudCapabilityVerified,
  quotaProviders = [],
  quotaLoading,
  quotaError,
  unsyncedRecords,
  onToolClick,
  onModelClick,
  onScan,
  onSync,
  onOpenCloudSettings,
  onRetryStats,
  onRelogin,
  onViewLocal,
  onOpenQuotaSettings,
  refreshCompletedAt,
  onSelectDate,
  dayStartHour = 0,
  onOpenAllowances,
  onOpenSessions,
  onOpenBudgetSettings,
}: DashboardTabProps) {
  // 看哪个指标、怎么拆、只看哪一项：图、列表与热力图共用这一份。
  const [splitDimension, setSplitDimension] = useState<SplitDimension>('agent');
  const [metric, setMetric] = useState<SplitMetric>('cost');
  const [splitFocus, setSplitFocus] = useState<SplitFocus | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  // 选区只对它那一段时间有效；换了时间段就作废。
  const [selected, setSelected] = useState<{ period: string; bins: StageSelection } | null>(null);
  // 从哪一段一路放大进来的。用别的方式换了时间段，这条路就不算数了。
  const [trail, setTrail] = useState<{ from: StageRange; bounds: CustomDateRange }[]>([]);
  const [moreOpen, setMoreOpen] = useMoreAnalysis();
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const closePreferences = useCallback(() => setPreferencesOpen(false), []);
  const openPreferences = useCallback(() => setPreferencesOpen(true), []);
  const displayPreferences = useDashboardDisplayPreferences();
  const { effective } = useTheme(); // Screen-wide tool colour assignment below must recompute on theme toggle.
  // 首屏揭示（指标上浮、条形生长）只属于切页（DESIGN §4.4）。切换口径时 stats 先清空，
  // 内容卸载后再挂载；切到未缓存的范围时内容虽然留着（见下），之后新挂载的行也不该再播揭示。
  // stats 清空过一次之后内容带 data-entrance="settled"，由 motion.css 关掉这几条入场（T10.150 QA F7）。
  const [entrance, setEntrance] = useState<'pending' | 'shown' | 'settled'>('pending');
  if (statsProp && entrance === 'pending') setEntrance('shown');
  if (!statsProp && entrance === 'shown') setEntrance('settled');
  // T10.181：切到未缓存的范围时，useStats 把 stats 清空、开始加载。原来图表实例会全部卸载重建。
  // 现在留住刚才显示的那一帧：页头写明正在加载哪一段、下方仍是哪一段（R-46），整页标 aria-busy，
  // 刷新按钮显示「加载中…」，等新范围的数据或真正的错误到来。旧帧里的数据和范围标签一起留着，不给旧数字
  // 配新范围的名字。什么时候留、什么时候丢见 useHeldFrame（R-46 P3-4）。Token 口径不在查询里：
  // 持有期间换口径，旧帧按新口径重排后继续留着（T10.200），不丢帧、不走骨架。
  const currentFrame = useMemo<DashboardFrame | null>(() => (statsProp ? {
    stats: statsProp,
    activeTools: activeToolsProp,
    topModels: topModelsProp,
    allModels: allModelsProp,
    range: rangeProp,
    customRange: customRangeProp,
    showTotalTokens,
  } : null), [statsProp, activeToolsProp, topModelsProp, allModelsProp, rangeProp, customRangeProp, showTotalTokens]);
  const { frame: shownFrame, held: rangeSwitchPending } = useHeldFrame(currentFrame, {
    identity: `${scope}\u001e${queryIdentity ?? ''}`,
    failed: Boolean(statsError),
    range: rangeProp,
    customRange: customRangeProp,
  });
  // 与 useStats 同一套 project* 算法：同一份旧 stats 按当前 Token 口径重排，排行、分布与 KPI 口径一致。
  const frame = useMemo<DashboardFrame | null>(() => {
    if (!shownFrame || shownFrame.showTotalTokens === showTotalTokens) return shownFrame;
    const allModels = projectAllModels(shownFrame.stats, showTotalTokens);
    return {
      ...shownFrame,
      activeTools: projectActiveTools(shownFrame.stats, showTotalTokens),
      topModels: projectTopModels(allModels),
      allModels,
      showTotalTokens,
    };
  }, [shownFrame, showTotalTokens]);
  const stats = frame ? frame.stats : null;
  const activeTools = frame ? frame.activeTools : activeToolsProp;
  const topModels = frame ? frame.topModels : topModelsProp;
  const allModels = frame ? frame.allModels : allModelsProp;
  const range = frame ? frame.range : rangeProp;
  const customRange = frame ? frame.customRange : customRangeProp;
  const statsLoading = statsRequestLoading || rangeSwitchPending;
  // 冷启动时统计和额度前后脚读到，额度卡晚几十毫秒才有内容会把下面的卡片整片推开。
  // 首屏等它一下再一起出现；等够了就先画，切页签进来的（统计已在手）不等。
  const [firstPaintDue, setFirstPaintDue] = useState(Boolean(statsProp));
  const quotaUnread = quotaLoading && quotaProviders.length === 0;
  if (stats && !quotaUnread && !firstPaintDue) setFirstPaintDue(true);
  useEffect(() => {
    if (firstPaintDue || !stats) return;
    const timer = window.setTimeout(() => setFirstPaintDue(true), QUOTA_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [firstPaintDue, stats]);
  // R-46（GLB-01）：留着旧帧时，页头写明正在加载哪一段、下方仍是哪一段，写法与顶栏范围控件相同。
  // 旧的一段取自旧帧本身，与下面各面板收到的范围是同一个值。这一行放在常驻的 role="status" 里，出现与
  // 改写（持有期间再换范围）都会播报；到数、出错或丢帧时随持有态一起消失。它占的是「数据来源」旁边的空位，
  // 用的是页头按钮已经撑出的高度，出现与消失都不推动别的东西（T10.200）；窄到一行放不下时在原处折成两行。
  const heldRangeNotice = rangeSwitchPending
    ? heldRangeNoticeCopy(rangeControlLabel(rangeProp, customRangeProp), rangeControlLabel(range, customRange))
    : '';
  const cloudSyncDisabled = syncBusy || !cloudAuthenticated || !cloudCapabilityVerified;
  const cloudSyncDisabledReasonText = scope === 'cloud'
    ? cloudSyncDisabledReason({
      authenticated: cloudAuthenticated,
      capabilityVerified: cloudCapabilityVerified,
      busy: syncBusy,
    })
    : null;
  const cloudSyncDescriptionId = cloudSyncDisabledReasonText ? 'cloud-sync-recovery' : undefined;
  const statsRecovery = statsErrorRecoveryCopy(scope, statsError, statsErrorAction || 'load');
  const onStatsRecoveryRetry = statsErrorAction === 'scan' && onScan ? onScan : onRetryStats;
  const statsRecoveryLabel = statsErrorAction === 'scan' ? t('dashboard.stats.retryScan') : t('dashboard.stats.retryLoad');
  const statsRecoveryBusy = statsErrorAction === 'scan' ? scanBusy : statsLoading;
  const statsRecoveryBusyLabel = statsErrorAction === 'scan' ? t('dashboard.action.scanning') : t('dashboard.action.cloudLoading');
  const statsRecoveryButtonAriaLabel = statsRecoveryBusy
    ? statsErrorAction === 'scan' ? t('dashboard.stats.scanningAria') : t('dashboard.stats.loadingAria')
    : statsRecoveryLabel;
  // 按失败种类给恢复动作（T10.200，T10.185 评审 P3-5）。没有错误文字却也没有数据时（理论上不再出现），
  // 按一般的云端或本机读取失败处理，至少留一个重试。
  const statsRecoveryActionIds = statsRecoveryActions(
    statsFailureKind(scope, statsError, statsErrorAction) ?? (scope === 'cloud' ? 'service' : 'local-read'),
  );
  const statsRecoveryLinks: Record<Exclude<StatsRecoveryAction, 'retry-load' | 'retry-scan'>, { label: string; onClick: () => void }> = {
    relogin: { label: t('dashboard.recovery.relogin'), onClick: onRelogin },
    'choose-preset': { label: t('dashboard.recovery.choosePreset'), onClick: focusRangePresets },
    'open-cloud-settings': { label: t('dashboard.recovery.openSettings'), onClick: onOpenCloudSettings },
    'view-local': { label: t('dashboard.recovery.viewLocal'), onClick: onViewLocal },
  };
  const renderStatsRecoveryActions = (variant: 'panel' | 'banner') => (
    <div className="cloud-recovery-actions">
      {statsRecoveryActionIds.map((action, index) => {
        const className = index === 0
          ? variant === 'panel' ? 'primary-inline' : 'secondary-inline'
          : action === 'view-local' ? 'ghost-inline' : 'secondary-inline';
        if (action === 'retry-load' || action === 'retry-scan') {
          return (
            <button
              key={action}
              className={className}
              type="button"
              onClick={onStatsRecoveryRetry}
              disabled={statsRecoveryBusy}
              aria-label={statsRecoveryButtonAriaLabel}
              title={statsRecoveryButtonAriaLabel}
              aria-busy={statsRecoveryBusy || undefined}
            >
              <ActionLabel icon={variant === 'panel' ? RefreshCw : undefined} now={statsRecoveryBusy && { text: statsRecoveryBusyLabel }}>{statsRecoveryLabel}</ActionLabel>
            </button>
          );
        }
        const link = statsRecoveryLinks[action];
        return <button key={action} className={className} type="button" onClick={link.onClick}>{link.label}</button>;
      })}
    </div>
  );
  const cloudSyncButtonLabel = syncBusy ? t('dashboard.action.cloudSyncing') : t('dashboard.syncNow.label');
  const cloudSyncButtonAriaLabel = syncBusy ? t('dashboard.syncNow.busyAria') : t('dashboard.syncNow.aria');
  const cloudSyncButtonTitle = syncBusy
    ? t('dashboard.syncNow.busyAria')
    : cloudSyncDisabledReasonText || t('dashboard.syncNow.aria');
  const emptyActionBusy = scope === 'cloud' ? syncBusy : scanBusy;
  const emptyActionLabel = scope === 'cloud' ? t('dashboard.syncNow.busyLabel') : t('dashboard.scanNow.label');
  const emptyActionBusyLabel = scope === 'cloud' ? t('dashboard.action.cloudSyncing') : t('dashboard.action.scanning');
  const emptyActionAriaLabel = scope === 'cloud'
    ? cloudSyncButtonAriaLabel
    : scanBusy ? t('dashboard.scanNow.busyAria') : t('dashboard.scanNow.label');
  const showHeatmap = showsYearHeatmap(range, customRange);
  const sourceOptions = useMemo(() => {
    const byKey = new Map(quotaProviders.map(provider => [quotaSourceKey(provider), provider]));
    const orderedKeys = orderQuotaSourceKeys([...byKey.keys()], displayPreferences.preferences);
    const effectiveVisible = new Set(effectiveVisibleQuotaSourceKeys(orderedKeys, displayPreferences.preferences));
    return orderedKeys.map(id => {
      const provider = byKey.get(id)!;
      return {
        id,
        label: `${providerDisplayName(provider, quotaProviders)} · ${QUOTA_SCOPE_LABELS[provider.scope]}`,
        visible: effectiveVisible.has(id),
      };
    });
  }, [quotaProviders, displayPreferences.preferences]);
  const preferencesDialog = <DashboardDisplayPreferencesDialog
    open={preferencesOpen}
    sources={sourceOptions}
    onClose={closePreferences}
    onReset={displayPreferences.reset}
    onSourceVisible={(id, visible) => displayPreferences.setQuotaSourceVisible(id, visible, sourceOptions.map(source => source.id))}
    onSourceMove={(id, direction) => displayPreferences.moveQuotaSource(id, direction, sourceOptions.map(source => source.id))}
  />;
  const hasUnsynced = scope === 'cloud' && unsyncedRecords !== null && unsyncedRecords > 0;
  const heldRangeStatus = (
    <div className="dashboard-held-range" role="status">
      {heldRangeNotice ? <p className="page-subtitle tl-late">{heldRangeNotice}</p> : null}
    </div>
  );

  if ((statsLoading && !stats) || (stats && !firstPaintDue)) {
    // 占位与看板同一副骨架：主图与下面的列表各占平时的高度，读到后不再往下挪。
    return (
      <div className="content-stack dashboard-stack tl-late" role="status" aria-label={t('dashboard.loading.boardAria')} aria-busy="true">
        <LoadingSkeleton className="overview-stage-skeleton" />
        <LoadingSkeleton className="h-82" />
      </div>
    );
  }
  if (!stats) {
    // Every state keeps the same .content-stack root (T10.150 QA F7): a <section>
    // root here made React swap the page root twice and replay the page entrance
    // (tl-enter-up) that belongs to tab switches only. Scope, device and account
    // switches now enter loading in the same render (useStats, T10.200) and a
    // range switch keeps the shown frame (T10.181), so only a real failure lands
    // here; its actions depend on the failure kind (statsRecoveryActions).
    return (
      <div className="content-stack">
        <section className="panel empty-panel details-state-error tl-arrive" role="alert" aria-busy={statsRecoveryBusy}>
          <div className="empty-icon"><TriangleAlert className="h-5 w-5" /></div>
          <div>
            <h2>{t('dashboard.error.title')}</h2>
            <p>{statsError || t('dashboard.error.fallback')}</p>
          </div>
          {renderStatsRecoveryActions('panel')}
        </section>
      </div>
    );
  }

  const activeToolsList = activeTools || Object.values(stats.tools || {});
  // One tool -> colour assignment for the whole screen, computed from the
  // same rank-ordered list that feeds ToolStrip/TrendPanel, so a
  // tool reads the same colour in every panel on this tab instead of each
  // panel resolving same-slot collisions from its own, differently-ordered
  // model/point list (T10.178 review P1-1: this was the actual cause of the
  // reported "gemini is cyan in one panel, blue in another" mismatch, not
  // just a missing shift inside a single panel).
  const toolColors = toolColorMap(activeToolsList.map((tool) => tool.name), effective);
  const topModelsList = topModels || Object.values(stats.models || {});
  const allModelsList = allModels || Object.values(stats.models || {});
  const isEmpty =
    stats.summary.totalRequests <= 0 &&
    activeToolsList.length === 0 &&
    topModelsList.length === 0 &&
    (stats.history?.length || 0) === 0;
  const showDeviceDistribution = shouldShowDeviceDistribution(scope, stats);
  const { dimension: activeSplitDimension, focus: activeSplitFocus } = availableSplitSelection(
    stats, { dimension: splitDimension, focus: splitFocus }, showDeviceDistribution,
  );
  const splitFocusLabel = !activeSplitFocus ? undefined
    : activeSplitFocus.dimension === 'agent' ? toolDisplayName(activeSplitFocus.id) : activeSplitFocus.id;
  const heatmapView = splitHeatmapView(stats, activeSplitFocus, metric);
  const cloudRecovery = scope === 'cloud'
    ? cloudSyncRecoveryCopy({ authenticated: cloudAuthenticated, capabilityVerified: cloudCapabilityVerified })
    : null;
  // 日切只在本机生效，云端与手机一律按 0 点分天（评审 P4-A）。设了非 0 的起始时刻又在看云端的
  // 「今日」「本周」时，两边切换会是两个数，在原位说明原因；其余范围本来就按自然日，不提。
  const cloudDayNote = scope === 'cloud' && dayStartHour > 0 && (rangeProp === 'today' || rangeProp === 'week')
    && t('dashboard.cloudDayNote', { hour: dayStartHour });
  if (isEmpty) {
    return (
      <div className="content-stack" aria-busy={rangeSwitchPending || undefined}>
        <div className="page-heading">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3">
              {!hasPageTitle && <h1 className="sr-only">{t('dashboard.title.srOnly')}</h1>}
              <DashboardContextBar
                scope={scope}
                range={rangeProp}
                customRange={customRangeProp}
                meta={stats.meta}
                refreshCompletedAt={refreshCompletedAt}
                heldRangeNotice={heldRangeNotice}
                refreshError={Boolean(statsError)}
              />
              {heldRangeStatus}
            </div>
          </div>
        </div>
        <DisclosureNote className="cloud-day-note" role="note">{cloudDayNote}</DisclosureNote>
        <Disclosure open={Boolean(cloudRecovery)}>{cloudRecovery && (
          <div className="cloud-recovery-banner" id="cloud-sync-recovery" role="status">
            <div>
              <strong>{cloudRecovery.title}</strong>
              <span>{cloudRecovery.description}</span>
            </div>
            <button className="secondary-inline" type="button" onClick={onOpenCloudSettings}>{t('dashboard.openSettings')}</button>
          </div>
        )}</Disclosure>
        <Disclosure open={hasUnsynced}>{hasUnsynced && (
          <div className="data-coverage-banner" role="status">
            <TriangleAlert className="h-4 w-4" />
            <span>{t('dashboard.unsynced.anywhere', { count: formatNum(unsyncedRecords) })}</span>
            <button
              type="button"
              onClick={onSync}
              disabled={cloudSyncDisabled}
              aria-label={cloudSyncButtonAriaLabel}
              title={cloudSyncButtonTitle}
              aria-describedby={cloudSyncDescriptionId}
              aria-busy={syncBusy || undefined}
            >
              {cloudSyncButtonLabel}
            </button>
          </div>
        )}</Disclosure>
        <Disclosure open={Boolean(statsRecovery)}>{statsRecovery && (
          <div className="cloud-recovery-banner" role="alert" aria-busy={statsRecoveryBusy}>
            <div>
              <strong>{statsRecovery.title}</strong>
              <span>{statsError}</span>
            </div>
            {renderStatsRecoveryActions('banner')}
          </div>
        )}</Disclosure>
        {scope === 'local' && readingLocalLogs ? (
        <section key="reading" className="panel empty-panel zero-data-panel tl-arrive" role="status" aria-label={t('dashboard.reading.regionAria')}>
          <div className="empty-icon"><LoaderCircle className="h-5 w-5 animate-spin" /></div>
          <div>
            <h2>{t('dashboard.reading.title')}</h2>
            <p>{t('dashboard.reading.hint')}</p>
          </div>
          {/* 与读完仍为空的空状态是同一份清单（`get_scan_inventory`），不另列一套工具名。 */}
          <ScanInventoryPanel variant="reading" ariaLabel={t('dashboard.reading.listAria')} scanBusy={scanBusy} />
          {firstUse && <FirstUseLanguage />}
        </section>
        ) : scope === 'local' && ledgerHasRecords ? (
        // 账本里有记录，只是所选范围内没有：说清是范围的事，给出放宽范围这一步；不谈首次扫描。
        <section key="range-empty" className="panel empty-panel tl-arrive" aria-label={t('dashboard.rangeEmpty.regionAria')}>
          <div className="empty-icon"><CalendarDays className="h-5 w-5" /></div>
          <div>
            <h2>{t('dashboard.rangeEmpty.title')}</h2>
            <p>{t('dashboard.rangeEmpty.hint')}</p>
          </div>
          {onShowAllTime && rangeProp !== 'all' && (
            <button className="primary-inline" type="button" onClick={onShowAllTime}>
              {t('dashboard.rangeEmpty.showAll')}
            </button>
          )}
          <button className="secondary-inline" type="button" onClick={onScan} disabled={scanBusy} aria-busy={scanBusy || undefined}>
            <ActionLabel icon={RefreshCw} now={scanBusy && { text: t('dashboard.action.scanning') }}>{t('dashboard.rangeEmpty.scan')}</ActionLabel>
          </button>
        </section>
        ) : (
        <section key="empty" className="panel empty-panel zero-data-panel tl-arrive" aria-label={t('dashboard.empty.regionAria')}>
          <div className="empty-icon">
            {scope === 'cloud' ? <Cloud className="h-5 w-5" /> : <RefreshCw className="h-5 w-5" />}
          </div>
          <div>
            <h2>{scope === 'cloud' ? t('dashboard.empty.cloudTitle') : t('dashboard.empty.localTitle')}</h2>
            <p>{scope === 'cloud' ? t('dashboard.empty.cloudHint') : t('dashboard.empty.localHint')}</p>
          </div>
          <button
            className="primary-inline"
            type="button"
            onClick={scope === 'cloud' ? onSync : onScan}
            disabled={scope === 'cloud' ? cloudSyncDisabled : scanBusy}
            aria-label={emptyActionAriaLabel}
            title={scope === 'cloud' ? cloudSyncButtonTitle : emptyActionAriaLabel}
            aria-describedby={scope === 'cloud' ? cloudSyncDescriptionId : undefined}
            aria-busy={emptyActionBusy || undefined}
          >
            <ActionLabel icon={scope === 'cloud' ? Cloud : RefreshCw} now={emptyActionBusy && { text: emptyActionBusyLabel }}>{emptyActionLabel}</ActionLabel>
          </button>

          {scope === 'local' && (
            // 位置由后端的扫描清单给出（`get_scan_inventory`），前端不写任何目录；读不到清单时
            // 这个组件退回只列受支持的工具名（评审 I8）。扫描只有上面那一枚主按钮：面板里不再放
            // 第二个「重新扫描」。
            <ScanInventoryPanel
              ariaLabel={t('dashboard.empty.diagAria')}
              scanBusy={scanBusy}
              extraActions={(
                <>
                  <button className="ghost-inline" type="button" onClick={requestOpenOnboarding}>
                    <Sparkles className="h-3.5 w-3.5" />
                    {t('dashboard.empty.onboarding')}
                  </button>
                  <button className="ghost-inline" type="button" onClick={onOpenQuotaSettings}>
                    <Settings className="h-3.5 w-3.5" />
                    {t('dashboard.empty.quotaSources')}
                  </button>
                  <button className="ghost-inline" type="button" onClick={onOpenCloudSettings}>
                    {t('dashboard.empty.settings')}
                  </button>
                </>
              )}
            />
          )}
          {scope === 'local' && firstUse && <FirstUseLanguage />}
        </section>
        )}
        {preferencesDialog}
      </div>
    );
  }

  // 这份数据读到的时刻就是图上的「现在」；看过去的时间段时没有「现在」。
  const readAt = new Date(stats.meta?.generatedAt ?? Date.now());
  const readNow = Number.isNaN(readAt.getTime()) ? new Date() : readAt;
  const now = range === 'custom' && (!customRange || customRange.end < localDateKey(readNow)) ? null : readNow;
  const order = activeToolsList.map((tool) => tool.name);
  const stage = buildStage(stats, { range, metric, focus: activeSplitFocus, order, now });
  const period = `${range}|${customRange?.start ?? ''}|${customRange?.end ?? ''}|${stage?.kind ?? ''}|${stage?.bins.length ?? 0}|${stage?.bins[0]?.key ?? ''}`;
  const selection = selected?.period === period && !stage?.unavailable ? selected.bins : null;
  // 列表要列出每一项，不随「只看」收窄，所以按全部重算这一段。
  const wholeStage = activeSplitFocus && selection ? buildStage(stats, { range, metric, focus: null, order, now }) : stage;
  const splitRows = !selection || !wholeStage ? undefined
    : activeSplitFocus && activeSplitFocus.dimension !== activeSplitDimension ? null
      : selectionRows(stats, wholeStage, selection, activeSplitDimension, metric);
  const last = trail[trail.length - 1];
  const zoomed = last && rangeProp === 'custom' && customRangeProp?.start === last.bounds.start && customRangeProp.end === last.bounds.end ? trail : [];
  const zoomTo = (target: StageRange) => {
    const { bounds } = target;
    // 新数据没到时图还是上一段的：同一处再点一次不算，来处按图上正显示的那一段记。
    if (!bounds || (rangeProp === 'custom' && customRangeProp?.start === bounds.start && customRangeProp.end === bounds.end)) return;
    const shownAt = range === 'custom' ? trail.findIndex((hop) => hop.bounds.start === customRange?.start && hop.bounds.end === customRange.end) : -1;
    setTrail([...trail.slice(0, shownAt + 1), { from: { range, bounds: customRange }, bounds }]);
    onRangeChange(target.range, target.bounds);
  };
  const zoomOut = () => {
    const from = zoomed[zoomed.length - 1]?.from;
    if (!from) return;
    setTrail(zoomed.slice(0, -1));
    onRangeChange(from.range, from.bounds);
  };
  const step = (direction: -1 | 1) => {
    const target = stepPeriod(rangeProp, customRangeProp, direction, new Date(), scope === 'local' ? dayStartHour : 0);
    if (target) onRangeChange(target.range, target.bounds);
  };
  const quotaHighlights = (
    <QuotaHighlights
      providers={quotaProviders.filter((provider) => sourceOptions.some((source) => source.id === quotaSourceKey(provider) && source.visible))}
      allProviders={quotaProviders}
      refreshFailed={Boolean(quotaError)}
      onOpen={onOpenAllowances}
      onChooseSources={sourceOptions.length > 1 ? openPreferences : undefined}
    />
  );

  return (
    <div className="content-stack dashboard-stack" data-entrance={entrance === 'settled' ? 'settled' : undefined} aria-busy={rangeSwitchPending || undefined}>
      {!hasPageTitle && <h1 className="sr-only">{t('dashboard.title.srOnly')}</h1>}
      {/* 扫描与同步在侧栏最下面；这里只给读屏留下上次完成的时间。 */}
      {refreshCompletedAt && (
        <time className="sr-only" dateTime={refreshCompletedAt}>
          {t('dashboard.refreshedAt', { time: formatLocalDateTime(refreshCompletedAt) })}
        </time>
      )}

      <Disclosure open={Boolean(cloudRecovery)}>{cloudRecovery && (
        <div className="cloud-recovery-banner" id="cloud-sync-recovery" role="status">
          <div>
            <strong>{cloudRecovery.title}</strong>
            <span>{cloudRecovery.description}</span>
          </div>
          <button className="secondary-inline" type="button" onClick={onOpenCloudSettings}>{t('dashboard.openSettings')}</button>
        </div>
      )}</Disclosure>

      <Disclosure open={hasUnsynced}>{hasUnsynced && (
        <div className="data-coverage-banner" role="status">
          <TriangleAlert className="h-4 w-4" />
          <span>{t('dashboard.unsynced.baseline', { count: formatNum(unsyncedRecords) })}</span>
          <button
            type="button"
            onClick={onSync}
            disabled={cloudSyncDisabled}
            aria-label={cloudSyncButtonAriaLabel}
            title={cloudSyncButtonTitle}
            aria-describedby={cloudSyncDescriptionId}
            aria-busy={syncBusy || undefined}
          >
            {cloudSyncButtonLabel}
          </button>
        </div>
      )}</Disclosure>
      <DisclosureNote className="cloud-day-note" role="note">{cloudDayNote}</DisclosureNote>
      <Disclosure open={Boolean(statsRecovery)}>{statsRecovery && (
        <div className="cloud-recovery-banner" role="alert" aria-busy={statsRecoveryBusy}>
          <div>
            <strong>{statsRecovery.title}</strong>
            <span>{statsRecovery.description}</span>
          </div>
          {renderStatsRecoveryActions('banner')}
        </div>
      )}</Disclosure>

      <Suspense fallback={null}><BudgetAlerts scope={scope} covered={moreOpen} onOpenSettings={onOpenBudgetSettings} /></Suspense>

      <div className="overview-main tl-held" data-held={rangeSwitchPending || undefined}>
        <OverviewStage
          stats={stats}
          model={stage}
          scope={scope}
          range={range}
          customRange={customRange}
          dayStartHour={scope === 'local' ? dayStartHour : 0}
          now={now}
          metric={metric}
          onMetricChange={setMetric}
          focus={activeSplitFocus}
          onFocusChange={setSplitFocus}
          selection={selection}
          onSelectionChange={(bins) => setSelected(bins && { period, bins })}
          colors={toolColors}
          lit={lit}
          legend={activeSplitDimension !== 'agent'}
          onZoom={zoomTo}
          zoomedFrom={zoomed[zoomed.length - 1]?.from ?? null}
          onZoomOut={zoomOut}
          onStep={step}
          status={heldRangeStatus}
        />
      </div>

      {!moreOpen && <AnomalyNotice enabled={scope === 'local'} onOpen={() => setMoreOpen(true)} />}

      <div className="overview-pair">
        <div className="tl-held" data-held={rangeSwitchPending || undefined}>
          <UsageSplitPanel
            stats={stats}
            dimension={activeSplitDimension}
            metric={metric}
            focus={activeSplitFocus}
            selectionRows={splitRows}
            colors={toolColors}
            onHover={setLit}
            deviceAvailable={showDeviceDistribution}
            onDimensionChange={setSplitDimension}
            onFocusChange={setSplitFocus}
            onOpenEntity={(kind, entityId) => {
              if (kind === 'tool') { const tool = stats.tools[entityId]; if (tool) onToolClick?.(tool); }
              else { const model = allModelsList.find((item) => item.name === entityId); if (model) onModelClick?.(model); }
            }}
          />
        </div>
        {quotaHighlights}
      </div>

      {scope === 'local' && <TopSessions range={range} customRange={customRange} timezone={timezone} dayStartHour={dayStartHour} onOpenAll={onOpenSessions} />}

      <MoreAnalysis
        open={moreOpen}
        onOpenChange={setMoreOpen}
        stats={stats}
        activeTools={activeToolsList}
        allModels={allModelsList}
        toolColors={toolColors}
        range={range}
        scope={scope}
        held={rangeSwitchPending}
        unsyncedRecords={unsyncedRecords}
        showTotalTokens={showTotalTokens}
        onToggleTokenMode={onToggleTokenMode}
        source={(
          <DashboardContextBar
            scope={scope}
            range={rangeProp}
            customRange={customRangeProp}
            meta={stats.meta}
            refreshCompletedAt={refreshCompletedAt}
            heldRangeNotice={heldRangeNotice}
            refreshError={Boolean(statsError)}
          />
        )}
        onModelClick={onModelClick}
        onSelectDate={onSelectDate}
        dayStartHour={dayStartHour}
        onOpenBudgetSettings={onOpenBudgetSettings}
        heatmap={!showHeatmap ? null : {
          heatmap: heatmapView.heatmap,
          subject: heatmapView.focused ? splitFocusLabel : undefined,
          subjectUnavailable: !heatmapView.focused ? splitFocusLabel : undefined,
          metric: heatmapView.metric,
          metricFallback: heatmapView.metricFallback,
          onSelectDate: !onSelectDate ? undefined : (date) => (heatmapView.focused && activeSplitFocus
            ? onSelectDate(date, {
              tools: activeSplitFocus.dimension === 'agent' ? [activeSplitFocus.id] : [],
              models: activeSplitFocus.dimension === 'model' ? [activeSplitFocus.id] : [],
              ...(activeSplitFocus.dimension === 'account' ? { providers: [activeSplitFocus.id] } : {}),
            })
            : onSelectDate(date)),
          range,
          customRange,
        }}
      />
      {preferencesDialog}
    </div>
  );
}
