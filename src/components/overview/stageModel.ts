import type { RangeKey, StatsData, ToolStat, TrendPoint } from '../../types';
import { trendBucketKind, type TrendBucketKind } from '../../utils/trendsAggregate';
import { civilDateInZone } from '../../utils/civilDate';
import { validateCustomRange } from '../../utils/contracts/statsQuery';
import { localDateKey } from '../../utils/localDate';
import type { SplitDimension, SplitFocus, SplitMetric } from '../../utils/usageSplit';

/**
 * 概览那张图的数据：一根柱一个时间桶，柱内按 Agent 分段。只读契约已有字段，不推断：
 * - Token：`trends`；
 * - 费用：`trendCosts`（本机），没有时用各 Agent 逐日的 `heatmapCost`，再没有时只画不分 Agent 的合计；
 * - 记录数：逐日的 `heatmapRequests`；按小时和云端只有合计；
 * - 只看某个模型或账号：用它自己的逐日数据。它们没有按小时的记录，单日里就照画全部并说明。
 */
export interface StageSeries {
  /** Agent 的名字；空串是「不分 Agent 的合计」或被选中的那一项。 */
  id: string;
}

export interface StageBin {
  /** 桶键：`HH:00`、`YYYY-MM-DD` 或 `YYYY-MM`。 */
  key: string;
  /** 与 `series` 同序。 */
  values: number[];
  total: number;
  /** 上一期同一位置；没有可比的就是 null。 */
  previous: number | null;
  /** 还没到的时间。 */
  future: boolean;
}

export interface StageModel {
  kind: TrendBucketKind;
  series: StageSeries[];
  bins: StageBin[];
  /** 焦点项没有这种粒度的数据，图上画的仍是全部。 */
  focusIgnored: boolean;
  /** 这一项指标在这份统计里取不到逐桶数据。 */
  unavailable: boolean;
}

/** 长区间按天画会细成一条线：超过这么多天就按月合并。 */
const MAX_DAY_BINS = 92;
/** 账本里混进离谱的日期时，逐日补轴在这里停下（约 50 年）。 */
const MAX_AXIS_DAYS = 18_300;

const finite = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const nextDay = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  return localDateKey(new Date(year, month - 1, day + 1, 12));
};
/** 日 → 所在的月；月桶和小时桶不变。 */
const monthOf = (key: string) => key.slice(0, 7);

/**
 * 本期同期桶，键统一成日期或小时。旧云端的日桶只写第几天（`D01`），按窗口的第一天换成日期；
 * 换不出来的不要，免得当成日期去补轴。
 */
function currentSeries(stats: StatsData) {
  const comparison = stats.comparison;
  if (!comparison) return undefined;
  const { currentStart, timezone } = comparison.window;
  let first: string | null = null;
  const relative = (nth: number): string | null => {
    first ??= civilDateInZone(currentStart, timezone);
    if (!first) return null;
    const [year, month, day] = first.split('-').map(Number);
    return localDateKey(new Date(year, month - 1, day + nth - 1, 12));
  };
  return comparison.current.series.flatMap((point) => {
    const nth = /^D(\d+)$/.exec(point.bucket)?.[1];
    const bucket = nth ? relative(Number(nth)) : point.bucket;
    return bucket ? [{ ...point, bucket }] : [];
  });
}

/** 云端只列有记录的桶：按范围把横轴补全，没有用量的那几天也留着位置。 */
function axis(trends: readonly TrendPoint[], stats: StatsData, range: RangeKey): { kind: TrendBucketKind; keys: string[] } | null {
  const window = stats.comparison?.window;
  const kind = trendBucketKind(trends[0]?.date) ?? (window?.bucket ?? null);
  if (!kind) return null;
  const keys = trends.map((point) => point.date).filter((key) => trendBucketKind(key) === kind);
  if (kind === 'hour') {
    // 一天从几点开始，图就从几点画起。
    const first = Number.parseInt(stats.comparison?.current.series[0]?.bucket ?? '0', 10) || 0;
    return { kind, keys: Array.from({ length: 24 }, (_, hour) => `${String((first + hour) % 24).padStart(2, '0')}:00`) };
  }
  if (kind === 'month') {
    const year = keys[0]?.slice(0, 4);
    if (!year || !/^\d{4}$/.test(year)) return { kind, keys };
    return { kind, keys: Array.from({ length: 12 }, (_, month) => `${year}-${String(month + 1).padStart(2, '0')}`) };
  }
  const series = currentSeries(stats)?.map((point) => point.bucket) ?? [];
  const known = [...new Set([...keys, ...series])].sort();
  if (!known.length) return { kind, keys: [] };
  let last = known[known.length - 1];
  if (range === 'month') last = localDateKey(new Date(Number(known[0].slice(0, 4)), Number(known[0].slice(5, 7)), 0, 12));
  const filled: string[] = [];
  for (let key = known[0]; key <= last && filled.length < MAX_AXIS_DAYS; key = nextDay(key)) filled.push(key);
  while (range === 'week' && filled.length < 7) filled.push(nextDay(filled[filled.length - 1]));
  return { kind, keys: filled };
}

