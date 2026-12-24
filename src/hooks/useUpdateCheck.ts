import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { UpdateCheckStatus } from '../types/updateCheck';
import { dismissedUpdateStore, hasUpdate, parseUpdateCheckStatus, shouldShowUpdateNotice } from '../utils/updateCheck';
import { useNativeEvents } from './useNativeEvents';

// 顶栏提示与设置里的那一行各用一次这个 hook，读的是同一份状态：一处改了开关或查到新版本，
// 另一处跟着变。
let snapshot: UpdateCheckStatus | null = null;
const listeners = new Set<() => void>();

function publish(next: UpdateCheckStatus | null) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const getSnapshot = () => snapshot;

/** 调一条回状态的命令并发布结果；失败或回包不认识时保持原状态。包一层 async 接住同步抛错。 */
async function run(command: string, args?: Record<string, unknown>): Promise<boolean> {
  try {
    const next = parseUpdateCheckStatus(await (async () => invoke<unknown>(command, args))());
    if (!next) return false;
    publish(next);
    return true;
  } catch {
    return false;
  }
}

/** 仅测试用：清掉模块级状态。 */
export function resetUpdateCheckForTest() {
  publish(null);
}

/**
 * 顶栏此刻是否有新版本提示可看。只订阅、不读后端：读取由 `UpdateNotice` 里的 `useUpdateCheck` 做，
 * 窄窗口把提示收进菜单时，菜单按钮据此画一个小圆点。
 */
export function useUpdateNoticeVisible(): boolean {
  const status = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const dismissedVersion = useSyncExternalStore(
    dismissedUpdateStore.subscribe, dismissedUpdateStore.getSnapshot, dismissedUpdateStore.getSnapshot,
  );
  return shouldShowUpdateNotice(status, dismissedVersion);
}

/**
 * 新版本提示的状态与动作。检查本身由后端按自己的节奏做（启动后一次、之后每天至多一次），
 * 这里只读结果：挂载时读一次，后端查到变化时发 `update-check-updated` 再读一次。
 */
export function useUpdateCheck() {
  const status = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const dismissedVersion = useSyncExternalStore(
    dismissedUpdateStore.subscribe, dismissedUpdateStore.getSnapshot, dismissedUpdateStore.getSnapshot,
  );
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void run('get_update_check_status');
  }, []);

  useNativeEvents(async () => {
    const { listen } = await import('@tauri-apps/api/event');
    return listen('update-check-updated', () => { void run('get_update_check_status'); });
  }, []);

  const setEnabled = useCallback(async (enabled: boolean) => {
    setSaving(true);
    try {
      await run('set_update_check_enabled', { enabled });
    } finally {
      setSaving(false);
    }
  }, []);

  const checkNow = useCallback(async () => {
    setChecking(true);
    try {
      await run('check_app_update_now');
    } finally {
      setChecking(false);
    }
  }, []);

  /** 「这个版本不再提醒」。 */
  const dismiss = useCallback(() => {
    if (snapshot?.latestVersion) dismissedUpdateStore.set(snapshot.latestVersion);
  }, []);
  /** 收回「不再提醒」。 */
  const restore = useCallback(() => dismissedUpdateStore.clear(), []);

  /** 在系统浏览器里打开发布页；后端打不开时退回让窗口自己开这个链接。 */
  const openReleasePage = useCallback(async () => {
    const current = snapshot;
    if (!hasUpdate(current)) return;
    try {
      await (async () => invoke('open_update_release_page'))();
    } catch {
      window.open(current.releaseUrl, '_blank', 'noopener,noreferrer');
    }
  }, []);

  return { status, dismissedVersion, checking, saving, setEnabled, checkNow, dismiss, restore, openReleasePage };
}
