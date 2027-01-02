import { describe, expect, it, vi } from 'vitest';
import type { BehaviorAnalysisResponse, StatsData } from '../types';
import type { BudgetRule } from './contracts/budget';
import { budgetSummary, buildPeriodReport, budgetUsed, compareValues, defaultReportOffset, describeDelta, reportBars, reportFileSlug, reportPeriod, reportPeriodOptions, weekStart } from './periodReport';
import { budgetPercentText, generatePeriodReportHtml, printPeriodReport, renderPeriodReportImage } from './periodReportExport';

function stats(input: number, output: number, extra: Partial<StatsData> = {}): StatsData {
  return {
    summary: {
      totalTokens: input + output,
      inputTokens: input,
      outputTokens: output,
      cachedTokens: 300,
      cacheReadTokens: 200,
      cacheWriteTokens: 100,
      totalCost: 12.5,
      totalRequests: 40,
      avgTokensPerReq: 10,
    },
    tools: {
      codex: { name: 'codex', input: input * 0.75, output: output * 0.75, cached: 0, total: (input + output) * 0.75, cost: 9, requests: 30 },
      claude: { name: 'claude', input: input * 0.25, output: output * 0.25, cached: 0, total: (input + output) * 0.25, cost: 3.5, requests: 10 },
    },
    models: {
      'gpt-5-codex': { name: 'gpt-5-codex', total: input + output, requests: 40, input, output, cost: 12.5 },
    },
    trends: [],
    heatmap: { '2026-10-13': 100, '2026-10-15': input + output - 100, '2026-10-01': 999 },
    history: [],
    ...extra,
  };
}

const rule = (patch: Partial<BudgetRule>): BudgetRule => ({
  id: 'r', enabled: true, period: 'week', metric: 'cost', scopeKind: 'all', scopeId: '', limit: 10, warnPercent: 80, ...patch,
});

describe('reportPeriod', () => {
  it('uses Monday weeks and compares a finished week with the whole week before', () => {
    expect(weekStart('2026-10-24')).toBe('2026-10-19');
    const last = reportPeriod('week', -1, '2026-10-24');
    expect(last).toMatchObject({
      start: '2026-10-12', end: '2026-10-18', complete: true,
      previousStart: '2026-10-05', previousEnd: '2026-10-11', shortLabel: '上周', label: '10月12日—10月18日',
    });
  });

  it('compares a running period with the same number of days', () => {
    const week = reportPeriod('week', 0, '2026-10-21');
    expect(week).toMatchObject({ start: '2026-10-19', end: '2026-10-21', complete: false, previousStart: '2026-10-12', previousEnd: '2026-10-14' });
    const month = reportPeriod('month', 0, '2026-03-31');
    expect(month).toMatchObject({ start: '2026-03-01', end: '2026-03-31', previousStart: '2026-02-01', previousEnd: '2026-02-28' });
  });

  it('walks whole months across a year boundary', () => {
    const january = reportPeriod('month', -1, '2027-02-03');
    expect(january).toMatchObject({ start: '2027-01-01', end: '2027-01-31', previousStart: '2026-12-01', previousEnd: '2026-12-31', label: '2027年1月' });
    expect(reportPeriodOptions('month', '2027-02-03')).toHaveLength(6);
  });
});

