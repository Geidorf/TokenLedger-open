import { escapeHtml } from './frontendContracts';
import { formatCacheReuse, formatEstimatedUsd, formatNum, formatTokens, isKnownCost, localeForLang } from './format';
import { estimatedCostNote } from './costCopy';
import { adoptReportStyles, rankBar, reportDocumentOpen, reportStyles } from './reportHtml';
import { t, type Lang, type MessageKey } from '../i18n';
import { toolDisplayName } from './toolDisplayName';
import { ensureShareCardAssetsReady, SHARE_FONT_FAMILIES } from './shareCardRenderer';
import {
  budgetSummary,
  visibleReportBudgets,
  describeDelta,
  reportBars,
  reportFileSlug,
  reportName,
  reportTitle,
  type PeriodReport,
  type ReportBreakdownRow,
  type ReportBudget,
  type ReportDelta,
} from './periodReport';

/**
 * 周期报告的三种导出：单文件 HTML（沿用简报的版式与样式表）、打印成 PDF（同一份 HTML
 * 交给系统打印，选「另存为 PDF」）、分享图片（1080×1350 PNG，沿用分享海报的字体；
 * 年报改用分享海报，不走这张图）。
 * 三者只读 `buildPeriodReport` 的结果，不各自重算；文字用报告自带的语言（`report.lang`）。
 */

export interface PeriodReportExportOptions {
  /** 与分享弹窗「隐藏费用」同一约定：费用、费用占比一律不写入文件。 */
  hideCosts?: boolean;
  appVersion?: string;
}

const BUDGET_LEVEL_KEY: Record<ReportBudget['level'], MessageKey> = {
  ok: 'periodReport.budget.level.ok',
  warn: 'periodReport.budget.level.warn',
  over: 'periodReport.budget.level.over',
  unavailable: 'periodReport.unavailable',
};

type Say = (key: MessageKey, vars?: Record<string, string | number>) => string;

function reportSay(report: PeriodReport): Say {
  return (key, vars) => t(key, vars, report.lang);
}

function percentText(value: number | null, say: Say, digits = 1): string {
  return value === null ? say('periodReport.unavailable') : `${(value * 100).toFixed(digits)}%`;
}

function costText(value: number | null, hideCosts: boolean, say: Say): string {
  if (!isKnownCost(value)) return say('periodReport.unavailable');
  return hideCosts ? say('periodReport.hidden') : formatEstimatedUsd(value);
}

function tokensText(value: number | null, say: Say): string {
  return value === null ? say('periodReport.unavailable') : formatTokens(value);
}

/** 图片里的位置窄，「上期无记录」用短写法；其余与页面相同。 */
function imageDeltaText(delta: ReportDelta, report: PeriodReport): string | null {
  return delta.kind === 'new' ? reportSay(report)('periodReport.export.imageNew') : describeDelta(delta, report.lang);
}

function budgetAmount(budget: ReportBudget, value: number | null, hideCosts: boolean, say: Say): string {
  return budget.rule.metric === 'cost' ? costText(value, hideCosts, say) : tokensText(value, say);
}

/** 费用预算的比例由金额算出，隐藏费用时一并隐藏（GLB-12）；Token 预算照常显示。 */
export function budgetPercentText(budget: ReportBudget, hideCosts: boolean, lang?: Lang): string {
  if (budget.percent === null) return '—';
  if (hideCosts && budget.rule.metric === 'cost') return t('periodReport.hidden', undefined, lang);
  return `${Math.floor(budget.percent)}%`;
}

