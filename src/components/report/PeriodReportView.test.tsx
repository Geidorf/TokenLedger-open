import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { BehaviorAnalysisResponse, StatsData } from '../../types';
import { setLangPreference } from '../../i18n';
import { usePeriodReport, usePeriodReportSettings } from '../../hooks/usePeriodReport';
import { downloadPeriodReportHtml, downloadPeriodReportImage, printPeriodReport } from '../../utils/periodReportExport';
import { PeriodReportView } from './PeriodReportView';

vi.mock('../../hooks/usePeriodReport', () => ({
  usePeriodReport: vi.fn(),
  usePeriodReportSettings: vi.fn(),
}));

vi.mock('../../utils/periodReportExport', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../utils/periodReportExport')>(),
  downloadPeriodReportHtml: vi.fn(),
  downloadPeriodReportImage: vi.fn(),
  printPeriodReport: vi.fn(),
}));

function stats(): StatsData {
  return {
    summary: {
      totalTokens: 300,
      inputTokens: 200,
      outputTokens: 100,
      cachedTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalCost: 1,
      totalRequests: 2,
      avgTokensPerReq: 150,
    },
    tools: {},
    models: {},
    trends: [],
    heatmap: {},
    history: [],
  };
}

function behavior(sessions: BehaviorAnalysisResponse['sessions']): BehaviorAnalysisResponse {
  return {
    meta: { sessionsTruncated: false, sessionLimit: 100 },
    sessions,
  } as unknown as BehaviorAnalysisResponse;
}

function mockReport(scope: 'local' | 'cloud', sessions: BehaviorAnalysisResponse['sessions'], current = stats()) {
  vi.mocked(usePeriodReport).mockReturnValue({
    data: { current, previous: null, behavior: behavior(sessions), budgetRules: [] },
    loading: false,
    error: '',
    reload: vi.fn(),
  });
  vi.mocked(usePeriodReportSettings).mockReturnValue({
    settings: { weekly: false, monthly: false },
    loaded: true,
    saving: false,
    error: '',
    save: vi.fn(),
  });
  return render(
    <PeriodReportView
      scope={scope}
      timezone="Asia/Shanghai"
      quotaProviders={[]}
      onNotify={vi.fn()}
      today="2026-10-21"
    />,
  );
}