describe('年报', () => {
  it('compares a finished year with the whole year before and a running one with the same dates', () => {
    expect(reportPeriod('year', -1, '2027-01-02')).toMatchObject({
      start: '2026-01-01', end: '2026-12-31', complete: true, previousStart: '2025-01-01', previousEnd: '2025-12-31', shortLabel: '去年', label: '2026年',
    });
    // 闰年：按日历日对齐，不按天数，否则 3 月以后会差一天。
    expect(reportPeriod('year', 0, '2028-03-10')).toMatchObject({ end: '2028-03-10', complete: false, previousEnd: '2027-03-10' });
    expect(reportPeriod('year', 0, '2028-02-29')).toMatchObject({ previousEnd: '2027-02-28' });
  });

  it('opens last year in January and this year afterwards', () => {
    expect(defaultReportOffset('year', '2027-01-31')).toBe(-1);
    expect(defaultReportOffset('year', '2027-02-01')).toBe(0);
    expect(defaultReportOffset('month', '2027-02-01')).toBe(-1);
  });

  it('draws twelve months and counts the longest run of days', () => {
    const period = reportPeriod('year', -1, '2027-01-02');
    const heatmap = { '2026-02-28': 100, '2026-03-01': 200, '2026-03-02': 50, '2026-10-15': 650 };
    const report = buildPeriodReport({ period, scope: 'local', current: stats(800, 200, { heatmap }), previous: null });
    const { bars, peak } = reportBars(report);
    expect(bars).toHaveLength(12);
    expect(bars[2]).toEqual({ date: '2026-03', tokens: 250 });
    expect(peak).toEqual({ date: '2026-10', tokens: 650 });
    expect(report.longestStreakDays).toBe(3);
    expect(report.highlights).toContain('最长连续使用 3 天');
    expect(reportFileSlug(period)).toBe('yearly-2026-01-01_2026-12-31');
    expect(generatePeriodReportHtml(report)).toContain('YEARLY REPORT');
    // 逐日数据对不上总数时，连续天数与峰值都不说。
    const partial = buildPeriodReport({ period, scope: 'local', current: stats(900, 200, { heatmap }), previous: null });
    expect(partial.longestStreakDays).toBeNull();
    expect(reportBars(partial).peak).toBeNull();
  });
});

describe('compareValues', () => {
  it('never invents a percentage without a baseline', () => {
    expect(compareValues(5, 0)).toEqual({ kind: 'new' });
    expect(compareValues(0, 0)).toEqual({ kind: 'flat' });
    expect(compareValues(null, 4)).toEqual({ kind: 'unavailable' });
    expect(describeDelta(compareValues(15, 10))).toBe('+50.0%');
    expect(describeDelta(compareValues(5, 10))).toBe('−50.0%');
  });
});

