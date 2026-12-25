import { act, renderHook, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { DataScope, RangeKey, StatsData } from '../types';
import { isDeadDetailCursor } from '../utils/contracts/statsQuery';
import detailsRust from '../../src-tauri/src/usage/details.rs?raw';
import { canonicalProviders, providersEchoMatches, useUsageDetails } from './useUsageDetails';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = invoke as unknown as Mock;

function cloudCapableStats(): StatsData {
  return {
    meta: { contractVersion: 2, capabilities: { detailPagination: true } },
  } as unknown as StatsData;
}

/** 已到达但确实不支持明细分页的云端契约（旧版）——与「stats 尚未到达」是两回事（T10.180）。 */
function cloudLegacyStats(): StatsData {
  return {
    meta: { contractVersion: 2, capabilities: { detailPagination: false } },
  } as unknown as StatsData;
}

const cloudMonthProps = {
  dataScope: 'cloud' as DataScope,
  range: 'month' as RangeKey,
  deviceFilter: 'all_cloud',
  stats: cloudCapableStats(),
  statsError: '',
  currentTimezone: () => 'Asia/Shanghai',
};

function lastQuery() {
  const call = invokeMock.mock.calls[invokeMock.mock.calls.length - 1];
  expect(call?.[0]).toBe('get_usage_details');
  return (call?.[1] as { query: Record<string, unknown> }).query;
}

describe('useUsageDetails 查询上下文桥接（T10.60 回归）', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockRejectedValue(new Error('network unavailable'));
  });

  it('loadDetails 使用传入的 scope 与 range，而非固定 local/today', async () => {
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: cloudMonthProps,
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(lastQuery()).toMatchObject({ scope: 'cloud', range: 'month' });
  });

  it('自定义区间把 start/end 一起送进明细查询（T10.108）', async () => {
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: {
        ...cloudMonthProps,
        dataScope: 'local' as DataScope,
        range: 'custom' as RangeKey,
        customRange: { start: '2026-08-01', end: '2026-08-31' },
        stats: null as StatsData | null,
      },
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(lastQuery()).toMatchObject({ scope: 'local', range: 'custom', start: '2026-08-01', end: '2026-08-31' });
  });

  it('查询上下文 props 变化后，下一次 loadDetails 携带新的 scope/range', async () => {
    const { result, rerender } = renderHook((props) => useUsageDetails(props), {
      initialProps: {
        ...cloudMonthProps,
        dataScope: 'local' as DataScope,
        range: 'today' as RangeKey,
        stats: null as StatsData | null,
      },
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(lastQuery()).toMatchObject({ scope: 'local', range: 'today' });

    rerender({ ...cloudMonthProps });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(lastQuery()).toMatchObject({ scope: 'cloud', range: 'month' });
  });

  it('筛选更新会重建 loadDetails 并把筛选写入查询', async () => {
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: cloudMonthProps,
    });
    const staleLoadDetails = result.current.loadDetails;
    act(() => {
      result.current.updateDetailFilter('tools', ['codex']);
    });
    expect(result.current.loadDetails).not.toBe(staleLoadDetails);
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(lastQuery()).toMatchObject({ tools: ['codex'] });
  });

  it('本机按账号筛选时把账号送进查询，云端与不筛选时不带这个键', async () => {
    const { result, rerender } = renderHook((props) => useUsageDetails(props), {
      initialProps: { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null },
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(lastQuery()).not.toHaveProperty('providers');
    act(() => {
      result.current.updateDetailFilter('providers', [' relay ', 'openai', 'relay']);
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(lastQuery()).toMatchObject({ providers: ['openai', 'relay'] });

    rerender({ ...cloudMonthProps });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(lastQuery()).not.toHaveProperty('providers');
  });

  it('账号回显必须与请求一致：旧后端不回显账号时拒收放宽的结果', () => {
    expect(canonicalProviders(undefined)).toEqual([]);
    expect(providersEchoMatches({ providers: ['relay'] }, ['relay'])).toBe(true);
    expect(providersEchoMatches({}, [])).toBe(true);
    expect(providersEchoMatches({}, ['relay'])).toBe(false);
    expect(providersEchoMatches({ providers: ['relay'] }, [])).toBe(false);
  });

  it('云端缺少 detailPagination 能力时不发请求并提示入口停用', async () => {
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: { ...cloudMonthProps, stats: cloudLegacyStats() },
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.detailsError).toContain('旧版统计契约');
  });

  it('云端 stats 尚未到达且未失败时按加载中处理，不诊断为旧版契约（T10.180）', async () => {
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: { ...cloudMonthProps, stats: null as StatsData | null, statsError: '' },
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.detailsLoading).toBe(true);
    expect(result.current.detailsError).toBe('');
  });

  it('云端 stats 已失败时转述真实原因，不诊断为旧版契约（T10.180）', async () => {
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: {
        ...cloudMonthProps,
        stats: null as StatsData | null,
        statsError: '云端服务暂不可用：网络连接中断',
      },
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.detailsLoading).toBe(false);
    expect(result.current.detailsError).toBe('云端服务暂不可用：网络连接中断');
  });
});

