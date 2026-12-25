import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stubWebAnimations } from '../../../tests/webAnimations';
import { RoutingPage } from './RoutingPage';
import * as api from './api';
import type { GatewayStatus, RoutingGroup } from './types';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    gatewayStatus: vi.fn(),
    recentRequests: vi.fn(),
    listRoutingGroups: vi.fn(),
    listProviders: vi.fn(),
    recentRouteDecisions: vi.fn(),
    routingCooldowns: vi.fn(),
    providerHealth: vi.fn(),
    upsertRoutingGroup: vi.fn(),
    deleteRoutingGroup: vi.fn(),
  };
});

const coding: RoutingGroup = {
  id: 'coding',
  name: '编码主力',
  strategy: 'failover',
  members: ['openai/gpt-5', 'deepseek/deepseek-chat'],
  rules: [{ condition: { kind: 'hasImage' }, member: 'openai/gpt-5' }],
  sessionTtlSecs: 3600,
  enabled: true,
};

describe('RoutingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.gatewayStatus).mockRejectedValue(new Error('网关没有开'));
    vi.mocked(api.recentRequests).mockResolvedValue([]);
    vi.mocked(api.listRoutingGroups).mockResolvedValue([coding]);
    vi.mocked(api.listProviders).mockResolvedValue([
      { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', wire: 'responses', models: ['gpt-5'], enabled: true, hasKey: true },
      { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', wire: 'chat', models: ['deepseek-chat', 'deepseek-reasoner'], enabled: true, hasKey: true },
    ]);
    vi.mocked(api.recentRouteDecisions).mockResolvedValue([
      { ts: '2026-10-03T16:00:00Z', requestId: 'r1', group: 'coding', session: 's1', reason: 'failover', detail: '按顺序', chosen: 'deepseek/deepseek-chat', attempts: [{ member: 'openai/gpt-5', outcome: 'failed', status: 429 }, { member: 'deepseek/deepseek-chat', outcome: 'ok', status: 200 }], trace: [
        { member: 'openai/gpt-5', rank: 0, verdict: 'failed', reasons: ['strategy_first', 'rate_limited'], detail: '上游返回 429' },
        { member: 'deepseek/deepseek-chat', rank: 1, verdict: 'chosen', reasons: ['fallback', 'answered'] },
      ] },
    ]);
    vi.mocked(api.routingCooldowns).mockResolvedValue([]);
    vi.mocked(api.providerHealth).mockResolvedValue({ generatedAt: '2026-10-24T00:00:00Z', windowHours: 24, providers: [] });
    vi.mocked(api.upsertRoutingGroup).mockImplementation(async (group) => [group]);
    vi.mocked(api.deleteRoutingGroup).mockResolvedValue([]);
  });

  it('展示组、规则、会话保持与最近决策', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    expect(await screen.findByText('编码主力')).toBeInTheDocument();
    expect(screen.getByText('请求带图片')).toBeInTheDocument();
    expect(screen.getByText('会话保持 1 小时')).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: '最近路由决策' });
    await waitFor(() => expect(within(panel).getByText(/失败已切换 429/)).toBeInTheDocument());
  });

  it('最近决策可展开每个成员为何被选或被跳过', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    const panel = screen.getByRole('region', { name: '最近路由决策' });
    const toggle = await within(panel).findByText('为什么这样选（2 个成员）');
    fireEvent.click(toggle);
    const trace = within(panel).getByRole('list', { name: 'group/coding 成员决策' });
    expect(within(trace).getAllByRole('listitem')[0]).toHaveTextContent('策略首选 · 限流');
  });

  it('冷却中的成员在组卡片与右栏标出，没有时不显示', async () => {
    vi.mocked(api.routingCooldowns).mockResolvedValue([{ member: 'openai/gpt-5', remainingSecs: 45, failures: 2 }]);
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    expect(await screen.findAllByText('冷却中 · 约 45 秒')).toHaveLength(2);
    const panel = screen.getByRole('region', { name: '冷却中的成员' });
    expect(within(panel).getByText('openai/gpt-5')).toBeInTheDocument();
  });

  it('打开时没有冷却，之后成员开始冷却也会被轮询发现', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
      expect(await screen.findByText('编码主力')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: '冷却中的成员' })).not.toBeInTheDocument();
      vi.mocked(api.routingCooldowns).mockResolvedValue([{ member: 'openai/gpt-5', remainingSecs: 30, failures: 1 }]);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await screen.findByRole('region', { name: '冷却中的成员' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('新建路由组：添加成员、规则与会话保持后提交', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    await screen.findByText('编码主力');
    fireEvent.click(screen.getByRole('button', { name: /新建路由组/ }));
    const dialog = screen.getByRole('dialog', { name: '新建路由组' });
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: '便宜' } });
    fireEvent.change(within(dialog).getByLabelText(/^ID/), { target: { value: 'cheap' } });
    fireEvent.change(within(dialog).getByLabelText('选择成员'), { target: { value: 'deepseek/deepseek-chat' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /添加成员/ }));
    fireEvent.change(within(dialog).getByLabelText('选择成员'), { target: { value: 'deepseek/deepseek-reasoner' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /添加成员/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /添加规则/ }));
    fireEvent.change(within(dialog).getByLabelText('规则条件'), { target: { value: 'inputCharsOver' } });
    fireEvent.change(within(dialog).getByLabelText('规则成员'), { target: { value: 'deepseek/deepseek-reasoner' } });
    fireEvent.change(within(dialog).getByLabelText(/^会话保持/), { target: { value: '1800' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertRoutingGroup).toHaveBeenCalledWith({
      id: 'cheap',
      name: '便宜',
      strategy: 'failover',
      members: ['deepseek/deepseek-chat', 'deepseek/deepseek-reasoner'],
      manualMember: null,
      rules: [{ condition: { kind: 'inputCharsOver', chars: 60000 }, member: 'deepseek/deepseek-reasoner' }],
      sessionTtlSecs: 1800,
      enabled: true,
    }));
  });

  it('嵌套组：可把其他启用的路由组加为成员，但不能选自己', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    await screen.findByText('编码主力');
    fireEvent.click(screen.getByRole('button', { name: /新建路由组/ }));
    const dialog = screen.getByRole('dialog', { name: '新建路由组' });
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: '总入口' } });
    fireEvent.change(within(dialog).getByLabelText(/^ID/), { target: { value: 'entry' } });
    fireEvent.change(within(dialog).getByLabelText('选择成员'), { target: { value: 'group/coding' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /添加成员/ }));
    fireEvent.change(within(dialog).getByLabelText('选择成员'), { target: { value: 'deepseek/deepseek-chat' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /添加成员/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertRoutingGroup).toHaveBeenCalledWith(expect.objectContaining({
      id: 'entry',
      members: ['group/coding', 'deepseek/deepseek-chat'],
    })));
  });

  it('嵌套组：编辑时成员候选里没有自己', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    await screen.findByText('编码主力');
    fireEvent.click(screen.getByRole('button', { name: '编辑 编码主力' }));
    const edit = screen.getByRole('dialog');
    const choices = within(edit).getAllByRole('option').map((option) => option.getAttribute('value'));
    expect(choices).toContain('deepseek/deepseek-reasoner');
    expect(choices).not.toContain('group/coding');
  });

  it('按权重：每个成员可设权重并显示占比，只提交非默认权重', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    await screen.findByText('编码主力');
    fireEvent.click(screen.getByRole('button', { name: /新建路由组/ }));
    const dialog = screen.getByRole('dialog', { name: '新建路由组' });
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: '分流' } });
    fireEvent.change(within(dialog).getByLabelText(/^ID/), { target: { value: 'split' } });
    for (const member of ['openai/gpt-5', 'deepseek/deepseek-chat']) {
      fireEvent.change(within(dialog).getByLabelText('选择成员'), { target: { value: member } });
      fireEvent.click(within(dialog).getByRole('button', { name: /添加成员/ }));
    }
    fireEvent.change(within(dialog).getByLabelText(/^分配方式/), { target: { value: 'weighted' } });
    fireEvent.change(within(dialog).getByLabelText('openai/gpt-5 的权重'), { target: { value: '3' } });
    expect(within(dialog).getByText('75%')).toBeInTheDocument();
    expect(within(dialog).getByText('25%')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertRoutingGroup).toHaveBeenCalledWith(expect.objectContaining({
      strategy: 'weighted',
      members: ['openai/gpt-5', 'deepseek/deepseek-chat'],
      weights: { 'openai/gpt-5': 3 },
    })));
  });

  it('固定一个时提交选定成员', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '编辑 编码主力' }));
    const dialog = screen.getByRole('dialog', { name: '编码主力' });
    fireEvent.change(within(dialog).getByLabelText(/^分配方式/), { target: { value: 'manual' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: '只用 deepseek/deepseek-chat' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertRoutingGroup).toHaveBeenCalledWith(expect.objectContaining({ strategy: 'manual', manualMember: 'deepseek/deepseek-chat' })));
  });

  it('移除成员时一并移除指向它的规则', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '编辑 编码主力' }));
    const dialog = screen.getByRole('dialog', { name: '编码主力' });
    fireEvent.click(within(dialog).getByRole('button', { name: '移除 openai/gpt-5' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertRoutingGroup).toHaveBeenCalledWith(expect.objectContaining({ members: ['deepseek/deepseek-chat'], rules: [] })));
  });

  it('改规则时输入框不重建，删掉前一条后后一条还是原来那个', async () => {
    vi.mocked(api.listRoutingGroups).mockResolvedValue([{ ...coding, rules: [
      { condition: { kind: 'hasImage' }, member: 'openai/gpt-5' },
      { condition: { kind: 'inputCharsOver', chars: 100 }, member: 'deepseek/deepseek-chat' },
    ] }]);
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '编辑 编码主力' }));
    const dialog = screen.getByRole('dialog', { name: '编码主力' });
    const chars = within(dialog).getByRole('spinbutton');
    fireEvent.change(chars, { target: { value: '200' } });
    fireEvent.change(chars, { target: { value: '2000' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: '删除规则' })[0]);
    expect(within(dialog).getByRole('spinbutton')).toBe(chars);
    expect(chars).toHaveValue(2000);
  });

  it('保存失败写在抽屉里、已改内容保留，再存成功才关', async () => {
    vi.mocked(api.upsertRoutingGroup).mockRejectedValueOnce('路由组配置写入失败');
    const onNotify = vi.fn();
    render(<RoutingPage onNotify={onNotify} onConfirm={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /编辑/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '编码备用' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('路由组配置写入失败');
    expect(alert.closest('.tl-fold')?.nextElementSibling).toContainElement(screen.getByRole('button', { name: '保存' }));
    expect(onNotify).not.toHaveBeenCalled();
    expect(screen.getByLabelText('名称')).toHaveValue('编码备用');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onNotify).toHaveBeenCalledWith('success', expect.stringContaining('编码备用'));
  });

  it('删除需确认', async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    render(<RoutingPage onNotify={vi.fn()} onConfirm={confirm} />);
    fireEvent.click(await screen.findByRole('button', { name: '删除 编码主力' }));
    await waitFor(() => expect(api.deleteRoutingGroup).toHaveBeenCalledWith('coding'));
  });

  it('第一条请求来了，画面从零高推开，不一帧把下面的路由组挤走', async () => {
    const animations = stubWebAnimations();
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 0, height: 200, width: 0 } as DOMRect);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(api.gatewayStatus).mockResolvedValue({ running: true } as GatewayStatus);
      vi.mocked(api.recentRouteDecisions).mockResolvedValue([]);
      render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
      const card = await screen.findByRole('region', { name: '实时路由' });
      expect(await within(card).findByRole('status')).toBeInTheDocument();

      animations.install();
      vi.mocked(api.recentRouteDecisions).mockResolvedValue([
        { ts: new Date().toISOString(), requestId: 'r2', group: 'coding', session: 's2', reason: 'priority', detail: '按顺序', chosen: 'openai/gpt-5', attempts: [{ member: 'openai/gpt-5', outcome: 'ok', status: 200 }] },
      ]);
      await act(() => vi.advanceTimersByTimeAsync(1_600));
      const picture = within(card).getByRole('img');
      const opening = animations.live().find(({ target }) => target.contains(picture));
      expect(opening?.frames.map(({ height }) => height)).toEqual(['0px', '200px']);
      expect(within(card).queryByRole('status')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      animations.restore();
      box.mockRestore();
    }
  });

  it('回到窗口时立刻重读冷却名单', async () => {
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    await screen.findByText('编码主力');
    expect(api.routingCooldowns).toHaveBeenCalledTimes(1);
    vi.mocked(api.routingCooldowns).mockResolvedValue([{ member: 'openai/gpt-5', remainingSecs: 60, failures: 2 }]);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(api.routingCooldowns).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('region', { name: '冷却中的成员' })).toHaveTextContent('openai/gpt-5');
  });

  it('成员前显示所属供应商的健康圆点', async () => {
    const stats = { requests: 5, ok: 2, successRate: 0.4, p50Ms: 900, p95Ms: 3000, rateLimited: 3, skipped: 0, codes: [{ code: 'rate_limited', count: 3 }], statuses: [], lastOkAt: null, lastFailureAt: null };
    vi.mocked(api.providerHealth).mockResolvedValue({ generatedAt: '2026-10-24T00:00:00Z', windowHours: 24, providers: [
      { provider: 'openai', status: 'down', reasons: ['rate_limited'], stats, models: [], buckets: [], recentFailures: [], cooling: [] },
    ] });
    render(<RoutingPage onNotify={vi.fn()} onConfirm={vi.fn()} />);
    const dot = await screen.findByRole('img', { name: '健康度：故障' });
    expect(dot).toHaveAttribute('title', expect.stringContaining('限流'));
    expect(screen.getAllByRole('img', { name: /健康度/ })).toHaveLength(1);
  });
});
