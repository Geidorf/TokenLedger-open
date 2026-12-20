import { useEffect, useRef } from 'react';

/**
 * 文档不可见（`visibilityState === 'hidden'`）时不该读。没有 `document`
 * （SSR、非浏览器宿主）时按可见处理，与各调用点原来的写法一致。
 */
function documentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

export interface VisiblePollOptions {
  /** 轮询间隔，毫秒。 */
  intervalMs: number;
  /** false 时连定时器都不装；用于 `tail`、`enabled` 这类开关。默认 true。 */
  enabled?: boolean;
  /** 挂载（或 `enabled` 转 true）时立刻读一次，不等第一个间隔。默认 false。 */
  immediate?: boolean;
}

/**
 * 「可见才轮询」：窗口可见时按固定间隔重复读取同一个函数。
 *
 * 语义：
 * - 间隔到期时文档已隐藏，就跳过这一次读取，不补读；
 * - `visibilitychange` 回到可见时立刻补读一次，不必等下一个间隔；
 * - `read` 由 ref 持有，调用方每次渲染换回调身份不会重建定时器；
 *   `intervalMs`/`enabled`/`immediate` 变化才重建；
 * - 卸载、`enabled` 转 false 或依赖变化时清掉定时器与 `visibilitychange` 监听；
 * - 不 `catch` `read` 抛出的错误，读失败怎么处理由调用方决定。
 */
export function useVisiblePoll(read: () => void, options: VisiblePollOptions): void {
  const { intervalMs, enabled = true, immediate = false } = options;
  const readRef = useRef(read);
  readRef.current = read;

  useEffect(() => {
    if (!enabled) return undefined;
    const tick = () => {
      if (documentHidden()) return;
      readRef.current();
    };
    const onVisibility = () => {
      if (!documentHidden()) readRef.current();
    };
    if (immediate) tick();
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, immediate, intervalMs]);
}

export interface VisibleReconcileOptions {
  /** 距上次重读超过这么多毫秒才重读；不到就跳过这次 tick。 */
  refreshMs: number;
  /** 跨本地日也强制重读一次（读数按本地日历归零的场景需要）。默认 false。 */
  crossDay?: boolean;
  /** false 时连定时器都不装。默认 true。 */
  enabled?: boolean;
  /** 检查间隔，默认 60 秒。 */
  checkMs?: number;
}

/**
 * 「可见才重读，而且只在过期时才真的读」：与 [`useVisiblePoll`] 的区别是**不是每次 tick 都读**。
 *
 * 语义：
 * - 窗口可见时每 `checkMs` 检查一次，跨本地日（可选）或距上次重读超过 `refreshMs` 才重读；
 * - `visibilitychange` 回到可见时立刻重读一次，不看过期时间；
 * - 隐藏期间的 tick 直接跳过，不补读；
 * - `reload` 由 ref 持有，调用方换回调身份不会重建定时器。
 *
 * 此前 `useBudget` 与 `useUsageAnomalies` 各写一遍这段；差别只有「要不要看跨日」，
 * 现在它是一个选项，而不是两份会各自漂移的实现。
 */
export function useVisibleReconcile(reload: () => void, options: VisibleReconcileOptions): void {
  const { refreshMs, crossDay = false, enabled = true, checkMs = 60_000 } = options;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    if (!enabled) return undefined;
    let day = new Date().toDateString();
    let lastLoad = Date.now();
    const reconcile = (force: boolean) => {
      if (documentHidden()) return;
      const today = new Date().toDateString();
      const stale = Date.now() - lastLoad >= refreshMs;
      const dayChanged = crossDay && today !== day;
      if (!force && !stale && !dayChanged) return;
      day = today;
      lastLoad = Date.now();
      reloadRef.current();
    };
    const onVisibility = () => reconcile(true);
    const timer = window.setInterval(() => reconcile(false), checkMs);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkMs, crossDay, enabled, refreshMs]);
}
