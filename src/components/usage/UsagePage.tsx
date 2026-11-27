import type { ReactNode } from 'react';
import type { CustomDateRange, RangeKey, StatsData } from '../../types';
import { usageSubLabel, type UsageSub } from '../../utils/usageNavigation';
import { formatEstimatedUsd, formatTokens } from '../../utils/format';
import { rangeDisplayName } from '../../utils/rangeDisplay';
import { usageConclusion } from './usageSummary';
import './usage-page.css';

const percent = (value: number | null) => (value === null ? '不可得' : `${(value * 100).toFixed(1)}%`);

function Conclusion({ stats, range, customRange }: { stats: StatsData; range: RangeKey; customRange: CustomDateRange | null }) {
  const conclusion = usageConclusion(stats);
  const delta = conclusion.deltaPercent;
  return (
    <p className="usage-conclusion" data-testid="usage-conclusion">
      {rangeDisplayName(range, customRange)}有效 Token <b>{formatTokens(conclusion.effectiveTokens)}</b>
      {conclusion.deltaDirection === 'new' && <>，上期同期无记录</>}
      {delta !== null && (
        <>，比上期同期 <b className={delta > 0 ? 'is-up' : ''}>{delta > 0 ? '+' : ''}{delta.toFixed(1)}%</b></>
      )}
      {conclusion.leadTool && <>；{conclusion.leadTool.name} 占 <b>{(conclusion.leadTool.share * 100).toFixed(0)}%</b></>}
      ；缓存复用率 <b>{percent(conclusion.cacheReuse)}</b>（缓存单列，不计入有效 Token）。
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
  const label = usageSubLabel(sub);
  return (
    <div className="usage-page">
      <h1 id="usage-panel-title" className="usage-page-title">{label}</h1>
      <section id="usage-panel" className="usage-panel" aria-labelledby="usage-panel-title" data-sub={sub}>
        {toolbar}
        {sub === 'overview' && stats && (
          <div className="usage-summary">
            <Conclusion stats={stats} range={range} customRange={customRange} />
            <span className="usage-cost" title="按本机价格表估算，未逐笔核价">
              <b>{formatEstimatedUsd(stats.summary.totalCost)}</b>预估费用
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
