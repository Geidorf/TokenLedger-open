import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { DbInfo } from '../types';
import { t } from '../i18n';
import { normalizeStatsQuery } from '../utils/frontendContracts';
import { errorMessage } from '../utils/errorText';
import { announceUsageCsv, exportUsageCsv } from './usageCsvExport';
import { useBusyTask, type BusyTaskProps } from './useBusyTask';

interface UseDataMaintenanceProps extends BusyTaskProps {
  loadStats: () => Promise<void>;
  currentTimezone: () => string;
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
      const errorMessage = t('settingsHook.read.dbFailed', { error: String(err) });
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
      failure: (error) => t('settingsHook.syncReset.failed', { error: String(error) }),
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
    const earliest = dbInfo?.earliest ? dbInfo.earliest.slice(0, 10) : t('settingsHook.cleanup.unknown');
    const latest = dbInfo?.latest ? dbInfo.latest.slice(0, 10) : t('settingsHook.cleanup.unknown');
    await runBusy({
      busy: 'db',
      confirm: {
        title: t('settingsHook.cleanup.title', { date: cleanupDate }),
        description: t('settingsHook.cleanup.description', { earliest, date: cleanupDate, latest }),
        confirmLabel: t('settingsHook.cleanup.confirm'),
        tone: 'danger',
      },
      cancelled: t('settingsHook.cleanup.cancelled'),
      failure: (error) => t('settingsHook.cleanup.failed', { error: String(error) }),
      run: async () => {
        const result = await invoke<{ message: string }>('cleanup_db', { beforeDate: cleanupDate });
        showMessage('success', result.message);
        await loadDbInfo();
        await loadStats();
      },
    });
  }, [cleanupDate, dbInfo?.earliest, dbInfo?.latest, loadDbInfo, loadStats, runBusy, showMessage]);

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
      failure: (error) => t('settingsHook.reclaim.failed', { error: String(error) }),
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
