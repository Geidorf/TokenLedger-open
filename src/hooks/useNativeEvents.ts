import { useEffect, useRef } from 'react';

/**
 * 动态装载一个原生事件监听，并在卸载或依赖变化时摘掉它。
 *
 * `@tauri-apps/api/event` 走动态 import：浏览器 fixture 与非 Tauri 预览没有原生事件桥，
 * 装载失败时静默跳过（桌面运行时由原生侧发出事件）。
 *
 * **`install` 返回的清理函数必须被调用**——但它在 `await` 之后才拿到，而那时组件可能已经卸载。
 * 所以这段代码里有一处成对的守卫：
 *
 * ```ts
 * if (cancelled) cleanup(); else unlisten = cleanup;
 * ```
 *
 * 漏掉它，监听会挂在一个已卸载的组件上，事件到来时对着旧状态写东西。
 * 这段守卫此前在五个地方各写一遍（`App.tsx` 两处、价格状态行、额度提醒设置、设置页），
 * 而它不会有任何测试变红——只有「切页太快」时才泄漏。
 */
export function useNativeEvents(
  install: () => Promise<() => void>,
  deps: readonly unknown[],
): void {
  const installRef = useRef(install);
  installRef.current = install;

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const start = async () => {
      try {
        const cleanup = await installRef.current();
        if (cancelled) cleanup();
        else unlisten = cleanup;
      } catch {
        // 非 Tauri 环境没有事件桥。
      }
    };
    void start();
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // 依赖由调用方声明：它决定「什么时候重装这个监听」。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
