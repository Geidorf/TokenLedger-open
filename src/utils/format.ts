// Shared formatting helpers. These are intentionally tiny and side-effect
// free so they can be imported from any component without dragging in
// chart code. Words and dates follow the UI language by themselves; callers
// that write files in a fixed language (report exports) check for unknown values first.

import { getLang, t, type Lang } from '../i18n';

const ZH_NUMBER = new Intl.NumberFormat('zh-CN');

export function formatNum(num: number): string {
  return ZH_NUMBER.format(Math.round(num || 0));
}

// USD with fixed 2 decimals and thousands grouping ($1,234.57). Kept beside
// formatNum so currency formatting lives in one place instead of being
// re-derived with `.toFixed(2)` at every call site (which dropped grouping
// separators for four-figure costs).
const USD = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Axis ticks only (T10.154 §4.1): `$12`, no `≈`. A tick is always a finite
 * number, so the `$0.00` fallback never stands in for an unknown cost; every
 * amount a reader sees goes through `formatEstimatedUsd` or `formatSignedUsd`.
 */
export function formatUsd(value: number): string {
  return `$${USD.format(Number.isFinite(value) ? value : 0)}`;
}

// 预估费用的通用格式（T10.154 §4.1、§2.8；GLB-01）：输入可以是 number | null | undefined。
// 缺失、非有限或为负都是「不可得」，绝不画成 $0.00；真实 0 显示 ≈$0.00。
const costUnavailable = () => t('format.unavailable');

const USD_RECORD = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

/** 可以当作已知费用展示的值：有限且不为负。 */
export function isKnownCost(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * 预估费用：`summary`（KPI、汇总条、排行、海报、简报、挂件）写 `≈$1,422.78`，0 < v < 0.01 写 `<$0.01`；
 * `record`（明细单条记录）v < $1 保留 4 位（`≈$0.0012`，不足 0.0001 写 `<$0.0001`），v ≥ $1 保留 2 位。
 * 已知为 0 都写 `≈$0.00`；未知写「不可得」。
 */
export function formatEstimatedUsd(value: number | null | undefined, kind: 'summary' | 'record' = 'summary'): string {
  if (!isKnownCost(value)) return costUnavailable();
  if (value === 0) return '≈$0.00';
  if (kind === 'record' && value < 1) {
    if (value < 0.00005) return '<$0.0001';
    // 先舍入到 4 位，结果 ≥ 1 时改用 2 位（T10.186 评审 P3-4）：0.99995 舍入后是 1.0000，
    // 应显示 ≈$1.00 而不是 ≈$1.0000。
    const rounded4 = USD_RECORD.format(value);
    return Number(rounded4) >= 1 ? `≈$${USD.format(Number(rounded4))}` : `≈$${rounded4}`;
  }
  return value < 0.01 ? '<$0.01' : `≈$${USD.format(value)}`;
}

/**
 * 把一个金额写法拆成「到两位小数为止」与「之后的位数」，供右对齐的金额列按小数点对齐（评审 V6）：
 * 明细单条记录不足 $1 保留 4 位、其余 2 位（REQ：T10.186），混排时小数点不成列。列里给后一段留固定
 * 宽度，`≈$5.95` 与 `≈$0.1330` 的小数点就落在同一条竖线上，数值与位数规则都不变。
 * 不是金额（「不可得」）时整段放在 `head`。
 */
export function splitCostAtCents(text: string): { head: string; tail: string } {
  const match = /^(.*\.\d{2})(\d*)$/u.exec(text);
  return match ? { head: match[1], tail: match[2] } : { head: text, tail: '' };
}

/** 差值的绝对值部分，正负号由调用方加（`describeMetricChange`）：`$3.20`、`<$0.01`，不带 ≈。 */
export function formatUsdMagnitude(value: number | null | undefined): string {
  if (!isKnownCost(value)) return costUnavailable();
  if (value === 0) return '$0.00';
  return value < 0.01 ? '<$0.01' : `$${USD.format(value)}`;
}

/** 差值：带正负号、不带 ≈，负号用 U+2212（`+$3.20`、`−$1.05`）；0 写 `$0.00`，未知写「不可得」。 */
export function formatSignedUsd(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return costUnavailable();
  if (value === 0) return '$0.00';
  return `${value > 0 ? '+' : '−'}${formatUsdMagnitude(Math.abs(value))}`;
}

/**
 * 有符号百分比：与 `formatSignedUsd` 共用同一套正负号规则，负号用 U+2212，不用 ASCII 连字符
 * （T10.186 评审 P3-4：趋势 tooltip 里金额已经是 U+2212，百分比却还是 `toFixed` 的 ASCII `-`）。
 * 0 不带符号；未知写「不可得」。`digits` 默认保留 1 位小数。舍入到 `digits` 位后才是 0 的极小值
 * 同样不带符号（比如 digits=1 时 -0.03 写成 `0.0%`，不是 `−0.0%`）——按显示出来的数判断正负号，
 * 不按原始值的符号位（T10.197 评审 P3-5，对应 T10.186 复查 N-2 的姊妹缺口）。
 */
export function formatSignedPercent(value: number | null | undefined, digits = 1): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return costUnavailable();
  const text = `${Math.abs(value).toFixed(digits)}%`;
  if (Number(Math.abs(value).toFixed(digits)) === 0) return text;
  return `${value > 0 ? '+' : '−'}${text}`;
}

