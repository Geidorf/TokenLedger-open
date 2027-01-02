import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, ListTree, RefreshCw, Rows3 } from 'lucide-react';
import { SpinIcon } from '../../components/ActionLabel';
import { EChart } from '../../components/EChart';
import { InfoTip } from '../../components/InfoTip';
import { lazy } from '../../components/lazy';
import { t as translate, useLang, useT, type Lang } from '../../i18n';
import { effectiveTokenTotal } from '../../types';
import type { SessionAnalysisRecord } from '../../types/sessionAnalysis';
import { getChartAnimation, getChartGrid, getChartThemeTokens, getChartTooltip, lineAreaGradient, type ChartThemeTokens } from '../../utils/chartTheme';
import { CONTEXT_SEGMENTS } from '../../utils/contextComposition';
import { escapeHtml } from '../../utils/frontendContracts';
import { scrollToElement } from '../../utils/scrollToElement';
import { formatAxisTokens, formatCacheReuse, formatEstimatedUsd, formatLatency, formatNum, formatSharePercent, formatTokens, isKnownCost } from '../../utils/format';
import { useAwaited } from '../../hooks/useAwaited';
import { useTheme } from '../../hooks/useTheme';
import { contextSeries, localDay, ratioToAverage, windowTotals, requestCount, topExpensive, type PeerAverage, type SessionSummary, type TimelineEntry } from './sessionDetailData';
import { BrandIcon } from '../../components/brand/BrandIcon';
import { toolDisplayName } from '../../utils/toolDisplayName';
import { openSessionDetail, sameSessionRef, type SessionDetailRef } from './sessionDetailRoute';
import { useSessionDetail } from './useSessionDetail';
import './sessionDetail.css';

const SessionAnalysisDrawer = lazy(() => import('../../components/SessionAnalysisDrawer'));

/** 逐轮分析目前只支持这两种来源的本机会话文件（与请求明细的入口一致）。 */
const TURN_ANALYSIS_TOOLS = new Set(['claude', 'codex']);
const TIMELINE_PAGE = 100;

const TIME_FORMAT: Record<Lang, Intl.DateTimeFormat> = {
  zh: new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
  en: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
};
const CLOCK_FORMAT: Record<Lang, Intl.DateTimeFormat> = {
  zh: new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
  en: new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
};

function formatTime(value: string | null, lang: Lang): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : TIME_FORMAT[lang].format(date);
}

function formatClock(value: string, lang: Lang): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : CLOCK_FORMAT[lang].format(date);
}

const usd = (value: number) => formatEstimatedUsd(value, 'record');

type Translate = ReturnType<typeof useT>;

