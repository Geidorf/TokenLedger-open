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

describe('换条件时旧明细留在原位', () => {
  const localProps = { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null };
  /** 每次请求停在这里，由用例决定什么时候、用什么结果放行。 */
  let pending: Array<(outcome?: Error) => Promise<void>>;

  beforeEach(() => {
    pending = [];
    invokeMock.mockReset();
    invokeMock.mockImplementation((_cmd: string, args: { query: Record<string, unknown> }) => {
      const { scope: _scope, cursor, limit, ...echo } = args.query;
      const first = Number(cursor ?? 0);
      const next = first + Number(limit);
      return new Promise((resolve, reject) => {
        pending.push((outcome) => act(async () => {
          if (outcome) reject(outcome);
          else resolve({
            items: Array.from({ length: Number(limit) }, (_, index) => ({ id: first + index, tool: 'codex', model: 'm', inputTokens: 1, outputTokens: 1, cost: 0, timestamp: '', sessionId: '', machineId: '' })),
            nextCursor: String(next),
            hasMore: true,
            totalCount: 999,
            filteredSummary: {},
            availableFilters: { tools: [], models: [], machines: [] },
            granularity: 'request',
            meta: { query: echo },
          });
        }));
      });
    });
  });

  async function firstPage(initialProps: Parameters<typeof useUsageDetails>[0]) {
    const view = renderHook((props) => useUsageDetails(props), { initialProps });
    act(() => { void view.result.current.loadDetails(); });
    await pending.shift()!();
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
    await pending.shift()!();
    expect(result.current.detailsLoading).toBe(false);
    expect(result.current.details?.meta?.query?.tools).toEqual(['codex']);

    rerender({ ...localProps, range: 'today' as RangeKey });
    act(() => { void result.current.loadDetails(); });
    expect(result.current.details).not.toBeNull();
    await pending.shift()!(new Error('database is locked'));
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

  it('新条件的第一页还没到就要下一页：不拿旧游标去接，读的仍是新条件的第一页', async () => {
    const { result } = await firstPage(localProps);
    act(() => { result.current.updateDetailFilter('tools', ['codex']); });
    act(() => { void result.current.loadDetails(); });
    act(() => { void result.current.loadDetails('50', true); });
    const reads = pending.splice(0);
    expect(invokeMock).toHaveBeenLastCalledWith('get_usage_details', { query: expect.objectContaining({ tools: ['codex'], cursor: null }) });
    for (const answer of reads) await answer();
    expect(result.current.details?.items.map((item) => item.id)).toEqual(Array.from({ length: 50 }, (_, index) => index));
    expect(result.current.details?.meta?.query?.tools).toEqual(['codex']);
    expect(result.current.detailsLoading || result.current.detailsLoadingMore).toBe(false);
  });

  it('条件没变再读一次（切回这一页）：不进加载中，正在翻的下一页照样接上', async () => {
    const { result } = await firstPage(localProps);
    act(() => { void result.current.loadDetails('50', true); });
    act(() => { void result.current.loadDetails(); });
    const [more, again] = pending.splice(0);
    expect(result.current.detailsLoading).toBe(false);
    await again();
    expect(result.current.detailsUpdate).toBeNull();
    expect(result.current.detailsLoadingMore).toBe(true);
    await more();
    expect(result.current.details?.items).toHaveLength(100);
    expect(result.current.detailsLoadingMore).toBe(false);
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

  const saved = { fileName: 'tokenledger-records-2026-07.csv', path: '/d/tokenledger-records-2026-07.csv', records: 2 };
  const localProps = { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null };

  it('把列表当前的查询原样交给后端，一次写完、不逐页取', async () => {
    invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
      if (cmd === 'export_usage_csv') return saved;
      const { scope: _scope, cursor: _cursor, limit: _limit, ...echo } = args.query!;
      return detailsPage(1, 'c1', echo);
    });
    const { result } = renderHook(() => useUsageDetails(localProps));
    act(() => result.current.setDetailFilters({ tools: ['codex'], models: ['gpt-5'], machines: ['Studio'], search: 'abc', providers: ['relay'] }));
    await act(async () => { await result.current.loadDetails(); });
    await act(async () => { await expect(result.current.exportDetailsCsv()).resolves.toEqual(saved); });
    const query = (cmd: string) => (invokeMock.mock.calls.find(([name]) => name === cmd)?.[1] as { query: Record<string, unknown> }).query;
    const { cursor: _cursor, limit: _limit, ...listed } = query('get_usage_details');
    expect(query('export_usage_csv')).toEqual(listed);
    expect(listed).toMatchObject({ scope: 'local', range: 'month', tools: ['codex'], models: ['gpt-5'], machines: ['Studio'], search: 'abc', providers: ['relay'] });
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).toEqual(['get_usage_details', 'export_usage_csv']);
    expect(result.current.detailsExporting).toBe(false);
  });

  it('导出途中扫描入库不作废这次导出', async () => {
    let finish: (value: unknown) => void = () => {};
    invokeMock.mockImplementation(async (cmd: string, args: { query?: Record<string, unknown> }) => {
      if (cmd === 'export_usage_csv') return new Promise((resolve) => { finish = resolve; });
      const { scope: _scope, cursor: _cursor, limit: _limit, ...echo } = args.query!;
      return detailsPage(1, null, echo);
    });
    const { result } = renderHook(() => useUsageDetails(localProps));
    await act(async () => { await result.current.loadDetails(); });
    let exported: Promise<unknown> = Promise.resolve();
    act(() => { exported = result.current.exportDetailsCsv(); });
    await act(async () => { await result.current.refreshDetails(); });
    await act(async () => { finish(saved); await expect(exported).resolves.toEqual(saved); });
  });

  it.each([
    ['export_session_changed', '云端账号已变化'],
    ['export_pages_inconsistent', '明细分页异常'],
    ['export_unsupported', '不支持完整消耗明细'],
    ['disk full', 'disk full'],
  ])('后端原因 %s 说成人话', async (reason, text) => {
    invokeMock.mockRejectedValue(reason);
    const { result } = renderHook(() => useUsageDetails(cloudMonthProps));
    await act(async () => { await expect(result.current.exportDetailsCsv()).rejects.toThrow(text); });
    expect(result.current.detailsExporting).toBe(false);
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
  });
});

