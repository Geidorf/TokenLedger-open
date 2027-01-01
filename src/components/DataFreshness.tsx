import { useRef } from 'react';
import type { DataScope } from '../types';
import { getLang, t, useLang } from '../i18n';
import { localeForLang } from '../utils/format';
import { ActionLabel } from './ActionLabel';

export interface HeaderDataStatus {
  loading: boolean;
  stale: boolean;
  lastRefreshedAt?: string | null;
  /** 数据库信息未读到或读取失败时为 null（未知），不得显示为 0（GLB-01，T10.180）。 */
  unsyncedRecords: number | null;
  cloudCapabilityVerified: boolean;
  cloudFirstSyncCompleted: boolean;
}

/** Keep the cloud snapshot cutoff distinct from the local refresh timestamp. */
export function formatHeaderFreshnessLabel(
  dataScope: DataScope,
  refreshDate: string | null,
  refreshTime: string | null,
): string {
  if (!refreshDate || !refreshTime) {
    return t(dataScope === 'cloud' ? 'header.fresh.cloudUnknown' : 'header.fresh.localUnknown');
  }
  return dataScope === 'cloud'
    ? t('header.fresh.cloud', { date: refreshDate, time: refreshTime })
    : t('header.fresh.local', { date: refreshDate, time: refreshTime });
}

/** 正在看的这份统计有多新：本机还是云端、什么时候读的、有没有没传完的。 */
export function DataFreshness({ dataScope, dataStatus }: { dataScope: DataScope; dataStatus: HeaderDataStatus }) {
  useLang();
  const refreshedAt = dataStatus.lastRefreshedAt ? new Date(dataStatus.lastRefreshedAt) : null;
  const hasRefreshTimestamp = refreshedAt && !Number.isNaN(refreshedAt.getTime());
  const refreshTime = hasRefreshTimestamp
    ? refreshedAt.toLocaleTimeString(localeForLang(getLang()), { hour: '2-digit', minute: '2-digit' })
    : null;
  const refreshDate = hasRefreshTimestamp
    ? `${refreshedAt.getMonth() + 1}/${refreshedAt.getDate()}`
    : null;
  const refreshLabel = formatHeaderFreshnessLabel(dataScope, refreshDate, refreshTime);
  const staleLabel = hasRefreshTimestamp
    ? t('header.stale', { date: refreshDate ?? '', time: refreshTime ?? '' })
    : t('header.staleUnknown');
  const settledLabel = dataScope === 'cloud' && !dataStatus.cloudCapabilityVerified
    ? t('header.health.unverified')
    : dataScope === 'cloud' && !dataStatus.cloudFirstSyncCompleted
      ? t('header.health.unsynced')
      : dataScope === 'cloud' && dataStatus.unsyncedRecords === null
        ? t('header.health.pendingUnknown')
        : dataScope === 'cloud' && dataStatus.unsyncedRecords !== null && dataStatus.unsyncedRecords > 0
          ? t('header.health.pending', { count: dataStatus.unsyncedRecords })
          : dataStatus.stale
            ? staleLabel
            : refreshLabel;
  const healthLabel = dataStatus.loading ? t('header.health.loading') : settledLabel;
  const healthTone = dataStatus.loading
    || dataStatus.stale
    || (dataScope === 'cloud' && dataStatus.unsyncedRecords === null)
    || (dataScope === 'cloud' && dataStatus.unsyncedRecords !== null && dataStatus.unsyncedRecords > 0)
    ? 'is-warning'
    : dataScope === 'cloud' && (!dataStatus.cloudCapabilityVerified || !dataStatus.cloudFirstSyncCompleted)
      ? 'is-warning'
      : 'is-ready';
  // 换到还没读过的范围，手里就没有时间了：读的途中留着上一次的说法，不先换成「刷新时间未知」。
  // 本机与云端各说各的，不拿一边的时间给另一边用。
  const settled = useRef<{ scope: DataScope; label: string; at: string | null } | null>(null);
  if (!dataStatus.loading) {
    const timed = hasRefreshTimestamp && (settledLabel === refreshLabel || settledLabel === staleLabel);
    settled.current = { scope: dataScope, label: settledLabel, at: (timed && dataStatus.lastRefreshedAt) || null };
  }
  const freshness = settled.current?.scope === dataScope ? settled.current : null;
  const scopeLabel = t(dataScope === 'cloud' ? 'header.scope.cloud' : 'header.scope.local');

  return (
    <div className={`toolbar-health ${healthTone}`} role="status" aria-live="polite" title={`${scopeLabel} · ${healthLabel}`}>
      <span className="toolbar-health-scope">
        <span className={`toolbar-health-dot${dataStatus.loading ? ' tl-live-dot' : ''}`} aria-hidden="true" />
        {scopeLabel}
      </span>
      <span className="toolbar-health-label">
        {/* 换一次范围就重读一次，多半眨眼就完：读得久了才改口，不来回闪。 */}
        <ActionLabel align="start" now={dataStatus.loading && { text: healthLabel, icon: null, busy: freshness !== null }}>
          {freshness?.at ? <time dateTime={freshness.at}>{freshness.label}</time> : freshness?.label ?? settledLabel}
        </ActionLabel>
      </span>
    </div>
  );
}
