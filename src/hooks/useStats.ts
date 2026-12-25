import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  beginRequest,
  classifyCloudFailure,
  clearCloudStatsSnapshots,
  invalidateRequest,
  isCurrentRequest,
  isStatsV2Capable,
  isSuccessfulCloudSyncResult,
  normalizeStatsQuery,
  sameCustomRange,
  sameStatsSnapshot,
  scopeMachineSelection,
  statsSnapshotKey,
} from '../utils/frontendContracts';
import { formatLocalDateTime } from '../utils/format';
import { readStats } from '../utils/readStats';
import { createVisibleStatsReconciler, subscribeThenReconcile } from '../utils/statsRefreshSubscription';
import {
  projectActiveTools,
  projectAllModels,
  projectTopModels,
  snapshotRangeKey,
} from '../utils/statsProjections';
import {
  AppSettings,
  BusyState,
  CloudConfig,
  CloudStatus,
  CustomDateRange,
  DataScope,
  DetailFilters,
  RangeKey,
  StatsData,
  StatsErrorAction,
  Tab,
  ShowMessage,
  UsageDetailsResponse,
} from '../types';
import { t } from '../i18n';
import { reportError } from '../utils/reportError';
import { useNativeEvents } from './useNativeEvents';
import { causeText } from '../utils/errorText';

/** 「云端汇总」暂时切不过去时，顶栏在原位显示的说明。 */
export type CloudScopeNotice = 'checking' | 'unavailable';

export interface UseStatsProps {
  showMessage: ShowMessage;
  activeCloudConfig: CloudConfig;
  cloudStatus: CloudStatus;
  cloudStatusKnown: boolean;
  appSettings: AppSettings;
  setCloudSetup: Dispatch<SetStateAction<{
    capabilityVerified: boolean;
    firstSyncCompleted: boolean;
    validating: boolean;
    lastError: string;
  }>>;
  refreshCloudStatus: (silent?: boolean) => Promise<CloudStatus>;
  loadDbInfo: () => Promise<void>;
  loadQuotaSyncStatus: () => Promise<void>;
  loadSettings: () => Promise<void>;
  activeTab: Tab;
  /** 数据变了，后台重读明细；不得打断正在看的人。 */
  refreshDetails: () => Promise<void>;
  setDetailFilters: Dispatch<SetStateAction<DetailFilters>>;
  setDetails: (details: UsageDetailsResponse | null) => void;
  setEntitySelection: (selection: null) => void;
  showTotalTokens: boolean;
  openSettings: (anchor: string) => void;
  setBusy: Dispatch<SetStateAction<BusyState>>;
  currentTimezone: () => string;
}

interface LoadStatsOptions {
  notifyOnError?: boolean;
}