function formatDuration(ms: number, t: Translate): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return t('sessionDetail.duration.s', { s: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('sessionDetail.duration.m', { m: minutes });
  return t('sessionDetail.duration.hm', { h: Math.floor(minutes / 60), m: minutes % 60 });
}

function Stat({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className="session-detail-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}

function costOption(timeline: TimelineEntry[], theme: ChartThemeTokens, lang: Lang) {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, undefined, lang);
  const color = theme.seriesPalette[0];
  const labels = timeline.map(entry => `#${entry.ordinal}`);
  return {
    color: [color, theme.seriesPalette[2]],
    ...getChartAnimation(theme.reduceMotion),
    tooltip: getChartTooltip(theme, {
      trigger: 'axis',
      formatter: (params: Array<{ dataIndex: number }>) => {
        const entry = timeline[params[0]?.dataIndex ?? 0];
        if (!entry) return '';
        const cost = isKnownCost(entry.item.cost) ? usd(entry.item.cost) : t('sessionDetail.unavailableValue');
        return [
          `<b>#${entry.ordinal}</b> · ${escapeHtml(formatTime(entry.item.timestamp, lang))}`,
          escapeHtml(entry.item.model),
          `${t('sessionDetail.cost.request')}: ${cost}`,
          `${t('sessionDetail.cost.series')}: ${usd(entry.cumulativeCost)}`,
        ].join('<br/>');
      },
    }),
    grid: getChartGrid({ top: 16, bottom: 8 }),
    xAxis: {
      type: 'category',
      data: labels,
      boundaryGap: false,
      axisLine: { lineStyle: { color: theme.border } },
      axisTick: { show: false },
      axisLabel: { color: theme.textTertiary, fontSize: 11, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      splitNumber: 3,
      axisLabel: { color: theme.textTertiary, fontSize: 11, formatter: (value: number) => `$${value < 10 ? value.toFixed(2) : Math.round(value)}` },
      splitLine: { lineStyle: { color: theme.borderFaint } },
    },
    series: [
      {
        name: t('sessionDetail.cost.series'),
        type: 'line',
        step: 'end',
        symbol: 'none',
        lineStyle: { width: 2 },
        areaStyle: { color: lineAreaGradient(color) },
        data: timeline.map(entry => Number(entry.cumulativeCost.toFixed(6))),
      },
    ],
  };
}

function contextOption(points: ReturnType<typeof contextSeries>, theme: ChartThemeTokens, lang: Lang) {
  return {
    color: CONTEXT_SEGMENTS.map((_, index) => theme.seriesPalette[index]),
    ...getChartAnimation(theme.reduceMotion),
    tooltip: getChartTooltip(theme, {
      trigger: 'axis',
      valueFormatter: (value: number) => `≈${formatTokens(value)}`,
    }),
    legend: { top: 0, left: 0, itemWidth: 10, itemHeight: 8, textStyle: { color: theme.textSecondary, fontSize: 11 } },
    grid: getChartGrid({ top: 34, bottom: 8 }),
    xAxis: {
      type: 'category',
      data: points.map(point => `#${point.ordinal} ${formatClock(point.timestamp, lang)}`),
      boundaryGap: false,
      axisLine: { lineStyle: { color: theme.border } },
      axisTick: { show: false },
      axisLabel: { color: theme.textTertiary, fontSize: 11, hideOverlap: true, formatter: (value: string) => value.split(' ')[0] },
    },
    yAxis: {
      type: 'value',
      splitNumber: 3,
      axisLabel: { color: theme.textTertiary, fontSize: 11, formatter: formatAxisTokens },
      splitLine: { lineStyle: { color: theme.borderFaint } },
    },
    series: CONTEXT_SEGMENTS.map(({ key, label }) => ({
      name: label,
      type: 'line',
      stack: 'context',
      symbol: 'none',
      lineStyle: { width: 1 },
      areaStyle: { opacity: 0.55 },
      data: points.map(point => point.segments[key]),
    })),
  };
}

function PeerPanel({ peer, summary, timeline, timezone, t }: { peer: PeerAverage | null | 'loading' | 'failed'; summary: SessionSummary; timeline: TimelineEntry[]; timezone: string; t: Translate }) {
  const mixed = summary.tools.length > 1;
  const waiting = !mixed && peer === 'loading';
  const arrived = useAwaited(waiting);
  let body;
  if (mixed) body = <p className="session-detail-muted">{t('sessionDetail.peer.mixed')}</p>;
  else if (peer === 'loading') body = <p className="session-detail-muted tl-late" role="status">{t('sessionDetail.peer.loading')}</p>;
  else if (peer === 'failed') body = <p className="session-detail-muted">{t('sessionDetail.peer.failed')}</p>;
  else if (!peer) body = <p className="session-detail-muted">{t('sessionDetail.peer.none')}</p>;
  else {
    const self = windowTotals(timeline, { start: peer.windowStart, end: peer.windowEnd }, timezone);
    const rows: Array<[string, number | null, number | null, (value: number) => string]> = [
      [t('sessionDetail.peer.cost'), self.cost, peer.cost, usd],
      [t('sessionDetail.peer.tokens'), self.tokens, peer.tokens, formatTokens],
      [t('sessionDetail.peer.rows'), self.rows, peer.rows, value => formatNum(Math.round(value))],
    ];
    body = (
      <>
        <p className="session-detail-muted">{t('sessionDetail.peer.basis', { tool: peer.tool, start: peer.windowStart, end: peer.windowEnd, count: formatNum(peer.sessions) })}</p>
        <table className="session-detail-peer">
          <thead>
            <tr><th scope="col">{t('sessionDetail.peer.metric')}</th><th scope="col">{t('sessionDetail.peer.self')}</th><th scope="col">{t('sessionDetail.peer.average')}</th><th scope="col">{t('sessionDetail.peer.ratio')}</th></tr>
          </thead>
          <tbody>
            {rows.map(([label, self, average, format]) => {
              const ratio = ratioToAverage(self, average);
              const level = ratio === null ? '' : ratio >= 2 ? ' is-high' : ratio <= 0.5 ? ' is-low' : '';
              return (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{self === null ? t('sessionDetail.unavailableValue') : format(self)}</td>
                  <td>{average === null ? t('sessionDetail.unavailableValue') : format(average)}</td>
                  <td><span className={`session-detail-ratio${level}`}>{ratio === null ? '—' : `×${ratio.toFixed(ratio >= 10 ? 0 : 1)}`}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {peer.topOnly && <p className="session-detail-muted">{t('sessionDetail.peer.topOnly')}</p>}
      </>
    );
  }
  return (
    <section className="panel session-detail-card" aria-labelledby="session-detail-peer-title">
      <div className="workbuddy-card-header"><h2 id="session-detail-peer-title">{t('sessionDetail.peer.title')}<InfoTip label={t('sessionDetail.peer.title')}>{t('sessionDetail.peer.hint')}</InfoTip></h2></div>
      <div className={`session-detail-peer-body${arrived ? ' tl-arrive' : ''}`} data-waiting={waiting || undefined}>{body}</div>
    </section>
  );
}

export interface SessionDetailPageProps {
  sessionRef: SessionDetailRef;
  timezone: string;
  onBack: () => void;
  /** 会话列表当前的次序，用来翻到前后一个；这个会话不在列表里时不显示。 */
  siblings?: readonly SessionDetailRef[];
  /** 在「请求」子页按这个会话筛选明细；`range` 是会话首末记录所在的本地日期。 */
  onOpenRequests: (target: { sessionId: string; tool: string | null; range: { start: string; end: string } | null }) => void;
}

/**
 * 「用量 › 会话」里的单个会话详情：概要、累计费用、同类对比、Context 构成变化、
 * 最贵的请求与逐请求时间线。数据只来自本机明细与行为分析（见 sessionDetailData.ts）。
 */
export default function SessionDetailPage({ sessionRef, timezone, onBack, siblings = [], onOpenRequests }: SessionDetailPageProps) {
  const t = useT();
  const lang = useLang();
  const { effective } = useTheme();
  const [revision, setRevision] = useState(0);
  const { state, reading, timeline, summary, peer } = useSessionDetail(sessionRef, timezone, revision);
  const waiting = state.status === 'loading';
  const arrived = useAwaited(waiting) ? ' tl-arrive' : '';
  const [visible, setVisible] = useState(TIMELINE_PAGE);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [turnRecord, setTurnRecord] = useState<SessionAnalysisRecord | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const theme = useMemo(() => getChartThemeTokens(effective), [effective]);
  const contextPoints = useMemo(() => contextSeries(timeline), [timeline]);
  const top = useMemo(() => topExpensive(timeline), [timeline]);
  const costChart = useMemo(() => costOption(timeline, theme, lang), [timeline, theme, lang]);
  const contextChart = useMemo(() => contextOption(contextPoints, theme, lang), [contextPoints, theme, lang]);

  useEffect(() => { setVisible(TIMELINE_PAGE); setHighlight(null); }, [sessionRef.sessionId, sessionRef.tool]);
  const navRef = useRef<HTMLDivElement>(null);
  // 连着往后翻时焦点留在那个按钮上，不被带到标题去。
  useEffect(() => {
    if (!navRef.current?.contains(document.activeElement)) headingRef.current?.focus({ preventScroll: true });
  }, [sessionRef.sessionId, sessionRef.tool]);
  const place = siblings.findIndex((item) => sameSessionRef(item, sessionRef));
  const walk = (step: -1 | 1) => {
    const target = siblings[place + step];
    if (target) openSessionDetail(target, { replace: true });
  };

  const jumpTo = (ordinal: number) => {
    if (ordinal > visible) setVisible(Math.ceil(ordinal / TIMELINE_PAGE) * TIMELINE_PAGE);
    setHighlight(ordinal);
    window.requestAnimationFrame(() => {
      const row = document.getElementById(`session-detail-row-${ordinal}`);
      scrollToElement(row, 'center');
      row?.focus({ preventScroll: true });
    });
  };

  const tool = summary?.tools.length === 1 ? summary.tool : sessionRef.tool;
  const turnTool = (tool ?? '').toLowerCase();
  const firstRecord = timeline.find(entry => Number.isSafeInteger(entry.item.id) && entry.item.id > 0)?.item;
  const firstDay = summary?.firstAt ? localDay(summary.firstAt, timezone) : null;
  const lastDay = summary?.lastAt ? localDay(summary.lastAt, timezone) : null;
  const requestsRange = firstDay && lastDay ? { start: firstDay, end: lastDay } : null;
  // 标题里的费用是整个会话的：只有整个会话都在对比窗口内、同类也取全了，才把倍数接在后面；否则留给下面写明窗口的对比卡。
  const inWindow = summary?.cost != null && summary.tools.length === 1 && peer && typeof peer === 'object' && !peer.topOnly
    ? windowTotals(timeline, { start: peer.windowStart, end: peer.windowEnd }, timezone)
    : null;
  const costRatio = inWindow && peer && typeof peer === 'object' && inWindow.rows === timeline.length ? ratioToAverage(inWindow.cost, peer.cost) : null;
  const canAnalyzeTurns = Boolean(firstRecord && TURN_ANALYSIS_TOOLS.has(turnTool));

  return (
    <div className="session-detail" data-testid="session-detail">
      <div className="session-detail-bar">
        <button type="button" className="ghost-inline session-detail-back" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t('sessionDetail.back')}</button>
        {place >= 0 && siblings.length > 1 && (
          <div ref={navRef} className="period-stepper session-detail-nav" role="group" aria-label={t('sessionDetail.nav.aria')}>
            <button type="button" aria-label={t('sessionDetail.nav.previous')} title={t('sessionDetail.nav.previous')} aria-disabled={place === 0 || undefined} onClick={() => walk(-1)}><ChevronLeft aria-hidden="true" /></button>
            <span aria-live="polite">{place + 1} / {siblings.length}</span>
            <button type="button" aria-label={t('sessionDetail.nav.next')} title={t('sessionDetail.nav.next')} aria-disabled={place === siblings.length - 1 || undefined} onClick={() => walk(1)}><ChevronRight aria-hidden="true" /></button>
          </div>
        )}
        <div className="session-detail-actions">
          {canAnalyzeTurns && firstRecord && (
            <button type="button" className={`ghost-inline${arrived}`} onClick={() => setTurnRecord({ id: firstRecord.id, sessionId: firstRecord.sessionId, tool: firstRecord.tool })}><ListTree className="h-4 w-4" aria-hidden="true" />{t('sessionDetail.action.turns')}</button>
          )}
          <button type="button" className="ghost-inline" onClick={() => onOpenRequests({ sessionId: sessionRef.sessionId, tool, range: requestsRange })}><Rows3 className="h-4 w-4" aria-hidden="true" />{t('sessionDetail.action.requests')}</button>
          <button type="button" className="ghost-inline" aria-disabled={reading || undefined} onClick={() => { if (!reading) setRevision(value => value + 1); }}><SpinIcon icon={RefreshCw} busy={reading} late={waiting} />{t('sessionDetail.action.refresh')}</button>
        </div>
      </div>

      <header className="panel session-detail-head">
        <span className="session-detail-eyebrow">{tool && <BrandIcon name={tool} size={16} />}{tool ? t('sessionDetail.eyebrow', { tool: toolDisplayName(tool) }) : t('sessionDetail.eyebrowAnyTool')}</span>
        {/* 一句话先说花了多少、算不算多；还没读到时写页名。 */}
        <h2 ref={headingRef} tabIndex={-1} id="session-detail-title">
          {summary?.cost == null ? t('sessionDetail.title') : t('sessionDetail.sentence', { cost: usd(summary.cost) })}
          {costRatio !== null && <span className="tl-arrive">{costRatio >= 1.2 || costRatio <= 0.8 ? t('sessionDetail.sentence.ratio', { ratio: costRatio.toFixed(costRatio >= 10 ? 0 : 1) }) : t('sessionDetail.sentence.usual')}</span>}
        </h2>
        <code className="session-detail-id" title={t('sessionDetail.idLabel')}>{sessionRef.sessionId}</code>
        {waiting && <p className="session-detail-meta" aria-hidden="true">{'\u00a0'}</p>}
        {summary && (
          <p className={`session-detail-meta${arrived}`}>
            <span>{t('sessionDetail.span', { start: formatTime(summary.firstAt, lang), end: formatTime(summary.lastAt, lang) })}</span>
            {summary.durationMs !== null && <span>{t('sessionDetail.lasted', { duration: formatDuration(summary.durationMs, t) })}</span>}
            <span>{t('sessionDetail.models', { models: summary.models.join(t('sessionDetail.listSeparator')) })}</span>
          </p>
        )}
        {summary && summary.tools.length > 1 && <p className="session-detail-muted">{t('sessionDetail.toolsMixed', { tools: summary.tools.join(t('sessionDetail.listSeparator')) })}</p>}
      </header>

      {reading && <div className={waiting ? 'panel session-detail-state tl-late' : 'sr-only'} role="status">{t('sessionDetail.loading')}</div>}
      {state.status === 'failed' && <div className="panel session-detail-state" role="alert"><h3>{t('sessionDetail.failed.title')}</h3><p>{t('sessionDetail.failed.body')}</p></div>}
      {state.status === 'unavailable' && <div className="panel session-detail-state" role="status"><h3>{t('sessionDetail.unavailable.title')}</h3><p>{t('sessionDetail.unavailable.body')}</p></div>}
      {state.status === 'incomplete' && <div className="panel session-detail-state" role="status"><h3>{t('sessionDetail.incomplete.title')}</h3><p>{t('sessionDetail.incomplete.body', { id: sessionRef.sessionId })}</p></div>}
      {state.status === 'empty' && <div className="panel session-detail-state" role="status"><h3>{t('sessionDetail.empty.title')}</h3><p>{t('sessionDetail.empty.body', { id: sessionRef.sessionId })}</p></div>}

      {state.status === 'ready' && summary && (
        <div className={`session-detail-body${arrived}`} aria-busy={reading || undefined}>
          {state.result.truncated && <p className="session-detail-notice" role="status">{t('sessionDetail.truncated', { count: formatNum(summary.rows) })}</p>}
          <div className="session-detail-stats">
            <Stat label={t('sessionDetail.stat.cost')} value={summary.cost !== null ? usd(summary.cost) : usd(summary.knownCost)} note={summary.unknownCostRows > 0 ? t('sessionDetail.stat.costPartial', { count: formatNum(summary.unknownCostRows) }) : null} />
            <Stat label={t('sessionDetail.stat.tokens')} value={formatTokens(summary.effectiveTokens)} note={t('sessionDetail.stat.tokensNote', { input: formatTokens(summary.inputTokens), output: formatTokens(summary.outputTokens) })} />
            <Stat label={t('sessionDetail.stat.requests')} value={formatNum(summary.rows)} note={summary.requests !== null && summary.requests !== summary.rows ? t('sessionDetail.stat.requestsNote', { count: formatNum(summary.requests) }) : null} />
            <Stat label={t('sessionDetail.stat.cacheHit')} value={formatCacheReuse(summary.cacheHit)} note={summary.cacheHit === null ? t('sessionDetail.stat.cacheUnknown') : t('sessionDetail.stat.cacheNote', { cached: formatTokens(summary.cachedTokens) })} />
            <Stat label={t('sessionDetail.stat.switches')} value={formatNum(summary.modelSwitches)} note={t('sessionDetail.stat.switchesNote', { count: formatNum(summary.models.length) })} />
            <Stat label={t('sessionDetail.stat.latency')} value={summary.latencyMedianMs === null ? t('sessionDetail.unavailableValue') : formatLatency(summary.latencyMedianMs)} note={summary.latencyTotalMs === null ? t('sessionDetail.stat.latencyNone') : t('sessionDetail.stat.latencyNote', { total: formatDuration(summary.latencyTotalMs, t), count: formatNum(summary.latencyRows) })} />
          </div>

          <div className="session-detail-grid">
            <section className="panel session-detail-card" aria-labelledby="session-detail-cost-title">
              <div className="workbuddy-card-header"><h2 id="session-detail-cost-title">{t('sessionDetail.cost.title')}<InfoTip label={t('sessionDetail.cost.title')}>{t('sessionDetail.cost.hint')}</InfoTip></h2><span>{usd(summary.knownCost)}</span></div>
              <div className="session-detail-chart"><EChart option={costChart} ariaLabel={t('sessionDetail.cost.aria')} onEvents={{ click: (params: { dataIndex?: number }) => { if (typeof params.dataIndex === 'number') jumpTo(params.dataIndex + 1); } }} /></div>
            </section>
            <PeerPanel peer={peer} summary={summary} timeline={timeline} timezone={timezone} t={t} />
          </div>

          <div className="session-detail-grid">
            <section className="panel session-detail-card" aria-labelledby="session-detail-context-title">
              <div className="workbuddy-card-header"><h2 id="session-detail-context-title">{t('sessionDetail.context.title')}<InfoTip label={t('sessionDetail.context.title')}>{t('sessionDetail.context.hint')}</InfoTip></h2>{contextPoints.length > 0 && <span>{t('sessionDetail.context.basis', { count: formatNum(contextPoints.length) })}</span>}</div>
              {contextPoints.length > 0
                ? <div className="session-detail-chart"><EChart option={contextChart} ariaLabel={t('sessionDetail.context.aria')} onEvents={{ click: (params: { dataIndex?: number }) => { if (typeof params.dataIndex === 'number' && contextPoints[params.dataIndex]) jumpTo(contextPoints[params.dataIndex].ordinal); } }} /></div>
                : <p className="session-detail-muted session-detail-empty-chart">{t('sessionDetail.context.none')}</p>}
            </section>
            <section className="panel session-detail-card" aria-labelledby="session-detail-top-title">
              <div className="workbuddy-card-header"><h2 id="session-detail-top-title">{t('sessionDetail.top.title')}<InfoTip label={t('sessionDetail.top.title')}>{t('sessionDetail.top.hint')}</InfoTip></h2></div>
              {top.length === 0 ? <p className="session-detail-muted">{t('sessionDetail.top.none')}</p> : (
                <ol className="session-detail-top">
                  {top.map(entry => (
                    <li key={entry.ordinal}>
                      <button type="button" onClick={() => jumpTo(entry.ordinal)}>
                        <span className="session-detail-top-main">
                          <strong>{usd(entry.item.cost)}</strong>
                          <small>{t('sessionDetail.top.item', { ordinal: entry.ordinal, time: formatTime(entry.item.timestamp, lang) })}</small>
                        </span>
                        <span className="session-detail-top-meta">
                          <span>{entry.item.model}</span>
                          <small>{formatTokens(effectiveTokenTotal(entry.item.inputTokens, entry.item.outputTokens))}{summary.knownCost > 0 ? ` · ${t('sessionDetail.top.share', { percent: formatSharePercent(entry.item.cost / summary.knownCost) })}` : ''}</small>
                        </span>
                        <i className="session-detail-top-bar" style={{ inlineSize: `${Math.max(2, (entry.item.cost / top[0].item.cost) * 100)}%` }} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>

          <section className="panel session-detail-card" aria-labelledby="session-detail-timeline-title">
            <div className="workbuddy-card-header"><h2 id="session-detail-timeline-title">{t('sessionDetail.timeline.title')}<InfoTip label={t('sessionDetail.timeline.title')}>{t('sessionDetail.basis')}</InfoTip></h2><span>{t('sessionDetail.timeline.count', { count: formatNum(timeline.length) })}</span></div>
            <div className="session-detail-table-wrap tl-scrollbar" role="region" aria-labelledby="session-detail-timeline-title" tabIndex={0}>
              <table className="session-detail-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">{t('sessionDetail.timeline.col.time')}</th>
                    <th scope="col">{t('sessionDetail.timeline.col.model')}</th>
                    <th scope="col" className="is-num">{t('sessionDetail.timeline.col.input')}</th>
                    <th scope="col" className="is-num">{t('sessionDetail.timeline.col.output')}</th>
                    <th scope="col" className="is-num">{t('sessionDetail.timeline.col.cache')}</th>
                    <th scope="col" className="is-num">{t('sessionDetail.timeline.col.hit')}</th>
                    <th scope="col" className="is-num">{t('sessionDetail.timeline.col.cost')}</th>
                    <th scope="col" className="is-num">{t('sessionDetail.timeline.col.cumulative')}</th>
                    <th scope="col" className="is-num">{t('sessionDetail.timeline.col.latency')}</th>
                  </tr>
                </thead>
                <tbody>
                  {timeline.slice(0, visible).map(entry => {
                    const { item } = entry;
                    const count = requestCount(item);
                    return (
                      <tr key={`${item.id}-${entry.ordinal}`} id={`session-detail-row-${entry.ordinal}`} tabIndex={-1} className={highlight === entry.ordinal ? 'is-highlighted' : undefined}>
                        <td className="is-index">{entry.ordinal}</td>
                        <td>{formatTime(item.timestamp, lang)}{count !== null && count > 1 && <small className="session-detail-aggregated">{t('sessionDetail.timeline.aggregated', { count: formatNum(count) })}</small>}</td>
                        <td className="is-model">
                          <span title={item.model}>{item.model}</span>
                          {entry.switchedFrom !== null && <span className="session-detail-switch" title={t('sessionDetail.timeline.switchTitle', { from: entry.switchedFrom, to: item.model })}>{t('sessionDetail.timeline.switch')}</span>}
                        </td>
                        <td className="is-num">{formatTokens(item.inputTokens)}</td>
                        <td className="is-num">{formatTokens(item.outputTokens)}</td>
                        <td className="is-num">{formatTokens(item.cachedTokens)}</td>
                        <td className="is-num">{formatCacheReuse(entry.cacheHit)}</td>
                        <td className="is-num">{isKnownCost(item.cost) ? usd(item.cost) : t('sessionDetail.unavailableValue')}</td>
                        <td className="is-num is-muted">{usd(entry.cumulativeCost)}</td>
                        <td className="is-num">{typeof item.latencyMs === 'number' && item.latencyMs > 0 ? formatLatency(item.latencyMs) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {visible < timeline.length && (
              <button type="button" className="ghost-inline session-detail-more" onClick={() => setVisible(value => value + TIMELINE_PAGE)}>{t('sessionDetail.timeline.more', { count: formatNum(Math.min(TIMELINE_PAGE, timeline.length - visible)) })}</button>
            )}
          </section>
        </div>
      )}
      {turnRecord && <Suspense fallback={null}><SessionAnalysisDrawer record={turnRecord} onClose={() => setTurnRecord(null)} /></Suspense>}
    </div>
  );
}
