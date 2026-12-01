import type { PriceTableStatus } from '../types';
import { formatLocalDateTime } from './format';
import { t } from '../i18n';
import { isRecord } from './typeGuards';

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isOptionalString = (value: unknown): value is string | null => value === null || typeof value === 'string';

/** 校验 `get_price_table_status` 的返回；形状不对时当作不可得，不拼凑出处。 */
export function parsePriceTableStatus(value: unknown): PriceTableStatus | null {
  if (!isRecord(value)) return null;
  const {
    source, revision, verifiedAt, updatedAt, bundledRevision, bundledVerifiedAt,
    fetchedAt, lastCheckedAt, lastError, autoUpdate, overrideModels,
  } = value;
  if (source !== 'bundled' && source !== 'online') return null;
  if (!isCount(revision) || !isCount(bundledRevision) || !isCount(overrideModels)) return null;
  if (typeof verifiedAt !== 'string' || typeof bundledVerifiedAt !== 'string') return null;
  if (![updatedAt, fetchedAt, lastCheckedAt, lastError].every(isOptionalString)) return null;
  if (typeof autoUpdate !== 'boolean') return null;
  return {
    source,
    revision,
    verifiedAt,
    updatedAt: updatedAt as string | null,
    bundledRevision,
    bundledVerifiedAt,
    fetchedAt: fetchedAt as string | null,
    lastCheckedAt: lastCheckedAt as string | null,
    lastError: lastError as string | null,
    autoUpdate,
    overrideModels,
  };
}

/**
 * 一句话出处，例如「内置价格表（第 2 版）· 官方价核验于 2026-09-24」。
 *
 * 每个片段各成一条键：这段是**组合句**，连接号「·」由这里拼、各片段的措辞归词表。
 */
export function describePriceTableSource(status: PriceTableStatus): string {
  const origin = t(status.source === 'online' ? 'priceTable.source.online' : 'priceTable.source.builtin');
  const parts = [
    t('priceTable.source.revision', { origin, revision: status.revision }),
    t('priceTable.source.verified', { date: status.verifiedAt }),
  ];
  if (status.source === 'online' && status.fetchedAt) {
    parts.push(t('priceTable.source.fetched', { when: formatLocalDateTime(status.fetchedAt) }));
  }
  if (status.overrideModels > 0) {
    parts.push(t('priceTable.source.overrides', { count: status.overrideModels }));
  }
  return parts.join(' · ');
}

/** 最近一次在线检查的结果。 */
export function describePriceTableCheck(status: PriceTableStatus): string {
  if (!status.lastCheckedAt) {
    return t(status.autoUpdate ? 'priceTable.check.pending' : 'priceTable.check.autoOff');
  }
  const when = formatLocalDateTime(status.lastCheckedAt);
  return status.lastError
    ? t('priceTable.check.failed', { when, error: status.lastError })
    : t('priceTable.check.upToDate', { when });
}
