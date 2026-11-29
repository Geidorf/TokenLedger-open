import { useCallback, useEffect, useRef, useState } from 'react';
import { parsePriceTableStatus } from '../utils/priceTableStatus';
import { isRecord } from '../utils/typeGuards';
import { invoke } from '@tauri-apps/api/core';
import {
  resolveWallpaperConsentSettings,
} from '../utils/frontendContracts';
import {
  AppSettings,
  CloudStatus,
  DbInfo,
  DEFAULT_SETTINGS,
  ModelsDevCandidate,
  ToastType,
} from '../types';
import type { RequestConfirmation } from '../utils/confirmation';
import { t } from '../i18n';

interface PriceSaveResult {
  message: string;
  saved?: boolean;
  repricing_pending?: boolean;
  warning?: string | null;
}

const PRICE_FIELDS = ['input', 'output', 'cache_input', 'cache_write'] as const;

function mergePendingSettings(
  loaded: AppSettings,
  pending: AppSettings | null,
  base: AppSettings | null,
) {
  if (!pending) return loaded;
  const merged = { ...loaded };
  for (const key of Object.keys(pending) as (keyof AppSettings)[]) {
    if (pending[key] !== base?.[key]) {
      Object.assign(merged, { [key]: pending[key] });
    }
  }
  return merged;
}

function validatePricesConfig(value: unknown): string | null {
  if (!isRecord(value)) return t('settingsHook.invalid.notObject');

  for (const [model, config] of Object.entries(value)) {
    if (!model.trim()) return t('settingsHook.invalid.emptyModel');
    if (!isRecord(config)) return t('settingsHook.invalid.modelNotObject', { model });

    for (const required of ['input', 'output'] as const) {
      if (typeof config[required] !== 'number' || !Number.isFinite(config[required])) {
        return t('settingsHook.invalid.mustBeNumber', { model, field: required });
      }
    }

    for (const field of PRICE_FIELDS) {
      const fieldValue = config[field];
      if (fieldValue === undefined) continue;
      if (typeof fieldValue !== 'number' || !Number.isFinite(fieldValue) || fieldValue < 0) {
        return t('settingsHook.invalid.mustBeNonNegative', { model, field });
      }
    }
  }

  return null;
}

export interface UseSettingsProps {
  showMessage: (type: ToastType, text: string) => void;
  confirm: RequestConfirmation;
  loadStats: () => Promise<void>;
  loadQuotas: () => Promise<boolean | void>;
  loadQuotaSyncStatus: () => Promise<void>;
  cloudStatus: CloudStatus;
  cloudSetup: {
    capabilityVerified: boolean;
    firstSyncCompleted: boolean;
  };
  setSettingsAnchor: (anchor: string | null) => void;
  setBusy: (fn: (p: any) => any) => void;
}

/** 后端 `ensure_editor_revision` 的拒收：编辑器里的表比当前默认价旧。 */
function isStalePriceTableError(error: unknown) {
  return String(error).includes('编辑框里还是第');
}

