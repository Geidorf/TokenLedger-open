import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import App from './App';
import { DEFAULT_SETTINGS, type StatsData, type Tab } from './types';

// 只替换界面组件，拿到 App 交给它们的数据与回调；App、各 hook 与它们之间的接线都是真的。
type Props = Record<string, any>;
const view = vi.hoisted(() => ({ current: {} as Record<string, any> }));
const capture = vi.hoisted(() => (name: string) => (props: Record<string, any>) => { view.current[name] = props; return null; });

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('./components/AppHeader', () => ({ AppHeader: capture('header') }));
vi.mock('./components/Sidebar', () => ({ Sidebar: capture('sidebar') }));
vi.mock('./components/Toast', async (original) => ({ ...await original<object>(), ToastRegion: capture('toast') }));
vi.mock('./components/DashboardTab', () => ({ DashboardTab: capture('dashboard'), dashboardQueryIdentity: () => '' }));
vi.mock('./components/SettingsTab', () => ({ default: capture('settings') }));
vi.mock('./components/LogsTable', () => ({ default: capture('logs') }));
vi.mock('./components/EntityDashboardModal', () => ({ default: capture('entity') }));
vi.mock('./features/onboarding/FirstRunGuide', () => ({ FirstRunGuide: () => null }));

const invokeMock = vi.mocked(invoke);
interface Pending { command: string; payload: Props; resolve: (value: unknown) => void; reject: (reason: unknown) => void }

let userId: string;
let answers: Record<string, (payload: Props) => unknown>;
/** 列在这里的命令挂起，由测试放行。 */
let held: Set<string>;
let pending: Pending[];

const stats = (tokens: number, capabilities = {}): StatsData => ({
  summary: { totalTokens: tokens, inputTokens: tokens, outputTokens: 0, cachedTokens: 0, totalCost: 1, totalRequests: 1, avgTokensPerReq: tokens },
  tools: {}, models: {}, trends: [], heatmap: {}, history: [], machines: tokens >= 200 ? ['studio'] : [],
  meta: { generatedAt: '2026-10-01T00:00:00Z', ...capabilities },
} as unknown as StatsData);
const emptyFilters = { tools: [], models: [], machines: [], search: '' };

const commands = () => invokeMock.mock.calls.map(([command]) => command);
const calls = (command: string) => invokeMock.mock.calls.filter(([name]) => name === command);
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
const release = (command: string, value: unknown) => act(async () => {
  for (const item of pending.splice(0)) {
    if (item.command === command) item.resolve(value);
    else pending.push(item);
  }
});
const goTo = async (tab: Tab) => {
  await act(async () => { view.current.sidebar.onTabChange(tab); });
  await settle();
};

beforeEach(() => {
  window.history.replaceState(null, '', '#settings-cloud');
  localStorage.clear();
  view.current = {};
  userId = 'user-a';
  held = new Set();
  pending = [];
  answers = {
    get_cloud_config: () => ({ supabase_url: 'https://example.invalid', supabase_key: 'public-key' }),
    get_cloud_status: () => ({ configured: true, authenticated: Boolean(userId), email: '', userId }),
    get_settings: () => DEFAULT_SETTINGS,
    get_prices: () => ({}),
    get_db_info: () => ({ totalRecords: 3, unsyncedRecords: 0 }),
    get_app_version: () => '1.0.0',
    get_local_quota_providers: () => [],
    get_quota_providers: () => [],
    get_quota_snapshot_sync_status: () => ({ enabled: false, state: 'disabled' }),
    get_cached_stats: ({ scope }) => (scope === 'cloud' ? stats(userId === 'user-a' ? 200 : 300) : stats(100)),
    get_usage_details: () => { throw new Error('details unavailable'); },
    supabase_sign_out: () => { userId = ''; return { message: '已退出登录' }; },
  };
  invokeMock.mockReset();
  invokeMock.mockImplementation((command, payload) => {
    if (held.has(command)) {
      return new Promise((resolve, reject) => { pending.push({ command, payload: payload as Props, resolve, reject }); });
    }
    const answer = answers[command];
    if (!answer) return Promise.reject(new Error(`not mocked: ${command}`));
    return new Promise((resolve) => { resolve(answer((payload ?? {}) as Props)); });
  });
});
afterEach(cleanup);

/** 登录在 user-a，看板在云端口径，正显示云端的 200。 */
async function signedInOnCloudScope() {
  render(<App />);
  await waitFor(() => expect(view.current.settings).toBeDefined());
  await act(async () => { view.current.settings.cloud.onCheckStatus(); });
  await settle();
  expect(view.current.settings.cloud.cloudStatus.userId).toBe('user-a');
  await goTo('dashboard');
  await act(async () => { view.current.header.onCloudScope(); });
  await settle();
  expect(view.current.dashboard.stats.summary.totalTokens).toBe(200);
  await goTo('logs');
  await waitFor(() => expect(view.current.logs).toBeDefined());
  await act(async () => { view.current.logs.onFilterChange('tools', ['codex']); });
  await goTo('settings');
}
const signOut = () => act(async () => { await view.current.settings.cloud.onSignOut(); });