/** 历史年桶只写月份（`5月`、`5M`），年份取「现在」那一年；不知道是哪一年就不要，不猜。 */
function withFullMonths(stats: StatsData, now: Date | null): StatsData {
  const fix = (points: TrendPoint[] | undefined) => {
    if (!points?.some((point) => /^\d{1,2}(?:月|M)$/.test(point.date))) return points;
    return points.flatMap((point) => {
      const month = /^(\d{1,2})(?:月|M)$/.exec(point.date)?.[1];
      if (!month) return [point];
      return now ? [{ ...point, date: `${now.getFullYear()}-${month.padStart(2, '0')}` }] : [];
    });
  };
  return { ...stats, trends: fix(stats.trends) ?? [], trendCosts: fix(stats.trendCosts) };
}

type Buckets = Map<string, Map<string, number>>;

function add(buckets: Buckets, key: string, id: string, value: unknown) {
  const amount = finite(value);
  if (!amount) return;
  const bucket = buckets.get(key) ?? new Map<string, number>();
  bucket.set(id, (bucket.get(id) ?? 0) + amount);
  buckets.set(key, bucket);
}

const fromPoints = (points: readonly TrendPoint[]): Buckets => {
  const buckets: Buckets = new Map();
  for (const point of points) {
    for (const [id, value] of Object.entries(point)) if (id !== 'date' && !id.startsWith('__')) add(buckets, point.date, id, value);
  }
  return buckets;
};

type Daily = Pick<ToolStat, 'heatmap' | 'heatmapRequests' | 'heatmapCost'>;
const dailyOf = (source: Daily | undefined, metric: SplitMetric) => (
  metric === 'tokens' ? source?.heatmap : metric === 'cost' ? source?.heatmapCost : source?.heatmapRequests
);

const fromDaily = (sources: readonly [string, Record<string, number>][], byMonth: boolean): Buckets => {
  const buckets: Buckets = new Map();
  for (const [id, days] of sources) for (const [day, value] of Object.entries(days)) add(buckets, byMonth ? monthOf(day) : day, id, value);
  return buckets;
};

function readBuckets(stats: StatsData, metric: SplitMetric, focus: SplitFocus | null, kind: TrendBucketKind): { buckets: Buckets | null; focusIgnored: boolean } {
  const entity: Daily | undefined = focus?.dimension === 'model' ? stats.models?.[focus.id]
    : focus?.dimension === 'account' ? stats.providers?.[focus.id] : undefined;
  if (focus && focus.dimension !== 'agent') {
    const days = kind === 'hour' ? undefined : dailyOf(entity, metric);
    if (days) return { buckets: fromDaily([['', days]], kind === 'month'), focusIgnored: false };
  }
  const agent = focus?.dimension === 'agent' ? focus.id : null;
  const focusIgnored = focus !== null && agent === null;
  const only = (buckets: Buckets): Buckets => (agent === null ? buckets
    : new Map([...buckets].map(([key, bucket]) => [key, new Map([...bucket].filter(([id]) => id === agent))])));
  if (metric === 'tokens') return { buckets: only(fromPoints(stats.trends ?? [])), focusIgnored };
  if (metric === 'cost' && stats.trendCosts) return { buckets: only(fromPoints(stats.trendCosts)), focusIgnored };
  if (kind !== 'hour') {
    const tools = Object.values(stats.tools ?? {}).filter((tool) => agent === null || tool.name === agent);
    const daily = tools.map((tool) => [tool.name, dailyOf(tool, metric)] as const);
    if (daily.length && daily.every((entry): entry is [string, Record<string, number>] => entry[1] !== undefined)) {
      return { buckets: fromDaily(daily, kind === 'month'), focusIgnored };
    }
  }
  // 云端每个趋势桶带合计记录数（契约 §2.1 的 `__requests`），不分 Agent。
  const counted = metric === 'requests' ? stats.trends ?? [] : [];
  if (counted.length && counted.every((point) => typeof point.__requests === 'number')) {
    const buckets: Buckets = new Map();
    for (const point of counted) add(buckets, point.date, '', point.__requests);
    return { buckets, focusIgnored: focusIgnored || agent !== null };
  }
  const series = currentSeries(stats);
  // 同期比较会截到两期都有的那一天（3 月 31 日只到 28 日）：之后还有记录，就不能把缺的那几天当零。
  const through = kind === 'day' ? series?.reduce((last, point) => (point.bucket > last ? point.bucket : last), '') : undefined;
  const short = through !== undefined && (stats.trends ?? []).some((point) => trendBucketKind(point.date) === 'day' && point.date > through);
  if (!series || short) return { buckets: null, focusIgnored: focusIgnored || agent !== null };
  const buckets: Buckets = new Map();
  for (const point of series) add(buckets, point.bucket, '', point[metric]);
  return { buckets, focusIgnored: focusIgnored || agent !== null };
}