describe('buildPeriodReport', () => {
  const period = reportPeriod('week', -1, '2026-10-21');

  it('summarises the period against the previous one with the dashboard formulas', () => {
    const report = buildPeriodReport({ period, scope: 'local', current: stats(1500, 500), previous: stats(750, 250), now: new Date('2026-10-21T02:00:00Z') });
    expect(report.totals).toMatchObject({ effectiveTokens: 2000, requests: 40, cost: 12.5, activeDays: 2 });
    expect(report.totals.cacheReuse).toBeCloseTo(200 / 1700);
    expect(report.deltas.tokens).toEqual({ kind: 'change', percent: 100 });
    expect(report.deltas.cost).toEqual({ kind: 'flat' });
    expect(report.days).toHaveLength(7);
    expect(report.peakDay?.date).toBe('2026-10-15');
    expect(report.agents.map((row) => row.name)).toEqual(['Codex', 'Claude']);
    expect(report.agents[0].share).toBeCloseTo(0.75);
    expect(report.accounts).toBeNull();
    expect(report.highlights[0]).toContain('多 100%');
  });

  it('treats an empty cloud baseline as missing, not as a real zero', () => {
    const empty = stats(0, 0);
    empty.summary.totalRequests = 0;
    empty.tools = {};
    const cloud = buildPeriodReport({ period, scope: 'cloud', current: stats(10, 10), previous: empty });
    expect(cloud.deltas.tokens).toEqual({ kind: 'missing' });
    expect(describeDelta(cloud.deltas.tokens)).toBe('基线缺失');
    expect(cloud.previous).toBeNull();
    expect(cloud.agents[0].delta).toEqual({ kind: 'unavailable' });
    const local = buildPeriodReport({ period, scope: 'local', current: stats(10, 10), previous: empty });
    expect(local.deltas.tokens).toEqual({ kind: 'new' });
  });

  it('keeps a breakdown row without input or output as unknown, not zero', () => {
    const current = stats(1500, 500);
    current.tools.claude = { name: 'claude', cached: 0, total: 0, cost: 3.5, requests: 10 } as unknown as typeof current.tools.claude;
    const report = buildPeriodReport({ period, scope: 'local', current, previous: stats(750, 250) });
    const claude = report.agents.find((row) => row.id === 'claude');
    expect(claude).toMatchObject({ tokens: null, share: null, delta: { kind: 'unavailable' }, requests: 10 });
    expect(report.agents.map((row) => row.id)).toEqual(['codex', 'claude']);
    expect(report.highlights.join()).not.toContain('用量最多');
    expect(generatePeriodReportHtml(report)).toContain('不可得');
  });

  it('takes the leading sessions of the cost ranking in the order they were read', () => {
    const behavior = {
      meta: { sessionsTruncated: false, sessionLimit: 100 },
      sessions: [
        { id: 'c', tool: 'codex', tokens: 50, requests: 2, cost: 7 },
        { id: 'b', tool: 'claude', tokens: 10, requests: 1, cost: 4 },
        { id: 'a', tool: 'claude-code', tokens: 900, requests: 3, cost: null },
      ],
    } as unknown as BehaviorAnalysisResponse;
    const report = buildPeriodReport({ period, scope: 'local', current: stats(10, 10), previous: null, behavior });
    expect(report.sessions?.map((session) => session.id)).toEqual(['c', 'b', 'a']);
    expect(report.sessionsNote).toBeNull();
    expect(buildPeriodReport({ period, scope: 'local', current: stats(10, 10), previous: null, behavior, sessionLimit: 2 }).sessions).toHaveLength(2);
    expect(report.sessions?.find((session) => session.id === 'a')).toMatchObject({ toolId: 'claude-code', tool: 'Claude-code' });
    expect(report.deltas.tokens).toEqual({ kind: 'unavailable' });
    const cloud = buildPeriodReport({ period, scope: 'cloud', current: stats(10, 10), previous: null, behavior });
    expect(cloud.sessions).toBeNull();
    expect(cloud.sessionsNote).toContain('本机账本');
  });

  it('keeps tool IDs distinct when the same session ID appears under different tools', () => {
    const behavior = {
      meta: { sessionsTruncated: false, sessionLimit: 100 },
      sessions: [
        { id: 'same-id', tool: 'claude', tokens: 10, requests: 1, cost: 1 },
        { id: 'same-id', tool: 'codex', tokens: 10, requests: 1, cost: 1 },
      ],
    } as unknown as BehaviorAnalysisResponse;
    const report = buildPeriodReport({ period, scope: 'local', current: stats(10, 10), previous: null, behavior });
    expect(report.sessions?.map(({ id, toolId }) => ({ id, toolId }))).toEqual([
      { id: 'same-id', toolId: 'claude' },
      { id: 'same-id', toolId: 'codex' },
    ]);
  });

  it('rechecks only budgets of the same period, like the backend', () => {
    const current = stats(1500, 500);
    const report = buildPeriodReport({
      period, scope: 'local', current, previous: null,
      budgetRules: [rule({ id: 'over', limit: 10 }), rule({ id: 'month', period: 'month' }), rule({ id: 'tool', metric: 'tokens', scopeKind: 'tool', scopeId: 'claude', limit: 1000 })],
    });
    expect(report.budgets.map((budget) => [budget.id, budget.level])).toEqual([['over', 'over'], ['tool', 'ok']]);
    expect(budgetUsed(rule({ scopeKind: 'provider', scopeId: 'x' }), current)).toBeNull();
    const unknown = buildPeriodReport({ period, scope: 'local', current, previous: null, budgetRules: [rule({ id: 'tool', metric: 'tokens', scopeKind: 'tool', scopeId: 'claude', limit: 1000 }), rule({ id: 'acct', scopeKind: 'provider', scopeId: 'x' })] });
    expect(unknown.budgets.map((budget) => budget.level)).toEqual(['ok', 'unavailable']);
    expect(budgetSummary(unknown.budgets)).toBe('1 项无法核对');
    expect(unknown.highlights.join()).not.toContain('预算全部');
    expect(budgetSummary(unknown.budgets.slice(0, 1))).toBe('全部在上限内');
    expect(budgetUsed(rule({ scopeKind: 'model', scopeId: 'missing' }), current)).toBe(0);
  });
});