describe('App 云端身份变化与退出登录', () => {
  it('首次额度读取只发一次，且等云端配置读完', async () => {
    window.history.replaceState(null, '', '#');
    held.add('get_cloud_config');
    render(<App />);
    await settle();
    expect(calls('get_local_quota_providers')).toHaveLength(0);
    await release('get_cloud_config', { supabase_url: 'https://example.invalid', supabase_key: 'public-key' });
    await settle();
    expect(calls('get_local_quota_providers')).toHaveLength(1);
    expect(calls('get_quota_providers')).toHaveLength(0);
    expect(calls('get_cloud_status')).toHaveLength(0);
  });

  it('换了账户：在途的旧账户统计作废，清掉旧数据并重新读取', async () => {
    await signedInOnCloudScope();
    held.add('get_cached_stats');
    await goTo('dashboard');
    await act(async () => { view.current.dashboard.onRetryStats(); });
    await goTo('settings');
    expect(pending).toHaveLength(1);

    userId = 'user-b';
    held.delete('get_cached_stats');
    await act(async () => { view.current.settings.cloud.onCheckStatus(); });
    await settle();
    await release('get_cached_stats', stats(999));
    await goTo('dashboard');
    expect(view.current.header.dataScope).toBe('cloud');
    expect(view.current.dashboard.stats.summary.totalTokens).toBe(300);
    expect(view.current.dashboard.statsError).toBe('');
  });

  it('退出成功：在途读取作废，回到本机口径、清空筛选，并重读各项状态', async () => {
    await signedInOnCloudScope();
    held.add('get_cached_stats');
    await goTo('dashboard');
    await act(async () => { view.current.dashboard.onRetryStats(); });
    await goTo('settings');
    held.delete('get_cached_stats');
    const before = invokeMock.mock.calls.length;
    await signOut();
    await settle();
    const after = commands().slice(before);
    await release('get_cached_stats', stats(999));

    expect(after[0]).toBe('supabase_sign_out');
    for (const command of ['get_cloud_status', 'get_settings', 'get_local_quota_providers', 'get_quota_snapshot_sync_status', 'get_cached_stats']) {
      expect(after).toContain(command);
    }
    expect(calls('get_cached_stats').slice(-1)[0][1]).toMatchObject({ scope: 'local', deviceFilter: 'all_cloud' });
    expect(view.current.toast.message).toMatchObject({ type: 'success', text: '已退出登录' });
    expect(view.current.settings.cloud.busy.auth).toBe(false);
    expect(view.current.settings.cloud.setup).toMatchObject({ authenticated: false, capabilityVerified: false, firstSyncCompleted: false });
    await goTo('dashboard');
    expect(view.current.header.dataScope).toBe('local');
    expect(view.current.dashboard.stats.summary.totalTokens).toBe(100);
    await goTo('logs');
    expect(view.current.logs.filters).toMatchObject(emptyFilters);
  });

  it('在本机口径退出成功但登录状态没读到：本机统计照样重读，不留空白', async () => {
    await signedInOnCloudScope();
    await goTo('dashboard');
    await act(async () => { view.current.dashboard.onViewLocal(); });
    await settle();
    expect(view.current.dashboard.stats.summary.totalTokens).toBe(100);
    await goTo('settings');
    answers.get_cloud_status = () => { throw new Error('network offline'); };
    const before = calls('get_cached_stats').length;
    await signOut();
    await settle();
    expect(calls('get_cached_stats').slice(before).map(([, payload]) => (payload as Props).scope)).toEqual(['local']);
    await goTo('dashboard');
    expect(view.current.dashboard.stats?.summary.totalTokens).toBe(100);
  });

  it.each([
    ['后端说本机没退干净', () => ({ message: '钥匙串删除失败', localSignOutError: true }), '钥匙串删除失败', true],
    ['命令抛错', () => { throw new Error('bridge lost'); }, '退出失败: Error: bridge lost', false],
  ] as const)('退出失败（%s）：保留口径、筛选与已有统计，提示原因', async (_name, answer, text, rereads) => {
    await signedInOnCloudScope();
    answers.supabase_sign_out = answer;
    held.add('get_cached_stats');
    await goTo('dashboard');
    await act(async () => { view.current.dashboard.onRetryStats(); });
    await goTo('settings');
    const before = invokeMock.mock.calls.length;
    await signOut();
    await settle();
    // 退出前那次读取已作废，晚到也不落地；补读的那次才写进页面。
    const reads = pending.filter((item) => item.command === 'get_cached_stats');
    expect(reads).toHaveLength(2);
    await act(async () => { reads[1].resolve(stats(200)); });
    await act(async () => { reads[0].resolve(stats(999)); });

    const after = commands().slice(before);
    expect(after.includes('get_cloud_status')).toBe(rereads);
    expect(after.includes('get_settings')).toBe(rereads);
    expect(view.current.toast.message).toMatchObject({ type: 'error', text });
    expect(view.current.settings.cloud.busy.auth).toBe(false);
    expect(view.current.settings.cloud.cloudStatus.userId).toBe('user-a');
    await goTo('dashboard');
    expect(view.current.header.dataScope).toBe('cloud');
    expect(view.current.dashboard.stats.summary.totalTokens).toBe(200);
    await goTo('logs');
    expect(view.current.logs.filters.tools).toEqual(['codex']);
  });
});
