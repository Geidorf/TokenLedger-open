import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsChanges } from '../types';
import { useSettings } from './useSettings';
import { expectInlineSaveFeedback, takeInlineSaveFeedback } from '../utils/settingsSaveFeedback';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const invokeMock = invoke as unknown as Mock;

function renderSettings(confirm = vi.fn(async () => true)) {
  const props = {
    showMessage: vi.fn(),
    confirm,
    loadQuotas: vi.fn(async () => {}),
    loadQuotaSyncStatus: vi.fn(async () => {}),
    cloudStatus: { configured: false, authenticated: false, email: '', userId: '' },
    cloudSetup: { capabilityVerified: false, firstSyncCompleted: false },
    openSettings: vi.fn(),
    setBusy: vi.fn(),
  };
  return { ...renderHook(() => useSettings(props)), props };
}

describe('useSettings 设置回读结果（T10.311c）', () => {
  it('成功返回 true，失败返回 false 且 silent 模式不发通用错误提示', async () => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({});
    const { result, props } = renderSettings();

    await act(async () => { expect(await result.current.loadSettings(true)).toBe(true); });
    invokeMock.mockRejectedValueOnce(new Error('settings read failed'));
    await act(async () => { expect(await result.current.loadSettings(true)).toBe(false); });

    expect(props.showMessage).not.toHaveBeenCalled();
  });
});

describe('useSettings 系统登录自启', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('专用 setter 成功时更新 busy、应用完整设置，并阻止快速重复操作', async () => {
    const saved = { ...DEFAULT_SETTINGS, autostart_enabled: true, start_minimized: true };
    invokeMock.mockResolvedValue(saved);
    const { result, props, unmount } = renderSettings();

    await act(async () => {
      const first = result.current.updateSetting('autostart_enabled', true);
      const second = result.current.updateSetting('autostart_enabled', true);
      await Promise.all([first, second]);
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('set_autostart_enabled', { enabled: true });
      expect(result.current.appSettings.start_minimized).toBe(true);
      expect(props.showMessage).toHaveBeenCalledWith('success', '已开启系统登录自启');
    });
    expect(invokeMock.mock.calls.filter(([command]) => command === 'set_autostart_enabled')).toHaveLength(1);
    expect(invokeMock.mock.calls.some(([command]) => command === 'save_settings')).toBe(false);

    const busyValues = props.setBusy.mock.calls.map(([update]) => update({ settings: false }).settings);
    expect(busyValues).toEqual([true, false]);
    unmount();
  });

  it('专用 setter 失败时显示明确错误、重读设置，并保留未落盘的扫描间隔草稿', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'set_autostart_enabled') throw new Error('access denied');
      if (command === 'get_settings') {
        return { ...DEFAULT_SETTINGS, scan_interval_secs: 900, start_minimized: true };
      }
      throw new Error(`unexpected command: ${command}`);
    });
    const { result, props, unmount } = renderSettings();

    await act(async () => {
      result.current.updateSettingDebounced('scan_interval_secs', 60);
      await result.current.updateSetting('autostart_enabled', true);
    });

    await waitFor(() => {
      expect(props.showMessage).toHaveBeenCalledWith(
        'error',
        '保存系统登录自启失败: Error: access denied',
      );
      expect(invokeMock).toHaveBeenCalledWith('get_settings');
    });
    expect(result.current.appSettings.scan_interval_secs).toBe(60);
    expect(result.current.appSettings.start_minimized).toBe(true);
    expect(invokeMock.mock.calls.some(([command]) => command === 'save_settings')).toBe(false);
    unmount();
  });

  it('普通设置继续走 save_settings，不调用自启专用命令', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_settings') return DEFAULT_SETTINGS;
      return {
        message: '设置已保存',
        settings: { ...DEFAULT_SETTINGS, start_minimized: true },
      };
    });
    const { result, unmount } = renderSettings();

    await act(async () => {
      await result.current.updateSetting('start_minimized', true);
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('save_settings', { changes: { start_minimized: true } });
    });
    expect(invokeMock.mock.calls.some(([command]) => command === 'set_autostart_enabled')).toBe(false);
    unmount();
  });
});

