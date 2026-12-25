import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AppSettings, StatsData } from '../types';
import { useStats, type UseStatsProps } from './useStats';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => Promise.reject(new Error('fixture stats unavailable'))),
}));

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));


/** Builds every `useStats` prop with an inert default so each test only overrides what it exercises. */
function statsPropsFixture(overrides: Partial<UseStatsProps> = {}): UseStatsProps {
  return {
    showMessage: vi.fn(),
    activeCloudConfig: { supabase_url: '', supabase_key: '' },
    cloudStatus: { configured: false, authenticated: false, email: '', userId: '' },
    cloudStatusKnown: false,
    appSettings: {} as AppSettings,
    setCloudSetup: vi.fn(),
    refreshCloudStatus: vi.fn(async () => ({ configured: false, authenticated: false, email: '', userId: '' })),
    loadDbInfo: vi.fn(async () => {}),
    loadQuotaSyncStatus: vi.fn(async () => {}),
    loadSettings: vi.fn(async () => {}),
    activeTab: 'dashboard',
    refreshDetails: vi.fn(async () => {}),
    setDetailFilters: vi.fn(),
    setDetails: vi.fn(),
    setEntitySelection: vi.fn(),
    showTotalTokens: false,
    openSettings: vi.fn(),
    setBusy: vi.fn(),
    currentTimezone: () => 'Asia/Shanghai',
    ...overrides,
  };
}

describe('useStats changeRange（T10.185 评审 P3-1：开始日期不得晚于请求时区的今天）', () => {
  beforeEach(() => {
    vi.mocked(listen).mockReset();
    // changeRange itself never awaits `listen`; this only keeps the hook's own
    // unrelated subscription effects (wallpaper/prices/quota-sync/stats) from
    // crashing on unmount, where they call `.then` on whatever `listen(...)`
    // returned. Matches the other describe blocks below, which set a
    // per-event implementation for the same reason.
    vi.mocked(listen).mockImplementation(async () => () => {});
  });

  it('拒绝晚于当前时区今天的自定义开始日期：清晰提示，范围与状态都不改变', () => {
    const showMessage = vi.fn();
    const { result } = renderHook(() => useStats(statsPropsFixture({ showMessage })));

    act(() => {
      result.current.changeRange('custom', { start: '2099-06-15', end: '2099-06-15' });
    });

    expect(showMessage).toHaveBeenCalledWith('error', expect.stringContaining('晚于当前时区的今天'));
    // Never the vague/misleading cloud-version-incompatible framing.
    expect(showMessage).not.toHaveBeenCalledWith('error', expect.stringContaining('云端版本不兼容'));
    expect(result.current.range).toBe('today');
    expect(result.current.customRange).toBeNull();
  });

  it('允许今天本身作为自定义范围的开始日期', () => {
    const showMessage = vi.fn();
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const { result } = renderHook(() => useStats(statsPropsFixture({ showMessage })));

    act(() => {
      result.current.changeRange('custom', { start: today, end: today });
    });

    expect(showMessage).not.toHaveBeenCalledWith('error', expect.stringContaining('晚于当前时区的今天'));
    expect(result.current.range).toBe('custom');
    expect(result.current.customRange).toEqual({ start: today, end: today });
  });
});

