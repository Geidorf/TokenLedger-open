import { useState } from 'react';
import type { CustomDateRange, RangeKey } from '../types';
import { sameCustomRange } from '../utils/frontendContracts';

export interface RangeFrame {
  range: RangeKey;
  customRange: CustomDateRange | null;
  /** 范围以外、换了也先留着旧帧的筛选（如项目），写成一个可比较的串。 */
  filter?: string;
}

interface HeldFrameQuery extends RangeFrame {
  /** 范围以外的查询身份（作用域、设备、账户）；一变就丢掉旧帧，不把上一查询的数据标成当前的。 */
  identity: string;
  /** 加载真的失败了：照常显示错误，不拿旧帧顶替。 */
  failed: boolean;
}

/**
 * 切到还没有结果的范围时留住刚才那一帧，图表实例不跟着卸载重建（R-46，T10.181 / T10.201）。
 *
 * `current` 是当前查询的结果，还没有就传 null；调用方要 memo，否则每次渲染都算换帧。只有「同一身份下
 * 范围或筛选变了、也没失败」才留；都没变而结果被清空（如换账户）同样丢掉。帧里带着自己的范围，调用方据此
 * 写明下方仍是哪一段。`held` 为真时 `frame` 是旧帧。
 */
export function useHeldFrame<F extends RangeFrame>(
  current: F | null,
  { identity, failed, range, customRange, filter }: HeldFrameQuery,
): { frame: F | null; held: boolean } {
  const [shown, setShown] = useState<{ frame: F; identity: string } | null>(null);
  const held = !current
    && !failed
    && shown !== null
    && shown.identity === identity
    && (shown.frame.range !== range || !sameCustomRange(shown.frame.customRange, customRange) || shown.frame.filter !== filter);
  const frame = current ?? (held ? shown.frame : null);
  if (frame !== (shown?.frame ?? null) || (shown && shown.identity !== identity)) {
    setShown(frame && { frame, identity });
  }
  return { frame, held };
}