/**
 * `order` 是全页统一的 Agent 次序，柱内从下往上按它叠。`now` 给出所选范围里的「现在」（本地时间），
 * 已经过去的范围传 null。
 */
export function buildStage(
  raw: StatsData,
  { range, metric, focus, order, now }: { range: RangeKey; metric: SplitMetric; focus: SplitFocus | null; order: readonly string[]; now: Date | null },
): StageModel | null {
  const stats = withFullMonths(raw, now);
  const scale = axis(stats.trends ?? [], stats, range);
  if (!scale || scale.keys.length === 0) return null;
  const { kind } = scale;
  const { buckets, focusIgnored } = readBuckets(stats, metric, focus, kind);
  const present = new Set([...(buckets ?? new Map<string, Map<string, number>>()).values()].flatMap((bucket) => [...bucket.keys()]));
  const ids = [...order.filter((id) => present.has(id)), ...[...present].filter((id) => !order.includes(id)).sort()];
  const merged = kind === 'day' && scale.keys.length > MAX_DAY_BINS;
  const keys = merged ? [...new Set(scale.keys.map(monthOf))] : scale.keys;
  const shownKind: TrendBucketKind = merged ? 'month' : kind;
  const nowKey = !now ? null
    : shownKind === 'hour' ? `${String(now.getHours()).padStart(2, '0')}:00`
      : shownKind === 'day' ? localDateKey(now) : monthOf(localDateKey(now));
  const nowAt = nowKey === null ? -1 : keys.indexOf(nowKey);
  const before = !focus && !merged && kind !== 'month' ? stats.comparison?.previous?.series ?? null : null;
  const baseline = Boolean(before?.some((point) => point.requests > 0 || point.tokens > 0));
  const at = new Map(keys.map((key, index) => [key, index]));
  const bins: StageBin[] = keys.map((key, index) => ({
    key,
    values: ids.map(() => 0),
    total: 0,
    previous: baseline && before?.[index] ? finite(before[index][metric]) : null,
    future: nowAt >= 0 && index > nowAt,
  }));
  for (const [key, bucket] of buckets ?? []) {
    const bin = bins[at.get(merged ? monthOf(key) : key) ?? -1];
    if (!bin) continue;
    for (const [id, value] of bucket) {
      bin.values[ids.indexOf(id)] += value;
      bin.total += value;
    }
  }
  return { kind: shownKind, series: ids.map((id) => ({ id })), bins, focusIgnored, unavailable: buckets === null };
}

/** 选中的那几根柱加起来。 */
export function selectionTotal(model: StageModel, [from, to]: readonly [number, number]): number {
  return model.bins.slice(from, to + 1).reduce((sum, bin) => sum + bin.total, 0);
}

/**
 * 只看图上选中的一段时，「花在哪」的每一行。Agent 直接取柱内的分段；模型与账号有逐日数据就按天加，
 * 没有（按小时、设备）返回 null，由调用方说明这一列仍是整段。
 */
export function selectionRows(
  stats: StatsData,
  model: StageModel,
  selection: readonly [number, number],
  dimension: SplitDimension,
  metric: SplitMetric,
): { id: string; value: number }[] | null {
  const bins = model.bins.slice(selection[0], selection[1] + 1);
  if (dimension === 'agent') {
    if (model.focusIgnored || model.series.some(({ id }) => id === '')) return null;
    return model.series.map(({ id }, index) => ({ id, value: bins.reduce((sum, bin) => sum + bin.values[index], 0) })).filter((row) => row.value > 0);
  }
  if (model.kind === 'hour' || dimension === 'device') return null;
  const sources: [string, Record<string, number> | undefined][] = Object.values(dimension === 'model' ? stats.models ?? {} : stats.providers ?? {})
    .map((entry) => [entry.name, dailyOf(entry, metric)]);
  if (!sources.length || sources.some(([, days]) => days === undefined)) return null;
  const keys = new Set(bins.map((bin) => bin.key));
  const keyOf = model.kind === 'month' ? monthOf : (day: string) => day;
  return sources
    .map(([id, days]) => ({ id, value: Object.entries(days ?? {}).reduce((sum, [day, value]) => sum + (keys.has(keyOf(day)) ? finite(value) : 0), 0) }))
    .filter((row) => row.value > 0);
}

/** 点一根柱放大到哪一段；小时不再细分，超过自定义区间上限的放大不了。 */
export function zoomBounds(model: StageModel, [from, to]: readonly [number, number], today: string): { start: string; end: string } | null {
  if (model.kind === 'hour') return null;
  const [first, last] = [model.bins[from]?.key, model.bins[to]?.key];
  if (!first || !last) return null;
  const end = model.kind === 'month' ? localDateKey(new Date(Number(last.slice(0, 4)), Number(last.slice(5, 7)), 0, 12)) : last;
  const start = model.kind === 'month' ? `${first}-01` : first;
  const until = model.kind === 'day' && end > today ? today : end;
  return validateCustomRange({ start, end: until, todayIso: today }).ok ? { start, end: until } : null;
}
