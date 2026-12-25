// 退出动效的「替身」：弹窗、提示与浮层关掉时，真节点照常立刻卸载，这里把它的一份静态副本
// 留在原位淡出，动效结束就移除（评审 V1：动效有来无去）。
//
// 为什么不让真节点多活一会儿：
// - 焦点归还、背景恢复可操作、读屏树的更新都跟着真节点的卸载走，推迟卸载就等于推迟它们；
// - 二十多个弹层各自由父组件用 `{open && <Dialog />}` 决定去留，逐个加「正在关闭」状态要改每个
//   调用方，漏一处就是一处没有退出动效。
// 副本不可聚焦、不进读屏树、不收指针事件，也不带 id，所以它在的这一百多毫秒里不会被操作到。
//
// 入场动效还没播完就关掉时，副本从真节点此刻的透明度与位移接着走，不会先跳回完全显示。
// 「减少动态效果」下不留副本，直接消失；没有动画引擎的环境（jsdom）同样不留。
import { MOTION_EXIT_FALLBACK_MS, prefersReducedMotion } from './motion';

const LEAVING_ATTRIBUTE = 'data-leaving';

interface LeaveSnapshot {
  ghost: HTMLElement;
  parent: Node;
  next: Node | null;
  scroll: Array<[number, number, number]>;
}

function supportsAnimations(node: Element): boolean {
  return typeof node.getAnimations === 'function';
}

/** 把此刻的透明度与位移记到副本上，退出关键帧从这里起步（见 `motion.css` 的 `tl-exit-*`）。 */
function carryMotionState(source: Element, ghost: HTMLElement): void {
  if (!source.isConnected) return;
  const style = window.getComputedStyle(source);
  if (style.opacity && style.opacity !== '1') ghost.style.setProperty('--tl-leave-opacity', style.opacity);
  if (style.transform && style.transform !== 'none') ghost.style.setProperty('--tl-leave-transform', style.transform);
}

/**
 * 里面正在动、或还在等着动的部分停在此刻的样子。副本里一律不播动画，不停住的话它们会一步到终态：
 * 操作一下就返回、弹窗随即关掉时，按钮会在淡出途中突然变成「正在…」的灰色样子。
 */
function carryRunningAnimations(source: Element, ghost: Element): void {
  const sources = [...source.querySelectorAll('*')];
  const ghosts = ghost.querySelectorAll('*');
  for (const animation of source.getAnimations({ subtree: true })) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || effect.pseudoElement || !effect.target) continue;
    const target = ghosts[sources.indexOf(effect.target)];
    if (!(target instanceof HTMLElement || target instanceof SVGElement)) continue;
    const style = window.getComputedStyle(effect.target);
    for (const frame of effect.getKeyframes()) {
      for (const name of Object.keys(frame)) {
        if (name === 'offset' || name === 'computedOffset' || name === 'easing' || name === 'composite') continue;
        const property = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
        target.style.setProperty(property, style.getPropertyValue(property));
      }
    }
  }
}

/** 画布内容不随 `cloneNode` 走，逐个补上，否则图表会在淡出时变空白。 */
function carryRenderedState(source: Element, ghost: Element): void {
  const sourceCanvases = source.querySelectorAll('canvas');
  const ghostCanvases = ghost.querySelectorAll('canvas');
  sourceCanvases.forEach((canvas, index) => {
    const target = ghostCanvases[index];
    if (!target || canvas.width === 0 || canvas.height === 0) return;
    try {
      target.getContext('2d')?.drawImage(canvas, 0, 0);
    } catch {
      // 画不出来就留空白：一百多毫秒的淡出里不值得为它报错。
    }
  });
}

/** 滚动位置同样不随 `cloneNode` 走；节点移出文档后读不到，所以卸载前先记下。 */
function readScroll(source: Element): Array<[number, number, number]> {
  if (!source.isConnected) return [];
  const offsets: Array<[number, number, number]> = [];
  [source, ...source.querySelectorAll('*')].forEach((element, index) => {
    if (element.scrollTop !== 0 || element.scrollLeft !== 0) offsets.push([index, element.scrollTop, element.scrollLeft]);
  });
  return offsets;
}

function applyScroll(ghost: Element, offsets: Array<[number, number, number]>): void {
  if (offsets.length === 0) return;
  const elements = [ghost, ...ghost.querySelectorAll('*')];
  for (const [index, top, left] of offsets) {
    const target = elements[index];
    if (!target) continue;
    target.scrollTop = top;
    target.scrollLeft = left;
  }
}

/** 把副本钉在真节点此刻的位置上，不再参加排版：它在的一行、一栏已经按没有它的样子排好了。 */
function pinInPlace(node: HTMLElement, ghost: HTMLElement): void {
  const frame = node.isConnected ? node.offsetParent : null;
  if (!frame) return;
  const rect = node.getBoundingClientRect();
  const origin = frame.getBoundingClientRect();
  Object.assign(ghost.style, {
    position: 'absolute',
    gridArea: 'auto',
    margin: '0',
    left: `${rect.left - origin.left - frame.clientLeft + frame.scrollLeft}px`,
    top: `${rect.top - origin.top - frame.clientTop + frame.scrollTop}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
}

/**
 * 在节点卸载前调用：记下它的样子与位置。返回 `null` 表示这次不做退出动效。
 * 之后由 `playLeave` 决定是否真的放出副本（节点其实没被移除时就不放）。
 * 节点本来就在排版里（不是浮层）的传 `pinned`，见 `pinInPlace`。
 */
export function snapshotForLeave(node: HTMLElement, parent: Node | null, next: Node | null, pinned = false): LeaveSnapshot | null {
  if (!parent || prefersReducedMotion() || !supportsAnimations(node)) return null;
  const ghost = node.cloneNode(true) as HTMLElement;
  ghost.removeAttribute('id');
  ghost.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
  // 叠着的弹窗按最后一个 aria-modal 认谁在最上面；副本不算，下面那层当场就能接着操作。
  [ghost, ...ghost.querySelectorAll('[aria-modal]')].forEach((element) => element.removeAttribute('aria-modal'));
  ghost.setAttribute(LEAVING_ATTRIBUTE, '');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  carryMotionState(node, ghost);
  carryRunningAnimations(node, ghost);
  const sourceChildren = node.children;
  const ghostChildren = ghost.children;
  for (let index = 0; index < sourceChildren.length; index += 1) {
    const child = ghostChildren[index];
    if (child instanceof HTMLElement) carryMotionState(sourceChildren[index], child);
  }
  carryRenderedState(node, ghost);
  if (pinned) pinInPlace(node, ghost);
  return { ghost, parent, next, scroll: readScroll(node) };
}

/** 放出副本并在动效结束后移除；兜底定时器保证没有收到 `animationend` 时也不留残影。 */
export function playLeave(snapshot: LeaveSnapshot): void {
  const { ghost, parent, next, scroll } = snapshot;
  if (!parent.isConnected) return;
  parent.insertBefore(ghost, next && next.parentNode === parent ? next : null);
  applyScroll(ghost, scroll);
  let timer = 0;
  const remove = () => {
    window.clearTimeout(timer);
    ghost.removeEventListener('animationend', onEnd);
    ghost.removeEventListener('animationcancel', onEnd);
    ghost.remove();
  };
  const onEnd = (event: Event) => {
    if (event.target === ghost) remove();
  };
  ghost.addEventListener('animationend', onEnd);
  ghost.addEventListener('animationcancel', onEnd);
  timer = window.setTimeout(remove, MOTION_EXIT_FALLBACK_MS);
}