describe('useStats 失败与后台重试', () => {
  type Handler = () => void;
  let handlers: Map<string, Handler>;
  const statsReadCount = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === 'get_cached_stats').length;

  beforeEach(() => {
    handlers = new Map();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockImplementation(async (event, handler) => {
      handlers.set(event, () => handler({} as never));
      return () => { handlers.delete(event); };
    });
    vi.mocked(invoke).mockClear();
  });

  it('扫描失败写进看板的恢复状态；人在概览时页内已有错误与重试，不再弹同一句（评审 I9）', async () => {
    vi.mocked(invoke).mockImplementation(((command: string) => command === 'refresh_scan'
      ? Promise.reject(new Error('permission denied'))
      : Promise.resolve(statsFixture(1_000))) as typeof invoke);
    const showMessage = vi.fn();
    let activeTab: UseStatsProps['activeTab'] = 'dashboard';
    const props = statsPropsFixture({ showMessage });
    const { result, rerender } = renderHook(() => useStats({ ...props, activeTab }));
    await waitFor(() => expect(statsReadCount()).toBe(2));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));

    await act(async () => { await result.current.triggerScan(); });
    expect(result.current.statsError).toBe('扫描失败: Error: permission denied');
    expect(result.current.statsErrorAction).toBe('scan');
    expect(result.current.stats?.summary.inputTokens).toBe(1_000);
    expect(showMessage).not.toHaveBeenCalledWith('error', expect.anything());

    // 在别的页面看不到概览的错误卡，仍然要提示。
    activeTab = 'settings';
    rerender();
    await act(async () => { await result.current.triggerScan(); });
    expect(showMessage).toHaveBeenLastCalledWith('error', '扫描失败: Error: permission denied');
    vi.mocked(invoke).mockImplementation(() => Promise.reject(new Error('fixture stats unavailable')));
  });

  it('首次使用的安静扫描不弹开始与完成提示；点击事件当参数传进来不算安静（评审 P6）', async () => {
    vi.mocked(invoke).mockImplementation(((command: string) => command === 'refresh_scan'
      ? Promise.resolve({ message: '扫描完成' })
      : Promise.resolve(statsFixture(1_000))) as typeof invoke);
    const showMessage = vi.fn();
    const props = statsPropsFixture({ showMessage });
    const { result } = renderHook(() => useStats(props));
    await waitFor(() => expect(statsReadCount()).toBe(2));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));

    await act(async () => { await result.current.triggerScan({ quiet: true }); });
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === 'refresh_scan')).toHaveLength(1);
    expect(showMessage).not.toHaveBeenCalled();
    expect(result.current.refreshCompletedAt).not.toBe('');

    await act(async () => { await result.current.triggerScan({ type: 'click' }); });
    expect(showMessage).toHaveBeenCalledWith('info', expect.any(String), { transient: true });
    expect(showMessage).toHaveBeenCalledWith('success', expect.any(String));
    vi.mocked(invoke).mockImplementation(() => Promise.reject(new Error('fixture stats unavailable')));
  });

  it('后台重试失败只留在恢复状态里；主动重试失败时，不在概览才弹提示（评审 I9）', async () => {
    const showMessage = vi.fn();
    let activeTab: UseStatsProps['activeTab'] = 'dashboard';
    const props = statsPropsFixture({ showMessage });
    const { result, rerender, unmount } = renderHook(() => useStats({ ...props, activeTab }));
    // 人在概览：首读失败由页内错误卡说明，不弹；订阅建立后的补偿读取是后台的，也不弹。
    await waitFor(() => expect(statsReadCount()).toBe(2));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    expect(showMessage).not.toHaveBeenCalled();
    expect(result.current.statsError).not.toBe('');

    for (const background of [
      () => { handlers.get('stats-updated')?.(); },
      () => { window.dispatchEvent(new Event('focus')); },
    ]) {
      const before = statsReadCount();
      act(background);
      await waitFor(() => expect(statsReadCount()).toBe(before + 1));
      await waitFor(() => expect(result.current.statsLoading).toBe(false));
      expect(result.current.statsErrorAction).toBe('load');
    }
    expect(showMessage).not.toHaveBeenCalled();

    // 在概览点「重试加载」又失败：错误卡还在，不再叠一条同样的提示。
    await act(async () => { await result.current.loadStats(); });
    expect(showMessage).not.toHaveBeenCalled();

    // 离开概览后页内看不到这条错误，主动重试失败就要提示。
    activeTab = 'logs';
    rerender();
    await act(async () => { await result.current.loadStats(); });
    expect(showMessage).toHaveBeenCalledExactlyOnceWith('error', result.current.statsError);
    unmount();
  });

  it('要提示的读取被静默重读顶掉时，失败仍然提示一次，之后的静默失败不再提示', async () => {
    const showMessage = vi.fn();
    const props = statsPropsFixture({ showMessage, activeTab: 'behavior' });
    const { result, unmount } = renderHook(() => useStats(props));
    await waitFor(() => expect(result.current.statsErrorAction).toBe('load'));
    showMessage.mockClear();

    // 主动读取还没出结果，紧跟着来一次静默重读：生效的是后一次，但提示不能丢。
    await act(async () => {
      const first = result.current.loadStats();
      const second = result.current.loadStats({ notifyOnError: false });
      await Promise.all([first, second]);
    });
    expect(showMessage).toHaveBeenCalledExactlyOnceWith('error', result.current.statsError);

    // 没有悬着的主动读取时，静默重读失败照旧不提示。
    showMessage.mockClear();
    await act(async () => { await result.current.loadStats({ notifyOnError: false }); });
    expect(showMessage).not.toHaveBeenCalled();
    unmount();
  });

  it('本机报告页自己会画同一次读取失败，人在那里时不弹；会话、额度与本机明细页看不到，仍然弹（评审 I9 延伸）', async () => {
    const showMessage = vi.fn();
    let activeTab: UseStatsProps['activeTab'] = 'reports';
    const props = statsPropsFixture({ showMessage });
    const { result, rerender, unmount } = renderHook(() => useStats({ ...props, activeTab }));
    await waitFor(() => expect(result.current.statsErrorAction).toBe('load'));
    await act(async () => { await result.current.loadStats(); });
    expect(showMessage).not.toHaveBeenCalled();

    for (const tab of ['behavior', 'allowances', 'logs'] as const) {
      showMessage.mockClear();
      activeTab = tab;
      rerender();
      await act(async () => { await result.current.loadStats(); });
      expect(showMessage).toHaveBeenCalledExactlyOnceWith('error', result.current.statsError);
    }

    // 扫描失败只有概览会画，报告页照常提示。
    showMessage.mockClear();
    activeTab = 'reports';
    rerender();
    await act(async () => { await result.current.triggerScan(); });
    expect(showMessage).toHaveBeenLastCalledWith('error', result.current.statsError);
    unmount();
  });

  it('订阅建立失败时在后台补读一次，也不弹提示', async () => {
    vi.mocked(listen).mockImplementation((event) => (event === 'stats-updated'
      ? Promise.reject(new Error('listener denied'))
      : Promise.resolve(() => {})));
    // 首读挂着不回，看到的失败只能来自补读。
    vi.mocked(invoke).mockImplementationOnce(() => new Promise(() => {}));
    const showMessage = vi.fn();
    const props = statsPropsFixture({ showMessage });
    const { result } = renderHook(() => useStats(props));
    await waitFor(() => expect(result.current.statsErrorAction).toBe('load'));
    expect(statsReadCount()).toBe(2);
    expect(showMessage).not.toHaveBeenCalled();
  });

  it('监听一直没建立好时首读照常完成；切换查询和子页不重绑监听，卸载时全部解绑', async () => {
    let settleListen: (() => void) | undefined;
    vi.mocked(listen).mockImplementation((event) => (event === 'stats-updated'
      ? new Promise((resolve) => { settleListen = () => resolve(() => { handlers.delete(event); }); })
      : Promise.resolve().then(() => { handlers.set(event, () => {}); return () => { handlers.delete(event); }; })));
    vi.mocked(invoke).mockImplementation((() => Promise.resolve(statsFixture(1_000))) as typeof invoke);
    const props = statsPropsFixture();
    const { result, rerender, unmount } = renderHook((overrides: Partial<UseStatsProps>) => useStats({ ...props, ...overrides }), { initialProps: {} });
    await waitFor(() => expect(result.current.stats?.summary.inputTokens).toBe(1_000));
    expect(statsReadCount()).toBe(1);

    const subscribed = vi.mocked(listen).mock.calls.length;
    act(() => result.current.changeRange('month'));
    await waitFor(() => expect(statsReadCount()).toBe(2));
    rerender({ activeTab: 'logs' });
    expect(statsReadCount()).toBe(2);
    expect(vi.mocked(listen).mock.calls).toHaveLength(subscribed);

    await act(async () => { settleListen?.(); });
    handlers.set('stats-updated', () => {});
    expect([...handlers.keys()].sort()).toEqual(['quota-sync-updated', 'stats-updated', 'wallpaper-updated']);
    unmount();
    await waitFor(() => expect([...handlers.keys()]).toEqual([]));
    vi.mocked(invoke).mockImplementation(() => Promise.reject(new Error('fixture stats unavailable')));
  });
});

