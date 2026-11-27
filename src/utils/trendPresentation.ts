// 趋势面板的展示语义：口径标签、桶/星期文案、预测叠加层与「为什么这次没有预测」的判据。
//
// 这些函数原先住在 `src/components/TrendPanel.tsx`（1,400 余行，含图表渲染）。它们不碰
// React、不读 DOM，只依赖契约类型、文案与 `utils/forecast` 的统计结果；`reportExport` 的
// 测试此前需要 `import { isCloudComparisonBaselineUnverified } from '../components/TrendPanel'`
// ——一个纯判据却要拉进整个图表组件。归到 `utils/` 之后：判据与统计口径同层，组件只负责画。
//
// 依赖方向：`utils` 不得依赖 `components`（架构门禁会拦）。

import type { DataScope, RangeKey, StatsData, UsageComparison } from '../types';
import { formatNum } from './format';
import { comparisonClip, LOCAL_ALL_OBSERVATION_DAYS } from './insightRules';
import { getLang, t } from '../i18n';
import {
  describePeriodForecast,
  forecastFromStats,
  formatTokenTriple,
  formatUsdTriple,
  type ForecastMetricKey,
  type FormattedTriple,
  type MetricForecast,
  type PeriodForecast,
} from './forecast';

export type TrackViewMode = 'tokens' | 'cost' | 'dual';
/** 日桶对比的呈现方式：逐日走势或累计走势（T10.154 §4.4 把“累积燃烧”改名为“累计走势”）。 */
export type TrendViewMode = 'daily' | 'cumulative';

export function trendPresentationLabels(
  track: TrackViewMode,
  viewMode: TrendViewMode,
  bucket: UsageComparison['window']['bucket'] | null,
): { metric: string; shape: string } {
  const metric = track === 'tokens'
    ? t('trend.seriesTokens')
    : track === 'cost'
      ? t('trend.metric.costUsd')
      : t('trend.metric.dual');
  if (bucket === 'hour') return { metric, shape: t('trend.shape.hourly') };
  if (bucket === 'day') return { metric, shape: viewMode === 'cumulative' ? t('trend.shape.cumulative') : t('trend.shape.daily') };
  return { metric, shape: t('trend.shape.range') };
}

const WEEKDAY_KEYS = ['trend.weekday.0', 'trend.weekday.1', 'trend.weekday.2', 'trend.weekday.3', 'trend.weekday.4', 'trend.weekday.5', 'trend.weekday.6'] as const;

export function isCloudComparisonBaselineUnverified(
  scope: DataScope,
  comparison?: UsageComparison | null,
): boolean {
  return scope === 'cloud'
    && !!comparison
    && comparison.previous.summary.totalRequests === 0
    && comparison.previous.summary.totalTokens === 0;
}

/**
 * 图上逐日预测点的格式，按 T10.153 规格 §5.1“数值格式”：点值与上下限同单位、同精度。
 *
 * 两条分支都不在这里实现：金额走 `forecast.ts` 的 `formatUsdTriple`，Token 走同一文件的
 * `formatTokenTriple`。本函数只加图上特有的那条规则——点值写成 `<$0.01` 时不再加 ≈
 *（已经是「小于」的写法，再叠一次会变成双重模糊），其余情况加 ≈ 表示逐日预测本身是估算。
 */
export function formatForecastTriple(
  metric: ForecastMetricKey,
  point: number,
  low: number,
  high: number,
): FormattedTriple {
  if (metric !== 'cost') return formatTokenTriple(point, low, high);
  const { point: pointText, low: lowText, high: highText } = formatUsdTriple(point, low, high);
  return { point: pointText.startsWith('<') ? pointText : `≈${pointText}`, low: lowText, high: highText };
}

export function formatBucketLabel(value: string): string {
  if (/^\d{2}:00$/.test(value)) return value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(5);
  if (/^\d{4}-\d{2}$/.test(value)) {
    const month = Number(value.slice(5, 7));
    return getLang() === 'en'
      ? new Intl.DateTimeFormat('en-US', { month: 'short' }).format(new Date(2000, month - 1, 1))
      : t('trend.monthLabel', { month });
  }
  return value;
}

export function getWeekdayName(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const d = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return '';
  const key = WEEKDAY_KEYS[d.getDay()];
  return key ? t(key) : '';
}

/**
 * 总览趋势卡在“全部”范围的观察窗说明（T10.159，审计 Q5）：本机只预置最近 31 个日桶，
 * 云端逐日画全部历史。专属看板的趋势来自实体热力，不适用这句话，因此只由总览传入。
 */
export function overviewTrendWindowNote(range: RangeKey, scope: DataScope): string | undefined {
  if (range !== 'all') return undefined;
  if (scope === 'local') {
    return t('trend.windowNote.local', { days: LOCAL_ALL_OBSERVATION_DAYS });
  }
  return t('trend.windowNote.cloud');
}

/** 规则层不给数字、但界面仍需说明原因的状态（GLB-11：说明原因而不给数字）。 */
export interface ForecastNotice {
  title: string;
  method: string;
  detail: string;
}

export interface TrendForecast {
  forecast: PeriodForecast | null;
  notice: ForecastNotice | null;
}

export function civilMonthDay(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return t('forecast.monthDay', { month, day });
}

/** 云端来源只在明确读到 0 条待上传记录时才算完整；未知（null）与 > 0 都不完整。本机作用域不看上传状态。 */
function cloudSourceIncomplete(scope: DataScope, pendingUploads: number | null): boolean {
  return scope === 'cloud' && pendingUploads !== 0;
}