describe('generatePeriodReportHtml', () => {
  const period = reportPeriod('week', -1, '2026-10-21');

  it('escapes names and leaves amounts out when costs are hidden', () => {
    const current = stats(100, 100);
    current.tools['<x>'] = { name: '<img src=x>', input: 5, output: 5, cached: 0, total: 10, cost: 1, requests: 1 };
    const report = buildPeriodReport({ period, scope: 'local', current, previous: stats(50, 50) });
    const hidden = generatePeriodReportHtml(report, { hideCosts: true });
    expect(hidden).not.toContain('<img src=x>');
    expect(hidden).toContain('&lt;img src=x&gt;');
    expect(hidden).not.toMatch(/\$\d/);
    expect(hidden).toContain('费用已隐藏');
    expect(generatePeriodReportHtml(report)).toContain('$12.50');
  });

  it('keeps account names and cost-ranked sessions out of shareable files', () => {
    const current = stats(100, 100, { providers: { 'acct-secret@example': { name: 'acct-secret@example', input: 50, output: 50, cached: 0, total: 100, cost: 1, requests: 2 } } } as Partial<StatsData>);
    const behavior = {
      meta: { sessionsTruncated: false, sessionLimit: 100 },
      sessions: [{ id: 'session-abcdef123456', tool: 'codex', tokens: 9, requests: 1, cost: 2 }],
    } as unknown as BehaviorAnalysisResponse;
    const report = buildPeriodReport({
      period, scope: 'local', current, previous: null, behavior,
      budgetRules: [rule({ id: 'acct', scopeKind: 'provider', scopeId: 'acct-secret@example', limit: 5 })],
    });
    const shown = generatePeriodReportHtml(report);
    expect(shown).not.toContain('acct-secret');
    expect(shown).not.toContain('session-abcdef123456');
    expect(shown).not.toContain('#session/');
    expect(shown).not.toContain('toolId');
    expect(shown).toContain('账号预算');
    expect(shown).toContain('最贵的会话');
    const hidden = generatePeriodReportHtml(report, { hideCosts: true });
    expect(hidden).not.toContain('最贵的会话');
    expect(hidden).not.toContain('123456');
  });

  it.each([false, true])('protects account labels and short IDs across HTML, print and image (hideCosts=%s)', async (hideCosts) => {
    const behavior = {
      meta: { sessionsTruncated: false, sessionLimit: 100 },
      sessions: [
        { id: 'short-x', tool: 'codex', tokens: 15, requests: 1, cost: 2 },
        { id: 'long-session-tail-x', tool: 'codex', tokens: 9, requests: 1, cost: 1 },
      ],
    } as unknown as BehaviorAnalysisResponse;
    const report = buildPeriodReport({
      period, scope: 'local', current: stats(100, 100), previous: null, behavior,
      budgetRules: [rule({ id: 'money', limit: 10 }), rule({ id: 'usage', metric: 'tokens', limit: 800 })],
    });
    report.quotas = [{
      key: 'quota-key', provider: 'demo-account', window: 'demo-window', remaining: 47, level: 'warn',
      stale: false, resetsAt: null, sourceNumber: 1, windowNumber: 2, windowMinutes: 300,
    }];
    const html = generatePeriodReportHtml(report, { hideCosts });
    expect(html).toContain('窗口 #2 · 300 分钟');
    expect(html).toContain('47%');
    expect(html).toContain('25%');
    expect(html).not.toMatch(/short-x|tail-x|demo-account|demo-window|quota-key/);
    expect(html.includes('$12.50')).toBe(!hideCosts);
    expect(html.includes('最贵的会话')).toBe(!hideCosts);
    expect(html.includes('已超出')).toBe(!hideCosts);

    const printing = printPeriodReport(report, { hideCosts });
    const frame = document.querySelector('iframe')!;
    const print = vi.fn();
    const sheets: string[] = [];
    // jsdom 没有样式表对象；真实浏览器里的效果由 e2e/packaged-csp.spec.ts 看。
    class CSSStyleSheet { replaceSync(css: string) { sheets.push(css); } }
    Object.assign(frame.contentWindow!, { focus: vi.fn(), print, CSSStyleSheet });
    // 应用内的 CSP 会拦掉内联样式：打印用的文档一处都不能有，样式另外装上，正文与 HTML 导出相同。
    expect(frame.srcdoc).not.toMatch(/<style|\sstyle=/);
    const embedded = /\n  <style>([\s\S]*)<\/style>/.exec(html)!;
    expect(frame.srcdoc).toBe(html.replace(embedded[0], ''));
    frame.dispatchEvent(new Event('load'));
    await printing;
    frame.remove();
    expect(print).toHaveBeenCalled();
    expect(sheets).toEqual([embedded[1]]);

    const lines: string[] = [];
    const context = {
      beginPath: vi.fn(), moveTo: vi.fn(), arcTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
      fillRect: vi.fn(), measureText: () => ({ width: 0 }), fillText: (value: string) => lines.push(value),
    };
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    try {
      expect(renderPeriodReportImage(report, { hideCosts }).width).toBe(1080);
      expect(lines.join(' ')).not.toMatch(/short-x|tail-x|demo-account|demo-window|quota-key/);
      expect(lines.join(' ').includes('$12.50')).toBe(!hideCosts);
      expect(lines).toContain(hideCosts ? '1/1 达成' : '1/2 达成');
    } finally {
      spy.mockRestore();
    }
    expect(report.budgets).toHaveLength(2);
  });

  it('hides the spent ratio of cost budgets but not of token budgets', () => {
    const report = buildPeriodReport({
      period, scope: 'local', current: stats(100, 100), previous: null,
      budgetRules: [rule({ id: 'cost', limit: 25 }), rule({ id: 'tokens', metric: 'tokens', limit: 800 })],
    });
    expect(budgetPercentText(report.budgets[0], true)).toBe('已隐藏');
    expect(budgetPercentText(report.budgets[0], false)).toBe('50%');
    expect(budgetPercentText(report.budgets[1], true)).toBe('25%');
    expect(generatePeriodReportHtml(report, { hideCosts: true })).not.toContain('>50%<');
  });
});