describe('云端 stats 失败后明细追上真实错误并可重试（T10.180 独立评审 P2-1）', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockRejectedValue(new Error('network unavailable'));
  });

  /**
   * src/App.tsx 里调用 loadDetails() 的 useEffect 的最小复现：真实 hook + 同款
   * 「有意不穷举」依赖数组（该处带 eslint-disable-next-line react-hooks/exhaustive-deps）。
   * 复现的正是独立评审指出的缺口——`statsError` 不在依赖数组里时，云端 stats
   * 从「未到达」转为「失败」不会重新触发 loadDetails()，明细会卡在「读取中」，
   * 不会显示真实错误，也就没有重试入口（LogsTable.tsx 的 `error && !details`
   * 分支才会渲染重试按钮）。这里的依赖数组必须与 src/App.tsx 当前实际列出的
   * 依赖保持同步；App.tsx 侧改动见该文件里 usageDetails.loadDetails() 的 useEffect。
   */
  function useAppLikeCloudDetails(statsError: string) {
    const details = useUsageDetails({
      dataScope: 'cloud',
      range: 'month',
      deviceFilter: 'all_cloud',
      stats: null,
      statsError,
      currentTimezone: () => 'Asia/Shanghai',
    });
    useEffect(() => {
      void details.loadDetails();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [statsError]);
    return details;
  }

  it('云端 stats 从加载中转为失败后，明细显示真实错误；stats 恢复后自动重试', async () => {
    const { result, rerender } = renderHook(
      (props: { statsError: string }) => useAppLikeCloudDetails(props.statsError),
      { initialProps: { statsError: '' } },
    );
    await waitFor(() => expect(result.current.detailsLoading).toBe(true));
    expect(result.current.detailsError).toBe('');

    rerender({ statsError: '云端连接已过期，请重新登录。' });
    await waitFor(() => expect(result.current.detailsLoading).toBe(false));
    expect(result.current.detailsError).toBe('云端连接已过期，请重新登录。');

    // 重试：一旦上层重新拿到 stats（statsError 清空），同一个 effect 会再次触发，
    // 不需要用户手动做任何别的操作。
    rerender({ statsError: '' });
    await waitFor(() => expect(result.current.detailsLoading).toBe(true));
    expect(result.current.detailsError).toBe('');
  });
});

