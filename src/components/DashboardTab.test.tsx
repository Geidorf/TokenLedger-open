import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DashboardTab } from './DashboardTab';
import type { ModelStat, QuotaProviderEnvelope, StatsData } from '../types';

vi.mock('./MetricsGrid', () => ({ MetricsGrid: () => <div data-testid="metrics-grid" /> }));
vi.mock('./TrendPanel', () => ({ TrendPanel: () => <div data-testid="trend-panel" /> }));
vi.mock('./EChart', () => ({ EChart: () => <div data-testid="echart" /> }));

const EMPTY_STATS: StatsData = {
  summary: {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalCost: 0,
    totalRequests: 0,
    avgTokensPerReq: 0,
  },
  tools: {},
  models: {},
  trends: [],
  heatmap: {},
  history: [],
};

// Eleven models; `opus-rare` is 11th by effective tokens and 3rd by cost.
const MODEL_FIXTURE: ModelStat[] = [
  ['codex-main', 380_000, 96], ['sonnet-main', 284_000, 64], ['gemini-pro', 194_000, 36],
  ['minimax', 164_000, 31], ['deepseek', 120_000, 2.8], ['kimi', 96_000, 5.4], ['qwen', 72_000, 3.7],
  ['flash', 60_000, 1.2], ['grok', 40_000, 1.7], ['haiku', 30_000, 1.5], ['opus-rare', 12_000, 39],
].map(([name, tokens, cost]) => ({
  name: name as string,
  tool: 'codex',
  input: tokens as number,
  output: 0,
  cached: 0,
  total: tokens as number,
  cost: cost as number,
  requests: 5,
  displayTotal: tokens as number,
}));

const POPULATED_STATS: StatsData = {
  ...EMPTY_STATS,
  summary: {
    ...EMPTY_STATS.summary,
    totalTokens: MODEL_FIXTURE.reduce((sum, item) => sum + (item.input ?? 0), 0),
    inputTokens: MODEL_FIXTURE.reduce((sum, item) => sum + (item.input ?? 0), 0),
    totalCost: MODEL_FIXTURE.reduce((sum, item) => sum + (item.cost ?? 0), 0),
    totalRequests: 55,
  },
  tools: {
    codex: { name: 'codex', input: 1_452_000, output: 0, cached: 0, total: 1_452_000, cost: 282.3, requests: 55 },
  },
  models: Object.fromEntries(MODEL_FIXTURE.map((item) => [item.name, item])),
};

function populated(overrides: Partial<ComponentProps<typeof DashboardTab>> = {}) {
  return (
    <DashboardTab
      stats={POPULATED_STATS}
      statsLoading={false}
      statsError=""
      statsErrorAction={null}
      scanBusy={false}
      syncBusy={false}
      activeTools={Object.values(POPULATED_STATS.tools)}
      topModels={MODEL_FIXTURE.slice(0, 8)}
      allModels={MODEL_FIXTURE}
      showTotalTokens={false}
      scope="local"
      range="month"
      cloudAuthenticated
      cloudCapabilityVerified
      quotaProviders={[]}
      quotaLoading={false}
      quotaError=""
      quotaSyncStatus={{ enabled: false, state: 'disabled' }}
      onQuotaSyncNow={vi.fn()}
      unsyncedRecords={0}
      onScan={vi.fn()}
      onSync={vi.fn()}
      onOpenCloudSettings={vi.fn()}
      onRetryStats={vi.fn()}
      onRelogin={vi.fn()}
      onViewLocal={vi.fn()}
      onRefreshQuotas={vi.fn()}
      onOpenQuotaSettings={vi.fn()}
      onQuotaNotify={vi.fn()}
      refreshCompletedAt=""
      {...overrides}
    />
  );
}

const renderPopulated = (overrides?: Partial<ComponentProps<typeof DashboardTab>>) => render(populated(overrides));

