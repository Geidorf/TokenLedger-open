import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogHistoryItem, UsageDetailsResponse } from '../types';
import { LogsTable } from './LogsTable';

const details: UsageDetailsResponse = {
  status: 'ok',
  items: [{
    id: 1,
    tool: 'codex',
    model: 'gpt-5-codex',
    inputTokens: 1200,
    outputTokens: 800,
    cachedTokens: 200,
    cacheWriteTokens: 40,
    cost: 0.01234,
    timestamp: '2026-08-21T06:30:00.000Z',
    sessionId: 'session-1',
    machineId: 'Studio-PC',
    requests: 1,
    granularity: 'request',
  }],
  nextCursor: null,
  hasMore: false,
  totalCount: 1,
  filteredSummary: {
    totalTokens: 2000,
    inputTokens: 1200,
    outputTokens: 800,
    cachedTokens: 200,
    cacheReadTokens: 160,
    cacheWriteTokens: 40,
    cacheSavedUsd: 0.01,
    totalCost: 0.01234,
    totalRequests: 1,
    avgTokensPerReq: 2000,
  },
  availableFilters: {
    tools: [{ value: 'codex', count: 1 }],
    models: [{ value: 'gpt-5-codex', count: 1 }],
    machines: [{ value: 'Studio-PC', count: 1 }],
  },
  granularity: 'request',
};

const baseProps = {
  filters: { tools: [], models: [], machines: [], search: '' },
  loading: false,
  loadingMore: false,
  error: '',
  scope: 'local' as const,
  range: 'today' as const,
  onFilterChange: vi.fn(),
  onClearFilters: vi.fn(),
  onRetry: vi.fn(),
  onLoadMore: vi.fn(),
  onOpenEntity: vi.fn(),
};

function renderLogsTable(customDetails: UsageDetailsResponse = details, scope: 'local' | 'cloud' = 'local') {
  render(<LogsTable {...baseProps} details={customDetails} scope={scope} />);
}

function mockHorizontalTable() {
  const table = screen.getByRole('region', { name: '明细记录表格，可横向滚动查看更多字段' });
  const scrollTo = vi.fn();
  Object.defineProperties(table, {
    clientWidth: { configurable: true, value: 240 },
    scrollWidth: { configurable: true, value: 840 },
    scrollLeft: { configurable: true, value: 0, writable: true },
    scrollTo: { configurable: true, value: scrollTo },
  });
  fireEvent.scroll(table);
  return { table, scrollTo };
}

describe('LogsTable 预估费用（T10.154 D43–D46）', () => {
  it('开头一句写合计两位小数，列头写「预估费用」，单元格按单条记录精度', () => {
    renderLogsTable();
    expect(document.querySelector('.ledger-sentence')).toHaveTextContent(/合计 ≈\$0\.01$/);
    expect(screen.getByRole('columnheader', { name: '预估费用' })).toBeInTheDocument();
    const summaryCell = screen.getByLabelText('记录摘要指标');
    expect(summaryCell).toHaveTextContent('≈$0.0123费用');
    const row = screen.getByRole('button', { name: '展开此记录详情' }).closest('tr') as HTMLElement;
    expect(within(row).getAllByText('≈$0.0123')).toHaveLength(2);
    // 旧格式是不带 ≈ 的五位小数（$0.01230）；逐格检查，避免相邻单元格的文字拼在一起误判。
    expect(within(row).queryByText(/^\$0\.0123\d/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/估算成本|成本/);
  });

  it('单条记录 ≥ $1 保留两位；未知费用写「不可得」，不再写 $0.00000', () => {
    renderLogsTable({
      ...details,
      items: [
        { ...details.items[0], id: 1, cost: 1.23456 },
        { ...details.items[0], id: 2, sessionId: 'session-2', cost: null as unknown as number },
      ],
      totalCount: 2,
    });
    const rows = screen.getAllByRole('button', { name: '展开此记录详情' }).map((button) => button.closest('tr') as HTMLElement);
    expect(within(rows[0]).getAllByText('≈$1.23')).toHaveLength(2);
    expect(within(rows[1]).getAllByText('不可得')).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/\$0\.00000|\$0\.00(?!\d)/);
  });
});

