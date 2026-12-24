import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { EChartsCoreOption, EChartsType } from 'echarts/core';
import { t } from '../i18n';
import { motionTiming } from '../utils/motion';

interface Point { x: number; y: number }

interface EChartProps {
  option: unknown;
  className?: string;
  onEvents?: Record<string, (params: any) => void>;
  ariaLabel?: string;
}

/** 图往上数第一层有颜色的底。 */
function backdropOf(element: Element): string {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== 'transparent' && !/[,/] 0\)$/u.test(color)) return color;
  }
  return 'transparent';
}

/**
 * 换图之前把眼前这一张盖在上面，由它淡出，新图在下面已经画好。上一张还没淡完又换时，
 * 拷的是两张叠在一起的样子，接着往下淡，不会先跳一下。底色一起拷：半透明的面积直接叠在
 * 同样的面积上，会先变深再变回来。盖满新的框：框跟着变大时，多出来的地方也一起淡入。
 */
function fadeOutCurrentPicture(host: HTMLElement) {
  const timing = motionTiming();
  const layers = [...host.querySelectorAll('canvas')];
  const [base] = layers;
  if (!timing || !base?.clientWidth) return;
  const picture = document.createElement('canvas');
  const scale = base.width / base.clientWidth;
  picture.width = host.clientWidth * scale;
  picture.height = host.clientHeight * scale;
  const context = picture.getContext('2d');
  if (!context) return;
  context.fillStyle = backdropOf(host);
  context.fillRect(0, 0, picture.width, picture.height);
  for (const layer of layers) {
    context.globalAlpha = Number(getComputedStyle(layer).opacity);
    context.drawImage(layer, 0, 0);
    if (layer.dataset.leaving) layer.remove();
  }
  picture.dataset.leaving = 'true';
  picture.style.cssText = `${base.style.cssText};width:${host.clientWidth}px;height:${host.clientHeight}px;pointer-events:none`;
  base.parentElement?.append(picture);
  picture.animate({ opacity: [1, 0] }, timing).onfinish = () => picture.remove();
}

/**
 * 一次画完，和换掉的标题同一帧。交给图表库自己排期，它会先画一帧空坐标轴，再花半秒多一笔
 * 一笔补上，紧跟着的尺寸更新又把整张图重画一遍；尺寸更新会带上还没画的新内容，所以并成一次。
 */
function drawAtOnce(instance: EChartsType, host: HTMLElement, option: unknown, pointer: Point | null = null) {
  instance.setOption(option as EChartsCoreOption, { notMerge: true, lazyUpdate: true });
  instance.resize({ width: host.clientWidth, height: host.clientHeight });
  const canvas = instance.getZr();
  canvas.storage.traverse((element) => { element.stopAnimation(undefined, true); });
  // 正停在图上读数时来了新数据：换图会收掉提示框，按原位置再开，读的人不用再挪一下。
  if (pointer) instance.dispatchAction({ type: 'showTip', ...pointer });
  canvas.flush();
}

/** 屏幕外的图排队画，一帧一张：会话页一次换五张，全挤在一帧里，整页会停住一百多毫秒。 */
const offscreen = new Map<HTMLElement, () => void>();
let turn = 0;
function drawNextOffscreen() {
  turn = 0;
  const [next] = offscreen;
  if (!next) return;
  const [host, work] = next;
  offscreen.delete(host);
  work();
  if (offscreen.size > 0) turn = requestAnimationFrame(drawNextOffscreen);
}
function isOnScreen(host: HTMLElement): boolean {
  const { top, bottom } = host.getBoundingClientRect();
  return bottom >= 0 && top <= window.innerHeight;
}

// Thin ECharts wrapper. The caller memoizes the `option`, so the chart is only
// redrawn when the data, the view or the theme changes, or when its box does.
export function EChart({ option, className = 'h-full w-full', onEvents, ariaLabel = t('ui.chartAria') }: EChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const look = useRef('');
  const pointer = useRef<Point | null>(null);
  const boundEvents = useRef<Record<string, (params: any) => void> | null>(null);
  const onEventsRef = useRef(onEvents);

  // 两个函数只碰 ref，不读任何渲染期值，因此可以安全地做成恒定引用。
  // 之前它们每次渲染都重建，下面的 effect 只能把它们从依赖里省掉——
  // react-hooks/exhaustive-deps 上线后这正是它报的那两条。用 useCallback
  // 稳定身份是真修，而不是压掉告警。
  const clearEvents = useCallback(() => {
    if (!chart.current || !boundEvents.current) return;
    Object.keys(boundEvents.current).forEach((name) => {
      chart.current?.off(name);
    });
    boundEvents.current = null;
  }, []);

  const applyEvents = useCallback((events?: Record<string, (params: any) => void>) => {
    clearEvents();
    if (!chart.current || !events) return;
    Object.entries(events).forEach(([name, handler]) => {
      chart.current?.on(name, handler);
    });
    boundEvents.current = events;
  }, [clearEvents]);

  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    let cancelled = false;
    const nextLook = `${document.documentElement.dataset.theme} ${document.documentElement.lang}`;
    const inTurn = (work: (seen: boolean) => void) => {
      if (isOnScreen(host)) work(true);
      else {
        offscreen.set(host, () => work(false));
        if (!turn) turn = requestAnimationFrame(drawNextOffscreen);
      }
    };

    const instance = chart.current;
    if (instance) {
      // Loaded already: draw in the frame the page changes in. Going through import()
      // again would leave the old picture under the new headings for a few frames.
      inTurn((seen) => {
        // 换主题、换语言整页一帧换完，图不拖着旧颜色淡出；没人看见的也不必淡。
        if (seen && look.current === nextLook) fadeOutCurrentPicture(host);
        look.current = nextLook;
        drawAtOnce(instance, host, option, pointer.current);
      });
    } else {
      const asked = performance.now();
      import('../echartsRuntime').then(({ init }) => {
        if (cancelled) return;
        // 图表库第一次要现取现跑，图比卡片晚到，淡进来；之后都是同一帧，不再淡。
        const timing = performance.now() - asked > 50 ? motionTiming() : null;
        inTurn((seen) => {
          chart.current = init(host);
          look.current = nextLook;
          drawAtOnce(chart.current, host, option);
          if (seen && timing) host.animate({ opacity: [0, 1] }, timing);
          if (onEventsRef.current && !boundEvents.current) {
            applyEvents(onEventsRef.current);
          }
        });
      });
    }

    return () => {
      cancelled = true;
      offscreen.delete(host);
    };
  }, [option, applyEvents]);

  useEffect(() => {
    onEventsRef.current = onEvents;
    applyEvents(onEvents);
  }, [onEvents, applyEvents]);

  useEffect(() => {
    // Fires after layout and before paint, so the picture never lags its box by a frame.
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(([entry]) => {
        const width = Math.round(entry.contentRect.width);
        const height = Math.round(entry.contentRect.height);
        const instance = chart.current;
        if (!instance || (instance.getWidth() === width && instance.getHeight() === height)) return;
        instance.resize({ width, height });
        instance.getZr().flush();
      });
    if (ref.current) observer?.observe(ref.current);
    return () => {
      observer?.disconnect();
      clearEvents();
      chart.current?.dispose();
      chart.current = null;
    };
  }, [clearEvents]);

  return (
    <div
      ref={ref}
      className={className}
      role="img"
      aria-label={ariaLabel}
      tabIndex={-1}
      onPointerMove={({ nativeEvent }) => { pointer.current = { x: nativeEvent.offsetX, y: nativeEvent.offsetY }; }}
      onPointerLeave={() => { pointer.current = null; }}
    />
  );
}
