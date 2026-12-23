//! 模态框的焦点生命周期：记住原焦点、初始聚焦、Escape、Tab 环绕、卸载时恢复。
//!
//! 八个对话框共用：`ConfirmDialog`、`QuotaSection` 的 Claude 预览、`QuotaExperimentalPlansCard` 的
//! 实验套餐风险、`FirstRunGuide`、专属看板、模型价格导入、战报分享、显示偏好。各自的差异只经参数表达；
//! 「保存中不关」「先收起内层确认」这类条件写在各自的 `onEscape` 里。
//! 模型接入的 `useModalFocus`（背景 inert、弹层叠放）与原生 `<dialog>` 是另外的策略，不在此列。
//!
//! 四条只在边角上出错的不变量都在这里守：
//!
//! 1. 焦点必须在卸载时**恰好恢复一次**——早恢复会让对话框还开着却把焦点丢到背后；
//! 2. Escape 必须调用**最新的**回调（所以有 `onEscapeRef` 这一层，依赖数组为空也不会调旧闭包）；
//! 3. 卸载时必须**取消那一帧**，否则焦点会被一个已经消失的对话框抢走；
//! 4. 打开它的元素可能已经不在文档里（列表重建、行被删掉）或暂时禁用，这时焦点退回主内容区，不落到 body。
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { stepTabKey, trapTabKey } from '../utils/focusTrap';

interface ModalDialogFocusOptions {
  /** Escape 要做的事。允许每次渲染换一个新函数——内部按最新一次调用。 */
  onEscape: () => void;
  /** `'cancel'` 表示聚焦取消按钮；传选择器则在对话框内查找，找不到就聚焦对话框本身。 */
  initialFocus?: 'cancel' | string;
  /** Tab 范围。不传就是默认的「所有可聚焦元素」。 */
  tabScope?: string;
  /** 自定完整的 Tab 顺序，每次按键时取一次；传了它就逐个走，`tabScope` 不再生效。 */
  tabSequence?: (dialog: HTMLElement) => HTMLElement[];
  /** 对话框不关、内容换成另一个对象时换值：焦点重新回到初始目标，关闭时仍还给最初的元素。 */
  resetKey?: string;
}

interface ModalDialogFocus<T extends HTMLElement> {
  dialogRef: RefObject<T | null>;
  cancelRef: RefObject<HTMLButtonElement | null>;
}

export function useModalDialogFocus<T extends HTMLElement = HTMLElement>({
  onEscape,
  initialFocus = 'cancel',
  tabScope,
  tabSequence,
  resetKey,
}: ModalDialogFocusOptions): ModalDialogFocus<T> {
  const dialogRef = useRef<T>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onEscapeRef = useRef(onEscape);

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscapeRef.current();
        return;
      }
      if (tabSequence && dialog) stepTabKey(event, tabSequence(dialog));
      else trapTabKey(event, dialog, tabScope);
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const opener = previous?.isConnected && previous !== document.body ? previous : null;
      opener?.focus({ preventScroll: true });
      // 几层对话框一起关时，另一层可能已经放好焦点；只有焦点落空才兜底。
      if (document.activeElement && document.activeElement !== document.body) return;
      const main = document.getElementById('main-content');
      main?.focus({ preventScroll: true });
      // 等确认期间按钮常被置为忙碌；取消后下一帧就恢复可用，焦点仍该还给它。
      if (opener) window.requestAnimationFrame(() => {
        if (document.activeElement === (main ?? document.body)) opener.focus({ preventScroll: true });
      });
    };
    // 只挂一次：`tabScope` / `tabSequence` 是构造期常量，`onEscape` 走 ref。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 排在记住原焦点之后：同一次挂载里先记住、再移走。
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      const target = initialFocus === 'cancel'
        ? cancelRef.current
        : dialog?.querySelector<HTMLElement>(initialFocus) ?? dialog;
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
    // `initialFocus` 是构造期常量。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  return { dialogRef, cancelRef };
}
