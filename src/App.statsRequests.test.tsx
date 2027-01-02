import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { LiveWallpaperView } from './components/LiveWallpaperView';
import WidgetView from './components/WidgetView';
import { useCloud } from './hooks/useCloud';
import { usePeriodReport } from './hooks/usePeriodReport';
import { useStats, type UseStatsProps } from './hooks/useStats';
import { DEFAULT_SETTINGS, type AppSettings, type StatsQueryContext } from './types';
import { reportPeriod } from './utils/periodReport';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const invokeMock = vi.mocked(invoke);
const hostTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const plainFields = { machines: [], tools: [], models: [], search: null, tokenMode: 'effective' };

let settings: AppSettings;
/** 响应里回显的查询；undefined 表示不带回显。 */
let echo: ((payload: Record<string, unknown>) => Partial<StatsQueryContext>) | undefined;

const statsPayloads = () => invokeMock.mock.calls
  .filter(([command]) => command === 'get_cached_stats')
  .map(([, payload]) => payload as Record<string, unknown>);

const lastPayload = () => statsPayloads().slice(-1)[0];

function answer(payload: Record<string, unknown>) {
  return {
    summary: { totalTokens: 42, inputTokens: 40, outputTokens: 2, cachedTokens: 0, totalCost: 1, totalRequests: 1, avgTokensPerReq: 42 },
    tools: {}, models: {}, trends: [], heatmap: {}, history: [],
    ...(echo ? { meta: { generatedAt: '2026-10-21T00:00:00Z', timezone: payload.timezone, query: echo(payload) } } : {}),
  };
}

const echoSame = ({ range, timezone, machines, tools, models, search, tokenMode, start, end, byDayStart }: Record<string, unknown>) => ({
  range, timezone, machines, tools, models, search, tokenMode, ...(start ? { start, end } : {}), ...(byDayStart ? { byDayStart } : {}),
}) as Partial<StatsQueryContext>;
const echoOther = (payload: Record<string, unknown>) => ({ ...echoSame(payload), timezone: 'Pacific/Chatham' });

const cloudStatus = { configured: true, authenticated: true, email: '', userId: 'user-a' };
const noop = async () => {};
const statsProps = {
  showMessage: vi.fn(), activeCloudConfig: { supabase_url: 'https://example.invalid', supabase_key: '' },
  cloudStatus, cloudStatusKnown: true, appSettings: DEFAULT_SETTINGS, setCloudSetup: vi.fn(),
  refreshCloudStatus: async () => cloudStatus, loadDbInfo: noop, loadQuotaSyncStatus: noop, loadSettings: noop,
  activeTab: 'dashboard', refreshDetails: noop, setDetailFilters: vi.fn(), setDetails: vi.fn(), setEntitySelection: vi.fn(),
  showTotalTokens: false, changeTab: vi.fn(), openSettings: vi.fn(), setBusy: vi.fn(), currentTimezone: () => 'Asia/Shanghai',
} as UseStatsProps;

const renderStats = () => renderHook(() => useStats(statsProps));
const renderReport = () => {
  const period = reportPeriod('week', -1, '2026-10-21');
  return renderHook(() => usePeriodReport({ scope: 'local', period, timezone: 'Asia/Shanghai', active: true }));
};
const verifyCloud = async () => {
  const showMessage = vi.fn();
  const { result } = renderHook(() => useCloud({ showMessage, onClearCloudScopedState: vi.fn(), currentTimezone: () => 'Asia/Shanghai' }));
  await act(async () => { await result.current.refreshCloudStatus(); });
  await act(async () => { await result.current.verifyCloudCapability(); });
};

beforeEach(() => {
  settings = DEFAULT_SETTINGS;
  echo = echoSame;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command, payload) => {
    if (command === 'get_cached_stats') return answer(payload as Record<string, unknown>);
    if (command === 'get_settings') return settings;
    if (command === 'get_cloud_status') return cloudStatus;
    if (command === 'get_local_quota_providers') return [];
    throw new Error(`optional data unavailable: ${command}`);
  });
});
afterEach(cleanup);

