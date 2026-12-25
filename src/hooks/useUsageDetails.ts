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
import { collectAllDetails, REQUESTS_CSV_MAX_ROWS, requestsToCsv } from '../utils/requestsCsv';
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
import { getLang, localized, t } from '../i18n';
import { localeForLang } from '../utils/format';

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

/** 列表一页的行数；后台刷新把已经翻出来的行一次读回，后端单页最多给 100 行。 */
const PAGE_ROWS = 50;
const MAX_PAGE_ROWS = 100;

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
  /** 导出认的代次：只有条件或账号变了才前进，后台刷新与翻页不打断正在写的文件。 */
  const queryGeneration = useRef(0);
  /** 屏幕上这一份是在哪个数据源、按哪组条件读来的。 */
  const shown = useRef<{ source: string; fetchPage: unknown }>({ source: '', fetchPage: null });
  const loadedDetails = useRef(details);
  loadedDetails.current = details;
  const loadingMore = useRef(detailsLoadingMore);
  loadingMore.current = detailsLoadingMore;

  const fetchDetailsPage = useCallback(async (cursor: string | null, limit: number): Promise<UsageDetailsResponse> => {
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
      cursor,
      limit,
    };
    const response = await invoke<UsageDetailsEnvelope>('get_usage_details', { query });
    const unavailable = unavailableMessage(response, t('detailsMsg.unsupported'));
    if (isUnavailableEnvelope(response)) throw new Error(unavailable || t('detailsMsg.unsupported'));
    if (!queryEchoMatches(response.meta?.query, canonicalQuery, response.meta?.entity)
      || !providersEchoMatches(response.meta?.query, providers)) {
      throw new Error(t('detailsMsg.mismatch'));
    }
    return response;
  }, [currentTimezone, customRange, dataScope, detailFilters.machines, detailFilters.models, detailFilters.providers, detailFilters.search, detailFilters.tools, deviceFilter, range]);

  /**
   * 换条件时先留着上一份（`detailsLoading` 为真而 `details` 还在），读到再整份换掉；换了数据源或设备就不留。
   * 条件没变再读一次是后台刷新：不进「加载中」，已经翻出来的行数照旧，滚动位置和展开的行不会被抢走，没读到也不动。
   * 刷新作废了正在读的「加载更多」时，由它替那一下多读一页；读不到也由它说明原因。
   */
  const loadDetails = useCallback(async (cursor: string | null = null, append = false) => {
    const requestId = beginRequest(detailRequestId);
    const source = `${dataScope}:${deviceFilter}`;
    const refresh = !append && loadedDetails.current !== null && shown.current.fetchPage === fetchDetailsPage;
    const takesOver = refresh && loadingMore.current;
    const shownRows = loadedDetails.current?.items.length ?? 0;
    const wantedRows = refresh ? Math.max(PAGE_ROWS, shownRows + (takesOver ? PAGE_ROWS : 0)) : PAGE_ROWS;
    if (!append && !refresh) invalidateRequest(queryGeneration);
    // 云端 stats 还没到达时，还不知道是否具备明细分页能力，不能诊断为旧版契约：
    // 真的失败了就转述 statsError；没有失败就是仍在加载（T10.180）。
    if (dataScope === 'cloud' && !stats) {
      if (statsError || shown.current.source !== source) setDetails(null);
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
    else if (!refresh) {
      setDetailsLoading(true);
      if (shown.current.source !== source) setDetails(null);
    }
    try {
      let continued = append;
      let response = await fetchDetailsPage(cursor, Math.min(MAX_PAGE_ROWS, wantedRows)).catch((err: unknown) => {
        // 游标作废后再试多少次都一样：从第一页重读，读到再整份换掉。
        if (!append || !isDeadDetailCursor(err) || !isCurrentRequest(detailRequestId, requestId)) throw err;
        continued = false;
        return fetchDetailsPage(null, PAGE_ROWS);
      });
      while (refresh && response.nextCursor && response.items.length < wantedRows && isCurrentRequest(detailRequestId, requestId)) {
        const rest = Math.min(MAX_PAGE_ROWS, wantedRows - response.items.length);
        // 后面几页读不到就先换上已经读到的，余下的照常用「加载更多」接着翻。
        const page = await fetchDetailsPage(response.nextCursor, rest).catch(() => null);
        if (!page) break;
        response = mergeUsageDetails(response, page, true);
      }
      if (!isCurrentRequest(detailRequestId, requestId)) return;
      shown.current = { source, fetchPage: fetchDetailsPage };
      setDetails((previous) => mergeUsageDetails(previous, response, continued));
      setDetailsError('');
    } catch (err) {
      // 后台刷新没读到：手上这些行还是这组条件的，留着，下一次刷新再换。
      if (!isCurrentRequest(detailRequestId, requestId) || (refresh && !takesOver)) return;
      setDetailsError(errorMessage(err));
      if (!append && !refresh) setDetails(null);
    } finally {
      if (isCurrentRequest(detailRequestId, requestId)) {
        setDetailsLoading(false);
        setDetailsLoadingMore(false);
      }
    }
  }, [dataScope, deviceFilter, fetchDetailsPage, stats, statsError]);

  /**
   * 用量 · 请求的「导出 CSV」：沿当前范围与筛选逐页取完（不只是已加载的行），生成 CSV 交给后端写文件。
   * 与列表共用同一份查询，导出的就是列表能翻到的全部行。
   */
  const exportDetailsCsv = useCallback(async (): Promise<{ message: string; path: string }> => {
    if (!details) throw new Error(t('detailsMsg.notLoaded'));
    // 退出登录、切换数据源或改筛选都会让 `queryGeneration` 前进；导出途中一旦变了就放弃，
    // 不把旧账号或旧筛选的数据写到磁盘。
    const generation = queryGeneration.current;
    const assertCurrent = () => {
      if (!isCurrentRequest(queryGeneration, generation)) throw new Error(t('detailsMsg.changed'));
    };
    setDetailsExporting(true);
    try {
      const { items, truncated } = await collectAllDetails(async (cursor) => {
        assertCurrent();
        const page = await fetchDetailsPage(cursor, 100).catch((err: unknown) => {
          throw isDeadDetailCursor(err) ? new Error(t('detailsMsg.changed')) : err;
        });
        assertCurrent();
        return page;
      });
      assertCurrent();
      const result = await invoke<{ message: string; path: string }>('export_usage_csv', { content: requestsToCsv(items, dataScope) });
      return truncated
        ? { ...result, message: t('detailsMsg.truncated', { message: result.message, max: REQUESTS_CSV_MAX_ROWS.toLocaleString(localeForLang(getLang())) }) }
        : result;
    } finally {
      setDetailsExporting(false);
    }
  }, [dataScope, details, fetchDetailsPage]);

  /** 作废在途读取与导出，已显示的明细不动。 */
  const invalidateDetails = useCallback(() => {
    invalidateRequest(detailRequestId);
    invalidateRequest(queryGeneration);
  }, []);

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