describe('DashboardTab model cost reports (audit P0-2)', () => {
  it('shows the average Context composition only when the stats carry it', () => {
    const { unmount } = renderPopulated({ stats: POPULATED_STATS });
    expect(screen.queryByRole('region', { name: '平均 Context 构成' })).not.toBeInTheDocument();
    unmount();
    renderPopulated({
      stats: {
        ...POPULATED_STATS,
        contextComposition: {
          requests: 2, promptTokens: 2_000, systemBytes: 100, toolsBytes: 300, historyBytes: 600,
          toolResultsBytes: 0, attachmentsBytes: 0, messages: 4, toolResults: 0, attachments: 0,
        },
      },
    });
    expect(screen.getByRole('region', { name: '平均 Context 构成' })).toHaveTextContent('基于 2 次经网关的请求');
  });

  it('在看板顶部展示与当前 stats 同一份的来源、范围、时区与快照状态', () => {
    const stats: StatsData = {
      ...POPULATED_STATS,
      meta: {
        stale: true,
        generatedAt: '2026-09-30T09:00:00Z',
        query: {
          range: 'month',
          timezone: 'Asia/Shanghai',
          machines: [],
          tools: [],
          models: [],
          search: null,
          tokenMode: 'effective',
        },
      },
    };
    renderPopulated({ stats, scope: 'cloud', range: 'month' });
    const context = screen.getByRole('region', { name: '当前看板上下文' });
    expect(context).toHaveTextContent('云端 · 全部设备');
    expect(context).toHaveTextContent('本月');
    expect(context).toHaveTextContent('Asia/Shanghai');
    expect(context).toHaveTextContent('旧快照');
    expect(context).toHaveTextContent('快照生成于');
  });

  it('feeds the cost distribution every model, so one ranked 9th or lower by tokens still appears', () => {
    renderPopulated();
    const costPanel = screen.getByRole('region', { name: '模型费用分布' });
    const names = [...costPanel.querySelectorAll('.model-cost-row-btn .model-cost-name')].map((node) => node.textContent);
    expect(names.slice(0, 3)).toEqual(['codex-main', 'sonnet-main', 'opus-rare']);
    expect(within(costPanel).queryByText(/无法归属|缺少可归属/)).not.toBeInTheDocument();
    expect(within(costPanel).getByRole('button', { name: '展开全部（11）' })).toBeInTheDocument();
  });

  it('falls back to stats.models when no full list is passed, never to the token top 8', () => {
    renderPopulated({ allModels: undefined });
    const costPanel = screen.getByRole('region', { name: '模型费用分布' });
    expect(within(costPanel).getByText('opus-rare')).toBeInTheDocument();
  });

  it('gives the usage/cost quadrant the full list as well', () => {
    renderPopulated();
    const quadrant = screen.getByRole('region', { name: '模型用量与费用分布' });
    fireEvent.click(within(quadrant).getByRole('button', { name: /模型用量与费用分布/ }));
    expect(within(quadrant).getByText('本期 11 个模型全部进图。')).toBeInTheDocument();
  });
});

