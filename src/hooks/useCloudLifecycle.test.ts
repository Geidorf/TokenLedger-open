import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useCloudLifecycle, type UseCloudLifecycleProps } from './useCloudLifecycle';
import { useStats, type UseStatsProps } from './useStats';
import { useUsageDetails } from './useUsageDetails';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

// 真的 useStats 与 useUsageDetails；云端与额度只用桩，这里只看退出失败后读取怎么收尾。
const noop = vi.fn();
const asyncNoop = vi.fn(async () => {});
const timezone = () => 'Asia/Shanghai';
const config = { supabase_url: '', supabase_key: '' };
const status = { configured: false, authenticated: false, email: '', userId: '' };
const entity = { entityLoading: false, setEntityRetryNonce: vi.fn(), invalidateEntity: noop };
const cloud = {
  activeCloudConfig: config, cloudIdentity: null, cloudStatus: status, cloudStatusKnown: true,
  setCloudConfig: noop, setActiveCloudConfig: noop, invalidateCloudRequests: noop, refreshCloudStatus: vi.fn(async () => status),
  forgetCloudSetup: noop, clearAuthPassword: noop, setCloudAuthError: noop,
} as unknown as UseCloudLifecycleProps['cloud'];
const quota = {
  loadQuotas: vi.fn(async () => true), loadQuotaSyncStatus: asyncNoop, invalidateQuotaRequests: noop, resetQuotaBinding: noop,
} as unknown as UseCloudLifecycleProps['quota'];
const statsProps = {
  showMessage: noop, activeCloudConfig: config, cloudStatus: status, cloudStatusKnown: true, appSettings: {}, setCloudSetup: noop,
  refreshCloudStatus: vi.fn(), loadDbInfo: asyncNoop, loadQuotaSyncStatus: asyncNoop, loadSettings: asyncNoop, activeTab: 'dashboard',
  loadDetails: asyncNoop, setDetailFilters: noop, setDetails: noop, setEntitySelection: noop, showTotalTokens: false,
  changeTab: noop, openSettings: noop, setBusy: noop, currentTimezone: timezone,
} as unknown as UseStatsProps;

function useHarness() {
  const stats = useStats(statsProps);
  const details = useUsageDetails({
    dataScope: 'local', range: 'today', deviceFilter: 'all_cloud', stats: stats.stats, statsError: stats.statsError, currentTimezone: timezone,
  });
  const { signOut } = useCloudLifecycle({
    activeTab: 'dashboard', cloud, quota, stats, details, entity, resetCloudViews: noop,
    loadSettings: vi.fn(async () => true), loadPrices: asyncNoop, loadDbInfo: asyncNoop, showMessage: noop, setBusy: noop,
  });
  return { stats, details, signOut };
}

describe('useCloudLifecycle 退出失败', () => {
  let answerReads = false;
  let signOutResult: () => Promise<unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    answerReads = false;
    vi.mocked(invoke).mockImplementation(((command: string) => {
      if (command === 'get_cloud_config') return Promise.resolve(config);
      if (command === 'supabase_sign_out') return signOutResult();
      // 第一批读取一直没回来；补读时后端已恢复，用失败收尾就够看出加载是否结束。
      return answerReads ? Promise.reject(new Error('unavailable')) : new Promise(() => {});
    }) as typeof invoke);
  });

  it.each([
    ['命令报错', () => Promise.reject(new Error('offline'))],
    ['后端说没退成', () => Promise.resolve({ message: '本机会话没有清掉', localSignOutError: true })],
  ])('%s：被作废的统计与明细读取会补上，不会一直停在加载中', async (_name, outcome) => {
    signOutResult = outcome;
    const { result } = renderHook(useHarness);
    act(() => { void result.current.details.loadDetails(); });
    await waitFor(() => expect(result.current.stats.statsLoading).toBe(true));
    expect(result.current.details.detailsLoading).toBe(true);

    answerReads = true;
    await act(async () => { await result.current.signOut(); });
    await waitFor(() => expect(result.current.stats.statsLoading).toBe(false));
    await waitFor(() => expect(result.current.details.detailsLoading).toBe(false));
  });

  it('没有在途读取时，退出失败不重读', async () => {
    signOutResult = () => Promise.reject(new Error('offline'));
    answerReads = true;
    const { result } = renderHook(useHarness);
    await waitFor(() => expect(result.current.stats.statsLoading).toBe(false));
    const reads = () => vi.mocked(invoke).mock.calls.filter(([command]) => /stats|details/.test(command)).length;
    const before = reads();
    await act(async () => { await result.current.signOut(); });
    expect(reads()).toBe(before);
    expect(entity.setEntityRetryNonce).not.toHaveBeenCalled();
  });
});
