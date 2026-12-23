import { t } from '../i18n';
import type { DataScope, LogHistoryItem, UsageDetailsResponse } from '../types';
import { cacheHitRate, isEstimatedLogItem } from '../types';
import { resolveCacheBreakdown } from './cacheDisplay';
import { trimAsciiQueryEdges } from './contracts/statsQuery';
import { outputTokensPerSecond } from './usageSplit';

/**
 * 用量 · 请求的「导出 CSV」：导出当前范围与筛选下的全部行，
 * 不只是已加载的那一页。列与界面同一口径：缓存读写只在拆分可证明时分列，否则只给合计；
 * 缺失的值写空，不写 0。耗时、输出速度与 Context 构成字节数只有网关记录带，新列追加在末尾。
 */
export const REQUESTS_CSV_COLUMNS = [
  'time',
  'tool',
  'model',
  'provider',
  'source',
  'granularity',
  'requests',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cached_tokens',
  'cache_hit_rate',
  'cost_usd',
  'usage_estimated',
  'session_id',
  'machine_id',
  'latency_ms',
  'output_tokens_per_sec',
  'context_system_bytes',
  'context_tools_bytes',
  'context_history_bytes',
  'context_tool_results_bytes',
  'context_attachments_bytes',
] as const;

/** 一次导出最多取的行数；超过时只导出前这么多行并告知，避免把界面卡死。 */
export const REQUESTS_CSV_MAX_ROWS = 50_000;

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  // 单元格内换行压成空格，保证一行一条记录，导出条数按行数计才准确。
  const flat = value.replace(/\r\n|[\r\n]/g, ' ');
  // 表格软件会把 = + - @ 开头的文本当公式执行，加单引号让它保持文本。
  const text = /^[=+\-@\t]/.test(flat) ? `'${flat}` : flat;
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * `source`：本机明细缺省即扫描（契约 §2.5）；云端小时聚合可能混有网关与扫描记录且不带来源，留空不猜。
 * `usage_estimated`：Token 用量是否为约数（来源日志未给精确用量），不是费用是否按价格表估算。
 */
export function requestCsvRow(item: LogHistoryItem, scope: DataScope = 'local'): string {
  const cache = resolveCacheBreakdown(item);
  const read = cache.kind === 'split' ? cache.read : null;
  const hit = read === null ? null : cacheHitRate(item.inputTokens, read);
  const speed = outputTokensPerSecond(item.outputTokens, item.latencyMs);
  const cells: (string | number | null | undefined)[] = [
    item.timestamp,
    item.tool,
    item.model,
    item.provider,
    item.source ?? (scope === 'local' ? 'scan' : null),
    item.granularity ?? 'request',
    item.requests || 1,
    item.inputTokens,
    item.outputTokens,
    read,
    cache.kind === 'split' ? cache.write : null,
    item.cachedTokens,
    hit === null ? null : Number(hit.toFixed(4)),
    item.cost,
    isEstimatedLogItem(item) ? 'true' : 'false',
    item.sessionId,
    item.machineId,
    item.latencyMs,
    speed === null ? null : Number(speed.toFixed(2)),
    item.context?.systemBytes,
    item.context?.toolsBytes,
    item.context?.historyBytes,
    item.context?.toolResultsBytes,
    item.context?.attachmentsBytes,
  ];
  return cells.map(csvCell).join(',');
}

export function requestsToCsv(items: LogHistoryItem[], scope: DataScope = 'local'): string {
  return [REQUESTS_CSV_COLUMNS.join(','), ...items.map((item) => requestCsvRow(item, scope))].join('\n') + '\n';
}

export interface CollectedDetails {
  items: LogHistoryItem[];
  /** 达到行数上限而停止；true 时导出的只是前 `REQUESTS_CSV_MAX_ROWS` 行。 */
  truncated: boolean;
}

/** 只有正常末页能结束导出。续页必须同时推进行数与游标，否则可能写出半份文件或无限取空页。 */
function checkedNextCursor(page: UsageDetailsResponse, seen: ReadonlySet<string>): string | null {
  const next = page.nextCursor ?? null;
  if (Array.isArray(page.items)) {
    if (page.hasMore === false && next === null) return null;
    if (page.hasMore === true && page.items.length > 0 && typeof next === 'string') {
      const cursorKey = trimAsciiQueryEdges(next);
      if (cursorKey !== '' && !seen.has(cursorKey)) return next;
    }
  }
  throw new Error(t('detailsMsg.invalidPage'));
}

/** 沿游标逐页取完当前筛选下的明细。拉取或分页校验失败时不写文件。 */
export async function collectAllDetails(
  fetchPage: (cursor: string | null) => Promise<UsageDetailsResponse>,
  maxRows = REQUESTS_CSV_MAX_ROWS,
): Promise<CollectedDetails> {
  const items: LogHistoryItem[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    const page = await fetchPage(cursor);
    const next = checkedNextCursor(page, seenCursors);
    const take = Math.min(page.items.length, maxRows - items.length);
    for (let i = 0; i < take; i++) items.push(page.items[i]);
    if (next === null || items.length >= maxRows) {
      return { items, truncated: take < page.items.length || next !== null };
    }
    // 本机和云端命令都裁掉游标边缘的 ASCII 空白：用同一身份判重，但仍原样传递游标。
    seenCursors.add(trimAsciiQueryEdges(next));
    cursor = next;
  }
}
