import { useCallback, useRef } from 'react';

import { beginRequest, isCurrentRequest } from '../utils/contracts/statsQuery';
import { reportError } from '../utils/reportError';

/**
 * 「乐观保存」：先写本地，再调后端；**只有仍是当前这一次保存时**才接受响应、回滚或收尾。
 *
 * 各处设置（预算、用量异常、额度提醒、报告提醒）此前各写一遍这段，规则完全一样：
 *
 * 1. 先用新值覆盖本地（用户点一下立刻看到结果）；
 * 2. 响应回来时若已被更晚的一次保存顶掉，就什么都不做——否则旧响应会把新值盖回去；
 * 3. 失败时同样先判断世代，再决定是否回滚旧值、是否报错；
 * 4. `saving` 的复位也只归当前世代。
 *
 * 第 2、3 条是这段代码存在的理由：没有世代判断，快速连点时界面会闪回旧值，而这种抖动不会有任何
 * 测试变红。`saving` / `error` 的状态由调用方持有——它们同时被各 hook 的读取路径使用。
 */
export interface OptimisticSaveOptions<T> {
  /** 当前值，失败时回滚用。 */
  settings: T;
  setSettings: (next: T) => void;
  setSaving: (saving: boolean) => void;
  setError: (message: string) => void;
  /** 真正写后端的那一步（各 hook 自己的 `invoke`）。 */
  run: (next: T) => Promise<unknown>;
  /** 把响应解析成新值：后端可能补默认值，所以以响应为准而不是以入参为准。 */
  parse: (response: unknown) => T;
  /** 失败时给用户看的一句话。 */
  failureMessage: string;
  /** 诊断上下文标签。 */
  context: string;
}

export function useOptimisticSave<T>(options: OptimisticSaveOptions<T>): (next: T) => Promise<boolean> {
  const generation = useRef(0);
  const latest = useRef(options);
  latest.current = options;

  return useCallback(async (next: T) => {
    const requestId = beginRequest(generation);
    const isCurrent = () => isCurrentRequest(generation, requestId);
    const previous = latest.current.settings;
    latest.current.setSettings(next);
    latest.current.setSaving(true);
    latest.current.setError('');
    try {
      const response = await latest.current.run(next);
      if (isCurrent()) latest.current.setSettings(latest.current.parse(response));
      return true;
    } catch (cause) {
      reportError(cause, latest.current.context);
      if (!isCurrent()) return false;
      latest.current.setSettings(previous);
      latest.current.setError(latest.current.failureMessage);
      return false;
    } finally {
      if (isCurrent()) latest.current.setSaving(false);
    }
  }, []);
}
