import { useLayoutEffect, type RefObject } from 'react';
import { playLeave, snapshotForLeave } from '../utils/exitGhost';

/**
 * 给弹窗、提示与浮层配上退出动效（评审 V1）。真节点照常立刻卸载，原位留一份不可操作的副本淡出，
 * 所以焦点归还与背景恢复的时机不变；做法与取舍见 `utils/exitGhost.ts`。
 *
 * `present` 用于「同一个组件里按条件渲染」的浮层；整个组件随弹层一起卸载的不用传。
 *
 * 本来就排在一行、一栏里的东西（顶栏的分段、按钮）传 `pinned`：副本钉在原处，不把旁边的挤开。
 * 位置要在卸载前那一刻量，所以这样用的必须自成一个组件，随组件一起卸载。
 */
export function useExitTransition(ref: RefObject<HTMLElement | null>, present = true, { pinned = false }: { pinned?: boolean } = {}): void {
  useLayoutEffect(() => {
    if (!present) return undefined;
    const node = ref.current;
    if (!node) return undefined;
    // 条件渲染的浮层在本清理函数运行时已被移出文档，所以位置要在挂上时就记下。
    const parent = node.parentNode;
    return () => {
      const next = node.isConnected ? node.nextSibling : null;
      const snapshot = snapshotForLeave(node, parent, next, pinned);
      if (!snapshot) return;
      // 等这次提交做完再看：开发模式的严格检查会空跑一遍清理，那时节点还在，就不该放出副本。
      queueMicrotask(() => {
        if (!node.isConnected) playLeave(snapshot);
      });
    };
  }, [pinned, present, ref]);
}
