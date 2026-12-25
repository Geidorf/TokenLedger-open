import { useMemo, type ReactNode } from 'react';
import type { CustomDateRange, DataScope, RangeKey, StatsData } from '../../types';
import { usageSubLabel, type UsageSub } from '../../utils/usageNavigation';
import { formatCacheReuse, formatEstimatedUsd, formatSignedPercent, formatTokens } from '../../utils/format';
import { rangeDisplayName } from '../../utils/rangeDisplay';
import { toolDisplayName } from '../../utils/toolDisplayName';
import { usageConclusion } from './usageSummary';
import { t, useLang, useT } from '../../i18n';
import { ArrowUpRight, CalendarDays, Repeat2 } from 'lucide-react';
import { useHeldFrame } from '../../hooks/useHeldFrame';
import { hasCloudCapability } from '../../utils/frontendContracts';
import { overviewComparison } from '../dashboard/overviewComparison';
import './usage-page.css';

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

type ConclusionProps = Pick<UsagePageProps, 'range' | 'customRange' | 'scope' | 'onOpenLeadTool'> & { stats: StatsData; held: boolean };

function Conclusion({ stats, range, customRange, scope, onOpenLeadTool, held }: ConclusionProps) {
  const translate = useT();
  const en = useLang() === 'en';
  const { effectiveTokens, deltaPercent, deltaDirection, leadTool, cacheReuse } = usageConclusion(stats);
  const { period, changesHidden, baselineUnverified } = overviewComparison(stats, range, scope);
  const change = changesHidden ? null
    : baselineUnverified ? t('trend.baselineMissing')
    : deltaDirection === 'new' ? t('metrics.new')
    : deltaDirection === 'flat' || (deltaPercent !== null && Math.abs(deltaPercent) < 0.05) ? t('metrics.flat')
    : deltaPercent !== null && Number.isFinite(deltaPercent)
      ? formatSignedPercent(deltaPercent) : null;
  const lead = leadTool && translate('usage.summary.leadCompact', {
    tool: toolDisplayName(leadTool.name),
    pct: (leadTool.share * 100).toFixed(0),
  });
  const canOpen = scope === 'local' || (scope === 'cloud' && hasCloudCapability(stats, 'entityDashboard'));
  const leadHint = translate('usage.summary.openLead');
  const leadContent = leadTool && <><ShareRing ratio={leadTool.share} /><span>{lead}</span></>;
  return (
    <div className="usage-summary tl-held" data-held={held || undefined}>
      <div className="usage-conclusion" data-testid="usage-conclusion">
        <div className="usage-period">
          <CalendarDays size={15} aria-hidden="true" />
          <span>
            {rangeDisplayName(range, customRange)}{en ? ' · ' : ''}{translate('logs.effectiveTokens')}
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
          <span>{translate('usage.summary.cacheReuseLabel')} <b>{formatCacheReuse(cacheReuse)}</b></span>
          <span className="usage-reuse-note">{translate('usage.summary.cacheExcluded')}</span>
        </div>
      </div>
      <span className="usage-cost" title={translate('usage.summary.costNote')}>
        <b>{formatEstimatedUsd(stats.summary.totalCost)}</b>{translate('logs.summary.cost')}
      </span>
    </div>
  );
}

export interface UsagePageProps {
  sub: UsageSub;
  scope?: DataScope;
  /** 范围以外的查询身份，与看板同一串；换设备或账户时不留旧摘要。 */
  queryIdentity?: string;
  onOpenLeadTool?: (kind: 'tool', name: string) => void;
  stats: StatsData | null;
  /** 读取失败：看板换成错误说明，摘要也不留旧数字。 */
  statsFailed?: boolean;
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
export function UsagePage({ sub, stats, scope, queryIdentity, onOpenLeadTool, statsFailed = false, range, customRange, toolbar, overview, requests, sessions, allowances, reports }: UsagePageProps) {
  const label = usageSubLabel(sub);
  // 摘要与下面的看板同时留住旧的一段、同时换成新的：少了它，每换一次时间段整页都要先上移再落回。
  const current = useMemo(() => stats && { stats, range, customRange }, [stats, range, customRange]);
  const { frame, held } = useHeldFrame(current, { identity: `${scope}\u001e${queryIdentity ?? ''}`, failed: statsFailed, range, customRange });
  return (
    <div className="usage-page">
      <h1 id="usage-panel-title" className="usage-page-title">{label}</h1>
      <section id="usage-panel" className="usage-panel" aria-labelledby="usage-panel-title" data-sub={sub}>
        {toolbar}
        {sub === 'overview' && (frame
          ? <Conclusion {...frame} held={held} scope={scope} onOpenLeadTool={onOpenLeadTool} />
          : !statsFailed && <div className="usage-summary" aria-hidden="true" />)}
        {sub === 'overview' && overview}
        {sub === 'requests' && requests}
        {sub === 'sessions' && sessions}
        {sub === 'allowances' && allowances}
        {sub === 'reports' && reports}
      </section>
    </div>
  );
}
