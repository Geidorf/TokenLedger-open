import { act, renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetailFilters, EntityDashboard, EntityDashboardQuery, StatsMeta } from '../types';
import { useEntityDashboard } from './useEntityDashboard';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const SUMMARY = {
  totalTokens: 120, inputTokens: 100, outputTokens: 20, cachedTokens: 30, totalCost: 1, totalRequests: 2, avgTokensPerReq: 60,
};

/** 按请求原样回声的看板：合约校验认的是范围、筛选与对象都对得上。 */
function dashboardFor({ entity, scope, ...query }: EntityDashboardQuery): EntityDashboard {
  const meta = { source: scope, query, entity } as unknown as StatsMeta;
  return {
    status: 'ok',
    entity: entity as unknown as EntityDashboard['entity'],
    summary: SUMMARY,
    comparison: null,
    composition: { tools: [], models: [], machines: [] },
    heatmap: {},
    historyPage: {
      status: 'ok', items: [], nextCursor: null, hasMore: false, totalCount: 0, filteredSummary: SUMMARY,
      availableFilters: { tools: [], models: [], machines: [] }, granularity: 'request', meta,
    },
    granularity: 'request',
    meta,
  };
}

const requests: { query: EntityDashboardQuery; resolve: (value: EntityDashboard) => void; reject: (reason: unknown) => void }[] = [];
const NO_FILTERS: DetailFilters = { tools: [], models: [], machines: [], search: '' };
const currentTimezone = () => 'Asia/Shanghai';

beforeEach(() => {
  requests.length = 0;
  vi.mocked(invoke).mockReset().mockImplementation((_command, args) => new Promise((resolve, reject) => {
    requests.push({ query: (args as { query: EntityDashboardQuery }).query, resolve: resolve as (value: EntityDashboard) => void, reject });
  }));
});

function renderEntity() {
  return renderHook(() => useEntityDashboard({
    dataScope: 'local',
    range: 'today',
    deviceFilter: 'all_cloud',
    activeTab: 'dashboard',
    detailFilters: NO_FILTERS,
    setDetailFilters: vi.fn(),
    stats: null,
    currentTimezone,
    setMessage: vi.fn(),
    changeTab: vi.fn(),
  }));
}

/** 答复最近一次读取。 */
async function answer() {
  const request = requests[requests.length - 1];
  await act(async () => { request.resolve(dashboardFor(request.query)); });
}

describe('useEntityDashboard 的结果只算在它回答的那个对象头上', () => {
  it('点进另一个对象后，旧对象的数字不会挂在新对象名下', async () => {
    const { result } = renderEntity();
    act(() => result.current.openEntity('tool', 'claude'));
    await answer();
    expect(result.current.entityDashboard?.entity).toEqual({ kind: 'tool', id: 'claude' });

    act(() => result.current.openNestedEntity('model', 'gpt-5-codex', 'claude'));
    expect(result.current.entitySelection).toMatchObject({ kind: 'model', name: 'gpt-5-codex' });
    expect(result.current.entityDashboard).toBeNull();
    expect(result.current.entityLoading).toBe(true);

    await answer();
    expect(result.current.entityDashboard?.entity).toEqual({ kind: 'model', id: 'gpt-5-codex' });
    expect(result.current.entityLoading).toBe(false);
  });

  it('重试期间上一次的错误先留着，读到了才换掉；换了对象不再显示它', async () => {
    const { result } = renderEntity();
    act(() => result.current.openEntity('tool', 'claude'));
    await act(async () => { requests[0].reject('数据库忙'); });
    await waitFor(() => expect(result.current.entityError).toEqual({ text: '数据库忙' }));

    act(() => result.current.setEntityRetryNonce((nonce) => nonce + 1));
    expect(result.current.entityLoading).toBe(true);
    expect(result.current.entityError).toEqual({ text: '数据库忙' });

    await answer();
    expect(result.current.entityError).toBeNull();
    expect(result.current.entityDashboard?.entity).toEqual({ kind: 'tool', id: 'claude' });

    act(() => result.current.openNestedEntity('model', 'gpt-5-codex'));
    await act(async () => { requests[requests.length - 1].reject('数据库忙'); });
    expect(result.current.entityError).toEqual({ text: '数据库忙' });
    act(() => result.current.openNestedEntity('tool', 'claude'));
    expect(result.current.entityError).toBeNull();
  });
});
