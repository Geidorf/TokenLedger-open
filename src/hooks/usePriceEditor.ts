import { useCallback, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { ModelsDevCandidate } from '../types';
import { beginRequest, isCurrentRequest } from '../utils/contracts/statsQuery';
import { mergeModelsDevPrice, validatePricesConfig } from '../utils/priceTable';
import { readPriceTableStatus } from '../utils/priceTableStatus';
import { t } from '../i18n';
import { useBusyTask, type BusyTaskProps } from './useBusyTask';
import { useNativeEvents } from './useNativeEvents';

interface PriceSaveResult {
  message: string;
  saved?: boolean;
  repricing_pending?: boolean;
  warning?: string | null;
}

interface UsePriceEditorProps extends BusyTaskProps {
  loadStats: () => Promise<void>;
}

/** 后端 `ensure_editor_revision` 的拒收：编辑器里的表比当前默认价旧。 */
function isStalePriceTableError(error: unknown) {
  return String(error).includes('编辑框里还是第');
}

/** 设置页的价格表编辑器：读表、改表、从 models.dev 导入、恢复默认。 */
export function usePriceEditor({ showMessage, confirm, setBusy, loadStats }: UsePriceEditorProps) {
  const runBusy = useBusyTask({ showMessage, confirm, setBusy });
  const [pricesText, setPricesText] = useState('');
  const [pricesError, setPricesError] = useState('');
  const [pricesLoadError, setPricesLoadError] = useState('');
  const [pricesLoading, setPricesLoading] = useState(false);
  const [pricesDirty, setPricesDirty] = useState(false);
  /** 编辑器载入价格表时默认价格表的修订号；保存时交给后端核对，防止把旧默认价当成自定义价格。 */
  const pricesRevisionRef = useRef<number | null>(null);
  const pricesRequestId = useRef(0);

  const loadPrices = useCallback(async () => {
    const requestId = beginRequest(pricesRequestId);
    setPricesLoading(true);
    try {
      // 修订号在读表前后各取一次：两次相同才说明这张表就是该修订号的表（修订号只增不减）。
      // 中途有在线更新就重读；一直对不上时记下读表前的修订号，保存会被后端拒收，不会把旧价存成覆盖。
      const readRevision = async () => {
        return (await readPriceTableStatus())?.revision ?? null;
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
      if (!isCurrentRequest(pricesRequestId, requestId)) return;
      pricesRevisionRef.current = revision;
      setPricesText(nextPricesText);
      setPricesDirty(false);
      setPricesLoadError('');
    } catch (err) {
      if (!isCurrentRequest(pricesRequestId, requestId)) return;
      const errorMessage = t('settingsHook.read.pricesFailed', { error: String(err) });
      setPricesLoadError(errorMessage);
      showMessage('error', errorMessage);
    } finally {
      if (isCurrentRequest(pricesRequestId, requestId)) setPricesLoading(false);
    }
  }, [showMessage]);

  // 价格表在别处被改（本机备份恢复、扫描发现新模型）后，没有未保存修改的
  // 价格编辑器跟着重读，免得下一次保存把旧整表写回去；有修改就保留并提示。
  const pricesDirtyRef = useRef(pricesDirty);
  pricesDirtyRef.current = pricesDirty;
  const followPriceUpdate = useCallback(() => {
    if (pricesDirtyRef.current) showMessage('info', t('statsMsg.newPrices'));
    else void loadPrices();
  }, [loadPrices, showMessage]);

  useNativeEvents(() => listen('prices-updated', followPriceUpdate), [followPriceUpdate]);

  const editPrices = useCallback((text: string) => {
    setPricesText(text);
    setPricesError('');
    setPricesDirty(true);
  }, []);

  /** 编辑器载入后价格表已在线更新：亮出「重新读取」，草稿之外的自定义价格都保留。 */
  const saveFailure = useCallback((error: unknown) => {
    const message = t('settingsHook.save.pricesFailed', { error: String(error) });
    if (isStalePriceTableError(error)) setPricesLoadError(message);
    return message;
  }, []);

  /** 保存或恢复默认都会触发重算：没算完时提示要用警告，并给出后端的说明。 */
  const announceSaved = useCallback((result: PriceSaveResult, message = result.message) => {
    const pending = result.repricing_pending;
    showMessage(result.warning || pending ? 'warning' : 'success', result.warning || (pending ? result.message : message));
  }, [showMessage]);

  const savePrices = useCallback(async () => {
    await runBusy({
      busy: 'prices',
      failure: saveFailure,
      run: async () => {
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
        const result = await invoke<PriceSaveResult>('save_prices', { prices: parsed, priceTableRevision: pricesRevisionRef.current });
        setPricesError('');
        setPricesDirty(false);
        announceSaved(result);
        await Promise.all([loadPrices(), loadStats()]);
      },
    });
  }, [announceSaved, loadPrices, loadStats, pricesText, runBusy, saveFailure, showMessage]);

  const importModelsDevPrice = useCallback(async (modelKey: string, candidate: ModelsDevCandidate) => {
    const { input, output } = candidate;
    if (!candidate.importable || input == null || output == null) {
      showMessage('error', t('settingsHook.price.missingRates'));
      return false;
    }
    return runBusy({
      busy: 'prices',
      confirm: pricesDirty ? {
        title: t('settingsHook.price.unsavedTitle'),
        description: t('settingsHook.price.unsavedDescription'),
        confirmLabel: t('settingsHook.price.unsavedConfirm'),
      } : undefined,
      failure: (error) => {
        saveFailure(error);
        return t('settingsHook.price.importFailed', { error: String(error) });
      },
      run: async () => {
        const { table, estimatedFields } = mergeModelsDevPrice(
          JSON.parse(pricesText),
          modelKey,
          { ...candidate, input, output },
          new Date().toISOString(),
        );
        const validationError = validatePricesConfig(table);
        if (validationError) throw new Error(validationError);

        const result = await invoke<PriceSaveResult>('save_prices', { prices: table, priceTableRevision: pricesRevisionRef.current });
        setPricesText(JSON.stringify(table, null, 2));
        setPricesError('');
        setPricesDirty(false);
        const note = estimatedFields.length > 0 ? t('settingsHook.price.estimateNote') : '';
        announceSaved(result, t('settingsHook.price.imported', { provider: candidate.providerName, model: candidate.modelName, note }));
        await Promise.all([loadPrices(), loadStats()]);
      },
    });
  }, [announceSaved, loadPrices, loadStats, pricesDirty, pricesText, runBusy, saveFailure, showMessage]);

  const resetPrices = useCallback(async () => {
    await runBusy({
      busy: 'prices',
      confirm: {
        title: t('settingsHook.reset.title'),
        description: t('settingsHook.reset.description'),
        confirmLabel: t('settingsHook.reset.confirm'),
        tone: 'danger',
      },
      cancelled: t('settingsHook.reset.cancelled'),
      failure: (error) => t('settingsHook.reset.failed', { error: String(error) }),
      run: async () => {
        const result = await invoke<PriceSaveResult & { prices: Record<string, unknown> }>('reset_prices');
        setPricesText(JSON.stringify(result.prices, null, 2));
        setPricesDirty(false);
        announceSaved(result);
        // 重新读表，连同修订号一起更新：编辑框有改动时在线更新不会重载，恢复默认后修订号要跟上，否则再保存会被当成旧表拒收。
        await Promise.all([loadPrices(), loadStats()]);
      },
    });
  }, [announceSaved, loadPrices, loadStats, runBusy]);

  return {
    pricesText,
    pricesError,
    pricesLoadError,
    pricesLoading,
    pricesDirty,
    editPrices,
    loadPrices,
    savePrices,
    importModelsDevPrice,
    resetPrices,
  };
}