describe('DashboardTab day drill-down (audit P0-1)', () => {
  // Month range in Asia/Shanghai, cut off at 2026-06-06 12:00: 06-05 is a
  // completed day bucket far above the median, so it is a drillable spike.
  const SPIKE_STATS: StatsData = {
    ...POPULATED_STATS,
    trends: [
      { date: '2026-06-01', codex: 100_000 },
      { date: '2026-06-02', codex: 110_000 },
      { date: '2026-06-03', codex: 90_000 },
      { date: '2026-06-04', codex: 105_000 },
      { date: '2026-06-05', codex: 1_000_000 },
    ],
    meta: { timezone: 'Asia/Shanghai', generatedAt: '2026-06-06T04:00:00.000Z', range: 'month' },
  };
  // T10.180：日历用例没有 timeContext（POPULATED_STATS 无 meta），YearHeatmap 退回真实时钟判断
  // “今天”；固定日期为 01-15 时，每年 1 月 1–14 日这一天还是未来日期，按钮不存在会导致测试失败
  // （T10.161 复核「对其他分支的顺带发现」）。固定时钟为下方 HEATMAP_NOW，不再依赖真实时钟。
  const HEATMAP_NOW = new Date('2026-07-15T12:00:00Z');
  const heatmapDay = `${HEATMAP_NOW.getFullYear()}-01-15`;

  it('hands the spike day to the drill handler in local scope', () => {
    const onSelectDate = vi.fn();
    renderPopulated({ stats: SPIKE_STATS, onSelectDate });
    fireEvent.click(screen.getByRole('button', { name: /2026-06-05 消耗 .*点击查看当日明细/ }));
    expect(onSelectDate).toHaveBeenCalledWith('2026-06-05');
  });

  it('opens the day from a calendar cell in both scopes', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(HEATMAP_NOW);
    try {
      const stats = { ...POPULATED_STATS, heatmap: { [heatmapDay]: 5_000 } };
      for (const scope of ['local', 'cloud'] as const) {
        const onSelectDate = vi.fn();
        const { unmount } = renderPopulated({ stats, range: 'year', scope, onSelectDate });
        fireEvent.click(screen.getByRole('button', { name: new RegExp(`${heatmapDay}.*点击查看当日明细`) }));
        expect(onSelectDate).toHaveBeenCalledWith(heatmapDay);
        unmount();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('carries the focused Agent into the day drill when the calendar shows only that Agent', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(HEATMAP_NOW);
    try {
      const stats = {
        ...POPULATED_STATS,
        heatmap: { [heatmapDay]: 5_000 },
        tools: { codex: { ...POPULATED_STATS.tools.codex, heatmap: { [heatmapDay]: 5_000 } } },
      };
      const onSelectDate = vi.fn();
      renderPopulated({ stats, range: 'year', onSelectDate });
      const split = document.querySelector('section.usage-split') as HTMLElement;
      fireEvent.click(within(split).getAllByRole('button', { pressed: false }).find((button) => button.classList.contains('usage-split-pick'))!);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`${heatmapDay}.*点击查看当日明细`) }));
      expect(onSelectDate).toHaveBeenCalledWith(heatmapDay, { tools: ['codex'], models: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('carries the focused account into the day drill when the calendar shows only that account', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(HEATMAP_NOW);
    try {
      const stats = {
        ...POPULATED_STATS,
        heatmap: { [heatmapDay]: 5_000 },
        providers: { relay: { ...POPULATED_STATS.tools.codex, name: 'relay', heatmap: { [heatmapDay]: 3_000 } } },
      };
      const onSelectDate = vi.fn();
      renderPopulated({ stats, range: 'year', onSelectDate });
      const split = document.querySelector('section.usage-split') as HTMLElement;
      fireEvent.click(within(within(split).getByRole('group', { name: '拆分维度' })).getByRole('button', { name: '账号' }));
      fireEvent.click(within(split).getAllByRole('button', { pressed: false }).find((button) => button.classList.contains('usage-split-pick'))!);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`${heatmapDay}.*点击查看当日明细`) }));
      expect(onSelectDate).toHaveBeenCalledWith(heatmapDay, { tools: [], models: [], providers: ['relay'] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('DashboardTab', () => {
  it('renders zero-log scan diagnostics in local scope when no token records exist', () => {
    const onScan = vi.fn();
    const onOpenQuotaSettings = vi.fn();
    const onOpenCloudSettings = vi.fn();

    render(
      <DashboardTab
        stats={EMPTY_STATS}
        statsLoading={false}
        statsError=""
        statsErrorAction={null}
        scanBusy={false}
        syncBusy={false}
        activeTools={[]}
        topModels={[]}
        showTotalTokens={false}
        scope="local"
        range="today"
        cloudAuthenticated={true}
        cloudCapabilityVerified={true}
        quotaProviders={[]}
        quotaLoading={false}
        quotaError=""
        quotaSyncStatus={{ enabled: true, state: 'active' }}
        onQuotaSyncNow={vi.fn()}
        unsyncedRecords={0}
        onScan={onScan}
        onSync={vi.fn()}
        onOpenCloudSettings={onOpenCloudSettings}
        onRetryStats={vi.fn()}
        onRelogin={vi.fn()}
        onViewLocal={vi.fn()}
        onRefreshQuotas={vi.fn()}
        onOpenQuotaSettings={onOpenQuotaSettings}
        onQuotaNotify={vi.fn()}
        refreshCompletedAt="2026-08-20T14:30:00+08:00"
      />,
    );

    expect(screen.getByText('暂无 Token 记录')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '本地日志扫描诊断与支持的工具' })).toBeInTheDocument();
    // 只列共享显示名表里的工具名，不写目录（评审 I8）。
    const diagnostics = screen.getByRole('region', { name: '本地日志扫描诊断与支持的工具' });
    expect(within(diagnostics).getByText('Claude')).toBeInTheDocument();
    expect(within(diagnostics).getByText('Antigravity')).toBeInTheDocument();
    expect(diagnostics.querySelector('code')).toBeNull();
    expect(diagnostics).not.toHaveTextContent('~/');
    // 空看板没有卡片可调，也就没有「调整显示」这类入口（评审 I6）。
    expect(screen.queryByRole('button', { name: '调整显示' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '配置额度与来源' }));
    expect(onOpenQuotaSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '云端与常规设置' }));
    expect(onOpenCloudSettings).toHaveBeenCalledTimes(1);
  });

  it('账本还空着、正在读本机日志时，空状态的位置显示读取进度，不给扫描按钮（评审 P6）', () => {
    const empty = { stats: EMPTY_STATS, activeTools: [], topModels: [], allModels: [], range: 'today' as const };
    const { unmount } = renderPopulated({ ...empty, readingLocalLogs: true, scanBusy: true });
    const reading = screen.getByRole('status', { name: '正在读取本机日志' });
    expect(within(reading).getByRole('heading', { name: '正在读取本机日志…' })).toBeInTheDocument();
    expect(within(reading).getByText('Claude')).toBeInTheDocument();
    expect(screen.queryByText('暂无 Token 记录')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开新手引导' })).not.toBeInTheDocument();
    expect(within(reading).queryByRole('button')).not.toBeInTheDocument();
    unmount();

    // 读完仍然是空的：换回空状态与下一步。
    renderPopulated({ ...empty, readingLocalLogs: false });
    expect(screen.queryByRole('status', { name: '正在读取本机日志' })).not.toBeInTheDocument();
    expect(screen.getByText('暂无 Token 记录')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开新手引导' })).toBeInTheDocument();
  });

  it('首次使用阶段：读取面板与空状态各有一个语言入口，空状态只有一枚扫描按钮', () => {
    const empty = { stats: EMPTY_STATS, activeTools: [], topModels: [], allModels: [], range: 'today' as const };
    const { unmount } = renderPopulated({ ...empty, readingLocalLogs: true, firstUse: true });
    const reading = screen.getByRole('status', { name: '正在读取本机日志' });
    const switcher = within(reading).getByRole('group', { name: '界面语言' });
    expect(within(switcher).getByRole('button', { name: '中文' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(switcher).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'false');
    unmount();

    const view = renderPopulated({ ...empty, firstUse: true });
    expect(screen.getByRole('group', { name: '界面语言' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /扫描/ })).toHaveLength(1);
    view.unmount();

    // 账本里已经有数据、只是当前范围为空：不再给语言入口。
    renderPopulated({ ...empty, firstUse: false });
    expect(screen.queryByRole('group', { name: '界面语言' })).not.toBeInTheDocument();
  });

  it('账本里有记录、只是所选范围为空：说「这段时间没有」并给放宽范围，不谈首次扫描（模拟用户评审 U1）', () => {
    const empty = { stats: EMPTY_STATS, activeTools: [], topModels: [], allModels: [], range: 'today' as const };
    const onShowAllTime = vi.fn();
    const view = renderPopulated({ ...empty, ledgerHasRecords: true, onShowAllTime });
    const panel = screen.getByRole('region', { name: '所选时间范围内没有记录' });
    expect(within(panel).getByRole('heading', { name: '这段时间没有 Token 记录' })).toBeInTheDocument();
    expect(screen.queryByText('暂无 Token 记录')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开新手引导' })).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: '切到「总计」' }));
    expect(onShowAllTime).toHaveBeenCalledTimes(1);
    view.unmount();

    // 已经在看全部时间：不再给一个按了没变化的按钮。
    renderPopulated({ ...empty, range: 'all' as const, ledgerHasRecords: true, onShowAllTime });
    expect(screen.queryByRole('button', { name: '切到「总计」' })).not.toBeInTheDocument();
  });

  it('云端口径与已有数据的看板不显示读取进度', () => {
    const empty = { stats: EMPTY_STATS, activeTools: [], topModels: [], allModels: [] };
    const { unmount } = renderPopulated({ ...empty, scope: 'cloud', readingLocalLogs: true });
    expect(screen.queryByRole('status', { name: '正在读取本机日志' })).not.toBeInTheDocument();
    expect(screen.getByText('云端暂无 Token 记录')).toBeInTheDocument();
    unmount();
    renderPopulated({ readingLocalLogs: true });
    expect(screen.queryByRole('status', { name: '正在读取本机日志' })).not.toBeInTheDocument();
  });

  it('renders cloud empty state without local scan directory diagnostics in cloud scope', () => {
    render(
      <DashboardTab
        stats={EMPTY_STATS}
        statsLoading={false}
        statsError=""
        statsErrorAction={null}
        scanBusy={false}
        syncBusy={false}
        activeTools={[]}
        topModels={[]}
        showTotalTokens={false}
        scope="cloud"
        range="today"
        cloudAuthenticated={true}
        cloudCapabilityVerified={true}
        quotaProviders={[]}
        quotaLoading={false}
        quotaError=""
        quotaSyncStatus={{ enabled: true, state: 'active' }}
        onQuotaSyncNow={vi.fn()}
        unsyncedRecords={0}
        onScan={vi.fn()}
        onSync={vi.fn()}
        onOpenCloudSettings={vi.fn()}
        onRetryStats={vi.fn()}
        onRelogin={vi.fn()}
        onViewLocal={vi.fn()}
        onRefreshQuotas={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
        onQuotaNotify={vi.fn()}
        refreshCompletedAt="2026-08-20T14:30:00+08:00"
      />,
    );

    expect(screen.getByText('云端暂无 Token 记录')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '本地日志扫描诊断与支持的工具' })).not.toBeInTheDocument();
  });

});


describe('首屏额度与显示偏好', () => {
  const quota: QuotaProviderEnvelope = {
    schemaVersion: 1, providerId: 'openai-codex-local', displayName: 'Codex', scope: 'consumer-subscription',
    mode: 'automatic', capability: 'stable', status: 'ok', windows: [{
      providerId: 'openai-codex-local', windowId: 'primary', windowLabel: '5 小时额度', scope: 'consumer-subscription',
      source: 'local-authorized', status: 'ok', unit: 'percent', used: 25, limit: 100, remaining: 75,
      observedAt: new Date().toISOString(), fetchedAt: new Date().toISOString(), staleAfterSeconds: 900,
    }],
  };
  function preferences(hiddenCardIds: string[], hiddenQuotaSourceIds: string[] = []) {
    act(() => {
      localStorage.setItem('tokenledger:dashboard-display-preferences:v1', JSON.stringify({version:1, hiddenQuotaSourceIds}));
      localStorage.setItem('tokenledger:dashboard-layouts:v2', JSON.stringify({version:2, activeId:'daily', layouts:[{id:'daily', name:'日常', preset:'daily',
        cards: ['metrics', 'quotaHighlights', 'trend', 'quota'].map(id => ({id, visible: !hiddenCardIds.includes(id), width:'full'}))}]}));
      window.dispatchEvent(new StorageEvent('storage', {key:'tokenledger:dashboard-display-preferences:v1'}));
      window.dispatchEvent(new StorageEvent('storage', {key:'tokenledger:dashboard-layouts:v2'}));
    });
  }
  it('所选范围没有记录时，被隐藏的额度来源仍能就地恢复', () => {
    renderPopulated({stats: EMPTY_STATS, activeTools: [], topModels: [], allModels: [], ledgerHasRecords: true, quotaProviders:[quota]});
    // 只有一个来源且没被隐藏：没什么可调，不出现入口。
    expect(screen.queryByRole('button', {name:'额度来源…'})).not.toBeInTheDocument();
    cleanup();
    const second = {...quota, providerId: 'anthropic-claude-local', displayName: 'Claude'};
    renderPopulated({stats: EMPTY_STATS, activeTools: [], topModels: [], allModels: [], ledgerHasRecords: true, quotaProviders:[quota, second]});
    preferences([], ['openai-codex-local:consumer-subscription']);
    fireEvent.click(screen.getByRole('button', {name:'额度来源…'}));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('所选范围没有记录时，被隐藏的额度卡片能就地放回来', () => {
    renderPopulated({stats: EMPTY_STATS, activeTools: [], topModels: [], allModels: [], ledgerHasRecords: true, quotaProviders:[quota]});
    preferences([]);
    expect(screen.queryByRole('button', {name:'显示卡片：额度详情'})).not.toBeInTheDocument();
    preferences(['quota']);
    const quotaCard = () => JSON.parse(localStorage.getItem('tokenledger:dashboard-layouts:v2')!).layouts[0].cards.find((card: {id: string}) => card.id === 'quota');
    expect(quotaCard().visible).toBe(false);
    fireEvent.click(screen.getByRole('button', {name:'显示卡片：额度详情'}));
    expect(quotaCard().visible).toBe(true);
    expect(screen.queryByRole('button', {name:'显示卡片：额度详情'})).not.toBeInTheDocument();
    preferences([]);
  });

  it('摘要位于趋势之前，详情按钮移交焦点；额度要点是独立卡片，可单独隐藏', () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {configurable:true, value:scroll});
    renderPopulated({quotaProviders:[quota]});
    preferences([]);
    const summary = screen.getByRole('region', {name:'首屏额度摘要'});
    expect(summary.compareDocumentPosition(screen.getByTestId('trend-panel')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(summary).getByRole('button'));
    expect(screen.getByLabelText('订阅额度详情')).toHaveFocus();
    expect(scroll).toHaveBeenCalledOnce();
    preferences(['quotaHighlights']);
    expect(screen.queryByRole('region', {name:'首屏额度摘要'})).not.toBeInTheDocument();
    preferences(['metrics']);
    expect(screen.getByRole('region', {name:'首屏额度摘要'})).toBeInTheDocument();
    expect(screen.queryByTestId('metrics-grid')).not.toBeInTheDocument();
    preferences([]);
  });

  it('额度详情在额度子页时，概览只留摘要，点开切到额度子页', () => {
    const onOpenAllowances = vi.fn();
    renderPopulated({quotaProviders:[quota], quotaError:'读取失败', onOpenAllowances});
    preferences([]);
    expect(screen.queryByLabelText('订阅额度详情')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', {name:'额度失败恢复入口'})).not.toBeInTheDocument();
    const summary = screen.getByRole('region', {name:'首屏额度摘要'});
    fireEvent.click(within(summary).getByRole('button'));
    expect(onOpenAllowances).toHaveBeenCalledOnce();
  });
  it('第一次打开时稍等额度一起出现，免得它晚到时把趋势推下去；等不到就先显示', () => {
    vi.useFakeTimers();
    try {
      const waiting = { quotaLoading: true, quotaProviders: [] };
      const view = render(populated({ stats: null, statsLoading: true, ...waiting }));
      view.rerender(populated(waiting));
      expect(screen.queryByTestId('trend-panel')).not.toBeInTheDocument();
      // 额度先到：两样一起出现。
      view.rerender(populated({ quotaProviders: [quota] }));
      expect(screen.getByTestId('trend-panel')).toBeInTheDocument();
      expect(screen.getByRole('region', { name: '首屏额度摘要' })).toBeInTheDocument();
      view.unmount();

      // 额度迟迟不到：只等 120ms，不拿它卡住整页。
      const late = render(populated({ stats: null, statsLoading: true, ...waiting }));
      late.rerender(populated(waiting));
      act(() => { vi.advanceTimersByTime(119); });
      expect(screen.queryByTestId('trend-panel')).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByTestId('trend-panel')).toBeInTheDocument();
      // 之后再读额度不会把整页收回去。
      late.rerender(populated({ ...waiting, stats: { ...POPULATED_STATS } }));
      expect(screen.getByTestId('trend-panel')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
  it('卡片管理只有「编辑布局」一个入口；额度来源显示从编辑布局的工具条打开，Esc 关闭后焦点回到入口（评审 I6）', () => {
    renderPopulated({quotaProviders:[quota]});
    preferences([]);
    expect(screen.queryByRole('button', { name: '调整显示' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '额度来源…' })).not.toBeInTheDocument();
    // 扫描与同步的入口在窗口顶栏，概览页不再有第二个。
    expect(screen.queryByRole('button', { name: /刷新扫描|刷新并扫描本地日志/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '编辑布局' }));
    const launcher = screen.getByRole('button', { name: '额度来源…' });
    launcher.focus();
    fireEvent.click(launcher);
    const dialog = screen.getByRole('dialog', { name: '额度来源显示' });
    expect(within(dialog).getByRole('switch', { name: '至少保留一个来源可见：Codex · 订阅' })).toBeDisabled();
    expect(within(dialog).queryByRole('tablist')).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '额度来源显示' })).not.toBeInTheDocument();
    expect(launcher).toHaveFocus();
  });
  it('来源隐藏也对摘要生效', () => {
    const other = {...quota, providerId:'anthropic-claude-consumer', windows:quota.windows.map(w=>({...w,providerId:'anthropic-claude-consumer'}))};
    renderPopulated({quotaProviders:[quota, other]});
    preferences([], ['openai-codex-local:consumer-subscription']);
    const summary = screen.getByRole('region', {name:'首屏额度摘要'});
    expect(within(summary).queryByText('Codex')).not.toBeInTheDocument();
    expect(within(summary).getByText('Claude')).toBeInTheDocument();
    preferences([]);
  });
});

describe('看板同步与恢复入口的进行中语义', () => {
  it('云端：同步期间待上传横幅显示同步中并锁定；页内没有第二个同步入口（在窗口顶栏，评审 I6）', () => {
    const cloud = { scope: 'cloud' as const, unsyncedRecords: 3 };
    const view = renderPopulated(cloud);
    expect(screen.queryByRole('button', { name: '同步并刷新云端看板' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '立即同步本机数据到云端' })).toBeEnabled();
    view.unmount();

    renderPopulated({ ...cloud, syncBusy: true });
    const upload = screen.getByRole('button', { name: '正在同步本机数据到云端' });
    expect(upload).toBeDisabled();
    expect(upload).toHaveAttribute('aria-busy', 'true');
    expect(upload).toHaveTextContent('同步中…');
  });

  it('云端未验证时同步入口禁用，并关联恢复说明', () => {
    renderPopulated({ scope: 'cloud', unsyncedRecords: 3, cloudCapabilityVerified: false });
    const recovery = document.getElementById('cloud-sync-recovery');
    expect(recovery).toHaveAttribute('role', 'status');
    const button = screen.getByRole('button', { name: '立即同步本机数据到云端' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-describedby', 'cloud-sync-recovery');
    expect(button).not.toHaveAttribute('aria-busy');
  });

  it('本机扫描失败后重试期间，恢复横幅显示扫描中', () => {
    renderPopulated({ scanBusy: true, statsError: '扫描失败: boom', statsErrorAction: 'scan' });
    const banner = screen.getByRole('alert');
    expect(banner).toHaveAttribute('aria-busy', 'true');
    expect(banner).toHaveTextContent('本地扫描失败，仍在显示最近一次可信数据');
    const retry = within(banner).getByRole('button', { name: '正在扫描本地日志' });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute('aria-busy', 'true');
  });

  it('云端视图在日切不为 0 时原位说明「云端按 0 点分天」，只在今日与本周出现（评审 P4-A）', () => {
    const note = () => screen.queryByRole('note');
    const first = renderPopulated({ scope: 'cloud', range: 'today', dayStartHour: 4 });
    expect(note()).toHaveTextContent('云端汇总按 0 点分天');
    expect(note()).toHaveTextContent('4 点');
    first.unmount();

    // 本月本来就按自然日；日切为 0 或看的是本机时两边没有差别。
    for (const props of [
      { scope: 'cloud' as const, range: 'month' as const, dayStartHour: 4 },
      { scope: 'cloud' as const, range: 'today' as const, dayStartHour: 0 },
      { scope: 'local' as const, range: 'week' as const, dayStartHour: 4 },
    ]) {
      const view = renderPopulated(props);
      expect(note()).toBeNull();
      view.unmount();
    }
  });
});
