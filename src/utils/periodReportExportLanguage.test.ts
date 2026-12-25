import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BudgetRule } from './contracts/budget';
import { setLangPreference, type Lang } from '../i18n';
import type { BehaviorAnalysisResponse, StatsData } from '../types';
import { buildPeriodReport, reportPeriod, type PeriodReport, type ReportKind } from './periodReport';
import { generatePeriodReportHtml, renderPeriodReportImage } from './periodReportExport';

/** 汉字与全角标点：英文导出里一个都不该有。 */
const CHINESE_TEXT = /[^\n]*[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef][^\n]*/g;

function fixture(tokens = 300): StatsData {
  const row = { input: tokens - 100, output: 100, cached: 0, total: tokens, cost: 5, requests: 2 };
  return {
    summary: {
      totalTokens: tokens, inputTokens: tokens - 100, outputTokens: 100,
      cachedTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      totalCost: 5, totalRequests: 2, avgTokensPerReq: tokens / 2,
    },
    tools: { codex: { name: 'Codex CLI', ...row } },
    models: { 'gpt-5': { name: 'gpt-5', ...row } },
    trends: [], heatmap: { '2026-10-13': tokens }, history: [],
  };
}

const budget: BudgetRule = {
  id: 'weekly-cost', enabled: true, period: 'week', metric: 'cost',
  scopeKind: 'all', scopeId: '', limit: 4, warnPercent: 80,
};

function build(lang?: Lang, kind: ReportKind = 'week', offset = -1): PeriodReport {
  const report = buildPeriodReport({
    period: reportPeriod(kind, offset, '2026-10-21', lang),
    scope: 'local', current: fixture(), previous: fixture(200),
    behavior: {
      meta: { sessionsTruncated: false, sessionLimit: 100 },
      sessions: [{ id: 'session-abcdef', tool: 'codex', tokens: 9, requests: 1, cost: 2 }],
    } as unknown as BehaviorAnalysisResponse,
    budgetRules: [
      budget,
      { ...budget, id: 'account', scopeKind: 'provider', scopeId: 'a' },
      { ...budget, id: 'tokens', metric: 'tokens', limit: 10_000 },
      { ...budget, id: 'month', period: 'month' },
    ],
    now: new Date('2026-10-21T08:00:00Z'),
    lang,
  });
  report.quotas = [{
    key: 'k', provider: 'p', window: 'w', remaining: 47, level: 'warn', stale: true,
    resetsAt: '2026-10-22T00:00:00Z', sourceNumber: 1, windowNumber: 2, windowMinutes: 300,
  }];
  return report;
}

function imageLines(report: PeriodReport, hideCosts: boolean): string {
  const lines: string[] = [];
  const context = {
    beginPath: vi.fn(), moveTo: vi.fn(), arcTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    fillRect: vi.fn(), measureText: () => ({ width: 0 }), fillText: (value: string) => lines.push(value),
  };
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  try {
    renderPeriodReportImage(report, { hideCosts });
  } finally {
    spy.mockRestore();
  }
  return lines.join('\n');
}

afterEach(() => setLangPreference('zh'));

describe('周期报告的导出语言', () => {
  it('英文报告的 HTML 与图片没有中文字符，日期数字用英文写法', () => {
    setLangPreference('en');
    for (const [kind, offset] of [['week', -1], ['week', 0], ['month', -1], ['month', 0]] as const) {
      const report = build('en', kind, offset);
      for (const hideCosts of [false, true]) {
        const html = generatePeriodReportHtml(report, { hideCosts, appVersion: '1.2.3' });
        expect(html.match(CHINESE_TEXT)).toBeNull();
        expect(html).toContain('<html lang="en">');
        expect(html).toMatch(/Generated: 10\/21\/2026/);
        expect(imageLines(report, hideCosts).match(CHINESE_TEXT)).toBeNull();
      }
    }
    const title = new DOMParser().parseFromString(generatePeriodReportHtml(build('en')), 'text/html').querySelector('h1');
    expect(title?.textContent).toBe('Weekly usage report · Oct 12—Oct 18');
  });

  it('文字只看报告自带的语言：界面切到英文不改变中文报告', () => {
    const chinese = generatePeriodReportHtml(build());
    const image = imageLines(build(), false);
    setLangPreference('en');
    expect(generatePeriodReportHtml(build())).toBe(chinese);
    expect(imageLines(build(), false)).toBe(image);
    const exported = new DOMParser().parseFromString(chinese, 'text/html');
    expect(exported.documentElement.lang).toBe('zh-CN');
    expect(exported.querySelector('h1')?.textContent).toBe('用量周报 · 10月12日—10月18日');
    expect(generatePeriodReportHtml(build(), { hideCosts: true })).not.toMatch(/\$\d/);
  });
});
