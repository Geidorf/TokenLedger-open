import { useState, type HTMLAttributes, type PointerEvent } from 'react';
import type { QuotaPace } from '../utils/quotaPace';
import type { QuotaLevel } from '../utils/quotaOverview';
import { nearClock } from '../utils/nearClock';
import { t } from '../i18n';
import '../styles/quotaBurn.css';

/** 画布按百分比铺开，宽度变化不用重算，也不触发排版。 */
const percent = (value: number) => `${(value * 100).toFixed(3)}%`;

interface BurnGeometry {
  /** 观测时刻、用完或重置时刻在整个窗口里的位置，0–1。 */
  now: number;
  end: number;
  /** 观测时与 `end` 处的剩余比例，0–1。 */
  left: number;
  leftAtEnd: number;
}

/** 只有规则层给出预测时才有图可画；来源没有历史读数，起点到现在只能连一条平均线。 */
export function burnGeometry(pace: QuotaPace): BurnGeometry | null {
  const { status, exhausted, windowStartAt: start, resetsAt, observedAt, usedPercent, projectedUsedAtReset, exhaustsAt } = pace;
  if (exhausted || !['ok', 'tight', 'critical'].includes(status)) return null;
  if (start === null || resetsAt === null || observedAt === null || usedPercent === null || projectedUsedAtReset === null) return null;
  const at = (time: number) => Math.min(1, Math.max(0, (time - start) / (resetsAt - start)));
  return {
    now: at(observedAt),
    end: exhaustsAt === null ? 1 : at(exhaustsAt),
    left: 1 - usedPercent / 100,
    leftAtEnd: 1 - projectedUsedAtReset / 100,
  };
}

/**
 * 一个额度窗口从开始到重置：实线是平均用下来的，虚线是照这个速度推算的，空着的那段是用完以后。
 * 指到虚线上读那个时刻大约还剩多少；`meter` 是给读屏的取值，与横条相同。
 */
export function QuotaBurn({ pace, geometry, level, now, ...meter }: {
  pace: QuotaPace; geometry: BurnGeometry; level: QuotaLevel | 'stale'; now: number;
} & HTMLAttributes<HTMLDivElement>) {
  const [probe, setProbe] = useState<number | null>(null);
  const { now: at, end, left, leftAtEnd } = geometry;
  const read = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // 过去的读数来源没给，不编：指到左边时停在现在。
    if (box.width > 0) setProbe(Math.min(1, Math.max(at, (event.clientX - box.left) / box.width)));
  };
  const leftAt = (x: number) => (x >= end ? leftAtEnd : left + (leftAtEnd - left) * ((x - at) / (end - at)));
  const shown = probe ?? at;
  const start = pace.windowStartAt as number;
  const time = start + shown * ((pace.resetsAt as number) - start);
  return (
    <div {...meter} className="quota-burn" data-level={level} data-tone={pace.status} data-probing={probe !== null || undefined}
      onPointerMove={read} onPointerDown={read} onPointerLeave={() => setProbe(null)} onPointerCancel={() => setProbe(null)}>
      <div className="quota-burn-plot" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
          <path className="quota-burn-area" d={`M0 0 L${at * 100} ${(1 - left) * 100} V100 H0 Z`} />
          <path className="quota-burn-past" d={`M0 0 L${at * 100} ${(1 - left) * 100}`} />
          <path className="quota-burn-ahead" d={`M${at * 100} ${(1 - left) * 100} L${end * 100} ${(1 - leftAtEnd) * 100}`} />
        </svg>
        {end < 1 && <i className="quota-burn-dry" style={{ left: percent(end) }} />}
        <i className="quota-burn-dot" style={{ left: percent(at), top: percent(1 - left) }} />
        <span className="quota-burn-probe" style={{ transform: `translateX(${percent(shown)})` }}>
          <i style={{ top: percent(1 - leftAt(shown)) }} />
        </span>
        <span className="quota-burn-tip" style={{ left: percent(shown), transform: `translateX(-${percent(shown)})` }}>
          {nearClock(new Date(time), now)}<b>{t(probe === null || probe === at ? 'quota.burn.left' : 'quota.burn.leftAbout', { n: Math.round(leftAt(shown) * 100) })}</b>
        </span>
      </div>
      <div className="quota-burn-axis" aria-hidden="true">
        <span style={{ left: percent(at), transform: `translateX(-${percent(at)})` }} data-late={at > 0.8 || undefined}>{t('quota.burn.now')}</span>
        <span>{t('quota.burn.reset')}</span>
      </div>
    </div>
  );
}
