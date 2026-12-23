import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_SETTINGS, type AppSettings, type ModelsDevCandidate } from '../types';
import { useSettings } from './useSettings';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const invokeMock = invoke as unknown as Mock;

// codex-agent 兜底的缓存读价由后端按输入价的 10% 算出，1.5 × 0.1 在 f64 里就是这个值；
// 夹具照抄后端真实输出，而不是写成 0.15（T10.171 评审 P1-1）。
const CODEX_AGENT_CACHE_INPUT = 0.15000000000000002;

// 后端 get_prices 返回的生效价格表：内置型号、两个待核价型号（自动发现，按 codex-agent 兜底）。
function backendPrices(): Record<string, unknown> {
  return {
    'claude-sonnet-5': { input: 2, output: 10, cache_input: 0.2, cache_write: 2.5 },
    'future-model-y': {
      input: 1.5,
      output: 2,
      cache_input: CODEX_AGENT_CACHE_INPUT,
      cache_write: 1.5,
      _meta: {
        status: 'auto_discovered',
        price_source: 'tool_fallback',
        fallback_key: 'codex-agent',
        observed_model: 'future-model-y',
        tools: ['codex'],
      },
    },
    'future-model-z': {
      input: 1.5,
      output: 2,
      cache_input: CODEX_AGENT_CACHE_INPUT,
      cache_write: 1.5,
      _meta: {
        status: 'auto_discovered',
        price_source: 'tool_fallback',
        fallback_key: 'codex-agent',
        observed_model: 'future-model-z',
        tools: ['codex'],
      },
    },
  };
}

const candidate: ModelsDevCandidate = {
  providerId: 'example-provider',
  providerName: 'Example Provider',
  modelId: 'future-model-y',
  modelName: 'Future Model Y',
  input: 0.4,
  output: 1.6,
  cacheInput: null,
  cacheWrite: null,
  lastUpdated: '2026-09-01',
  status: null,
  hasTieredPricing: false,
  importable: true,
  matchReason: 'exact',
};

function renderSettings(confirm = vi.fn(async () => true)) {
  const props = {
    showMessage: vi.fn(),
    confirm,
    loadStats: vi.fn(async () => {}),
    loadQuotas: vi.fn(async () => {}),
    loadQuotaSyncStatus: vi.fn(async () => {}),
    cloudStatus: { configured: false, authenticated: false, email: '', userId: '' },
    cloudSetup: { capabilityVerified: false, firstSyncCompleted: false },
    openSettings: vi.fn(),
    setBusy: vi.fn(),
  };
  return { ...renderHook(() => useSettings(props)), props };
}

function savedPrices(): Record<string, Record<string, unknown>> {
  const call = invokeMock.mock.calls.find(([command]) => command === 'save_prices');
  expect(call).toBeDefined();
  return (call?.[1] as { prices: Record<string, Record<string, unknown>> }).prices;
}

