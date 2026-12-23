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
  /** 忙碌（含保存后的连带刷新）与正在提交分开计数：刷新额度时留下的改动仍可重试。 */
  const busyCount = useRef(0);
  const submitCount = useRef(0);
  const saveQueue = useRef<Promise<SaveOutcome>>(Promise.resolve({ saved: true }));
  /** 读取与写入共用一个序号：晚回来的旧读取不得盖掉更新的结果。 */
  const requestSeq = useRef(0);
  const adoptedSeq = useRef(0);
  /** 已采用、还没被任何一次提交用掉的读取；每次成功读取最多换来一次自动重试。 */
  const unusedRead = useRef<number | null>(null);
  const retryHeldRef = useRef<() => void>(() => {});

  const show = useCallback(() => {
    setAppSettings({ ...baseRef.current, ...sendingRef.current, ...editsRef.current });
  }, []);

  /** 读一次设置；已被更新的结果取代时返回 false。 */
  const readSettings = useCallback(async (): Promise<boolean> => {
    const seq = beginRequest(requestSeq);
    const loaded = await invoke<AppSettings>('get_settings');
    if (seq <= adoptedSeq.current) return false;
    adoptedSeq.current = seq;
    baseRef.current = loaded;
    unusedRead.current = seq;
    show();
    retryHeldRef.current();
    return true;
  }, [show]);

  const readSettingsInTime = useCallback(async () => {
    const readUntilAdopted = async () => {
      let adopted = false;
      while (!adopted) adopted = await readSettings();
    };
    let timer = 0;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error(t('settingsHook.read.settingsTimeout'))), SETTINGS_READ_WAIT_MS);
    });
    try {
      await Promise.race([readUntilAdopted(), timeout]);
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

  /** 采用一次写入的返回值。写入期间又发出过读取时，两边新旧分不清：先保住写入的字段，作废那些读取，再读一次为准。 */
  const adoptWritten = useCallback((seq: number, saved: AppSettings, fields: Partial<AppSettings>) => {
    const newest = requestSeq.current === seq;
    baseRef.current = newest ? saved : { ...baseRef.current, ...fields };
    adoptedSeq.current = requestSeq.current;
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

  const submitEdits = useCallback(async (previous: SaveOutcome, retry: boolean): Promise<SaveOutcome> => {
    // 排队期间改动已被前一次保存一起带走：结果就是那一次的结果。
    if (isEmpty(editsRef.current)) return { saved: previous.saved };
    const before = baseRef.current;
    // 自动重试直接用触发它的那次读取：再读一次的话，慢的后端会一直超时、一直重试。
    const justRead = retry && unusedRead.current === requestSeq.current;
    unusedRead.current = null;
    try {
      if (!justRead) await readSettingsInTime();
    } catch (err) {
      propsRef.current.showMessage('error', t('settingsHook.save.heldForRetry', { error: String(err) }));
      return { saved: false };
    }
    unusedRead.current = null;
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

  const saveEdits = useCallback(async (retry = false): Promise<boolean> => {
    cancelTimer();
    busyCount.current += 1;
    submitCount.current += 1;
    propsRef.current.onSavingChange(true);
    try {
      saveQueue.current = saveQueue.current.then((previous) => submitEdits(previous, retry));
      const { saved, followUp } = await saveQueue.current;
      submitCount.current -= 1;
      retryHeldRef.current();
      await followUp?.();
      return saved;
    } finally {
      busyCount.current -= 1;
      propsRef.current.onSavingChange(busyCount.current > 0);
    }
  }, [cancelTimer, submitEdits]);

  /** 有上次留下的改动，且没有定时器或提交会带走它。 */
  const hasHeldEdits = useCallback(() => (
    timerRef.current === null && submitCount.current === 0 && !isEmpty(editsRef.current)
  ), []);

  retryHeldRef.current = () => {
    if (unusedRead.current !== null && hasHeldEdits()) void saveEdits(true);
  };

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
    if (timerRef.current !== null || hasHeldEdits()) void saveEdits();
  }, [hasHeldEdits, saveEdits]);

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
