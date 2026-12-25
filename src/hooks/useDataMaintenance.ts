import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { DbInfo } from '../types';
import { t } from '../i18n';
import type { ConfirmationRequest } from '../utils/confirmation';
import { formatNum } from '../utils/format';
import { normalizeStatsQuery } from '../utils/frontendContracts';
import { announceUsageCsv, exportUsageCsv } from './usageCsvExport';
import { useBusyTask, type BusyTaskProps } from './useBusyTask';
import { causeText, errorMessage } from '../utils/errorText';

interface UseDataMaintenanceProps extends BusyTaskProps {
  loadStats: () => Promise<void>;
  currentTimezone: () => string;
}

interface CleanupPreview {
  /** 会删掉的条数。 */
  affected: number;
  total: number;
}

/** 按实际会删掉的条数措辞；全部删光时单独警告。 */
function cleanupConfirmation(date: string, { affected, total }: CleanupPreview): ConfirmationRequest {
  if (affected === 0) {
    return {
      title: t('settingsHook.cleanup.title', { date }),
      description: t('settingsHook.cleanup.nothing', { date }),
      confirmLabel: t('settingsHook.cleanup.continue'),
      tone: 'primary',
    };
  }
  const counts = { date, affected: formatNum(affected), kept: formatNum(total - affected), total: formatNum(total) };
  const everything = affected >= total;
  return {
    title: everything ? t('settingsHook.cleanup.allTitle', counts) : t('settingsHook.cleanup.title', counts),
    description: `${everything
      ? t('settingsHook.cleanup.allDescription', counts)
      : t('settingsHook.cleanup.description', counts)}${t('settingsHook.cleanup.permanent')}`,
    confirmLabel: everything ? t('settingsHook.cleanup.allConfirm') : t('settingsHook.cleanup.confirm'),
    tone: 'danger',
  };
}

/** 设置页「数据」分区：本机账本信息、导出、清理、回收空间与重置同步标记。 */
export function useDataMaintenance({ showMessage, confirm, setBusy, loadStats, currentTimezone }: UseDataMaintenanceProps) {
  const runBusy = useBusyTask({ showMessage, confirm, setBusy });
  const [dbInfo, setDbInfo] = useState<DbInfo | null>(null);
  const [dbInfoError, setDbInfoError] = useState('');
  const [cleanupDate, setCleanupDate] = useState('');

  const loadDbInfo = useCallback(async () => {
    setDbInfoError('');
    try {
      setDbInfo(await invoke<DbInfo>('get_db_info'));
    } catch (err) {
      const errorMessage = t('settingsHook.read.dbFailed', { error: causeText(err) });
      setDbInfoError(errorMessage);
      showMessage('error', errorMessage);
    }
  }, [showMessage]);

  const exportCsv = useCallback(async () => {
    await runBusy({
      busy: 'db',
      failure: (error) => t('settingsHook.export.failed', { error: errorMessage(error) }),
      run: async () => {
        announceUsageCsv(showMessage, await exportUsageCsv({ scope: 'local', ...normalizeStatsQuery({ range: 'all', timezone: currentTimezone() }) }));
      },
    });
  }, [currentTimezone, runBusy, showMessage]);

  const resetSyncStatus = useCallback(async () => {
    await runBusy({
      busy: 'db',
      confirm: {
        title: t('settingsHook.syncReset.title'),
        description: t('settingsHook.syncReset.description'),
        confirmLabel: t('settingsHook.syncReset.confirm'),
        tone: 'danger',
      },
      cancelled: t('settingsHook.syncReset.cancelled'),
      failure: (error) => t('settingsHook.syncReset.failed', { error: causeText(error) }),
      run: async () => {
        const result = await invoke<{ message: string }>('reset_local_sync');
        showMessage('success', result.message);
        await loadDbInfo();
      },
    });
  }, [loadDbInfo, runBusy, showMessage]);

  const runCleanup = useCallback(async () => {
    if (!cleanupDate) {
      showMessage('error', t('settingsHook.cleanup.noDate'));
      return;
    }
    let preview: CleanupPreview;
    try {
      preview = await invoke<CleanupPreview>('preview_cleanup_db', { beforeDate: cleanupDate });
    } catch (error) {
      showMessage('error', t('settingsHook.cleanup.failed', { error: causeText(error) }));
      return;
    }
    await runBusy({
      busy: 'db',
      confirm: cleanupConfirmation(cleanupDate, preview),
      cancelled: t('settingsHook.cleanup.cancelled'),
      failure: (error) => t('settingsHook.cleanup.failed', { error: causeText(error) }),
      run: async () => {
        const result = await invoke<{ message: string }>('cleanup_db', { beforeDate: cleanupDate });
        showMessage('success', result.message);
        await loadDbInfo();
        await loadStats();
      },
    });
  }, [cleanupDate, loadDbInfo, loadStats, runBusy, showMessage]);

  const reclaimDbSpace = useCallback(async () => {
    const reclaimableMb = ((dbInfo?.reclaimableBytes ?? 0) / 1_048_576).toFixed(1);
    await runBusy({
      busy: 'db',
      confirm: {
        title: t('settingsHook.reclaim.title'),
        description: t('settingsHook.reclaim.description', { size: reclaimableMb }),
        confirmLabel: t('settingsHook.reclaim.confirm'),
        tone: 'primary',
      },
      failure: (error) => t('settingsHook.reclaim.failed', { error: causeText(error) }),
      run: async () => {
        const result = await invoke<{ message: string; freedBytes: number }>('reclaim_db_space');
        showMessage('success', result.message);
        await loadDbInfo();
      },
    });
  }, [dbInfo?.reclaimableBytes, loadDbInfo, runBusy, showMessage]);

  return {
    dbInfo,
    dbInfoError,
    loadDbInfo,
    cleanupDate,
    setCleanupDate,
    exportCsv,
    resetSyncStatus,
    runCleanup,
    reclaimDbSpace,
  };
}