/**
 * 占比（0–1 的份额）写成百分比：**不低于 10% 写整数，低于 10% 保留 1 位小数，恰好为 0 写 `0%`**。
 *
 * 这条规则此前在 `ContextComposition`、`UsageSplitPanel`、`SessionDetailPage` 各写一遍
 * （只有 null 的处理与 `0` 的写法不同——null 是调用点自己的形态）。三处都是「构成里的一项占多少」，
 * 同一个口径不该有三份实现：改一处精度而漏掉另两处，用户会在同一屏看到两种舍入。
 *
 * 与 `formatSignedPercent` 的区别：那个写**变化率**（带正负号、未知写「不可得」），这个写**份额**
 * （无符号、未知由调用方决定写什么）。两者语义不同，不合并。
 */
export function formatSharePercent(share: number): string {
  return `${(share * 100).toFixed(share >= 0.1 || share === 0 ? 0 : 1)}%`;
}

/**
 * 缓存复用率（`cacheHitRate` 的 0–1 结果）的唯一写法：一律 1 位小数，缓存读为 0 写 `0.0%`；
 * 只有 null（没有可信的读写拆分，或输入与缓存读都是 0）才写「不可得」。
 * 界面、报告与导出都走这里；`lang` 只给语言固定的导出件传。
 */