export function useSettings({
  showMessage,
  confirm,
  loadStats,
  loadQuotas,
  loadQuotaSyncStatus,
  cloudStatus,
  cloudSetup,
  setSettingsAnchor,
  setBusy,
}: UseSettingsProps) {
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [wallpaperError, setWallpaperError] = useState('');
  const [pricesText, setPricesText] = useState('');
  const [pricesError, setPricesError] = useState('');
  const [pricesLoadError, setPricesLoadError] = useState('');
  const [pricesLoading, setPricesLoading] = useState(false);
  const [pricesDirty, setPricesDirty] = useState(false);
  const [dbInfo, setDbInfo] = useState<DbInfo | null>(null);
  const [dbInfoError, setDbInfoError] = useState('');
  const [cleanupDate, setCleanupDate] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [showTotalTokens, setShowTotalTokens] = useState(() => localStorage.getItem('show_total_tokens') === 'true');

  const settingsDebounceTimer = useRef<number | null>(null);
  const pendingSettingsRef = useRef<AppSettings | null>(null);
  const pendingSettingsBaseRef = useRef<AppSettings | null>(null);
  /** 编辑器载入价格表时默认价格表的修订号；保存时交给后端核对，防止把旧默认价当成自定义价格。 */
  const pricesRevisionRef = useRef<number | null>(null);
  const pricesRequestId = useRef(0);

  const toggleTokenMode = useCallback(() => {
    setShowTotalTokens((prev) => {
      const next = !prev;
      localStorage.setItem('show_total_tokens', String(next));
      return next;
    });
  }, []);

  const loadSettings = useCallback(async (silent = false, preservePending = false): Promise<boolean> => {
    try {
      const loaded = await invoke<AppSettings>('get_settings');
      setAppSettings(
        preservePending
          ? mergePendingSettings(loaded, pendingSettingsRef.current, pendingSettingsBaseRef.current)
          : loaded,
      );
      return true;
    } catch (err) {
      if (!silent) showMessage('error', t('settingsHook.read.settingsFailed', { error: String(err) }));
      return false;
    }
  }, [showMessage]);

  const loadPrices = useCallback(async () => {
    const requestId = ++pricesRequestId.current;
    setPricesLoading(true);
    setPricesLoadError('');
    try {
      // 修订号在读表前后各取一次：两次相同才说明这张表就是该修订号的表（修订号只增不减）。
      // 中途有在线更新就重读；一直对不上时记下读表前的修订号，保存会被后端拒收，不会把旧价存成覆盖。
      const readRevision = async () => {
        const status = await Promise.resolve()
          .then(() => invoke<unknown>('get_price_table_status'))
          .catch(() => null);
        return parsePriceTableStatus(status)?.revision ?? null;
      };
      let table: Record<string, unknown> = {};
      let revision: number | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const before = await readRevision();
        table = await invoke<Record<string, unknown>>('get_prices');
        const after = await readRevision();
        revision = before;
        if (before === after) break;
      }
      const nextPricesText = JSON.stringify(table, null, 2);
      if (requestId !== pricesRequestId.current) return;
      pricesRevisionRef.current = revision;
      setPricesText(nextPricesText);
      setPricesDirty(false);
    } catch (err) {
      if (requestId !== pricesRequestId.current) return;
      const errorMessage = t('settingsHook.read.pricesFailed', { error: String(err) });
      setPricesLoadError(errorMessage);
      showMessage('error', errorMessage);
    } finally {
      if (requestId === pricesRequestId.current) setPricesLoading(false);
    }
  }, [showMessage]);

  // 价格表在别处被改（本机备份恢复、扫描发现新模型）后，没有未保存修改的
  // 价格编辑器跟着重读，免得下一次保存把旧整表写回去。
  const pricesDirtyRef = useRef(pricesDirty);
  pricesDirtyRef.current = pricesDirty;
  const reloadCleanPrices = useCallback(() => {
    if (!pricesDirtyRef.current) void loadPrices();
  }, [loadPrices]);

  // 托盘菜单勾选“桌面小组件”、关闭小组件窗口等原生入口改了设置后，
  // 设置页的开关要跟着刷新，不能停在旧值（T10.110）。价格表同理（见上）。
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const install = async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const cleanups = [
          await listen('settings-updated', () => void loadSettings(true)),
          await listen('prices-updated', reloadCleanPrices),
        ];
        const cleanup = () => cleanups.forEach((stop) => stop());
        if (cancelled) cleanup();
        else unlisten = cleanup;
      } catch {
        // 浏览器 fixture 没有原生事件桥。
      }
    };
    void install();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [loadSettings, reloadCleanPrices]);

  const loadDbInfo = useCallback(async () => {
    setDbInfoError('');
    try {
      setDbInfo(await invoke<DbInfo>('get_db_info'));
    } catch (err) {
      const errorMessage = t('settingsHook.read.dbFailed', { error: String(err) });
      setDbInfoError(errorMessage);
      showMessage('error', errorMessage);
    }
  }, [showMessage]);

  const saveAppSettings = useCallback(async (next: AppSettings): Promise<boolean> => {
    setBusy((p: any) => ({ ...p, settings: true }));
    try {
      const res = await invoke<{ message: string; settings: AppSettings; quotaCleanupPending?: boolean; wallpaperWarning?: string }>('save_settings', { settings: next });
      setAppSettings(res.settings);
      setWallpaperError(res.wallpaperWarning || '');
      showMessage(res.wallpaperWarning ? 'warning' : res.quotaCleanupPending ? 'info' : 'success', res.wallpaperWarning || res.message);
      if (
        next.quota_codex_local_enabled !== appSettings.quota_codex_local_enabled
        || next.quota_claude_enabled !== appSettings.quota_claude_enabled
        || next.quota_claude_statusline_enabled !== appSettings.quota_claude_statusline_enabled
        || next.quota_claude_codexbar_enabled !== appSettings.quota_claude_codexbar_enabled
        || next.quota_antigravity_local_enabled !== appSettings.quota_antigravity_local_enabled
        || next.quota_antigravity_codexbar_enabled !== appSettings.quota_antigravity_codexbar_enabled
      ) {
        await loadQuotas();
        await loadQuotaSyncStatus();
      }
      return true;
    } catch (err) {
      showMessage('error', t('settingsHook.save.settingsFailed', { error: String(err) }));
      await loadSettings();
      return false;
    } finally {
      setBusy((p: any) => ({ ...p, settings: false }));
    }
  }, [appSettings.quota_antigravity_codexbar_enabled, appSettings.quota_antigravity_local_enabled, appSettings.quota_claude_codexbar_enabled, appSettings.quota_claude_enabled, appSettings.quota_claude_statusline_enabled, appSettings.quota_codex_local_enabled, loadQuotaSyncStatus, loadQuotas, loadSettings, setBusy, showMessage]);

  const clearPendingSettings = useCallback(() => {
    if (settingsDebounceTimer.current !== null) {
      window.clearTimeout(settingsDebounceTimer.current);
      settingsDebounceTimer.current = null;
    }
    pendingSettingsRef.current = null;
    pendingSettingsBaseRef.current = null;
  }, []);

  const autostartMutationRef = useRef(false);
  const setAutostartEnabled = useCallback(async (enabled: boolean): Promise<boolean> => {
    if (autostartMutationRef.current) return false;
    autostartMutationRef.current = true;
    setBusy((p: any) => ({ ...p, settings: true }));
    try {
      const saved = await invoke<AppSettings>('set_autostart_enabled', { enabled });
      setAppSettings(
        mergePendingSettings(saved, pendingSettingsRef.current, pendingSettingsBaseRef.current),
      );
      showMessage('success', enabled ? t('settingsHook.autostart.on') : t('settingsHook.autostart.off'));
      return true;
    } catch (err) {
      showMessage('error', t('settingsHook.autostart.failed', { error: String(err) }));
      await loadSettings(true, true);
      return false;
    } finally {
      autostartMutationRef.current = false;
      setBusy((p: any) => ({ ...p, settings: false }));
    }
  }, [loadSettings, setBusy, showMessage]);

  const updateSetting = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    if (key === 'autostart_enabled') {
      return setAutostartEnabled(value as boolean);
    }
    if (
      key === 'wallpaper_use_cloud'
      && value === true
      && !(cloudStatus.authenticated && cloudSetup.capabilityVerified && cloudSetup.firstSyncCompleted)
    ) {
      showMessage('warning', t('settingsHook.sync.notReady'));
      return false;
    }
    clearPendingSettings();
    const next = { ...appSettings, [key]: value };
    setAppSettings(next);
    return saveAppSettings(next);
  }, [appSettings, clearPendingSettings, cloudSetup.capabilityVerified, cloudSetup.firstSyncCompleted, cloudStatus.authenticated, saveAppSettings, setAutostartEnabled, showMessage]);

  const updateSettingDebounced = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    const next = { ...appSettings, [key]: value };
    setAppSettings(next);
    if (pendingSettingsRef.current === null) {
      pendingSettingsBaseRef.current = appSettings;
    }
    pendingSettingsRef.current = next;
    if (settingsDebounceTimer.current !== null) window.clearTimeout(settingsDebounceTimer.current);
    settingsDebounceTimer.current = window.setTimeout(() => {
      settingsDebounceTimer.current = null;
      const pending = pendingSettingsRef.current;
      pendingSettingsRef.current = null;
      if (pending) void saveAppSettings(pending);
    }, 600);
  }, [appSettings, saveAppSettings]);

  const flushSettingsDebounced = useCallback(() => {
    if (settingsDebounceTimer.current === null) return;
    window.clearTimeout(settingsDebounceTimer.current);
    settingsDebounceTimer.current = null;
    const pending = pendingSettingsRef.current;
    pendingSettingsRef.current = null;
    if (pending) void saveAppSettings(pending);
  }, [saveAppSettings]);

  const savePrices = useCallback(async () => {
    setBusy((p: any) => ({ ...p, prices: true }));
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(pricesText);
      } catch {
        throw new Error(t('settingsHook.price.invalidJson'));
      }
      const validationError = validatePricesConfig(parsed);
      if (validationError) {
        setPricesError(validationError);
        showMessage('error', validationError);
        return;
      }
      // 整表提交；后端只把与内置价、待核价兜底价不同的字段写入覆盖文件（T10.171）。
      const res = await invoke<PriceSaveResult>('save_prices', { prices: parsed, priceTableRevision: pricesRevisionRef.current });
      setPricesError('');
      setPricesDirty(false);
      showMessage(res.warning || res.repricing_pending ? 'warning' : 'success', res.warning || res.message);
      await Promise.all([loadPrices(), loadStats()]);
    } catch (err) {
      const message = t('settingsHook.save.pricesFailed', { error: String(err) });
      // 编辑器载入后价格表已在线更新：亮出「重新读取」，草稿之外的自定义价格都保留。
      if (isStalePriceTableError(err)) setPricesLoadError(message);
      showMessage('error', message);
    } finally {
      setBusy((p: any) => ({ ...p, prices: false }));
    }
  }, [loadPrices, loadStats, pricesText, setBusy, showMessage]);

  const importModelsDevPrice = useCallback(async (modelKey: string, candidate: ModelsDevCandidate) => {
    if (!candidate.importable || candidate.input == null || candidate.output == null) {
      showMessage('error', t('settingsHook.price.missingRates'));
      return false;
    }
    if (pricesDirty && !(await confirm({
      title: t('settingsHook.price.unsavedTitle'),
      description: t('settingsHook.price.unsavedDescription'),
      confirmLabel: t('settingsHook.price.unsavedConfirm'),
    }))) {
      return false;
    }

    setBusy((previous: any) => ({ ...previous, prices: true }));
    try {
      const parsed = JSON.parse(pricesText) as unknown;
      if (!isRecord(parsed)) throw new Error(t('settingsHook.price.formatInvalid'));
      const current = parsed[modelKey];
      if (!isRecord(current)) throw new Error(t('settingsHook.price.modelNotFound', { model: modelKey }));

      const currentInput = typeof current.input === 'number' && Number.isFinite(current.input)
        ? current.input
        : candidate.input;
      const estimatedFields: string[] = [];
      const cacheInput = candidate.cacheInput ?? (
        typeof current.cache_input === 'number' && Number.isFinite(current.cache_input)
          ? current.cache_input
          : currentInput * 0.1
      );
      if (candidate.cacheInput == null) estimatedFields.push('cache_input');
      const cacheWrite = candidate.cacheWrite ?? (
        typeof current.cache_write === 'number' && Number.isFinite(current.cache_write)
          ? current.cache_write
          : currentInput * 1.25
      );
      if (candidate.cacheWrite == null) estimatedFields.push('cache_write');

      // 保留 fallback_key：models.dev 缺的缓存价仍按原兜底估算，后端据此在读取时补齐，
      // 覆盖文件只存导入的价格（T10.171）。其余行原样提交，未改动的待核价行由后端跳过。
      const preservedMeta: Record<string, unknown> = isRecord(current._meta) ? { ...current._meta } : {};
      const next = {
        ...parsed,
        [modelKey]: {
          ...current,
          input: candidate.input,
          output: candidate.output,
          cache_input: cacheInput,
          cache_write: cacheWrite,
          _meta: {
            ...preservedMeta,
            status: 'models_dev_imported',
            price_source: 'models.dev',
            provider_id: candidate.providerId,
            provider_name: candidate.providerName,
            source_model_id: candidate.modelId,
            source_model_name: candidate.modelName,
            source_last_updated: candidate.lastUpdated,
            imported_at: new Date().toISOString(),
            has_tiered_pricing: candidate.hasTieredPricing,
            estimated_fields: estimatedFields,
          },
        },
      };
      const validationError = validatePricesConfig(next);
      if (validationError) throw new Error(validationError);

      const res = await invoke<PriceSaveResult>('save_prices', { prices: next, priceTableRevision: pricesRevisionRef.current });
      setPricesText(JSON.stringify(next, null, 2));
      setPricesError('');
      setPricesDirty(false);
      const estimateNote = estimatedFields.length > 0 ? t('settingsHook.price.estimateNote') : '';
      showMessage(res.warning || res.repricing_pending ? 'warning' : 'success', res.warning || (res.repricing_pending ? res.message : t('settingsHook.price.imported', { provider: candidate.providerName, model: candidate.modelName, note: estimateNote })));
      await Promise.all([loadPrices(), loadStats()]);
      return true;
    } catch (error) {
      if (isStalePriceTableError(error)) setPricesLoadError(t('settingsHook.save.pricesFailed', { error: String(error) }));
      showMessage('error', t('settingsHook.price.importFailed', { error: String(error) }));
      return false;
    } finally {
      setBusy((previous: any) => ({ ...previous, prices: false }));
    }
  }, [confirm, loadPrices, loadStats, pricesDirty, pricesText, setBusy, showMessage]);

  const resetPrices = useCallback(async () => {
    const confirmed = await confirm({
      title: t('settingsHook.reset.title'),
      description: t('settingsHook.reset.description'),
      confirmLabel: t('settingsHook.reset.confirm'),
      tone: 'danger',
    });
    if (!confirmed) {
      showMessage('info', t('settingsHook.reset.cancelled'));
      return;
    }
    setBusy((p: any) => ({ ...p, prices: true }));
    try {
      const res = await invoke<PriceSaveResult & { prices: Record<string, unknown> }>('reset_prices');
      setPricesText(JSON.stringify(res.prices, null, 2));
      setPricesDirty(false);
      showMessage(res.warning || res.repricing_pending ? 'warning' : 'success', res.warning || res.message);
      // 重新读表，连同修订号一起更新：编辑框有改动时在线更新不会重载，恢复默认后修订号要跟上，否则再保存会被当成旧表拒收。
      await Promise.all([loadPrices(), loadStats()]);
    } catch (err) {
      showMessage('error', t('settingsHook.reset.failed', { error: String(err) }));
    } finally {
      setBusy((p: any) => ({ ...p, prices: false }));
    }
  }, [confirm, loadPrices, loadStats, setBusy, showMessage]);

  const exportCsv = useCallback(async () => {
    setBusy((p: any) => ({ ...p, db: true }));
    try {
      const res = await invoke<{ message: string; path: string }>('export_db_csv');
      showMessage('success', `${res.message} → ${res.path}`);
    } catch (err) {
      showMessage('error', t('settingsHook.export.failed', { error: String(err) }));
    } finally {
      setBusy((p: any) => ({ ...p, db: false }));
    }
  }, [setBusy, showMessage]);

  const resetSyncStatus = useCallback(async () => {
    const confirmed = await confirm({
      title: t('settingsHook.syncReset.title'),
      description: t('settingsHook.syncReset.description'),
      confirmLabel: t('settingsHook.syncReset.confirm'),
      tone: 'danger',
    });
    if (!confirmed) {
      showMessage('info', t('settingsHook.syncReset.cancelled'));
      return;
    }
    setBusy((p: any) => ({ ...p, db: true }));
    try {
      const res = await invoke<{ message: string }>('reset_local_sync');
      showMessage('success', res.message);
      await loadDbInfo();
    } catch (err) {
      showMessage('error', t('settingsHook.syncReset.failed', { error: String(err) }));
    } finally {
      setBusy((p: any) => ({ ...p, db: false }));
    }
  }, [confirm, loadDbInfo, setBusy, showMessage]);

  const runCleanup = useCallback(async () => {
    if (!cleanupDate) {
      showMessage('error', t('settingsHook.cleanup.noDate'));
      return;
    }
    const earliest = dbInfo?.earliest ? dbInfo.earliest.slice(0, 10) : t('settingsHook.cleanup.unknown');
    const latest = dbInfo?.latest ? dbInfo.latest.slice(0, 10) : t('settingsHook.cleanup.unknown');
    const confirmed = await confirm({
      title: t('settingsHook.cleanup.title', { date: cleanupDate }),
      description: t('settingsHook.cleanup.description', { earliest, date: cleanupDate, latest }),
      confirmLabel: t('settingsHook.cleanup.confirm'),
      tone: 'danger',
    });
    if (!confirmed) {
      showMessage('info', t('settingsHook.cleanup.cancelled'));
      return;
    }
    setBusy((p: any) => ({ ...p, db: true }));
    try {
      const res = await invoke<{ message: string }>('cleanup_db', { beforeDate: cleanupDate });
      showMessage('success', res.message);
      await loadDbInfo();
      await loadStats();
    } catch (err) {
      showMessage('error', t('settingsHook.cleanup.failed', { error: String(err) }));
    } finally {
      setBusy((p: any) => ({ ...p, db: false }));
    }
  }, [cleanupDate, confirm, dbInfo?.earliest, dbInfo?.latest, loadDbInfo, loadStats, setBusy, showMessage]);

  const reclaimDbSpace = useCallback(async () => {
    const reclaimableMb = ((dbInfo?.reclaimableBytes ?? 0) / 1_048_576).toFixed(1);
    const confirmed = await confirm({
      title: t('settingsHook.reclaim.title'),
      description: t('settingsHook.reclaim.description', { size: reclaimableMb }),
      confirmLabel: t('settingsHook.reclaim.confirm'),
      tone: 'primary',
    });
    if (!confirmed) return;
    setBusy((p: any) => ({ ...p, db: true }));
    try {
      const res = await invoke<{ message: string; freedBytes: number }>('reclaim_db_space');
      showMessage('success', res.message);
      await loadDbInfo();
    } catch (err) {
      showMessage('error', t('settingsHook.reclaim.failed', { error: String(err) }));
    } finally {
      setBusy((p: any) => ({ ...p, db: false }));
    }
  }, [confirm, dbInfo?.reclaimableBytes, loadDbInfo, setBusy, showMessage]);

  const refreshWallpaper = useCallback(async () => {
    setBusy((previous: any) => ({ ...previous, wallpaper: true }));
    try {
      const result = await invoke<{ desktop: boolean; message: string }>('update_wallpaper', { target: 'desktop' });
      if (!result.desktop) throw new Error(t('settingsHook.wallpaper.notApplied'));
      setWallpaperError('');
      showMessage('success', result.message);
    } catch (error) {
      const message = t('settingsHook.wallpaper.applyFailed', { error: String(error) });
      setWallpaperError(message);
      showMessage('error', message);
    } finally {
      setBusy((previous: any) => ({ ...previous, wallpaper: false }));
    }
  }, [setBusy, showMessage]);

  const cleanupWallpaper = useCallback(async () => {
    const confirmed = await confirm({
      title: t('settingsHook.wallpaper.cleanupTitle'),
      description: t('settingsHook.wallpaper.cleanupDescription'),
      confirmLabel: t('settingsHook.wallpaper.cleanupConfirm'),
      tone: 'danger',
    });
    if (!confirmed) {
      showMessage('info', t('settingsHook.wallpaper.cleanupCancelled'));
      return;
    }
    setBusy((p: any) => ({ ...p, settings: true }));
    try {
      const res = await invoke<{ message: string }>('cleanup_wallpaper');
      showMessage('success', res.message);
      await loadSettings();
    } catch (err) {
      showMessage('error', t('settingsHook.wallpaper.cleanupFailed', { error: String(err) }));
    } finally {
      setBusy((p: any) => ({ ...p, settings: false }));
    }
  }, [confirm, loadSettings, setBusy, showMessage]);

  const resolveWallpaperConsent = useCallback(async (restoreHistoricalChoices: boolean) => {
    clearPendingSettings();
    const cloudWallpaperReady = cloudStatus.authenticated
      && cloudSetup.capabilityVerified
      && cloudSetup.firstSyncCompleted;
    const resolution = resolveWallpaperConsentSettings(
      appSettings,
      restoreHistoricalChoices,
      cloudWallpaperReady,
    );
    if (resolution.kind === 'blocked') {
      setSettingsAnchor('settings-cloud');
      showMessage('warning', resolution.message);
      return;
    }
    const next = resolution.settings;
    setAppSettings(next);
    const saved = await saveAppSettings(next);
    if (saved) {
      showMessage(
        'success',
        restoreHistoricalChoices ? t('settingsHook.wallpaper.consentRestored') : t('settingsHook.wallpaper.consentAllOff'),
      );
    }
  }, [appSettings, clearPendingSettings, cloudSetup.capabilityVerified, cloudSetup.firstSyncCompleted, cloudStatus.authenticated, saveAppSettings, setSettingsAnchor, showMessage]);

  return {
    appSettings,
    setAppSettings,
    pricesText,
    setPricesText,
    pricesError,
    setPricesError,
    pricesLoadError,
    pricesLoading,
    pricesDirty,
    setPricesDirty,
    dbInfo,
    dbInfoError,
    setDbInfo,
    cleanupDate,
    setCleanupDate,
    appVersion,
    setAppVersion,
    showTotalTokens,
    toggleTokenMode,
    loadSettings,
    loadPrices,
    loadDbInfo,
    saveAppSettings,
    clearPendingSettings,
    setAutostartEnabled,
    updateSetting,
    updateSettingDebounced,
    flushSettingsDebounced,
    savePrices,
    importModelsDevPrice,
    resetPrices,
    exportCsv,
    resetSyncStatus,
    runCleanup,
    reclaimDbSpace,
    wallpaperError,
    refreshWallpaper,
    cleanupWallpaper,
    resolveWallpaperConsent,
  };
}
