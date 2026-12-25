import { useCallback, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  beginRequest,
  hasCloudCapability,
  invalidateRequest,
  isCurrentRequest,
  isDeadDetailCursor,
  isUnavailableEnvelope,
  mergeUsageDetails,
  normalizeStatsQuery,
  queryEchoMatches,
} from '../utils/frontendContracts';
import { compareUnsignedUtf8, trimAsciiQueryEdges } from '../utils/contracts/statsQuery';
import { isRecord } from '../utils/typeGuards';
import { errorMessage } from '../utils/errorText';
export { EMPTY_DETAIL_FILTERS };
import { exportUsageCsv } from './usageCsvExport';
import {
  CustomDateRange,
  DataScope,
  EMPTY_DETAIL_FILTERS,
  RangeKey,
  StatsData,
  type DetailFilters,
  UsageDetailsEnvelope,
  UsageDetailsQuery,
  UsageDetailsResponse,
} from '../types';
import { localized, t } from '../i18n';

/** 与后端相同的规范形：去掉首尾空白与空值，去重并排序。 */
export function canonicalProviders(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map(trimAsciiQueryEdges).filter(Boolean))].sort(compareUnsignedUtf8);
}

/** 按账号筛选时，回显必须带同一组账号；不按账号时回显不得带账号（旧后端不认这个键时会悄悄放宽结果）。 */
export function providersEchoMatches(echo: unknown, expected: readonly string[]): boolean {
  const echoed = isRecord(echo) && Array.isArray(echo.providers)
    ? canonicalProviders(echo.providers.filter((value): value is string => typeof value === 'string'))
    : [];
  return echoed.length === expected.length && echoed.every((value, index) => value === expected[index]);
}

const BACKEND_REASON_LABELS: Record<string, string> = localized({
  cloud_stats_v2_unavailable: 'detailsMsg.v2Missing',
  cloud_usage_details_unavailable: 'detailsMsg.detailsMissing',
  cloud_entity_dashboard_unavailable: 'detailsMsg.entityMissing',
  'cloud-stats-v2-rpc-unavailable': 'detailsMsg.v2Missing',
});

export function unavailableMessage(value: unknown, fallback: string) {
  if (!isRecord(value) || value.status !== 'unavailable') return null;
  const reason = typeof value.reasonCode === 'string' ? value.reasonCode : '';
  const unavailable = isRecord(value.unavailable) ? value.unavailable : null;
  const code = unavailable && typeof unavailable.code === 'string' ? unavailable.code : '';
  const message = unavailable && typeof unavailable.message === 'string' ? unavailable.message : '';
  return BACKEND_REASON_LABELS[reason] || BACKEND_REASON_LABELS[code] || message || reason || code || fallback;
}

const DETAILS_PAGE_ROWS = 50;

export interface UseUsageDetailsProps {
  dataScope: DataScope;
  range: RangeKey;
  /** `range === 'custom'` 时的日期闭区间；其余范围忽略。 */
  customRange?: CustomDateRange | null;
  deviceFilter: string;
  stats: StatsData | null;
  /**
   * 统计契约的真实失败原因（`useStats.statsError`）。云端 stats 为 null 时，只有它非空才代表
   * 真的失败；为空时只是还没到达，不得诊断为旧版契约（T10.180，修正 stats 未到达时的误报）。
   */
  statsError: string;
  currentTimezone: () => string;
}

