import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import type { LogHistoryItem } from '../../types';
import SessionDetailPage from './SessionDetailPage';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../../components/EChart', () => ({
  EChart: ({ ariaLabel }: { ariaLabel?: string }) => <div data-testid={`echart-${ariaLabel}`} />,
}));

function row(id: number, patch: Partial<LogHistoryItem> = {}): LogHistoryItem {
  return {
    id, tool: 'claude', model: 'model-a', inputTokens: 1000, outputTokens: 500, cachedTokens: 0, cost: 0.1,
    timestamp: `2026-07-15T06:${String(id).padStart(2, '0')}:00.000Z`, sessionId: 'sess-1', machineId: 'pc', granularity: 'request', ...patch,
  };
}

const rows = [row(1), row(2, { model: 'model-b', cost: 0.9, latencyMs: 2000 }), row(3, { cost: 0.3 })];

function mockBackend(peerSessions: unknown[] = [{ id: 'sess-2', tool: 'claude', tokens: 1500, requests: 1, cost: 0.5 }]) {
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    if (cmd === 'get_usage_details') return { items: [...rows].reverse(), hasMore: false, nextCursor: null, totalCount: rows.length, filteredSummary: {}, availableFilters: { tools: [], models: [], machines: [] }, granularity: 'request' };
    if (cmd === 'get_local_behavior_analysis') return { meta: { start: '2026-06-16', end: '2026-07-15', sessionsTruncated: false }, sessions: peerSessions };
    return undefined;
  });
}

