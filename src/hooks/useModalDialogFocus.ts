//! 模态框的焦点生命周期：记住原焦点、初始聚焦、Escape、Tab 环绕、卸载时恢复。
//!
//! 这段逻辑此前在四处逐行重复（`ConfirmDialog`、`QuotaSection` 的 Claude 预览、
//! `QuotaExperimentalPlansCard` 的实验套餐风险、`FirstRunGuide`），差异只有三个参数：初始焦点目标、
//! Tab 范围、Escape 的回调。
//!
//! 四条只在边角上出错的不变量都在这里守：
//!
//! 1. 焦点必须在卸载时**恰好恢复一次**——早恢复会让对话框还开着却把焦点丢到背后；
//! 2. Escape 必须调用**最新的**回调（所以有 `onEscapeRef` 这一层，依赖数组为空也不会调旧闭包）；
//! 3. 卸载时必须**取消那一帧**，否则焦点会被一个已经消失的对话框抢走；
//! 4. 打开它的元素可能已经不在文档里（列表重建、行被删掉），这时焦点退回主内容区，不落到 body。
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { trapTabKey } from '../utils/focusTrap';

interface ModalDialogFocusOptions {
  /** Escape 要做的事。允许每次渲染换一个新函数——内部按最新一次调用。 */
  onEscape: () => void;
  /** `'cancel'` 表示聚焦取消按钮；传选择器则在对话框内查找，找不到就聚焦对话框本身。 */
  initialFocus?: 'cancel' | string;
  /** Tab 范围。不传就是默认的「所有可聚焦元素」。 */
  tabScope?: string;
}

interface ModalDialogFocus {
  dialogRef: RefObject<HTMLElement | null>;
  cancelRef: RefObject<HTMLButtonElement | null>;
}

export function useModalDialogFocus({ onEscape, initialFocus = 'cancel', tabScope }: ModalDialogFocusOptions): ModalDialogFocus {
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onEscapeRef = useRef(onEscape);

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const frame = window.requestAnimationFrame(() => {
      const target = initialFocus === 'cancel'
        ? cancelRef.current
        : dialog?.querySelector<HTMLElement>(initialFocus) ?? dialog;
      target?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscapeRef.current();
        return;
      }
      trapTabKey(event, dialog, tabScope);
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
      const target = previous?.isConnected ? previous : document.getElementById('main-content');
      target?.focus({ preventScroll: true });
    };
    // 只挂一次：`initialFocus` / `tabScope` 是构造期常量，`onEscape` 走 ref。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { dialogRef, cancelRef };
}
