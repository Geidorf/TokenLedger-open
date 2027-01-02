import { prefersReducedMotion } from '../../utils/motion';

/**
 * 概览的主图：堆叠柱。同一段时间换数据，柱子从眼前的高度接着走；换到别的时间段，按两段的真实时间位置
 * 放大、收拢或左右推过去，所以看得出新图是旧图里的哪一截。动画途中再换，从当前画面接上。
 *
 * 选区也在这里画：拖动时边缘跟手，松手才滑到整格。数据、文案与手势判断都在 `OverviewStage.tsx`。
 */
export interface StageChartBin {
  values: readonly number[];
  previous: number | null;
  future: boolean;
  /** 这根柱覆盖的时间，毫秒；换范围时据此找到它在另一段里的位置。 */
  from: number;
  to: number;
  label: string;
}

export interface StageChartView {
  /** 时间段的身份；变了才推换，没变就原地接着走。 */
  period: string;
  bins: readonly StageChartBin[];
  colors: readonly string[];
  /** 同一段里的身份：增减一个 Agent 时用它对上原来那一段。 */
  ids: readonly string[];
  selection: readonly [number, number] | null;
  /** 现在的位置，毫秒；不在这一段里就是 null。 */
  now: number | null;
  format: (value: number) => string;
}

interface Layer {
  group: SVGGElement;
  view: StageChartView;
  columns: SVGRectElement[][];
  previous: SVGRectElement[];
  /** 眼前的高度，按 id 记。 */
  current: Map<string, number>[];
  max: number;
  frame: number;
}

const SVG = 'http://www.w3.org/2000/svg';
const PAD = { top: 38, right: 46, bottom: 26 };
/** 同一段里补间的时间常数：约 220ms 到位，与界面其余动效同拍。 */
const SETTLE_MS = 50;

function node<K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  parent?.append(element);
  return element;
}

const place = (element: Element, box: Record<string, number>) => {
  for (const [key, value] of Object.entries(box)) element.setAttribute(key, String(value));
};

/** 纵轴上限取整，两条刻度都读得顺。 */
function niceMax(value: number): number {
  if (!(value > 0)) return 1;
  const unit = 10 ** Math.floor(Math.log10(value));
  return unit * ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((step) => step * unit >= value * 1.04) ?? 15);
}

let clips = 0;

export class StageChart {
  private readonly svg: SVGSVGElement;
  private readonly clip: SVGRectElement;
  private readonly grid: SVGGElement;
  private readonly plot: SVGGElement;
  private readonly marks: { hover: SVGRectElement; now: SVGLineElement; dot: SVGCircleElement; veils: SVGRectElement[]; edges: SVGGElement[] };
  private readonly observer: ResizeObserver | null;
  private layers: Layer[] = [];
  private view: StageChartView | null = null;
  private width = 0;
  private height = 0;
  private max = 1;
  /** 选区两条边此刻的位置。 */
  private edgesAt: [number, number] | null = null;
  private edgeFrame = 0;
  private held = false;
  private hovered: number | null = null;
  private lit: string | null = null;

