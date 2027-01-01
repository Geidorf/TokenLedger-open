import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import type { CustomDateRange, DataScope, RangeKey, StatsData } from '../../types';
import { summaryEffectiveTokens } from '../../types';
import { useSegmentedIndicator } from '../../hooks/useSegmentedIndicator';
import { provenCacheReuse } from '../../utils/cacheDisplay';
import { formatCacheReuse, formatSharePercent, formatSignedPercent } from '../../utils/format';
import { MAX_CUSTOM_RANGE_DAYS } from '../../utils/contracts/statsQuery';
import { localDateKey } from '../../utils/localDate';
import { rangeControlLabel } from '../../utils/rangeDisplay';
import { toolDisplayName } from '../../utils/toolDisplayName';
import { SPLIT_METRICS, splitUsage, type SplitFocus, type SplitMetric } from '../../utils/usageSplit';
import { t, useLang } from '../../i18n';
import { AnimatedNumber } from '../AnimatedNumber';
import { BrandIcon } from '../brand/BrandIcon';
import { CostHelpButton } from '../CostHelpButton';
import { DisclosureNote } from '../Disclosure';
import { overviewComparison } from '../dashboard/overviewComparison';
import { StageChart } from './stageChart';
import { selectionTotal, zoomBounds, type StageModel } from './stageModel';
import { binChange, binsLabel, formatStageMetric, stageChartView } from './stageView';

export type StageSelection = readonly [number, number];

export interface StageRange {
  range: RangeKey;
  bounds: CustomDateRange | null;
}

export interface OverviewStageProps {
  stats: StatsData;
  model: StageModel | null;
  scope: DataScope;
  range: RangeKey;
  customRange: CustomDateRange | null;
  dayStartHour: number;
  /** 这份数据读到的时刻；不在所选范围里就是 null。 */
  now: Date | null;
  metric: SplitMetric;
  onMetricChange: (metric: SplitMetric) => void;
  focus: SplitFocus | null;
  onFocusChange: (focus: SplitFocus | null) => void;
  selection: StageSelection | null;
  onSelectionChange: (selection: StageSelection | null) => void;
  colors: ReadonlyMap<string, string>;
  /** 鼠标停在「花在哪」的某个 Agent 上时，图里只亮它。 */
  lit: string | null;
  /** 下面的列表没在按 Agent 列时，图例写在图下面。 */
  legend: boolean;
  /** 放大到一根柱：换成那一段时间。 */
  onZoom: (target: StageRange) => void;
  /** 从哪一段放大进来的；有它才有返回。 */
  zoomedFrom: StageRange | null;
  onZoomOut: () => void;
  /** 正在换时间段时的说明，和它说的那个数字放在一起。 */
  status?: ReactNode;
  /** 触控板左右滑：往前或往后一段。 */
  onStep: (direction: -1 | 1) => void;
}

const DRAG_START = 5;
/** 费用在最前：打开概览多半是来看花了多少。 */
const METRICS = [...SPLIT_METRICS].sort((a, b) => Number(b.id === 'cost') - Number(a.id === 'cost'));
const metricOf = (stats: StatsData, metric: SplitMetric) => (
  metric === 'cost' ? stats.summary.totalCost : metric === 'tokens' ? summaryEffectiveTokens(stats.summary) : stats.summary.totalRequests
);

/** 大数字后面那句话：比上一期多了还是少了。没有可比的就不说。 */
function comparisonText(stats: StatsData, metric: SplitMetric, range: RangeKey, scope: DataScope): string | null {
  const { period, changesHidden, baselineUnverified } = overviewComparison(stats, range, scope);
  const delta = stats.comparison?.delta[metric];
  if (changesHidden || !delta) return null;
  const change = baselineUnverified ? t('trend.baselineMissing')
    : delta.direction === 'new' ? t('metrics.new')
      : delta.direction === 'flat' || (delta.percent !== null && Math.abs(delta.percent) < 0.05) ? t('metrics.flat')
        : delta.percent !== null && Number.isFinite(delta.percent) ? formatSignedPercent(delta.percent) : null;
  return change && `${period} ${change}`;
}