function breakdownTable(title: string, rows: ReportBreakdownRow[], hideCosts: boolean, report: PeriodReport): string {
  if (rows.length === 0) return '';
  const say = reportSay(report);
  const body = rows.map((row) => `
        <tr>
          <td class="name-cell"><span>${escapeHtml(row.name)}</span>${rankBar((row.share ?? 0) * 100)}</td>
          <td class="num">${tokensText(row.tokens, say)}</td>
          <td class="num">${percentText(row.share, say)}</td>
          <td class="num">${formatNum(row.requests)}</td>
          <td class="num cost-cell">${costText(row.cost, hideCosts, say)}</td>
          <td class="num">${escapeHtml(describeDelta(row.delta, report.lang) ?? '—')}</td>
        </tr>`).join('');
  return `
      <h2 class="section-title">${escapeHtml(title)}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${escapeHtml(title)}">
        <table>
          <thead><tr><th scope="col">${say('periodReport.export.name')}</th><th scope="col" class="num">${say('periodReport.tokens')}</th><th scope="col" class="num">${say('periodReport.export.share')}</th><th scope="col" class="num">${say('periodReport.export.records')}</th><th scope="col" class="num">${say('periodReport.estimatedCost')}</th><th scope="col" class="num">${say('periodReport.export.change')}</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>`;
}

const REPORT_ROOT_VARIABLES = '--paper: #f4f4f6; --text: #18181b; --accent: #4f46e5; --cover: #4f46e5; --cover-ink: #ffffff;';

const REPORT_EXTRA_STYLES = `
.brand-sub { font-size: 0.875rem; line-height: 1.6; opacity: 1; overflow-wrap: anywhere; }

.highlights { list-style: none; display: grid; gap: 6px; margin: 4px 0 8px; font-size: 14px; }
.highlights li::before { content: '— '; color: var(--accent); font-weight: 800; }
.day-bars { display: block; width: 100%; height: 120px; padding: 16px 18px 0; background: var(--surface); border: 1px solid var(--border); }
.day-bars rect { fill: var(--accent); }
.day-labels { display: flex; justify-content: space-between; padding: 6px 18px 14px; background: var(--surface); border: 1px solid var(--border); border-top: none; color: var(--text-muted); font-size: 11px; margin-bottom: 24px; }
.name-note { color: var(--text-muted); font-size: 0.85em; }
.note { color: var(--text-muted); font-size: 12px; margin: -16px 0 24px; }
`;

/** 按账号拆分整段不导出，账号预算只写「账号预算」。 */
function exportBudgetScopeName(budget: ReportBudget, say: Say): string {
  const { scopeKind, scopeId } = budget.rule;
  if (scopeKind === 'provider') return say('periodReport.export.accountBudget');
  const label = say(`budget.scope.${scopeKind}`);
  if (scopeKind === 'all') return label;
  return `${label} · ${scopeKind === 'tool' ? toolDisplayName(scopeId) : scopeId}`;
}