function getPricesCalls() {
  return invokeMock.mock.calls.filter(([command]) => command === 'get_prices').length;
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

describe('useSettings 价格表保存与导入（T10.171）', () => {
  let current: Record<string, unknown>;

  beforeEach(() => {
    current = backendPrices();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_prices') return current;
      if (command === 'save_prices') return { message: 'Saved price overrides.', repriced: 0 };
      if (command === 'reset_prices') return { message: '已恢复默认价格。', prices: backendPrices(), repriced: 0 };
      return undefined;
    });
  });

  for (const action of ['save', 'import', 'reset'] as const) {
    it(`${action}价格落盘但重算待恢复时保留保存结果并显示警告`, async () => {
      const warning = '价格已保存，但历史估算费用重算未完成；再次保存相同价格或重启应用会自动重试。';
      invokeMock.mockImplementation(async (command: string) => {
        if (command === 'get_prices') return current;
        if (command === 'save_prices' || command === 'reset_prices') return {
          saved: true, message: '价格已保存', repricing_pending: true, warning, prices: current,
        };
        return undefined;
      });
      const { result, props } = renderSettings();
      await act(async () => { await result.current.loadPrices(); });
      act(() => result.current.setPricesDirty(true));
      await act(async () => {
        if (action === 'save') await result.current.savePrices();
        else if (action === 'reset') await result.current.resetPrices();
        else expect(await result.current.importModelsDevPrice('future-model-y', candidate)).toBe(true);
      });
      expect(props.showMessage).toHaveBeenCalledWith('warning', warning);
      expect(result.current.pricesDirty).toBe(false);
      expect(JSON.parse(result.current.pricesText)).toEqual(current);
      expect(props.showMessage.mock.calls.some(([kind]) => kind === 'error')).toBe(false);
    });
  }

  it('编辑器载入后价格表已在线更新：保存被拒时亮出「重新读取」，草稿保留在编辑框', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_prices') return current;
      if (command === 'save_prices') {
        throw '价格表已更新到第 3 版，编辑框里还是第 2 版的价格。为了不把旧价当成你的自定义价格保存，这次没有保存；请先复制需要保留的修改，点「重新读取」后再改。';
      }
      return undefined;
    });
    const { result } = renderSettings();
    await act(async () => { await result.current.loadPrices(); });
    act(() => result.current.setPricesDirty(true));
    await act(async () => { await result.current.savePrices(); });
    expect(result.current.pricesLoadError).toContain('重新读取');
    expect(result.current.pricesDirty).toBe(true);
    await act(async () => { await result.current.loadPrices(); });
    expect(result.current.pricesLoadError).toBe('');
  });

  it('保存价格表整表提交，未改动的待核价行保持原标记，保存后重读后端生效价格', async () => {
    const { result } = renderSettings();
    await act(async () => { await result.current.loadPrices(); });
    const edited = JSON.parse(result.current.pricesText) as Record<string, Record<string, unknown>>;
    edited['claude-sonnet-5'].input = 2.25;
    act(() => {
      result.current.setPricesText(JSON.stringify(edited, null, 2));
      result.current.setPricesDirty(true);
    });

    current = { ...backendPrices(), 'claude-sonnet-5': { input: 2.25, output: 10, cache_input: 0.2, cache_write: 2.5 } };
    await act(async () => { await result.current.savePrices(); });

    const sent = savedPrices();
    expect(sent['claude-sonnet-5']).toEqual({ input: 2.25, output: 10, cache_input: 0.2, cache_write: 2.5 });
    // 后端据标记与兜底价判断「未改动」，前端不得改写这些行。
    expect(sent['future-model-y']).toEqual(backendPrices()['future-model-y']);
    expect(sent['future-model-z']).toEqual(backendPrices()['future-model-z']);
    expect(getPricesCalls()).toBe(2);
    expect(JSON.parse(result.current.pricesText)).toEqual(current);
    expect(result.current.pricesDirty).toBe(false);
  });

  it('从 models.dev 导入只改目标行，保留 fallback_key 并标出估算的缓存价', async () => {
    const { result } = renderSettings();
    await act(async () => { await result.current.loadPrices(); });

    let imported = false;
    await act(async () => { imported = await result.current.importModelsDevPrice('future-model-y', candidate); });

    expect(imported).toBe(true);
    const sent = savedPrices();
    expect(sent['future-model-y']).toMatchObject({
      input: 0.4,
      output: 1.6,
      cache_input: CODEX_AGENT_CACHE_INPUT,
      cache_write: 1.5,
      _meta: {
        status: 'models_dev_imported',
        price_source: 'models.dev',
        fallback_key: 'codex-agent',
        provider_id: 'example-provider',
        estimated_fields: ['cache_input', 'cache_write'],
        tools: ['codex'],
      },
    });
    expect(sent['future-model-z']).toEqual(backendPrices()['future-model-z']);
    expect(sent['claude-sonnet-5']).toEqual(backendPrices()['claude-sonnet-5']);
    // 导入后以后端重读的生效价格为准。
    expect(getPricesCalls()).toBe(2);
  });

  it('导入价格与当前估算相同时照样按导入提交，提示与后端的保存结果一致', async () => {
    const { result, props } = renderSettings();
    await act(async () => { await result.current.loadPrices(); });
    const sameAsEstimate: ModelsDevCandidate = { ...candidate, input: 1.5, output: 2 };

    await act(async () => { await result.current.importModelsDevPrice('future-model-y', sameAsEstimate); });

    expect(savedPrices()['future-model-y']).toMatchObject({
      input: 1.5,
      output: 2,
      _meta: { status: 'models_dev_imported', estimated_fields: ['cache_input', 'cache_write'] },
    });
    // 后端对导入行保留 models.dev 给出的价格，即使与估算相同（T10.171 评审 P2-2、U-7），「已导入」属实。
    expect(props.showMessage).toHaveBeenCalledWith(
      'success',
      '已从 Example Provider 导入 Future Model Y，缺失的缓存价格继续使用原兜底估算',
    );
  });

  it('有未保存的手动修改时，导入需确认，并把手动修改一并提交', async () => {
    const confirm = vi.fn(async () => true);
    const { result } = renderSettings(confirm);
    await act(async () => { await result.current.loadPrices(); });
    const edited = JSON.parse(result.current.pricesText) as Record<string, Record<string, unknown>>;
    edited['future-model-z'] = {
      ...edited['future-model-z'],
      input: 0.9,
      _meta: { ...(edited['future-model-z']._meta as Record<string, unknown>), status: 'user_edited', price_source: 'user_override' },
    };
    act(() => {
      result.current.setPricesText(JSON.stringify(edited, null, 2));
      result.current.setPricesDirty(true);
    });

    await act(async () => { await result.current.importModelsDevPrice('future-model-y', candidate); });

    expect(confirm).toHaveBeenCalledTimes(1);
    const sent = savedPrices();
    expect(sent['future-model-z']).toMatchObject({ input: 0.9, _meta: { status: 'user_edited', fallback_key: 'codex-agent' } });
    expect(sent['future-model-y']).toMatchObject({ input: 0.4, _meta: { status: 'models_dev_imported' } });
  });

  it('恢复默认用后端返回的价格表替换编辑器内容', async () => {
    const { result } = renderSettings();
    act(() => {
      result.current.setPricesText(JSON.stringify({ 'claude-sonnet-5': { input: 9, output: 9 } }));
      result.current.setPricesDirty(true);
    });

    await act(async () => { await result.current.resetPrices(); });

    expect(invokeMock).toHaveBeenCalledWith('reset_prices');
    expect(JSON.parse(result.current.pricesText)).toEqual(backendPrices());
    expect(result.current.pricesDirty).toBe(false);
  });
});