  constructor(private readonly box: HTMLElement) {
    const id = `overview-stage-clip-${clips += 1}`;
    this.svg = node('svg', { 'aria-hidden': 'true' }, box);
    this.clip = node('rect', { x: 0, y: 0 }, node('clipPath', { id }, node('defs', {}, this.svg)));
    this.grid = node('g', { class: 'stage-grid' }, this.svg);
    this.plot = node('g', { 'clip-path': `url(#${id})` }, this.svg);
    const over = node('g', { class: 'stage-marks' }, this.svg);
    this.marks = {
      hover: node('rect', { class: 'stage-hover', rx: 5 }, over),
      now: node('line', { class: 'stage-now' }, over),
      dot: node('circle', { class: 'stage-now-dot', r: 3.5 }, over),
      veils: [0, 1].map(() => node('rect', { class: 'stage-veil', y: 0 }, over)),
      edges: [0, 1].map(() => {
        const edge = node('g', { class: 'stage-edge' }, over);
        node('line', { x1: 0, x2: 0, y1: PAD.top - 6 }, edge);
        node('rect', { x: -3, width: 6, height: 28, rx: 3 }, edge);
        return edge;
      }),
    };
    this.observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (this.view) this.render(this.view, true); });
    this.observer?.observe(box);
  }

  destroy() {
    this.observer?.disconnect();
    cancelAnimationFrame(this.edgeFrame);
    for (const layer of this.layers) cancelAnimationFrame(layer.frame);
    this.svg.remove();
  }

  get plotWidth() { return Math.max(0, this.width - PAD.right); }
  private get plotHeight() { return Math.max(0, this.height - PAD.top - PAD.bottom); }
  private get base() { return PAD.top + this.plotHeight; }

  /** 第 index 根柱左边界的横坐标。 */
  x(index: number): number {
    return this.view ? index * this.plotWidth / this.view.bins.length : 0;
  }

  /** 横坐标落在第几根柱。 */
  indexAt(x: number): number {
    const count = this.view?.bins.length ?? 1;
    return Math.max(0, Math.min(count - 1, Math.floor(x / Math.max(1, this.plotWidth) * count)));
  }

  render(view: StageChartView, still = false) {
    const before = this.view;
    this.view = view;
    this.width = this.box.clientWidth;
    this.height = this.box.clientHeight;
    if (this.width < 10 || !view.bins.length) return;
    place(this.svg, { width: this.width, height: this.height });
    place(this.clip, { width: this.plotWidth, height: this.base });
    const totals = view.bins.map((bin) => bin.values.reduce((sum, value) => sum + value, 0));
    this.max = niceMax(Math.max(...totals, ...view.bins.map((bin) => bin.previous ?? 0)));
    const jump = still || prefersReducedMotion();
    const top = this.layers[this.layers.length - 1];
    if (!top || !before || before.period !== view.period || before.bins.length !== view.bins.length) this.push(view, before, jump);
    else {
      this.columns(top, view);
      top.view = view;
      if (jump) this.land(top);
    }
    this.light(this.lit);
    this.settle(this.layers[this.layers.length - 1]);
    this.axis();
    this.mark();
  }

  hover(index: number | null) {
    this.hovered = index;
    const { hover } = this.marks;
    if (index !== null) place(hover, { x: this.x(index), y: PAD.top - 6, width: this.x(1), height: this.plotHeight + 6 });
    hover.classList.toggle('is-on', index !== null);
  }

  /** 只亮一个 Agent，其余退后；null 全亮。 */
  light(id: string | null) {
    this.lit = id;
    for (const layer of this.layers) {
      for (const column of layer.columns) column.forEach((rect, at) => { rect.style.opacity = id === null || layer.view.ids[at] === id ? '' : '0.18'; });
    }
  }

  /** 拖动中：边缘停在手底下，不吸附。 */
  hold(from: number, to: number) {
    this.held = true;
    this.slide(from, to, true);
  }

  release() {
    this.held = false;
    this.mark();
  }

  private push(view: StageChartView, before: StageChartView | null, jump: boolean) {
    const group = node('g', { class: 'stage-layer' }, this.plot);
    const layer: Layer = { group, view, columns: [], previous: view.bins.map(() => node('rect', { class: 'stage-previous', height: 2, rx: 1 }, group)), current: [], max: this.max, frame: 0 };
    this.columns(layer, view);
    this.land(layer);
    const leaving = this.layers;
    this.layers = [layer];
    for (const old of leaving) cancelAnimationFrame(old.frame);
    if (!before?.bins.length || jump) {
      for (const old of leaving) old.group.remove();
      return;
    }
    const [enter, leave] = this.travel(before, view);
    group.style.transition = 'none';
    group.style.transform = enter;
    group.style.opacity = '0';
    group.getBoundingClientRect();
    group.style.transition = '';
    group.style.transform = 'none';
    group.style.opacity = '1';
    for (const old of leaving) {
      old.group.style.transform = leave;
      old.group.style.opacity = '0';
      window.setTimeout(() => old.group.remove(), 420);
    }
  }

  /** 新的一段从旧图的哪里长出来，旧的一段又收到新图的哪里去。 */
  private travel(before: StageChartView, view: StageChartView): [string, string] {
    const width = this.plotWidth;
    const span = (bins: readonly StageChartBin[]) => [bins[0].from, bins[bins.length - 1].to] as const;
    const at = (time: number, bins: readonly StageChartBin[]) => {
      const index = bins.findIndex((bin) => time < bin.to);
      if (index < 0) return width;
      const bin = bins[index];
      return (index + Math.max(0, time - bin.from) / (bin.to - bin.from)) * width / bins.length;
    };
    const [from, to] = span(view.bins);
    const [oldFrom, oldTo] = span(before.bins);
    const fit = (left: number, right: number): [string, string] => {
      const scale = Math.max(0.01, (right - left) / width);
      return [`translateX(${left}px) scaleX(${scale})`, `translateX(${-left / scale}px) scaleX(${1 / scale})`];
    };
    if (from >= oldFrom && to <= oldTo) return fit(at(from, before.bins), at(to, before.bins));
    if (from <= oldFrom && to >= oldTo) {
      const [inside, outside] = fit(at(oldFrom, view.bins), at(oldTo, view.bins));
      return [outside, inside];
    }
    const side = from > oldFrom ? 1 : -1;
    return [`translateX(${side * width}px)`, `translateX(${-side * width}px)`];
  }

  private columns(layer: Layer, view: StageChartView) {
    view.bins.forEach((_, index) => {
      const column = layer.columns[index] ?? [];
      while (column.length < view.ids.length) column.push(node('rect', { rx: 2.5 }, layer.group));
      while (column.length > view.ids.length) column.pop()?.remove();
      column.forEach((rect, at) => rect.setAttribute('fill', view.colors[at]));
      layer.columns[index] = column;
      const current = layer.current[index] ?? new Map<string, number>();
      for (const id of current.keys()) if (!view.ids.includes(id)) current.delete(id);
      layer.current[index] = current;
    });
  }

  private land(layer: Layer) {
    layer.max = this.max;
    layer.view.bins.forEach((bin, index) => bin.values.forEach((value, at) => layer.current[index].set(layer.view.ids[at], value)));
  }

  private settle(layer: Layer) {
    cancelAnimationFrame(layer.frame);
    let last = 0;
    const step = (time: number) => {
      const share = 1 - Math.exp(-Math.min(34, last ? time - last : 16) / SETTLE_MS);
      last = time;
      let moving = false;
      const near = (value: number, goal: number) => {
        if (Math.abs(goal - value) < this.max * 0.002) return goal;
        moving = true;
        return value + (goal - value) * share;
      };
      layer.max = near(layer.max, this.max);
      layer.view.bins.forEach((bin, index) => bin.values.forEach((value, at) => {
        const id = layer.view.ids[at];
        layer.current[index].set(id, near(layer.current[index].get(id) ?? 0, value));
      }));
      this.paint(layer);
      if (moving) layer.frame = requestAnimationFrame(step);
    };
    step(0);
  }

  private paint(layer: Layer) {
    const { bins, ids } = layer.view;
    const slot = this.plotWidth / bins.length;
    const width = Math.min(54, slot * (bins.length > 24 ? 0.7 : 0.74));
    const tall = (value: number) => this.plotHeight * value / layer.max;
    bins.forEach((bin, index) => {
      const x = (index + 0.5) * slot - width / 2;
      let bottom = this.base;
      layer.columns[index].forEach((rect, at) => {
        const height = tall(layer.current[index].get(ids[at]) ?? 0);
        bottom -= height;
        place(rect, { x, width, y: bottom, height: Math.max(0, height - (height > 4 ? 1.5 : 0)) });
      });
      const tick = layer.previous[index];
      place(tick, { x: x - 2, width: width + 4, y: this.base - tall(bin.previous ?? 0) - 1 });
      tick.style.opacity = bin.previous ? '' : '0';
    });
  }

  private axis() {
    const view = this.view;
    if (!view) return;
    this.grid.textContent = '';
    for (const share of [0.5, 1]) {
      const y = PAD.top + this.plotHeight * (1 - share);
      node('line', { x1: 0, x2: this.plotWidth, y1: y, y2: y }, this.grid);
      node('text', { x: this.width, y: y + 4, 'text-anchor': 'end' }, this.grid).textContent = view.format(this.max * share);
    }
    node('line', { class: 'is-base', x1: 0, x2: this.plotWidth, y1: this.base, y2: this.base }, this.grid);
    const slot = this.plotWidth / view.bins.length;
    const widest = Math.max(...view.bins.map((bin) => bin.label.length)) * 7 + 10;
    const every = [1, 2, 3, 5, 6, 7, 10, 14, 15, 30].find((step) => step * slot >= widest) ?? 31;
    view.bins.forEach((bin, index) => {
      if (index % every) return;
      const x = Math.max(bin.label.length * 3.5, (index + 0.5) * slot);
      node('text', { x, y: this.height - 6, 'text-anchor': 'middle' }, this.grid).textContent = bin.label;
    });
  }

  private mark() {
    const view = this.view;
    if (!view) return;
    const at = view.now === null ? -1 : view.bins.findIndex((bin) => view.now! >= bin.from && view.now! < bin.to);
    const { now, dot, veils, edges } = this.marks;
    for (const part of [now, dot]) part.classList.toggle('is-on', at >= 0);
    if (at >= 0) {
      const bin = view.bins[at];
      const x = this.x(at) + (view.now! - bin.from) / (bin.to - bin.from) * this.x(1);
      place(now, { x1: x, x2: x, y1: PAD.top - 6, y2: this.base });
      place(dot, { cx: x, cy: this.base });
    }
    for (const veil of veils) place(veil, { height: this.base });
    for (const edge of edges) {
      place(edge.children[0], { y2: this.base });
      place(edge.children[1], { y: PAD.top + this.plotHeight / 2 - 14 });
    }
    this.hover(view.selection ? null : this.hovered);
    for (const part of [...veils, ...edges]) part.classList.toggle('is-on', view.selection !== null);
    if (!view.selection) {
      cancelAnimationFrame(this.edgeFrame);
      this.edgesAt = null;
    } else if (!this.held) this.slide(this.x(view.selection[0]), this.x(view.selection[1] + 1), this.edgesAt === null);
  }

  private slide(from: number, to: number, jump: boolean) {
    cancelAnimationFrame(this.edgeFrame);
    const { veils, edges } = this.marks;
    const put = (left: number, right: number) => {
      this.edgesAt = [left, right];
      place(veils[0], { x: 0, width: Math.max(0, left) });
      place(veils[1], { x: right, width: Math.max(0, this.plotWidth - right) });
      edges[0].setAttribute('transform', `translate(${left},0)`);
      edges[1].setAttribute('transform', `translate(${right},0)`);
    };
    if (jump || prefersReducedMotion()) {
      put(from, to);
      return;
    }
    let last = 0;
    const step = (time: number) => {
      if (!this.edgesAt) return;
      const share = 1 - Math.exp(-Math.min(34, last ? time - last : 16) / 45);
      last = time;
      const [left, right] = this.edgesAt;
      const next: [number, number] = [left + (from - left) * share, right + (to - right) * share];
      if (Math.abs(from - next[0]) + Math.abs(to - next[1]) < 0.5) {
        put(from, to);
        return;
      }
      put(...next);
      this.edgeFrame = requestAnimationFrame(step);
    };
    this.edgeFrame = requestAnimationFrame(step);
  }
}