describe('换条件与后台刷新时旧明细留在原位', () => {
  const localProps = { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null };
  /** 每次请求停在这里，由用例决定什么时候、用什么结果放行。 */
  let pending: Array<{ query: Record<string, unknown>; settle: (outcome?: Error | 'last page') => Promise<void> }>;

  beforeEach(() => {
    pending = [];
    invokeMock.mockReset();
    invokeMock.mockImplementation((cmd: string, args: { query?: Record<string, unknown> }) => {
      if (cmd === 'export_usage_csv') return Promise.resolve({ message: 'ok', path: 'requests.csv' });
      const query = args.query!;
      const { scope: _scope, cursor, limit, ...echo } = query;
      const first = cursor ? Number(cursor) : 0;
      const count = Number(limit);
      return new Promise((resolve, reject) => {
        pending.push({
          query,
          settle: async (outcome) => {
            const more = outcome !== 'last page';
            await act(async () => {
              if (outcome instanceof Error) reject(outcome);
              else resolve({
                items: Array.from({ length: count }, (_, index) => ({ id: first + index, tool: 'codex', model: 'm', inputTokens: 1, outputTokens: 1, cost: 0, timestamp: '', sessionId: '', machineId: '' })),
                nextCursor: more ? String(first + count) : null,
                hasMore: more,
                totalCount: 999,
                filteredSummary: {},
                availableFilters: { tools: [], models: [], machines: [] },
                granularity: 'request',
                meta: { query: echo },
              });
            });
          },
        });
      });
    });
  });

  async function firstPage(initialProps: Parameters<typeof useUsageDetails>[0]) {
    const view = renderHook((props) => useUsageDetails(props), { initialProps });
    act(() => { void view.result.current.loadDetails(); });
    await pending.shift()!.settle();
    expect(view.result.current.details?.items).toHaveLength(50);
    return view;
  }

  it('换筛选或时间段：读到之前旧行还在并标为加载中，读到后整份换掉，读不到就清掉', async () => {
    const { result, rerender } = await firstPage(localProps);
    const before = result.current.details;
    act(() => { result.current.updateDetailFilter('tools', ['codex']); });
    act(() => { void result.current.loadDetails(); });
    expect(result.current.detailsLoading).toBe(true);
    expect(result.current.details).toBe(before);
    await pending.shift()!.settle();
    expect(result.current.detailsLoading).toBe(false);
    expect(result.current.details?.meta?.query?.tools).toEqual(['codex']);

    rerender({ ...localProps, range: 'today' as RangeKey });
    act(() => { void result.current.loadDetails(); });
    expect(result.current.details).not.toBeNull();
    await pending.shift()!.settle(new Error('database is locked'));
    expect(result.current.details).toBeNull();
    expect(result.current.detailsError).toBe('database is locked');
  });

  it.each([
    ['数据源', cloudMonthProps],
    ['设备', { ...cloudMonthProps, deviceFilter: 'mac-studio' }],
  ])('换%s：旧明细不留', async (_label, next) => {
    const start = next.deviceFilter === 'all_cloud' ? localProps : cloudMonthProps;
    const { result, rerender } = await firstPage(start);
    rerender(next);
    act(() => { void result.current.loadDetails(); });
    expect(result.current.details).toBeNull();
    expect(result.current.detailsLoading).toBe(true);
  });

  it('条件没变的后台刷新不进加载中，已经翻出来的行数一次读回', async () => {
    const { result } = await firstPage(localProps);
    for (const cursor of ['50', '100']) {
      act(() => { void result.current.loadDetails(cursor, true); });
      await pending.shift()!.settle();
    }
    expect(result.current.details?.items).toHaveLength(150);

    act(() => { void result.current.loadDetails(); });
    expect(result.current.detailsLoading).toBe(false);
    expect(pending[0].query).toMatchObject({ cursor: null, limit: 100 });
    await pending.shift()!.settle();
    expect(result.current.details?.items).toHaveLength(150);
    expect(pending[0].query).toMatchObject({ cursor: '100', limit: 50 });
    await pending.shift()!.settle();
    expect(result.current.details?.items.map((item) => item.id)).toEqual(Array.from({ length: 150 }, (_, index) => index));
    expect(result.current.details?.nextCursor).toBe('150');
  });

  it('刷新时后面几页读不到，先换上已经读到的', async () => {
    const { result } = await firstPage(localProps);
    for (const cursor of ['50', '100']) {
      act(() => { void result.current.loadDetails(cursor, true); });
      await pending.shift()!.settle();
    }
    act(() => { void result.current.loadDetails(); });
    await pending.shift()!.settle();
    await pending.shift()!.settle(new Error('network unavailable'));
    expect(result.current.details?.items).toHaveLength(100);
    expect(result.current.details?.nextCursor).toBe('100');
    expect(result.current.detailsError).toBe('');
  });

  it('后台刷新一行也没读到，手上的行照旧，也不报错；再读到就换上', async () => {
    const { result } = await firstPage(localProps);
    const before = result.current.details;
    act(() => { void result.current.loadDetails(); });
    await pending.shift()!.settle(new Error('database is locked'));
    expect(result.current.details).toBe(before);
    expect(result.current.detailsError).toBe('');

    act(() => { void result.current.loadDetails(); });
    await pending.shift()!.settle();
    expect(result.current.details).not.toBe(before);
    expect(result.current.details?.items).toHaveLength(50);
  });

  it('「加载更多」途中来了后台刷新：刷新替它多读一页，读不到就说明原因、行留着', async () => {
    const { result } = await firstPage(localProps);
    const refreshWhileLoadingMore = () => {
      act(() => { void result.current.loadDetails(result.current.details!.nextCursor, true); });
      const dropped = pending.shift()!;
      act(() => { void result.current.loadDetails(); });
      expect(result.current.detailsLoadingMore).toBe(true);
      return dropped;
    };

    const dropped = refreshWhileLoadingMore();
    await dropped.settle();
    expect(result.current.details?.items).toHaveLength(50);
    expect(pending[0].query).toMatchObject({ cursor: null, limit: 100 });
    await pending.shift()!.settle();
    expect(result.current.details?.items).toHaveLength(100);
    expect(result.current.detailsLoadingMore).toBe(false);

    refreshWhileLoadingMore();
    await pending.shift()!.settle(new Error('database is locked'));
    expect(result.current.details?.items).toHaveLength(100);
    expect(result.current.detailsError).toBe('database is locked');
    expect(result.current.detailsLoadingMore).toBe(false);
  });

  it('后台刷新不打断正在写的导出，换条件才打断', async () => {
    const { result } = await firstPage(localProps);
    const startExport = () => {
      let outcome!: Promise<string>;
      act(() => { outcome = result.current.exportDetailsCsv().then(() => 'saved', (error: Error) => error.message); });
      return { page: pending.shift()!, outcome };
    };

    const kept = startExport();
    act(() => { void result.current.loadDetails(); });
    await pending.shift()!.settle();
    await kept.page.settle('last page');
    expect(await kept.outcome).toBe('saved');

    const dropped = startExport();
    act(() => { result.current.updateDetailFilter('tools', ['codex']); });
    act(() => { void result.current.loadDetails(); });
    await dropped.page.settle('last page');
    expect(await dropped.outcome).toContain('已变化');
  });
});

