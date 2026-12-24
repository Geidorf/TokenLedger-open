import { motionTiming } from './motion';

/**
 * 表格里可展开的一行（「抽屉行」）怎么开合。
 *
 * 表格行自己不能过渡高度，逐帧改里面内容的高度又会让整张表每帧重排：四百多行时一帧要
 * 三四十毫秒。所以这里先让布局一次到位，再用位移把画面接上：
 *
 * - 抽屉下方、屏幕内的行整体从旧位置滑到新位置；
 * - 抽屉的内容不动，由一扇裁切窗从上到下打开（窗与内容反向位移，正好抵消）；
 * - 包着表格滚动区的 `.tl-drawer-frame` 高度跟着变，卡片底边和后面的内容因此也是连续移动的。
 *   它的底边在屏幕外时不必动。
 *
 * 前两项只有位移，由合成线程完成，与表有多长无关。同一张表的抽屉共用一个协调者：
 * 点开另一行时，上一行收起与这一行展开算成同一次移动，不会各动各的。
 */
interface DrawerParts {
  row: HTMLTableRowElement;
  /** 裁切窗，直接包住 `sheet`。 */
  clip: HTMLElement;
  /** 内容，底色与内边距都在它身上。 */
  sheet: HTMLElement;
  /** 收到底了，可以把这一行拿掉。 */
  onClosed: () => void;
}

interface Drawer extends DrawerParts {
  open: boolean;
  /** 开合程度：0 收着、1 全开。`from`、`to` 是正在播的这一段的两端。 */
  from: number;
  to: number;
  height: number;
  /** 收起时在视口上方的那一截：没人看见它收，拿掉这一行时改为少滚这么多，画面不跳。 */
  above: number;
}

const shift = (px: number) => ({ transform: `translateY(${px}px)` });

function verticalScroller(start: Element | null | undefined): Element {
  for (let node = start; node && node !== document.body; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/u.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement ?? document.documentElement;
}

class TableDrawers {
  private readonly drawers = new Map<Element, Drawer>();
  private running: Animation[] = [];
  private queued = false;
  private readonly frame: HTMLElement | null;

  constructor(private readonly table: HTMLTableElement) {
    this.frame = table.closest<HTMLElement>('.tl-drawer-frame');
  }

  set(parts: DrawerParts, open: boolean) {
    const rest = open ? 0 : 1;
    this.drawers.set(parts.row, { from: rest, to: rest, height: 0, above: 0, ...this.drawers.get(parts.row), ...parts, open });
    if (this.queued) return;
    this.queued = true;
    // 同一次提交里可能一行收、一行开；等它们都登记了，在绘制之前一起算。
    queueMicrotask(() => {
      this.queued = false;
      this.play();
    });
  }

  /** 这一行已经从文档里拿掉。 */
  release(row: Element) {
    const drawer = this.drawers.get(row);
    if (!drawer) return;
    const progress = this.stop();
    this.drawers.delete(row);
    if (drawer.above) verticalScroller(this.table.parentElement?.parentElement).scrollTop -= drawer.above;
    // 还有别的抽屉在路上：布局刚变过，从当前位置接着走。
    if (this.drawers.size) this.play(progress);
  }

  /** 停下并清掉所有位移，返回停下时走到了哪。 */
  private stop(): number {
    const progress = this.running[0]?.effect?.getComputedTiming().progress ?? 1;
    this.running.forEach((animation) => animation.cancel());
    this.running = [];
    this.frame?.style.removeProperty('overflow');
    return progress;
  }

  private play(progress = this.stop()) {
    const drawers = [...this.drawers.values()].sort((a, b) => a.row.rowIndex - b.row.rowIndex);
    const timing = motionTiming();
    if (!drawers.length || !timing) {
      this.settle();
      return;
    }

    // 先量后写。此刻布局已经是「全部打开」的样子。
    const scroller = verticalScroller(this.table.parentElement?.parentElement);
    const viewTop = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
    const frameBox = this.frame?.getBoundingClientRect();
    const byRow = new Map<Element, Drawer>();
    for (const drawer of drawers) {
      drawer.from += (drawer.to - drawer.from) * progress;
      drawer.to = drawer.open ? 1 : 0;
      drawer.height = drawer.row.offsetHeight;
      drawer.above = 0;
      byRow.set(drawer.row, drawer);
    }
    const moves: Array<[HTMLElement, Keyframe, Keyframe]> = [];
    let from = 0;
    let to = 0;
    for (let row: Element | null = drawers[0].row; row; row = row.nextElementSibling) {
      const box = row.getBoundingClientRect();
      if (box.top + Math.min(from, to) > window.innerHeight) break;
      if ((from || to) && box.bottom + Math.max(from, to) > viewTop) moves.push([row as HTMLElement, shift(from), shift(to)]);
      const drawer = byRow.get(row);
      if (!drawer) continue;
      if (!drawer.open && drawer.height) {
        drawer.above = Math.min(Math.max(0, viewTop - box.top - from), drawer.from * drawer.height);
        drawer.to = drawer.above / drawer.height;
      }
      const start = (1 - drawer.from) * drawer.height;
      const end = (1 - drawer.to) * drawer.height;
      moves.push(
        [drawer.clip, shift(-start), shift(-end)],
        [drawer.sheet, { ...shift(start), opacity: drawer.from }, { ...shift(end), opacity: drawer.open ? 1 : 0 }],
      );
      from -= start;
      to -= end;
    }

    const hidden = (at: 'from' | 'to') => drawers.reduce((sum, drawer) => sum + (1 - drawer[at]) * drawer.height, 0);
    if (this.frame && frameBox && frameBox.bottom - Math.max(hidden('from'), hidden('to')) < window.innerHeight) {
      this.frame.style.overflow = 'hidden';
      moves.push([this.frame, { height: `${frameBox.height - hidden('from')}px` }, { height: `${frameBox.height - hidden('to')}px` }]);
    }
    this.running = moves.map(([element, start, end]) => element.animate([start, end], { ...timing, fill: 'both' }));
    if (this.running.length) this.running[0].onfinish = () => this.settle();
    else this.settle();
  }

  /** 走完了：开着的恢复成普通行；收起的停在终点，等调用方把行拿掉（见 `release`）。 */
  private settle() {
    const closing = [...this.drawers.values()].filter((drawer) => !drawer.open);
    if (closing.length) {
      closing.forEach((drawer) => drawer.onClosed());
      return;
    }
    this.stop();
    this.drawers.clear();
  }
}

const tables = new WeakMap<HTMLTableElement, TableDrawers>();

/** 打开或收起一行；中途反向从当前位置继续。返回的函数在这一行离开文档之后调用。 */
export function moveRowDrawer(parts: DrawerParts, open: boolean): () => void {
  const table = parts.row.closest('table');
  if (!table) return () => undefined;
  const group = tables.get(table) ?? new TableDrawers(table);
  tables.set(table, group);
  group.set(parts, open);
  return () => group.release(parts.row);
}
