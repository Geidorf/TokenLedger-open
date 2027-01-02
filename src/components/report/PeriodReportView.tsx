import { errorMessage } from '../../utils/errorText';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, ChevronLeft, ChevronRight, FileText, Image as ImageIcon, Printer, RefreshCw } from 'lucide-react';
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
import { budgetPercentText, downloadPeriodReportHtml, downloadPeriodReportImage, printPeriodReport } from '../../utils/periodReportExport';
import { budgetScopeName } from '../../utils/budgetDisplay';
import { companyQuotaWindowLabel, quotaWindowDisplayLabel, selectCompanyQuotaWindows } from '../../utils/quotaDisplay';
import { isCompanyQuotaProvider } from '../../utils/quotaProviders';
import { Disclosure, DisclosureList } from '../Disclosure';
import { ActionLabel, IconSwap, SpinIcon } from '../ActionLabel';
import { InfoTip } from '../InfoTip';
import { Meter } from '../Meter';
import { Switch } from '../Switch';
import { HeatmapSection } from '../HeatmapSection';
import { lazy } from '../lazy';
import { BrandIcon } from '../brand/BrandIcon';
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

function DeltaBadge({ delta }: { delta: ReportDelta }) {
  const lang = useLang();
  const text = describeDelta(delta, lang);
  if (!text) return <span className="report-delta">{t('periodReport.delta.unavailable')}</span>;
  return <span className="report-delta">{text}</span>;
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

/** 一格数字：多少、和上期比怎样、一句补充。 */
function Fact({ label, value, title, delta, note }: { label: string; value: string; title?: string; delta?: ReportDelta | string; note?: string }) {
  return (
    <div className="report-fact">
      <dt>{label}</dt>
      <dd>
        <strong title={title}>{value}</strong>
        {typeof delta === 'string' ? <span className="report-delta">{delta}</span> : delta && <DeltaBadge delta={delta} />}
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

function Breakdown({ title, rows, hideCosts, comparable, empty }: {
  title: string;
  rows: ReportBreakdownRow[] | null;
  hideCosts: boolean;
  /** 上一期有没有记录；整期都没有时上面已经说过，不再逐行重复。 */
  comparable: boolean;
  empty: string;
}) {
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
                {comparable && row.delta.kind !== 'unavailable' && <DeltaBadge delta={row.delta} />}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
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
  const [kind, setKind] = useState<PeriodKind>('week');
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
  const [conclusion, ...reasons] = highlights;
  const comparable = report?.deltas.tokens.kind !== 'new';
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
        <div className="report-picker period-stepper">
          <button type="button" aria-label={t('periodReport.previous')} title={t('periodReport.previous')} disabled={-offset >= options.length - 1} onClick={() => setOffset(offset - 1)}><ChevronLeft aria-hidden="true" /></button>
          <label className="report-period-select">
            <span className="sr-only">{t('periodReport.periodAria')}</span>
            <Select className="control-select" value={offset} onChange={(event) => setOffset(Number(event.target.value))}>
              {options.map((option, index) => (
                <option key={option.start} value={-index}>{option.shortLabel === option.label ? option.label : `${option.shortLabel} · ${option.label}`}{option.complete ? '' : t('periodReport.runningSuffix')}</option>
              ))}
            </Select>
          </label>
          <button type="button" aria-label={t('periodReport.next')} title={t('periodReport.next')} disabled={offset === 0} onClick={() => setOffset(offset + 1)}><ChevronRight aria-hidden="true" /></button>
          <button type="button" className="icon-command" aria-label={t('periodReport.refreshAria')} title={t('periodReport.refreshAria')} onClick={() => void reread()} disabled={loading || rereading}><SpinIcon icon={RefreshCw} busy={loading || rereading} late={!rereading} /></button>
        </div>
        <span className="usage-flex" />
        <div className="report-export-privacy">
          <label className="report-hide-costs">
            <input type="checkbox" disabled={exporting !== null} aria-label={t('periodReport.hideCosts')} aria-describedby="report-cost-status" checked={hideCosts} onChange={(event) => setHideCosts(event.target.checked)} />
            {t('periodReport.hideCosts')}
          </label>
          <span id="report-cost-status" className="sr-only" role="status">{hideCosts ? t('reportCopy.costsHidden') : t('reportCopy.costsIncluded')}</span>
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
            <p className="report-kicker" title={timezone}>
              <span>{reportTitle(report.period, lang)}{report.period.complete ? '' : ` · ${t('periodReport.running')}`}</span>
              <span>{t('periodReport.compare', { period: report.period.previousLabel, start: report.period.previousStart.slice(5), end: report.period.previousEnd.slice(5) })}</span>
              <span>{t(scope === 'cloud' ? 'periodReport.scope.cloud' : 'periodReport.scope.local')} · {timezone === 'Asia/Shanghai' ? t('reportCopy.shanghai') : timezone}</span>
            </p>
            {/* 先说结论，下面几句是它的由来；数字排在最后备查。 */}
            <h2 id="report-title">{conclusion ?? reportTitle(report.period, lang)}</h2>
            <ul className="report-highlights">
              <DisclosureList key={reportKey} as="li" items={reasons} idOf={(line) => `${reasons.indexOf(line)}`}>{(line) => line}</DisclosureList>
            </ul>
            <dl className="report-facts">
              <Fact label={t('periodReport.tokens')} value={formatTokens(report.totals.effectiveTokens)} title={formatNum(report.totals.effectiveTokens)} delta={report.deltas.tokens}
                note={`${t('periodReport.inputTokens', { tokens: formatTokens(report.totals.inputTokens) })} · ${t('periodReport.outputTokens', { tokens: formatTokens(report.totals.outputTokens) })}`} />
              <Fact label={t('periodReport.estimatedCost')} value={cost(report.totals.cost, hideCosts)} delta={hideCosts ? undefined : report.deltas.cost} />
              <Fact label={t('periodReport.requests')} value={formatNum(report.totals.requests)} delta={report.deltas.requests}
                note={report.daysComplete ? t('periodReport.activeDays', { days: report.totals.activeDays }) : undefined} />
              <Fact label={t('periodReport.cacheReuse')} value={formatCacheReuse(report.totals.cacheReuse)}
                delta={report.deltas.cacheReusePoints === null ? undefined : t('periodReport.cachePoints', { sign: report.deltas.cacheReusePoints >= 0 ? '+' : '−', points: Math.abs(report.deltas.cacheReusePoints).toFixed(1) })}
                note={`${t('logs.cache.total')} ${formatTokens(report.totals.cachedTokens)}`} />
              {yearly ? (
                <Fact label={t('periodReport.streak')} value={report.daysComplete ? t('periodReport.streakDays', { days: report.longestStreakDays ?? 0 }) : t('periodReport.unavailable')}
                  note={report.peakDay ? t('periodReport.busiestDay', { date: report.peakDay.date.slice(5) }) : undefined} />
              ) : report.budgets.length > 0 && (
                <Fact label={t('periodReport.budgetReached')} value={budgets.length === 0 ? t('periodReport.hidden') : `${budgets.filter((budget) => budget.level === 'ok').length} / ${budgets.length}`}
                  note={omitted ? t('reportCopy.hiddenBudgets') : budgetSummary(budgets, lang)} />
              )}
            </dl>
          </section>

          <ReportDays key={reportKey} report={report} />
          {yearly && shown && (
            <HeatmapSection
              heatmap={shown.data.current.heatmap ?? {}}
              range="custom"
              customRange={{ start: report.period.start, end: report.period.end }}
              timeContext={{ cutoffDate: report.period.end, timeZone: timezone }}
            />
          )}

          <div className="report-grid" role="group" aria-label={t('reportCopy.breakdown')}>
            <Breakdown title={t('periodReport.byAgent')} rows={report.agents} hideCosts={hideCosts} comparable={comparable} empty={t('periodReport.emptyUsage')} />
            <Breakdown title={t('periodReport.byModel')} rows={report.models} hideCosts={hideCosts} comparable={comparable} empty={t('periodReport.emptyUsage')} />
            {/* 没有经网关的用量就没有账号可分，这一栏不出现。 */}
            {report.accounts && report.accounts.length > 0 && <Breakdown title={t('periodReport.byAccount')} rows={report.accounts} hideCosts={hideCosts} comparable={comparable} empty={t('periodReport.emptyUsage')} />}
          </div>

          <div className={yearly ? 'report-grid report-grid-1' : 'report-grid report-grid-2'}>
            <section className="panel report-card" aria-label={t('periodReport.topSessions')}>
              <header className="report-card-header"><h2>{t('periodReport.topSessions')}</h2></header>
              {!report.sessions?.length ? (
                <p className="report-empty">{t(report.sessions ? 'periodReport.sessions.empty' : scope === 'cloud' ? 'periodReport.sessions.cloudEmpty' : 'periodReport.sessions.unavailable')}</p>
              ) : <Fragment key={reportKey}>
                <Disclosure open={hideCosts}><p className="report-empty">{t('reportCopy.hiddenSessions')}</p></Disclosure>
                <Disclosure open={!hideCosts}>
                  {hasOpenableSessions && <p className="report-session-hint">{t('sessionDetail.fullHistoryHint')}</p>}
                  <ol className="report-sessions">
                    {report.sessions.map((session) => {
                      const canOpen = isRealSessionId(session.id) && session.toolId.trim().length > 0;
                      const row = <>
                        <span className="report-session-tool"><BrandIcon name={session.toolId || session.tool} size={16} /><span>{session.tool}</span></span>
                        <b>{cost(session.cost, false)}</b>
                        <span className="report-session-meta">{[session.firstAt ? session.firstAt.slice(5, 16) : t('periodReport.session.timeUnknown'), session.model, t('periodReport.recordCount', { count: formatNum(session.requests) })].filter(Boolean).join(' · ')}</span>
                        <span className="report-session-tokens">{formatTokens(session.tokens)}</span>
                      </>;
                      return (
                        <li key={`${session.toolId}\u0000${session.id}`}>
                          {canOpen
                            ? <button type="button" className="report-session tl-row" aria-label={`${t('sessionDetail.openAria', { id: session.id })} ${cost(session.cost, false)}`} title={t('sessionDetail.open')} onClick={() => openSessionDetail({ sessionId: session.id, tool: session.toolId })}>{row}</button>
                            : <div className="report-session">{row}</div>}
                        </li>
                      );
                    })}
                  </ol>
                </Disclosure>
              </Fragment>}
            </section>
            {!yearly && <section className="panel report-card" aria-label={t('periodReport.quotas.title')}>
              <header className="report-card-header"><h2>{t('periodReport.quotas.title')}</h2><span>{t('periodReport.quotas.currentReading')}</span></header>
              {scope === 'cloud' && <p className="report-empty">{t('periodReport.budgets.cloudHint')}</p>}
              {scope !== 'cloud' && report.budgets.length === 0 && report.quotas.length === 0 && <p className="report-empty">{t('periodReport.quotas.empty')}</p>}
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
