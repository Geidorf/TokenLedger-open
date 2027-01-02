import { lazy, Suspense, useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createLocalStore } from '../../utils/localStore';
import { scrollToElement } from '../../utils/scrollToElement';
import { useUsageAnomalies } from '../../hooks/useUsageAnomalies';
import { t, useLang } from '../../i18n';
import { Disclosure, DisclosureChevron } from '../Disclosure';
import { AverageContextPanel } from '../usage/AverageContextPanel';
import { CacheFlowPanel } from '../CacheFlowPanel';
import { CostEfficiencyQuadrantPanel } from '../CostEfficiencyQuadrantPanel';
import { HeatmapSection, type HeatmapSectionProps } from '../HeatmapSection';
import { MetricsGrid } from '../MetricsGrid';
import { ModelCostDistributionPanel } from '../ModelCostDistributionPanel';
import { TokenModeToggle } from '../RangeControls';
import { TemporalInsightsSection } from '../TemporalInsightsSection';
import { TrendPanel } from '../TrendPanel';
import { UsageAnomalyPanel } from '../UsageAnomalyPanel';
import { deriveInsightTimeContext } from '../../utils/insightRules';
import type { FocusTrendTrack } from '../../types/trendFocus';
import type { ModelStat, RangeKey, StatsData, ToolStat } from '../../types';

// 预算卡片读设置页的预算文案，展开时才加载那部分代码。
const BudgetOverviewCard = lazy(() => import('../dashboard/BudgetOverviewCard').then((module) => ({ default: module.BudgetOverviewCard })));

const openStore = createLocalStore<boolean>({
  key: 'tokenledger.overview.more',
  parse: (raw) => (raw === 'true' || raw === 'false' ? raw === 'true' : null),
  fallback: () => false,
});

/** 「更多分析」开着还是收着，记在这台电脑上。 */
export function useMoreAnalysis(): [boolean, (open: boolean) => void] {
  return [useSyncExternalStore(openStore.subscribe, openStore.getSnapshot), openStore.set];
}

const ANOMALY_ID = 'overview-anomaly';

/** 有异常才出现的一行；点开就展开「更多分析」并到那张卡。展开时那张卡自己在，这里不再说一遍。 */
export function AnomalyNotice({ enabled, onOpen }: { enabled: boolean; onOpen: () => void }) {
  const { report } = useUsageAnomalies(enabled);
  const count = report?.findings.length ?? 0;
  return (
    <Disclosure open={enabled && count > 0}>
      {() => (
        <div className="overview-notice" role="status">
          <span>{t('overview.anomalyNotice', { count })}</span>
          <button
            type="button"
            className="ghost-inline"
            onClick={() => {
              onOpen();
              // 展开后才有那张卡。
              window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
                const card = document.getElementById(ANOMALY_ID);
                scrollToElement(card);
                card?.focus({ preventScroll: true });
              }));
            }}
          >
            {t('overview.anomalyOpen')}
          </button>
        </div>
      )}
    </Disclosure>
  );
}

interface MoreAnalysisProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stats: StatsData;
  activeTools: ToolStat[];
  allModels: ModelStat[];
  toolColors: Map<string, string>;
  range: RangeKey;
  scope: 'local' | 'cloud';
  /** 换时间段的途中：旧数据退后。 */
  held: boolean;
  unsyncedRecords: number | null;
  showTotalTokens: boolean;
  onToggleTokenMode: () => void;
  /** 这些数字从哪来、算到什么时候。 */
  source: ReactNode;
  onModelClick?: (model: ModelStat) => void;
  onSelectDate?: (date: string, entity?: { tools: string[]; models: string[]; providers?: string[] }, byDayStart?: boolean) => void;
  dayStartHour?: number;
  onOpenBudgetSettings?: () => void;
  /** 只在看得到整年的范围里有。 */
  heatmap: Omit<HeatmapSectionProps, 'timeContext'> | null;
}

/** 每天不一定要看的都在这里，默认收着；开合记住。 */
export function MoreAnalysis({
  open, onOpenChange, stats, activeTools, allModels, toolColors, range, scope, held, unsyncedRecords,
  showTotalTokens, onToggleTokenMode, source, onModelClick, onSelectDate, dayStartHour, onOpenBudgetSettings, heatmap,
}: MoreAnalysisProps) {
  useLang();
  const id = useId();
  const focusTrend = useRef<FocusTrendTrack>(null);
  const openTrend: FocusTrendTrack = (track) => focusTrend.current?.(track);
  const timeContext = deriveInsightTimeContext(stats, range, scope);
  const card = (key: string, content: ReactNode, rangeFree = false) => (
    <div className="overview-card tl-held" data-card={key} data-held={(held && !rangeFree) || undefined}>{content}</div>
  );
  return (
    <section className="overview-more" aria-label={t('overview.more')}>
      <button type="button" className="overview-more-toggle" aria-expanded={open} aria-controls={id} onClick={() => onOpenChange(!open)}>
        <DisclosureChevron open={open} />
        <span>{t('overview.more')}</span>
        <small>{t('overview.moreHint')}</small>
      </button>
      <Disclosure id={id} open={open}>
        {() => (
          <div className="overview-more-body">
            <div className="overview-more-bar">
              {source}
              <TokenModeToggle showTotalTokens={showTotalTokens} onToggleTokenMode={onToggleTokenMode} cachedTokens={stats.summary.cachedTokens} />
            </div>
            {card('metrics', <MetricsGrid summary={stats.summary} showTotalTokens={showTotalTokens} comparison={stats.comparison} meta={stats.meta} range={range} scope={scope} onOpenTrend={openTrend} />)}
            {card('trend', <TrendPanel trends={stats.trends} activeTools={activeTools} comparison={stats.comparison} range={range} scope={scope}
              overviewStats={stats} pendingUploads={unsyncedRecords} focusTrackRef={focusTrend} />)}
            {/* 异常只读本机账本，云端口径没有对应数据。 */}
            {scope === 'local' && <div id={ANOMALY_ID} tabIndex={-1} className="overview-card" data-card="anomaly"><UsageAnomalyPanel onSelectDate={onSelectDate} dayStartHour={dayStartHour} /></div>}
            {/* 代码块到之前先占住卡片的位置，下面的卡片不会先占过来再让开。 */}
            {card('budget', <Suspense fallback={<section className="panel budget-overview-card" aria-busy="true" />}><BudgetOverviewCard scope={scope} onOpenSettings={onOpenBudgetSettings} /></Suspense>, true)}
            {card('insights', <section className="dashboard-preference-module" aria-labelledby="dashboard-insights-title">
              <h2 id="dashboard-insights-title" className="insight-group-title">{t('dashboard.insights.title')}</h2>
              <CacheFlowPanel summary={stats.summary} />
              <ModelCostDistributionPanel models={allModels} totalCost={stats.summary.totalCost} onModelClick={onModelClick} />
              {allModels.length > 1 && <CostEfficiencyQuadrantPanel models={allModels} onModelClick={onModelClick} toolColors={toolColors} />}
            </section>)}
            {(stats.contextComposition?.requests ?? 0) > 0 && card('context', <AverageContextPanel totals={stats.contextComposition} />)}
            {card('temporal', <TemporalInsightsSection trends={stats.trends} context={timeContext} comparison={stats.comparison ?? null} onSelectDate={onSelectDate} />)}
            {heatmap && card('heatmap', <HeatmapSection {...heatmap} timeContext={timeContext} />)}
          </div>
        )}
      </Disclosure>
    </section>
  );
}