describe('保存成功的回应只说一次（评审 I11）', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    takeInlineSaveFeedback();
  });

  function saving(result: Record<string, unknown>) {
    invokeMock.mockImplementation(async (command: string) => (
      command === 'get_settings' ? DEFAULT_SETTINGS : { message: '设置已保存', settings: DEFAULT_SETTINGS, ...result }
    ));
  }

  it('设置行登记了原位回应：成功不再弹全局提示', async () => {
    saving({});
    const { result, props, unmount } = renderSettings();
    expectInlineSaveFeedback();
    await act(async () => { expect(await result.current.updateSetting('start_minimized', true)).toBe(true); });
    expect(props.showMessage).not.toHaveBeenCalled();
    unmount();
  });

  it('没有登记的调用方（设置页之外）照旧弹「设置已保存」', async () => {
    saving({});
    const { result, props, unmount } = renderSettings();
    await act(async () => { await result.current.updateSetting('routing_publish_enabled', true); });
    expect(props.showMessage).toHaveBeenCalledExactlyOnceWith('success', '设置已保存');
    unmount();
  });

  it('壁纸没应用上这类需要多说一句的结果，登记了也照样提示', async () => {
    saving({ wallpaperWarning: '壁纸设置已保存，但应用失败：权限不足' });
    const { result, props, unmount } = renderSettings();
    expectInlineSaveFeedback();
    await act(async () => { await result.current.updateSetting('wallpaper_desktop_enabled', true); });
    expect(props.showMessage).toHaveBeenCalledExactlyOnceWith('warning', '壁纸设置已保存，但应用失败：权限不足');
    unmount();
  });

  it('保存失败返回 false 并保留错误提示，设置行据此给出重试', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_settings') return DEFAULT_SETTINGS;
      throw new Error('disk full');
    });
    const { result, props, unmount } = renderSettings();
    expectInlineSaveFeedback();
    await act(async () => { expect(await result.current.updateSetting('start_minimized', true)).toBe(false); });
    expect(props.showMessage).toHaveBeenCalledWith('error', '保存设置失败: Error: disk full');
    unmount();
  });
});

