import type { HTMLAttributes } from 'react';
import type { BudgetLevel } from '../utils/contracts/budget';
import type { QuotaLevel } from '../utils/quotaOverview';
import { meterFillTransform } from '../utils/motion';

interface MeterProps extends HTMLAttributes<HTMLSpanElement> {
  /** 0–100，超出按两端算。 */
  percent: number;
  /** 告急、偏紧、超限换填充色；读数过期或不可得时褪成灰。 */
  level?: QuotaLevel | BudgetLevel | 'stale';
  /** 属于某个 Agent 的横条，用它在全页统一的颜色。 */
  fill?: string;
}

/**
 * 一个读数的一条横条：换了读数就滑到新位置，不触发排版。
 * 高度与位置由调用方的类给；装饰写 aria-hidden，要读出来的写 role 与取值。
 */
export function Meter({ percent, level, fill, className, ...track }: MeterProps) {
  return (
    <span {...track} className={`tl-meter ${className}`} data-level={level}>
      <i style={{ transform: meterFillTransform(percent), background: fill }} />
    </span>
  );
}
