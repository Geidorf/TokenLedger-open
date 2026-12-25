import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetUpdateCheckForTest } from '../hooks/useUpdateCheck';
import type { UpdateCheckStatus } from '../types/updateCheck';
import { dismissedUpdateStore, parseUpdateCheckStatus, shouldShowUpdateNotice } from '../utils/updateCheck';
import { UpdateCheckRow } from './settings/UpdateCheckRow';
import { UpdateNotice } from './UpdateNotice';
import { AppHeader } from './AppHeader';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const URL = 'https://github.com/Geidorf/TokenLedger-open/releases/tag/v2.1.0-rc.1';
const AVAILABLE: UpdateCheckStatus = {
  enabled: true,
  currentVersion: '2.0.0',
  latestVersion: '2.1.0-rc.1',
  latestIsPrerelease: true,
  updateAvailable: true,
  releaseUrl: URL,
  lastCheckedAt: '2026-12-24T02:00:00+00:00',
  lastSucceededAt: '2026-12-24T02:00:00+00:00',
};
const CURRENT: UpdateCheckStatus = {
  ...AVAILABLE, latestVersion: '2.0.0', latestIsPrerelease: false, updateAvailable: false, releaseUrl: null,
};

/** 按命令名回包；`set_update_check_enabled` 回改过开关的状态。 */
function respond(status: UpdateCheckStatus, extra: Record<string, unknown> = {}) {
  let current = status;
  vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
    if (command in extra) {
      const value = extra[command];
      if (value instanceof Error) throw value;
      return value as never;
    }
    if (command === 'set_update_check_enabled') {
      current = { ...current, enabled: (args as { enabled: boolean }).enabled };
    }
    return current as never;
  });
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  dismissedUpdateStore.clear();
  act(() => resetUpdateCheckForTest());
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('UpdateNotice', () => {
  it('有新版本时显示一枚胶囊，点开用系统浏览器打开发布页', async () => {
    respond(AVAILABLE);
    render(<UpdateNotice />);
    const link = await screen.findByRole('link', { name: '新版本 2.1.0-rc.1（预发布）' });
    expect(link).toHaveAttribute('href', URL);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(link);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('open_update_release_page'));
    // 这个组件自己不触发联网检查：只读状态。
    expect(vi.mocked(invoke).mock.calls.map(([command]) => command)).not.toContain('check_app_update_now');
  });

  it('后端打不开浏览器时退回让窗口打开同一个地址', async () => {
    respond(AVAILABLE, { open_update_release_page: new Error('no browser') });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<UpdateNotice />);
    fireEvent.click(await screen.findByRole('link', { name: /新版本/ }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(URL, '_blank', 'noopener,noreferrer'));
  });

  it('没有新版本、开关关着或读不到状态时什么都不画', async () => {
    for (const status of [CURRENT, { ...AVAILABLE, enabled: false }, { message: 'mock' }]) {
      act(() => resetUpdateCheckForTest());
      vi.mocked(invoke).mockReset();
      vi.mocked(invoke).mockResolvedValue(status as never);
      const { container, unmount } = render(<UpdateNotice />);
      await waitFor(() => expect(invoke).toHaveBeenCalledWith('get_update_check_status', undefined));
      await act(async () => { await Promise.resolve(); });
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
    vi.mocked(invoke).mockReset();
    act(() => resetUpdateCheckForTest());
    vi.mocked(invoke).mockImplementation(() => { throw new TypeError('no ipc'); });
    const { container } = render(<UpdateNotice />);
    await act(async () => { await Promise.resolve(); });
    expect(container).toBeEmptyDOMElement();
  });

  it('「这个版本不再提醒」只对这个版本生效，在设置里可以收回', async () => {
    respond(AVAILABLE);
    render(<><UpdateNotice /><UpdateCheckRow /></>);
    fireEvent.click(await screen.findByRole('button', { name: '2.1.0-rc.1 这个版本不再提醒' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(dismissedUpdateStore.getSnapshot()).toBe('2.1.0-rc.1');
    // 出了更新的版本就重新提醒。
    expect(shouldShowUpdateNotice({ ...AVAILABLE, latestVersion: '2.1.0' }, '2.1.0-rc.1')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '恢复提醒 2.1.0-rc.1' }));
    expect(await screen.findByRole('link', { name: '新版本 2.1.0-rc.1（预发布）' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /恢复提醒/ })).not.toBeInTheDocument();
  });
});

describe('UpdateCheckRow', () => {
  it('写明当前版本与新版本，关掉开关后不再提供立即检查，顶栏提示一起消失', async () => {
    respond(AVAILABLE);
    render(<><UpdateNotice /><UpdateCheckRow /></>);
    expect(await screen.findByText(/当前 2\.0\.0 · 有新版本 2\.1\.0-rc\.1（预发布） · 上次检查/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '查看发布页' })).toHaveAttribute('href', URL);

    fireEvent.click(screen.getByRole('button', { name: '立即检查' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('check_app_update_now', undefined));

    fireEvent.click(screen.getByRole('switch', { name: '检查新版本' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_update_check_enabled', { enabled: false }));
    expect(await screen.findByText('当前 2.0.0 · 没有开启检查')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '立即检查' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /新版本/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '查看发布页' })).not.toBeInTheDocument();
  });

  it('没有新版本或还没查过时各有一句说明', async () => {
    respond(CURRENT);
    const { unmount } = render(<UpdateCheckRow />);
    expect(await screen.findByText(/当前 2\.0\.0 · 没有更新的版本 · 上次检查/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '查看发布页' })).not.toBeInTheDocument();
    unmount();
    act(() => resetUpdateCheckForTest());
    respond({ ...CURRENT, latestVersion: null, lastCheckedAt: null, lastSucceededAt: null });
    const pending = render(<UpdateCheckRow />);
    expect(await screen.findByText('当前 2.0.0 · 启动后稍等片刻会检查一次')).toBeInTheDocument();
    pending.unmount();
    // 试过但没读到发布列表（超时、被限流）：不说「没有更新的版本」。
    act(() => resetUpdateCheckForTest());
    respond({ ...CURRENT, latestVersion: null, lastSucceededAt: null });
    render(<UpdateCheckRow />);
    expect(await screen.findByText('当前 2.0.0 · 还没查到最新版本，可以点「立即检查」再试')).toBeInTheDocument();
    expect(screen.queryByText(/没有更新的版本/)).not.toBeInTheDocument();
  });
});

describe('parseUpdateCheckStatus', () => {
  it('形状不对返回 null；地址不在仓库发布页之下时丢掉地址，提示也就不出现', () => {
    expect(parseUpdateCheckStatus(null)).toBeNull();
    expect(parseUpdateCheckStatus({ ...AVAILABLE, enabled: 'yes' })).toBeNull();
    expect(parseUpdateCheckStatus(AVAILABLE)).toEqual(AVAILABLE);
    for (const releaseUrl of [
      'https://evil.example/Geidorf/TokenLedger-open/releases',
      'https://github.com/Geidorf/TokenLedger-open-evil/releases',
      'javascript:alert(1)',
    ]) {
      const parsed = parseUpdateCheckStatus({ ...AVAILABLE, releaseUrl });
      expect(parsed?.releaseUrl).toBeNull();
      expect(shouldShowUpdateNotice(parsed, null)).toBe(false);
    }
  });
});

describe('顶栏里的新版本提示', () => {
  const header = (
    <AppHeader
      activeTab="dashboard"
      dataScope="local"
      cloudStatus={{ configured: false, authenticated: false, email: '', userId: '' }}
      onScopeChange={() => {}}
      onCloudScope={() => {}}
      themeMode="auto"
      onThemeChange={() => {}}
      dataStatus={{ loading: false, stale: false, lastRefreshedAt: null, unsyncedRecords: 0, cloudCapabilityVerified: false, cloudFirstSyncCompleted: false }}
    />
  );

  it('排在数据范围与主题那组控件之前；收纳按钮带标记并在名称里说明，点「不再提醒」后两处一起消失', async () => {
    respond(AVAILABLE);
    render(header);
    const link = await screen.findByRole('link', { name: '新版本 2.1.0-rc.1（预发布）' });
    const controls = document.getElementById('header-controls')!;
    expect(link.closest('.header-controls-shell')).toBe(controls.parentElement);
    expect(link.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const toggle = document.querySelector('.header-view-toggle')!;
    expect(toggle).toHaveAttribute('data-update-available');
    expect(toggle).toHaveAccessibleName('数据范围与主题（当前：本地机器），有新版本');

    fireEvent.click(screen.getByRole('button', { name: '2.1.0-rc.1 这个版本不再提醒' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /新版本/ })).not.toBeInTheDocument());
    expect(toggle).not.toHaveAttribute('data-update-available');
    expect(toggle).toHaveAccessibleName('数据范围与主题（当前：本地机器）');
  });

  it('没有新版本时顶栏不多出任何东西', async () => {
    respond(CURRENT);
    render(header);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('get_update_check_status', undefined));
    expect(document.querySelector('.update-notice')).toBeNull();
    expect(document.querySelector('.header-view-toggle')).not.toHaveAttribute('data-update-available');
  });
});
