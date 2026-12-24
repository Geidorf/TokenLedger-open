import type { MessageKey } from '../i18n';
import { cacheHitRate } from '../types';
import { formatEstimatedUsd } from './format';

export interface CacheMetricSource {
  cachedTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export type CacheBreakdown =
  | {
      kind: 'split';
      total: number;
      read: number;
      write: number;
    }
  | {
      kind: 'combined';
      total: number;
    };

export type CacheMetricKind = 'read' | 'write' | 'total';

export interface CacheDetailMetric {
  kind: CacheMetricKind;
  tokens: number;
}

/**
 * 每个指标种类的词表键。
 *
 * 此前这里的中文同时充当**类型值**与**词表键**（`label: '缓存读取'`），于是改措辞就改类型。现在
 * `kind` 是稳定标识，措辞只在这一张表里。
 */
export const CACHE_METRIC_LABEL_KEY: Record<CacheMetricKind, MessageKey> = {
  read: 'logs.cache.read',
  write: 'logs.cache.write',
  total: 'logs.cache.total',
};

/**
 * Preserve unknown read/write provenance without turning it into an empty UI.
 * A split is displayable only when the response explicitly supplies both
 * optional fields; otherwise the historical combined cache value stays intact.
 */
export function resolveCacheBreakdown(source: CacheMetricSource): CacheBreakdown {
  const read = source.cacheReadTokens;
  const write = source.cacheWriteTokens;
  const splitIsProven = typeof read === 'number'
    && Number.isFinite(read)
    && read >= 0
    && typeof write === 'number'
    && Number.isFinite(write)
    && write >= 0
    && read + write === source.cachedTokens;
  if (splitIsProven) {
    return {
      kind: 'split',
      total: source.cachedTokens,
      read: read as number,
      write: write as number,
    };
  }

  return {
    kind: 'combined',
    total: source.cachedTokens,
  };
}

/** 一条用量或一段汇总的缓存复用率（0–1）；读写拆分不能证明、或没有输入时为 null。 */
export function provenCacheReuse(source: CacheMetricSource & { inputTokens: number }): number | null {
  const cache = resolveCacheBreakdown(source);
  return cache.kind === 'split' ? cacheHitRate(source.inputTokens, cache.read) : null;
}

export function cacheDetailMetrics(source: CacheMetricSource): CacheDetailMetric[] {
  const breakdown = resolveCacheBreakdown(source);
  if (breakdown.kind === 'split') {
    return [
      { kind: 'read', tokens: breakdown.read },
      { kind: 'write', tokens: breakdown.write },
    ];
  }
  return [{ kind: 'total', tokens: breakdown.total }];
}

/**
 * 净节省可为负；费用格式化仍保持只接受非负值的原契约。
 *
 * 非有限值时返回调用方给的 [unavailable] 文案——纯格式化函数不该知道界面语言。
 */
export function formatCacheNetSavedUsd(value: number, unavailable: string): string {
  if (!Number.isFinite(value)) return unavailable;
  if (value >= 0) return formatEstimatedUsd(value);
  return value > -0.01 ? '−<$0.01' : `≈−${formatEstimatedUsd(-value).slice(1)}`;
}