describe('useUsageDetails 导出 CSV', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  function detailsPage(id: number, nextCursor: string | null, query: Record<string, unknown>) {
    return {
      status: 'ok',
      items: [{ id, tool: 'codex', model: 'gpt-5-codex', inputTokens: 10, outputTokens: 5, cachedTokens: 0, cost: 0, timestamp: '2026-07-15T14:00:00+08:00', sessionId: 's', machineId: 'm' }],
      nextCursor,
      hasMore: nextCursor !== null,
      totalCount: 2,
      filteredSummary: { totalTokens: 30, inputTokens: 20, outputTokens: 10, cachedTokens: 0, totalCost: 0, totalRequests: 2, avgTokensPerReq: 15 },
      availableFilters: { tools: [], models: [], machines: [] },
      granularity: 'request',
      meta: { query },
    };
  }

  it('pages through every row of the current filter and hands the CSV to the backend', async () => {
    invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown>; content?: string }) => {
      if (cmd === 'export_usage_csv') return { message: '已导出 2 条记录', path: 'x/tokenledger_requests.csv' };
      const { scope: _scope, cursor, limit: _limit, ...echo } = args.query!;
      return detailsPage(cursor ? 2 : 1, cursor ? null : 'c1', echo);
    });
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null },
    });
    await act(async () => {
      await result.current.loadDetails();
    });
    let exported: { message: string; path: string } | undefined;
    await act(async () => {
      exported = await result.current.exportDetailsCsv();
    });
    expect(exported?.message).toBe('已导出 2 条记录');
    const pageCalls = invokeMock.mock.calls.filter(([cmd]) => cmd === 'get_usage_details').slice(1);
    expect(pageCalls.map(([, args]) => (args as { query: { cursor: unknown; limit: unknown } }).query))
      .toMatchObject([{ cursor: null, limit: 100 }, { cursor: 'c1', limit: 100 }]);
    const exportCall = invokeMock.mock.calls.find(([cmd]) => cmd === 'export_usage_csv');
    expect(((exportCall?.[1] as { content: string }).content).trimEnd().split('\n')).toHaveLength(3);
    expect(result.current.detailsExporting).toBe(false);
  });

  it.each(['local', 'cloud'] as const)('%s: a repeated cursor never writes a partial file and retry starts fresh', async (dataScope) => {
    let repeat = true;
    invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
      if (cmd === 'export_usage_csv') return { message: 'ok', path: 'requests.csv' };
      const { scope: _scope, cursor, limit: _limit, ...echo } = args.query!;
      return detailsPage(cursor ? 2 : 1, cursor && !repeat ? null : 'c1', echo);
    });
    const { result } = renderHook(() => useUsageDetails({ ...cloudMonthProps, dataScope }));
    await act(async () => {
      await result.current.loadDetails();
    });
    await act(async () => {
      await expect(result.current.exportDetailsCsv()).rejects.toThrow('已取消导出');
    });
    const writes = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'export_usage_csv');
    expect(writes()).toHaveLength(0);
    expect(result.current.detailsExporting).toBe(false);

    repeat = false;
    await act(async () => {
      await expect(result.current.exportDetailsCsv()).resolves.toMatchObject({ path: 'requests.csv' });
    });
    expect(writes()).toHaveLength(1);
    expect((writes()[0][1] as { content: string }).content.trimEnd().split('\n')).toHaveLength(3);
    expect(result.current.detailsExporting).toBe(false);
  });

  it('abandons the export without writing when sign-out or a new query invalidates it mid-way', async () => {
    let hookRef: { current: ReturnType<typeof useUsageDetails> } | null = null;
    invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
      if (cmd === 'export_usage_csv') return { message: 'x', path: 'x' };
      const { scope: _scope, cursor, limit: _limit, ...echo } = args.query!;
      // 第二页返回前模拟退出登录：App 会作废在途读取。
      if (cursor === 'c1') hookRef!.current.invalidateDetails();
      return detailsPage(cursor ? 2 : 1, cursor ? null : 'c1', echo);
    });
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null },
    });
    hookRef = result;
    await act(async () => {
      await result.current.loadDetails();
    });
    await act(async () => {
      await expect(result.current.exportDetailsCsv()).rejects.toThrow('已取消导出');
    });
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'export_usage_csv')).toBe(false);
    expect(result.current.detailsExporting).toBe(false);
  });

  it.each(['local', 'cloud'] as const)('never calls the writer for %s when a later response repeats its cursor', async (scope) => {
    const padded = '\t c1 \r\n';
    invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
      if (cmd === 'export_usage_csv') return { message: 'unexpected write', path: 'forbidden' };
      const { scope: _scope, cursor, limit, ...echo } = args.query!;
      if (limit === 50) return detailsPage(1, null, echo);
      if (!cursor) return detailsPage(1, padded, echo);
      if (cursor === padded) return detailsPage(2, 'c1', echo);
      return detailsPage(99, null, echo);
    });
    const { result } = renderHook((props) => useUsageDetails(props), {
      initialProps: { ...cloudMonthProps, dataScope: scope as DataScope, stats: scope === 'local' ? null : cloudCapableStats() },
    });
    await act(async () => { await result.current.loadDetails(); });
    await act(async () => { await expect(result.current.exportDetailsCsv()).rejects.toThrow('已取消导出'); });
    const attempted = invokeMock.mock.calls.filter(([cmd]) => cmd === 'get_usage_details').slice(1);
    expect(attempted.map(([, args]) => (args as { query: { cursor: unknown } }).query.cursor)).toEqual([null, padded]);
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'export_usage_csv')).toBe(false);
    expect(result.current.detailsExporting).toBe(false);
  });

  it('accepts the cloud terminal page without nextCursor and calls the writer only once', async () => {
    invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
      if (cmd === 'export_usage_csv') return { message: '已导出 2 条记录', path: 'x' };
      const { scope: _scope, cursor, limit: _limit, ...echo } = args.query!;
      if (!cursor) return detailsPage(1, 'c1', echo);
      const { nextCursor: _missing, ...terminal } = detailsPage(2, null, echo);
      return terminal;
    });
    const { result } = renderHook(() => useUsageDetails(cloudMonthProps));
    await act(async () => { await result.current.loadDetails(); });
    await act(async () => { await expect(result.current.exportDetailsCsv()).resolves.toEqual({ message: '已导出 2 条记录', path: 'x' }); });
    const writes = invokeMock.mock.calls.filter(([cmd]) => cmd === 'export_usage_csv');
    expect(writes).toHaveLength(1);
    expect((writes[0]?.[1] as { content: string }).content.trimEnd().split('\n')).toHaveLength(3);
  });

  describe('翻页途中时间窗变了，后端不认旧游标', () => {
    const deadCursor = 'detail cursor query fingerprint does not match';
    let windowMoved: boolean;
    let firstPageFails: boolean;

    beforeEach(() => {
      windowMoved = false;
      firstPageFails = false;
      invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
        if (cmd !== 'get_usage_details') return { message: 'x', path: 'x' };
        const { scope: _scope, cursor, limit: _limit, ...echo } = args.query!;
        if (cursor === 'old' && windowMoved) throw deadCursor;
        if (!cursor && firstPageFails) throw 'database is locked';
        if (!cursor) return detailsPage(windowMoved ? 9 : 1, windowMoved ? 'new' : 'old', echo);
        return detailsPage(2, null, echo);
      });
    });

    const cursors = () => invokeMock.mock.calls.map(([, args]) => (args as { query: { cursor: unknown } }).query.cursor);
    async function firstPage() {
      const view = renderHook((props) => useUsageDetails(props), {
        initialProps: { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null },
      });
      await act(async () => { await view.result.current.loadDetails(); });
      windowMoved = true;
      return view.result;
    }

    it('认的是 Rust 的原文，别的错误不算', () => {
      expect(detailsRust).toContain(`"${deadCursor}"`);
      expect(isDeadDetailCursor(deadCursor)).toBe(true);
      expect(isDeadDetailCursor(new Error('Cloud RPC request failed (HTTP 400).'))).toBe(false);
    });

    it('加载更多改为从第一页重读，不显示后端原文', async () => {
      const result = await firstPage();
      await act(async () => { await result.current.loadDetails('old', true); });
      expect(cursors()).toEqual([null, 'old', null]);
      expect(result.current.detailsError).toBe('');
      expect(result.current.detailsLoadingMore).toBe(false);
      expect(result.current.details?.items.map((item) => item.id)).toEqual([9]);
      expect(result.current.details?.nextCursor).toBe('new');
    });

    it('第一页也读不到时只报这次的原因，已加载的行留着', async () => {
      const result = await firstPage();
      firstPageFails = true;
      await act(async () => { await result.current.loadDetails('old', true); });
      expect(cursors()).toEqual([null, 'old', null]);
      expect(result.current.detailsError).toBe('database is locked');
      expect(result.current.details?.items.map((item) => item.id)).toEqual([1]);
    });

    it('导出途中遇到时按「数据范围已变化」取消', async () => {
      const result = await firstPage();
      windowMoved = false;
      const answer = invokeMock.getMockImplementation()!;
      invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
        const page = await answer(cmd, args);
        windowMoved = true;
        return page;
      });
      await act(async () => {
        await expect(result.current.exportDetailsCsv()).rejects.toThrow('导出期间数据范围或登录状态已变化');
      });
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'export_usage_csv')).toBe(false);
    });
  });
});
