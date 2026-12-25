import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTps, RequestLogPage, TAIL_INTERVAL_MS, toQuery } from './RequestLogPage';
import { formatLatencyDetailed as formatMs } from '../../utils/format';
import { groupRecords, mockRequestLog } from './requestLogMock';
import type { LedgerRecord, RequestLogQuery, RouteDecision } from './types';
import * as api from './api';
import { contentSamplingApi } from './contentSamplingApi';
import { stubWebAnimations } from '../../../tests/webAnimations';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return { ...actual, requestLog: vi.fn(), exportRequestLog: vi.fn(), providerHealth: vi.fn() };
});
vi.mock('./contentSamplingApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./contentSamplingApi')>();
  return {
    ...actual,
    contentSamplingApi: { status: vi.fn(), set: vi.fn(), read: vi.fn(), remove: vi.fn() },
  };
});

function health(provider: string, status: 'healthy' | 'degraded' | 'down' | 'idle') {
  const stats = { requests: 10, ok: 7, successRate: 0.7, p50Ms: 400, p95Ms: 2000, rateLimited: 3, skipped: 0, codes: [], statuses: [], lastOkAt: null, lastFailureAt: null };
  return { provider, status, reasons: ['rate_limited'], stats, models: [], buckets: [], recentFailures: [], cooling: [] };
}

const NOW = Date.parse('2026-10-24T02:00:00Z');
const base = { agent: 'codex', session: 's1', endpoint: '/v1/responses', requestedModel: 'group/coding', wire: 'chat', stream: true, cacheRead: 0, cacheWrite: 0, group: 'coding' };
const records: LedgerRecord[] = [
  { ...base, ts: '2026-10-24T01:59:01Z', requestId: 'a1', logicalRequestId: 'L1', provider: 'openai', upstreamModel: 'gpt-5', member: 'openai/gpt-5', status: 429, ok: false, input: 0, output: 0, latencyMs: 1000, error: '上游返回 429' },
  { ...base, ts: '2026-10-24T01:59:02Z', requestId: 'a2', logicalRequestId: 'L1', provider: 'deepseek', upstreamModel: 'deepseek-chat', member: 'deepseek/deepseek-chat', status: 200, ok: true, input: 1000, output: 500, latencyMs: 1000, firstTokenMs: 200,
    context: { systemBytes: 100, toolsBytes: 300, historyBytes: 600, toolResultsBytes: 0, attachmentsBytes: 0, messages: 4, toolResults: 0, attachments: 0 } },
  { ...base, ts: '2026-10-24T01:30:00Z', requestId: 'b1', logicalRequestId: 'L2', agent: 'opencode', requestedModel: 'deepseek/deepseek-chat', group: null, provider: 'deepseek', upstreamModel: 'deepseek-chat', status: 200, ok: true, input: 10, output: 20, latencyMs: 400 },
];
const decisions: RouteDecision[] = [{
  ts: '2026-10-24T01:59:02Z', requestId: 'L1', group: 'coding', reason: 'failover', detail: '按顺序', chosen: 'deepseek/deepseek-chat',
  attempts: [{ member: 'openai/gpt-5', outcome: 'failed', status: 429 }, { member: 'deepseek/deepseek-chat', outcome: 'ok', status: 200 }],
  trace: [
    { member: 'openai/gpt-5', rank: 0, verdict: 'failed', reasons: ['strategy_first', 'rate_limited'], detail: '上游返回 429' },
    { member: 'deepseek/deepseek-chat', rank: 1, verdict: 'chosen', reasons: ['fallback', 'answered'] },
  ],
}];

describe('请求日志的分组与格式', () => {
  it('同一逻辑请求的尝试合成一条，首字耗时含前面的重试', () => {
    const [l1, l2] = groupRecords(records, decisions);
    expect(l1.id).toBe('L1');
    expect([l1.retries, l1.switched, l1.status, l1.latencyMs, l1.firstTokenMs]).toEqual([1, true, 200, 2000, 1200]);
    expect(l1.outputTps).toBe(625);
    expect(l1.decision?.chosen).toBe('deepseek/deepseek-chat');
    expect(l2.retries).toBe(0);
  });

  it('筛选映射到查询参数', () => {
    const query = toQuery({ range: '1h', agent: 'codex', provider: '', model: '', status: 'retried', latency: 'gt10', search: '  429 ' }, 50, NOW);
    expect(query).toMatchObject({ since: '2026-10-24T01:00:00.000Z', agent: 'codex', provider: null, status: 'retried', minLatencyMs: 10_000, maxLatencyMs: null, search: '429', offset: 50, limit: 50 });
    expect(toQuery({ range: 'all', agent: '', provider: '', model: '', status: '', latency: '', search: '' }, 0, NOW).since).toBeNull();
    expect([formatMs(850), formatMs(1234), formatMs(42_000), formatMs(null)]).toEqual(['850 ms', '1.23 s', '42.0 s', '—']);
    expect([formatTps(625), formatTps(4.25), formatTps(0)]).toEqual(['625 tok/s', '4.3 tok/s', '—']);
  });
});

