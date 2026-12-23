import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_SETTINGS, type AppSettings, type ShowMessage } from '../types';
import { beginRequest } from '../utils/contracts/statsQuery';
import { t } from '../i18n';

const SAVE_DELAY_MS = 600;
/** 保存前重读设置最多等这么久；读不到就告诉用户，不无限等。 */
const SETTINGS_READ_WAIT_MS = 2000;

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
  /** 保存成功后的提示与连带刷新；`before` 是这次保存之前已知的设置，`sent` 是交给后端的整份设置。 */
  onSaved: (result: SettingsSaveResult, before: AppSettings, sent: AppSettings) => Promise<void>;
}

const isEmpty = (edits: Partial<AppSettings>) => Object.keys(edits).length === 0;

/**
 * 设置的唯一读写入口：立即保存（开关）与延迟保存（滑块）走同一条路。
 *
 * `save_settings` 收整份对象，后端按「与内存里那份不同的字段」合并，所以整份里只要有一个字段是旧值，
 * 就会把托盘、挂件或关窗刚改的值写回去。这里因此只记用户改过的字段，每次保存前重新读一次设置，
 * 把改动叠上去再提交；读不到就不提交，改动留着等重试。
 *
 * 界面显示 = 最近一次采用的后端设置 + 正在提交的改动 + 还没提交的改动。
 */
export function useSettingsEdits(props: UseSettingsEditsProps) {
  const propsRef = useRef(props);
  propsRef.current = props;
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const baseRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const editsRef = useRef<Partial<AppSettings>>({});
  const sendingRef = useRef<Partial<AppSettings>>({});
  const timerRef = useRef<number | null>(null);
  const savingCount = useRef(0);
  const saveQueue = useRef<Promise<SaveOutcome>>(Promise.resolve({ saved: true }));
  /** 读取与写入共用一个序号：晚回来的旧读取不得盖掉更新的结果。 */
  const requestSeq = useRef(0);
  const adoptedSeq = useRef(0);

  const show = useCallback(() => {
    setAppSettings({ ...baseRef.current, ...sendingRef.current, ...editsRef.current });
  }, []);

  const readSettings = useCallback(async () => {
    const seq = beginRequest(requestSeq);
    const loaded = await invoke<AppSettings>('get_settings');
    if (seq < adoptedSeq.current) return;
    adoptedSeq.current = seq;
    baseRef.current = loaded;
    show();
  }, [show]);

  const readSettingsInTime = useCallback(async () => {
    let timer = 0;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error(t('settingsHook.read.settingsTimeout'))), SETTINGS_READ_WAIT_MS);
    });
    try {
      await Promise.race([readSettings(), timeout]);
    } finally {
      window.clearTimeout(timer);
    }
  }, [readSettings]);

  const loadSettings = useCallback(async (silent = false): Promise<boolean> => {
    try {
      await readSettings();
      return true;
    } catch (err) {
      if (!silent) propsRef.current.showMessage('error', t('settingsHook.read.settingsFailed', { error: String(err) }));
      return false;
    }
  }, [readSettings]);

  /** 采用一次写入的返回值。写入期间又发出过读取时，两边新旧分不清：先保住写入的字段，再读一次为准。 */
  const adoptWritten = useCallback((seq: number, saved: AppSettings, fields: Partial<AppSettings>) => {
    const newest = requestSeq.current === seq;
    baseRef.current = newest ? saved : { ...baseRef.current, ...fields };
    adoptedSeq.current = Math.max(adoptedSeq.current, seq);
    show();
    if (!newest) void loadSettings(true);
  }, [loadSettings, show]);

  /** 用专用命令改某几项设置（后端返回整份设置）。 */
  const writeSettings = useCallback(async (fields: Partial<AppSettings>, write: () => Promise<AppSettings>) => {
    const seq = beginRequest(requestSeq);
    adoptWritten(seq, await write(), fields);
  }, [adoptWritten]);

  /** 别的入口已经存好的字段：直接并入已知设置。 */
  const noteSavedFields = useCallback((fields: Partial<AppSettings>) => {
    baseRef.current = { ...baseRef.current, ...fields };
    show();
  }, [show]);

  const submitEdits = useCallback(async (previous: SaveOutcome): Promise<SaveOutcome> => {
    // 排队期间改动已被前一次保存一起带走：结果就是那一次的结果。
    if (isEmpty(editsRef.current)) return { saved: previous.saved };
    const before = baseRef.current;
    try {
      await readSettingsInTime();
    } catch (err) {
      propsRef.current.showMessage('error', t('settingsHook.save.heldForRetry', { error: String(err) }));
      return { saved: false };
    }
    const fields = editsRef.current;
    editsRef.current = {};
    sendingRef.current = fields;
    const sent = { ...baseRef.current, ...fields };
    const seq = beginRequest(requestSeq);
    let result: SettingsSaveResult;
    try {
      result = await invoke<SettingsSaveResult>('save_settings', { settings: sent });
    } catch (err) {
      sendingRef.current = {};
      show();
      propsRef.current.showMessage('error', t('settingsHook.save.settingsFailed', { error: String(err) }));
      await readSettingsInTime().catch((readError: unknown) => {
        propsRef.current.showMessage('error', t('settingsHook.read.settingsFailed', { error: String(readError) }));
      });
      return { saved: false };
    }
    sendingRef.current = {};
    adoptWritten(seq, result.settings, fields);
    return { saved: true, followUp: () => propsRef.current.onSaved(result, before, sent) };
  }, [adoptWritten, readSettingsInTime, show]);

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => cancelTimer, [cancelTimer]);

  const saveEdits = useCallback(async (): Promise<boolean> => {
    cancelTimer();
    savingCount.current += 1;
    propsRef.current.onSavingChange(true);
    try {
      saveQueue.current = saveQueue.current.then(submitEdits);
      const { saved, followUp } = await saveQueue.current;
      await followUp?.();
      return saved;
    } finally {
      savingCount.current -= 1;
      propsRef.current.onSavingChange(false);
    }
  }, [cancelTimer, submitEdits]);

  /** 立即保存；还没到时间的滑块改动一起提交。 */
  const saveSettings = useCallback((fields: Partial<AppSettings>): Promise<boolean> => {
    editsRef.current = { ...editsRef.current, ...fields };
    show();
    return saveEdits();
  }, [saveEdits, show]);

  const saveSettingsLater = useCallback((fields: Partial<AppSettings>) => {
    editsRef.current = { ...editsRef.current, ...fields };
    show();
    cancelTimer();
    timerRef.current = window.setTimeout(() => void saveEdits(), SAVE_DELAY_MS);
  }, [cancelTimer, saveEdits, show]);

  /** 提交还没保存的改动：等着定时器的，或上次没读到设置而留下的。没有就什么都不做。 */
  const flushSettings = useCallback(() => {
    const held = savingCount.current === 0 && !isEmpty(editsRef.current);
    if (timerRef.current !== null || held) void saveEdits();
  }, [saveEdits]);

  /** 托盘、挂件等别处改了设置：重读；读到了就顺带重试上次留下的改动。 */
  const reloadAfterExternalChange = useCallback(async () => {
    if (await loadSettings(true) && timerRef.current === null) flushSettings();
  }, [flushSettings, loadSettings]);

  return {
    appSettings,
    loadSettings,
    reloadAfterExternalChange,
    saveSettings,
    saveSettingsLater,
    flushSettings,
    writeSettings,
    noteSavedFields,
  };
}
