import { useEffect, useRef, useState } from 'react';

export type QuotaSnapshotAction = { kind: 'provider'; providerId: string } | { kind: 'all' } | null;

export interface UseQuotaSnapshotActionsProps {
  /** 上层正在保存设置时，快照删除入口一律锁住。 */
  settingsBusy: boolean;
  onDeleteQuotaProvider: (providerId: string, scope: string) => Promise<boolean> | void;
  onClearQuotaSnapshots: () => Promise<boolean> | void;
}

/**
 * 云端额度快照删除这一摊：当前在途的删除动作、防重复提交锁，以及动作结束后
 * 把键盘焦点还给触发按钮。失败提示由上层删除流程负责，本地只释放锁与恢复入口。
 */
export function useQuotaSnapshotActions({
  settingsBusy,
  onDeleteQuotaProvider,
  onClearQuotaSnapshots,
}: UseQuotaSnapshotActionsProps) {
  const [activeQuotaSnapshotAction, setActiveQuotaSnapshotAction] = useState<QuotaSnapshotAction>(null);
  const [quotaSnapshotFocusRestoreVersion, setQuotaSnapshotFocusRestoreVersion] = useState(0);
  const quotaSnapshotActionInFlightRef = useRef(false);
  const quotaSnapshotFocusTargetRef = useRef<HTMLButtonElement | null>(null);
  const quotaSectionMountedRef = useRef(true);

  useEffect(() => {
    if (settingsBusy || activeQuotaSnapshotAction !== null) return;

    const target = quotaSnapshotFocusTargetRef.current;
    quotaSnapshotFocusTargetRef.current = null;
    if (!target?.isConnected || target.disabled) return;

    const activeElement = document.activeElement;
    if (activeElement === document.body || activeElement === document.documentElement || activeElement === null) {
      target.focus({ preventScroll: true });
    }
  }, [activeQuotaSnapshotAction, settingsBusy, quotaSnapshotFocusRestoreVersion]);

  useEffect(() => {
    quotaSectionMountedRef.current = true;
    return () => {
      quotaSectionMountedRef.current = false;
      quotaSnapshotFocusTargetRef.current = null;
    };
  }, []);

  const beginQuotaSnapshotAction = (trigger: HTMLButtonElement) => {
    if (settingsBusy || quotaSnapshotActionInFlightRef.current) return false;
    quotaSnapshotActionInFlightRef.current = true;
    quotaSnapshotFocusTargetRef.current = document.activeElement === trigger ? trigger : null;
    return true;
  };

  const settleQuotaSnapshotAction = () => {
    quotaSnapshotActionInFlightRef.current = false;
    if (quotaSectionMountedRef.current) {
      setActiveQuotaSnapshotAction(null);
      setQuotaSnapshotFocusRestoreVersion((version) => version + 1);
    }
  };

  const runDeleteQuotaSnapshot = async (providerId: string, scope: string, trigger: HTMLButtonElement) => {
    if (!beginQuotaSnapshotAction(trigger)) return;
    setActiveQuotaSnapshotAction({ kind: 'provider', providerId });
    try {
      await onDeleteQuotaProvider(providerId, scope);
    } catch {
      // 失败提示由上层删除流程负责，本地只需释放动作锁与恢复入口。
    } finally {
      settleQuotaSnapshotAction();
    }
  };

  const runClearQuotaSnapshots = async (trigger: HTMLButtonElement) => {
    if (!beginQuotaSnapshotAction(trigger)) return;
    setActiveQuotaSnapshotAction({ kind: 'all' });
    try {
      await onClearQuotaSnapshots();
    } catch {
      // 失败提示由上层删除流程负责，本地只需释放动作锁与恢复入口。
    } finally {
      settleQuotaSnapshotAction();
    }
  };

  const providerBusy = (providerId: string) =>
    activeQuotaSnapshotAction?.kind === 'provider' && activeQuotaSnapshotAction.providerId === providerId;

  return {
    /** 任一快照删除动作在途。 */
    busy: activeQuotaSnapshotAction !== null,
    /** 「删除全部」在途。 */
    allBusy: Boolean(activeQuotaSnapshotAction?.kind === 'all'),
    /** 某个来源的快照删除在途。 */
    providerBusy,
    runDelete: runDeleteQuotaSnapshot,
    runClear: runClearQuotaSnapshots,
  };
}
