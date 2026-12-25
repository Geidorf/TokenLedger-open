import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InfoTip } from './InfoTip';

describe('InfoTip', () => {
  it('按钮可聚焦，并经 aria-describedby 关联常驻 DOM 的提示', () => {
    render(<InfoTip label="趋势口径说明"><span>Token 口径为输入 + 输出</span><span>缓存单列</span></InfoTip>);
    const button = screen.getByRole('button', { name: '趋势口径说明' });
    const tip = screen.getByRole('tooltip', { hidden: true });
    expect(button.getAttribute('aria-describedby')).toBe(tip.id);
    expect(button).toHaveAccessibleDescription(/输入 \+ 输出.*缓存单列/);
    expect(tip).not.toBeVisible();
  });

  it('首次点击不会被前置鼠标悬停和聚焦抵消，再次点按、点到外面或滚动会收起', () => {
    render(<InfoTip label="说明">内容</InfoTip>);
    const button = screen.getByRole('button', { name: '说明' });
    const tip = screen.getByRole('tooltip', { hidden: true });
    fireEvent.mouseEnter(button.parentElement!);
    fireEvent.focus(button);
    fireEvent.click(button);
    expect(tip).toBeVisible();
    fireEvent.click(button);
    expect(tip).not.toBeVisible();
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(tip).not.toBeVisible();
    fireEvent.click(button);
    fireEvent.scroll(window);
    expect(tip).not.toBeVisible();
  });

  it('聚焦或悬停时打开，失焦、移出与 Escape 收起', () => {
    render(<InfoTip label="说明">内容</InfoTip>);
    const button = screen.getByRole('button', { name: '说明' });
    const tip = screen.getByRole('tooltip', { hidden: true });
    fireEvent.focus(button);
    expect(tip.getAttribute('data-open')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(tip.hasAttribute('data-open')).toBe(false);
    fireEvent.mouseEnter(button.parentElement!);
    expect(tip.getAttribute('data-open')).toBe('true');
    fireEvent.mouseLeave(button.parentElement!);
    expect(tip.hasAttribute('data-open')).toBe(false);
    fireEvent.focus(button);
    fireEvent.blur(button);
    expect(tip.hasAttribute('data-open')).toBe(false);
  });
});
