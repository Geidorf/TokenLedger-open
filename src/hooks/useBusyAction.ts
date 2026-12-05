import { useCallback, useState } from 'react';
import { userFacingErrorText } from '../utils/errorText';

/**
 * 「带忙碌态的异步操作」的唯一实现。
 *
 * `LocalBackupCard` 与 `PeerSyncCard` 此前各写一份逐字相同的十五行：进门前看
 * `busy`/`isActive`、置忙碌、清空 error/note、跑任务、出错转成给用户看的话、
 * finally 复位忙碌。
 *
 * 这段重复的代价不是行数——是**两处行为会漂开**：比如有人给其中一处加上
 * 「卸载后不再 setState」，另一处不会跟着改，而那种问题只在快速切页时出现、不报错。
 *
 * 为什么连 `setError` / `setNote` 一起导出：两张卡片在 `run` 之外还要直接写这两个值
 * （`LocalBackupCard` 的 `refresh` 出错、导出成功后写完成提示、读取自动备份状态后写
 * error 或 note）。只导出 `run` 会逼调用方再养一份 state，那就成了「收拢后又多一份」。
 *
 * `isActive` 由调用方传：两张卡片都用它表示「卡片当前是否可见/挂载」，语义一致，
 * 但判定方式各自不同（一个只看 props、一个还额外清密码），所以不收进 hook。
 */
export function useBusyAction<Busy extends string>(isActive: boolean) {
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const run = useCallback(
    async <T,>(action: Busy, task: () => Promise<T>): Promise<T | undefined> => {
      if (busy || !isActive) return undefined;
      setBusy(action);
      setError('');
      setNote('');
      try {
        return await task();
      } catch (cause) {
        setError(userFacingErrorText(cause));
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [busy, isActive],
  );

  return { busy, error, note, setBusy, setError, setNote, run };
}

export default useBusyAction;
