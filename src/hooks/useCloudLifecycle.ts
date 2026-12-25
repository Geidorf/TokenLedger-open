import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { EMPTY_DETAIL_FILTERS, type BusyState, type CloudConfig, type ShowMessage, type Tab } from '../types';
import { t } from '../i18n';
import type { useCloud } from './useCloud';
import type { useEntityDashboard } from './useEntityDashboard';
import type { useQuota } from './useQuota';
import type { useStats } from './useStats';
import type { useUsageDetails } from './useUsageDetails';
import { causeText } from '../utils/errorText';

export interface UseCloudLifecycleProps {
  activeTab: Tab;
  cloud: Pick<ReturnType<typeof useCloud>,
    | 'activeCloudConfig' | 'cloudIdentity' | 'cloudStatus' | 'cloudStatusKnown' | 'setCloudConfig' | 'setActiveCloudConfig'
    | 'invalidateCloudRequests' | 'refreshCloudStatus' | 'forgetCloudSetup' | 'clearAuthPassword' | 'setCloudAuthError'>;
  quota: Pick<ReturnType<typeof useQuota>, 'loadQuotas' | 'loadQuotaSyncStatus' | 'invalidateQuotaRequests' | 'resetQuotaBinding'>;
  stats: Pick<ReturnType<typeof useStats>, 'dataScope' | 'statsLoading' | 'loadStats' | 'invalidateStatsReads' | 'returnToLocalScope'>;
  details: Pick<ReturnType<typeof useUsageDetails>, 'details' | 'detailsLoading' | 'detailsLoadingMore' | 'loadDetails' | 'invalidateDetails' | 'setDetailFilters'>;
  entity: Pick<ReturnType<typeof useEntityDashboard>, 'entityLoading' | 'setEntityRetryNonce' | 'invalidateEntity'>;
  /** 清掉统计、明细与实体看板里属于旧云端身份的数据；`useCloud` 用的是同一个。 */
  resetCloudViews: () => void;
  loadSettings: (silent?: boolean) => Promise<boolean>;
  loadPrices: () => Promise<void>;
  loadDbInfo: () => Promise<void>;
  showMessage: ShowMessage;
  setBusy: Dispatch<SetStateAction<BusyState>>;
}

/**
 * 启动读取、云端身份变化与退出登录：什么时候读、什么时候清、按什么顺序。
 * 各 hook 自己知道怎么清自己的状态，这里只安排先后。
 */
