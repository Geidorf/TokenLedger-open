import type { ReactNode } from 'react';
import type { CustomDateRange, DataScope, RangeKey, StatsData, Tab } from '../../types';
import { formatEstimatedUsd, formatTokens } from '../../utils/format';
import { rangeDisplayName } from '../../utils/rangeDisplay';
import { usageConclusion } from './usageSummary';
import './usage-page.css';
import { t, useLang } from '../../i18n';
import { ArrowUpRight, CalendarDays, Repeat2 } from 'lucide-react';
import { hasCloudCapability } from '../../utils/frontendContracts';
import { overviewComparison } from '../dashboard/overviewComparison';

export type UsageSub = 'overview' | 'requests' | 'sessions' | 'allowances' | 'reports';

/**
 * 用量子页：概览 / 请求 / 会话，额度单列一页：
 * 原「记录」与一级入口「活动明细」合并为「请求」，原「行为分析」改名「会话」。
 * 逐请求的 Context 构成需要提示词数据，本机与云端都没有，暂不设入口。
 * 侧栏二级入口共用这份定义。
 */
export const USAGE_SUB_OPTIONS: { id: UsageSub; label: string }[] = [
  { id: 'overview', get label() { return t('usage.sub.overview'); } },
  { id: 'requests', get label() { return t('usage.sub.requests'); } },
  { id: 'sessions', get label() { return t('usage.sub.sessions'); } },
  { id: 'allowances', get label() { return t('usage.sub.allowances'); } },
  { id: 'reports', get label() { return t('usage.sub.reports'); } },
];

const USAGE_SUB_BY_TAB: Partial<Record<Tab, UsageSub>> = {
  dashboard: 'overview',
  logs: 'requests',
  behavior: 'sessions',
  allowances: 'allowances',
  reports: 'reports',
};

/** 用量 Tab → 子页；非用量页返回 null。 */
export function usageSubForTab(tab: Tab): UsageSub | null {
  return USAGE_SUB_BY_TAB[tab] ?? null;
}

/** 比例只作视觉辅助；缺失、越界或来源不可证实时不画成 0%。 */
function ShareRing({ ratio }: { ratio: number }) {
  if (!(ratio >= 0 && ratio <= 1)) return null;
  return (
    <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
      <circle cx="10" cy="10" r="8" strokeOpacity=".18" />
      <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray={`${ratio * 100} 100`} transform="rotate(-90 10 10)" />
    </svg>
  );
}

type ConclusionProps = Pick<UsagePageProps, 'range' | 'customRange' | 'scope' | 'onOpenLeadTool'> & { stats: StatsData };

function Conclusion({ stats, range, customRange, scope, onOpenLeadTool }: ConclusionProps) {
  const en = useLang() === 'en';
  const { effectiveTokens, deltaPercent, deltaDirection, leadTool, cacheReuse } = usageConclusion(stats);
  const { period, changesHidden, baselineUnverified } = overviewComparison(stats, range, scope);
  const change = changesHidden ? null
    : baselineUnverified ? t('trend.baselineMissing')
    : deltaDirection === 'new' ? t('metrics.new')
    : deltaDirection === 'flat' || (deltaPercent !== null && Math.abs(deltaPercent) < 0.05) ? t('metrics.flat')
    : deltaPercent !== null && Number.isFinite(deltaPercent)
      ? `${deltaPercent > 0 ? '+' : ''}${deltaPercent.toFixed(1)}%` : null;
  const lead = leadTool && `${leadTool.name}${en ? ' · ' : ' 占 '}${(leadTool.share * 100).toFixed(0)}%`;
  const canOpen = scope === 'local' || (scope === 'cloud' && hasCloudCapability(stats, 'entityDashboard'));
  const leadHint = en ? 'View top Agent dashboard' : '查看用量最高的 Agent 专属看板';
  const leadContent = leadTool && <><ShareRing ratio={leadTool.share} /><span>{lead}</span></>;
  return (
    <div className="usage-summary">
      <div className="usage-conclusion" data-testid="usage-conclusion">
        <div className="usage-period">
          <CalendarDays size={15} aria-hidden="true" />
          <span>
            {rangeDisplayName(range, customRange)}{en && ' · '}{t('logs.effectiveTokens')}
            <b className={change ? 'usage-total' : undefined}> {formatTokens(effectiveTokens)}</b>
          </span>
          {change && <span>{period} <b className={baselineUnverified ? 'is-warning' : undefined}>{change}</b></span>}
        </div>
        {leadTool && (canOpen && onOpenLeadTool ? (
          <button type="button" className="usage-open-lead" aria-label={`${lead} · ${leadHint}`} title={leadHint}
            onClick={() => onOpenLeadTool('tool', leadTool.name)}>
            {leadContent}<ArrowUpRight size={15} aria-hidden="true" />
          </button>
        ) : <b className="usage-lead">{leadContent}</b>)}
        <div className="usage-reuse">
          <Repeat2 size={15} aria-hidden="true" />
          <span>{en ? 'Cache reuse' : '缓存复用率'} <b>{cacheReuse === null ? t('logs.summary.unavailable') : `${(cacheReuse * 100).toFixed(1)}%`}</b></span>
          <span className="usage-reuse-note">{en ? 'Cache excluded from effective tokens' : '缓存单列，不计入有效 Token'}</span>
        </div>
      </div>
      <span className="usage-cost" title={en ? 'Estimated from the local price list, not a bill' : '按本机价格表估算，未逐笔核价'}>
        <b>{formatEstimatedUsd(stats.summary.totalCost)}</b>{t('logs.summary.cost')}
      </span>
    </div>
  );
}

/** 顶栏面包屑与内容区可访问名称共用的子页名称（U-101）；非用量页返回 null。 */
export function usageSubLabelForTab(tab: Tab): string | null {
  const sub = usageSubForTab(tab);
  return sub ? USAGE_SUB_OPTIONS.find((option) => option.id === sub)!.label : null;
}

export interface UsagePageProps {
  sub: UsageSub;
  scope?: DataScope;
  onOpenLeadTool?: (kind: 'tool', name: string) => void;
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
export function UsagePage({ sub, stats, scope, onOpenLeadTool, range, customRange, toolbar, overview, requests, sessions, allowances, reports }: UsagePageProps) {
  const label = USAGE_SUB_OPTIONS.find((option) => option.id === sub)!.label;
  return (
    <div className="usage-page">
      <h1 id="usage-panel-title" className="usage-page-title">{label}</h1>
      <section id="usage-panel" className="usage-panel" aria-labelledby="usage-panel-title" data-sub={sub}>
        {toolbar}
        {sub === 'overview' && stats && (
          <Conclusion stats={stats} range={range} customRange={customRange} scope={scope} onOpenLeadTool={onOpenLeadTool} />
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
