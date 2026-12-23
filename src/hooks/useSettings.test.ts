import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_SETTINGS, type AppSettings } from '../types';
import { useSettings } from './useSettings';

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
      expect(invokeMock).toHaveBeenCalledWith('save_settings', {
        settings: { ...DEFAULT_SETTINGS, start_minimized: true },
      });
    });
    expect(invokeMock.mock.calls.some(([command]) => command === 'set_autostart_enabled')).toBe(false);
    unmount();
  });
});

describe('useSettings 设置外部更新', () => {
  let handlers: Record<string, () => void>;

  beforeEach(() => {
    handlers = {};
    invokeMock.mockReset();
  });

  afterEach(async () => {
    const { listen } = await import('@tauri-apps/api/event');
    (listen as unknown as Mock).mockImplementation(async () => () => {});
  });

  describe('滑块还没保存时，托盘改了另一项设置', () => {
    let saved: AppSettings[];
    let backend: AppSettings;

    beforeEach(async () => {
      vi.useFakeTimers();
      saved = [];
      backend = { ...DEFAULT_SETTINGS, scan_interval_secs: 300, start_minimized: false };
      const { listen } = await import('@tauri-apps/api/event');
      (listen as unknown as Mock).mockImplementation(async (event: string, handler: () => void) => {
        handlers[event] = handler;
        return () => {};
      });
      invokeMock.mockImplementation(async (command: string, args?: { settings: AppSettings }) => {
        if (command === 'get_settings') return { ...backend };
        if (command === 'save_settings') {
          saved.push(args!.settings);
          backend = args!.settings;
          return { message: '设置已保存', settings: backend };
        }
        return undefined;
      });
    });
    afterEach(() => vi.useRealTimers());

    it('滑块不跳回，600 毫秒后只保存滑块那一项，托盘的改动留住', async () => {
      const { result } = renderSettings();
      await act(async () => { await result.current.loadSettings(true); });
      act(() => result.current.updateSettingDebounced('scan_interval_secs', 60));

      backend = { ...backend, start_minimized: true };
      await act(async () => { handlers['settings-updated'](); });
      expect(result.current.appSettings).toMatchObject({ scan_interval_secs: 60, start_minimized: true });

      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ scan_interval_secs: 60, start_minimized: true });
    });

    it('自启开关保存成功后，随后保存的滑块不会把它改回去', async () => {
      const { result } = renderSettings();
      await act(async () => { await result.current.loadSettings(true); });
      act(() => result.current.updateSettingDebounced('scan_interval_secs', 60));
      invokeMock.mockImplementationOnce(async () => {
        backend = { ...backend, autostart_enabled: true };
        return backend;
      });
      await act(async () => { await result.current.updateSetting('autostart_enabled', true); });
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(saved[0]).toMatchObject({ scan_interval_secs: 60, autostart_enabled: true });
    });
  });

  describe('托盘打开桌面小组件时，手上的改动只写自己那一项', () => {
    interface Pending { resolve: () => void; reject: (reason: unknown) => void }
    let backend: AppSettings;
    let saved: AppSettings[];
    /** 设为 true 后，新的读取由测试逐个放行；放行的内容是发出读取那一刻的后端设置。 */
    let holdReads: boolean;
    let reads: Pending[];

    const scan = 'scan_interval_secs' as const;
    const readFailed = '没有读到最新设置';
    const errors = (showMessage: Mock) => showMessage.mock.calls.filter(([type]) => type === 'error').map(([, text]) => String(text));

    beforeEach(async () => {
      vi.useFakeTimers();
      backend = { ...DEFAULT_SETTINGS, scan_interval_secs: 300, desktop_widget_enabled: false, start_minimized: false };
      saved = [];
      holdReads = false;
      reads = [];
      const { listen } = await import('@tauri-apps/api/event');
      (listen as unknown as Mock).mockImplementation(async (event: string, handler: () => void) => {
        handlers[event] = handler;
        return () => {};
      });
      invokeMock.mockImplementation((command: string, args?: { settings: AppSettings }) => {
        if (command === 'get_settings') {
          const value = { ...backend };
          if (!holdReads) return Promise.resolve(value);
          return new Promise((resolve, reject) => { reads.push({ resolve: () => resolve(value), reject }); });
        }
        if (command === 'save_settings') {
          saved.push(args!.settings);
          backend = { ...args!.settings };
          return Promise.resolve({ message: '设置已保存', settings: backend });
        }
        return Promise.resolve(undefined);
      });
    });
    afterEach(() => vi.useRealTimers());

    async function start() {
      const view = renderSettings();
      await act(async () => { await view.result.current.loadSettings(true); });
      act(() => { view.result.current.updateSettingDebounced(scan, 60); });
      return view;
    }
    const trayTurnsWidgetOn = async () => {
      backend = { ...backend, desktop_widget_enabled: true };
      await act(async () => { handlers['settings-updated'](); });
    };
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const settle = (index: number) => act(async () => { reads[index].resolve(); });

    it.each([['先旧后新', [0, 1]], ['先新后旧', [1, 0]]])('重读还没回来就改另一个开关（%s）：等到设置再保存', async (_name, order) => {
      const { result } = await start();
      holdReads = true;
      await trayTurnsWidgetOn();
      await act(async () => { void result.current.updateSetting('start_minimized', true); });
      expect(result.current.appSettings).toMatchObject({ scan_interval_secs: 60, start_minimized: true });
      expect(saved).toHaveLength(0);
      for (const index of order) await settle(index);

      const expected = { scan_interval_secs: 60, start_minimized: true, desktop_widget_enabled: true };
      expect(saved).toHaveLength(1);
      expect(backend).toMatchObject(expected);
      expect(result.current.appSettings).toMatchObject(expected);
      await wait(5000);
      expect(saved).toHaveLength(1);
    });

    it('重读还没回来定时器就到点：等到设置再保存', async () => {
      const { result } = await start();
      holdReads = true;
      await trayTurnsWidgetOn();
      await wait(600);
      expect(saved).toHaveLength(0);
      await settle(0);
      await settle(1);
      expect(backend).toMatchObject({ scan_interval_secs: 60, desktop_widget_enabled: true });
      expect(result.current.appSettings).toMatchObject({ scan_interval_secs: 60, desktop_widget_enabled: true });
    });

    it.each([['重读先失败', true], ['定时器先到点', false]])('重读失败（%s）：不提交旧设置，保留改动并提示，再改一项时一起保存', async (_name, rejectFirst) => {
      const { result, props } = await start();
      holdReads = true;
      await trayTurnsWidgetOn();
      if (rejectFirst) await act(async () => { reads[0].reject(new Error('locked')); });
      await wait(600);
      if (!rejectFirst) await act(async () => { reads[0].reject(new Error('locked')); });
      await act(async () => { reads[1].reject(new Error('locked')); });

      expect(saved).toHaveLength(0);
      expect(result.current.appSettings[scan]).toBe(60);
      expect(errors(props.showMessage)).toEqual([expect.stringContaining(readFailed)]);

      holdReads = false;
      await act(async () => { await result.current.updateSetting('start_minimized', true); });
      const expected = { scan_interval_secs: 60, start_minimized: true, desktop_widget_enabled: true };
      expect(saved).toHaveLength(1);
      expect(backend).toMatchObject(expected);
      expect(result.current.appSettings).toMatchObject(expected);
    });

    it('留下的改动在离开设置页、或下一次外部更新读到设置时重试', async () => {
      for (const retry of ['flush', 'event'] as const) {
        const { result, unmount } = await start();
        holdReads = true;
        await wait(600);
        await act(async () => { reads[reads.length - 1].reject(new Error('locked')); });
        expect(saved).toHaveLength(0);
        holdReads = false;
        if (retry === 'flush') await act(async () => { result.current.flushSettings(); });
        else await trayTurnsWidgetOn();
        expect(saved.map((settings) => settings[scan])).toEqual([60]);
        expect(result.current.appSettings[scan]).toBe(60);
        saved = [];
        backend = { ...backend, [scan]: 300 };
        unmount();
      }
    });

    it('旧读取晚于新读取返回：丢掉旧的', async () => {
      const { result } = await start();
      holdReads = true;
      act(() => { void result.current.loadSettings(true); });
      await trayTurnsWidgetOn();
      await settle(1);
      expect(result.current.appSettings.desktop_widget_enabled).toBe(true);
      await settle(0);
      expect(result.current.appSettings).toMatchObject({ scan_interval_secs: 60, desktop_widget_enabled: true });

      holdReads = false;
      await wait(600);
      expect(backend).toMatchObject({ scan_interval_secs: 60, desktop_widget_enabled: true });
    });

    it('读取一直不返回：2 秒后提示并放开忙碌，之后仍能保存', async () => {
      const { result, props } = await start();
      holdReads = true;
      await trayTurnsWidgetOn();
      await wait(600);
      await wait(1999);
      expect(errors(props.showMessage)).toEqual([]);
      await wait(1);
      expect(errors(props.showMessage)).toEqual([expect.stringContaining(readFailed)]);
      expect(props.setBusy.mock.lastCall![0]({ settings: true }).settings).toBe(false);
      expect(saved).toHaveLength(0);

      holdReads = false;
      await act(async () => { result.current.flushSettings(); });
      expect(backend).toMatchObject({ scan_interval_secs: 60, desktop_widget_enabled: true });
    });

    it.each([['还在设置页', false], ['2 秒之内离开设置页', true]])('读取超过 2 秒才回来（%s）：用这次读到的设置自动重试一次', async (_name, leave) => {
      const { result, props } = await start();
      holdReads = true;
      await wait(600);
      if (leave) act(() => { result.current.flushSettings(); });
      await wait(2000);
      expect(saved).toHaveLength(0);
      await settle(0);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ scan_interval_secs: 60 });
      expect(reads).toHaveLength(1);
      expect(result.current.appSettings[scan]).toBe(60);
      expect(errors(props.showMessage)).toHaveLength(1);
      await wait(10_000);
      expect(saved).toHaveLength(1);
    });

    it('迟到的读取已不是最新一次：重新读到最新设置再重试，不写回旧值', async () => {
      const { result } = await start();
      holdReads = true;
      await wait(2600);
      await trayTurnsWidgetOn();
      await settle(0);
      expect(saved).toHaveLength(0);
      for (let index = 1; index < reads.length; index += 1) await settle(index);
      expect(saved).toHaveLength(1);
      expect(backend).toMatchObject({ scan_interval_secs: 60, desktop_widget_enabled: true });
      expect(result.current.appSettings).toMatchObject({ scan_interval_secs: 60, desktop_widget_enabled: true });
    });

    it('上一次保存还在刷新额度时，留下的改动离开设置页照样重试，忙碌不提前放开', async () => {
      const { result, props } = await start();
      let quotasDone = () => {};
      props.loadQuotas.mockImplementation(() => new Promise<void>((resolve) => { quotasDone = resolve; }));
      act(() => { void result.current.updateSetting('quota_codex_local_enabled', !DEFAULT_SETTINGS.quota_codex_local_enabled); });
      await wait(0);
      expect(props.loadQuotas).toHaveBeenCalled();
      expect(saved).toHaveLength(1);
      const busy = () => props.setBusy.mock.lastCall![0]({ settings: true }).settings;

      holdReads = true;
      act(() => { result.current.updateSettingDebounced(scan, 90); });
      await wait(600);
      await act(async () => { reads[0].reject(new Error('locked')); });
      expect(saved).toHaveLength(1);
      expect(busy()).toBe(true);

      holdReads = false;
      await act(async () => { result.current.flushSettings(); });
      expect(saved).toHaveLength(2);
      expect(backend[scan]).toBe(90);
      expect(busy()).toBe(true);
      await act(async () => { quotasDone(); });
      expect(busy()).toBe(false);
    });

    it('保存途中发出的读取带着旧值晚到：界面不跳回', async () => {
      const { result } = await start();
      let answer = () => {};
      const passThrough = invokeMock.getMockImplementation()!;
      invokeMock.mockImplementation((command: string, args?: { settings: AppSettings }) => {
        if (command !== 'save_settings') return passThrough(command, args);
        return new Promise((resolve) => { answer = () => resolve(passThrough(command, args)); });
      });
      await wait(600);
      holdReads = true;
      act(() => { void result.current.loadSettings(true); });
      await act(async () => { answer(); });
      expect(reads).toHaveLength(2);
      await settle(0);
      expect(result.current.appSettings[scan]).toBe(60);
      await settle(1);
      expect(result.current.appSettings[scan]).toBe(60);
    });

    it('保存前的读取被自启开关的写入作废：重新读到最新设置再提交', async () => {
      const { result } = await start();
      holdReads = true;
      await wait(600);
      const passThrough = invokeMock.getMockImplementation()!;
      invokeMock.mockImplementation((command: string, args?: unknown) => {
        if (command !== 'set_autostart_enabled') return passThrough(command, args);
        backend = { ...backend, autostart_enabled: true };
        return Promise.resolve({ ...backend });
      });
      await act(async () => { await result.current.updateSetting('autostart_enabled', true); });
      await settle(0);
      for (let index = 1; index < reads.length; index += 1) await settle(index);
      expect(saved).toHaveLength(1);
      expect(backend).toMatchObject({ scan_interval_secs: 60, autostart_enabled: true });
    });

    it('保存前的旧读取在保存之后才返回：界面不跳回', async () => {
      const { result } = await start();
      holdReads = true;
      act(() => { void result.current.loadSettings(true); });
      holdReads = false;
      await wait(600);
      expect(backend[scan]).toBe(60);
      await settle(0);
      expect(result.current.appSettings[scan]).toBe(60);
    });

    it('保存还没返回时托盘又改了设置：两边都显示，下一次保存也不写回旧值', async () => {
      const { result } = await start();
      let answer = () => {};
      const passThrough = invokeMock.getMockImplementation()!;
      invokeMock.mockImplementation((command: string, args?: { settings: AppSettings }) => {
        if (command !== 'save_settings') return passThrough(command, args);
        const response = passThrough(command, args);
        return new Promise((resolve) => { answer = () => resolve(response); });
      });
      await wait(600);
      expect(saved).toHaveLength(1);
      await trayTurnsWidgetOn();
      await act(async () => { void result.current.updateSetting('start_minimized', true); });
      await act(async () => { answer(); });
      expect(result.current.appSettings).toMatchObject({ scan_interval_secs: 60, start_minimized: true, desktop_widget_enabled: true });
      await act(async () => { answer(); });
      expect(saved).toHaveLength(2);
      expect(backend).toMatchObject({ scan_interval_secs: 60, start_minimized: true, desktop_widget_enabled: true });
    });

    it('保存失败：回到后端的设置，不留下半份改动', async () => {
      const { result, props } = await start();
      const passThrough = invokeMock.getMockImplementation()!;
      invokeMock.mockImplementation((command: string, args?: unknown) => (
        command === 'save_settings' ? Promise.reject(new Error('disk full')) : passThrough(command, args)
      ));
      await wait(600);
      expect(errors(props.showMessage)).toEqual([expect.stringContaining('disk full')]);
      expect(result.current.appSettings[scan]).toBe(300);
    });
  });
});