function sourceIncompleteNotice(title: string, pendingUploads: number | null): ForecastNotice {
  if (typeof pendingUploads === 'number' && Number.isFinite(pendingUploads) && pendingUploads > 0) {
    return {
      title,
      method: t('trend.pending', { n: formatNum(pendingUploads) }),
      detail: t('trend.pending.detail'),
    };
  }
  return {
    title,
    method: t('trend.pendingUnknown'),
    detail: t('trend.pendingUnknown.detail'),
  };
}

function clippedNotice(title: string, range: RangeKey, through: string | undefined): ForecastNotice {
  const day = through ? civilMonthDay(through) : t('trend.lastDayOfLastMonth');
  const month = range === 'month';
  return {
    title,
    method: t(month ? 'trend.clipped.month' : 'trend.clipped.period', { day }),
    detail: t(month ? 'trend.clipped.month.detail' : 'trend.clipped.period.detail', { day }),
  };
}

/**
 * 趋势卡的周期末预测（T10.153 规则层，T10.159 接入）。“今天”、月末截短、区间结束与来源完整性都由
 * 规则层判定；界面只在规则层不给文案、但用户需要知道为什么没有数字时补一行不带数字的原因
 * （GLB-11），绝不显示成 0。先后次序：缓存快照、月末截短、云端来源不完整。
 * - 缓存快照（`meta.stale`）的生成日可能已经过去，与额度速度“不从历史快照外推”同一原则；
 * - 月末同期截短（`comparison-clipped`）时本期序列不含今天；
 * - 云端来源不完整（P2-1）：待上传记录数必须明确给出，未知与 > 0 都不预测。
 */
export function trendForecast(
  stats: StatsData,
  range: RangeKey,
  scope: DataScope,
  pendingUploads: number | null,
): TrendForecast {
  const none: TrendForecast = { forecast: null, notice: null };
  if (range !== 'month' && range !== 'week' && range !== 'custom') return none;
  const comparison = stats.comparison;
  if (!comparison || comparison.window.bucket !== 'day') return none;
  const sourceIncomplete = cloudSourceIncomplete(scope, pendingUploads);
  const forecast = scope === 'cloud'
    ? forecastFromStats(stats, range, { scope: 'cloud', sourceIncomplete })
    : forecastFromStats(stats, range, { scope: 'local' });
  // 来源不完整时规则层直接返回 source-incomplete，不再判断周期。按“来源完整”再求一次，只取周期状态
  // 与标题（区间是否已结束、月末是否截短），它的数字一律不显示。
  const shape = sourceIncomplete
    ? forecastFromStats(stats, range, { scope: 'cloud', sourceIncomplete: false })
    : forecast;
  const clipped = shape.status === 'unavailable' && shape.reason === 'comparison-clipped';
  const title = describePeriodForecast(shape, 'tokens')?.title
    ?? (clipped ? t(range === 'month' ? 'forecast.title.month' : 'forecast.tag') : null);
  // 周期已结束、范围不支持或结构不可用（月末截短除外）：本来就不预测，也不需要说明。
  if (title === null) return none;
  if (stats.meta?.stale) {
    return {
      forecast: null,
      notice: {
        title,
        method: t('trend.stale'),
        detail: t('trend.stale.detail'),
      },
    };
  }
  if (clipped) {
    const through = comparisonClip(stats, range)?.date
      ?? comparison.current.series[comparison.current.series.length - 1]?.bucket;
    return { forecast: null, notice: clippedNotice(title, range, through) };
  }
  if (sourceIncomplete) return { forecast: null, notice: sourceIncompleteNotice(title, pendingUploads) };
  return { forecast, notice: null };
}

/** 累计走势上的预测叠加层：与延长后的 x 轴等长，预测段之外为 null。 */
export interface ForecastOverlay {
  /** 本期最后一个桶之后追加到 x 轴的未来日期。 */
  futureDates: string[];
  /** 轨迹第一天（进行中的今天）在 x 轴上的下标；前一格是“截至昨天的累计”，预测线从那里起。 */
  startIndex: number;
  centre: Array<number | null>;
  low: Array<number | null>;
  /** 上限 − 下限，叠在下限之上画色带。 */
  band: Array<number | null>;
  points: MetricForecast['trajectory'];
}

/**
 * 把规则层的累计轨迹对齐到本期日桶（T10.153 §10 第 2 条）。轨迹必须从本期最后一个桶（进行中的
 * 今天）开始，且前面至少有一个已完成日；对不上就不画，绝不错位。
 */
export function buildForecastOverlay(
  metric: MetricForecast | null | undefined,
  buckets: readonly string[],
): ForecastOverlay | null {
  if (!metric || (metric.status !== 'ok' && metric.status !== 'partial')) return null;
  const pivot = metric.completedTotal;
  const points = metric.trajectory;
  if (pivot === null || points.length === 0 || buckets.length < 2) return null;
  const startIndex = buckets.length - 1;
  if (points[0].date !== buckets[startIndex]) return null;
  const futureDates = points.slice(1).map((point) => point.date);
  const length = buckets.length + futureDates.length;
  const centre = Array<number | null>(length).fill(null);
  const low = Array<number | null>(length).fill(null);
  const band = Array<number | null>(length).fill(null);
  centre[startIndex - 1] = pivot;
  low[startIndex - 1] = pivot;
  band[startIndex - 1] = 0;
  points.forEach((point, offset) => {
    const index = startIndex + offset;
    centre[index] = point.point;
    low[index] = point.low;
    band[index] = Math.max(0, point.high - point.low);
  });
  return { futureDates, startIndex, centre, low, band, points };
}
