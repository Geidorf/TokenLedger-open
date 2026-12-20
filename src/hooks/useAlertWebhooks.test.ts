import { act, renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAlertWebhooks } from './useAlertWebhooks';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const initialView = {
  enabled: true,
  endpoints: [{ id: 'hook-1', platform: 'generic', name: 'Primary', enabled: true, kinds: [], includeCost: false, urlHint: '', hasSecret: false }],
  sources: { budget: false, quota: false, anomaly: false, periodReport: null },
  maxEndpoints: 8,
};

beforeEach(() => vi.mocked(invoke).mockImplementation((command) => {
  if (command === 'get_alert_webhooks') return Promise.resolve(initialView);
  if (command === 'test_alert_webhook') return Promise.resolve({ ok: true });
  return Promise.reject(new Error('unexpected command'));
}));
afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('useAlertWebhooks', () => {
  it('keeps the last known view when post-test refresh fails and reports the failure', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useAlertWebhooks());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    vi.mocked(invoke).mockImplementation((command) => {
      if (command === 'test_alert_webhook') return Promise.resolve({ ok: true });
      if (command === 'get_alert_webhooks') return Promise.reject(new Error('refresh offline'));
      return Promise.resolve({ ok: true });
    });

    await act(async () => {
      expect(await result.current.test('hook-1')).toEqual({ ok: true, error: undefined });
    });
    await waitFor(() => expect(warning).toHaveBeenCalledWith('[alert-webhooks-refresh]', expect.any(Error)));
    expect(result.current.view.endpoints[0]?.name).toBe('Primary');
    expect(result.current.error).toBe('');
  });
});
