import { errorMessage } from '../../utils/errorText';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, BellRing, FileText, Image as ImageIcon, Printer, RefreshCw } from 'lucide-react';
import type { DataScope, QuotaProviderEnvelope, StatsData } from '../../types';
import { selectedZoneDay } from '../../hooks/useBehaviorAnalysis';
import { useAwaited } from '../../hooks/useAwaited';
import { useHeldFrame } from '../../hooks/useHeldFrame';
import { useMovedItems } from '../../hooks/useMovedItems';
import { usePeriodReport, usePeriodReportSettings } from '../../hooks/usePeriodReport';
import { useSegmentedIndicator } from '../../hooks/useSegmentedIndicator';
import { BUDGET_METRIC_LABELS } from '../../utils/contracts/budget';
import { formatCacheReuse, formatEstimatedUsd, formatNum, formatTokens } from '../../utils/format';
import { t, useLang, type Lang } from '../../i18n';
import { isRealSessionId, openSessionDetail } from '../../features/sessionDetail/sessionDetailRoute';
import {
  budgetSummary,
  visibleReportBudgets,
  buildPeriodReport,
  defaultReportOffset,
  describeDelta,
  reportPeriodOptions,
  reportTitle,
  type PeriodReport,
  type ReportBreakdownRow,
  type ReportDelta,
  type PeriodKind,
  type ReportPeriod,
} from '../../utils/periodReport';
import { scrollToElement } from '../../utils/scrollToElement';
import { budgetPercentText, downloadPeriodReportHtml, downloadPeriodReportImage, printPeriodReport } from '../../utils/periodReportExport';
import { budgetScopeName } from '../../utils/budgetDisplay';
import { companyQuotaWindowLabel, quotaWindowDisplayLabel, selectCompanyQuotaWindows } from '../../utils/quotaDisplay';
import { isCompanyQuotaProvider } from '../../utils/quotaProviders';
import { Disclosure, DisclosureChevron, DisclosureList } from '../Disclosure';
import { ActionLabel, IconSwap, SpinIcon } from '../ActionLabel';
import { InfoTip } from '../InfoTip';
import { Meter } from '../Meter';
import { Switch } from '../Switch';
import { HeatmapSection } from '../HeatmapSection';
import { lazy } from '../lazy';
import { ReportDays } from './ReportDays';
import '../../styles/periodReport.css';
import { Select } from '../Select';

export interface PeriodReportViewProps {
  scope: DataScope;
  timezone: string;
  quotaProviders: readonly QuotaProviderEnvelope[];
  appVersion?: string;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', text: string) => void;
  /** 测试与截图用：固定「今天」。 */
  today?: string;
}

/** 与额度速览同一套窗口挑选与命名。 */
const QUOTA_LABELS = {
  windows: (provider: QuotaProviderEnvelope) => (isCompanyQuotaProvider(provider.providerId) ? selectCompanyQuotaWindows(provider.windows) : provider.windows),
  label: (window: QuotaProviderEnvelope['windows'][number], provider: QuotaProviderEnvelope) => (
    isCompanyQuotaProvider(provider.providerId) ? companyQuotaWindowLabel(window.windowId) ?? quotaWindowDisplayLabel(window) : quotaWindowDisplayLabel(window)
  ),
};

const KIND_OPTIONS = [['week', 'periodReport.kind.week'], ['month', 'periodReport.kind.month'], ['year', 'periodReport.kind.year']] as const;

const ShareCardModal = lazy(() => import('../ShareCardModal'));
const NO_QUOTAS: readonly QuotaProviderEnvelope[] = [];

function DeltaBadge({ delta, invert = false }: { delta: ReportDelta; invert?: boolean }) {
  const lang = useLang();
  const text = describeDelta(delta, lang);
  if (!text) return <span className="report-delta">{t('periodReport.delta.unavailable')}</span>;
  const direction = delta.kind === 'change' ? (delta.percent > 0 ? 'up' : 'down') : 'flat';
  return <span className="report-delta" data-direction={direction} data-invert={invert || undefined}>{text}</span>;
}

