import { act, renderHook } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportPeriod } from '../utils/periodReport';
import { RUNNING_REPORT_REFRESH_MS, usePeriodReport } from './usePeriodReport';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

const statsCalls = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === 'get_cached_stats').length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockRejectedValue(new Error('offline'));
  vi.mocked(listen).mockResolvedValue(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('usePeriodReport refresh', () => {
  it('re-reads a running period on a timer and on focus, since gateway writes send no event', async () => {
    const period = reportPeriod('week', 0, '2026-10-21');
    renderHook(() => usePeriodReport({ scope: 'local', period, timezone: 'UTC', active: true }));
    await act(async () => {});
    const first = statsCalls();
    expect(first).toBeGreaterThan(0);
    await act(async () => { vi.advanceTimersByTime(RUNNING_REPORT_REFRESH_MS); });
    expect(statsCalls()).toBeGreaterThan(first);
    const second = statsCalls();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(statsCalls()).toBeGreaterThan(second);
  });

  it('never presents the previous snapshot under a new scope, even before effects run', async () => {
    const period = reportPeriod('week', -1, '2026-10-21');
    const snapshot = {
      summary: { totalTokens: 42, inputTokens: 40, outputTokens: 2, cachedTokens: 0, totalCost: 1, totalRequests: 1, avgTokensPerReq: 42 },
      tools: {}, models: {}, trends: [], heatmap: {}, history: [],
    };
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'get_cached_stats') return snapshot;
      throw new Error('optional data unavailable');
    });
    const frames: Array<[string, number | undefined]> = [];
    const { rerender, result } = renderHook(({ cloud }) => {
      const scope = cloud ? 'cloud' : 'local';
      const view = usePeriodReport({ scope, period, timezone: 'Asia/Shanghai', active: true });
      frames.push([scope, view.data?.current.summary.totalTokens]);
      return view;
    }, { initialProps: { cloud: false } });
    await act(async () => {});
    expect(result.current.data?.current.summary.totalTokens).toBe(42);
    vi.mocked(invoke).mockRejectedValue(new Error('offline'));
    await act(async () => { await result.current.reload(); });
    expect(result.current.error).toBe('offline');
    expect(result.current.data?.current.summary.totalTokens).toBe(42);
    await act(async () => { rerender({ cloud: true }); });
    expect(frames).not.toContainEqual(['cloud', 42]);
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBe('offline');
  });

  it('leaves a finished period alone', async () => {
    const period = reportPeriod('week', -1, '2026-10-21');
    renderHook(() => usePeriodReport({ scope: 'local', period, timezone: 'UTC', active: true }));
    await act(async () => {});
    const first = statsCalls();
    await act(async () => { vi.advanceTimersByTime(RUNNING_REPORT_REFRESH_MS * 2); window.dispatchEvent(new Event('focus')); });
    expect(statsCalls()).toBe(first);
  });
});
