import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsChanges, type ShowMessage } from '../types';
import { beginRequest } from '../utils/contracts/statsQuery';
import { t } from '../i18n';
import { causeText } from '../utils/errorText';

const SAVE_DELAY_MS = 600;

export interface SettingsSaveResult {
  message: string;
  settings: AppSettings;
  quotaCleanupPending?: boolean;
  wallpaperWarning?: string;
}

interface SaveOutcome {
  saved: boolean;
  /** 保存成功后的提示与连带刷新；额度读取可能要几十秒，所以放在保存队列之外执行。 */
  followUp?: () => Promise<void>;
}

interface UseSettingsEditsProps {
  showMessage: ShowMessage;
  onSavingChange: (saving: boolean) => void;
  /** 保存成功后的提示与连带刷新；`before` 是这次保存之前已知的设置。 */
  onSaved: (result: SettingsSaveResult, before: AppSettings) => Promise<void>;
}

/**
 * 设置的唯一读写入口：立即保存（开关）与延迟保存（滑块）走同一条路。
 *
 * 只记用户改过的字段，`save_settings` 也只收这些字段，由后端叠到磁盘上的最新设置；
 * 界面手里的其他值再旧也不会写回去。读取只管显示。
 *
 * 界面显示 = 最近一次采用的后端设置 + 正在提交的改动 + 还没提交的改动。
 */
export function useSettingsEdits(props: UseSettingsEditsProps) {
  const propsRef = useRef(props);
  propsRef.current = props;
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const baseRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const editsRef = useRef<SettingsChanges>({});
  const sendingRef = useRef<SettingsChanges>({});
  const timerRef = useRef<number | null>(null);
  const unfinished = useRef(0);
  const saveQueue = useRef<Promise<SaveOutcome>>(Promise.resolve({ saved: true }));
  /** 读取与写入共用一个序号：晚回来的旧读取不得盖掉更新的结果。 */
  const requestSeq = useRef(0);
  const adoptedSeq = useRef(0);

  const show = useCallback(() => {
    setAppSettings({ ...baseRef.current, ...sendingRef.current, ...editsRef.current });
  }, []);

  const loadSettings = useCallback(async (silent = false): Promise<boolean> => {
    const seq = beginRequest(requestSeq);
    try {
      const loaded = await invoke<AppSettings>('get_settings');
      if (seq > adoptedSeq.current) {
        adoptedSeq.current = seq;
        baseRef.current = loaded;
        show();
      }
      return true;
    } catch (err) {
      if (!silent) propsRef.current.showMessage('error', t('settingsHook.read.settingsFailed', { error: causeText(err) }));
      return false;
    }
  }, [show]);

  /** 采用一次写入的返回值。写入期间又发出过读取时，两边新旧分不清：先保住写入的字段，作废那些读取，再读一次为准。 */
  const adoptWritten = useCallback((seq: number, saved: AppSettings, fields: Partial<AppSettings>) => {
    const newest = requestSeq.current === seq;
    baseRef.current = newest ? saved : { ...baseRef.current, ...fields };
    adoptedSeq.current = requestSeq.current;
    show();
    if (!newest) void loadSettings(true);
  }, [loadSettings, show]);

  /** 忙碌只在第一项开始时置上，最后一项（含连带刷新）结束后才放开。 */
  const whileBusy = useCallback(async <T,>(run: () => Promise<T>): Promise<T> => {
    unfinished.current += 1;
    if (unfinished.current === 1) propsRef.current.onSavingChange(true);
    try {
      return await run();
    } finally {
      unfinished.current -= 1;
      if (unfinished.current === 0) propsRef.current.onSavingChange(false);
    }
  }, []);

  /** 用专用命令改某几项设置（后端返回整份设置）。 */
  const writeSettings = useCallback((fields: Partial<AppSettings>, write: () => Promise<AppSettings>) => (
    whileBusy(async () => {
      const seq = beginRequest(requestSeq);
      adoptWritten(seq, await write(), fields);
    })
  ), [adoptWritten, whileBusy]);

  /** 别的入口已经存好的字段：直接并入已知设置。 */
  const noteSavedFields = useCallback((fields: Partial<AppSettings>) => {
    baseRef.current = { ...baseRef.current, ...fields };
    show();
  }, [show]);

  const submitEdits = useCallback(async (previous: SaveOutcome): Promise<SaveOutcome> => {
    const changes = editsRef.current;
    // 排队期间改动已被前一次保存一起带走：结果就是那一次的结果。
    if (Object.keys(changes).length === 0) return { saved: previous.saved };
    const before = baseRef.current;
    editsRef.current = {};
    sendingRef.current = changes;
    const seq = beginRequest(requestSeq);
    try {
      const result = await invoke<SettingsSaveResult>('save_settings', { changes });
      sendingRef.current = {};
      adoptWritten(seq, result.settings, changes);
      return { saved: true, followUp: () => propsRef.current.onSaved(result, before) };
    } catch (err) {
      sendingRef.current = {};
      show();
      propsRef.current.showMessage('error', t('settingsHook.save.settingsFailed', { error: causeText(err) }));
      void loadSettings(true);
      return { saved: false };
    }
  }, [adoptWritten, loadSettings, show]);

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => cancelTimer, [cancelTimer]);

  const saveEdits = useCallback((): Promise<boolean> => {
    cancelTimer();
    return whileBusy(async () => {
      saveQueue.current = saveQueue.current.then(submitEdits);
      const { saved, followUp } = await saveQueue.current;
      await followUp?.();
      return saved;
    });
  }, [cancelTimer, submitEdits, whileBusy]);

  const addEdits = useCallback((changes: SettingsChanges) => {
    editsRef.current = { ...editsRef.current, ...changes };
    show();
  }, [show]);

  /** 立即保存；还没到时间的滑块改动一起提交。 */
  const saveSettings = useCallback((changes: SettingsChanges): Promise<boolean> => {
    addEdits(changes);
    return saveEdits();
  }, [addEdits, saveEdits]);

  const saveSettingsLater = useCallback((changes: SettingsChanges) => {
    addEdits(changes);
    cancelTimer();
    timerRef.current = window.setTimeout(() => void saveEdits(), SAVE_DELAY_MS);
  }, [addEdits, cancelTimer, saveEdits]);

  /** 马上提交还在等定时器的改动；没有就什么都不做。 */
  const flushSettings = useCallback(() => {
    if (timerRef.current !== null) void saveEdits();
  }, [saveEdits]);

  return {
    appSettings,
    loadSettings,
    saveSettings,
    saveSettingsLater,
    flushSettings,
    writeSettings,
    noteSavedFields,
  };
}
