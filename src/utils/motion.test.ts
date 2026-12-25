import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubWebAnimations } from '../../tests/webAnimations';
import { easeOutCubic, motionTiming, prefersReducedMotion, tweenValue } from './motion';

describe('motion helpers', () => {
  it('缓出曲线两端钳制且单调递增', () => {
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(2)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
    expect(easeOutCubic(0.25)).toBeLessThan(easeOutCubic(0.75));
  });

  it('补间落点精确等于目标，非有限值直接返回目标', () => {
    expect(tweenValue(10, 20, 1)).toBe(20);
    expect(tweenValue(10, 20, 0)).toBe(10);
    expect(tweenValue(Number.NaN, 20, 0.5)).toBe(20);
    expect(tweenValue(10, Number.POSITIVE_INFINITY, 0.5)).toBe(Number.POSITIVE_INFINITY);
  });

  it('没有 matchMedia 时视为未开启 reduced-motion', () => {
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: undefined });
    expect(prefersReducedMotion()).toBe(false);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: true }),
    });
    expect(prefersReducedMotion()).toBe(true);
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: original });
  });
});

describe('motionTiming', () => {
  const animations = stubWebAnimations();
  afterEach(() => {
    animations.restore();
    vi.unstubAllGlobals();
  });

  it('时长与曲线取自样式令牌，压缩后写成秒也认得', () => {
    animations.install();
    expect(motionTiming()).toEqual({ duration: 150, easing: 'ease-out' });
    document.documentElement.style.setProperty('--motion-indicator', '.2s');
    expect(motionTiming('--motion-indicator', '--ease-out-expo')).toEqual({ duration: 200, easing: 'ease-out' });
  });

  it('没有动画能力、要求减少动态效果、读不到令牌时，都直接到终态', () => {
    expect(motionTiming()).toBeNull();
    animations.install();
    expect(motionTiming('--motion-modal')).toBeNull();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(motionTiming()).toBeNull();
  });
});
