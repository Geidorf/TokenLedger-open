import { localized, t } from '../../i18n';
import type { DataScope, RangeKey, StatsData, UsageComparison } from '../../types';
import { comparisonClip } from '../../utils/insightRules';

const COMPARISON_PERIOD_LABELS = localized<UsageComparison['window']['kind']>({
  dayOverDay: 'metrics.vs.yesterday',
  weekOverWeek: 'metrics.vs.lastWeek',
  monthOverMonth: 'metrics.vs.lastMonth',
  periodOverPeriod: 'metrics.vs.previousRange',
});

/** 摘要和统计卡共用同一比较窗口。旧数据缺少窗口时，不从用户当前选中的日期反推基线。 */
export function overviewComparison(
  { comparison, meta }: Pick<StatsData, 'comparison' | 'meta'>,
  range?: RangeKey,
  scope?: DataScope,
) {
  const kind = comparison?.window?.kind;
  const clip = kind && range ? comparisonClip({ comparison, meta }, range) : null;
  const label = (kind && COMPARISON_PERIOD_LABELS[kind]) || t('metrics.vs.previous');
  const previous = comparison?.previous?.summary;
  const previousEmpty = previous?.totalRequests === 0 && previous.totalTokens === 0;
  return {
    clip,
    period: comparison ? label + (clip ? t('metrics.clipSuffix', { note: clip.note }) : '') : '',
    baselineUnverified: previousEmpty && scope === 'cloud',
    changesHidden: !comparison || (previousEmpty && scope === undefined),
  };
}