/** 概览的主角：一个数字、一句比较、一张图。图能拖、能点、能放大，下面的列表跟着它走。 */
export function OverviewStage(props: OverviewStageProps) {
  const {
    stats, model, scope, range, customRange, dayStartHour, now, metric, onMetricChange, focus, onFocusChange,
    selection, onSelectionChange, colors, lit, legend, onZoom, zoomedFrom, onZoomOut, onStep, status,
  } = props;
  const lang = useLang();
  const hintId = useId();
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const chart = useRef<StageChart | null>(null);
  const metricRef = useSegmentedIndicator<HTMLDivElement>();
  const [reading, setReading] = useState<number | null>(null);
  const drag = useRef<{ x: number; part: 'new' | 'start' | 'end' | 'whole'; moved: boolean; from: number; to: number; touch: boolean } | null>(null);

  const view = model && stageChartView({ model, metric, range, customRange, dayStartHour, now, selection, colors });
  // 这项指标没有逐段数据时，空桶不是零：不给读数，也不能选。
  const reach = model && !model.unavailable ? model.bins.filter((bin) => !bin.future).length : 0;
  const signature = view && JSON.stringify([view.period, view.bins, view.ids, view.colors, selection, view.now, metric, lang]);

  useEffect(() => {
    if (!plot.current) return undefined;
    const current = new StageChart(plot.current);
    chart.current = current;
    return () => {
      current.destroy();
      chart.current = null;
    };
  }, []);
  // 只有画面内容变了才重画；父组件为别的事重渲染时，正在走的动画不受打扰。
  useEffect(() => {
    if (view) chart.current?.render(view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  useEffect(() => { setReading(null); }, [view?.period]);
  useEffect(() => { chart.current?.light(lit); }, [lit, signature]);

  const shown = selection || reading === null || !model || reading >= reach ? null : reading;
  useEffect(() => { chart.current?.hover(shown); }, [shown]);
  const wasShown = useRef(false);
  useLayoutEffect(() => {
    const element = tip.current;
    const width = plot.current?.clientWidth ?? 0;
    if (!element) return;
    if (shown !== null && chart.current) {
      const half = element.offsetWidth / 2;
      const x = Math.max(0, Math.min(width - half * 2, chart.current.x(shown + 0.5) - half));
      // 第一次出现就在它该在的地方，之后才跟着滑。
      if (!wasShown.current) element.style.transition = 'opacity var(--motion-hover) var(--ease-out-quart)';
      element.style.transform = `translate3d(${x}px, 0, 0)`;
      if (!wasShown.current) {
        element.getBoundingClientRect();
        element.style.transition = '';
      }
    }
    wasShown.current = shown !== null;
  });

  const zoomTarget = (from: number, to: number) => model && zoomBounds(model, [from, to], localDateKey(now ?? new Date()));
  const zoom = (from: number, to = from) => {
    if (!model) return;
    const bounds = zoomTarget(from, to);
    if (bounds) onZoom({ range: 'custom', bounds });
    else if (model.kind === 'hour') select([from, to]);
  };
  const select = (next: StageSelection | null) => {
    // 焦点项在图上画不出来时，选出来的就是全部；把焦点去掉，免得数字和名字对不上。
    if (next && focus && model?.focusIgnored) onFocusChange(null);
    onSelectionChange(next);
  };

  const pointerX = (event: PointerEvent) => event.clientX - (plot.current?.getBoundingClientRect().left ?? 0);
  /** 手底下是选区的哪一部分。 */
  const partAt = (x: number, touch: boolean) => {
    if (!selection || !chart.current) return 'new' as const;
    const [left, right] = [chart.current.x(selection[0]), chart.current.x(selection[1] + 1)];
    const reachOf = touch ? 22 : 9;
    if (Math.abs(x - left) < reachOf && x < (left + right) / 2) return 'start' as const;
    if (Math.abs(x - right) < reachOf) return 'end' as const;
    return x > left && x < right ? 'whole' as const : 'new' as const;
  };
  /** 边缘跟着手走，选中的是它盖住的整格。 */
  const stretch = (from: number, to: number, cover: boolean) => {
    const current = chart.current;
    if (!current) return;
    const slot = current.x(1);
    const clamp = (index: number) => Math.max(0, Math.min(reach - 1, index));
    const first = clamp(cover ? Math.floor(from / slot + 1e-6) : Math.round(from / slot));
    const last = Math.max(first, clamp((cover ? Math.ceil(to / slot - 1e-6) : Math.round(to / slot)) - 1));
    current.hold(from, to);
    if (!selection || selection[0] !== first || selection[1] !== last) select([first, last]);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !chart.current || reach === 0) return;
    const touch = event.pointerType !== 'mouse';
    const x = pointerX(event);
    const part = partAt(x, touch);
    drag.current = {
      x, part, moved: false, touch,
      from: selection ? chart.current.x(selection[0]) : 0,
      to: selection ? chart.current.x(selection[1] + 1) : 0,
    };
    if (!touch || part !== 'new') event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = chart.current;
    if (!current) return;
    const x = pointerX(event);
    const held = drag.current;
    if (!held) {
      const part = partAt(x, false);
      event.currentTarget.dataset.grab = part === 'start' || part === 'end' ? 'edge' : part === 'whole' ? 'whole' : '';
      if (!selection) setReading(current.indexAt(x));
      return;
    }
    if (!held.moved) {
      if (Math.abs(x - held.x) < DRAG_START) return;
      held.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setReading(null);
    }
    const slot = current.x(1);
    const end = current.x(reach);
    const at = Math.max(0, Math.min(end, x));
    if (held.part === 'start') stretch(Math.min(at, held.to - slot), held.to, false);
    else if (held.part === 'end') stretch(held.from, Math.max(at, held.from + slot), false);
    else if (held.part === 'whole') {
      event.currentTarget.dataset.grab = 'moving';
      const span = held.to - held.from;
      const left = Math.max(0, Math.min(end - span, held.from + x - held.x));
      stretch(left, left + span, false);
    } else {
      const anchor = Math.max(0, Math.min(end, held.x));
      stretch(Math.min(anchor, at), Math.max(anchor, at), true);
    }
  };
  const settle = () => {
    drag.current = null;
    chart.current?.release();
    if (box.current) box.current.dataset.grab = '';
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (!held || !chart.current) return;
    settle();
    if (held.moved) return;
    const index = chart.current.indexAt(pointerX(event));
    if (selection) {
      if (held.part === 'new') select(null);
    } else if (index < reach) zoom(index);
  };
  const back = () => {
    if (selection) select(null);
    else if (zoomedFrom) onZoomOut();
    else return false;
    return true;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!model || reach === 0) return;
    const at = Math.min(reach - 1, reading ?? selection?.[1] ?? reach - 1);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const next = Math.max(0, Math.min(reach - 1, reading === null && !selection ? at : at + (event.key === 'ArrowLeft' ? -1 : 1)));
      if (event.shiftKey) {
        // 一头不动，另一头跟着走。
        const [from, to] = selection ?? [at, at];
        const anchor = at === from ? to : from;
        select([Math.min(anchor, next), Math.max(anchor, next)]);
      } else if (selection) select(null);
      setReading(next);
    } else if (event.key === 'Enter') {
      if (selection) zoom(...selection as [number, number]);
      else zoom(at);
    } else if (event.key !== 'Escape' || !back()) return;
    event.preventDefault();
    event.stopPropagation();
  };

  // 触控板左右滑换一段；竖着滑照常滚页面。React 的滚轮监听是被动的，拦不住页面横移，只能自己挂。
  const stepRef = useRef(onStep);
  useEffect(() => { stepRef.current = onStep; }, [onStep]);
  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    let gone = 0;
    let last = 0;
    let stepped = 0;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      const at = event.timeStamp;
      if (at - last > 160) gone = 0;
      last = at;
      if (at - stepped < 420) return;
      gone += event.deltaX;
      if (Math.abs(gone) < 70) return;
      stepRef.current(gone > 0 ? 1 : -1);
      gone = 0;
      stepped = at;
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const whole = metricOf(stats, metric);
  const focusRow = focus && splitUsage(stats, focus.dimension, metric, null).rows.find((row) => row.id === focus.id);
  const focusName = focus && (focus.dimension === 'agent' ? toolDisplayName(focus.id) : focus.id);
  const base = focusRow ? focusRow.value : whole;
  const total = selection && model ? selectionTotal(model, selection) : base;
  const label = metric === 'cost' ? t('cost.label') : metric === 'tokens' ? t('logs.effectiveTokens') : t('split.metric.requests');
  const reuse = provenCacheReuse(stats.summary);
  const share = (selection || focus) && total !== null && whole > 0 ? total / whole : null;
  const facts = selection ? [] : SPLIT_METRICS.filter(({ id }) => id !== metric).map(({ id }) => {
    const value = focus ? splitUsage(stats, focus.dimension, id, null).rows.find((row) => row.id === focus.id)?.value ?? null : metricOf(stats, id);
    return value === null ? '' : id === 'tokens' ? t('usageStage.factTokens', { tokens: formatStageMetric(id, value) }) : formatStageMetric(id, value);
  }).concat(reuse !== null && !focus ? t('usageStage.factReuse', { pct: formatCacheReuse(reuse) }) : '').filter(Boolean);
  const sentence = total === null ? null : share === null ? comparisonText(stats, metric, range, scope)
    : t('usageStage.share', { pct: formatSharePercent(share), range: rangeControlLabel(range, customRange) });
  const binReading = shown !== null && model && view ? {
    name: binsLabel(model, view, shown),
    value: formatStageMetric(metric, model.bins[shown].total),
    change: binChange(model.bins[shown], shown === reach - 1 && now !== null, metric),
  } : null;
  // 读数条淡出的途中留着最后那句话。
  const lastReading = useRef(binReading);
  if (binReading) lastReading.current = binReading;
  const callout = binReading ?? lastReading.current;
  const selected = selection && model && view ? binsLabel(model, view, selection[0], selection[1]) : null;
  // 本机的「总计」只有最近一段的逐日数据：图上画不全时说明从哪天画起。
  const partial = range === 'all' && model && view && reach > 0 && !model.focusIgnored
    && base !== null && selectionTotal(model, [0, reach - 1]) < base * 0.999 && binsLabel(model, view, 0);
  // 选得比自定义区间的上限还长：放大不了，按钮不出现，提示里说明。
  const tooLong = selection !== null && model !== null && model.kind !== 'hour' && !zoomTarget(...selection);
  const legendItems = legend && model && !focus ? model.series.filter(({ id }) => id !== '') : [];

  return (
    <section className="stage" aria-label={t('usageStage.aria')}>
      <div className="stage-head">
        <div className="stage-lead">
          <div className="stage-context">
            {zoomedFrom && (
              <button type="button" className="stage-back" onClick={onZoomOut}>
                <ChevronLeft aria-hidden="true" />{rangeControlLabel(zoomedFrom.range, zoomedFrom.bounds)}
              </button>
            )}
            <span>{label}</span>
            {metric === 'cost' && <CostHelpButton scope={scope} />}
            {selected && (
              <button type="button" className="stage-chip" aria-label={t('usageStage.drop', { name: selected })} onClick={() => select(null)}>
                {selected}<X aria-hidden="true" />
              </button>
            )}
            {focus && focusName && (
              <button type="button" className="stage-chip" aria-label={t('usageStage.drop', { name: focusName })} onClick={() => onFocusChange(null)}>
                {(focus.dimension === 'agent' || focus.dimension === 'model') && <BrandIcon name={focus.id} size={14} />}{focusName}<X aria-hidden="true" />
              </button>
            )}
            {selection && model && model.kind !== 'hour' && !tooLong && (
              <button type="button" className="stage-zoom" onClick={() => zoom(selection[0], selection[1])}>{t('usageStage.zoomSelection')}</button>
            )}
            {status}
          </div>
          <p className="stage-number" data-testid="overview-total">{total === null ? t('format.unavailable') : <AnimatedNumber value={total} format={(value) => formatStageMetric(metric, value)} />}</p>
          <p className="stage-sentence">{sentence && <b>{sentence}</b>}{facts.length > 0 && <span>{facts.join(' · ')}</span>}</p>
        </div>
        <div ref={metricRef} className="segmented tl-seg" role="group" aria-label={t('usageStage.metricAria')}>
          {METRICS.map(({ id, label: name }) => (
            <button key={id} type="button" className={metric === id ? 'active' : ''} aria-pressed={metric === id} onClick={() => onMetricChange(id)}>{name}</button>
          ))}
        </div>
      </div>

      <div
        ref={box}
        className="stage-box"
        role="group"
        tabIndex={model && !model.unavailable ? 0 : -1}
        aria-label={t('usageStage.chartAria', { range: rangeControlLabel(range, customRange), total: total === null ? t('format.unavailable') : formatStageMetric(metric, total) })}
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={settle}
        onPointerLeave={() => { if (!drag.current) setReading(null); }}
        onKeyDown={onKeyDown}
        onBlur={() => setReading(null)}
      >
        <div ref={plot} className="stage-plot" />
        <div ref={tip} className="stage-tip" data-on={binReading ? '' : undefined} aria-hidden="true">
          {callout && <><span>{callout.name}</span><b>{callout.value}</b>{callout.change && <span>{callout.change}</span>}</>}
        </div>
        {(!model || model.unavailable) && <p className="stage-none">{t(model ? 'usageStage.unavailable' : 'usageStage.none')}</p>}
        <span className="sr-only" role="status">{binReading && `${binReading.name} ${binReading.value} ${binReading.change}`}</span>
      </div>

      <div className="stage-foot">
        {legendItems.map(({ id }) => (
          <span key={id}><i className="stage-key" style={{ background: colors.get(id.toLowerCase()) ?? 'var(--color-primary)' }} />{toolDisplayName(id)}</span>
        ))}
        {model?.bins.some((bin) => bin.previous) && <span><i className="stage-key is-previous" />{t('usageStage.previous')}</span>}
        <span id={hintId} className="stage-hint">
          {reach > 0 && <>
            {tooLong ? t('usageStage.hint.tooLong', { days: MAX_CUSTOM_RANGE_DAYS }) : selection ? t('usageStage.hint.selected') : model?.kind === 'hour' ? t('usageStage.hint.hour') : t('usageStage.hint.day')}
            <span className="sr-only">{t('usageStage.hint.keys')}</span>
          </>}
        </span>
      </div>
      <DisclosureNote className="stage-note">
        {partial && t('usageStage.window', { from: partial })}
      </DisclosureNote>
      <DisclosureNote className="stage-note">
        {focus && model?.focusIgnored && t(model.kind === 'hour' ? 'usageStage.focusNoHour' : 'usageStage.focusNoDay', { name: focusName ?? '' })}
      </DisclosureNote>
    </section>
  );
}
