import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCountUp } from '../hooks/useCountUp';
import { AnimatedNumber } from './AnimatedNumber';

const formatWhole = (value: number) => Math.round(value).toLocaleString('zh-CN');

function CountUpProbe({ target, duration }: { target: number; duration?: number }) {
  const value = useCountUp(target, duration);
  return <span data-testid="countup">{value}</span>;
}

describe('AnimatedNumber', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('首次渲染直接显示真实值，不从 0 假装增长', () => {
    render(<AnimatedNumber value={994_500} format={formatWhole} />);
    expect(screen.getByText('994,500')).toBeInTheDocument();
  });

  it('目标值变化后最终落到新值', async () => {
    const { rerender } = render(<AnimatedNumber value={100} format={formatWhole} />);
    rerender(<AnimatedNumber value={250} format={formatWhole} />);
    await waitFor(() => expect(screen.getByText('250')).toBeInTheDocument(), { timeout: 2_000 });
  });

  it('动画中途再次变化时可无缝打断并落到最新目标值', async () => {
    const { rerender } = render(<AnimatedNumber value={100} format={formatWhole} />);
    rerender(<AnimatedNumber value={1_000} format={formatWhole} />);
    rerender(<AnimatedNumber value={450} format={formatWhole} />);
    await waitFor(() => expect(screen.getByText('450')).toBeInTheDocument(), { timeout: 2_000 });
  });

  it('推进一帧后中途切换目标值时从当前显示值无缝接续，不跳回旧起点', () => {
    let now = 0;
    const frames: Array<() => void> = [];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(() => cb(now));
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

    const { rerender } = render(<CountUpProbe target={100} duration={400} />);
    rerender(<CountUpProbe target={1000} duration={400} />);

    // 推进一帧到 200ms（进度 0.5）：中间值必然大于 100 且小于 1000
    now = 200;
    act(() => { frames.shift()?.(); });
    const midValue = Number(screen.getByTestId('countup').textContent);
    expect(midValue).toBeGreaterThan(100);
    expect(midValue).toBeLessThan(1000);

    // 此时打断并切到 300：下一帧应从 midValue 向 300 递减（仍在 midValue 与 300 之间，不会跳回 100）
    rerender(<CountUpProbe target={300} duration={400} />);
    now = 300;
    act(() => { frames.pop()?.(); });
    const continuedValue = Number(screen.getByTestId('countup').textContent);
    expect(continuedValue).toBeLessThan(midValue);
    expect(continuedValue).toBeGreaterThan(300);

    // 完成终帧
    now = 700;
    act(() => { frames.pop()?.(); });
    expect(Number(screen.getByTestId('countup').textContent)).toBe(300);
  });

  it('运行中途开启 prefers-reduced-motion 时立即取消 rAF 并落定终值；非正或非有限 duration 也立即落定', () => {
    let now = 0;
    let matchesReduced = false;
    const listeners: Array<(event: MediaQueryListEvent) => void> = [];
    const frames: Array<() => void> = [];
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(() => cb(now));
      return frames.length;
    });
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes('prefers-reduced-motion') ? matchesReduced : false,
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
          if (typeof listener === 'function') listeners.push(listener as (event: MediaQueryListEvent) => void);
        },
        removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
          const index = listeners.indexOf(listener as (event: MediaQueryListEvent) => void);
          if (index !== -1) listeners.splice(index, 1);
        },
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => true,
      }) as unknown as MediaQueryList),
    });

    try {
      const { rerender } = render(<CountUpProbe target={0} duration={400} />);
      rerender(<CountUpProbe target={500} duration={400} />);
      now = 100;
      act(() => { frames.shift()?.(); });
      expect(Number(screen.getByTestId('countup').textContent)).toBeLessThan(500);

      // 动画中途开启系统减少动效 -> 立即取消 rAF 并落到 500
      matchesReduced = true;
      act(() => {
        listeners.forEach((fn) => fn({ matches: true } as MediaQueryListEvent));
      });
      expect(cancelSpy).toHaveBeenCalled();
      expect(Number(screen.getByTestId('countup').textContent)).toBe(500);

      // 非正与非有限 duration 直接落定
      matchesReduced = false;
      rerender(<CountUpProbe target={800} duration={0} />);
      expect(Number(screen.getByTestId('countup').textContent)).toBe(800);
      rerender(<CountUpProbe target={900} duration={Number.NaN} />);
      expect(Number(screen.getByTestId('countup').textContent)).toBe(900);
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });
});
