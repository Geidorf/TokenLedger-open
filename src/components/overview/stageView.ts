import { toolColorMap, type CustomDateRange, type RangeKey } from '../../types';
import { formatAxisTokens, formatEstimatedUsd, formatNum, formatTokens, localeForLang } from '../../utils/format';
import { userDay } from '../../utils/localDate';
import type { SplitMetric } from '../../utils/usageSplit';
import { getLang, t } from '../../i18n';
import type { StageChartView } from './stageChart';
import type { StageBin, StageModel } from './stageModel';

/** 一项指标怎么写：大数字、读数条和列表处处一样。 */
export function formatStageMetric(metric: SplitMetric, value: number): string {
  if (metric === 'cost') return formatEstimatedUsd(value);
  if (metric === 'tokens') return formatTokens(Math.round(value));
  return t('split.records', { n: formatNum(Math.round(value)) });
}

const axisFormat = (metric: SplitMetric) => (value: number): string => (
  metric === 'cost' ? `$${Number(value.toFixed(2)).toLocaleString('en-US')}`
    : metric === 'tokens' ? formatAxisTokens(value) : formatNum(Math.round(value))
);

const intl = (options: Intl.DateTimeFormatOptions, date: Date) => new Intl.DateTimeFormat(localeForLang(getLang()), options).format(date);

/** 一根柱覆盖的时间。小时桶的第一格是一天的开头，过了零点的几格属于日历上的第二天。 */
function spans(model: StageModel, firstDay: Date): [Date, Date][] {
  const first = Number.parseInt(model.bins[0].key, 10) || 0;
  return model.bins.map(({ key }, index) => {
    if (model.kind === 'hour') {
      const at = (offset: number) => new Date(firstDay.getFullYear(), firstDay.getMonth(), firstDay.getDate(), first + offset);
      return [at(index), at(index + 1)];
    }
    const [year, month, day = 1] = key.split('-').map(Number);
    return [new Date(year, month - 1, day), model.kind === 'day' ? new Date(year, month - 1, day + 1) : new Date(year, month, 1)];
  });
}

export function stageChartView({ model, metric, range, customRange, dayStartHour, now, selection, colors }: {
  model: StageModel;
  metric: SplitMetric;
  range: RangeKey;
  customRange: CustomDateRange | null;
  dayStartHour: number;
  now: Date | null;
  selection: readonly [number, number] | null;
  colors: ReadonlyMap<string, string>;
}): StageChartView {
  const [year, month, day] = (customRange?.start ?? '').split('-').map(Number);
  const firstDay = range === 'custom' && year ? new Date(year, month - 1, day) : userDay(now ?? new Date(), dayStartHour);
  const times = spans(model, firstDay);
  const years = new Set(times.map(([from]) => from.getFullYear())).size > 1;
  return {
    period: `${range}|${customRange?.start ?? ''}|${customRange?.end ?? ''}|${model.kind}`,
    bins: model.bins.map((bin, index) => {
      const [from, to] = times[index];
      return {
        values: bin.values, previous: bin.previous, future: bin.future, from: from.getTime(), to: to.getTime(),
        label: model.kind === 'hour' ? bin.key
          : model.kind === 'day' ? `${from.getMonth() + 1}/${from.getDate()}`
            : intl(years ? { year: '2-digit', month: 'numeric' } : { month: 'short' }, from),
      };
    }),
    ids: model.series.map(({ id }) => id),
    colors: model.series.map(({ id }) => (id === '' ? 'var(--color-primary)' : (colors.get(id.toLowerCase()) ?? toolColorMap([id]).get(id.toLowerCase()) ?? 'var(--color-primary)'))),
    selection,
    now: now?.getTime() ?? null,
    format: axisFormat(metric),
  };
}

/** 一根柱或一段柱叫什么：`08:00–10:00`、`7月15日周二`、`7/1–7/7`、`2026年7月`。 */
export function binsLabel(model: StageModel, view: StageChartView, from: number, to = from): string {
  const [start, end] = [new Date(view.bins[from].from), new Date(view.bins[to].to)];
  if (model.kind === 'hour') {
    const time = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:00`;
    return `${time(start)}–${time(end)}`;
  }
  const last = new Date(view.bins[to].from);
  if (model.kind === 'month') {
    const name = (date: Date) => intl({ year: 'numeric', month: 'short' }, date);
    return from === to ? name(start) : `${name(start)} – ${name(last)}`;
  }
  if (from === to) return intl({ month: 'short', day: 'numeric', weekday: 'short' }, start);
  return `${start.getMonth() + 1}/${start.getDate()}–${last.getMonth() + 1}/${last.getDate()}`;
}

/** 比上一期同一位置多了还是少了；还没过完的那一格不比。 */
export function binChange(bin: StageBin, current: boolean, metric: SplitMetric): string {
  if (!bin.previous || current) return '';
  const change = bin.total - bin.previous;
  return t(change < 0 ? 'usageStage.less' : 'usageStage.more', { amount: formatStageMetric(metric, Math.abs(change)) });
}
