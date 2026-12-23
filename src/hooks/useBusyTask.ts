import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { BusyState, ShowMessage } from '../types';
import type { ConfirmationRequest, RequestConfirmation } from '../utils/confirmation';

export interface BusyTaskProps {
  showMessage: ShowMessage;
  confirm: RequestConfirmation;
  setBusy: Dispatch<SetStateAction<BusyState>>;
}

export interface BusyTask {
  busy: keyof BusyState;
  /** 先问用户；不确认就什么都不做。 */
  confirm?: ConfirmationRequest;
  /** 用户没确认时的提示；不给就不提示。 */
  cancelled?: string;
  /** 出错时弹给用户的话。 */
  failure: (error: unknown) => string;
  run: () => Promise<void>;
}

/**
 * 主窗口里「确认 → 全局忙碌 → 执行 → 出错提示 → 复位忙碌」的唯一写法；返回是否执行成功。
 * 与 `useBusyAction` 的区别：那边的忙碌与错误归单张卡片，这里用整窗共享的 `BusyState` 与全局提示。
 */
export function useBusyTask({ showMessage, confirm, setBusy }: BusyTaskProps) {
  return useCallback(async (task: BusyTask): Promise<boolean> => {
    if (task.confirm && !(await confirm(task.confirm))) {
      if (task.cancelled) showMessage('info', task.cancelled);
      return false;
    }
    setBusy((previous) => ({ ...previous, [task.busy]: true }));
    try {
      await task.run();
      return true;
    } catch (error) {
      showMessage('error', task.failure(error));
      return false;
    } finally {
      setBusy((previous) => ({ ...previous, [task.busy]: false }));
    }
  }, [confirm, setBusy, showMessage]);
}