/** 等到第一页记录画出来。表格在读取期间就已存在、只有表头，等到表格不等于等到了行。 */
async function findLogRows() {
  const table = await screen.findByRole('table', { name: '网关请求日志' });
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBeGreaterThan(1));
  return within(table).getAllByRole('row');
}

describe('RequestLogPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.requestLog).mockImplementation(async (query: RequestLogQuery) => mockRequestLog(records, decisions, { ...query, since: null }));
    vi.mocked(api.providerHealth).mockResolvedValue({ generatedAt: '2026-10-24T02:00:00Z', windowHours: 24, providers: [health('openai', 'degraded')] });
    vi.mocked(api.exportRequestLog).mockResolvedValue({ message: '已导出 2 条请求', path: '/data/tokenledger_gateway_requests.csv' });
    vi.mocked(contentSamplingApi.status).mockResolvedValue({ mode: 'off', remaining: null, expiresAt: null, agent: null, group: null, failuresOnly: false, sampleIds: [], storedCount: 0, storedBytes: 0, error: null });
  });
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
  });

  it('切换过的请求标出切换，展开后列出尝试顺序、解释链、Token 与 Context', async () => {
    render(<RequestLogPage />);
    const rows = await findLogRows();
    expect(rows[1]).toHaveTextContent('切换 1');
    expect(rows[1]).toHaveTextContent('备选');
    expect(rows[1]).toHaveTextContent('625 tok/s');
    fireEvent.click(within(rows[1]).getByRole('button', { name: /展开/ }));
    const attempts = within(screen.getByRole('region', { name: '尝试顺序' })).getAllByRole('listitem');
    expect(attempts[0]).toHaveTextContent('openai/gpt-5');
    expect(attempts[0]).toHaveTextContent('429 · 失败已切换');
    expect(attempts[1]).toHaveTextContent('首字 200 ms');
    // 尝试行旁带上该供应商当前健康度；没有健康数据的供应商不显示。
    expect(within(attempts[0]).getByRole('img', { name: '健康度：降级' })).toBeInTheDocument();
    expect(within(attempts[1]).queryByRole('img')).toBeNull();
    const trace = within(screen.getByRole('list', { name: 'group/coding 成员决策' })).getAllByRole('listitem');
    expect(trace[0]).toHaveTextContent('限流');
    expect(screen.getByRole('list', { name: 'Context 构成' })).toHaveTextContent('对话历史 60%');
    expect(screen.getByRole('region', { name: 'Token 与费用' })).toHaveTextContent('1.20 s');
  });

  it('筛选与搜索带进查询，搜索防抖', async () => {
    render(<RequestLogPage />);
    await screen.findByRole('table', { name: '网关请求日志' });
    fireEvent.change(screen.getByRole('combobox', { name: '状态' }), { target: { value: 'retried' } });
    await waitFor(() => expect(api.requestLog).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'retried', offset: 0 })));
    fireEvent.change(screen.getByRole('combobox', { name: '客户端或 Agent' }), { target: { value: 'opencode' } });
    expect(await screen.findByText('没有符合条件的请求')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
    fireEvent.change(screen.getByRole('textbox', { name: '搜索请求日志' }), { target: { value: 'L2' } });
    await waitFor(() => expect(api.requestLog).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'L2' })));
    await waitFor(() => expect(within(screen.getByRole('table', { name: '网关请求日志' })).getAllByRole('row')).toHaveLength(2));
  });

  it('筛选变了以后，较慢的旧查询结果不会覆盖新结果', async () => {
    let releaseFirst: (() => void) | undefined;
    vi.mocked(api.requestLog).mockImplementationOnce((query: RequestLogQuery) => new Promise((resolve) => {
      releaseFirst = () => resolve(mockRequestLog(records, decisions, { ...query, since: null }));
    }));
    render(<RequestLogPage />);
    await waitFor(() => expect(releaseFirst).toBeDefined());
    fireEvent.change(screen.getByRole('combobox', { name: '状态' }), { target: { value: 'retried' } });
    await waitFor(() => expect(within(screen.getByRole('table', { name: '网关请求日志' })).getAllByRole('row')).toHaveLength(2));
    await act(async () => { releaseFirst?.(); });
    expect(within(screen.getByRole('table', { name: '网关请求日志' })).getAllByRole('row')).toHaveLength(2);
  });

  it('换筛选时旧行变淡留在原处，读到新结果才换掉；第一次读取期间不画空表头也不下结论', async () => {
    let release: (() => void) | undefined;
    const pending = (query: RequestLogQuery) => new Promise<ReturnType<typeof mockRequestLog>>((resolve) => {
      release = () => resolve({ ...mockRequestLog(records, decisions, { ...query, since: null }), total: 250 });
    });
    vi.mocked(api.requestLog).mockImplementationOnce(pending);
    render(<RequestLogPage />);
    await waitFor(() => expect(release).toBeDefined());
    expect(screen.queryByRole('table', { name: '网关请求日志' })).toBeNull();
    expect(screen.queryByText('没有符合条件的请求')).toBeNull();
    await act(async () => { release?.(); });
    const table = screen.getByRole('table', { name: '网关请求日志' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(table.closest('.tl-held')).not.toHaveAttribute('data-held');

    release = undefined;
    vi.mocked(api.requestLog).mockImplementationOnce(pending);
    fireEvent.change(screen.getByRole('combobox', { name: '状态' }), { target: { value: 'retried' } });
    await waitFor(() => expect(release).toBeDefined());
    expect(screen.getByRole('table', { name: '网关请求日志' })).toBe(table);
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(table.closest('.tl-held')).toHaveAttribute('data-held', 'true');
    // 这时的「下一页」是旧结果的下一页，不拿它去翻新结果。
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));

    await act(async () => { release?.(); });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(table.closest('.tl-held')).not.toHaveAttribute('data-held');
    expect(api.requestLog).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'retried', offset: 0 }));

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(api.requestLog).toHaveBeenCalledWith(expect.objectContaining({ status: 'retried', offset: 50 })));
  });

  it('实时尾随按间隔重新读取，窗口隐藏时跳过', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<RequestLogPage />);
    await screen.findByRole('table', { name: '网关请求日志' });
    fireEvent.click(screen.getByRole('button', { name: '实时尾随' }));
    const before = vi.mocked(api.requestLog).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS); });
    expect(vi.mocked(api.requestLog).mock.calls.length).toBeGreaterThan(before);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const hidden = vi.mocked(api.requestLog).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS * 2); });
    expect(vi.mocked(api.requestLog).mock.calls.length).toBe(hidden);
    visibility.mockRestore();
    expect(screen.getByRole('button', { name: '尾随中' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('尾随新到的一行高亮并把下面的行推开；换条件、翻页读到的不算新到', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const animations = stubWebAnimations();
    animations.install();
    // 每行 40 高，按它在表里的序号排；jsdom 自己不排版。
    const place = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
      const top = 40 * Array.from(this.parentElement?.children ?? []).indexOf(this);
      return { left: 0, right: 800, width: 800, top, bottom: top + 40, height: 40 } as DOMRect;
    });
    let served = records.slice(2);
    vi.mocked(api.requestLog).mockImplementation(async (query: RequestLogQuery) => mockRequestLog(served, decisions, { ...query, since: null }));
    render(<RequestLogPage />);
    const table = await screen.findByRole('table', { name: '网关请求日志' });
    const rows = () => Array.from(table.querySelectorAll<HTMLElement>('tbody > .mw-log-row'));
    const fresh = () => rows().filter((row) => row.classList.contains('is-fresh')).length;
    expect([rows().length, fresh()]).toEqual([1, 0]);

    fireEvent.click(screen.getByRole('button', { name: '实时尾随' }));
    served = records;
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS); });
    expect([rows().length, fresh()]).toEqual([2, 1]);
    expect(rows()[0]).toHaveClass('is-fresh');
    expect(animations.live().map(({ target, frames }) => [rows().indexOf(target as HTMLElement), frames[0].transform ?? `opacity ${frames[0].opacity}`])).toEqual([[0, 'opacity 0'], [1, 'translate(0px, -40px)']]);

    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS); });
    expect(fresh()).toBe(0);
    const played = animations.all().length;
    fireEvent.change(screen.getByRole('combobox', { name: '状态' }), { target: { value: 'retried' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    fireEvent.change(screen.getByRole('combobox', { name: '状态' }), { target: { value: '' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect([rows().length, fresh(), animations.all().length]).toEqual([2, 0, played]);
    place.mockRestore();
    animations.restore();
  });

  it('尾随在页面卸载后不再读取', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { unmount } = render(<RequestLogPage />);
    await screen.findByRole('table', { name: '网关请求日志' });
    fireEvent.click(screen.getByRole('button', { name: '实时尾随' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS); });
    const before = vi.mocked(api.requestLog).mock.calls.length;
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS * 3); });
    expect(vi.mocked(api.requestLog).mock.calls.length).toBe(before);
  });

  it('上一次读取还没返回时，尾随不再发起新的读取', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<RequestLogPage />);
    await screen.findByRole('table', { name: '网关请求日志' });
    let release: (() => void) | undefined;
    vi.mocked(api.requestLog).mockImplementationOnce((query: RequestLogQuery) => new Promise((resolve) => {
      release = () => resolve(mockRequestLog(records, decisions, { ...query, since: null }));
    }));
    fireEvent.click(screen.getByRole('button', { name: '实时尾随' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS); });
    expect(release).toBeDefined();
    const pending = vi.mocked(api.requestLog).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS * 3); });
    expect(vi.mocked(api.requestLog).mock.calls.length).toBe(pending);
    await act(async () => { release?.(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(TAIL_INTERVAL_MS); });
    expect(vi.mocked(api.requestLog).mock.calls.length).toBeGreaterThan(pending);
    expect(within(screen.getByRole('table', { name: '网关请求日志' })).getAllByRole('row')).toHaveLength(3);
  });

  it('导出用当前筛选、不带分页，并提示文件位置', async () => {
    const onNotify = vi.fn();
    render(<RequestLogPage onNotify={onNotify} />);
    await screen.findByRole('table', { name: '网关请求日志' });
    const exportButton = screen.getByRole('button', { name: '导出 CSV' });
    await waitFor(() => expect(exportButton).toBeEnabled());
    fireEvent.click(exportButton);
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('success', '已导出 2 条请求：/data/tokenledger_gateway_requests.csv'));
    const query = vi.mocked(api.exportRequestLog).mock.calls[0][0];
    expect(query).not.toHaveProperty('offset');
    expect(query).not.toHaveProperty('limit');
  });

  it('展开请求信息后可用该会话的工具键打开详情', async () => {
    render(<RequestLogPage />);
    const rows = await findLogRows();
    fireEvent.click(within(rows[1]).getByRole('button', { name: /展开/ }));
    const button = screen.getByRole('button', { name: '打开会话 s1 的详情' });
    fireEvent.click(button);
    expect(window.location.hash).toBe('#session/codex/s1');
    expect(screen.getByText('打开后查看本机完整会话，范围可能超出当前报告或请求。')).toBeInTheDocument();
  });

  it('只有采样 ID 命中当前逻辑请求时才显示内容分区，且展开后仍不自动读取', async () => {
    vi.mocked(contentSamplingApi.status).mockResolvedValue({
      mode: 'next', remaining: 18, expiresAt: null, agent: null, group: null, failuresOnly: false,
      sampleIds: ['L1'], storedCount: 1, storedBytes: 2048, error: null,
    });
    render(<RequestLogPage />);
    const rows = await findLogRows();
    fireEvent.click(within(rows[1]).getByRole('button', { name: /展开/ }));
    expect(await screen.findByRole('region', { name: '采样内容' })).toBeInTheDocument();
    expect(contentSamplingApi.read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '读取样本' }));
    await waitFor(() => expect(contentSamplingApi.read).toHaveBeenCalledWith('L1'));
    fireEvent.click(screen.getByRole('button', { name: /收起/ }));
    expect(screen.queryByRole('region', { name: '采样内容' })).not.toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('table', { name: '网关请求日志' })).getAllByRole('row')[2].querySelector('button')!);
    expect(screen.queryByRole('region', { name: '采样内容' })).not.toBeInTheDocument();
  });
});
