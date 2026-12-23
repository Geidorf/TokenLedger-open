import { useCallback, useRef, useState } from 'react';
import { userFacingErrorText } from '../utils/errorText';

/**
 * 「带忙碌态的异步操作」的唯一实现。
 *
 * 设置卡片与网关各页此前各写一份几乎逐字相同的 `run`：进门前看 `busy`、置忙碌、
 * 清空 error（与 note）、跑任务、出错转成给用户看的话、`finally` 复位忙碌。
 *
 * 这段重复的代价不是行数——是**几处行为会漂开**：比如有人给其中一处加上
 * 「卸载后不再 setState」，其余几处不会跟着改，而那种问题只在快速切页时出现、不报错。
 *
 * 三个可选项对应真实差异，不是一刀切：
 *
 * - `isActive`：卡片当前是否可见/挂载。`LocalBackupCard` 与 `PeerSyncCard` 有这个概念
 *   （后者还额外清密码），另外两张没有，所以由调用方传，默认 `true`。
 * - `withNote`：是否需要一条「成功提示」。`DatabaseHealthCard` 只报错误、不报成功，
 *   多养一个永远为空的 `note` 会让人以为它有成功态。
 * - `onError`：失败不在卡片内显示、而是弹提示的页面（网关各页）传它；传了以后错误只交给它，
 *   返回的 `error` 不再变化。第二个参数是动作名，同一处的几个动作要用不同措辞时用。
 *
 * `run` 的身份只随 `isActive` 变，可以放进 `useEffect` / `useCallback` 的依赖；忙碌时再次调用
 * 直接返回 `undefined`，同一次渲染里连点两下也只执行一次。
 *
 * `setError` / `setNote` 一起导出：任务体内部还要直接写它们（`PeerSharedUsageCard` 的
 * 「拉到几条」、`LocalBackupCard` 的导出完成提示）。只导出 `run` 会逼调用方再养一份 state。
 * `setBusy` 不导出：各处都只在 `run` 内部用它，解构出来会触发 `TS6133`。
 */
export function useBusyAction<Busy extends string>(options: {
  isActive?: boolean;
  withNote?: boolean;
  onError?: (message: string, action: Busy) => void;
} = {}) {
  const { isActive = true, withNote = true, onError } = options;
  const running = useRef(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const run = useCallback(
    async <T,>(action: Busy, task: () => Promise<T>): Promise<T | undefined> => {
      if (running.current || !isActive) return undefined;
      running.current = true;
      setBusy(action);
      setError('');
      if (withNote) setNote('');
      try {
        return await task();
      } catch (cause) {
        const message = userFacingErrorText(cause);
        if (onErrorRef.current) onErrorRef.current(message, action);
        else setError(message);
        return undefined;
      } finally {
        running.current = false;
        setBusy(null);
      }
    },
    [isActive, withNote],
  );

  // 包一层 useCallback：`useState` 的 setter 本来引用稳定，但调用方把它放进
  // `useCallback` 的依赖数组时，裸 setter 会被 react-hooks/exhaustive-deps 当成
  // 「每次渲染都变」而报缺失依赖。包过之后引用稳定、ESLint 也认。
  const setErrorStable = useCallback((value: string) => setError(value), []);
  const setNoteStable = useCallback((value: string) => setNote(value), []);

  return { busy, error, note, setError: setErrorStable, setNote: setNoteStable, run };
}
