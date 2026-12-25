import type { QuotaProviderEnvelope, QuotaWindowSnapshot } from '../types';
import {
  quotaStatusAllowsValues,
  validateQuotaWindowTimeline,
  validateQuotaWindowValues,
} from './contracts/quota';
import { localQuotaProvider } from './quotaProviders';
import { t } from '../i18n';

/**
 * 额度可用等级：只用于着色与摘要排序，不改变任何数值。阈值与壁纸/Android 的
 * 琥珀/危险语义一致：低于 20% 视为紧张，20–49% 为提醒，其余为正常。
 */
export type QuotaLevel = 'ok' | 'warn' | 'critical';

type NamedQuotaProvider = Pick<QuotaProviderEnvelope, 'providerId' | 'displayName'> & Partial<Pick<QuotaProviderEnvelope, 'scope'>>;

/** 采集方式与厂商的说法，不是账号名。 */
const TECHNICAL_SUFFIXES: ReadonlySet<string> = new Set([
  'account usage', 'local usage', 'consumer usage', 'openai codex', 'anthropic claude', 'google antigravity',
]);

/**
 * 信封名里用来分辨账号的那一段：「Codex Team A」→「Team A」，「Codex account usage」→ null；
 * 没以来源名开头的，整段都算。与安卓 `resolveDisplayLabel`、托盘与提醒的 `account_suffix` 同一规则，
 * 用例在 `fixtures/quota-display-v1/cases.json` 的 `accountSuffixes`。
 */
export function quotaAccountSuffix(provider: NamedQuotaProvider): string | null {
  const shortName = localQuotaProvider(provider.providerId)?.name;
  if (!shortName) return null;
  const raw = provider.displayName.trim();
  const rest = raw.slice(shortName.length);
  const named = raw.toLowerCase().startsWith(shortName.toLowerCase()) && (rest === '' || /^[\s·:—-]/.test(rest));
  const suffix = named ? rest.replace(/^[\s·:—-]+/, '') : raw;
  const normalized = suffix.toLowerCase().replace(/\s+/g, ' ');
  const technical = TECHNICAL_SUFFIXES.has(normalized) || (shortName === 'Claude' && normalized === 'code');
  return suffix && !technical ? suffix : null;
}

/**
 * 来源在界面上的名字。看板、挂件与设置页必须叫同一个名字——用户在设置里钉住
 * 「Claude」，挂件上就得写「Claude」。
 *
 * 平时是短名；`siblings`（同一屏的全部来源）里同一来源不止一个账号时才带账号后缀（`Codex · Team A`）。
 */
export function providerDisplayName(provider: NamedQuotaProvider, siblings: readonly NamedQuotaProvider[] = []): string {
  const shortName = localQuotaProvider(provider.providerId)?.name;
  if (!shortName) return provider.scope === 'manual-budget' ? t('quota.manualBudget') : provider.displayName;
  const accounts = siblings.filter((item) => item.providerId === provider.providerId).length;
  const suffix = accounts > 1 ? quotaAccountSuffix(provider) : null;
  return suffix ? `${shortName} · ${suffix}` : shortName;
}

/** 可用低于这个百分比算告急；速度预测的「会偏紧」用同一条线。 */
export const CRITICAL_REMAINING_PERCENT = 20;

export function quotaLevel(remainingPercent: number): QuotaLevel {
  if (!Number.isFinite(remainingPercent) || remainingPercent < CRITICAL_REMAINING_PERCENT) return 'critical';
  if (remainingPercent < 50) return 'warn';
  return 'ok';
}

export interface QuotaWindowReading {
  /** 已四舍五入的可用百分比 0–100。 */
  remaining: number;
  /** 窗口按观测时间与重置时间推算后的有效状态。 */
  status: 'ok' | 'stale';
  resetsAt?: string;
}

/** 观测超龄或重置时间已过，`ok` 的窗口也按过期看。调用方先确认时间线合法。 */
export function quotaWindowOutdated(
  window: Pick<QuotaWindowSnapshot, 'observedAt' | 'staleAfterSeconds' | 'resetsAt'>,
  now: number,
): boolean {
  const resetsAt = window.resetsAt ? new Date(window.resetsAt).getTime() : Number.NaN;
  return now >= new Date(window.observedAt).getTime() + window.staleAfterSeconds * 1_000 || resetsAt <= now;
}