describe('周期报告的英文文字', () => {
  it('期次名、对比与亮点按传入语言生成，日期区间不变', () => {
    const zh = reportPeriod('week', -1, '2026-10-21');
    const en = reportPeriod('week', -1, '2026-10-21', 'en');
    expect({ ...en, label: zh.label, previousLabel: zh.previousLabel, shortLabel: zh.shortLabel }).toEqual(zh);
    expect(en).toMatchObject({ label: 'Oct 12—Oct 18', shortLabel: 'Last week', previousLabel: 'the previous week' });
    expect(reportPeriod('week', 0, '2026-10-21', 'en').previousLabel).toBe('the same days last week');
    expect(reportPeriod('week', -3, '2026-10-21', 'en').shortLabel).toBe('Week of Sep 28');
    expect(reportPeriod('month', -1, '2026-10-21', 'en')).toMatchObject({ label: 'September 2026', shortLabel: 'Last month', previousLabel: 'August' });
    expect(reportPeriod('month', 0, '2026-10-21', 'en').previousLabel).toBe('the same days of September');
    expect(reportPeriod('month', -3, '2026-01-21', 'en')).toMatchObject({ label: 'October 2025', shortLabel: 'October 2025' });
    expect(reportPeriod('week', 0, '2026-01-01', 'en').label).toBe('Dec 29, 2025—Jan 4, 2026');
    expect(reportPeriodOptions('month', '2026-10-21', 2, 'en').map((option) => option.shortLabel)).toEqual(['This month', 'Last month']);
    expect(describeDelta({ kind: 'new' }, 'en')).toBe('No records in the previous period');
    expect(budgetSummary([], 'en')).toBe('All within limits');

    const report = buildPeriodReport({
      period: en,
      scope: 'cloud',
      current: stats(800, 200),
      previous: stats(400, 100),
      breakdownLimit: 1,
      lang: 'en',
      now: new Date('2026-10-21T08:00:00Z'),
    });
    expect(report.highlights[0]).toBe('Effective tokens 1.0K, 100% more than the previous week');
    expect(report.agents[0].name).toBe('Other (2)');
    expect(report.sessionsNote).toMatch(/^The cloud ledger has no session details/);
    expect(report.highlights.join(' ')).not.toMatch(/[一-鿿]/);
  });
});
