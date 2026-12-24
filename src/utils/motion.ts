// 桌面看板的动效策略（DESIGN §4.4）：
// - 数值只在真实变化时做一次有限时长的补间，从不凭空"跳动"；
// - 揭示类动画只在挂载时播放一次，数据刷新不重播；
// - 系统 reduced-motion 关闭全部非必要动画（CSS 层由全局 1ms 覆盖兜底，
//   JS 层由 prefersReducedMotion() 直接短路）。

export const MOTION_COUNT_UP_MS = 420;
/** 图表画布的首次入场与数据更新时长；画布读不到 CSS 令牌，与上面的补间一样在这里定。 */
export const MOTION_CHART_ENTER_MS = 700;
export const MOTION_CHART_UPDATE_MS = 450;
/** `--motion-indicator`（200ms）的位移过渡没有收到 transitionend 时，多久后兜底收尾。 */
export const MOTION_INDICATOR_FALLBACK_MS = 260;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * 从 tokens.css 取一档时长与曲线给 Web Animations 用，脚本里不抄第二份数值。
 * 返回 null 表示直接到终态：系统要求减少动态效果，或环境没有 Web Animations。
 */
export function motionTiming(
  duration: `--motion-${string}` = '--motion-pop',
  easing: `--ease-${string}` = '--ease-out-quart',
): { duration: number; easing: string } | null {
  if (prefersReducedMotion() || typeof Element.prototype.animate !== 'function') return null;
  const tokens = getComputedStyle(document.documentElement);
  const value = tokens.getPropertyValue(duration).trim();
  // 压缩后的样式表把 150ms 写成 .15s。
  const ms = Number.parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
  return ms > 0 ? { duration: ms, easing: tokens.getPropertyValue(easing).trim() } : null;
}

/**
 * 单段进度条填充的位移：填充始终占满轨道、由轨道裁掉左侧，比例变化只动 transform，
 * 不触发布局，右端圆角也不会像 scaleX 那样被压扁。
 */
export function meterFillTransform(percent: number): string {
  return `translateX(${Math.max(0, Math.min(100, percent)) - 100}%)`;
}

/** 标准缓出：起步快、落点稳，适合数值补间与扫入。 */
export function easeOutCubic(progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress));
  return 1 - (1 - clamped) ** 3;
}

/** 按缓出曲线在 from→to 之间取插值；progress 超出 [0, 1] 会被钳制。 */
export function tweenValue(from: number, to: number, progress: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return to;
  return from + (to - from) * easeOutCubic(progress);
}
