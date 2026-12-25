import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayPage } from './GatewayPage';
import * as api from './api';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    gatewayStatus: vi.fn(),
    listProviders: vi.fn(),
    listRoutingGroups: vi.fn(),
    recentRequests: vi.fn(),
    recentRouteDecisions: vi.fn(),
    revealLocalToken: vi.fn(),
    contentSamplingStatus: vi.fn(),
  };
});

describe('GatewayPage', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, { clipboard: { writeText } });
    vi.mocked(api.gatewayStatus).mockResolvedValue({ paused: false, running: true, port: 3462, baseUrl: 'http://127.0.0.1:3462/v1', tokenHint: 'tl-…9e1a', error: null, providerCount: 1, enabledCount: 1 });
    vi.mocked(api.listProviders).mockResolvedValue([{ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', wire: 'chat', models: ['deepseek-chat'], enabled: true, hasKey: true }]);
    vi.mocked(api.listRoutingGroups).mockResolvedValue([{ id: 'coding', name: '编码', strategy: 'failover', members: ['deepseek/deepseek-chat'], rules: [], sessionTtlSecs: 3600, enabled: true }]);
    vi.mocked(api.recentRequests).mockResolvedValue([{ ts: '2026-10-03T16:00:00Z', requestId: 'r1', agent: 'codex', session: null, endpoint: '/v1/responses', provider: 'deepseek', requestedModel: 'group/coding', upstreamModel: 'deepseek-chat', wire: 'chat', stream: true, status: 200, ok: true, input: 1000, output: 500, cacheRead: 4000, cacheWrite: 0, latencyMs: 1200, group: 'coding', member: 'deepseek/deepseek-chat' }]);
    vi.mocked(api.contentSamplingStatus).mockResolvedValue({ mode: 'off', remaining: null, expiresAt: null, agent: null, group: null, failuresOnly: false, sampleIds: [], storedCount: 0, storedBytes: 0, error: null });
    vi.mocked(api.recentRouteDecisions).mockResolvedValue([{ ts: '2026-10-03T16:00:00Z', requestId: 'r1', group: 'coding', reason: 'rule', detail: '含图片输入', chosen: 'deepseek/deepseek-chat', attempts: [{ member: 'deepseek/deepseek-chat', outcome: 'ok', status: 200 }], trace: [
      { member: 'deepseek/deepseek-chat', rank: 0, verdict: 'chosen', reasons: ['rule_match', 'answered'], detail: '含图片输入' },
      { member: 'openai/gpt-5', rank: 1, verdict: 'not_reached', reasons: ['fallback', 'not_reached'] },
    ] }]);
  });

  it('组请求的实际转发旁显示路由原因，点开列出每个成员', async () => {
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    const open = await screen.findByRole('button', { name: '查看路由原因' });
    expect(open).toHaveTextContent('命中规则');
    fireEvent.click(open);
    const items = within(screen.getByRole('list', { name: 'group/coding 成员决策' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('含图片输入');
    expect(items[1]).toHaveTextContent('未轮到');
    fireEvent.click(screen.getByRole('button', { name: '收起路由原因' }));
    expect(screen.queryByRole('list', { name: 'group/coding 成员决策' })).not.toBeInTheDocument();
  });

  it('状态行显示「当前并发 / 上限」：占满时换警示并写出后果，字段缺失或没在监听时不显示', async () => {
    const running = { paused: false, running: true, port: 3462, baseUrl: 'http://127.0.0.1:3462/v1', tokenHint: 'tl-…9e1a', error: null, providerCount: 1, enabledCount: 1 };
    // 旧版后端没有这两个字段：不显示。
    const first = render(<GatewayPage onOpenRouting={vi.fn()} />);
    expect(await screen.findByText('运行中')).toBeInTheDocument();
    expect(screen.queryByText(/当前并发/)).not.toBeInTheDocument();
    first.unmount();

    vi.mocked(api.gatewayStatus).mockResolvedValue({ ...running, activeRequests: 2, maxActiveRequests: 8 });
    const second = render(<GatewayPage onOpenRouting={vi.fn()} />);
    const normal = await screen.findByText('当前并发 2 / 8');
    expect(normal).not.toHaveAttribute('data-full');
    expect(normal.closest('[role="status"]')).not.toBeNull();

    // 点「刷新」重读：占满。
    vi.mocked(api.gatewayStatus).mockResolvedValue({ ...running, activeRequests: 8, maxActiveRequests: 8 });
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    const full = await screen.findByText('当前并发 8 / 8，已满：新请求会收到 503，稍后重试');
    expect(full).toHaveAttribute('data-full');
    expect(full).toHaveClass('is-full');
    second.unmount();

    vi.mocked(api.gatewayStatus).mockResolvedValue({ ...running, running: false, baseUrl: null, activeRequests: 0, maxActiveRequests: 8 });
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    expect(await screen.findByText('未运行')).toBeInTheDocument();
    expect(screen.queryByText(/当前并发/)).not.toBeInTheDocument();
  });

  it('读不到路由决策时页面照常显示，不出原因按钮', async () => {
    vi.mocked(api.recentRouteDecisions).mockRejectedValue(new Error('boom'));
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    expect(await screen.findByRole('table', { name: '最近请求' })).toHaveTextContent('deepseek/deepseek-chat');
    expect(screen.queryByRole('button', { name: '查看路由原因' })).not.toBeInTheDocument();
  });

  it('显示运行状态、3462 地址与 token 尾号', async () => {
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    // 三处都等：`findAllByText` 只保证**它那一个**元素到了，同一批异步渲染的另外两块完全可能
    // 还没落地。原先第二、三行是同步 `getByText`，在机器忙的时候会间歇失败（只在全量跑里见过）。
    expect((await screen.findAllByText('http://127.0.0.1:3462/v1')).length).toBeGreaterThan(0);
    expect(await screen.findByText('运行中')).toBeInTheDocument();
    expect(await screen.findByText('tl-…9e1a')).toBeInTheDocument();
  });

  it('复制示例代码只含占位符', async () => {
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    await screen.findByText('运行中');
    fireEvent.click(screen.getByRole('button', { name: '复制示例代码' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copied = String(writeText.mock.calls[0][0]);
    expect(copied).toContain('$TOKENLEDGER_TOKEN');
    expect(copied).toContain('http://127.0.0.1:3462/v1/responses');
    expect(copied).toContain('group/coding');
  });

  it('点击「复制 token」才读取完整 token，写入剪贴板后提示已复制且不显示在页面', async () => {
    const token = 'tl-0123456789abcdef0123456789abcdef9e1a';
    vi.mocked(api.revealLocalToken).mockResolvedValue(token);
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    await screen.findByText('运行中');
    expect(api.revealLocalToken).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '复制本地 token' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(token));
    expect(api.revealLocalToken).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('已复制')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(token);
  });

  it('复制带 token 的完整示例：剪贴板含 token，页面示例仍只用占位符', async () => {
    const token = 'tl-0123456789abcdef0123456789abcdef9e1a';
    vi.mocked(api.revealLocalToken).mockResolvedValue(token);
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    await screen.findByText('运行中');
    fireEvent.click(screen.getByRole('button', { name: '复制带 token 的完整示例' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copied = String(writeText.mock.calls[0][0]);
    expect(copied).toContain(`Bearer ${token}`);
    expect(copied).not.toContain('$TOKENLEDGER_TOKEN');
    expect(document.querySelector('pre')?.textContent).toContain('$TOKENLEDGER_TOKEN');
    expect(document.body.textContent).not.toContain(token);
  });

  it('读取 token 失败时提示原因、不写剪贴板', async () => {
    vi.mocked(api.revealLocalToken).mockRejectedValue('网关设置只允许主窗口调用。');
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    await screen.findByText('运行中');
    fireEvent.click(screen.getByRole('button', { name: '复制本地 token' }));
    expect(await screen.findByText('复制失败：网关设置只允许主窗口调用。')).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();

    // 原因一直留到下一次有结果，成功了才收走。
    vi.mocked(api.revealLocalToken).mockResolvedValue('tl-0123');
    fireEvent.click(screen.getByRole('button', { name: '复制本地 token' }));
    expect(screen.getByText('复制失败：网关设置只允许主窗口调用。')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/复制失败/)).not.toBeInTheDocument());
  });

  it('模型目录含路由组，最近请求有效 Token 只算输入加输出', async () => {
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    const table = await screen.findByRole('table', { name: '最近请求' });
    await waitFor(() => expect(table.querySelectorAll('tbody tr')).toHaveLength(1));
    const cells = table.querySelectorAll('tbody td');
    expect(cells[5].textContent).toBe('1.5K');
    expect(screen.getAllByText('group/coding').length).toBeGreaterThan(0);
  });

  it('第一次读到之前不说「还没有可用模型」「还没有经过网关的请求」，读到确实没有才说', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(api.gatewayStatus).mockImplementation(async () => { await gate; return { paused: false, running: false, port: 3462, baseUrl: null, tokenHint: null, error: null, providerCount: 0, enabledCount: 0 }; });
    vi.mocked(api.listProviders).mockImplementation(async () => { await gate; return []; });
    vi.mocked(api.listRoutingGroups).mockImplementation(async () => { await gate; return []; });
    vi.mocked(api.recentRequests).mockImplementation(async () => { await gate; return []; });
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    expect(screen.getByText('读取网关状态…')).toHaveClass('tl-late');
    expect(screen.queryByText('还没有可用模型')).toBeNull();
    expect(screen.queryByText('还没有经过网关的请求')).toBeNull();
    expect(screen.queryByText(/启用至少一个供应商后自动启动/)).toBeNull();

    release();
    expect(await screen.findByText('还没有可用模型')).toBeInTheDocument();
    expect(screen.getByText('还没有经过网关的请求')).toBeInTheDocument();
    expect(screen.queryByText('读取网关状态…')).toBeNull();
  });

  it('暂停时写「已暂停」，不说成没启动', async () => {
    vi.mocked(api.gatewayStatus).mockResolvedValue({ ...await api.gatewayStatus(), running: false, paused: true, baseUrl: null, tokenHint: null });
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    expect(await screen.findByText('已暂停')).toBeInTheDocument();
    expect(screen.queryByText('未运行')).toBeNull();
  });

  it('网关未运行时提示自动启动条件', async () => {
    vi.mocked(api.gatewayStatus).mockResolvedValue({ paused: false, running: false, port: 3462, baseUrl: null, tokenHint: null, error: null, providerCount: 0, enabledCount: 0 });
    render(<GatewayPage onOpenRouting={vi.fn()} />);
    expect(await screen.findByText(/启用至少一个供应商后自动启动/)).toBeInTheDocument();
  });
});