describe('useUsageDetails 后台更新', () => {
  let total: number;
  let hold: ((value: unknown) => void) | null;
  let holding: boolean;

  function page(query: Record<string, unknown>) {
    const { scope: _scope, cursor, limit: _limit, ...echo } = query;
    const id = cursor ? 1 : total;
    return {
      items: [{ id, tool: 'codex', model: 'm', inputTokens: 1, outputTokens: 1, cachedTokens: 0, cost: 0, timestamp: '2026-07-15T14:00:00+08:00', sessionId: 's', machineId: 'm' }],
      nextCursor: cursor ? null : 'c1',
      hasMore: !cursor,
      totalCount: total,
      filteredSummary: { totalRequests: total },
      availableFilters: { tools: [], models: [], machines: [] },
      granularity: 'request',
      meta: { query: echo },
    };
  }

  beforeEach(() => {
    total = 10;
    hold = null;
    holding = false;
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (_cmd: string, args: { query: Record<string, unknown> }) => {
      const response = page(args.query);
      if (holding) await new Promise((resolve) => { hold = resolve; });
      return response;
    });
  });

  async function loaded() {
    const view = renderHook((props) => useUsageDetails(props), {
      initialProps: { ...cloudMonthProps, dataScope: 'local' as DataScope, stats: null as StatsData | null },
    });
    await act(async () => { await view.result.current.loadDetails(); });
    return view;
  }

  it('旧内容一直在，新的第一页另外放着，点了才换', async () => {
    const { result } = await loaded();
    const before = result.current.details;
    total = 12;
    holding = true;
    let refreshing: Promise<void> = Promise.resolve();
    act(() => { refreshing = result.current.refreshDetails(); });
    expect(result.current.details).toBe(before);
    expect(result.current.detailsLoading).toBe(false);
    await act(async () => { hold?.(null); await refreshing; });
    expect(result.current.details).toBe(before);
    expect(result.current.detailsUpdate?.totalCount).toBe(12);
    act(() => result.current.applyDetailsUpdate());
    expect(result.current.details?.totalCount).toBe(12);
    expect(result.current.detailsUpdate).toBeNull();
  });

  it('没有新内容时不提示', async () => {
    const { result } = await loaded();
    await act(async () => { await result.current.loadDetails('c1', true); });
    expect(result.current.details?.items).toHaveLength(2);
    await act(async () => { await result.current.refreshDetails(); });
    expect(result.current.detailsUpdate).toBeNull();
    expect(result.current.details?.items).toHaveLength(2);
  });

  it('改了范围后，旧范围晚到的更新不出现，也不盖掉新结果', async () => {
    const { result, rerender } = await loaded();
    total = 12;
    holding = true;
    let refreshing: Promise<void> = Promise.resolve();
    act(() => { refreshing = result.current.refreshDetails(); });
    holding = false;
    total = 3;
    rerender({ ...cloudMonthProps, dataScope: 'local', stats: null, range: 'today' });
    await act(async () => { await result.current.loadDetails(); });
    await act(async () => { hold?.(null); await refreshing; });
    expect(result.current.detailsUpdate).toBeNull();
    expect(result.current.details?.totalCount).toBe(3);
  });

  it('换上新的第一页后，在途的「加载更多」不会接到后面', async () => {
    const { result } = await loaded();
    total = 12;
    await act(async () => { await result.current.refreshDetails(); });
    holding = true;
    let more: Promise<void> = Promise.resolve();
    act(() => { more = result.current.loadDetails('c1', true); });
    act(() => result.current.applyDetailsUpdate());
    expect(result.current.detailsLoadingMore).toBe(false);
    await act(async () => { hold?.(null); await more; });
    expect(result.current.details?.items.map((item) => item.id)).toEqual([12]);
  });

  it('后台读取失败时正在看的内容不变，也不报错', async () => {
    const { result } = await loaded();
    invokeMock.mockRejectedValue('database is locked');
    await act(async () => { await result.current.refreshDetails(); });
    expect(result.current.details?.totalCount).toBe(10);
    expect(result.current.detailsError).toBe('');
  });

  it('还没有内容时照常读取', async () => {
    const { result } = renderHook(() => useUsageDetails({ ...cloudMonthProps, dataScope: 'local', stats: null }));
    await act(async () => { await result.current.refreshDetails(); });
    expect(result.current.details?.totalCount).toBe(10);
  });
});