describe('设置页保存与别处改动交错', () => {
  interface Held { resolve: () => void; reject: (reason: unknown) => void }
  const scan = 'scan_interval_secs' as const;
  let handlers: Record<string, () => void>;
  let backend: AppSettings;
  let saved: SettingsChanges[];
  /** 列进来的命令由测试逐个放行；读取的内容是发出那一刻的设置，保存则在发出时已经写好。 */
  let hold: Set<string>;
  let held: Record<string, Held[]>;

  beforeEach(async () => {
    vi.useFakeTimers();
    handlers = {};
    backend = { ...DEFAULT_SETTINGS, [scan]: 300, desktop_widget_enabled: false, start_minimized: false };
    saved = [];
    hold = new Set();
    held = { get_settings: [], save_settings: [], set_autostart_enabled: [] };
    const { listen } = await import('@tauri-apps/api/event');
    (listen as unknown as Mock).mockImplementation(async (event: string, handler: () => void) => {
      handlers[event] = handler;
      return () => {};
    });
    invokeMock.mockReset();
    // 与真实后端一样：保存只把收到的字段叠到自己那份设置上。
    invokeMock.mockImplementation((command: string, args?: { changes?: SettingsChanges; enabled?: boolean }) => {
      let value: unknown;
      if (command === 'save_settings') {
        saved.push(args!.changes!);
        backend = { ...backend, ...args!.changes };
        value = { message: '设置已保存', settings: backend };
      } else if (command === 'set_autostart_enabled') {
        backend = { ...backend, autostart_enabled: args!.enabled! };
        value = backend;
      } else if (command === 'get_settings') value = backend;
      if (!hold.has(command)) return Promise.resolve(value);
      return new Promise((resolve, reject) => { held[command].push({ resolve: () => resolve(value), reject }); });
    });
  });
  afterEach(async () => {
    vi.useRealTimers();
    const { listen } = await import('@tauri-apps/api/event');
    (listen as unknown as Mock).mockImplementation(async () => () => {});
  });

  async function start() {
    const view = renderSettings();
    await act(async () => { await view.result.current.loadSettings(true); });
    return view;
  }
  const trayTurnsWidgetOn = async () => {
    backend = { ...backend, desktop_widget_enabled: true };
    await act(async () => { handlers['settings-updated'](); });
  };
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const release = (command: string, index: number) => act(async () => { held[command][index].resolve(); });
  const errors = (showMessage: Mock) => showMessage.mock.calls.filter(([type]) => type === 'error').map(([, text]) => String(text));
  const isBusy = (setBusy: Mock) => setBusy.mock.calls
    .reduce((busy, [update]) => update(busy), { settings: false }).settings;

  it('托盘改动前发出的读取先返回、之后的读取还没回来：滑块保存不会关掉小组件', async () => {
    const { result } = await start();
    hold.add('get_settings');
    act(() => { void result.current.loadSettings(true); });
    await trayTurnsWidgetOn();
    act(() => result.current.updateSettingDebounced(scan, 60));
    await release('get_settings', 0);
    expect(result.current.appSettings.desktop_widget_enabled).toBe(false);
    await wait(600);

    expect(saved).toEqual([{ [scan]: 60 }]);
    expect(backend).toMatchObject({ [scan]: 60, desktop_widget_enabled: true });
    await release('get_settings', 1);
    expect(result.current.appSettings).toMatchObject({ [scan]: 60, desktop_widget_enabled: true });
  });

  it('读取失败或一直不返回都不耽误保存', async () => {
    const { result, props } = await start();
    hold.add('get_settings');
    await trayTurnsWidgetOn();
    act(() => result.current.updateSettingDebounced(scan, 60));
    await wait(600);
    expect(saved).toEqual([{ [scan]: 60 }]);
    expect(isBusy(props.setBusy)).toBe(false);
    await act(async () => { held.get_settings[0].reject(new Error('locked')); });
    expect(errors(props.showMessage)).toEqual([]);
    expect(result.current.appSettings[scan]).toBe(60);
  });

  it('滑块等待期间外部更新不让它跳回；开关立即带走滑块的改动，离开设置页也立即提交', async () => {
    const { result } = await start();
    act(() => result.current.updateSettingDebounced(scan, 60));
    await trayTurnsWidgetOn();
    expect(result.current.appSettings).toMatchObject({ [scan]: 60, desktop_widget_enabled: true });
    await act(async () => { await result.current.updateSetting('start_minimized', true); });
    act(() => result.current.updateSettingDebounced(scan, 90));
    await act(async () => { result.current.flushSettings(); });
    await act(async () => { result.current.flushSettings(); });
    await wait(5000);
    expect(saved).toEqual([{ [scan]: 60, start_minimized: true }, { [scan]: 90 }]);
  });

  it('旧读取晚于新读取返回：丢掉旧的', async () => {
    const { result } = await start();
    hold.add('get_settings');
    act(() => { void result.current.loadSettings(true); });
    await trayTurnsWidgetOn();
    await release('get_settings', 1);
    await release('get_settings', 0);
    expect(result.current.appSettings.desktop_widget_enabled).toBe(true);
  });

  it('保存前或保存途中发出的旧读取晚到：界面不跳回', async () => {
    const { result } = await start();
    hold = new Set(['get_settings', 'save_settings']);
    act(() => { void result.current.loadSettings(true); });
    act(() => { void result.current.updateSetting(scan, 60); });
    await wait(0);
    await trayTurnsWidgetOn();
    await release('save_settings', 0);
    expect(held.get_settings).toHaveLength(3);
    await release('get_settings', 0);
    expect(result.current.appSettings[scan]).toBe(60);
    await release('get_settings', 2);
    expect(result.current.appSettings).toMatchObject({ [scan]: 60, desktop_widget_enabled: true });
  });

  it('连续两次保存依次提交，第二次没完成前控件保持停用', async () => {
    const { result, props } = await start();
    hold.add('save_settings');
    act(() => { void result.current.updateSetting('start_minimized', true); });
    await wait(0);
    act(() => { void result.current.updateSetting(scan, 60); });
    await wait(0);
    expect(saved).toEqual([{ start_minimized: true }]);
    await release('save_settings', 0);
    expect(saved).toEqual([{ start_minimized: true }, { [scan]: 60 }]);
    expect(result.current.appSettings).toMatchObject({ start_minimized: true, [scan]: 60 });
    expect(isBusy(props.setBusy)).toBe(true);
    await release('save_settings', 1);
    expect(isBusy(props.setBusy)).toBe(false);
    expect(props.setBusy).toHaveBeenCalledTimes(2);
  });

  it('自启开关先完成时，还没完成的保存继续占着忙碌', async () => {
    const { result, props } = await start();
    hold.add('save_settings');
    act(() => { void result.current.updateSetting(scan, 60); });
    await wait(0);
    await act(async () => { await result.current.updateSetting('autostart_enabled', true); });
    expect(isBusy(props.setBusy)).toBe(true);
    await release('save_settings', 0);
    expect(isBusy(props.setBusy)).toBe(false);
    expect(result.current.appSettings).toMatchObject({ [scan]: 60, autostart_enabled: true });
  });

  it('额度开关保存后重读额度，读完才放开忙碌；期间别的改动照常保存', async () => {
    const { result, props } = await start();
    let quotasDone = () => {};
    props.loadQuotas.mockImplementation(() => new Promise<void>((resolve) => { quotasDone = resolve; }));
    act(() => { void result.current.updateSetting('quota_codex_local_enabled', true); });
    await wait(0);
    expect(props.loadQuotas).toHaveBeenCalledTimes(1);
    act(() => result.current.updateSettingDebounced(scan, 90));
    await wait(600);
    expect(backend[scan]).toBe(90);
    expect(isBusy(props.setBusy)).toBe(true);
    await act(async () => { quotasDone(); });
    expect(isBusy(props.setBusy)).toBe(false);
    expect(props.loadQuotas).toHaveBeenCalledTimes(1);
  });

  it.each([['重读成功', false], ['重读也失败', true]])('保存失败（%s）：界面退回，只提示保存失败', async (_name, readFails) => {
    const { result, props } = await start();
    const passThrough = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((command: string, args?: unknown) => (
      command === 'save_settings' || readFails ? Promise.reject(new Error('disk full')) : passThrough(command, args)
    ));
    act(() => result.current.updateSettingDebounced(scan, 60));
    await wait(600);
    expect(errors(props.showMessage)).toEqual(['保存设置失败: Error: disk full']);
    expect(result.current.appSettings[scan]).toBe(300);
    expect(isBusy(props.setBusy)).toBe(false);
  });
});