export function useUsageDetails({
  dataScope,
  range,
  customRange = null,
  deviceFilter,
  stats,
  statsError,
  currentTimezone,
}: UseUsageDetailsProps) {
  const [detailFilters, setDetailFilters] = useState<DetailFilters>(EMPTY_DETAIL_FILTERS);
  const [details, setDetails] = useState<UsageDetailsResponse | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsLoadingMore, setDetailsLoadingMore] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const [detailsExporting, setDetailsExporting] = useState(false);
  const detailRequestId = useRef(0);
  /** 列表与导出共用的查询，保证导出的就是列表能翻到的那些行。 */
  const buildQuery = useCallback(() => {
    const inheritedMachines = detailFilters.machines.length === 0
      && dataScope === 'cloud'
      && deviceFilter !== 'all_cloud'
      ? [deviceFilter]
      : detailFilters.machines;
    const canonicalQuery = normalizeStatsQuery({
      range,
      start: customRange?.start,
      end: customRange?.end,
      byDayStart: dataScope === 'local' && customRange?.byDayStart,
      timezone: currentTimezone(),
      machines: inheritedMachines,
      tools: detailFilters.tools,
      models: detailFilters.models,
      search: detailFilters.search,
    });
    // 账号筛选只有本机支持；不按账号时不发这个键，请求与旧版一致。
    const providers = dataScope === 'local' ? canonicalProviders(detailFilters.providers) : [];
    const query: UsageDetailsQuery = {
      scope: dataScope,
      ...canonicalQuery,
      ...(providers.length > 0 ? { providers } : {}),
    };
    return { canonicalQuery, providers, query };
  }, [currentTimezone, customRange, dataScope, detailFilters, deviceFilter, range]);

  const fetchDetailsPage = useCallback(async (cursor: string | null): Promise<UsageDetailsResponse> => {
    const { canonicalQuery, providers, query } = buildQuery();
    const response = await invoke<UsageDetailsEnvelope>('get_usage_details', { query: { ...query, cursor, limit: DETAILS_PAGE_ROWS } });
    const unavailable = unavailableMessage(response, t('detailsMsg.unsupported'));
    if (isUnavailableEnvelope(response)) throw new Error(unavailable || t('detailsMsg.unsupported'));
    if (!queryEchoMatches(response.meta?.query, canonicalQuery, response.meta?.entity)
      || !providersEchoMatches(response.meta?.query, providers)) {
      throw new Error(t('detailsMsg.mismatch'));
    }
    return response;
  }, [buildQuery]);

  const loadDetails = useCallback(async (cursor: string | null = null, append = false) => {
    const requestId = beginRequest(detailRequestId);
    // 云端 stats 还没到达时，还不知道是否具备明细分页能力，不能诊断为旧版契约：
    // 真的失败了就转述 statsError；没有失败就是仍在加载（T10.180）。
    if (dataScope === 'cloud' && !stats) {
      setDetails(null);
      setDetailsLoadingMore(false);
      setDetailsLoading(!statsError);
      setDetailsError(statsError);
      return;
    }
    const cloudDetailsSupported = hasCloudCapability(stats, 'detailPagination');
    if (dataScope === 'cloud' && !cloudDetailsSupported) {
      setDetails(null);
      setDetailsLoading(false);
      setDetailsLoadingMore(false);
      setDetailsError(t('detailsMsg.legacyCloud'));
      return;
    }
    setDetailsError('');
    if (append) setDetailsLoadingMore(true);
    else {
      setDetailsLoading(true);
      setDetails(null);
    }
    try {
      let continued = append;
      const response = await fetchDetailsPage(cursor).catch((err: unknown) => {
        // 游标作废后再试多少次都一样：从第一页重读，读到再整份换掉。
        if (!append || !isDeadDetailCursor(err) || !isCurrentRequest(detailRequestId, requestId)) throw err;
        continued = false;
        return fetchDetailsPage(null);
      });
      if (!isCurrentRequest(detailRequestId, requestId)) return;
      setDetails((previous) => mergeUsageDetails(previous, response, continued));
      setDetailsError('');
    } catch (err) {
      if (!isCurrentRequest(detailRequestId, requestId)) return;
      setDetailsError(errorMessage(err));
      if (!append) setDetails(null);
    } finally {
      if (isCurrentRequest(detailRequestId, requestId)) {
        setDetailsLoading(false);
        setDetailsLoadingMore(false);
      }
    }
  }, [dataScope, fetchDetailsPage, stats, statsError]);

  /** 「导出 CSV」：把列表当前的查询交给后端一次写完，不分页、不限行数。 */
  const exportDetailsCsv = useCallback(async () => {
    setDetailsExporting(true);
    try {
      return await exportUsageCsv(buildQuery().query);
    } finally {
      setDetailsExporting(false);
    }
  }, [buildQuery]);

  /** 作废在途读取，已显示的明细不动。 */
  const invalidateDetails = useCallback(() => invalidateRequest(detailRequestId), []);

  /** 云端身份变了：作废在途读取并清掉显示中的明细；筛选留着。 */
  const resetDetails = useCallback(() => {
    invalidateDetails();
    setDetails(null);
    setDetailsError('');
  }, [invalidateDetails]);

  const updateDetailFilter = useCallback((key: keyof DetailFilters, value: string | string[]) => {
    setDetailFilters((previous) => ({ ...previous, [key]: value }) as DetailFilters);
  }, []);

  return {
    detailFilters,
    setDetailFilters,
    details,
    setDetails,
    detailsLoading,
    detailsLoadingMore,
    detailsError,
    loadDetails,
    invalidateDetails,
    resetDetails,
    detailsExporting,
    exportDetailsCsv,
    updateDetailFilter,
  };
}
