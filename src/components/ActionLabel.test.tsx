import { act, render, screen } from '@testing-library/react';
import { Archive, Check, Copy, RefreshCw } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionLabel, IconSwap, SpinIcon } from './ActionLabel';

describe('ActionLabel', () => {
  const button = (now: Parameters<typeof ActionLabel>[0]['now'], icon = Archive) => (
    <button type="button"><ActionLabel icon={icon} now={now}>保存自动备份设置</ActionLabel></button>
  );

  it('忙时平常的文字留在原处撑宽度，读屏只读忙的说法', () => {
    const { container, rerender } = render(button(false));
    expect(screen.getByRole('button', { name: '保存自动备份设置' })).toBeInTheDocument();
    rerender(button({ text: '保存中…' }));
    expect(screen.getByRole('button', { name: '保存中…' })).toBeInTheDocument();
    expect(container.querySelector('.tl-action-idle')).toHaveTextContent('保存自动备份设置');
    expect(container.querySelector('.tl-action-now .animate-spin')).toHaveClass('lucide-loader-circle');
    rerender(button(null));
    expect(screen.getByRole('button', { name: '保存自动备份设置' })).toBeInTheDocument();
    expect(container.querySelector('.tl-action-now')).not.toBeInTheDocument();
  });

  it('刷新按钮转自己的图标；完成给图标、写 null 就没有图标，都不转', () => {
    const { container, rerender } = render(button({ text: '刷新中…' }, RefreshCw));
    expect(container.querySelector('.tl-action-now .animate-spin')).toHaveClass('lucide-refresh-cw');
    rerender(button({ text: '已复制', icon: Check, tone: 'success' }));
    expect(container.querySelector('.tl-action-now svg')).toHaveClass('lucide-check');
    expect(container.querySelector('.tl-action-now')).toHaveAttribute('data-tone', 'success');
    expect(container.querySelector('.animate-spin')).not.toBeInTheDocument();
    rerender(button({ text: '请手动复制', icon: null }));
    expect(container.querySelector('.tl-action')).toHaveAttribute('data-now', 'set');
    expect(container.querySelector('.tl-action-now svg')).not.toBeInTheDocument();
    // 旁边已经有东西在动的忙：同样晚一点才改口，只是不再转一个圈。
    rerender(button({ text: '正在更新', icon: null, busy: true }));
    expect(container.querySelector('.tl-action')).toHaveAttribute('data-now', 'busy');
    expect(container.querySelector('.tl-action-now svg')).not.toBeInTheDocument();
  });
});

describe('IconSwap', () => {
  it('两个图标都在，换回去时淡出的仍是刚才那一个、那个颜色', () => {
    const { container, rerender } = render(<IconSwap icon={Copy} to={Check} tone="success" active />);
    const swap = container.querySelector('.tl-swap')!;
    expect(swap).toHaveAttribute('data-active');
    expect([...swap.querySelectorAll('svg')].map((icon) => icon.classList.contains('lucide-check'))).toEqual([false, true]);
    rerender(<IconSwap icon={Copy} to={Archive} tone="danger" active={false} />);
    expect(swap).not.toHaveAttribute('data-active');
    expect(swap.lastElementChild).toHaveClass('lucide-check');
    expect(swap).toHaveAttribute('data-tone', 'success');
  });
});

describe('SpinIcon', () => {
  afterEach(() => { delete (Element.prototype as { getAnimations?: unknown }).getAnimations; });

  it('没有动画时钟的环境里跟着忙与不忙直接切换', () => {
    const { container, rerender } = render(<SpinIcon icon={RefreshCw} busy={false} />);
    expect(container.querySelector('svg')).not.toHaveClass('animate-spin');
    rerender(<SpinIcon icon={RefreshCw} busy />);
    expect(container.querySelector('svg')).toHaveClass('animate-spin');
    rerender(<SpinIcon icon={RefreshCw} busy={false} />);
    expect(container.querySelector('svg')).not.toHaveClass('animate-spin');
  });

  it('不是自己按下的忙，还没转起来就结束了便不转；转起来了照样转完一圈', () => {
    const updateTiming = vi.fn();
    const spin = {
      currentTime: 60,
      effect: { getComputedTiming: () => ({ duration: 1000, delay: 120 }), updateTiming },
      finished: new Promise<void>(() => {}),
    };
    (Element.prototype as { getAnimations?: unknown }).getAnimations = () => [spin];
    const { container, rerender } = render(<SpinIcon busy={false} late />);
    const icon = () => container.querySelector('svg')!;
    rerender(<SpinIcon busy late />);
    expect(icon()).toHaveClass('animate-spin');
    expect(icon()).toHaveAttribute('data-late');
    rerender(<SpinIcon busy={false} late />);
    expect(icon()).not.toHaveClass('animate-spin');

    spin.currentTime = 1200;
    rerender(<SpinIcon busy late />);
    rerender(<SpinIcon busy={false} late />);
    expect(updateTiming).toHaveBeenLastCalledWith({ iterations: 2 });
    expect(icon()).toHaveClass('animate-spin');
  });

  it('停下时把这一圈转完；没转完又忙了就接着转', async () => {
    let finish!: () => void;
    const updateTiming = vi.fn();
    const spin = {
      currentTime: 1300,
      effect: { getComputedTiming: () => ({ duration: 1000 }), updateTiming },
      finished: new Promise<void>((resolve) => { finish = resolve; }),
    };
    (Element.prototype as { getAnimations?: unknown }).getAnimations = () => [spin];
    const { container, rerender } = render(<SpinIcon busy />);
    rerender(<SpinIcon busy={false} />);
    expect(updateTiming).toHaveBeenLastCalledWith({ iterations: 2 });
    expect(container.querySelector('svg')).toHaveClass('animate-spin');

    rerender(<SpinIcon busy />);
    expect(updateTiming).toHaveBeenLastCalledWith({ iterations: Infinity });
    rerender(<SpinIcon busy={false} />);
    await act(async () => { finish(); });
    expect(container.querySelector('svg')).not.toHaveClass('animate-spin');
  });
});
