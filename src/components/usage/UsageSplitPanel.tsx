import { useId, useRef } from 'react';
import { Layers, LayoutDashboard, X } from 'lucide-react';
import type { EntityKind, StatsData } from '../../types';
import { useSegmentedIndicator } from '../../hooks/useSegmentedIndicator';
import { formatCacheReuse, formatEstimatedUsd, formatNum, formatSharePercent, formatTokens } from '../../utils/format';
import {
  accountSplitAvailable,
  SPLIT_DIMENSIONS,
  SPLIT_DIMENSION_LABELS,
  SPLIT_METRICS,
  splitUsage,
  type SplitDimension,
  type SplitFocus,
  type SplitMetric,
} from '../../utils/usageSplit';
import { BrandIcon } from '../brand/BrandIcon';
import { Disclosure, DisclosureNote } from '../Disclosure';
import { Meter } from '../Meter';
import { useMovedItems } from '../../hooks/useMovedItems';
import { localized, t, useLang } from '../../i18n';
import { toolDisplayName } from '../../utils/toolDisplayName';

export interface UsageSplitPanelProps {
  stats: StatsData;
  dimension: SplitDimension;
  metric: SplitMetric;
  focus: SplitFocus | null;
  /** 设备维度只在云端汇总、未按设备筛选且不止一台设备时可用（与原设备分布同一规则）。 */
  deviceAvailable: boolean;
  /** 跟随概览的 Token 口径：含缓存时 Token 指标加上缓存读写。 */
  showTotalTokens?: boolean;
  onDimensionChange: (dimension: SplitDimension) => void;
  onMetricChange: (metric: SplitMetric) => void;
  onFocusChange: (focus: SplitFocus | null) => void;
  /** Agent 与模型行旁的「看板」入口，打开原有专属看板。 */
  onOpenEntity?: (kind: EntityKind, id: string) => void;
}

const DIMENSION_LABEL = SPLIT_DIMENSION_LABELS;

const UNAVAILABLE_TITLE: Partial<Record<SplitDimension, string>> = localized({
  device: 'split.unavailable.device',
  account: 'split.unavailable.account',
});

function formatMetric(metric: SplitMetric, value: number | null): string {
  if (value === null) return t('split.na');
  if (metric === 'tokens') return formatTokens(value);
  if (metric === 'requests') return t('split.records', { n: formatNum(value) });
  return formatEstimatedUsd(value);
}

/** 一行怎么称呼：工具走三端共用的显示名（与工具卡、请求表一致），其余维度就是它自己的 id。 */
function splitRowLabel(dimension: SplitDimension, id: string): string {
  return dimension === 'agent' ? toolDisplayName(id) : id;
}

/**
 * 用量拆分（按维度拆分，Split by）：同一份数据按 Agent、模型或设备拆，点一行即「只看这一项」，
 * 切到其他维度时列表随之收窄，热力图也跟着换成这一项的逐日用量（由概览接线）。
 */