describe('get_cached_stats 五个调用方的请求', () => {
  it('看板：预设范围与自定义范围，云端按所选设备', async () => {
    const { result } = renderStats();
    await waitFor(() => expect(result.current.stats).not.toBeNull());
    const common = { ...plainFields, timezone: 'Asia/Shanghai' };
    expect(statsPayloads()[0]).toEqual({ ...common, scope: 'local', range: 'today', deviceFilter: 'all_cloud' });

    act(() => result.current.selectCloudScope());
    act(() => result.current.changeHeaderDevice('studio'));
    await waitFor(() => expect(lastPayload()).toEqual({
      ...common, scope: 'cloud', range: 'today', deviceFilter: 'studio', machines: ['studio'],
    }));
    act(() => result.current.changeRange('custom', { start: '2026-10-01', end: '2026-10-07' }));
    await waitFor(() => expect(lastPayload()).toEqual({
      ...common, scope: 'cloud', range: 'custom', start: '2026-10-01', end: '2026-10-07', deviceFilter: 'studio', machines: ['studio'],
    }));
  });

  it('看板：按起始时刻分的一天随请求送出，回显对得上', async () => {
    const { result } = renderStats();
    await waitFor(() => expect(result.current.stats).not.toBeNull());
    const day = { start: '2026-10-19', end: '2026-10-19', byDayStart: true as const };
    act(() => result.current.changeRange('custom', day));
    await waitFor(() => expect(lastPayload()).toMatchObject({ scope: 'local', range: 'custom', ...day }));
    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    expect(result.current.statsError).toBe('');
    expect(result.current.stats?.meta?.query).toMatchObject(day);
  });

  it('周期报告：本期与上一期各读一段', async () => {
    renderReport();
    await waitFor(() => expect(statsPayloads()).toHaveLength(2));
    const common = { ...plainFields, scope: 'local', range: 'custom', timezone: 'Asia/Shanghai', deviceFilter: 'all_cloud' };
    expect(statsPayloads()).toEqual([
      { ...common, start: '2026-10-12', end: '2026-10-18' },
      { ...common, start: '2026-10-05', end: '2026-10-11' },
    ]);
  });

  it('云端能力验证', async () => {
    await verifyCloud();
    expect(statsPayloads()).toEqual([{ ...plainFields, scope: 'cloud', range: 'today', timezone: 'Asia/Shanghai', deviceFilter: 'all_cloud' }]);
  });

  it('桌面挂件', async () => {
    render(<WidgetView mode="popover" />);
    await waitFor(() => expect(statsPayloads()).toHaveLength(1));
    expect(statsPayloads()[0]).toEqual({ ...plainFields, scope: 'local', range: 'today', timezone: hostTimezone, deviceFilter: 'all_cloud' });
  });

  it('动态桌面：云端按设置里的设备', async () => {
    settings = { ...DEFAULT_SETTINGS, wallpaper_use_cloud: true, wallpaper_device_filter: 'studio' };
    render(<LiveWallpaperView />);
    await waitFor(() => expect(statsPayloads().length).toBeGreaterThan(0));
    expect(statsPayloads()[0]).toEqual({ ...plainFields, scope: 'cloud', range: 'today', timezone: hostTimezone, deviceFilter: 'studio', machines: ['studio'] });
  });
});

describe('get_cached_stats 五个调用方对回显的要求', () => {
  const accepted = {
    dashboard: async () => {
      const { result } = renderStats();
      await waitFor(() => expect(result.current.statsLoading).toBe(false));
      return result.current.stats !== null;
    },
    report: async () => {
      const { result } = renderReport();
      await waitFor(() => expect(result.current.loading).toBe(false));
      return result.current.data !== null;
    },
    widget: async () => {
      const view = render(<WidgetView mode="popover" />);
      await waitFor(() => expect(statsPayloads()).toHaveLength(1));
      await act(async () => {});
      return view.queryAllByText(/^42 有效 Token/).length > 0;
    },
    wallpaper: async () => {
      const view = render(<LiveWallpaperView />);
      await act(async () => {});
      return view.queryAllByText('42').length > 0;
    },
  };

  it.each([
    ['dashboard', true, false], ['report', true, false], ['widget', true, true], ['wallpaper', false, false],
  ] as const)('%s：不带回显时接受=%s，回显对不上时接受=%s', async (caller, withoutEcho, withOtherEcho) => {
    echo = echoSame;
    expect(await accepted[caller]()).toBe(true);
    cleanup();
    invokeMock.mockClear();
    echo = undefined;
    expect(await accepted[caller]()).toBe(withoutEcho);
    cleanup();
    invokeMock.mockClear();
    echo = echoOther;
    expect(await accepted[caller]()).toBe(withOtherEcho);
  });
});