describe('PeriodReportView session entries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLangPreference('zh');
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    setLangPreference('zh');
    window.history.replaceState(null, '', '/');
  });

  it('inspects a whole week with an exact readout, including a quiet day, and resets to peak', () => {
    mockReport('local', [], { ...stats(), heatmap: { '2026-10-14': 29, '2026-10-18': 271 } });
    const day = screen.getByRole('slider', { name: '每日有效 Token' });
    expect(day).toHaveAttribute('max', '7');
    expect(day).toHaveAttribute('aria-valuetext', '2026-10-18 · 271 Token');
    fireEvent.change(day, { target: { value: 1 } });
    expect(day).toHaveAttribute('aria-valuetext', '2026-10-12 · 0 Token');
    fireEvent.change(day, { target: { value: 3 } });
    expect(day).toHaveAttribute('aria-valuetext', '2026-10-14 · 29 Token');
    fireEvent.click(screen.getByRole('button', { name: /峰值/ }));
    expect(day).toHaveValue('7');
    expect(vi.mocked(usePeriodReport).mock.results[0].value.reload).not.toHaveBeenCalled();
  });

  it('does not invent zero-use days when the breakdown is missing', () => {
    mockReport('local', []);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.getByText(/每日明细与本期合计不一致/)).toBeInTheDocument();
  });

  it('resets the day for a new period and keeps the chosen period on reselecting monthly', () => {
    mockReport('local', [], { ...stats(), heatmap: { '2026-09-28': 300, '2026-10-14': 300 } });
    const monthly = screen.getByRole('button', { name: '月报' });
    fireEvent.click(monthly);
    expect(screen.getByRole('slider')).toHaveAttribute('max', '30');
    fireEvent.change(screen.getByRole('slider'), { target: { value: 1 } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '0' } });
    fireEvent.click(monthly);
    expect(screen.getByRole('combobox')).toHaveValue('0');
    expect(screen.getByRole('slider')).toHaveAttribute('max', '21');
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '2026-10-14 · 300 Token');
  });

  it('jumps to a section by keyboard focus without replacing the route', () => {
    mockReport('local', [{ id: 'demo', tool: 'codex', tokens: 300, requests: 2, cost: 1 }]);
    fireEvent.click(screen.getByRole('button', { name: '用量排行' }));
    expect(screen.getByRole('group', { name: '用量排行' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '最贵的会话' }));
    expect(screen.getByRole('region', { name: '最贵的会话' })).toHaveFocus();
    expect(window.location.hash).toBe('');
  });

  it('uses one cost setting for all three actions and the cost-ranked session preview', async () => {
    mockReport('local', [{ id: 'demo', tool: 'codex', tokens: 300, requests: 2, cost: 1 }]);
    const checkbox = screen.getByRole('checkbox', { name: '隐藏费用' });
    for (const hidden of [false, true, false]) {
      if ((checkbox as HTMLInputElement).checked !== hidden) fireEvent.click(checkbox);
      expect(screen.queryByRole('button', { name: '打开会话 demo 的详情' }) !== null).toBe(!hidden);
      for (const [name, fn] of [['图片', downloadPeriodReportImage], ['HTML', downloadPeriodReportHtml], ['PDF', printPeriodReport]] as const) {
        const button = screen.getByRole('button', { name });
        expect(button).toHaveAccessibleDescription(hidden ? '导出不含费用' : '导出含费用');
        await act(async () => { fireEvent.click(button); });
        expect(fn).toHaveBeenLastCalledWith(expect.objectContaining({ scope: 'local' }), expect.objectContaining({ hideCosts: hidden }));
      }
    }
  });

  it('opens a local session with its original tool ID and URL-encodes special characters', () => {
    mockReport('local', [{ id: 'a/b c#1', tool: 'codex', tokens: 300, requests: 2, cost: 1 }]);
    const button = screen.getByRole('button', { name: '打开会话 a/b c#1 的详情' });
    fireEvent.click(button);
    expect(window.location.hash).toBe('#session/codex/a%2Fb%20c%231');
    expect(screen.getByText('打开后查看本机完整会话，范围可能超出当前报告或请求。')).toBeInTheDocument();
  });

  it('does not show entries for cloud reports or placeholder session IDs', () => {
    const cloud = mockReport('cloud', [{ id: 'cloud-session', tool: 'codex', tokens: 300, requests: 2, cost: 1 }]);
    expect(screen.queryByRole('button', { name: /打开会话/ })).toBeNull();
    cloud.unmount();

    mockReport('local', [
      { id: 'unknown_session', tool: 'codex', tokens: 300, requests: 2, cost: 1 },
      { id: '', tool: 'codex', tokens: 200, requests: 1, cost: 0.5 },
      { id: 'real-id', tool: '', tokens: 100, requests: 1, cost: 0.25 },
    ]);
    expect(screen.queryByRole('button', { name: /打开会话/ })).toBeNull();
  });

  it('keeps the same session ID under different tools as separate entries', () => {
    mockReport('local', [
      { id: 'same', tool: 'codex', tokens: 300, requests: 2, cost: 1 },
      { id: 'same', tool: 'claude', tokens: 200, requests: 1, cost: 0.5 },
    ]);
    const buttons = screen.getAllByRole('button', { name: '打开会话 same 的详情' });
    expect(buttons).toHaveLength(2);
    expect(screen.getAllByText('打开后查看本机完整会话，范围可能超出当前报告或请求。')).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(window.location.hash).toBe('#session/codex/same');
    fireEvent.click(buttons[1]);
    expect(window.location.hash).toBe('#session/claude/same');
  });

  it('switches the full-history hint with the interface language', () => {
    mockReport('local', [{ id: 's1', tool: 'codex', tokens: 300, requests: 2, cost: 1 }]);
    expect(screen.getByText('打开后查看本机完整会话，范围可能超出当前报告或请求。')).toBeInTheDocument();
    act(() => setLangPreference('en'));
    expect(screen.getByText('Opens the full local session, which may extend beyond this report or request.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open details of session s1' })).toBeInTheDocument();
  });

  it('renders the whole report in English and switches back instantly', () => {
    mockReport('local', [{ id: 's1', tool: 'codex', tokens: 300, requests: 2, cost: 1 }]);
    act(() => setLangPreference('en'));
    expect(screen.getByRole('heading', { name: 'Weekly usage report · Oct 12—Oct 18' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('option', { name: 'Last week · Oct 12—Oct 18' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'This week · Oct 19—Oct 25 (in progress)' })).toBeInTheDocument();
    expect(screen.getByText('Compared with the previous week (10-05 to 10-11)')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Monday reminder' })).toBeInTheDocument();
    const page = document.querySelector('.period-report');
    expect(page?.textContent).not.toMatch(/[\u4e00-\u9fff]/);

    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    expect(screen.getByRole('heading', { name: 'Monthly usage report · September 2026' })).toBeInTheDocument();
    expect(screen.getByText('Compared with August (08-01 to 08-31)')).toBeInTheDocument();

    act(() => setLangPreference('zh'));
    expect(screen.getByRole('heading', { name: '用量月报 · 2026年9月' })).toBeInTheDocument();
  });

  it('keeps the shown report under its own heading until the next one is ready, and does not export it meanwhile', () => {
    const { rerender } = mockReport('local', []);
    const ready = vi.mocked(usePeriodReport).getMockImplementation()!;
    vi.mocked(usePeriodReport).mockReturnValue({ data: null, loading: true, error: '', reload: vi.fn() });

    fireEvent.click(screen.getByRole('button', { name: '月报' }));
    expect(screen.getByRole('heading', { name: /用量周报/ })).toBeInTheDocument();
    expect(document.querySelector('.report-body')).toHaveAttribute('data-held', 'true');
    for (const name of ['图片', 'HTML', 'PDF']) expect(screen.getByRole('button', { name })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'HTML' }));
    expect(downloadPeriodReportHtml).not.toHaveBeenCalled();
    expect(screen.getByText(/正在汇总.*的用量/)).toHaveClass('sr-only');

    vi.mocked(usePeriodReport).mockImplementation(ready);
    rerender(<PeriodReportView scope="local" timezone="Asia/Shanghai" quotaProviders={[]} onNotify={vi.fn()} today="2026-10-21" />);
    expect(screen.getByRole('heading', { name: /用量月报/ })).toBeInTheDocument();
    expect(document.querySelector('.report-body')).not.toHaveAttribute('data-held');
    expect(screen.getByRole('button', { name: 'HTML' })).toBeEnabled();
  });

  it('keeps the failure in place while a retry is running', async () => {
    let settle!: () => void;
    const reload = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    mockReport('local', []).unmount();
    vi.mocked(usePeriodReport).mockReturnValue({ data: null, loading: false, error: '账本正忙', reload });
    render(<PeriodReportView scope="local" timezone="Asia/Shanghai" quotaProviders={[]} onNotify={vi.fn()} today="2026-10-21" />);

    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toHaveTextContent('账本正忙');
    expect(within(screen.getByRole('alert')).getByRole('button')).toHaveAttribute('aria-busy', 'true');
    await act(async () => settle());
    expect(within(screen.getByRole('alert')).getByRole('button')).toBeEnabled();
  });
});