/** 界面上的可用百分比：先对已用取整再取差，已用与可用两个数因此总能凑成 100。 */
export function remainingPercent(used: number): number {
  return 100 - Math.round(used);
}

/**
 * 只对来源直接给出百分比、且时间线可信的窗口给出读数；绝对余额、unlimited、
 * 错误与需授权的窗口返回 null——摘要与仪表一样不构造虚假进度。
 */
export function readQuotaWindow(window: QuotaWindowSnapshot, now: number): QuotaWindowReading | null {
  if (!quotaStatusAllowsValues(window.status)) return null;
  const values = validateQuotaWindowValues(window);
  if (!values || values.kind !== 'percent' || !validateQuotaWindowTimeline(window)) return null;
  return {
    remaining: remainingPercent(values.used),
    status: window.status === 'stale' || quotaWindowOutdated(window, now) ? 'stale' : 'ok',
    resetsAt: window.resetsAt,
  };
}

/**
 * 显示出来的可用是 0，并且还没到重置时间。重置前额度不会自己回来，所以读数过期也照样算用完；
 * 没有重置时间时只信新鲜读数。
 */
export function quotaUsedUp({ remaining, status, resetsAt }: QuotaWindowReading, now: number): boolean {
  if (remaining > 0) return false;
  const at = resetsAt ? new Date(resetsAt).getTime() : Number.NaN;
  return Number.isFinite(at) ? at > now : status === 'ok';
}

export interface QuotaWindowHighlight extends QuotaWindowReading {
  providerId: string;
  scope: QuotaWindowSnapshot['scope'];
  providerName: string;
  windowId: string;
  windowLabel: string;
  level: QuotaLevel;
}

/** 同一来源的两个账号可能有同名窗口，所以键里带上范围。 */
export function quotaHighlightKey({ providerId, scope, windowId }: Pick<QuotaWindowHighlight, 'providerId' | 'scope' | 'windowId'>): string {
  return `${providerId}:${scope}:${windowId}`;
}

interface HighlightLabels {
  providerName: (provider: QuotaProviderEnvelope) => string;
  windowLabel: (window: QuotaWindowSnapshot, provider: QuotaProviderEnvelope) => string | null;
}

/** 可用比例低的在前，同比例时重置更早的在前；还相同时由调用方决定。 */
export function compareQuotaReadings(left: QuotaWindowReading, right: QuotaWindowReading): number {
  if (left.remaining !== right.remaining) return left.remaining - right.remaining;
  const leftReset = left.resetsAt ? new Date(left.resetsAt).getTime() : Number.POSITIVE_INFINITY;
  const rightReset = right.resetsAt ? new Date(right.resetsAt).getTime() : Number.POSITIVE_INFINITY;
  return leftReset === rightReset ? 0 : leftReset - rightReset;
}

/**
 * 收集全部可读窗口并按"可用比例升序、同比例时重置更早者优先"排序。
 * 第一项即"最紧额度"。窗口标签由调用方提供，避免与展示层互相依赖。
 */
export function collectQuotaHighlights(
  providers: readonly QuotaProviderEnvelope[],
  now: number,
  labels: HighlightLabels,
): QuotaWindowHighlight[] {
  const highlights: QuotaWindowHighlight[] = [];
  for (const provider of providers) {
    if (provider.status !== 'ok' && provider.status !== 'stale') continue;
    for (const window of provider.windows) {
      const reading = readQuotaWindow(window, now);
      if (!reading) continue;
      const windowLabel = labels.windowLabel(window, provider);
      if (!windowLabel) continue;
      highlights.push({
        ...reading,
        providerId: provider.providerId,
        scope: provider.scope,
        providerName: labels.providerName(provider),
        windowId: window.windowId,
        windowLabel,
        level: quotaLevel(reading.remaining),
      });
    }
  }
  return highlights.sort((left, right) => compareQuotaReadings(left, right)
    || quotaHighlightKey(left).localeCompare(quotaHighlightKey(right)));
}
