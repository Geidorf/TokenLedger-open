import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuotaSourceStatusShell } from './QuotaSourceStatusShell';

describe('额度来源状态卡外壳', () => {
  it('状态头带上色调 class，data-state 用原始状态值', () => {
    const { container } = render(
      <QuotaSourceStatusShell state="read-failed" tone="blocked" label="读取失败" sentence="句子" name="DeepSeek" />,
    );
    const root = container.querySelector('.quota-source-status');
    expect(root).not.toBeNull();
    expect(root).toHaveAttribute('data-state', 'read-failed');
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('读取失败');
    expect(status).toHaveClass('quota-setup-stage', 'quota-setup-stage-blocked');
  });

  it('没有观测时间就不渲染 asOf；有就渲染在状态头里', () => {
    const { container, rerender } = render(
      <QuotaSourceStatusShell state="connected" tone="ready" label="已连接" sentence="句子" name="DeepSeek" />,
    );
    expect(container.querySelector('.quota-source-asof')).toBeNull();
    rerender(
      <QuotaSourceStatusShell state="connected" tone="ready" label="已连接" asOf="2026-12-05T01:00:00Z" sentence="句子" name="DeepSeek" />,
    );
    const head = container.querySelector('.quota-source-status-head');
    expect(head).not.toBeNull();
    expect(within(head as HTMLElement).getByText(/^截至 /)).toBeInTheDocument();
  });

  it('详细原因放在 ⓘ 里，和别处一样悬停、聚焦或点按都能看到', () => {
    render(
      <QuotaSourceStatusShell state="read-failed" tone="blocked" label="读取失败" sentence="句子" detail="balance_unavailable" name="DeepSeek" />,
    );
    const info = screen.getByRole('button', { name: 'DeepSeek 的详细原因' });
    expect(info).toHaveAccessibleDescription('balance_unavailable');
    fireEvent.click(info);
    expect(screen.getByRole('tooltip')).toBeVisible();
  });

  it('动作渲染在说明段的句子之后，内容渲染在说明段之后', () => {
    const { container } = render(
      <QuotaSourceStatusShell
        state="needs-authorization"
        tone="waiting"
        label="需授权"
        sentence="句子"
        name="DeepSeek"
        actions={<button type="button">读取</button>}
      >
        <ul aria-label="窗口" />
      </QuotaSourceStatusShell>,
    );
    const message = container.querySelector('.quota-source-message') as HTMLElement;
    expect(message).not.toBeNull();
    expect(message.firstElementChild?.tagName).toBe('P');
    expect(within(message).getByRole('button', { name: '读取' })).toBeInTheDocument();
    const root = container.querySelector('.quota-source-status') as HTMLElement;
    expect(root.lastElementChild).toContainElement(within(root).getByRole('list', { name: '窗口' }));
  });
});
