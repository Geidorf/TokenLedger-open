import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ModalDialogShell } from './ModalDialogShell';

const base = {
  title: '标题',
  titleId: 'shell-title',
  icon: <span>ICON</span>,
  onClose: () => {},
};

describe('模态确认框外壳', () => {
  it('遮罩与 section 的 class、role 与无障碍属性都来自这一处', () => {
    const { container } = render(
      <ModalDialogShell {...base} variantClass="confirm-dialog-danger" describedBy="shell-body">
        <p id="shell-body">正文</p>
      </ModalDialogShell>,
    );
    const overlay = container.querySelector('.modal-overlay.confirm-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay).toHaveAttribute('role', 'presentation');
    const section = container.querySelector('section');
    expect(section).toHaveClass('modal-content', 'confirm-dialog', 'confirm-dialog-danger');
    expect(section).toHaveAttribute('role', 'alertdialog');
    expect(section).toHaveAttribute('aria-modal', 'true');
    expect(section).toHaveAttribute('aria-labelledby', 'shell-title');
    expect(section).toHaveAttribute('aria-describedby', 'shell-body');
    expect(section).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('heading', { name: '标题' })).toHaveClass('confirm-dialog-title');
  });

  it('不传 describedBy 就不写 aria-describedby；不传 footer 就不渲染页脚', () => {
    const { container } = render(<ModalDialogShell {...base} />);
    const section = container.querySelector('section');
    expect(section).not.toHaveAttribute('aria-describedby');
    expect(container.querySelector('.confirm-dialog-actions')).toBeNull();
  });

  it('点遮罩关闭；busy 时点遮罩不关闭', () => {
    const onClose = vi.fn();
    const { container, rerender } = render(<ModalDialogShell {...base} onClose={onClose} />);
    const overlay = container.querySelector('.modal-overlay') as HTMLElement;
    overlay.click();
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<ModalDialogShell {...base} onClose={onClose} busy />);
    overlay.click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('点 section 内部不触发关闭（stopPropagation 与否都不该冒出遮罩）', () => {
    const onClose = vi.fn();
    render(
      <ModalDialogShell {...base} onClose={onClose} stopPropagation>
        <button type="button">按钮</button>
      </ModalDialogShell>,
    );
    screen.getByRole('button', { name: '按钮' }).click();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('页脚渲染在标题区之后，遮罩上的额外属性原样透传', () => {
    const { container } = render(
      <ModalDialogShell
        {...base}
        overlayAttrs={{ 'data-gateway-modal': true }}
        footer={<button type="button">确认</button>}
      />,
    );
    expect(container.querySelector('.modal-overlay')).toHaveAttribute('data-gateway-modal', 'true');
    const section = container.querySelector('section') as HTMLElement;
    expect(section.lastElementChild?.tagName).toBe('FOOTER');
    expect(within(section).getByRole('button', { name: '确认' })).toBeInTheDocument();
  });
});
