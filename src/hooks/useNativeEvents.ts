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
 * 而它不会有任何测试变红——只有「切页太快」时才泄漏。所以不要在组件里手写，都走这里；
 * 需要「先订阅、再补读」顺序的（统计主监听、行为分析、动态壁纸）除外。
 *
 * - `install` 返回 `undefined` 表示现在不需要监听；
 * - `isActive()` 供事件回调判断监听是否还有效：已经在途的事件可能在卸载后才送到；
 * - 一次装两个监听时分两次调用本 Hook，一个失败不影响另一个，也不会漏摘先装好的那个。
 */
export function useNativeEvents(
  install: (isActive: () => boolean) => Promise<() => void> | undefined,
  deps: readonly unknown[],
  onError?: (cause: unknown) => void,
): void {
  const installRef = useRef(install);
  installRef.current = install;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const start = async () => {
      try {
        const cleanup = await installRef.current(() => !cancelled);
        if (cancelled) cleanup?.();
        else unlisten = cleanup;
      } catch (cause) {
        // 非 Tauri 环境没有事件桥；默认静默，要留痕的调用方传 `onError`。
        onErrorRef.current?.(cause);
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