describe('LogsTable', () => {
  it('只对本机支持来源提供整个会话分析入口，云端记录不能映射本地 ID', () => {
    renderLogsTable(details, 'cloud');
    fireEvent.click(screen.getByRole('button', { name: '展开此记录详情' }));
    expect(screen.queryByRole('button', { name: '分析整个会话' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /复制 Session ID/ })).not.toBeInTheDocument();
    expect(screen.queryByText('session-1')).not.toBeInTheDocument();
    expect(screen.queryByText('Session ID')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).not.toHaveAccessibleName(/Session/);
    expect(screen.getByText(/原始日志所在电脑的本地明细/)).toBeInTheDocument();
  });

  it('本机 Claude 和 Codex 明细保留按需分析入口', () => {
    renderLogsTable();
    fireEvent.click(screen.getByRole('button', { name: '展开此记录详情' }));
    expect(screen.getByRole('button', { name: '分析整个会话' })).toBeInTheDocument();
  });

  it('窄屏筛选提供可展开的结果优先入口', () => {
    renderLogsTable();
    const toggle = screen.getByRole('button', { name: '展开筛选' });

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'detail-filter-controls');

    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: '收起筛选' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: '收起筛选' }));
    expect(screen.getByRole('button', { name: '展开筛选' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('当明细行承载多次请求时明确标记为日志聚合', () => {
    renderLogsTable({
      ...details,
      items: [{ ...details.items[0], requests: 738 }],
      filteredSummary: { ...details.filteredSummary, totalRequests: 738 },
    });

    expect(screen.getByText('合并成 1 行')).toBeInTheDocument();
    expect(screen.queryByText('日志聚合')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开此记录详情' }));
    expect(screen.getByText('日志聚合')).toBeInTheDocument();
  });

  it('用可操作控件推进窄屏表格的隐藏字段', () => {
    renderLogsTable();
    const { scrollTo } = mockHorizontalTable();
    const cue = screen.getByRole('button', { name: '向右查看更多字段' });

    fireEvent.click(cue);
    fireEvent.keyDown(cue, { key: 'Enter' });
    fireEvent.keyDown(cue, { key: ' ' });

    expect(scrollTo).toHaveBeenNthCalledWith(1, { left: 192, behavior: 'smooth' });
    expect(scrollTo).toHaveBeenCalledTimes(3);
    expect(cue).toHaveAttribute('aria-controls', 'detail-log-table');
  });

  it('滚到末端后隐藏推进控件并把焦点交给表格区域', () => {
    renderLogsTable();
    const { table } = mockHorizontalTable();
    const cue = screen.getByRole('button', { name: '向右查看更多字段' });

    cue.focus();
    Object.defineProperty(table, 'scrollLeft', { configurable: true, value: 600, writable: true });
    fireEvent.scroll(table);

    expect(cue).toHaveAttribute('aria-hidden', 'true');
    expect(cue).toHaveAttribute('tabindex', '-1');
    expect(table).toHaveFocus();
  });

  it('Session ID 复制成功与失败都提供可确认的状态', async () => {
    const originalClipboard = navigator.clipboard;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      renderLogsTable();
      fireEvent.click(screen.getByRole('button', { name: '展开此记录详情' }));
      const copy = screen.getByRole('button', { name: '复制 Session ID' });

      fireEvent.click(copy);
      await waitFor(() => expect(screen.getByRole('button', { name: '已复制 Session ID' })).toBeInTheDocument());
      expect(writeText).toHaveBeenCalledWith('session-1');

      writeText.mockRejectedValueOnce(new Error('clipboard denied'));
      fireEvent.click(screen.getByRole('button', { name: '已复制 Session ID' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '复制失败，点击重试 Session ID' })).toBeInTheDocument());
      // 说明写在按钮左边：按钮留在原处。再试一次期间说明还在，有了结果才换。
      const hint = screen.getByText('剪贴板不可用，可选择上方完整 ID 后手动复制。');
      const retry = screen.getByRole('button', { name: '复制失败，点击重试 Session ID' });
      expect(hint.compareDocumentPosition(retry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      let done = () => {};
      writeText.mockReturnValueOnce(new Promise<void>((resolve) => { done = resolve; }));
      fireEvent.click(retry);
      expect(screen.getByRole('button', { name: '正在复制 Session ID' })).toBeDisabled();
      expect(hint).toBeInTheDocument();
      await act(async () => { done(); });
      expect(hint).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
    }
  });

  it('先后复制两行：第一行的计时器不会提前清掉第二行的“已复制”，卸载后不留计时器', async () => {
    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
    vi.useFakeTimers();
    try {
      const two = { ...details, items: [details.items[0], { ...details.items[0], id: 2, sessionId: 'session-2' }], totalCount: 2 };
      const { unmount } = render(<LogsTable {...baseProps} details={two} />);
      const idle = vi.getTimerCount();
      fireEvent.click(screen.getAllByRole('button', { name: '展开此记录详情' })[0]);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制 Session ID' })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      fireEvent.click(screen.getByRole('button', { name: '展开此记录详情' }));
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制 Session ID' })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(screen.getByRole('button', { name: '已复制 Session ID' })).toBeInTheDocument();
      unmount();
      expect(vi.getTimerCount()).toBeLessThanOrEqual(idle);
    } finally {
      vi.useRealTimers();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
    }
  });

  it.each(['成功', '失败'])('第一行的复制晚于第二行才%s时，不覆盖第二行的状态', async (outcome) => {
    const originalClipboard = navigator.clipboard;
    const pending: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(() => new Promise<void>((resolve, reject) => { pending.push({ resolve, reject }); })) },
    });
    try {
      const two = { ...details, items: [details.items[0], { ...details.items[0], id: 2, sessionId: 'session-2' }], totalCount: 2 };
      render(<LogsTable {...baseProps} details={two} />);
      fireEvent.click(screen.getAllByRole('button', { name: '展开此记录详情' })[0]);
      fireEvent.click(screen.getByRole('button', { name: '复制 Session ID' }));
      fireEvent.click(screen.getByRole('button', { name: '展开此记录详情' }));
      fireEvent.click(screen.getByRole('button', { name: '复制 Session ID' }));
      await act(async () => {
        if (outcome === '成功') pending[0].resolve();
        else pending[0].reject(new Error('clipboard denied'));
      });
      expect(screen.getByRole('button', { name: '正在复制 Session ID' })).toBeDisabled();
      await act(async () => { pending[1].resolve(); });
      expect(screen.getByRole('button', { name: '已复制 Session ID' })).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
    }
  });

  it('Session ID 复制进行中显示忙碌语义并阻止重复点击', async () => {
    let resolveWriteText: (() => void) | undefined;
    const originalClipboard = navigator.clipboard;
    const writeText = vi.fn(() => new Promise<void>((resolve) => {
      resolveWriteText = resolve;
    }));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      renderLogsTable();
      fireEvent.click(screen.getByRole('button', { name: '展开此记录详情' }));
      fireEvent.click(screen.getByRole('button', { name: '复制 Session ID' }));

      const copying = screen.getByRole('button', { name: '正在复制 Session ID' });
      expect(copying).toBeDisabled();
      expect(copying).toHaveAttribute('aria-busy', 'true');
      fireEvent.click(copying);
      expect(writeText).toHaveBeenCalledTimes(1);

      resolveWriteText?.();
      await waitFor(() => expect(screen.getByRole('button', { name: '已复制 Session ID' })).toBeInTheDocument());
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
    }
  });

  it('文本搜索支持 300ms 防抖并支持 Enter 键立即触发', async () => {
    vi.useFakeTimers();
    try {
      const onFilterChange = vi.fn();
      render(
        <LogsTable
          details={details}
          filters={{ tools: [], models: [], machines: [], search: '' }}
          loading={false}
          loadingMore={false}
          error=""
          scope="local"
          range="today"
          onFilterChange={onFilterChange}
          onClearFilters={vi.fn()}
          onRetry={vi.fn()}
          onLoadMore={vi.fn()}
          onOpenEntity={vi.fn()}
        />,
      );

      const input = screen.getByRole('textbox', { name: '搜索工具、模型、设备或 Session' });
      fireEvent.change(input, { target: { value: 'gpt-5' } });

      // Before 300ms, onFilterChange should not be called yet
      vi.advanceTimersByTime(200);
      expect(onFilterChange).not.toHaveBeenCalled();

      // After remaining 100ms (total 300ms), onFilterChange should be called with debounced query
      vi.advanceTimersByTime(100);
      expect(onFilterChange).toHaveBeenCalledWith('search', 'gpt-5');

      // Test immediate Enter key handling
      fireEvent.change(input, { target: { value: 'codex-immediate' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onFilterChange).toHaveBeenCalledWith('search', 'codex-immediate');
    } finally {
      vi.useRealTimers();
    }
  });

  it('单日复盘在页头说明正在看哪天，并给出返回原范围的入口', () => {
    const onReturn = vi.fn();
    render(
      <LogsTable
        details={details}
        filters={{ tools: [], models: [], machines: [], search: '' }}
        loading={false}
        loadingMore={false}
        error=""
        scope="local"
        range="custom"
        customRange={{ start: '2026-09-12', end: '2026-09-12' }}
        onFilterChange={vi.fn()}
        onClearFilters={vi.fn()}
        onRetry={vi.fn()}
        onLoadMore={vi.fn()}
        onOpenEntity={vi.fn()}
        dayDrill={{ day: '9月12日', origin: '总览', returnLabel: '返回本月', returnAriaLabel: '返回本月：回到总览并恢复原筛选' }}
        onReturnFromDayDrill={onReturn}
      />,
    );
    const chip = screen.getByRole('group', { name: '单日复盘：9月12日' });
    expect(chip).toHaveTextContent('正在查看 9月12日 · 来自总览');
    const back = screen.getByRole('button', { name: '返回本月：回到总览并恢复原筛选' });
    expect(back).toHaveTextContent('返回本月');
    expect(back).toHaveClass('secondary-inline');
    fireEvent.click(back);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('没有下钻来源时不显示返回入口', () => {
    renderLogsTable();
    expect(screen.queryByRole('group', { name: /单日复盘/ })).not.toBeInTheDocument();
  });
});

describe('LogsTable 加载、搜索与翻页的进行中语义', () => {
  const button = (name: string) => screen.getByRole('button', { name });
  const expectBusy = (name: string, text: string) => {
    expect(button(name)).toBeDisabled();
    expect(button(name)).toHaveAttribute('aria-busy', 'true');
    expect(button(name)).toHaveAttribute('title', name);
    expect(button(name)).toHaveTextContent(text);
  };

  it('首次加载失败后重试期间，重试显示进行中', () => {
    const view = render(<LogsTable {...baseProps} details={null} error="读取失败" />);
    expect(button('重新加载消耗明细')).toBeEnabled();
    expect(button('重新加载消耗明细')).not.toHaveAttribute('aria-busy');
    view.rerender(<LogsTable {...baseProps} details={null} error="读取失败" loading />);
    expectBusy('正在加载消耗明细', '加载中…');
    expect(button('正在加载消耗明细').querySelector('.animate-spin')).toBeTruthy();
  });

  it('读失败时数字那一条收掉；再试期间不先撑开，免得把按下的按钮推走', () => {
    const view = render(<LogsTable {...baseProps} details={details} />);
    const figures = () => view.container.querySelector('.ledger-lead');
    expect(figures()).toBeInTheDocument();
    view.rerender(<LogsTable {...baseProps} details={null} error="读取失败" />);
    expect(figures()).toBeNull();
    view.rerender(<LogsTable {...baseProps} details={null} error="读取失败" loading />);
    expect(figures()).toBeNull();
    view.rerender(<LogsTable {...baseProps} details={details} />);
    expect(figures()).toBeInTheDocument();
  });

  it('换条件时旧行留在原位并变淡，开头的数字一起变淡，筛选还能接着改', () => {
    const week: UsageDetailsResponse = {
      ...details,
      meta: { query: { range: 'week', timezone: 'Asia/Shanghai', machines: [], tools: [], models: [], search: null, tokenMode: 'effective' } },
    };
    const onFilterChange = vi.fn();
    const props = { ...baseProps, details: week, onFilterChange, filters: { ...baseProps.filters, tools: ['codex'] } };
    const view = render(<LogsTable {...props} range="week" />);
    const frame = view.container.querySelector('.tl-drawer-frame')!;
    expect(frame).not.toHaveAttribute('data-held');

    view.rerender(<LogsTable {...props} range="month" loading />);
    expect(view.container.querySelector('.tl-drawer-frame')).toBe(frame);
    expect(frame).toHaveAttribute('data-held');
    expect(screen.queryByText('正在读取完整明细与可用筛选项…')).not.toBeInTheDocument();
    expect(view.container.querySelector('.ledger-lead')).toHaveAttribute('data-held');
    expect(screen.getByText('正在加载「本月」，下方暂为「本周」的数据')).toBeInTheDocument();
    fireEvent.click(within(view.container.querySelector<HTMLElement>('.detail-filter-active')!).getByRole('button', { name: /工具：codex/ }));
    expect(onFilterChange).toHaveBeenCalledWith('tools', []);

    view.rerender(<LogsTable {...props} range="month" loading={false} />);
    expect(frame).not.toHaveAttribute('data-held');
  });

  it('加载更多与翻页失败后的重试都显示进行中', () => {
    const paged = { ...details, hasMore: true, nextCursor: 'next', totalCount: 2 };
    const view = render(<LogsTable {...baseProps} details={paged} />);
    expect(button('加载更多消耗明细')).toBeEnabled();
    view.rerender(<LogsTable {...baseProps} details={paged} loadingMore />);
    expectBusy('正在加载下一页消耗明细', '正在加载…');
    expect(button('正在加载下一页消耗明细').querySelector('.animate-spin')).toBeTruthy();
    view.rerender(<LogsTable {...baseProps} details={paged} error="网络中断" loadingMore />);
    expectBusy('正在重试加载下一页消耗明细', '加载中…');
  });
});

describe('LogsTable 金额列按小数点对齐（评审 V6）', () => {
  it('两位小数之后的位数放进固定宽度的尾巴，位数规则不变；读屏拿到没被拆开的写法', () => {
    renderLogsTable({
      ...details,
      items: [
        { ...details.items[0], id: 1, cost: 5.954 },
        { ...details.items[0], id: 2, sessionId: 'session-2', cost: 0.133 },
        { ...details.items[0], id: 3, sessionId: 'session-3', cost: 0.00001 },
      ],
      totalCount: 3,
    });
    const cells = [...document.querySelectorAll('.cost-aligned')];
    const parts = cells.map((cell) => [...cell.querySelectorAll('span[aria-hidden], span:not([class])')]
      .filter((span) => !span.classList.contains('sr-only'))
      .map((span) => span.textContent));
    expect(parts).toEqual([['≈$5.95', ''], ['≈$0.13', '30'], ['<$0.00', '01']]);
    // 每个单元格都留着尾巴这一格，小数点才对得齐。
    expect(cells.every((cell) => cell.querySelector('.cost-aligned-tail'))).toBe(true);
    expect(cells[1].querySelector('.sr-only')).toHaveTextContent('≈$0.1330');
    expect(cells[0].querySelector('.sr-only')).toBeNull();
  });
});

describe('LogsTable 工具显示名（评审 I5）', () => {
  it('表格里的工具用三端共用的显示名，与拆分面板、工具卡一致', () => {
    renderLogsTable({ ...details, items: [{ ...details.items[0], tool: 'opencode' }] });
    const row = screen.getByRole('button', { name: '展开此记录详情' }).closest('tr') as HTMLElement;
    const links = within(row).getAllByTitle('打开 OpenCode 专属看板');
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveTextContent(/OpenCode$/);
    // 图标自带的无障碍标题不算；可见文字里不再出现小写的工具编号。
    for (const link of links) expect(link.lastChild?.textContent).toBe('OpenCode');
  });
});

describe('LogsTable 工具图标', () => {
  const twoToolDetails: UsageDetailsResponse = {
    ...details,
    items: [
      { ...details.items[0], id: 1, tool: 'antigravity', inputTokens: 5000, outputTokens: 2000, sessionId: 'session-a' },
      { ...details.items[0], id: 2, tool: 'gemini', inputTokens: 1000, outputTokens: 500, sessionId: 'session-b' },
    ] as LogHistoryItem[],
    totalCount: 2,
  };

  it('每一行用工具自己的图标认工具，不再画色点', () => {
    renderLogsTable(twoToolDetails);
    for (const name of ['Antigravity', 'Gemini']) {
      const button = screen.getAllByTitle(`打开 ${name} 专属看板`)[0];
      expect(button.querySelector('.entity-dot')).toBeNull();
      expect(button.querySelector('svg, img')).not.toBeNull();
    }
  });
});

describe('LogsTable 按天分组', () => {
  const at = (id: number, timestamp: string, cost: number | null) => ({ ...details.items[0], id, timestamp, cost, sessionId: `s${id}` }) as LogHistoryItem;
  const days = (items: LogHistoryItem[], hasMore = false): UsageDetailsResponse => ({ ...details, items, hasMore, nextCursor: hasMore ? 'next' : null, totalCount: items.length });
  const heads = () => [...document.querySelectorAll('.log-day-head')].map((head) => head.textContent);

  it('每天一个标题带合计；没读全的那天、有费用不可得的那天不写合计', () => {
    const items = [at(1, '2026-08-21T12:00:00', 1.5), at(2, '2026-08-21T10:00:00', 2), at(3, '2026-08-20T10:00:00', null), at(4, '2026-08-19T10:00:00', 3)];
    render(<LogsTable {...baseProps} range="all" details={days(items, true)} />);
    const [first, second, third] = heads();
    expect(first).toContain('≈$3.50');
    expect(second).not.toContain('$');
    expect(third).not.toContain('$');
  });

  it('只看一天时不重复写日期', () => {
    render(<LogsTable {...baseProps} range="today" details={days([at(1, '2026-08-21T12:00:00', 1.5)])} />);
    expect(heads()).toEqual([]);
  });

  it('点一行空白处就展开，再点收起；点行里的按钮只做按钮的事', () => {
    const onOpenEntity = vi.fn();
    render(<LogsTable {...baseProps} onOpenEntity={onOpenEntity} details={details} />);
    const row = document.querySelector<HTMLElement>('.log-row')!;
    fireEvent.click(row.querySelector('.log-time')!);
    expect(screen.getByRole('button', { name: '收起此记录详情' })).toBeInTheDocument();
    fireEvent.click(row.querySelector('.log-time')!);
    expect(screen.getByRole('button', { name: '展开此记录详情' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByTitle('打开 Codex 专属看板')[0]);
    expect(onOpenEntity).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '展开此记录详情' })).toBeInTheDocument();
  });
});

describe('LogsTable 搜索与无结果恢复', () => {
  const empty = { ...details, items: [], totalCount: 0 };

  it('中文组词中取消已排队的查询，回车选字和表单提交不提前搜索，组词结束 300ms 才查一次', () => {
    vi.useFakeTimers();
    try {
      const onFilterChange = vi.fn();
      render(<LogsTable {...baseProps} details={details} onFilterChange={onFilterChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'a' } });
      vi.advanceTimersByTime(250);
      fireEvent.compositionStart(input);
      fireEvent.change(input, { target: { value: 'abenji' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.submit(input.closest('form')!);
      vi.advanceTimersByTime(600);
      expect(onFilterChange).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: 'a本机' } });
      fireEvent.compositionEnd(input);
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
      vi.advanceTimersByTime(299);
      expect(onFilterChange).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onFilterChange).toHaveBeenCalledExactlyOnceWith('search', 'a本机');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Escape 放弃草稿，清除文本立即生效一次且把焦点留在输入框', () => {
    vi.useFakeTimers();
    try {
      const onFilterChange = vi.fn();
      render(<LogsTable {...baseProps} details={details} filters={{ ...baseProps.filters, search: 'codex' }} onFilterChange={onFilterChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'pasted' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      vi.advanceTimersByTime(400);
      expect(input).toHaveValue('codex');
      expect(onFilterChange).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '清除文本搜索' }));
      expect(input).toHaveFocus();
      expect(input).toHaveValue('');
      vi.advanceTimersByTime(400);
      expect(onFilterChange).toHaveBeenCalledExactlyOnceWith('search', '');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([['清除筛选', details], ['清除筛选并恢复', empty]])('%s 不会让尚未生效的搜索在 300ms 后回来', (name, shown) => {
    vi.useFakeTimers();
    try {
      const onFilterChange = vi.fn();
      const onClearFilters = vi.fn();
      render(
        <LogsTable
          {...baseProps}
          details={shown}
          filters={{ ...baseProps.filters, tools: ['codex'] }}
          onFilterChange={onFilterChange}
          onClearFilters={onClearFilters}
        />,
      );
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'pending' } });
      fireEvent.click(screen.getByRole('button', { name }));
      vi.advanceTimersByTime(400);
      expect(screen.getByRole('textbox')).toHaveValue('');
      expect(onClearFilters).toHaveBeenCalledTimes(1);
      expect(onFilterChange).not.toHaveBeenCalled();
      expect(screen.getByRole('region', { name: '消耗明细筛选' })).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });

  it('无结果时列出实际生效的每一项，逐项移除只请求对应维度，不清除范围和其他条件', () => {
    const onFilterChange = vi.fn();
    const onClearFilters = vi.fn();
    const filters = { tools: ['codex', 'claude'], machines: ['Laptop'], models: ['gpt-5'], providers: ['relay'], search: 'foo' };
    render(<LogsTable {...baseProps} details={empty} filters={filters} onFilterChange={onFilterChange} onClearFilters={onClearFilters} />);
    const applied = within(screen.getByRole('group', { name: '消耗明细筛选' }));
    expect(applied.getAllByRole('button')).toHaveLength(6);
    fireEvent.click(applied.getByRole('button', { name: /工具：claude/ }));
    fireEvent.click(applied.getByRole('button', { name: /文本搜索：foo/ }));
    fireEvent.click(applied.getByRole('button', { name: /账号：relay/ }));
    expect(onFilterChange.mock.calls).toEqual([['tools', ['codex']], ['search', ''], ['providers', []]]);
    expect(onClearFilters).not.toHaveBeenCalled();
  });

  it('跨本地与云端切换不带入未应用的搜索', () => {
    vi.useFakeTimers();
    try {
      const onFilterChange = vi.fn();
      const view = render(<LogsTable {...baseProps} details={details} onFilterChange={onFilterChange} />);
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'local-session' } });
      view.rerender(<LogsTable {...baseProps} scope="cloud" details={details} onFilterChange={onFilterChange} />);
      vi.advanceTimersByTime(400);
      expect(screen.getByRole('textbox')).toHaveValue('');
      expect(onFilterChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('LogsTable 导出与缓存复用率', () => {

  it('shows the applied query on matching results and removes just one value', () => {
    const onFilterChange = vi.fn();
    const filters = { tools: ['codex', 'claude'], machines: ['Studio-PC'], models: [], search: 'foo', providers: ['relay'] };
    render(<LogsTable {...baseProps} details={details} filters={filters} onFilterChange={onFilterChange} />);
    fireEvent.click(screen.getByRole('button', { name: /清除筛选.*claude/ }));
    expect(onFilterChange).toHaveBeenCalledExactlyOnceWith('tools', ['codex']);
    expect(screen.getByRole('button', { name: /清除筛选.*foo/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /relay/ })).toHaveLength(1);
  });

  it('describes export scope and identifiers before downloading', () => {
    const props = { ...baseProps, onExportCsv: vi.fn() };
    render(<LogsTable {...props} details={{ ...details, totalCount: 303_210 }} />);
    expect(screen.getByRole('button', { name: '导出 CSV' }))
      .toHaveAccessibleDescription(/导出全部 303,210 行.*费用.*会话.*设备/);
    expect(props.onExportCsv).not.toHaveBeenCalled();
  });

  it('summarises the cache hit rate from the filtered summary', () => {
    render(<LogsTable {...baseProps} details={details} />);
    const summary = document.querySelector('.ledger-lead') as HTMLElement;
    // 160 ÷ (1200 + 160)
    expect(within(summary).getByText('缓存复用率').nextElementSibling?.textContent).toBe('11.8%');
  });

  it('says the hit rate is unavailable when the summary has no read/write split', () => {
    const { cacheReadTokens: _read, cacheWriteTokens: _write, ...legacySummary } = details.filteredSummary;
    render(<LogsTable {...baseProps} details={{ ...details, filteredSummary: legacySummary }} />);
    const summary = document.querySelector('.ledger-lead') as HTMLElement;
    expect(within(summary).getByText('缓存复用率').nextElementSibling?.textContent).toBe('不可得');
  });

  it('offers CSV export only when wired, and disables it while exporting', () => {
    const onExportCsv = vi.fn();
    const { rerender } = render(<LogsTable {...baseProps} details={details} />);
    expect(screen.queryByRole('button', { name: /导出 CSV/ })).toBeNull();

    rerender(<LogsTable {...baseProps} details={details} onExportCsv={onExportCsv} />);
    fireEvent.click(screen.getByRole('button', { name: /导出 CSV/ }));
    expect(onExportCsv).toHaveBeenCalledTimes(1);

    rerender(<LogsTable {...baseProps} details={details} onExportCsv={onExportCsv} exporting />);
    expect(screen.getByRole('button', { name: /导出中/ })).toBeDisabled();
  });

  it('summarises output speed only when the summary carries timed gateway rows', () => {
    const { rerender } = render(<LogsTable {...baseProps} details={details} />);
    let summary = document.querySelector('.ledger-lead') as HTMLElement;
    expect(within(summary).queryByText('输出速度')).toBeNull();

    rerender(<LogsTable {...baseProps} details={{
      ...details,
      filteredSummary: { ...details.filteredSummary, timedRequests: 2, timedOutputTokens: 600, timedLatencyMs: 4000 },
    }} />);
    summary = document.querySelector('.ledger-lead') as HTMLElement;
    expect(within(summary).getByText('输出速度').nextElementSibling?.textContent).toBe('150.0 tok/s');
  });

  it('shows duration and output speed only for rows that carry a latency', () => {
    const timed: UsageDetailsResponse = {
      ...details,
      items: [
        { ...details.items[0], id: 1, outputTokens: 300, latencyMs: 1500, source: 'gateway' },
        { ...details.items[0], id: 2, sessionId: 'untimed' },
      ] as LogHistoryItem[],
      totalCount: 2,
    };
    render(<LogsTable {...baseProps} details={timed} />);
    const expandButtons = screen.getAllByRole('button', { name: '展开此记录详情' });
    fireEvent.click(expandButtons[0]);
    let detail = document.querySelector('.log-detail-row') as HTMLElement;
    expect(within(detail).getByText('耗时').nextElementSibling?.textContent).toBe('1.5 s');
    expect(within(detail).getByText('输出速度').nextElementSibling?.textContent).toBe('200.0 tok/s');

    fireEvent.click(screen.getAllByRole('button', { name: '展开此记录详情' })[0]);
    detail = document.querySelector('.log-detail-row') as HTMLElement;
    expect(within(detail).queryByText('耗时')).toBeNull();
    expect(within(detail).queryByText('输出速度')).toBeNull();
  });

  it('shows the estimated context composition only for rows that carry one', () => {
    const composed: UsageDetailsResponse = {
      ...details,
      items: [
        {
          ...details.items[0], id: 1, inputTokens: 900, cachedTokens: 100, source: 'gateway',
          context: { systemBytes: 100, toolsBytes: 600, historyBytes: 300, toolResultsBytes: 0, attachmentsBytes: 0, messages: 4, toolResults: 0, attachments: 0 },
        },
        { ...details.items[0], id: 2, sessionId: 'plain' },
      ] as LogHistoryItem[],
      totalCount: 2,
    };
    render(<LogsTable {...baseProps} details={composed} />);
    fireEvent.click(screen.getAllByRole('button', { name: '展开此记录详情' })[0]);
    let detail = document.querySelector('.log-detail-row') as HTMLElement;
    expect(within(detail).getByRole('img', { name: '系统提示 10%，工具定义 60%，对话历史 30%' })).toBeInTheDocument();
    expect(within(detail).getByText('工具定义').querySelector('b')?.textContent).toBe('≈600');
    expect(within(detail).getByText('4 条消息')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '展开此记录详情' })[0]);
    detail = document.querySelector('.log-detail-row') as HTMLElement;
    expect(within(detail).queryByText(/Context 构成/)).toBeNull();
  });

  it('shows the account filter as a removable chip and counts it as an active filter', () => {
    const onFilterChange = vi.fn();
    render(
      <LogsTable
        details={details}
        filters={{ tools: [], models: [], machines: [], search: '', providers: ['relay'] }}
        loading={false}
        loadingMore={false}
        error=""
        scope="local"
        range="today"
        onFilterChange={onFilterChange}
        onClearFilters={vi.fn()}
        onRetry={vi.fn()}
        onLoadMore={vi.fn()}
        onOpenEntity={vi.fn()}
      />,
    );
    const group = screen.getByRole('group', { name: '账号筛选' });
    expect(group).toHaveTextContent('relay');
    expect(screen.getByRole('button', { name: /清除筛选/ })).toBeEnabled();
    fireEvent.click(within(group).getByRole('button', { name: '移除账号筛选：relay' }));
    expect(onFilterChange).toHaveBeenCalledWith('providers', []);
  });
});

describe('LogsTable 后台更新', () => {
  const next: UsageDetailsResponse = {
    ...details, items: [{ ...details.items[0], id: 900, sessionId: 'just-in' }, ...details.items], totalCount: details.totalCount + 3,
  };
  let main: HTMLElement;

  beforeEach(() => {
    main = document.createElement('section');
    main.id = 'main-content';
    main.scrollTo = vi.fn() as unknown as typeof main.scrollTo;
    document.body.append(main);
    sizeWindow(860);
  });
  afterEach(() => {
    main.remove();
    vi.restoreAllMocks();
  });

  /** 滚动区这么高；卡片从页面 500px 处开始，记录再往下 120px。 */
  function sizeWindow(height: number) {
    Object.defineProperty(main, 'clientHeight', { configurable: true, value: height });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.matches('.logs-panel') ? 500 : this.matches('.log-table > tbody') ? 620 : main.scrollTop;
      return new DOMRect(0, top - main.scrollTop, 100, 40);
    });
  }

  function renderTable(shown: UsageDetailsResponse = details) {
    const onApplyUpdate = vi.fn();
    const props = { ...baseProps, details: shown, onApplyUpdate };
    const view = render(<LogsTable {...props} update={null} />, { container: main });
    return {
      onApplyUpdate,
      arrive: () => view.rerender(<LogsTable {...props} update={next} />),
      settle: () => view.rerender(<LogsTable {...props} details={next} update={null} />),
    };
  }

  it('停在第一页顶部、没有展开时直接换上，不出提示，新到的行高亮一下', () => {
    const { onApplyUpdate, arrive, settle } = renderTable();
    arrive();
    expect(onApplyUpdate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '有 3 条新记录' })).toBeNull();
    settle();
    const rows = [...document.querySelectorAll('.log-table tbody tr')];
    expect(rows.map((row) => row.classList.contains('is-fresh'))).toEqual([true, ...details.items.map(() => false)]);
  });

  it('已滚动时不动，提示条数，点了再换并回到顶部', () => {
    const { onApplyUpdate, arrive } = renderTable();
    main.scrollTop = 400;
    arrive();
    expect(onApplyUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '有 3 条新记录' }));
    expect(onApplyUpdate).toHaveBeenCalledTimes(1);
    expect(main.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  });

  it('窗口矮到在页首看不见记录时，点了停在表格开头，焦点也在表格上', () => {
    sizeWindow(480);
    const { arrive } = renderTable();
    main.scrollTop = 900;
    arrive();
    fireEvent.click(screen.getByRole('button', { name: '有 3 条新记录' }));
    expect(main.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 488 }));
    expect(screen.getByRole('region', { name: /明细记录表格/ })).toHaveFocus();
  });

  it('展开着一行时不动，展开的行留着', () => {
    const { onApplyUpdate, arrive } = renderTable();
    fireEvent.click(screen.getAllByRole('button', { name: '展开此记录详情' })[0]);
    arrive();
    expect(onApplyUpdate).not.toHaveBeenCalled();
    expect(document.querySelector('.log-detail-row')).not.toBeNull();
    expect(screen.getByRole('button', { name: '有 3 条新记录' })).toBeInTheDocument();
  });

  it('已加载多页时不动', () => {
    const older = [998, 999].map((id) => ({ ...details.items[0], id, sessionId: 'page-two' }));
    const { onApplyUpdate, arrive } = renderTable({ ...details, items: [...details.items, ...older] });
    arrive();
    expect(onApplyUpdate).not.toHaveBeenCalled();
  });
});
