import { act, renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { useUsageAnomalies, useUsageAnomalySettings } from './useUsageAnomalies';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('useUsageAnomalies', () => {
  it('shows the existing read error and keeps the report unavailable after a failed read', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useUsageAnomalies(true));

    await waitFor(() => expect(result.current.error).toBe(t('usageAnomaly.error.read')));
    expect(result.current.report).toBeNull();
    expect(warning).toHaveBeenCalledWith('[usage-anomalies]', expect.any(Error));
    expect(listen).toHaveBeenCalledWith('stats-updated', expect.any(Function));
  });
});

describe('useUsageAnomalySettings', () => {
  it('读到之前不把默认值当成设置；读不到也说明读过了，开关可以照常用', async () => {
    let answer!: (value: unknown) => void;
    vi.mocked(invoke).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { result, unmount } = renderHook(() => useUsageAnomalySettings(true));
    expect(result.current.loaded).toBe(false);
    await act(async () => { answer({ notify: true }); });
    expect(result.current).toMatchObject({ loaded: true, settings: { notify: true } });
    unmount();

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValue(new Error('offline'));
    const failed = renderHook(() => useUsageAnomalySettings(true));
    await waitFor(() => expect(failed.result.current.loaded).toBe(true));
    expect(failed.result.current.settings.notify).toBe(false);
  });
});
