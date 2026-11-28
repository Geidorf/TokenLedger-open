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