describe('useSettings 价格表外部更新', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('收到 prices-updated 时，没有未保存修改的价格编辑器重新读取；有修改时保留', async () => {
    const { listen } = await import('@tauri-apps/api/event');
    const listenMock = listen as unknown as Mock;
    const handlers: Record<string, () => void> = {};
    listenMock.mockImplementation(async (event: string, handler: () => void) => {
      handlers[event] = handler;
      return () => {};
    });
    let table = backendPrices();
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_prices' ? table : null));
    const { result, props } = renderSettings();
    await act(async () => {
      await result.current.loadPrices();
    });
    await vi.waitFor(() => expect(Object.keys(handlers)).toContain('prices-updated'));

    table = { ...backendPrices(), 'restored-model': { input: 9, output: 9 } };
    await act(async () => {
      handlers['prices-updated']();
    });
    await vi.waitFor(() => expect(result.current.pricesText).toContain('restored-model'));
    expect(getPricesCalls()).toBe(2);
    expect(props.showMessage).not.toHaveBeenCalled();

    act(() => {
      result.current.setPricesText('{"edited": {}}');
      result.current.setPricesDirty(true);
    });
    table = backendPrices();
    await act(async () => {
      handlers['prices-updated']();
    });
    expect(result.current.pricesText).toBe('{"edited": {}}');
    expect(getPricesCalls()).toBe(2);
    expect(props.showMessage).toHaveBeenCalledExactlyOnceWith('info', '发现新的模型价格项；请先保存或重置当前未保存的价格修改');
    listenMock.mockImplementation(async () => () => {});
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

  it('价格监听装不上时，设置监听照常生效，卸载时也会摘掉', async () => {
    const { listen } = await import('@tauri-apps/api/event');
    const stop = vi.fn();
    (listen as unknown as Mock).mockImplementation(async (event: string, handler: () => void) => {
      if (event === 'prices-updated') throw new Error('bridge lost');
      handlers[event] = handler;
      return stop;
    });
    const { unmount } = renderSettings();
    await waitFor(() => expect(handlers['settings-updated']).toBeTypeOf('function'));
    await act(async () => {});
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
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