function cost(value: number | null, hidden: boolean) {
  if (value === null) return t('periodReport.unavailable');
  return hidden ? t('periodReport.hidden') : formatEstimatedUsd(value);
}

function percent(value: number | null, digits = 1) {
  return value === null ? t('periodReport.unavailable') : `${(value * 100).toFixed(digits)}%`;
}

const BUDGET_LEVEL_KEYS = {
  ok: 'periodReport.budget.level.ok',
  warn: 'periodReport.budget.level.warn',
  over: 'periodReport.budget.level.over',
  unavailable: 'periodReport.unavailable',
} as const;

function Breakdown({ title, rows, hideCosts, empty }: { title: string; rows: ReportBreakdownRow[] | null; hideCosts: boolean; empty: string }) {
  const list = useRef<HTMLOListElement>(null);
  useMovedItems(list, rows?.map((row) => row.id).join() ?? '');
  return (
    <section className="panel report-card report-breakdown" aria-label={title}>
      <header className="report-card-header"><h2>{title}</h2></header>
      {!rows || rows.length === 0 ? <p className="report-empty">{empty}</p> : (
        <ol ref={list} className="report-rank">
          {rows.map((row) => (
            <li key={row.id}>
              <div className="report-rank-line">
                <span className="report-rank-name" title={row.name}>{row.name}</span>
                <span className="report-rank-value">{row.tokens === null ? t('periodReport.unavailable') : formatTokens(row.tokens)}</span>
              </div>
              <Meter percent={(row.share ?? 0) * 100} className="report-rank-bar" aria-hidden="true" />
              <div className="report-rank-meta">
                <span>{percent(row.share, 0)} · {t('periodReport.recordCount', { count: formatNum(row.requests) })} · {cost(row.cost, hideCosts)}</span>
                {row.delta.kind !== 'unavailable' && <DeltaBadge delta={row.delta} />}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function jumpTo(section: HTMLElement | null) {
  section?.focus({ preventScroll: true });
  scrollToElement(section);
}

function pickPeriod(options: ReportPeriod[], offset: number): ReportPeriod {
  return options[-offset] ?? options[1];
}

function buildViewReport(
  data: ReturnType<typeof usePeriodReport>['data'],
  period: ReportPeriod,
  scope: DataScope,
  quotaProviders: readonly QuotaProviderEnvelope[],
  lang: Lang,
): PeriodReport | null {
  if (!data) return null;
  return buildPeriodReport({
    period,
    scope,
    current: data.current,
    previous: data.previous,
    behavior: data.behavior,
    // 额度是此刻的读数，说不了一整年。
    quotaProviders: period.kind === 'year' ? NO_QUOTAS : quotaProviders,
    quotaLabels: QUOTA_LABELS,
    budgetRules: data.budgetRules,
    lang,
  });
}

/**
 * 用量 · 报告：周报 / 月报 / 年报。数据管线见 `utils/periodReport.ts`；导出见 `utils/periodReportExport.ts`。
 */
export function PeriodReportView({ scope, timezone, quotaProviders, appVersion, onNotify, today: fixedToday }: PeriodReportViewProps) {
  const lang = useLang();
  const rankings = useRef<HTMLDivElement>(null);
  const sessions = useRef<HTMLElement>(null);
  const quotas = useRef<HTMLElement>(null);
  const [kind, setKind] = useState<PeriodKind>('week');
  const [expanded, setExpanded] = useState(false);
  const [hideCosts, setHideCosts] = useState(false);
  const [exporting, setExporting] = useState<'image' | 'html' | 'pdf' | null>(null);
  const today = fixedToday ?? selectedZoneDay(timezone);
  const [offset, setOffset] = useState(() => defaultReportOffset('week', today));
  const [poster, setPoster] = useState<{ stats: StatsData; year: number } | null>(null);
  const options = useMemo(() => reportPeriodOptions(kind, today, undefined, lang), [kind, today, lang]);
  const period = pickPeriod(options, offset);
  const { data, loading, error, reload } = usePeriodReport({ scope, period, timezone, active: true });
  // 换一期时上一份报告带着自己的标题留在原位，新的一期算好再一次换掉；在那之前不能导出。
  const customRange = useMemo(() => ({ start: period.start, end: period.end }), [period.start, period.end]);
  const current = useMemo(() => data && { data, period, range: 'custom' as const, customRange }, [data, period, customRange]);
  const { frame: shown, held } = useHeldFrame(current, { identity: `${scope}|${timezone}`, failed: Boolean(error), range: 'custom', customRange });
  const arrived = useAwaited(!shown) ? ' tl-arrive' : '';
  const [rereading, setRereading] = useState(false);
  const reread = async () => {
    setRereading(true);
    await reload();
    setRereading(false);
  };
  const reminder = usePeriodReportSettings();
  const kindRef = useSegmentedIndicator<HTMLDivElement>();

  const report = useMemo(() => shown && buildViewReport(shown.data, shown.period, scope, quotaProviders, lang), [shown, scope, quotaProviders, lang]);

  useEffect(() => {
    if (reminder.error) onNotify('error', reminder.error);
  }, [onNotify, reminder.error]);

  // 换期期间画面还是上一份报告，版面跟着画面上的那份走。
  const yearly = report?.period.kind === 'year';
  const exportLocked = !report || held || exporting !== null;
  const runExport = async (target: 'image' | 'html' | 'pdf') => {
    if (exportLocked) return;
    setExporting(target);
    try {
      if (target === 'image') await downloadPeriodReportImage(report, { hideCosts, appVersion });
      else if (target === 'html') downloadPeriodReportHtml(report, { hideCosts, appVersion });
      else await printPeriodReport(report, { hideCosts, appVersion });
      onNotify('success', t(target === 'pdf' ? 'periodReport.export.pdfSuccess' : target === 'image' ? 'periodReport.export.imageSuccess' : 'periodReport.export.htmlSuccess'));
    } catch (cause) {
      onNotify('error', t('periodReport.export.failed', { error: errorMessage(cause) }));
    } finally {
      setExporting(null);
    }
  };

  const { budgets, omitted, highlights } = report
    ? visibleReportBudgets(report, hideCosts)
    : { budgets: [], omitted: false, highlights: [] };
  // 隐藏费用只收起带费用的几块；换一期是整份换掉，不逐块开合。
  const reportKey = report ? `${scope}:${timezone}:${report.period.start}:${report.period.kind}` : '';
  const linksToSessions = scope === 'local' && !hideCosts && !!report?.sessions?.length;
  const links = useRef<HTMLDivElement>(null);
  useMovedItems(links, `${highlights.length > 0},${linksToSessions}`);
  const retry = (
    <button type="button" className="secondary-inline" onClick={() => void reread()} disabled={rereading} aria-busy={rereading || undefined}>
      <ActionLabel now={rereading && { text: t('periodReport.loading', { period: period.label }) }}>{t('periodReport.retry')}</ActionLabel>
    </button>
  );
  const remindOn = kind === 'week' ? reminder.settings.weekly : reminder.settings.monthly;
  const hasOpenableSessions = report?.sessions?.some((session) => isRealSessionId(session.id) && session.toolId.trim().length > 0) ?? false;

  return (
    <div className="content-stack period-report" aria-busy={loading || undefined}>
      <div className="usage-toolbar report-toolbar">
        <div className="segmented tl-seg" role="group" aria-label={t('periodReport.kindAria')} ref={kindRef}>
          {KIND_OPTIONS.map(([id, label]) => (
            <button key={id} type="button" className={kind === id ? 'active' : ''} aria-pressed={kind === id} onClick={() => { if (kind !== id) { setKind(id); setOffset(defaultReportOffset(id, today)); } }}>{t(label)}</button>
          ))}
        </div>
        <div className="report-picker">
          <label className="report-period-select">
            <span className="sr-only">{t('periodReport.periodAria')}</span>
            <Select className="control-select" value={offset} onChange={(event) => setOffset(Number(event.target.value))}>
              {options.map((option, index) => (
                <option key={option.start} value={-index}>{option.shortLabel === option.label ? option.label : `${option.shortLabel} · ${option.label}`}{option.complete ? '' : t('periodReport.runningSuffix')}</option>
              ))}
            </Select>
          </label>
          <button type="button" className="icon-command" aria-label={t('periodReport.refreshAria')} title={t('periodReport.refreshAria')} onClick={() => void reread()} disabled={loading || rereading}><SpinIcon icon={RefreshCw} busy={loading || rereading} late={!rereading} /></button>
        </div>
        <span className="usage-flex" />
        <div className="report-export-privacy">
          <label className="report-hide-costs">
            <input type="checkbox" disabled={exporting !== null} aria-label={t('periodReport.hideCosts')} aria-describedby="report-cost-status" checked={hideCosts} onChange={(event) => setHideCosts(event.target.checked)} />
            {t('periodReport.hideCosts')}
          </label>
          {/* 两种说法叠在同一格，宽度取长的那句：勾选时文字变了，手下的勾选框不动。 */}
          <span className="report-cost-status">
            <span id="report-cost-status" role="status">{hideCosts ? t('reportCopy.costsHidden') : t('reportCopy.costsIncluded')}</span>
            <span aria-hidden="true">{hideCosts ? t('reportCopy.costsIncluded') : t('reportCopy.costsHidden')}</span>
          </span>
          <InfoTip label={t('reportCopy.exportInfo')}>{t('reportCopy.exportHint')} {t('periodReport.footnote')}</InfoTip>
        </div>
        <div className="report-export-actions">
          {kind === 'year' ? (
            <button type="button" className="icon-command" aria-haspopup="dialog" onClick={() => shown && setPoster({ stats: shown.data.current, year: Number(shown.period.start.slice(0, 4)) })} disabled={exportLocked || report.totals.effectiveTokens === 0}><ImageIcon size={16} aria-hidden="true" />{t('periodReport.poster')}</button>
          ) : (
            <button type="button" className="icon-command" aria-describedby="report-cost-status" onClick={() => void runExport('image')} disabled={exportLocked} aria-busy={exporting === 'image' || undefined}><IconSwap icon={ImageIcon} active={exporting === 'image'} />{t('periodReport.exportImage')}</button>
          )}
          <button type="button" className="icon-command" aria-describedby="report-cost-status" onClick={() => void runExport('html')} disabled={exportLocked} aria-busy={exporting === 'html' || undefined}><IconSwap icon={FileText} active={exporting === 'html'} />HTML</button>
          <button type="button" className="icon-command" aria-describedby="report-cost-status" onClick={() => void runExport('pdf')} disabled={exportLocked} aria-busy={exporting === 'pdf' || undefined}><IconSwap icon={Printer} active={exporting === 'pdf'} />PDF</button>
        </div>
      </div>

      <Disclosure open={Boolean(error && report)}>{error && report && (
        <div className="report-refresh-error" role="alert">
          <span>{t('periodReport.error.refreshFailed', { error })}</span>
          {retry}
        </div>
      )}</Disclosure>
      {error && !report && (
        <div className="panel empty-panel report-error tl-arrive" role="alert">
          <p>{t('periodReport.error.loadFailed', { error })}</p>
          {retry}
        </div>
      )}
      {/* 上一份还在下面时只读给读屏听；看得见的说明只在整页还空着、又等得久时出现。 */}
      {loading && <div className={report ? 'sr-only' : 'panel report-loading tl-late'} role="status">{t('periodReport.loading', { period: period.label })}</div>}

      {report && (
        <div className={`report-body tl-held${arrived}`} data-held={held || undefined}>
          <section className="panel report-hero" aria-labelledby="report-title">
            <div className="report-hero-main">
              <span className="report-kicker" title={timezone}>{report.period.shortLabel}{report.period.complete ? '' : ` · ${t('periodReport.running')}`} · {t(scope === 'cloud' ? 'periodReport.scope.cloud' : 'periodReport.scope.local')} · {timezone === 'Asia/Shanghai' ? t('reportCopy.shanghai') : timezone}</span>
              <h2 id="report-title">{reportTitle(report.period, lang)}</h2>
              <p className="report-compare">{t('periodReport.compare', { period: report.period.previousLabel, start: report.period.previousStart.slice(5), end: report.period.previousEnd.slice(5) })}</p>
              <div ref={links} className="report-links" role="group" aria-label={t('reportCopy.sections')}>
                {highlights.length > 0 && (
                  <button type="button" aria-expanded={expanded} aria-controls="report-highlights" onClick={() => setExpanded((open) => !open)}>
                    {t('reportCopy.summary')}<DisclosureChevron open={expanded} size={14} />
                  </button>
                )}
                <button type="button" onClick={() => jumpTo(rankings.current)}>{t('reportCopy.breakdown')}<ArrowDown size={14} aria-hidden="true" /></button>
                {linksToSessions && (
                  <button type="button" onClick={() => jumpTo(sessions.current)}>{t('periodReport.topSessions')}<ArrowDown size={14} aria-hidden="true" /></button>
                )}
                {!yearly && <button type="button" onClick={() => jumpTo(quotas.current)}>{t('periodReport.quotas.title')}<ArrowDown size={14} aria-hidden="true" /></button>}
              </div>
            </div>
            <Disclosure open={expanded} id="report-highlights" className="report-highlights-region">
              <ul className="report-highlights">
                <DisclosureList key={reportKey} as="li" items={highlights} idOf={(line) => `${highlights.indexOf(line)}`}>{(line) => line}</DisclosureList>
              </ul>
            </Disclosure>
            <div className="report-hero-number">
              <span className="report-label">{t('periodReport.tokens')}</span>
              <div className="report-hero-value">
                <strong title={formatNum(report.totals.effectiveTokens)}>{formatTokens(report.totals.effectiveTokens)}</strong>
                <DeltaBadge delta={report.deltas.tokens} />
              </div>
              <div className="report-sub">
                {report.daysComplete && <span>{t('periodReport.activeDays', { days: report.totals.activeDays })}</span>}
                <span>{t('periodReport.inputTokens', { tokens: formatTokens(report.totals.inputTokens) })}</span>
                <span>{t('periodReport.outputTokens', { tokens: formatTokens(report.totals.outputTokens) })}</span>
                <span>{t('logs.cache.total')} {formatTokens(report.totals.cachedTokens)}</span>
              </div>
            </div>
          </section>

          <div className="report-kpis">
            <div className="panel report-kpi"><span className="report-label">{t('periodReport.estimatedCost')}</span><strong>{cost(report.totals.cost, hideCosts)}</strong>{!hideCosts && <DeltaBadge delta={report.deltas.cost} />}</div>
            <div className="panel report-kpi"><span className="report-label">{t('periodReport.requests')}</span><strong>{formatNum(report.totals.requests)}</strong><DeltaBadge delta={report.deltas.requests} /></div>
            <div className="panel report-kpi">
              <span className="report-label">{t('periodReport.cacheReuse')}</span>
              <strong>{formatCacheReuse(report.totals.cacheReuse)}</strong>
              <span className="report-delta" data-direction={report.deltas.cacheReusePoints === null ? 'flat' : report.deltas.cacheReusePoints >= 0 ? 'down' : 'up'}>
                {report.deltas.cacheReusePoints === null
                  ? t('periodReport.cacheReused')
                  : t('periodReport.cachePoints', { sign: report.deltas.cacheReusePoints >= 0 ? '+' : '−', points: Math.abs(report.deltas.cacheReusePoints).toFixed(1) })}
              </span>
            </div>
            {yearly ? <div className="panel report-kpi">
              <span className="report-label">{t('periodReport.streak')}</span>
              <strong>{report.daysComplete ? t('periodReport.streakDays', { days: report.longestStreakDays ?? 0 }) : t('periodReport.unavailable')}</strong>
              {report.peakDay && <span className="report-delta">{t('periodReport.busiestDay', { date: report.peakDay.date.slice(5) })}</span>}
            </div> : <div className="panel report-kpi">
              <span className="report-label">{t('periodReport.budgetReached')}</span>
              <strong>{budgets.length === 0 ? t(omitted ? 'periodReport.hidden' : 'periodReport.budgets.unset') : `${budgets.filter((budget) => budget.level === 'ok').length} / ${budgets.length}`}</strong>
              <span className="report-delta">
                {omitted ? t('reportCopy.hiddenBudgets') : budgets.length === 0
                  ? (scope === 'cloud' ? t('periodReport.budgets.cloudHint') : t(report.period.kind === 'week' ? 'periodReport.budgets.addWeekly' : 'periodReport.budgets.addMonthly'))
                  : budgetSummary(budgets, lang)}
              </span>
            </div>}
          </div>

          <ReportDays key={reportKey} report={report} />
          {yearly && shown && (
            <HeatmapSection
              heatmap={shown.data.current.heatmap ?? {}}
              range="custom"
              customRange={{ start: report.period.start, end: report.period.end }}
              timeContext={{ cutoffDate: report.period.end, timeZone: timezone }}
            />
          )}

          <div className="report-grid" role="group" aria-label={t('reportCopy.breakdown')} ref={rankings} tabIndex={-1}>
            <Breakdown title={t('periodReport.byAgent')} rows={report.agents} hideCosts={hideCosts} empty={t('periodReport.emptyUsage')} />
            <Breakdown title={t('periodReport.byModel')} rows={report.models} hideCosts={hideCosts} empty={t('periodReport.emptyUsage')} />
            <Breakdown title={t('periodReport.byAccount')} rows={report.accounts} hideCosts={hideCosts} empty={t(scope === 'cloud' ? 'periodReport.accounts.cloudEmpty' : 'periodReport.accounts.localEmpty')} />
          </div>

          <div className={yearly ? 'report-grid report-grid-1' : 'report-grid report-grid-2'}>
            <section className="panel report-card" ref={sessions} tabIndex={-1} aria-label={t('periodReport.topSessions')}>
              <header className="report-card-header"><h2>{t('periodReport.topSessions')}</h2>{report.sessionsNote && <span>{report.sessionsNote}</span>}</header>
              {!report.sessions?.length ? (
                <p className="report-empty">{t(report.sessions ? 'periodReport.sessions.empty' : scope === 'cloud' ? 'periodReport.sessions.cloudEmpty' : 'periodReport.sessions.unavailable')}</p>
              ) : <Fragment key={reportKey}>
                <Disclosure open={hideCosts}><p className="report-empty">{t('reportCopy.hiddenSessions')}</p></Disclosure>
                <Disclosure open={!hideCosts}>
                  {hasOpenableSessions && <p className="report-session-hint">{t('sessionDetail.fullHistoryHint')}</p>}
                  <ol className="report-sessions">
                    {report.sessions.map((session, index) => {
                      const canOpen = isRealSessionId(session.id) && session.toolId.trim().length > 0;
                      return (
                        <li key={`${session.toolId}\u0000${session.id}`}>
                          <span className="report-session-rank">{index + 1}</span>
                          <div className="report-session-main">
                            <strong>{session.tool}{session.model ? ` · ${session.model}` : ''}</strong>
                            <span>{session.firstAt ? session.firstAt.slice(5, 16) : t('periodReport.session.timeUnknown')} · {t('periodReport.recordCount', { count: formatNum(session.requests) })} · {formatTokens(session.tokens)}</span>
                            {canOpen && (
                              <div className="report-session-entry">
                                <button
                                  type="button"
                                  className="secondary-inline"
                                  aria-label={t('sessionDetail.openAria', { id: session.id })}
                                  onClick={() => openSessionDetail({ sessionId: session.id, tool: session.toolId })}
                                >
                                  {t('sessionDetail.open')}
                                </button>
                              </div>
                            )}
                          </div>
                          <span className="report-session-cost">{cost(session.cost, false)}</span>
                        </li>
                      );
                    })}
                  </ol>
                </Disclosure>
              </Fragment>}
            </section>
            {!yearly && <section className="panel report-card" ref={quotas} tabIndex={-1} aria-label={t('periodReport.quotas.title')}>
              <header className="report-card-header"><h2>{t('periodReport.quotas.title')}</h2><span>{t('periodReport.quotas.currentReading')}</span></header>
              {report.budgets.length === 0 && report.quotas.length === 0 && <p className="report-empty">{t('periodReport.quotas.empty')}</p>}
              {report.budgets.length > 0 && <Fragment key={reportKey}>
                <Disclosure open={omitted}><p className="report-empty">{t('reportCopy.hiddenBudgets')}</p></Disclosure>
                <Disclosure open={budgets.length > 0}>{() => <ul className="report-meters">
                  <DisclosureList as="li" items={budgets} idOf={(budget) => budget.id}>
                    {(budget) => <>
                      <div className="report-rank-line">
                        <span className="report-rank-name">{budgetScopeName(budget.rule)} · {BUDGET_METRIC_LABELS[budget.rule.metric]}</span>
                        <span className="report-rank-value">{budget.percent === null ? t('periodReport.unavailable') : budgetPercentText(budget, hideCosts)}</span>
                      </div>
                      {!(hideCosts && budget.rule.metric === 'cost') && <Meter percent={budget.percent ?? 0} level={budget.level} className="report-rank-bar" aria-hidden="true" />}
                      <div className="report-rank-meta">
                        <span>{budget.rule.metric === 'cost' ? `${cost(budget.used, hideCosts)} / ${cost(budget.rule.limit, hideCosts)}` : `${formatTokens(budget.used)} / ${formatTokens(budget.rule.limit)}`}</span>
                        <span>{t(BUDGET_LEVEL_KEYS[budget.level])}</span>
                      </div>
                    </>}
                  </DisclosureList>
                </ul>}</Disclosure>
              </Fragment>}
              {report.quotas.length > 0 && (
                <ul className="report-meters report-quotas">
                  {report.quotas.slice(0, 6).map((quota) => (
                    <li key={quota.key}>
                      <div className="report-rank-line">
                        <span className="report-rank-name">{quota.provider} · {quota.window}</span>
                        <span className="report-rank-value">{quota.stale ? t('periodReport.quotas.stale') : ''}{t('periodReport.quotas.remaining', { percent: quota.remaining })}</span>
                      </div>
                      <Meter percent={quota.remaining} level={quota.stale ? 'stale' : quota.level} className="report-rank-bar" aria-hidden="true" />
                    </li>
                  ))}
                </ul>
              )}
            </section>}
          </div>
        </div>
      )}
      {report && kind !== 'year' && (
        <section className={`panel report-card report-reminder${arrived}`} aria-label={t('periodReport.reminder.aria')}>
          <BellRing size={18} aria-hidden="true" />
          <div>
            <strong>{t(kind === 'week' ? 'periodReport.reminder.weeklyTitle' : 'periodReport.reminder.monthlyTitle')}</strong>
            <span>{t('periodReport.reminder.description')}</span>
          </div>
          <Switch
            aria-label={t(kind === 'week' ? 'periodReport.reminder.weeklyAria' : 'periodReport.reminder.monthlyAria')}
            checked={remindOn}
            saving={reminder.saving}
            disabled={!reminder.loaded}
            title={reminder.loaded ? undefined : t('periodReport.reminder.notLoaded')}
            onChange={(on) => void reminder.save({ ...reminder.settings, [kind === 'week' ? 'weekly' : 'monthly']: on })}
          />
        </section>
      )}
      <Suspense fallback={null}>
        {poster && <ShareCardModal stats={poster.stats} year={poster.year} range="custom" scope={scope} appVersion={appVersion} onNotify={onNotify} onClose={() => setPoster(null)} />}
      </Suspense>
    </div>
  );
}

export default PeriodReportView;