describe('SessionDetailPage', () => {
  beforeEach(() => { vi.mocked(invoke).mockReset(); });

  it('显示概要、同类对比、最贵请求与时间线', async () => {
    mockBackend();
    const onOpenRequests = vi.fn();
    render(<SessionDetailPage sessionRef={{ sessionId: 'sess-1', tool: 'claude' }} timezone="Asia/Shanghai" onBack={vi.fn()} onOpenRequests={onOpenRequests} />);
    expect(await screen.findByText('逐条时间线')).toBeTruthy();
    expect(screen.getAllByText('≈$1.30').length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText('×2.6')).toBeTruthy());
    expect(screen.getAllByText('切换')).toHaveLength(2);
    const top = screen.getByRole('heading', { name: /费用最高的记录/ }).closest('section')!;
    expect(top.querySelector('.session-detail-top button')?.textContent).toContain('≈$0.9000');
    fireEvent.click(screen.getByRole('button', { name: /在明细中查看/ }));
    expect(onOpenRequests).toHaveBeenCalledWith({ sessionId: 'sess-1', tool: 'claude', range: { start: '2026-07-15', end: '2026-07-15' } });
    expect(screen.getByText(/没有经过本机网关的请求/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /逐轮分析/ })).toBeTruthy();
  });

  it('没有同类会话时说明原因', async () => {
    mockBackend([]);
    render(<SessionDetailPage sessionRef={{ sessionId: 'sess-1', tool: 'claude' }} timezone="UTC" onBack={vi.fn()} onOpenRequests={vi.fn()} />);
    expect(await screen.findByText('这段时间没有同一工具的其他会话可比。')).toBeTruthy();
  });

  it('找不到会话时显示空状态，返回按钮可用', async () => {
    vi.mocked(invoke).mockResolvedValue({ items: [], hasMore: false, nextCursor: null, totalCount: 0, filteredSummary: {}, availableFilters: { tools: [], models: [], machines: [] }, granularity: 'request' });
    const onBack = vi.fn();
    render(<SessionDetailPage sessionRef={{ sessionId: 'gone', tool: null }} timezone="UTC" onBack={onBack} onOpenRequests={vi.fn()} />);
    expect(await screen.findByText('找不到这个会话')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /返回会话列表/ }));
    expect(onBack).toHaveBeenCalled();
  });

  it('读满上限仍没找到时不说会话不存在', async () => {
    vi.mocked(invoke).mockResolvedValue({ items: [row(1, { sessionId: 'sess-10' })], hasMore: true, nextCursor: 'more', totalCount: 9999, filteredSummary: {}, availableFilters: { tools: [], models: [], machines: [] }, granularity: 'request' });
    render(<SessionDetailPage sessionRef={{ sessionId: 'sess-1', tool: 'claude' }} timezone="UTC" onBack={vi.fn()} onOpenRequests={vi.fn()} />);
    expect(await screen.findByText('没能读完这个会话')).toBeTruthy();
    expect(screen.queryByText('找不到这个会话')).toBeNull();
  });

  it('读取失败时可重新读取', async () => {
    mockBackend();
    vi.mocked(invoke).mockRejectedValueOnce(new Error('boom'));
    render(<SessionDetailPage sessionRef={{ sessionId: 'sess-1', tool: 'claude' }} timezone="UTC" onBack={vi.fn()} onOpenRequests={vi.fn()} />);
    expect(await screen.findByText('读取会话失败')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /重新读取/ }));
    expect(await screen.findByText('逐条时间线')).toBeTruthy();
  });

  it('重新读取时留着已经读到的内容，读到新结果再换', async () => {
    mockBackend();
    render(<SessionDetailPage sessionRef={{ sessionId: 'sess-1', tool: 'claude' }} timezone="Asia/Shanghai" onBack={vi.fn()} onOpenRequests={vi.fn()} />);
    const timeline = await screen.findByText('逐条时间线');
    await screen.findByText('×2.6');

    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const answer = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, args) => { await gate; return answer(cmd, args); });
    const again = screen.getByRole('button', { name: /重新读取/ });
    again.focus();
    fireEvent.click(again);
    expect(again).toHaveAttribute('aria-disabled', 'true');
    expect(again).toHaveFocus();
    expect(timeline).toBeInTheDocument();
    expect(screen.getByText('×2.6')).toBeInTheDocument();

    release();
    await waitFor(() => expect(again).not.toHaveAttribute('aria-disabled'));
    expect(screen.getByText('逐条时间线')).toBe(timeline);
  });

  it('换到另一个会话时不把刚才那个会话的数字留在新标题下', async () => {
    mockBackend();
    const page = (sessionId: string) => <SessionDetailPage sessionRef={{ sessionId, tool: 'claude' }} timezone="Asia/Shanghai" onBack={vi.fn()} onOpenRequests={vi.fn()} />;
    const view = render(page('sess-1'));
    await screen.findByText('逐条时间线');
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
    view.rerender(page('sess-2'));
    expect(screen.queryByText('逐条时间线')).toBeNull();
    expect(screen.queryByText('≈$1.30')).toBeNull();
  });

  it('在同一份列表里前后翻会话，只翻页不留历史，到头就停', async () => {
    mockBackend();
    window.history.replaceState(null, '', '/#session/claude/sess-1');
    const siblings = [{ sessionId: 'sess-1', tool: 'claude' }, { sessionId: 'sess-2', tool: 'claude' }];
    const before = window.history.length;
    render(<SessionDetailPage sessionRef={siblings[0]} siblings={siblings} timezone="UTC" onBack={vi.fn()} onOpenRequests={vi.fn()} />);
    await screen.findByText('逐条时间线');
    expect(screen.getByText('1 / 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '上一个会话' }));
    expect(window.location.hash).toBe('#session/claude/sess-1');
    fireEvent.click(screen.getByRole('button', { name: '下一个会话' }));
    expect(window.location.hash).toBe('#session/claude/sess-2');
    expect(window.history.length).toBe(before);
    window.history.replaceState(null, '', '/');
  });

  it('会话有一部分在对比窗口之外时，标题只写花了多少，不接倍数', async () => {
    mockBackend();
    const view = render(<SessionDetailPage sessionRef={{ sessionId: 'sess-1', tool: 'claude' }} timezone="Asia/Shanghai" onBack={vi.fn()} onOpenRequests={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: /这个会话花了 ≈\$1\.30，是同类平均的 2\.6 倍/ })).toBeTruthy();
    view.unmount();

    const long = [row(1, { timestamp: '2026-05-01T06:00:00.000Z', cost: 99 }), ...rows.slice(1)];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'get_usage_details') return { items: [...long].reverse(), hasMore: false, nextCursor: null, totalCount: long.length, filteredSummary: {}, availableFilters: { tools: [], models: [], machines: [] }, granularity: 'request' };
      if (cmd === 'get_local_behavior_analysis') return { meta: { start: '2026-06-16', end: '2026-07-15', sessionsTruncated: false }, sessions: [{ id: 'sess-2', tool: 'claude', tokens: 1500, requests: 1, cost: 0.5 }] };
      return undefined;
    });
    render(<SessionDetailPage sessionRef={{ sessionId: 'sess-1', tool: 'claude' }} timezone="Asia/Shanghai" onBack={vi.fn()} onOpenRequests={vi.fn()} />);
    await screen.findByText('×2.4');
    expect(screen.getByRole('heading', { name: '这个会话花了 ≈$100.20' })).toBeTruthy();
  });
});