describe('useStats quota-sync-updated', () => {
  beforeEach(() => vi.mocked(listen).mockReset());

  it('同时刷新设置和额度同步状态，并处理设置读取的异步失败', async () => {
    let quotaSyncUpdated: (() => void) | undefined;
    vi.mocked(listen).mockImplementation(async (event, handler) => {
      if (event === 'quota-sync-updated') quotaSyncUpdated = () => handler({} as never);
      return () => {};
    });
    const loadSettings = vi.fn(() => Promise.reject(new Error('settings read failed')));
    const loadQuotaSyncStatus = vi.fn(async () => {});
    const showMessage = vi.fn();
    const setCloudSetup = vi.fn();
    const refreshCloudStatus = vi.fn(async () => ({ configured: false, authenticated: false, email: '', userId: '' }));
    const loadDbInfo = vi.fn(async () => {});
    const refreshDetails = vi.fn(async () => {});
    const setDetailFilters = vi.fn();
    const setDetails = vi.fn();
    const setEntitySelection = vi.fn();
    const openSettings = vi.fn();
    const setBusy = vi.fn();
    const currentTimezone = () => 'Asia/Shanghai';
    const appSettings = {} as AppSettings;

    const { unmount } = renderHook(() => useStats({
      showMessage,
      activeCloudConfig: { supabase_url: '', supabase_key: '' },
      cloudStatus: { configured: false, authenticated: false, email: '', userId: '' },
      cloudStatusKnown: false,
      appSettings,
      setCloudSetup,
      refreshCloudStatus,
      loadDbInfo,
      loadQuotaSyncStatus,
      loadSettings,
      activeTab: 'dashboard',
      refreshDetails,
      setDetailFilters,
      setDetails,
      setEntitySelection,
      showTotalTokens: false,
      openSettings,
      setBusy,
      currentTimezone,
    }));

    await waitFor(() => expect(quotaSyncUpdated).toBeTypeOf('function'));
    await act(async () => {
      quotaSyncUpdated?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(loadSettings).toHaveBeenCalledTimes(1);
    expect(loadQuotaSyncStatus).toHaveBeenCalledTimes(1);
    unmount();
  });
});

describe('useStats stats-updated（T10.159 P2-1）', () => {
  beforeEach(() => vi.mocked(listen).mockReset());

  it('扫描或同步后的统计刷新同时重读数据库信息，待上传记录数不会停在旧值', async () => {
    let statsUpdated: (() => void) | undefined;
    vi.mocked(listen).mockImplementation(async (event, handler) => {
      if (event === 'stats-updated') statsUpdated = () => handler({} as never);
      return () => {};
    });
    const loadDbInfo = vi.fn(async () => {});
    const props: UseStatsProps = {
      showMessage: vi.fn(),
      activeCloudConfig: { supabase_url: '', supabase_key: '' },
      cloudStatus: { configured: false, authenticated: false, email: '', userId: '' },
      cloudStatusKnown: false,
      appSettings: {} as AppSettings,
      setCloudSetup: vi.fn(),
      refreshCloudStatus: vi.fn(async () => ({ configured: false, authenticated: false, email: '', userId: '' })),
      loadDbInfo,
      loadQuotaSyncStatus: vi.fn(async () => {}),
      loadSettings: vi.fn(async () => {}),
      activeTab: 'dashboard',
      refreshDetails: vi.fn(async () => {}),
      setDetailFilters: vi.fn(),
      setDetails: vi.fn(),
      setEntitySelection: vi.fn(),
      showTotalTokens: false,
      openSettings: vi.fn(),
      setBusy: vi.fn(),
      currentTimezone: () => 'Asia/Shanghai',
    };

    const { unmount } = renderHook(() => useStats(props));
    // 订阅建立后的补偿刷新也重读一次，覆盖订阅前错过的事件。
    await waitFor(() => expect(statsUpdated).toBeTypeOf('function'));
    await waitFor(() => expect(loadDbInfo).toHaveBeenCalledTimes(1));

    await act(async () => {
      statsUpdated?.();
      await Promise.resolve();
    });
    expect(loadDbInfo).toHaveBeenCalledTimes(2);
    unmount();
  });
});

function statsFixture(input: number): StatsData {
  return {
    summary: {
      totalTokens: input,
      inputTokens: input,
      outputTokens: 0,
      cachedTokens: 0,
      totalCost: 1,
      totalRequests: 3,
      avgTokensPerReq: Math.round(input / 3),
    },
    tools: { codex: { name: 'codex', input, output: 0, cached: 0, total: input, cost: 1, requests: 3 } },
    models: {},
    trends: [],
    heatmap: {},
    history: [],
  };
}

type StatsRead = { scope?: string; range?: string; deviceFilter?: string; timezone?: string };
const statsReads = () => vi.mocked(invoke).mock.calls
  .filter(([command]) => command === 'get_cached_stats')
  .map(([, args]) => args as StatsRead);

describe('useStats 查询切换（T10.200）', () => {
  beforeEach(() => {
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockImplementation(async () => () => {});
    vi.mocked(invoke).mockClear();
  });

  afterEach(() => {
    vi.mocked(invoke).mockImplementation(() => Promise.reject(new Error('fixture stats unavailable')));
  });

  it('切换口径与设备在同一次渲染里进入加载态：没有“无数据、未加载、无错误”的那一拍', async () => {
    // 本机立即回数；云端请求一直挂着，好看清切换后的每一次渲染。
    vi.mocked(invoke).mockImplementation(((command: string, args?: StatsRead) => {
      if (command !== 'get_cached_stats') return Promise.reject(new Error(command));
      return args?.scope === 'local' ? Promise.resolve(statsFixture(1_000)) : new Promise(() => {});
    }) as typeof invoke);
    const props = statsPropsFixture({
      activeCloudConfig: { supabase_url: 'https://example.supabase.co', supabase_key: 'publishable-key' },
      cloudStatus: { configured: true, authenticated: true, email: 'a@example.test', userId: 'user-a' },
      cloudStatusKnown: true,
    });
    const renders: Array<{ stats: boolean; loading: boolean; error: string; scope: string; device: string }> = [];
    const { result } = renderHook(() => {
      const hook = useStats(props);
      renders.push({ stats: hook.stats !== null, loading: hook.statsLoading, error: hook.statsError, scope: hook.dataScope, device: hook.deviceFilter });
      return hook;
    });
    await waitFor(() => expect(statsReads()).toHaveLength(2));
    await waitFor(() => expect(result.current.stats).not.toBeNull());
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    const blankFrames = () => renders.filter((frame) => !frame.stats && !frame.loading && !frame.error);
    expect(blankFrames()).toEqual([]);

    act(() => result.current.selectCloudScope());
    expect(result.current.dataScope).toBe('cloud');
    expect(result.current.stats).toBeNull();
    expect(result.current.statsLoading).toBe(true);

    act(() => result.current.changeHeaderDevice('studio-pc'));
    expect(result.current.deviceFilter).toBe('studio-pc');
    expect(result.current.statsLoading).toBe(true);

    act(() => result.current.selectLocalScope());
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    expect(renders.some((frame) => frame.scope === 'cloud' && frame.device === 'studio-pc')).toBe(true);
    expect(blankFrames()).toEqual([]);
  });

  it('已在当前口径时再点一次什么都不做：真实错误留着，不清成空帧，也不重发请求', async () => {
    vi.mocked(invoke).mockImplementation((() => Promise.reject(new Error('database is locked'))) as typeof invoke);
    const props = statsPropsFixture({
      activeCloudConfig: { supabase_url: 'https://example.supabase.co', supabase_key: 'publishable-key' },
      cloudStatus: { configured: true, authenticated: true, email: 'a@example.test', userId: 'user-a' },
      cloudStatusKnown: true,
    });
    const { result } = renderHook(() => useStats(props));
    // 首读与订阅建立后的补偿读取都失败以后再点。
    await waitFor(() => expect(statsReads()).toHaveLength(2));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    expect(result.current.statsError).toBe('加载本地数据失败: Error: database is locked');
    expect(result.current.stats).toBeNull();
    const reads = statsReads().length;

    act(() => result.current.selectLocalScope());
    expect(result.current.statsError).toBe('加载本地数据失败: Error: database is locked');
    expect(result.current.statsLoading).toBe(false);

    act(() => result.current.selectCloudScope());
    await waitFor(() => expect(result.current.statsError).toMatch(/^云端服务暂不可用：/));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    const cloudError = result.current.statsError;
    const cloudReads = statsReads().length;
    expect(cloudReads).toBeGreaterThan(reads);

    act(() => result.current.selectCloudScope());
    expect(result.current.statsError).toBe(cloudError);
    expect(result.current.statsLoading).toBe(false);
    expect(statsReads()).toHaveLength(cloudReads);
  });

  it('换了时区后读取失败：不拿旧时区的预设快照冒充“最近可信数据”（T10.185 评审 P3-3）', async () => {
    let timezone = 'Asia/Shanghai';
    let fail = false;
    vi.mocked(invoke).mockImplementation(((command: string) => {
      if (command !== 'get_cached_stats') return Promise.reject(new Error(command));
      return fail ? Promise.reject(new Error('database is locked')) : Promise.resolve(statsFixture(2_000));
    }) as typeof invoke);
    const props = statsPropsFixture({ currentTimezone: () => timezone });
    const { result } = renderHook(() => useStats(props));
    await waitFor(() => expect(statsReads()).toHaveLength(2));
    await waitFor(() => expect(result.current.stats?.summary.inputTokens).toBe(2_000));
    act(() => result.current.changeRange('month'));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    expect(result.current.stats?.summary.inputTokens).toBe(2_000);

    // 同一时区里失败：回落到本月的可信快照（原有行为）。
    fail = true;
    await act(async () => { await result.current.loadStats({ notifyOnError: false }); });
    expect(result.current.statsError).toBe('加载本地数据失败: Error: database is locked');
    expect(result.current.stats?.summary.inputTokens).toBe(2_000);

    // 换到洛杉矶后失败：那份快照是上海的本月，不能再拿来显示。
    timezone = 'America/Los_Angeles';
    await act(async () => { await result.current.loadStats({ notifyOnError: false }); });
    const lastRead = statsReads()[statsReads().length - 1];
    expect(lastRead?.timezone).toBe('America/Los_Angeles');
    expect(result.current.statsError).toBe('加载本地数据失败: Error: database is locked');
    expect(result.current.stats).toBeNull();
  });
});

describe('useStats 云端汇总入口（评审 I2：不跳页，原位说明）', () => {
  beforeEach(() => {
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockImplementation(async () => () => {});
    vi.mocked(invoke).mockImplementation((() => Promise.resolve(statsFixture(1_000))) as typeof invoke);
  });

  const signedOut = { configured: true, authenticated: false, email: '', userId: '' };
  const signedIn = { configured: true, authenticated: true, email: 'a@example.test', userId: 'user-a' };

  it('还没读过登录状态：顺带读一次，期间原位显示「正在读取」，读完未登录就说明原因，不离开当前页', async () => {
    let finish: (status: typeof signedOut) => void = () => {};
    const refreshCloudStatus = vi.fn(() => new Promise<typeof signedOut>((resolve) => { finish = resolve; }));
    const openSettings = vi.fn();
    const showMessage = vi.fn();
    const props = statsPropsFixture({ refreshCloudStatus, openSettings, showMessage });
    const { result } = renderHook(() => useStats(props));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    showMessage.mockClear();

    act(() => result.current.selectCloudScope());
    // 静默读取：失败原因由顶栏说明承接，不另弹提示。
    expect(refreshCloudStatus).toHaveBeenCalledExactlyOnceWith(true);
    expect(result.current.cloudScopeNotice).toBe('checking');
    expect(result.current.dataScope).toBe('local');

    await act(async () => { finish(signedOut); });
    expect(result.current.cloudScopeNotice).toBe('unavailable');
    expect(result.current.dataScope).toBe('local');
    expect(openSettings).not.toHaveBeenCalled();
    expect(showMessage).not.toHaveBeenCalled();

    act(() => result.current.dismissCloudScopeNotice());
    expect(result.current.cloudScopeNotice).toBeNull();
  });

  it('读完已登录：说明收起，直接切到云端汇总', async () => {
    let known = false;
    let status = signedOut;
    const refreshCloudStatus = vi.fn(async () => signedIn);
    const props = statsPropsFixture({
      refreshCloudStatus,
      activeCloudConfig: { supabase_url: 'https://example.supabase.co', supabase_key: 'publishable-key' },
    });
    const { result, rerender } = renderHook(() => useStats({ ...props, cloudStatus: status, cloudStatusKnown: known }));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));

    await act(async () => { result.current.selectCloudScope(); });
    // 登录状态由外层 hook 持有：它进了这一帧之后才切。
    expect(result.current.dataScope).toBe('local');
    known = true;
    status = signedIn;
    rerender();
    await waitFor(() => expect(result.current.dataScope).toBe('cloud'));
    expect(result.current.cloudScopeNotice).toBeNull();
  });

  it('已知未登录：不发请求，原位说明；检查途中改点本地机器，回来的结果作废', async () => {
    const refreshCloudStatus = vi.fn(async () => signedIn);
    const openSettings = vi.fn();
    const known = statsPropsFixture({ refreshCloudStatus, openSettings, cloudStatus: signedOut, cloudStatusKnown: true });
    const first = renderHook(() => useStats(known));
    await waitFor(() => expect(first.result.current.statsLoading).toBe(false));
    act(() => first.result.current.selectCloudScope());
    expect(first.result.current.cloudScopeNotice).toBe('unavailable');
    expect(refreshCloudStatus).not.toHaveBeenCalled();
    expect(openSettings).not.toHaveBeenCalled();
    first.unmount();

    let finish: (status: typeof signedIn) => void = () => {};
    const slow = vi.fn(() => new Promise<typeof signedIn>((resolve) => { finish = resolve; }));
    const pending = statsPropsFixture({ refreshCloudStatus: slow });
    const second = renderHook(() => useStats(pending));
    await waitFor(() => expect(second.result.current.statsLoading).toBe(false));
    act(() => second.result.current.selectCloudScope());
    expect(second.result.current.cloudScopeNotice).toBe('checking');
    act(() => second.result.current.selectLocalScope());
    expect(second.result.current.cloudScopeNotice).toBeNull();
    await act(async () => { finish(signedIn); });
    expect(second.result.current.cloudScopeNotice).toBeNull();
    expect(second.result.current.dataScope).toBe('local');
  });
});