/** 每日柱图：每天占一格，柱宽留出间隔；没有用量的日子也画一条底线。 */
function dayBars(days: PeriodReport['days']): string {
  const max = Math.max(1, ...days.map((day) => day.tokens));
  const bars = days.map((day, index) => {
    const height = Math.max(2, (day.tokens / max) * 100);
    return `<rect x="${index + 0.06}" y="${(100 - height).toFixed(1)}" width="0.88" height="${height.toFixed(1)}"><title>${escapeHtml(day.date)} ${escapeHtml(formatTokens(day.tokens))}</title></rect>`;
  }).join('');
  return `<svg class="day-bars" viewBox="0 0 ${Math.max(1, days.length)} 100" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
}

export function generatePeriodReportHtml(report: PeriodReport, options: PeriodReportExportOptions = {}, embedStyles = true): string {
  const hideCosts = options.hideCosts ?? false;
  const { budgets, omitted, highlights } = visibleReportBudgets(report, hideCosts);
  const { period, totals, deltas, lang } = report;
  const say = reportSay(report);
  const { bars, peak, monthly } = reportBars(report);
  const deltaText = (delta: ReportDelta) => describeDelta(delta, lang) ?? '—';
  const title = reportTitle(period, lang);
  const scopeName = say(report.scope === 'cloud' ? 'periodReport.scope.cloud' : 'periodReport.scope.local');
  const cachePoints = deltas.cacheReusePoints;
  const sessionRows = (report.sessions || []).map((session, index) => `
        <tr>
          <td class="name-cell"><span>#${index + 1} ${escapeHtml(session.tool)}</span><span class="name-note">${session.model ? escapeHtml(session.model) : ''}</span></td>
          <td class="num cost-cell">${costText(session.cost, hideCosts, say)}</td>
          <td class="num">${formatTokens(session.tokens)}</td>
          <td class="num">${formatNum(session.requests)}</td>
          <td class="num">${escapeHtml(session.firstAt ? session.firstAt.slice(5, 16) : '—')}</td>
        </tr>`).join('');
  const quotaRows = report.quotas.map((quota) => `
        <tr>
          <td class="name-cell">${escapeHtml(say('periodReport.export.source', { n: quota.sourceNumber }))}</td>
          <td>${escapeHtml(say('periodReport.export.window', { n: quota.windowNumber }))}${quota.windowMinutes && Number.isFinite(quota.windowMinutes) ? escapeHtml(say('periodReport.export.windowMinutes', { minutes: formatNum(quota.windowMinutes) })) : ''}</td>
          <td class="num">${quota.remaining}%${quota.stale ? say('periodReport.export.staleSuffix') : ''}</td>
          <td class="num">${escapeHtml(quota.resetsAt ? new Date(quota.resetsAt).toLocaleString(localeForLang(lang), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')}</td>
        </tr>`).join('');
  const budgetRows = budgets.map((budget) => `
        <tr>
          <td class="name-cell">${escapeHtml(exportBudgetScopeName(budget, say))} · ${escapeHtml(say(budget.rule.metric === 'cost' ? 'budget.metric.cost' : 'budget.metric.tokens'))}</td>
          <td class="num">${budgetAmount(budget, budget.used, hideCosts, say)}</td>
          <td class="num">${budgetAmount(budget, budget.rule.limit, hideCosts, say)}</td>
          <td class="num">${budgetPercentText(budget, hideCosts, lang)}</td>
          <td class="num">${say(BUDGET_LEVEL_KEY[budget.level])}</td>
        </tr>`).join('');

  return `${reportDocumentOpen({
    title: `TokenLedger ${escapeHtml(title)}`,
    rootVariables: REPORT_ROOT_VARIABLES,
    extraStyles: REPORT_EXTRA_STYLES,
    layout: 'report',
    embedStyles,
    lang,
  })}
  <div class="report-container">
    <div class="file-note"><span>${reportFileSlug(period).split('-')[0].toUpperCase()} REPORT</span><span>${say('periodReport.export.fileNote')}</span></div>
    <header class="report-header">
      <div class="cover-art" aria-hidden="true"></div>
      <div>
        <div class="brand-kicker">TokenLedger</div>
        <span class="edition">${escapeHtml(period.shortLabel)}${period.complete ? '' : ` · ${say('periodReport.running')}`}</span>
        <h1 class="brand-title">${escapeHtml(title)}</h1>
        <p class="brand-sub">${escapeHtml(say('periodReport.export.compare', { start: period.start, end: period.end, previous: period.previousLabel, previousStart: period.previousStart, previousEnd: period.previousEnd }))}</p>
      </div>
      <div class="report-meta">
        <span class="badge">${escapeHtml(scopeName)}</span>
        ${hideCosts ? `<span class="hidden-costs-badge">${say('periodReport.export.costsHidden')}</span>` : ''}
        <div>${say('periodReport.activeDays', { days: totals.activeDays })}</div>
        <div>${escapeHtml(say('periodReport.export.generatedAt', { time: new Date(report.generatedAt).toLocaleString(localeForLang(lang)) }))}</div>
        ${options.appVersion ? `<div>${escapeHtml(say('periodReport.export.appVersion', { version: options.appVersion }))}</div>` : ''}
      </div>
    </header>
    <main>
      <div class="kpi-grid">
        <div class="kpi-card kpi-card-primary">
          <div class="kpi-label">${say('periodReport.export.tokensLabel')}</div>
          <div class="kpi-value exact-value">${formatTokens(totals.effectiveTokens)}</div>
          <div class="kpi-delta">${escapeHtml(say('periodReport.export.versus', { period: period.previousLabel, change: deltaText(deltas.tokens) }))}</div>
        </div>
        <div class="kpi-card"><div class="kpi-label">${say('periodReport.estimatedCost')}</div><div class="kpi-value">${costText(totals.cost, hideCosts, say)}</div><div class="kpi-delta">${hideCosts ? say('periodReport.export.costsHidden') : escapeHtml(say('periodReport.export.versusPrevious', { change: deltaText(deltas.cost) }))}</div></div>
        <div class="kpi-card"><div class="kpi-label">${say('periodReport.requests')}</div><div class="kpi-value">${formatNum(totals.requests)}</div><div class="kpi-delta">${escapeHtml(say('periodReport.export.versusPrevious', { change: deltaText(deltas.requests) }))}</div></div>
        <div class="kpi-card"><div class="kpi-label">${say('periodReport.cacheReuse')}</div><div class="kpi-value">${formatCacheReuse(totals.cacheReuse, lang)}</div><div class="kpi-delta">${cachePoints === null ? say('periodReport.export.cacheSeparate') : say('periodReport.cachePoints', { sign: cachePoints >= 0 ? '+' : '−', points: Math.abs(cachePoints).toFixed(1) })}</div></div>
      </div>
      ${highlights.length ? `<ul class="highlights">${highlights.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : ''}
      <h2 class="section-title">${say(monthly ? 'periodReport.monthBars.title' : 'periodReport.dayBars.title')}</h2>
      ${report.daysComplete ? `${dayBars(bars)}
      <div class="day-labels"><span>${escapeHtml(period.start)}</span><span>${escapeHtml(peak ? say('periodReport.dayBars.peak', { date: peak.date, tokens: formatTokens(peak.tokens) }) : say('periodReport.export.noUsage'))}</span><span>${escapeHtml(period.end)}</span></div>` : `<p class="note">${escapeHtml(say('periodReport.export.daysIncomplete'))}</p>`}
      ${breakdownTable(say('periodReport.byAgent'), report.agents, hideCosts, report)}
      ${breakdownTable(say('periodReport.byModel'), report.models, hideCosts, report)}
      ${report.sessions && report.sessions.length && !hideCosts ? `
      <h2 class="section-title">${say('periodReport.topSessions')}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${say('periodReport.topSessions')}">
        <table>
          <thead><tr><th scope="col">${say('periodReport.export.session')}</th><th scope="col" class="num">${say('periodReport.estimatedCost')}</th><th scope="col" class="num">${say('periodReport.tokens')}</th><th scope="col" class="num">${say('periodReport.export.records')}</th><th scope="col" class="num">${say('periodReport.export.started')}</th></tr></thead>
          <tbody>${sessionRows}</tbody>
        </table>
      </div>` : ''}
      ${report.sessions && report.sessions.length && hideCosts ? `<p class="note">${say('periodReport.export.sessionsHidden')}</p>` : ''}
      ${report.sessionsNote ? `<p class="note">${escapeHtml(report.sessionsNote)}</p>` : ''}
      ${omitted ? `<p class="note">${escapeHtml(say('periodReport.export.budgetsHidden'))}</p>` : ''}
      ${budgets.length ? `
      <h2 class="section-title">${say('periodReport.budgetReached')}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${say('periodReport.budgetReached')}">
        <table>
          <thead><tr><th scope="col">${say('periodReport.export.budget')}</th><th scope="col" class="num">${say('periodReport.export.used')}</th><th scope="col" class="num">${say('periodReport.export.limit')}</th><th scope="col" class="num">${say('periodReport.export.ratio')}</th><th scope="col" class="num">${say('periodReport.export.result')}</th></tr></thead>
          <tbody>${budgetRows}</tbody>
        </table>
      </div>` : ''}
      ${report.quotas.length ? `
      <h2 class="section-title">${escapeHtml(say('periodReport.export.quotaTitle'))}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${say('periodReport.export.quotaRegion')}">
        <table>
          <thead><tr><th scope="col">${say('periodReport.export.quotaSource')}</th><th scope="col">${say('periodReport.export.quotaWindow')}</th><th scope="col" class="num">${say('periodReport.export.quotaLeft')}</th><th scope="col" class="num">${say('periodReport.export.quotaReset')}</th></tr></thead>
          <tbody>${quotaRows}</tbody>
        </table>
      </div>` : ''}
    </main>
    <footer class="report-footer">
      <strong>TokenLedger</strong>
      <p>${say('reportExport.footnote.tokens')}</p>
      <p>${say('reportExport.footnote.cost', { note: estimatedCostNote(lang) })}</p>
      <p>${say(hideCosts ? 'periodReport.export.costsOmitted' : 'reportExport.footnote.costsIncluded')} ${say('periodReport.export.privacy')}</p>
    </footer>
  </div>
</body>
</html>`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function periodReportFileName(report: PeriodReport, extension: 'html' | 'png'): string {
  return `tokenledger-${reportFileSlug(report.period)}.${extension}`;
}

export function downloadPeriodReportHtml(report: PeriodReport, options: PeriodReportExportOptions = {}): void {
  triggerDownload(new Blob([generatePeriodReportHtml(report, options)], { type: 'text/html;charset=utf-8' }), periodReportFileName(report, 'html'));
}

/**
 * 打印成 PDF：把同一份 HTML 放进隐藏 iframe 调起系统打印，用户在对话框里选「另存为 PDF」。
 * 不引入 PDF 依赖；简报样式表已带 `@media print` 版式。样式为什么不写在文档里，见 `adoptReportStyles`。
 */
export function printPeriodReport(report: PeriodReport, options: PeriodReportExportOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    frame.onload = () => {
      try {
        const view = frame.contentWindow;
        if (!view) throw new Error(t('periodReport.export.printFailed'));
        adoptReportStyles(view, reportStyles({ rootVariables: REPORT_ROOT_VARIABLES, extraStyles: REPORT_EXTRA_STYLES }));
        view.focus();
        view.print();
        resolve();
      } catch (cause) {
        reject(cause instanceof Error ? cause : new Error(String(cause)));
      } finally {
        setTimeout(() => frame.remove(), 60_000);
      }
    };
    frame.srcdoc = generatePeriodReportHtml(report, options, false);
    document.body.appendChild(frame);
  });
}

// -------------------------------------------------------------
// 分享图片
// -------------------------------------------------------------

const REPORT_IMAGE_WIDTH = 1080;
const REPORT_IMAGE_HEIGHT = 1350;

const IMAGE_PALETTE = {
  page: '#f4f4f6',
  card: '#ffffff',
  line: '#e3e3e8',
  text: '#18181b',
  muted: '#52525b',
  faint: '#71717a',
  accent: '#4f46e5',
  accentSoft: '#e0e7ff',
  up: '#b45309',
  down: '#047857',
  series: ['#4f46e5', '#0ea5e9', '#14b8a6', '#f59e0b', '#ec4899', '#a1a1aa'],
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, color: string, weight = 500, align: CanvasTextAlign = 'left', family: string = SHARE_FONT_FAMILIES.sans, maxWidth?: number): void {
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  let shown = value;
  if (maxWidth && ctx.measureText(shown).width > maxWidth) {
    while (shown.length > 1 && ctx.measureText(`${shown}…`).width > maxWidth) shown = shown.slice(0, -1);
    shown = `${shown}…`;
  }
  ctx.fillText(shown, x, y);
}

function deltaColor(delta: ReportDelta): string {
  if (delta.kind !== 'change') return IMAGE_PALETTE.muted;
  return delta.percent > 0 ? IMAGE_PALETTE.up : IMAGE_PALETTE.down;
}

export function renderPeriodReportImage(report: PeriodReport, options: PeriodReportExportOptions = {}): HTMLCanvasElement {
  const hideCosts = options.hideCosts ?? true;
  const { budgets, omitted } = visibleReportBudgets(report, hideCosts);
  const canvas = document.createElement('canvas');
  canvas.width = REPORT_IMAGE_WIDTH;
  canvas.height = REPORT_IMAGE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('periodReport.export.canvasFailed'));
  const p = IMAGE_PALETTE;
  const { period, totals, deltas, lang } = report;
  const say = reportSay(report);
  const W = REPORT_IMAGE_WIDTH;
  const M = 64;

  ctx.fillStyle = p.page;
  ctx.fillRect(0, 0, W, REPORT_IMAGE_HEIGHT);
  // 顶部强调条与刊头
  ctx.fillStyle = p.accent;
  ctx.fillRect(0, 0, W, 12);
  text(ctx, 'TokenLedger', M, 96, 30, p.accent, 800);
  text(ctx, say(report.scope === 'cloud' ? 'periodReport.scope.cloud' : 'periodReport.scope.local'), W - M, 96, 26, p.faint, 500, 'right');
  text(ctx, reportName(period.kind, lang), M, 178, 72, p.text, 900);
  text(ctx, `${period.label}${period.complete ? '' : ` · ${say('periodReport.running')}`}`, M, 230, 32, p.muted, 600);

  // 主数字卡
  roundRect(ctx, M, 270, W - M * 2, 250, 24, p.card, p.line);
  text(ctx, say('periodReport.tokens'), M + 40, 328, 28, p.muted, 600);
  text(ctx, formatTokens(totals.effectiveTokens), M + 40, 452, 120, p.accent, 900, 'left', SHARE_FONT_FAMILIES.number);
  const tokenDelta = imageDeltaText(deltas.tokens, report);
  if (tokenDelta) {
    text(ctx, `${tokenDelta}`, W - M - 40, 420, 48, deltaColor(deltas.tokens), 800, 'right', SHARE_FONT_FAMILIES.number);
    text(ctx, say('periodReport.export.versusLabel', { period: period.previousLabel }), W - M - 40, 462, 24, p.faint, 500, 'right');
  }
  text(ctx, `${report.daysComplete ? say('periodReport.export.activeDays', { days: totals.activeDays }) : ''}${say('periodReport.export.recordCount', { count: formatNum(totals.requests) })}`, M + 40, 496, 24, p.faint, 500);

  // 三个小格
  const tiles: Array<[string, string, string]> = [
    [say('periodReport.estimatedCost'), costText(totals.cost, hideCosts, say), hideCosts ? say('periodReport.hidden') : imageDeltaText(deltas.cost, report) ?? '—'],
    [say('periodReport.cacheReuse'), formatCacheReuse(totals.cacheReuse, lang), deltas.cacheReusePoints === null ? say('periodReport.cacheReused') : `${deltas.cacheReusePoints >= 0 ? '+' : '−'}${Math.abs(deltas.cacheReusePoints).toFixed(1)} pt`],
    [omitted && budgets.length ? say('periodReport.export.tokenBudget') : say('periodReport.export.budget'),
      budgets.length ? say('periodReport.export.budgetsMet', { met: budgets.filter((b) => b.level === 'ok').length, total: budgets.length }) : omitted ? say('periodReport.hidden') : say('periodReport.budgets.unset'),
      budgets.length ? budgetSummary(budgets, lang) : ' '],
  ];
  const tileW = (W - M * 2 - 32) / 3;
  tiles.forEach(([label, value, sub], index) => {
    const x = M + index * (tileW + 16);
    roundRect(ctx, x, 544, tileW, 170, 20, p.card, p.line);
    text(ctx, label, x + 28, 594, 24, p.muted, 600);
    text(ctx, value, x + 28, 656, 44, p.text, 800, 'left', SHARE_FONT_FAMILIES.number, tileW - 56);
    text(ctx, sub, x + 28, 692, 22, p.faint, 500, 'left', SHARE_FONT_FAMILIES.sans, tileW - 56);
  });

  // 每日柱
  roundRect(ctx, M, 738, W - M * 2, 230, 20, p.card, p.line);
  text(ctx, say('periodReport.dayBars.title'), M + 28, 784, 24, p.muted, 600);
  const maxDay = Math.max(1, ...report.days.map((day) => day.tokens));
  const chartX = M + 28;
  const chartW = W - M * 2 - 56;
  const gap = report.days.length > 14 ? 4 : 14;
  const barW = Math.max(4, (chartW - gap * (report.days.length - 1)) / Math.max(1, report.days.length));
  if (!report.daysComplete) text(ctx, say('periodReport.export.daysIncomplete'), M + 28, 868, 24, p.muted);
  else report.days.forEach((day, index) => {
    if (!day.tokens) return;
    const h = Math.max(3, (day.tokens / maxDay) * 130);
    const isPeak = report.peakDay?.date === day.date;
    roundRect(ctx, chartX + index * (barW + gap), 940 - h, barW, h, Math.min(6, barW / 2), isPeak ? p.accent : p.accentSoft);
  });

  // Agent 拆分
  roundRect(ctx, M, 992, W - M * 2, 250, 20, p.card, p.line);
  text(ctx, say('periodReport.byAgent'), M + 28, 1038, 24, p.muted, 600);
  const agents = report.agents.slice(0, 4);
  let cursor = M + 28;
  const stackW = W - M * 2 - 56;
  report.agents.forEach((row, index) => {
    const w = (row.share ?? 0) * stackW;
    if (w <= 0) return;
    ctx.fillStyle = p.series[Math.min(index, p.series.length - 1)];
    ctx.fillRect(cursor, 1062, w, 22);
    cursor += w;
  });
  agents.forEach((row, index) => {
    const y = 1130 + index * 32;
    ctx.fillStyle = p.series[Math.min(index, p.series.length - 1)];
    ctx.fillRect(M + 28, y - 18, 18, 18);
    text(ctx, row.name, M + 58, y, 24, p.text, 600, 'left', SHARE_FONT_FAMILIES.sans, 520);
    text(ctx, row.tokens === null ? say('periodReport.unavailable') : `${formatTokens(row.tokens)} · ${percentText(row.share, say, 0)}`, W - M - 28, y, 24, p.muted, 600, 'right', SHARE_FONT_FAMILIES.number);
  });
  if (agents.length === 0) text(ctx, say('periodReport.emptyUsage'), M + 28, 1140, 24, p.faint);

  text(ctx, say('periodReport.export.imageFootnote'), M, 1292, 20, p.faint);
  text(ctx, say('periodReport.export.generatedOn', { date: new Date(report.generatedAt).toLocaleDateString(localeForLang(lang)) }), W - M, 1292, 20, p.faint, 500, 'right');
  return canvas;
}

export async function downloadPeriodReportImage(report: PeriodReport, options: PeriodReportExportOptions = {}): Promise<void> {
  await ensureShareCardAssetsReady('scorecard');
  const canvas = renderPeriodReportImage(report, options);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => (value ? resolve(value) : reject(new Error(t('periodReport.export.imageFailed')))), 'image/png'));
  triggerDownload(blob, periodReportFileName(report, 'png'));
}
