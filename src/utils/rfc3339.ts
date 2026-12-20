// 严格 RFC 3339 → 毫秒时间戳的唯一实现。
//
// 同一个解析此前有三份：`contracts/quota.ts`（最严）、`quotaReset.ts`（逐字复制）、
// `quotaPace.ts`（更宽松，注释写着「与 contracts/quota.ts 相同」——但没有任何机制保证）。
// 它们不只是重复，而是**校验强度不同**：宽松版本把 `2026-02-30` 交给 `Date.parse`，V8 会
// 顺延成 3 月 2 日并返回一个时间戳，于是「不存在的时刻」能算出一段消耗速度。
//
// 因此这里保留最严的那一份：字段范围、闰年与每月天数、时区偏移范围都显式校验，小数秒截到
// 毫秒后再 `Date.parse`（V8 与 macOS WKWebView 的 JavaScriptCore 对超长小数与某些语法解释
// 不同，截断后两边一致）。

const RFC3339_WITH_TIMEZONE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-](\d{2}):(\d{2}))$/i;

/** 严格解析 RFC 3339 时间戳；形状或任一字段不合法时返回 `null`。 */
export function parseRfc3339(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = RFC3339_WITH_TIMEZONE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const utcDesignator = match[8].toUpperCase() === 'Z';
  const offsetHour = utcDesignator ? 0 : Number(match[9]);
  const offsetMinute = utcDesignator ? 0 : Number(match[10]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    year < 1
    || month < 1
    || month > 12
    || day < 1
    || day > daysInMonth[month - 1]
    || hour > 23
    || minute > 59
    || second > 59
    || offsetHour > 23
    || offsetMinute > 59
  ) {
    return null;
  }
  const fraction = match[7]
    ? `.${match[7].slice(0, 3).padEnd(3, '0')}`
    : '';
  const timezone = utcDesignator ? 'Z' : match[8];
  const normalized = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${fraction}${timezone}`;
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? timestamp : null;
}
