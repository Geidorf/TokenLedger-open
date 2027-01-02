import { t } from '../i18n';
import { isRecord } from './typeGuards';

/** 价格表里一个型号的价格段：什么时候用什么价。后端的规则见 `pricing/schedule.rs`。 */

const PRICE_FIELDS = ['input', 'output', 'cache_input', 'cache_write'] as const;

type PriceField = (typeof PRICE_FIELDS)[number];
type PriceConfig = Record<string, unknown>;

export interface PricePeriod {
  /** 起止都是本地日期；`null` 表示不限。 */
  from: string | null;
  until: string | null;
  rates: Record<PriceField, number | null>;
}

export interface LatestPriceChange {
  /** 现价从哪天起生效（本地日期）。 */
  date: string;
  /** 用户自己改的价，可以撤回或改日期。 */
  byUser: boolean;
  /** 还没到生效日。 */
  upcoming: boolean;
}

function segmentsOf(config: PriceConfig) {
  return (Array.isArray(config.history) ? config.history : [])
    .filter((segment): segment is PriceConfig & { until: string } => (
      isRecord(segment) && typeof segment.until === 'string' && Number.isFinite(Date.parse(segment.until))
    ));
}

function localDate(instant: string) {
  const at = new Date(instant);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

export function latestPriceChange(config: PriceConfig, now = Date.now()): LatestPriceChange | null {
  const segments = segmentsOf(config);
  const last: (typeof segments)[number] | undefined = segments[segments.length - 1];
  if (!last) return null;
  const byUser = last.set_by === 'user';
  return {
    // 官方调价按 UTC 日期登记，用户改的按他本地的一天。
    date: byUser ? localDate(last.until) : last.until.slice(0, 10),
    byUser,
    upcoming: Date.parse(last.until) > now,
  };
}

export function pricePeriods(config: PriceConfig): PricePeriod[] {
  const segments = segmentsOf(config);
  return [...segments, null].map((segment, index) => ({
    from: index > 0 ? localDate(segments[index - 1].until) : null,
    until: segment ? localDate(segment.until) : null,
    rates: Object.fromEntries(PRICE_FIELDS.map((field) => {
      const value = segment?.[field] ?? config[field];
      return [field, typeof value === 'number' ? value : null];
    })) as PricePeriod['rates'],
  }));
}

function withHistory(config: PriceConfig, history: unknown[]): PriceConfig {
  const next = { ...config, history };
  if (history.length === 0) delete (next as PriceConfig).history;
  return next;
}

/** 撤回最近一次改价：之前的价格接着用。 */
export function withdrawPriceChange(config: PriceConfig): PriceConfig {
  const segments = segmentsOf(config);
  const last: (typeof segments)[number] | undefined = segments[segments.length - 1];
  if (!last) return config;
  const next = withHistory(config, segments.slice(0, -1));
  for (const field of PRICE_FIELDS) {
    if (typeof last[field] === 'number') next[field] = last[field];
  }
  // 旧价没有长上下文分档时写成空数组：删掉字段会退回默认表的分档。
  if (Array.isArray(last.tiers) && (last.tiers.length > 0 || Array.isArray(next.tiers))) next.tiers = last.tiers;
  if (isRecord(next._meta) && Array.isArray(last.estimated_fields)) {
    next._meta = { ...next._meta, estimated_fields: last.estimated_fields };
  }
  return next;
}

/** 空闲时段按现价的百分之几计，以及哪几段是高峰（北京时间）；没有这项折扣时为空。 */
export function offPeakDiscount(config: PriceConfig): { percent: number; peakHours: string } | null {
  const rule = config.off_peak;
  if (!isRecord(rule) || typeof rule.multiplier !== 'number' || !Array.isArray(rule.peak_hours_utc)) return null;
  const clock = (hour: unknown) => `${(Number(hour) + 8) % 24}:00`;
  return {
    percent: Math.round(rule.multiplier * 100),
    peakHours: rule.peak_hours_utc
      .filter((range): range is unknown[] => Array.isArray(range))
      .map(([from, to]) => `${clock(from)}–${clock(to)}`)
      .join(t('pricing.offPeak.separator')),
  };
}

/** 现价用于全部历史：不留旧价。 */
export function applyPriceToAllHistory(config: PriceConfig): PriceConfig {
  return withHistory(config, []);
}

/** 换一天生效，钟点不变；日期无效或早于上一段时返回 `null`。 */
export function movePriceChange(config: PriceConfig, date: string): PriceConfig | null {
  const segments = segmentsOf(config);
  const last: (typeof segments)[number] | undefined = segments[segments.length - 1];
  const [year, month, day] = date.split('-').map(Number);
  if (!last || !year || !month || !day) return null;
  const until = new Date(last.until);
  until.setFullYear(year, month - 1, day);
  if (!Number.isFinite(until.getTime())) return null;
  const previous: (typeof segments)[number] | undefined = segments[segments.length - 2];
  if (previous && until.getTime() <= Date.parse(previous.until)) return null;
  return withHistory(config, [...segments.slice(0, -1), { ...last, until: until.toISOString() }]);
}

/** 用户只填了一部分的型号，还有哪几格是估算。 */
export function estimatedFields(config: PriceConfig): string[] {
  const meta = config._meta;
  if (!isRecord(meta) || !Array.isArray(meta.estimated_fields)) return [];
  return meta.estimated_fields.filter((field): field is string => typeof field === 'string');
}

/** 改了一格之后的 `_meta`：待核价行转为用户修改，并记下还有哪几格是估算；清空的格子退回估算。 */
export function metaAfterEdit(meta: unknown, field: PriceField, filled: boolean): unknown {
  if (!isRecord(meta)) return meta;
  const pending = meta.status === 'auto_discovered';
  if (!pending && !Array.isArray(meta.estimated_fields)) return meta;
  const estimated: unknown[] = pending ? [...PRICE_FIELDS] : meta.estimated_fields as unknown[];
  const others = estimated.filter((name) => name !== field);
  return {
    ...meta,
    ...(pending ? { status: 'user_edited', price_source: 'user_override' } : {}),
    estimated_fields: filled ? others : [...others, field],
  };
}
