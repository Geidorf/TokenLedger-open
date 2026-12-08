import type { PriceTableStatus } from '../types';
import { invoke } from '@tauri-apps/api/core';
import { formatLocalDateTime } from './format';
import { t } from '../i18n';
import { isRecord } from './typeGuards';

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isOptionalString = (value: unknown): value is string | null => value === null || typeof value === 'string';

/**
 * 读一次价格表出处：调 `get_price_table_status` 并校验，**任何失败都当作不可得**（null）。
 *
 * 「调命令 → 校验 → 失败给 null」这三步此前在 `useSettings`、`CostHelpButton`、
 * `PriceTableStatusRow` 各写一遍。三处都是「出处读不到就不显示」，不该有三份判断：
 * 某一处忘了 catch 或忘了校验，用户就会看到「undefined」或一个形状不对的对象。
 */
export async function readPriceTableStatus(): Promise<PriceTableStatus | null> {
  try {
    return parsePriceTableStatus(await invoke<unknown>('get_price_table_status'));
  } catch {
    return null;
  }
}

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