export function useStats({
  showMessage,
  activeCloudConfig,
  cloudStatus,
  cloudStatusKnown,
  appSettings,
  setCloudSetup,
  refreshCloudStatus,
  loadDbInfo,
  loadQuotaSyncStatus,
  loadSettings,
  activeTab,
  refreshDetails,
  setDetailFilters,
  setDetails,
  setEntitySelection,
  showTotalTokens,
  openSettings,
  setBusy,
  currentTimezone,
}: UseStatsProps) {
  const [stats, setStats] = useState<StatsData | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState('');
  const [statsErrorAction, setStatsErrorAction] = useState<StatsErrorAction | null>(null);
  const statsRequestId = useRef(0);
  const [range, setRange] = useState<RangeKey>('today');
  // 自定义日期区间只在 range === 'custom' 时有值；两者由 changeRange 同步更新（T10.108）。
  const [customRange, setCustomRange] = useState<CustomDateRange | null>(null);
  const [dataScope, setDataScope] = useState<DataScope>('local');
  const [deviceFilter, setDeviceFilter] = useState('all_cloud');
  const [deviceList, setDeviceList] = useState<string[]>([]);
  const [refreshCompletedAt, setRefreshCompletedAt] = useState('');
  const lastTrustedStats = useRef(new Map<string, StatsData>());
  const loadStatsRef = useRef<((options?: LoadStatsOptions) => Promise<void>) | null>(null);
  const loadedStatsQueryRef = useRef<((options?: LoadStatsOptions) => Promise<void>) | null>(null);

  const snapshotKeyFor = useCallback((
    scope: DataScope,
    selectedRange: RangeKey,
    selectedDevice: string,
    bounds: CustomDateRange | null = null,
  ) => statsSnapshotKey(
    scope,
    snapshotRangeKey(selectedRange, bounds, currentTimezone()),
    selectedDevice,
    activeCloudConfig.supabase_url,
    cloudStatus.userId,
  ), [activeCloudConfig.supabase_url, cloudStatus.userId, currentTimezone]);

  // 查询身份（口径、范围、自定义起止、设备、云端账户）一变，新请求要等这一轮渲染之后的 effect 才发出。
  // 中间这一次渲染里 stats 已清空、statsLoading 还是 false，看板会把「还没开始加载」画成失败（role=alert
  // 「看板数据暂时不可用」闪一下，T10.181 评审遗留 2）。所以「当前身份还没有请求认领」直接算加载中：切换口径、
  // 设备或账户在同一次渲染里进入加载态，只有真正失败才出错误面板（T10.200）。App 退出登录、换账户引起的身份
  // 变化走同一条路。这里只放 loadStats 依赖里的值：键一变 loadStats 必然换新，下面的 effect 必然发请求认领。
  const statsQueryKey = useMemo(
    () => [dataScope, range, customRange?.start ?? '', customRange?.end ?? '', customRange?.byDayStart ?? false, deviceFilter, activeCloudConfig.supabase_url, cloudStatus.userId].join('\u001f'),
    [activeCloudConfig.supabase_url, cloudStatus.userId, customRange, dataScope, deviceFilter, range],
  );
  const [claimedStatsQueryKey, setClaimedStatsQueryKey] = useState<string | null>(null);
  const statsQueryPending = claimedStatsQueryKey !== statsQueryKey;

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  // 概览页自己会把这条错误画成错误卡并给出「重试」；人就在那一页时不再弹一条同样的提示（评审 I9）。
  // 在别的页面时页内看不到它，仍然弹。
  // 延伸核对（I9）：还有两页会把同一次读取失败画在页内——云端明细在统计没到时转述这条错误并给
  // 「重新加载」，本机报告自己读同一份统计、失败时给「重试」。人在这两页且属于这两种情况时同样不弹；
  // 会话、额度页不显示统计错误，本机明细也不依赖统计，仍然弹。扫描失败只有概览画，其余页都弹。
  const notifyStatsError = useCallback((message: string, shownOnPage: Partial<Record<Tab, boolean>> = {}) => {
    const tab = activeTabRef.current;
    if (tab !== 'dashboard' && shownOnPage[tab] !== true) showMessage('error', message);
  }, [showMessage]);

  // 一次要提示的读取还没出结果，就被一次静默重读（订阅就绪后的对账、窗口回到前台）顶掉时，
  // 「失败要提示」这件事不能跟着丢：记在这里，由最终生效的那次读取代为提示；任何一次生效的读取
  // 出了结果（成功或失败）就清掉。否则冷启动直达会话、额度页且统计读不出来时，页面上什么都不说。
  const pendingErrorNotice = useRef(false);

  const loadStats = useCallback(async ({ notifyOnError = true }: LoadStatsOptions = {}) => {
    setClaimedStatsQueryKey(statsQueryKey);
    const bounds = range === 'custom' ? customRange : null;
    if (range === 'custom' && !bounds) return;
    if (notifyOnError) pendingErrorNotice.current = true;
    const requestId = beginRequest(statsRequestId);
    const statsKey = snapshotKeyFor(
      dataScope,
      range,
      dataScope === 'cloud' ? deviceFilter : 'all_cloud',
      bounds,
    );
    setStatsLoading(true);
    setStatsError('');
    setStatsErrorAction(null);
    try {
      const scopedMachine = scopeMachineSelection(dataScope, deviceFilter);
      const query = normalizeStatsQuery({
        range,
        start: bounds?.start,
        end: bounds?.end,
        byDayStart: dataScope === 'local' && bounds?.byDayStart,
        timezone: currentTimezone(),
        machines: scopedMachine.machines,
      });
      const res = await readStats(
        { scope: dataScope, query, deviceFilter: scopedMachine.deviceFilter },
        { check: 'ifPresent', mismatch: t('statsMsg.mismatch') },
      );
      if (!isCurrentRequest(statsRequestId, requestId)) return;
      pendingErrorNotice.current = false;
      setStats((previous) => (sameStatsSnapshot(previous, res) ? previous : res));
      if (statsKey) lastTrustedStats.current.set(statsKey, res);
      if (dataScope === 'cloud' && isStatsV2Capable(res)) {
        setCloudSetup((previous) => ({ ...previous, capabilityVerified: true, lastError: '' }));
      }
      setStatsError('');
      setStatsErrorAction(null);
      setDeviceList((previous) => {
        const next = res.machines || [];
        return previous.length === next.length && previous.every((machine, index) => machine === next[index]) ? previous : next;
      });
    } catch (err) {
      if (!isCurrentRequest(statsRequestId, requestId)) return;
      const { message: causeMessage } = reportError(err, 'stats', causeText(err));
      const failure = classifyCloudFailure(err);
      const errorMessage = dataScope === 'cloud'
        ? t('cloudMsg.failure', { label: failure.label, message: failure.message || t('cloudMsg.retryLater') })
        : t('statsMsg.loadLocalFailed', { error: causeMessage });
      setStatsError(errorMessage);
      setStatsErrorAction('load');
      const trusted = statsKey ? lastTrustedStats.current.get(statsKey) || null : null;
      const shouldNotify = notifyOnError || pendingErrorNotice.current;
      pendingErrorNotice.current = false;
      if (shouldNotify) notifyStatsError(errorMessage, { logs: dataScope === 'cloud' && !trusted, reports: dataScope === 'local' });
      setStats(trusted);
      setDeviceList(trusted?.machines || []);
      if (dataScope === 'cloud') {
        setCloudSetup((previous) => ({ ...previous, lastError: errorMessage }));
      }
    } finally {
      if (isCurrentRequest(statsRequestId, requestId)) setStatsLoading(false);
    }
  }, [currentTimezone, customRange, dataScope, deviceFilter, range, setCloudSetup, notifyStatsError, snapshotKeyFor, statsQueryKey]);

  // Query identity changes should fetch the new frame without rebuilding the
  // long-lived event and visibility subscriptions around it. The first read
  // starts independently of event registration: a stalled listener must not
  // leave the primary dashboard in an endless loading state.
  useEffect(() => {
    loadStatsRef.current = loadStats;
    if (loadedStatsQueryRef.current === loadStats) return;
    loadedStatsQueryRef.current = loadStats;
    void loadStats();
  }, [loadStats]);

  // Token 口径只决定排序与 displayTotal，不改请求（tokenMode 固定 effective）：换口径只重排同一份
  // 统计，不清空、不重新请求（T10.200）。算法见上面的 project* 函数，DashboardTab 的旧画面共用它们。
  const activeTools = useMemo(() => projectActiveTools(stats, showTotalTokens), [stats, showTotalTokens]);
  const allModels = useMemo(() => projectAllModels(stats, showTotalTokens), [stats, showTotalTokens]);
  const topModels = useMemo(() => projectTopModels(allModels), [allModels]);

  // `quiet`：首次使用时由 App 自动发起，看板原位已经在说「正在读取本机日志…」，开始与完成不再弹
  // 提示；失败照常进页内恢复条并提示（评审 P6）。按钮的点击事件也会作为第一个参数传进来，所以只认
  // 明确的 `quiet: true`。
  const triggerScan = useCallback(async (options?: { quiet?: boolean } | unknown) => {
    const quiet = typeof options === 'object' && options !== null && (options as { quiet?: unknown }).quiet === true;
    setBusy((p) => ({ ...p, scan: true }));
    if (!quiet) showMessage('info', t('statsMsg.scanning'), { transient: true });
    try {
      const res = await invoke<{ message: string }>('refresh_scan');
      const completedAt = new Date();
      setStatsError('');
      setStatsErrorAction(null);
      if (!quiet) showMessage('success', t('statsMsg.completedAt', { message: res.message, time: formatLocalDateTime(completedAt) }));
      setRefreshCompletedAt(completedAt.toISOString());
    } catch (err) {
      const { message } = reportError(err, 'stats', causeText(err));
      const errorMessage = t('statsMsg.scanFailed', { error: message });
      setStatsError(errorMessage);
      setStatsErrorAction('scan');
      notifyStatsError(errorMessage);
    } finally {
      setBusy((p) => ({ ...p, scan: false }));
    }
  }, [notifyStatsError, setBusy, showMessage]);

  const triggerSync = useCallback(async () => {
    setBusy((p) => ({ ...p, sync: true }));
    showMessage('info', t('statsMsg.syncing'), { transient: true });
    try {
      const res = await invoke<unknown>('sync_to_supabase');
      const uploadResult = res && typeof res === 'object'
        ? res as { success?: unknown; message?: unknown; warning?: unknown }
        : null;
      if (
        uploadResult?.success !== true
        || typeof uploadResult.message !== 'string'
        || uploadResult.message.trim().length === 0
        || !(
          uploadResult.warning === undefined
          || uploadResult.warning === null
          || typeof uploadResult.warning === 'string'
        )
      ) {
        const message = res && typeof res === 'object' && 'message' in res
          ? String(res.message)
          : t('statsMsg.syncNotOk');
        throw new Error(message);
      }
      const warning = typeof uploadResult.warning === 'string' && uploadResult.warning.trim()
        ? uploadResult.warning
        : null;
      const completedAt = new Date();
      const completion = t('statsMsg.completion', { time: formatLocalDateTime(completedAt) });
      showMessage(
        warning ? 'warning' : 'success',
        warning
          ? t('statsMsg.syncWarning', { message: uploadResult.message, warning, completion })
          : `${uploadResult.message}${completion}`,
      );
      setRefreshCompletedAt(completedAt.toISOString());
      const firstSyncCompleted = isSuccessfulCloudSyncResult(uploadResult);
      setCloudSetup((previous) => ({
        ...previous,
        firstSyncCompleted: previous.firstSyncCompleted || firstSyncCompleted,
        lastError: warning ? t('statsMsg.firstSyncUnconfirmed', { warning }) : '',
      }));
      await Promise.all([refreshCloudStatus(), loadDbInfo()]);
      await loadQuotaSyncStatus();
    } catch (err) {
      reportError(err, 'stats');
      const failure = classifyCloudFailure(err);
      const text = t('cloudMsg.failure', { label: failure.label, message: failure.message || t('statsMsg.syncIncomplete') });
      setCloudSetup((previous) => ({ ...previous, lastError: text }));
      showMessage('error', t('statsMsg.syncFailed', { message: failure.message || failure.label }));
    } finally {
      setBusy((p) => ({ ...p, sync: false }));
    }
  }, [loadDbInfo, loadQuotaSyncStatus, refreshCloudStatus, setBusy, setCloudSetup, showMessage]);

  const triggerWallpaper = useCallback(async (target: 'desktop' | 'lockscreen' | 'both') => {
    if (appSettings.wallpaper_consent_version < 1) {
      openSettings('settings-wallpaper');
      showMessage('warning', t('statsMsg.wallpaperConsent'));
      return;
    }
    setBusy((p) => ({ ...p, wallpaper: true }));
    showMessage('info', t('statsMsg.rendering'), { transient: true });
    try {
      const res = await invoke<{ message: string; desktop: boolean; lockscreen: boolean; path: string }>('update_wallpaper', { target });
      const applied = target === 'desktop'
        ? res.desktop
        : target === 'lockscreen'
          ? res.lockscreen
          : res.desktop && res.lockscreen;
      if (!applied) throw new Error(t('statsMsg.wallpaperNotApplied', { target }));
      showMessage('success', res.message);
    } catch (err) {
      const { message } = reportError(err, 'stats', causeText(err));
      showMessage('error', t('statsMsg.wallpaperFailed', { error: message }));
    } finally {
      setBusy((p) => ({ ...p, wallpaper: false }));
    }
  }, [appSettings.wallpaper_consent_version, openSettings, setBusy, showMessage]);

  /**
   * 切到一份「可信快照」：把上次成功读到的数据先摆上，并清掉错误与实体选择。
   *
   * 四处在切换范围/作用域/设备时都要做这同一件事（否则会停在「没有请求、也没有错误」的空帧上，
   * 看板只能把它画成失败，T10.200）。`setDetails` 只有部分入口需要，留在调用点。
   */
  const applyTrustedSnapshot = useCallback((key: string | null) => {
    const snapshot = key ? lastTrustedStats.current.get(key) || null : null;
    setStats(snapshot);
    setDeviceList(snapshot?.machines || []);
    setStatsError('');
    setStatsErrorAction(null);
    setEntitySelection(null);
  }, [setDeviceList, setEntitySelection]);

  // 「云端汇总」此刻用不了的原因，留在原页说（评审 I2）：以前这里直接跳到设置第一个分区，
  // 也没有真的发起检查。`checking` 是系统正在替用户读登录状态，`unavailable` 是读完仍未登录
  // 或没读到；去「云端账户」由用户自己点，不替他离开正在看的页面。
  const [cloudScopeNotice, setCloudScopeNotice] = useState<CloudScopeNotice | null>(null);
  // 检查回来之后要不要接着切到云端：期间用户改点「本地机器」或再点一次，旧的意图就作废。
  const cloudScopeIntent = useRef(0);
  const [cloudScopePending, setCloudScopePending] = useState(false);

  const enterCloudScope = useCallback(() => {
    // 已在「云端汇总 · 全部设备」时再点一次不是切换：查询身份不变就不会发新请求，这时清掉 stats 会停在
    // 没有请求、也没有错误的空帧上，看板只能把它画成失败（T10.200）。
    if (dataScope === 'cloud' && deviceFilter === 'all_cloud') return;
    applyTrustedSnapshot(snapshotKeyFor('cloud', range, 'all_cloud', customRange));
    setDataScope('cloud');
    setDeviceFilter('all_cloud');
    // 账号筛选只在本机有，切到云端时一并清掉。
    setDetailFilters((previous) => ({ ...previous, machines: [], providers: [] }));
  }, [applyTrustedSnapshot, customRange, dataScope, deviceFilter, range, setDetailFilters, snapshotKeyFor]);

  const selectCloudScope = useCallback(() => {
    if (!cloudStatusKnown) {
      // 读登录状态可能要系统钥匙串授权，所以平时不主动读；用户点了「云端汇总」就是明确要用，顺带读一次。
      // 应用自己读钥匙串的时机只有两处：这里，和进入「设置 › 云端账户」分区时的那一次
      // （CloudAccountSection 的自动读取）。两处都是静默读取，失败在原位说明；其余读取都由用户亲手发起。
      // 用户手册「隐私说明」一章列着同一张表，改动时机时两边一起改。
      const intent = ++cloudScopeIntent.current;
      setCloudScopeNotice('checking');
      void refreshCloudStatus(true).then((status) => {
        if (cloudScopeIntent.current !== intent) return;
        if (status.authenticated) {
          setCloudScopeNotice(null);
          setCloudScopePending(true);
        } else {
          setCloudScopeNotice('unavailable');
        }
      });
      return;
    }
    cloudScopeIntent.current += 1;
    if (!cloudStatus.authenticated) {
      setCloudScopeNotice('unavailable');
      return;
    }
    setCloudScopeNotice(null);
    enterCloudScope();
  }, [cloudStatus.authenticated, cloudStatusKnown, enterCloudScope, refreshCloudStatus]);

  // 检查通过后，等登录状态真正进了这一帧再切：切换读的范围、设备与快照键都要是最新的。
  useEffect(() => {
    if (!cloudScopePending || !cloudStatusKnown) return;
    setCloudScopePending(false);
    if (cloudStatus.authenticated) enterCloudScope();
  }, [cloudScopePending, cloudStatus.authenticated, cloudStatusKnown, enterCloudScope]);

  // 登录成功后提示就过时了。
  useEffect(() => {
    if (cloudStatus.authenticated) setCloudScopeNotice(null);
  }, [cloudStatus.authenticated]);

  const dismissCloudScopeNotice = useCallback(() => {
    cloudScopeIntent.current += 1;
    setCloudScopePending(false);
    setCloudScopeNotice(null);
  }, []);

  const selectLocalScope = useCallback(() => {
    dismissCloudScopeNotice();
    // 同上：已在本机时再点一次什么都不做，不能清出一个没有请求的空帧。
    if (dataScope === 'local' && deviceFilter === 'all_cloud') return;
    applyTrustedSnapshot(snapshotKeyFor('local', range, 'all_cloud', customRange));
    setDeviceFilter('all_cloud');
    setDataScope('local');
    setDetailFilters((previous) => ({ ...previous, machines: [] }));
  }, [applyTrustedSnapshot, customRange, dataScope, deviceFilter, dismissCloudScopeNotice, range, setDetailFilters, snapshotKeyFor]);

  const changeHeaderDevice = useCallback((value: string) => {
    if (value === deviceFilter) return;
    applyTrustedSnapshot(snapshotKeyFor(
      dataScope,
      range,
      dataScope === 'cloud' ? value : 'all_cloud',
      customRange,
    ));
    setDetails(null);
    setDeviceFilter(value);
    setDetailFilters((previous) => ({ ...previous, machines: [] }));
  }, [applyTrustedSnapshot, customRange, dataScope, deviceFilter, range, setDetailFilters, setDetails, snapshotKeyFor]);

  const changeRange = useCallback((value: RangeKey, bounds: CustomDateRange | null = null) => {
    const nextBounds = value === 'custom' ? bounds : null;
    if (value === 'custom' && !nextBounds) return;
    if (nextBounds) {
      // T10.185 review P3-1: a custom range starting after "today" in the
      // request's time zone can never be satisfied locally or in the cloud
      // (Rust's `NormalizedStatsQuery::from_query` rejects it too — this is
      // the same rule, checked early enough to give a clear message instead
      // of a confusing round trip). `en-CA` formats as YYYY-MM-DD, matching
      // `bounds.start`'s shape exactly (same pattern as `liveWallpaper.ts`).
      const todayInTimezone = new Intl.DateTimeFormat('en-CA', {
        timeZone: currentTimezone(),
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      if (nextBounds.start > todayInTimezone) {
        showMessage(
          'error',
          t('statsMsg.startAfterToday', { start: nextBounds.start, today: todayInTimezone }),
        );
        return;
      }
    }
    if (value === range && sameCustomRange(nextBounds, customRange)) return;
    applyTrustedSnapshot(snapshotKeyFor(
      dataScope,
      value,
      dataScope === 'cloud' ? deviceFilter : 'all_cloud',
      nextBounds,
    ));
    setRange(value);
    setCustomRange(nextBounds);
  }, [
    applyTrustedSnapshot,
    currentTimezone,
    customRange,
    dataScope,
    deviceFilter,
    range,
    showMessage,
    snapshotKeyFor,
  ]);

  /** 作废在途读取，已显示的统计不动。 */
  const invalidateStatsReads = useCallback(() => invalidateRequest(statsRequestId), []);

  /** 云端身份变了：作废在途读取，清掉显示中的统计与云端快照；本机快照留着。 */
  const resetStats = useCallback(() => {
    invalidateStatsReads();
    clearCloudStatsSnapshots(lastTrustedStats.current);
    setStats(null);
    setDeviceList([]);
    setStatsError('');
    setStatsErrorAction(null);
  }, [invalidateStatsReads]);

  /** 退出登录后回到本机口径；数据由查询身份变化触发重读。 */
  const returnToLocalScope = useCallback(() => {
    setDataScope('local');
    setDeviceFilter('all_cloud');
  }, []);

  // Focus & visibility reconciler
  useEffect(() => {
    const visibleReconciler = createVisibleStatsReconciler(
      () => document.visibilityState,
      () => { void loadStatsRef.current?.({ notifyOnError: false }); },
    );
    const reconcileVisibleStats = () => { visibleReconciler.request(); };
    const id = window.setInterval(() => {
      reconcileVisibleStats();
    }, 5 * 60_000);
    window.addEventListener('focus', reconcileVisibleStats);
    document.addEventListener('visibilitychange', reconcileVisibleStats);
    return () => {
      window.clearInterval(id);
      visibleReconciler.cancel();
      window.removeEventListener('focus', reconcileVisibleStats);
      document.removeEventListener('visibilitychange', reconcileVisibleStats);
    };
  }, []);

  const refreshDetailsRef = useRef(refreshDetails);
  refreshDetailsRef.current = refreshDetails;
  const loadSettingsRef = useRef(loadSettings);
  loadSettingsRef.current = loadSettings;
  const loadQuotaSyncStatusRef = useRef(loadQuotaSyncStatus);
  loadQuotaSyncStatusRef.current = loadQuotaSyncStatus;
  const loadDbInfoRef = useRef(loadDbInfo);
  loadDbInfoRef.current = loadDbInfo;
  const showMessageRef = useRef(showMessage);
  showMessageRef.current = showMessage;

  // Event subscriptions
  useEffect(() => {
    let disposed = false;
    let unlistenStats: (() => void) | null = null;
    // 待上传记录数随扫描与同步变化，而 stats-updated 正是在扫描入库或同步之后发出：同一事件里一起重读，
    // 云端预测才不会拿过时的 0 当作来源完整（T10.159 P2-1）。
    const refreshAfterEvent = () => {
      void loadStatsRef.current?.({ notifyOnError: false });
      void loadDbInfoRef.current();
      if (activeTabRef.current === 'logs') void refreshDetailsRef.current();
    };
    void subscribeThenReconcile(
      (onEvent) => listen('stats-updated', onEvent),
      refreshAfterEvent,
      () => {
        void loadStatsRef.current?.({ notifyOnError: false });
        void loadDbInfoRef.current();
      },
      () => disposed,
    ).then((unlisten) => {
      if (disposed) unlisten?.();
      else unlistenStats = unlisten;
    }).catch((error: unknown) => {
      reportError(error, 'stats-refresh-listener');
      if (!disposed) void loadStatsRef.current?.({ notifyOnError: false });
    });
    return () => {
      disposed = true;
      unlistenStats?.();
    };
  }, []);
  useNativeEvents(() => listen('wallpaper-updated', () => showMessageRef.current('success', t('statsMsg.wallpaperUpdated'))), []);
  useNativeEvents(() => listen<unknown>('quota-sync-updated', () => {
    void Promise.allSettled([
      Promise.resolve().then(() => loadSettingsRef.current()),
      Promise.resolve().then(() => loadQuotaSyncStatusRef.current()),
    ]);
  }), []);

  return {
    stats,
    statsLoading: statsLoading || statsQueryPending,
    statsError,
    statsErrorAction,
    range,
    customRange,
    dataScope,
    deviceFilter,
    deviceList,
    refreshCompletedAt,
    loadStats,
    invalidateStatsReads,
    resetStats,
    returnToLocalScope,
    activeTools,
    allModels,
    topModels,
    triggerScan,
    triggerSync,
    triggerWallpaper,
    selectCloudScope,
    cloudScopeNotice,
    dismissCloudScopeNotice,
    selectLocalScope,
    changeHeaderDevice,
    changeRange,
  };
}
