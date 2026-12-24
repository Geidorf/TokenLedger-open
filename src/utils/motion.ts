// 桌面看板的动效策略（DESIGN §4.4）：
// - 数值只在真实变化时做一次有限时长的补间，从不凭空"跳动"；
// - 揭示类动画只在挂载时播放一次，数据刷新不重播；
// - 系统 reduced-motion 关闭全部非必要动画（CSS 层由全局 1ms 覆盖兜底，
//   JS 层由 prefersReducedMotion() 直接短路）。

// 画布与 rAF 读不到 CSS 令牌，时长在这里定，节奏跟着 `tokens.css` 的阶梯走（评审 V2）：
// 以前图表入场 700ms、更新 450ms、数字补间 420ms，是界面动效（90–220ms）的三倍，切范围时卡片
// 已经换完、图还在画、数字还在滚。现在更新与 `--motion-modal`（220ms）同拍，数字补间和图表更新
// 用同一个时长一起落定；入场是整张图第一次画出来，留得稍长。
/** 数值补间：与图表更新同拍，数字和图一起落定。 */
export const MOTION_COUNT_UP_MS = 220;
/** 图表画布的首次入场与数据更新时长。 */
export const MOTION_CHART_ENTER_MS = 360;
export const MOTION_CHART_UPDATE_MS = 220;
/** `--motion-indicator`（200ms）的位移过渡没有收到 transitionend 时，多久后兜底收尾。 */
export const MOTION_INDICATOR_FALLBACK_MS = 260;

/** 退出动效（`--motion-pop`，150ms）的副本没有收到 animationend 时，多久后兜底移除。 */
export const MOTION_EXIT_FALLBACK_MS = 400;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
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