export function formatCacheReuse(rate: number | null, lang?: Lang): string {
  return rate === null ? t('format.unavailable', undefined, lang) : `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}

// Token magnitudes: K keeps one decimal, M and B keep two (T10.161 added B, so
// cache-inclusive totals no longer render as `3456.78M`). The unit follows the
// absolute value and the sign is kept, so negative deltas abbreviate the same
// way positive ones do. A value that rounds up to 1000 of a unit moves to the
// next unit (999,999 → `1.00M`, not `1000.0K`); B is the largest unit, so
// ≥ 999.995B stays `1000.00B` (a personal ledger does not reach 1e12 tokens).
// Missing or non-finite input (null, undefined, NaN, ±Infinity) is unknown, not
// zero: it renders `—`, never `0` and never text built from `Infinity`/`NaN`
// (GLB-01). Magnitudes below 0.5 render `0` without a sign (no `-0`).
const TOKEN_UNITS = [
  { base: 1_000, suffix: 'K', digits: 1 },
  { base: 1_000_000, suffix: 'M', digits: 2 },
  { base: 1_000_000_000, suffix: 'B', digits: 2 },
] as const;

// Rounds `numerator / denominator` (both non-negative, denominator > 0) to the
// nearest integer, ties away from zero (i.e. up, since neither operand is
// negative) — via exact integer arithmetic, so the result never depends on the
// binary imprecision of dividing by 1e3/1e6/1e9 (T10.204; 1,150 / 1,000 = 1.15
// is not exactly representable in binary, so `(1.15).toFixed(1)` rounds down
// to `1.1` instead of the decimal-correct, half-away-from-zero `1.2`).
function divideRoundHalfAwayFromZero(numerator: number, denominator: number): number {
  const whole = Math.floor(numerator / denominator);
  const remainder = numerator - whole * denominator;
  return remainder * 2 >= denominator ? whole + 1 : whole;
}

// `magnitude / TOKEN_UNITS[unitIndex].base` formatted with that unit's decimal
// digits, rounded on the displayed decimal value rather than the binary float
// (T10.204). Real token counts are non-negative integers, which keeps this in
// exact integer arithmetic; a fractional `magnitude` (only reachable from the
// frontend, e.g. an average) falls back to `Intl.NumberFormat`, whose rounding
// `formatEstimatedUsd` above already relies on for the same reason.
function formatUnitMagnitude(magnitude: number, unitIndex: number): string {
  const { base, digits } = TOKEN_UNITS[unitIndex];
  if (Number.isInteger(magnitude)) {
    const scaled = divideRoundHalfAwayFromZero(magnitude * 10 ** digits, base);
    const text = String(scaled).padStart(digits + 1, '0');
    // Every TOKEN_UNITS entry has digits >= 1 (K keeps 1, M/B keep 2), so the
    // decimal point always lands inside `text` — no digits === 0 case exists.
    return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
  }
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  }).format(magnitude / base);
}

export function formatTokens(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const val = Number(value);
  if (!Number.isFinite(val)) return '—';
  const negative = val < 0;
  const magnitude = Math.abs(val);
  // Rounded on the non-negative magnitude, never the signed value: `Math.round`
  // on a negative input in [-0.5, 0) returns `-0` (formatTokens(-0.5) used to
  // print "-0"). The sign is re-applied afterwards, and only when non-zero.
  const roundedWhole = Math.round(magnitude);
  if (roundedWhole < 1_000) {
    return roundedWhole === 0 ? formatNum(0) : formatNum(negative ? -roundedWhole : roundedWhole);
  }
  let unit: number = magnitude >= 1_000_000_000 ? 2 : magnitude >= 1_000_000 ? 1 : 0;
  let text = formatUnitMagnitude(magnitude, unit);
  if (Number(text) >= 1_000 && unit < TOKEN_UNITS.length - 1) {
    unit += 1;
    text = formatUnitMagnitude(magnitude, unit);
  }
  return `${negative ? '-' : ''}${text}${TOKEN_UNITS[unit].suffix}`;
}

// Chart axis ticks (T10.179, T10.164 review N3): the same K/M/B ladder and
// carry as formatTokens, with trailing zeros trimmed because ticks are round
// numbers: `1.5M`, `2B` (never `2000M`), 999,950 → `1M` (never `1000K`).
// Magnitudes below 1000 print as given, so a fractional tick such as 0.5 keeps
// its value. A non-finite value is unknown and never becomes a number (GLB-01).
export function formatAxisTokens(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const magnitude = Math.abs(value);
  if (magnitude < 1_000) return String(value);
  let unit: number = magnitude >= 1_000_000_000 ? 2 : magnitude >= 1_000_000 ? 1 : 0;
  let scaled = Number(formatUnitMagnitude(magnitude, unit));
  if (scaled >= 1_000 && unit < TOKEN_UNITS.length - 1) {
    unit += 1;
    scaled = Number(formatUnitMagnitude(magnitude, unit));
  }
  return `${value < 0 ? '-' : ''}${scaled}${TOKEN_UNITS[unit].suffix}`;
}

// 时间戳本地化的预设集合。每一条都是**既有**调用点逐字保留下来的选项组合，
// 不是重新设计的样式：改任何一条都会改掉某个界面上已经显示过的时间串。
//   full          设置页、简报、价目表、统计完成时间（原 formatLocalDateTime）
//   compact       明细表行时间（原 LogsTable.formatTimestamp）
//   minute        实体面板首次/最近出现与记录时间（原 EntityDashboardModal.formatDateTime）
//   weekdayTime   额度重置的绝对时间（原 quotaDisplay.formatReset）
//   clock         今天之内的额度重置钟点
//   monthDayTime  额度读数时间（原 quotaDisplay.observedTime）——en 保留 AM/PM
//   monthDayTime24 额度来源「截至」（原 quotaSourceView.formatSourceAsOf）——24 小时制
// monthDayTime 与 monthDayTime24 只差 hour12，en-US 下前者是 `10/06, 04:05 PM`、
// 后者是 `10/06, 16:05`，两处界面确实不同，不合并。
const DATE_TIME_PRESETS = {
  full: { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' },
  compact: { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' },
  minute: { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' },
  weekdayTime: { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false },
  clock: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  monthDayTime: { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' },
  monthDayTime24: { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false },
  // 与 monthDayTime24 只差「月不补零」：桌面小组件宽度固定，`7/15 14:05` 比 `07/15 14:05`
  // 少一个字符。此前小组件自己 new 了一个写死 `zh-CN` 的格式化器，英文界面会看到中式日期。
  monthDayTimeNarrow: { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export type LocalDateTimePreset = keyof typeof DATE_TIME_PRESETS;

/** UI 语言 → Intl locale。额度展示层原先各写一份，现统一从这里取。 */
export function localeForLang(lang: Lang): string {
  return lang === 'en' ? 'en-US' : 'zh-CN';
}

// Intl.DateTimeFormat 的构造比 format() 贵一到两个数量级，而时间戳格式化发生在
// 每行明细、每张额度卡片上。按「locale + 选项」缓存实例：键来自上面的常量预设，
// 键序固定，不会因为对象字面量的书写顺序变化而漏命中。
const DATE_TIME_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function dateTimeFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  const cached = DATE_TIME_FORMATTERS.get(key);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat(locale, options);
  DATE_TIME_FORMATTERS.set(key, created);
  return created;
}

/**
 * 本地化时间戳，全前端唯一实现（此前有六份各自 new Intl.DateTimeFormat）。
 *
 * `lang` 缺省跟随界面语言：曾经缺省 `'zh'`，漏传的页面在英文界面里就显示中式日期。
 * `fallback` 是解析失败时的返回值，缺省「时间未知」；明细表与额度来源卡片
 * 要回显原始串，就把它自己传进来。
 */
export function formatLocalDateTime(
  value: string | Date,
  lang: Lang = getLang(),
  preset: LocalDateTimePreset = 'full',
  fallback = t('format.timeUnknown', undefined, lang),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  const text = dateTimeFormatter(localeForLang(lang), DATE_TIME_PRESETS[preset]).format(date);
  // zh-CN 的短星期与时分之间没有空格（`周二16:05`），en-US 自带（`Tue 16:05`）。
  // 旧实现（quotaDisplay.formatReset）在这里补一个空格，行为原样保留。
  return preset === 'weekdayTime' ? text.replace(/^(周.)/, '$1 ') : text;
}

/**
 * 耗时（明细行、会话详情）：1 秒以内写毫秒，否则一位小数的秒。
 *
 * 同一段拼法此前有三份（`LogsTable`、`SessionDetailPage`、`GatewayRequestLog`），
 * 且三份精度不一致。这里保留两条**已存在**的显示规则，而不是擅自统一：
 * 网关请求日志要看亚秒差异，明细行看一位小数就够。统一精度属于产品决策，
 * 记在 `docs/architecture/backlog.md`，不由重构顺手改。
 */
export function formatLatency(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** 耗时（网关请求日志）：不可得写破折号；10 秒以内保留两位小数，更长的保留一位。 */
export function formatLatencyDetailed(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}
