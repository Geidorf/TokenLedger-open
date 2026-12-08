import type { ReactNode } from 'react';
import type { CustomDateRange, RangeKey, StatsData } from '../../types';
import { usageSubLabel, type UsageSub } from '../../utils/usageNavigation';
import { formatEstimatedUsd, formatTokens } from '../../utils/format';
import { rangeDisplayName } from '../../utils/rangeDisplay';
import { usageConclusion } from './usageSummary';
import { useT } from '../../i18n';
import './usage-page.css';

const percentOf = (value: number | null, unavailable: string) => (
  value === null ? unavailable : `${(value * 100).toFixed(1)}%`
);

function Conclusion({ stats, range, customRange }: { stats: StatsData; range: RangeKey; customRange: CustomDateRange | null }) {
  const conclusion = usageConclusion(stats);
  const t = useT();
  const delta = conclusion.deltaPercent;
  // 这一行是一整句组合句：连词与句末标点也属于文案，所以每一段（含前导标点）都走词表。
  return (
    <p className="usage-conclusion" data-testid="usage-conclusion">
      {rangeDisplayName(range, customRange)}{t('usage.summary.effectiveTokens')} <b>{formatTokens(conclusion.effectiveTokens)}</b>
      {conclusion.deltaDirection === 'new' && <>{t('usage.summary.noBaseline')}</>}
      {delta !== null && (
        <>{t('usage.summary.vsPrevious')}<b className={delta > 0 ? 'is-up' : ''}>{delta > 0 ? '+' : ''}{delta.toFixed(1)}%</b></>
      )}
      {conclusion.leadTool && <>{t('usage.summary.leadShare', { tool: conclusion.leadTool.name })}<b>{(conclusion.leadTool.share * 100).toFixed(0)}%</b></>}
      {t('usage.summary.cacheReuse')} <b>{percentOf(conclusion.cacheReuse, t('usage.summary.unavailable'))}</b>{t('usage.summary.cacheNote')}
    </p>
  );
}

export interface UsagePageProps {
  sub: UsageSub;
  stats: StatsData | null;
  range: RangeKey;
  customRange: CustomDateRange | null;
  /** 子页专属控件（T10.276）：渲染在面板第一行，与行为分析自带的范围栏同一位置。 */
  toolbar?: ReactNode;
  overview: ReactNode;
  requests: ReactNode;
  sessions: ReactNode;
  allowances: ReactNode;
  reports?: ReactNode;
}

/**
 * 「用量」入口（U-89）：概览沿用原总览看板，请求为可筛选的逐请求明细，会话沿用原行为分析，额度为订阅额度详情。
 * 子页只由侧栏二级入口切换（U-101），页内没有子标签；内容区以子页名称作可访问名称，
 * 顶栏面包屑的子页部分对读屏隐藏，两处不重复朗读。
 */
export function UsagePage({ sub, stats, range, customRange, toolbar, overview, requests, sessions, allowances, reports }: UsagePageProps) {
  const t = useT();
  const label = usageSubLabel(sub);
  return (
    <div className="usage-page">
      <h1 id="usage-panel-title" className="usage-page-title">{label}</h1>
      <section id="usage-panel" className="usage-panel" aria-labelledby="usage-panel-title" data-sub={sub}>
        {toolbar}
        {sub === 'overview' && stats && (
          <div className="usage-summary">
            <Conclusion stats={stats} range={range} customRange={customRange} />
            <span className="usage-cost" title={t('usage.summary.costNote')}>
              <b>{formatEstimatedUsd(stats.summary.totalCost)}</b>{t('usage.summary.estimatedCost')}
            </span>
          </div>
        )}
        {sub === 'overview' && overview}
        {sub === 'requests' && requests}
        {sub === 'sessions' && sessions}
        {sub === 'allowances' && allowances}
        {sub === 'reports' && reports}
      </section>
    </div>
  );
}
