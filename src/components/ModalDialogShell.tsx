// 模态确认框的共享外壳：遮罩 + `section` + 图标 + 标题区 + 页脚。
//
// 五个对话框（`ConfirmDialog`、额度区的 Claude 预览、实验套餐风险确认、内容采样的三个弹窗、
// 模型接入的关闭确认）此前**各写一遍同样的 30 行壳**：`modal-overlay confirm-overlay` 遮罩、
// `modal-content confirm-dialog` 的 `section`、`confirm-dialog-icon`、`confirm-dialog-copy` 与
// `confirm-dialog-actions` 页脚，差异只有变体 class、`role`、图标、文案与页脚按钮。
//
// 「确认框长什么样」因此有五个答案：改一处样式或无障碍属性要同时改五处，而五处都不会报错。
// 这里收成一份，各调用方只提供自己的差异部分。
//
// **不在这里做的事**（各调用方仍然自己负责，因为它们确实不同）：
// - 焦点生命周期：两个 hook 都管初始聚焦、Escape、Tab 环绕与还回焦点；模型接入的弹窗用 `useModalFocus`，
//   因为它们还要让背景 inert、支持弹层叠放，其余用 `useModalDialogFocus`。壳只接收 `sectionRef`；
// - Portal：五个调用方各自 `createPortal(dialog, document.body)`，壳不代劳；
// - 文案与页脚按钮：都是各对话框自己的业务内容。

import { useRef, type ReactNode, type RefObject } from 'react';
import { useExitTransition } from '../hooks/useExitTransition';

export function ModalDialogShell({
  title,
  titleId,
  describedBy,
  role = 'alertdialog',
  variantClass = 'confirm-dialog-primary',
  icon,
  busy = false,
  onClose,
  sectionRef,
  stopPropagation = false,
  overlayAttrs,
  children,
  footer,
}: {
  title: ReactNode;
  titleId: string;
  /** 不传就不写 `aria-describedby`。 */
  describedBy?: string;
  role?: 'alertdialog' | 'dialog';
  /** `confirm-dialog-` 之后的完整变体 class；内容采样用 `content-sampling-dialog`。 */
  variantClass?: string;
  icon: ReactNode;
  /** 为真时点遮罩不关闭（正在提交）。 */
  busy?: boolean;
  onClose: () => void;
  sectionRef?: RefObject<HTMLElement | null>;
  /** 确认框需要阻止 section 上的点击冒泡到遮罩；其余对话框不需要。 */
  stopPropagation?: boolean;
  overlayAttrs?: Record<string, string | boolean>;
  /** 标题之后的说明内容。 */
  children?: ReactNode;
  /** 不传就不渲染页脚（内容采样的页脚在自己的表单里）。 */
  footer?: ReactNode;
}) {
  // 关掉时原位留一份副本淡出；真节点照常立刻卸载，焦点归还不受影响（评审 V1）。
  const overlayRef = useRef<HTMLDivElement>(null);
  useExitTransition(overlayRef);
  return (
    <div
      ref={overlayRef}
      className="modal-overlay confirm-overlay"
      role="presentation"
      {...overlayAttrs}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={sectionRef}
        className={`modal-content confirm-dialog ${variantClass}`}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        onClick={stopPropagation ? (event) => event.stopPropagation() : undefined}
      >
        <div className="confirm-dialog-icon" aria-hidden="true">{icon}</div>
        <div className="confirm-dialog-copy">
          <h2 id={titleId} className="confirm-dialog-title">{title}</h2>
          {children}
        </div>
        {footer && <footer className="confirm-dialog-actions">{footer}</footer>}
      </section>
    </div>
  );
}
