import { useEffect, useRef, useState } from 'react';
import { MOTION_COUNT_UP_MS, prefersReducedMotion, tweenValue } from '../utils/motion';

/**
 * 数值补间：首次渲染直接显示真实值（不从 0 假装增长），之后只在目标值真实变化时
 * 用 requestAnimationFrame 从当前屏幕显示值平滑过渡到新值（动画中途被打断时自然接续，
 * 不跳回旧目标值）。reduced-motion、无 rAF 环境或非有限值时立即落到目标值。
 */
export function useCountUp(target: number, duration = MOTION_COUNT_UP_MS): number {
  const [displayed, setDisplayed] = useState(target);
  const currentRef = useRef(target);
  const targetRef = useRef(target);

  useEffect(() => {
    const previousTarget = targetRef.current;
    targetRef.current = target;
    if (previousTarget === target) return undefined;
    const from = currentRef.current;
    if (
      from === target
      || prefersReducedMotion()
      || typeof requestAnimationFrame !== 'function'
      || typeof performance === 'undefined'
      || !Number.isFinite(from)
      || !Number.isFinite(target)
    ) {
      currentRef.current = target;
      setDisplayed(target);
      return undefined;
    }
    let frame = 0;
    const start = performance.now();
    // 用 performance.now() 而不是 rAF 回调参数计时：两者在部分环境（jsdom）
    // 不在同一时钟域，会让进度永远到不了 1。
    const step = () => {
      const progress = Math.min(1, (performance.now() - start) / duration);
      const next = progress >= 1 ? target : tweenValue(from, target, progress);
      currentRef.current = next;
      setDisplayed(next);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);

  return displayed;
}