export function UsageSplitPanel({
  stats,
  dimension,
  metric,
  focus,
  deviceAvailable,
  showTotalTokens = false,
  onDimensionChange,
  onMetricChange,
  onFocusChange,
  onOpenEntity,
}: UsageSplitPanelProps) {
  useLang();
  const titleId = useId();
  const dimensionRef = useSegmentedIndicator<HTMLDivElement>();
  const metricRef = useSegmentedIndicator<HTMLDivElement>();
  const result = splitUsage(stats, dimension, metric, focus, showTotalTokens);
  const accountAvailable = accountSplitAvailable(stats);
  const shownMetric = result.metrics.includes(metric) ? metric : 'tokens';
  const crossFocus = focus && focus.dimension !== dimension ? focus : null;
  const visibleDimensions = SPLIT_DIMENSIONS.filter(({ id }) => {
    if (id === 'device') return deviceAvailable || dimension === 'device';
    if (id === 'account') return accountAvailable || dimension === 'account';
    return true;
  });
  const unavailableDimensions = SPLIT_DIMENSIONS.filter(({ id }) => {
    if (id === 'device') return !deviceAvailable && dimension !== 'device';
    if (id === 'account') return !accountAvailable && dimension !== 'account';
    return false;
  });
  // 换维度、换指标时行连同它的横条一起滑到新名次，行数变了下面的卡片跟着移。
  const listRef = useRef<HTMLOListElement>(null);
  useMovedItems(listRef, result.rows.map((row) => row.id).join('|'), { follow: true });
  const unavailableDimensionSummary = unavailableDimensions
    .map(({ id }) => UNAVAILABLE_TITLE[id])
    .filter((text): text is string => Boolean(text));

  return (
    <section className="panel usage-split" aria-labelledby={titleId}>
      <div className="usage-split-head">
        <div className="panel-title" id={titleId}>
          <span className="panel-icon tone-primary" aria-hidden="true"><Layers className="h-4 w-4" /></span>
          {t('split.title')}
        </div>
        <div ref={dimensionRef} className="segmented tl-seg" role="group" aria-label={t('split.dimAria')}>
          {visibleDimensions.map(({ id, label }) => {
            const available = id === 'device' ? deviceAvailable : id === 'account' ? accountAvailable : true;
            return (
              <button
                key={id}
                type="button"
                className={dimension === id ? 'active' : ''}
                aria-pressed={dimension === id}
                disabled={!available}
                title={available ? t('split.byDim', { label }) : UNAVAILABLE_TITLE[id]}
                onClick={() => onDimensionChange(id)}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div ref={metricRef} className="segmented tl-seg" role="group" aria-label={t('split.metricAria')}>
          {SPLIT_METRICS.map(({ id, label }) => {
            const available = result.metrics.includes(id);
            return (
              <button
                key={id}
                type="button"
                className={shownMetric === id ? 'active' : ''}
                aria-pressed={shownMetric === id}
                disabled={!available}
                title={available ? t('split.sortBy', { label }) : t('split.crossOnlyTokens')}
                onClick={() => onMetricChange(id)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <Disclosure open={focus !== null}>{() => focus && (
        <div className="usage-split-focus" role="status">
          <span>{t('split.focusOnly', { dim: DIMENSION_LABEL[focus.dimension] })} <b>{splitRowLabel(focus.dimension, focus.id)}</b></span>
          <button type="button" className="usage-btn" onClick={() => onFocusChange(null)}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            {t('split.showAll')}
          </button>
        </div>
      )}</Disclosure>
      <DisclosureNote className="usage-split-note">
        {result.focusIgnored && t('split.stillAll', { reason: crossFocus?.dimension === 'account' || dimension === 'account' ? t('split.noCrossAccount') : t('split.noCrossDevice'), dim: DIMENSION_LABEL[dimension] })}
      </DisclosureNote>
      <DisclosureNote className="usage-split-note">{dimension === 'account' && t('split.accountNote')}</DisclosureNote>
      <DisclosureNote className="usage-split-note">
        {crossFocus && !result.focusIgnored && t('split.crossNote', { id: splitRowLabel(crossFocus.dimension, crossFocus.id), dim: DIMENSION_LABEL[dimension] })}
      </DisclosureNote>
      {unavailableDimensionSummary.length > 0 && (
        <p className="usage-split-note usage-split-availability">
          {unavailableDimensionSummary.join(' · ')}
        </p>
      )}

      {result.rows.length === 0 ? (
        <p className="usage-split-note">{t('split.empty')}</p>
      ) : (
        <ol ref={listRef} className="usage-split-list" aria-label={t('split.listAria', { dim: DIMENSION_LABEL[dimension], metric: SPLIT_METRICS.find((m) => m.id === shownMetric)!.label })}>
          {result.rows.map((row) => {
            const selected = focus?.dimension === dimension && focus.id === row.id;
            const label = splitRowLabel(dimension, row.id);
            const details = [
              // 份额未知时这一项整条不出现（原实现返回空串再被 filter(Boolean) 滤掉）。
              row.share === null ? '' : formatSharePercent(row.share),
              row.cacheHit !== null ? t('split.cacheHit', { pct: formatCacheReuse(row.cacheHit) }) : '',
            ].filter(Boolean).join(' · ');
            return (
              <li key={row.id} className="usage-split-row">
                <button
                  type="button"
                  className="usage-split-pick"
                  aria-pressed={selected}
                  title={selected ? t('split.clickAgain') : t('split.onlyId', { id: label })}
                  onClick={() => onFocusChange(selected ? null : { dimension, id: row.id })}
                >
                  <span className="usage-split-name">
                    {(dimension === 'agent' || dimension === 'model') && <BrandIcon name={row.id} size={15} />}
                    <span>{label}</span>
                  </span>
                  <Meter className="usage-split-bar" percent={(row.share ?? 0) * 100} aria-hidden="true" />
                  <span className="usage-split-value">
                    <b>{formatMetric(shownMetric, row.value)}</b>
                    {details && <small>{details}</small>}
                  </span>
                </button>
                {onOpenEntity && (dimension === 'agent' || dimension === 'model') && (
                  <button
                    type="button"
                    className="usage-btn usage-split-open"
                    aria-label={t('split.openDashboard', { id: label })}
                    title={t('split.openDashboard', { id: label })}
                    onClick={() => onOpenEntity(dimension === 'agent' ? 'tool' : 'model', row.id)}
                  >
                    <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