export function useCloudLifecycle({
  activeTab, cloud, quota, stats, details, entity, resetCloudViews, loadSettings, loadPrices, loadDbInfo, showMessage, setBusy,
}: UseCloudLifecycleProps) {
  const {
    setCloudConfig, setActiveCloudConfig, invalidateCloudRequests, refreshCloudStatus,
    forgetCloudSetup, clearAuthPassword, setCloudAuthError,
  } = cloud;
  const { loadQuotas, loadQuotaSyncStatus, invalidateQuotaRequests, resetQuotaBinding } = quota;
  const { loadStats, invalidateStatsReads, returnToLocalScope } = stats;
  const { invalidateDetails, setDetailFilters } = details;
  const { invalidateEntity } = entity;

  const observedBinding = useRef<{ identity: string | null; publicKey: string } | undefined>(undefined);
  const quotaCloudLoadMode = useRef<'none' | 'local' | 'remote'>('none');
  const [initialCloudConfigSettled, setInitialCloudConfigSettled] = useState(false);
  const initialQuotaLoadStarted = useRef(false);

  // Cloud binding observation
  useEffect(() => {
    const nextBinding = {
      identity: cloud.cloudIdentity,
      publicKey: cloud.activeCloudConfig.supabase_key.trim(),
    };
    const previousBinding = observedBinding.current;
    observedBinding.current = nextBinding;
    if (!previousBinding) return;
    if (
      previousBinding.identity !== nextBinding.identity
      || previousBinding.publicKey !== nextBinding.publicKey
    ) {
      quotaCloudLoadMode.current = 'none';
      resetQuotaBinding();
      // setActiveCloudConfig 已在启动保存后的状态刷新前失效旧请求；状态身份变化
      // 也只会由共享代次中的当前请求写入。这里再次失效会在 React 批处理中
      // 取消刚启动的合法 refreshCloudStatus，令新配置继续显示旧登录状态。
      resetCloudViews();
      void loadStats();
      if (initialQuotaLoadStarted.current && activeTab !== 'settings') void loadQuotas(false);
    }
  }, [activeTab, cloud.activeCloudConfig.supabase_key, cloud.cloudIdentity, loadQuotas, loadStats, resetCloudViews, resetQuotaBinding]);

  // Initial lifecycle load
  useEffect(() => {
    let cancelled = false;
    invoke<CloudConfig>('get_cloud_config')
      .then((config) => {
        if (cancelled) return;
        const normalizedConfig = {
          supabase_url: config.supabase_url || '',
          supabase_key: config.supabase_key || '',
        };
        setCloudConfig(normalizedConfig);
        setActiveCloudConfig(normalizedConfig);
      })
      .catch((err) => {
        if (!cancelled) showMessage('error', t('app.error.cloudConfigRead', { error: causeText(err) }));
      })
      .finally(() => {
        if (!cancelled) setInitialCloudConfigSettled(true);
      });
    void loadSettings();
    void loadPrices();
    void loadDbInfo();
    return () => { cancelled = true; };
    // 这些读取与写入函数都是恒定引用，所以整个窗口只执行一次。
  }, [loadDbInfo, loadPrices, loadSettings, setActiveCloudConfig, setCloudConfig, showMessage]);

  // Hydrate the initial binding before the first quota read. Otherwise the
  // empty -> saved public key transition invalidates and repeats that read.
  // Settings owns its own initial load in the following effect; a failed config
  // read must still allow local quotas. Later binding changes keep their reset.
  useEffect(() => {
    if (!initialCloudConfigSettled || initialQuotaLoadStarted.current) return;
    initialQuotaLoadStarted.current = true;
    if (activeTab !== 'settings') void loadQuotas(false);
  }, [activeTab, initialCloudConfigSettled, loadQuotas]);

  // A local dashboard and a settings overview do not need a secure-session
  // read. The user must explicitly ask to inspect the cloud account before
  // macOS Keychain or remote quota snapshots are touched.
  useEffect(() => {
    if (activeTab !== 'settings') {
      quotaCloudLoadMode.current = 'none';
      return;
    }
    if (!initialCloudConfigSettled) return;
    const canReadRemote = cloud.cloudStatusKnown && cloud.cloudStatus.authenticated;
    const nextMode = canReadRemote ? 'remote' : 'local';
    if (quotaCloudLoadMode.current === nextMode) return;
    quotaCloudLoadMode.current = nextMode;
    if (canReadRemote) {
      void Promise.all([
        loadQuotas(true),
        loadQuotaSyncStatus(),
      ]);
    } else {
      void loadQuotas(false);
    }
  }, [
    activeTab,
    cloud.activeCloudConfig.supabase_key,
    cloud.cloudIdentity,
    cloud.cloudStatus.authenticated,
    cloud.cloudStatusKnown,
    initialCloudConfigSettled,
    loadQuotaSyncStatus,
    loadQuotas,
  ]);

  const reads = useRef({ stats, details, entity });
  reads.current = { stats, details, entity };
  /** 退出失败时身份没变，不会触发重读；被退出动作作废的读取要补回来，否则一直停在「加载中」。 */
  const resumeInterruptedReads = useCallback(() => {
    const current = reads.current;
    if (current.stats.statsLoading) void current.stats.loadStats({ notifyOnError: false });
    const { details: list, detailsLoading, detailsLoadingMore, loadDetails } = current.details;
    if (detailsLoadingMore) void loadDetails(list?.nextCursor ?? null, true);
    else if (detailsLoading) void loadDetails();
    if (current.entity.entityLoading) current.entity.setEntityRetryNonce((nonce) => nonce + 1);
  }, []);

  const signOut = useCallback(async () => {
    setBusy((previous) => ({ ...previous, auth: true }));
    invalidateCloudRequests();
    invalidateStatsReads();
    invalidateDetails();
    invalidateEntity();
    invalidateQuotaRequests();
    const reload = (silent: boolean) => Promise.all([
      refreshCloudStatus(silent), loadSettings(silent), loadQuotas(), loadQuotaSyncStatus(),
    ]);
    try {
      const result = await invoke<{
        message: string;
        signedOut?: boolean;
        localSignOutError?: boolean;
        quotaCleanupPending?: boolean;
      }>('supabase_sign_out');
      if (result.localSignOutError || result.signedOut === false) {
        resumeInterruptedReads();
        await reload(true);
        showMessage('error', result.message);
        return;
      }
      showMessage(result.quotaCleanupPending ? 'info' : 'success', result.message);
      resetQuotaBinding();
      resetCloudViews();
      // 本来就在本机口径时查询身份不变，没有别的地方会补读刚清掉的统计；不能等登录状态，它可能读不到。
      if (reads.current.stats.dataScope === 'local') void reads.current.stats.loadStats();
      returnToLocalScope();
      setDetailFilters(EMPTY_DETAIL_FILTERS);
      forgetCloudSetup();
      await reload(false);
    } catch (err) {
      resumeInterruptedReads();
      showMessage('error', t('app.error.signOut', { error: causeText(err) }));
    } finally {
      clearAuthPassword();
      setCloudAuthError('');
      setBusy((previous) => ({ ...previous, auth: false }));
    }
  }, [
    clearAuthPassword, forgetCloudSetup, invalidateCloudRequests, invalidateDetails, invalidateEntity, invalidateQuotaRequests,
    invalidateStatsReads, loadQuotaSyncStatus, loadQuotas, loadSettings, refreshCloudStatus, resetCloudViews, resetQuotaBinding,
    resumeInterruptedReads, returnToLocalScope, setBusy, setCloudAuthError, setDetailFilters, showMessage,
  ]);

  return { signOut };
}
