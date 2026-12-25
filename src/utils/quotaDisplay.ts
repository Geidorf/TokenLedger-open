// 额度展示层：把规范化额度窗口翻成人能读的标签、金额、重置时间、分组与预测句子。
//
// 这里只有纯函数与文案键，没有任何 React 或 DOM 依赖。它原先长在 `components/QuotaPanel.tsx`
// 里，于是「额度面板」成了这些语义的所有者：设置页要显示同一个窗口标签时只能反向 import
// 组件，两个组件互相 import 形成环。现在语义归此处，组件只负责画。
//
// 口径来源：`docs/contracts/quota-provider-v1.md` §2.2（币种、窗口、重置时间与百分比）。

import type { QuotaProviderEnvelope, QuotaWindowSnapshot } from '../types';
import { format, getLang, t, localized, type MessageKey } from '../i18n';
import { formatLocalDateTime, localeForLang } from './format';
import {
  quotaStatusAllowsValues,
  validateQuotaAction,
  validateQuotaProviderEnvelopeStructure,
  validateQuotaWindowTimeline,
  validateQuotaWindowValues,
} from './frontendContracts';
import { quotaUsedUp, quotaWindowOutdated, readQuotaWindow, remainingPercent, type QuotaWindowReading } from './quotaOverview';
import { isCompanyQuotaProvider, localQuotaProvider } from './quotaProviders';
import { computeQuotaPace, describeQuotaPace, type QuotaPace, type QuotaPaceCopy } from './quotaPace';

/** 用户另行安装的额度桥接 CLI 的展示名：内置主路径失败时代替它被引用。 */
export const FALLBACK_CLI_NAME = 'CodexBar';

// ---- 原因码文案 ----
// 原因码到文案只在这里登记：看板用一句短说明，设置页按来源种类另有更具体的句子与下一步。
// 设置页的三张表只收看板表里已有的码；没登记的码各自回落到通用句。

const REASON_LABELS = localized({
  local_authorization_required: 'quota.reason.localAuthorizationRequired',
  claude_local_authorization_required: 'quota.reason.claudeLocalAuthorizationRequired',
  claude_statusline_snapshot_missing: 'quota.reason.claudeStatuslineSnapshotMissing',
  claude_statusline_snapshot_invalid: 'quota.reason.claudeStatuslineSnapshotInvalid',
  claude_native_authorization_required: 'quota.reason.claudeNativeAuthorizationRequired',
  claude_native_cli_unavailable: 'quota.reason.claudeNativeCliUnavailable',
  claude_native_timeout: 'quota.reason.claudeNativeTimeout',
  claude_native_usage_unavailable: 'quota.reason.claudeNativeUsageUnavailable',
  claude_native_subscription_unavailable: 'quota.reason.claudeNativeSubscriptionUnavailable',
  claude_native_response_invalid: 'quota.reason.claudeNativeResponseInvalid',
  claude_codexbar_unavailable: 'quota.reason.claudeFallbackCliUnavailable',
  claude_codexbar_timeout: 'quota.reason.claudeFallbackCliTimeout',
  claude_codexbar_response_invalid: 'quota.reason.claudeFallbackCliResponseInvalid',
  antigravity_local_authorization_required: 'quota.reason.antigravityLocalAuthorizationRequired',
  antigravity_native_authorization_required: 'quota.reason.antigravityNativeAuthorizationRequired',
  antigravity_native_source_not_found: 'quota.reason.antigravityNativeSourceNotFound',
  antigravity_native_port_unavailable: 'quota.reason.antigravityNativePortUnavailable',
  antigravity_native_timeout: 'quota.reason.antigravityNativeTimeout',
  antigravity_native_response_invalid: 'quota.reason.antigravityNativeResponseInvalid',
  antigravity_codexbar_unavailable: 'quota.reason.antigravityFallbackCliUnavailable',
  antigravity_codexbar_timeout: 'quota.reason.antigravityFallbackCliTimeout',
  antigravity_codexbar_response_invalid: 'quota.reason.antigravityFallbackCliResponseInvalid',
  consumer_api_unavailable: 'quota.reason.consumerApiUnavailable',
  source_not_found: 'quota.reason.sourceNotFound',
  app_server_unavailable: 'quota.reason.appServerUnavailable',
  app_server_timeout: 'quota.reason.appServerTimeout',
  app_server_auth_required: 'quota.reason.appServerAuthRequired',
  permission_denied: 'quota.reason.permissionDenied',
  secure_storage_unavailable: 'quota.reason.secureStorageUnavailable',
  source_schema_unsupported: 'quota.reason.sourceSchemaUnsupported',
  source_scan_truncated: 'quota.reason.sourceScanTruncated',
  source_temporarily_unavailable: 'quota.reason.sourceTemporarilyUnavailable',
  observation_stale: 'quota.reason.observationStale',
  reset_elapsed: 'quota.reason.resetElapsed',
  provider_worker_failed: 'quota.reason.providerWorkerFailed',
  provider_cache_unavailable: 'quota.reason.providerCacheUnavailable',
  credits_unlimited: 'quota.reason.creditsUnlimited',
  admin_key_required: 'quota.reason.adminKeyRequired',
  api_key_required: 'quota.reason.apiKeyRequired',
  rate_limited: 'quota.reason.rateLimited',
  upstream_unavailable: 'quota.reason.upstreamUnavailable',
  balance_unavailable: 'quota.reason.balanceUnavailable',
  experimental_consent_required: 'quota.reason.experimentalConsentRequired',
});

export type QuotaReasonCode = keyof typeof REASON_LABELS;

/** 未登记的码（例如更新的后端）查不到文案，由调用方回落。 */
function reasonText(table: Partial<Record<QuotaReasonCode, string>>, reasonCode: string | undefined): string | undefined {
  return reasonCode ? table[reasonCode as QuotaReasonCode] : undefined;
}

export function quotaReasonLabel(reasonCode: string | undefined, fallback: string) {
  const label = reasonText(REASON_LABELS, reasonCode);
  return label ? format(label, { cli: FALLBACK_CLI_NAME }) : fallback;
}

export type QuotaSourceAction = 'install' | 'read';

interface ReasonCopy {
  sentence: string;
  action: QuotaSourceAction | null;
  detail: string;
}

interface ReasonCopyKeys {
  sentence: MessageKey;
  action: QuotaSourceAction | null;
  detail: MessageKey;
}

const SOURCE_REASON_COPY: Partial<Record<QuotaReasonCode, ReasonCopyKeys>> = {
  app_server_auth_required: { sentence: 'qs.reason.appServerAuthRequired', action: null, detail: 'qs.reason.appServerAuthRequired.detail' },
  app_server_unavailable: { sentence: 'qs.reason.appServerUnavailable', action: null, detail: 'qs.reason.appServerUnavailable.detail' },
  app_server_timeout: { sentence: 'qs.reason.appServerTimeout', action: null, detail: 'qs.reason.appServerTimeout.detail' },
  claude_statusline_snapshot_missing: { sentence: 'qs.reason.claudeStatuslineSnapshotMissing', action: null, detail: 'qs.reason.claudeStatuslineSnapshotMissing.detail' },
  claude_statusline_snapshot_invalid: { sentence: 'qs.reason.claudeStatuslineSnapshotInvalid', action: null, detail: 'qs.reason.claudeStatuslineSnapshotInvalid.detail' },
  claude_native_authorization_required: { sentence: 'qs.reason.claudeNativeAuthorizationRequired', action: 'read', detail: 'qs.reason.claudeNativeAuthorizationRequired.detail' },
  claude_native_cli_unavailable: { sentence: 'qs.reason.claudeNativeCliUnavailable', action: 'install', detail: 'qs.reason.claudeNativeCliUnavailable.detail' },
  claude_native_timeout: { sentence: 'qs.reason.claudeNativeTimeout', action: 'read', detail: 'qs.reason.claudeNativeTimeout.detail' },
  claude_native_usage_unavailable: { sentence: 'qs.reason.claudeNativeUsageUnavailable', action: 'read', detail: 'qs.reason.claudeNativeUsageUnavailable.detail' },
  claude_native_subscription_unavailable: { sentence: 'qs.reason.claudeNativeSubscriptionUnavailable', action: null, detail: 'qs.reason.claudeNativeSubscriptionUnavailable.detail' },
  claude_native_response_invalid: { sentence: 'qs.reason.claudeNativeResponseInvalid', action: 'read', detail: 'qs.reason.claudeNativeResponseInvalid.detail' },
  claude_codexbar_unavailable: { sentence: 'qs.reason.claudeFallbackCliUnavailable', action: 'read', detail: 'qs.reason.claudeFallbackCliUnavailable.detail' },
  claude_codexbar_timeout: { sentence: 'qs.reason.claudeFallbackCliTimeout', action: 'read', detail: 'qs.reason.claudeFallbackCliTimeout.detail' },
  claude_codexbar_response_invalid: { sentence: 'qs.reason.claudeFallbackCliResponseInvalid', action: 'read', detail: 'qs.reason.claudeFallbackCliResponseInvalid.detail' },
  antigravity_native_authorization_required: { sentence: 'qs.reason.antigravityNativeAuthorizationRequired', action: 'read', detail: 'qs.reason.antigravityNativeAuthorizationRequired.detail' },
  antigravity_native_source_not_found: { sentence: 'qs.reason.antigravityNativeSourceNotFound', action: 'read', detail: 'qs.reason.antigravityNativeSourceNotFound.detail' },
  antigravity_native_port_unavailable: { sentence: 'qs.reason.antigravityNativePortUnavailable', action: 'read', detail: 'qs.reason.antigravityNativePortUnavailable.detail' },
  antigravity_native_timeout: { sentence: 'qs.reason.antigravityNativeTimeout', action: 'read', detail: 'qs.reason.antigravityNativeTimeout.detail' },
  antigravity_native_response_invalid: { sentence: 'qs.reason.antigravityNativeResponseInvalid', action: 'read', detail: 'qs.reason.antigravityNativeResponseInvalid.detail' },
  antigravity_codexbar_unavailable: { sentence: 'qs.reason.antigravityFallbackCliUnavailable', action: 'read', detail: 'qs.reason.antigravityFallbackCliUnavailable.detail' },
  antigravity_codexbar_timeout: { sentence: 'qs.reason.antigravityFallbackCliTimeout', action: 'read', detail: 'qs.reason.antigravityFallbackCliTimeout.detail' },
  antigravity_codexbar_response_invalid: { sentence: 'qs.reason.antigravityFallbackCliResponseInvalid', action: 'read', detail: 'qs.reason.antigravityFallbackCliResponseInvalid.detail' },
  permission_denied: { sentence: 'qs.reason.permissionDenied', action: null, detail: 'qs.reason.permissionDenied.detail' },
  source_not_found: { sentence: 'qs.reason.sourceNotFound', action: null, detail: 'qs.reason.sourceNotFound.detail' },
  observation_stale: { sentence: 'qs.reason.observationStale', action: 'read', detail: 'qs.reason.observationStale.detail' },
  reset_elapsed: { sentence: 'qs.reason.resetElapsed', action: 'read', detail: 'qs.reason.resetElapsed.detail' },
};

/** 本机来源状态卡的句子、下一步与 ⓘ 里的原因。 */
export function sourceReasonCopy(reasonCode: string | undefined): ReasonCopy {
  const keys = reasonCode ? SOURCE_REASON_COPY[reasonCode as QuotaReasonCode] : undefined;
  if (!keys) return { sentence: t('qs.readFailedGeneric'), action: 'read', detail: '' };
  return { sentence: t(keys.sentence, { cli: FALLBACK_CLI_NAME }), action: keys.action, detail: t(keys.detail, { cli: FALLBACK_CLI_NAME }) };
}

const BALANCE_REASON_SENTENCES = localized({
  balance_unavailable: 'qs.msg.balanceUnavailable',
  rate_limited: 'qs.msg.rateLimited',
  upstream_unavailable: 'qs.msg.upstreamUnavailable',
  source_temporarily_unavailable: 'qs.msg.sourceTemporarilyUnavailable',
  source_schema_unsupported: 'qs.msg.balanceSchemaUnsupported',
  secure_storage_unavailable: 'qs.msg.secureStorageUnavailable',
  provider_worker_failed: 'qs.msg.balanceWorkerFailed',
} satisfies Partial<Record<QuotaReasonCode, MessageKey>>);

/** 余额来源的原因码文案。 */
export function balanceReasonSentence(reasonCode: string | undefined): string {
  return reasonText(BALANCE_REASON_SENTENCES, reasonCode) || t('qs.balance.readFailedGeneric');
}

const EXPERIMENTAL_PLAN_REASON_SENTENCES = localized({
  experimental_consent_required: 'qs.msg.consentRequired',
  api_key_required: 'qs.msg.apiKeyRequired',
  secure_storage_unavailable: 'qs.msg.secureStorageUnavailable',
  source_schema_unsupported: 'qs.msg.planSchemaUnsupported',
  rate_limited: 'qs.msg.rateLimited',
  upstream_unavailable: 'qs.msg.upstreamUnavailable',
  source_temporarily_unavailable: 'qs.msg.sourceTemporarilyUnavailable',
  provider_worker_failed: 'qs.msg.planWorkerFailed',
} satisfies Partial<Record<QuotaReasonCode, MessageKey>>);

/** 实验套餐的原因码文案（含 `experimental_consent_required`）；未登记的码统一回落为读取失败。 */
export function experimentalPlanReasonSentence(reasonCode: string | undefined): string {
  return reasonText(EXPERIMENTAL_PLAN_REASON_SENTENCES, reasonCode) || t('qs.plan.readFailedGeneric');
}

const QUOTA_CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: 'JP¥',
};

const ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set(['JPY']);

/** quota-provider-v1 §2.2：五种常见币种用符号，其余照写 ISO 代码；JPY 取整，其余两位小数，不换汇、不合计。Android 同规则。 */
export function formatQuotaCurrencyAmount(amount: number, currency: string): string {
  const digits = ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : 2;
  const text = amount.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const symbol = QUOTA_CURRENCY_SYMBOLS[currency];
  return symbol ? `${symbol}${text}` : `${text} ${currency}`;
}

const COMPANY_QUOTA_WINDOW_LABELS = new Map<string, MessageKey>([
  ['user-daily', 'quota.company.daily'],
  ['user-monthly', 'quota.company.monthly'],
]);

export function companyQuotaWindowLabel(windowId: string): string | null {
  const key = COMPANY_QUOTA_WINDOW_LABELS.get(windowId);
  return key ? t(key) : null;
}

export function selectCompanyQuotaWindows(windows: readonly QuotaWindowSnapshot[]): QuotaWindowSnapshot[] {
  return windows
    .filter((window) => COMPANY_QUOTA_WINDOW_LABELS.has(window.windowId))
    .sort((left, right) => (
      [...COMPANY_QUOTA_WINDOW_LABELS.keys()].indexOf(left.windowId)
      - [...COMPANY_QUOTA_WINDOW_LABELS.keys()].indexOf(right.windowId)
    ));
}

export function quotaProviderHasRenderableWindows(provider: QuotaProviderEnvelope): boolean {
  if (!validateQuotaProviderEnvelopeStructure(provider)) return false;
  if (provider.status !== 'ok' && provider.status !== 'stale') return false;
  return isCompanyQuotaProvider(provider.providerId)
    ? selectCompanyQuotaWindows(provider.windows).length > 0
    : provider.windows.length > 0;
}

function quotaWindowKind(windowId: string): string {
  const parts = windowId.split(':');
  return parts[parts.length - 1].replace(/^codexbar-/, '').toLowerCase();
}

function localizedQuotaDuration(minutes: number): string {
  if (minutes === 7 * 24 * 60) return t('quota.window.weekly');
  if (minutes === 24 * 60) return t('quota.window.daily');
  if (minutes % (24 * 60) === 0) return t('quota.window.days', { n: minutes / (24 * 60) });
  if (minutes % 60 === 0) return t('quota.window.hours', { n: minutes / 60 });
  return t('quota.window.minutes', { n: minutes });
}

const GENERIC_QUOTA_WINDOW_LABELS = new Set([
  'primary', 'primary window', 'secondary', 'secondary window', 'tertiary', 'tertiary window',
  '5-hour', '5-hour window', '5 hour', '5 hour window',
  '7-day', '7-day window', '7 day', '7 day window', 'weekly', 'weekly window',
  'credits', 'credits balance', 'included credits',
  '5 小时窗口', '7 天窗口', '周窗口', '主要窗口', '次要窗口', '附加窗口',
]);

function compactQuotaPrefix(label: string, providerId: string | undefined): string {
  const compact = label
    .trim()
    .replace(/(?:\s+|-)(?:weekly|week|daily|day|5[\s-]*hour|7[\s-]*day|每周额度|每日额度|5\s*小时额度|7\s*天额度)$/i, '')
    .trim();
  const normalized = compact.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return providerId && localQuotaProvider(providerId)?.redundantPrefixes.includes(normalized) ? '' : compact;
}

export function quotaWindowDisplayLabel(
  window: Pick<QuotaWindowSnapshot, 'windowId' | 'windowLabel' | 'windowMinutes' | 'unit' | 'reasonCode'>
    & Partial<Pick<QuotaWindowSnapshot, 'providerId'>>,
): string {
  const kind = quotaWindowKind(window.windowId);
  const credits = window.unit === 'credits' || window.reasonCode === 'credits_unlimited' || kind.includes('credits');
  const semanticLabel = credits
    ? t('quota.window.credits')
    : window.windowMinutes !== undefined
      ? localizedQuotaDuration(window.windowMinutes)
      : kind === 'five-hour'
        ? t('quota.window.fiveHour')
        : kind === 'seven-day' || kind === 'weekly'
          ? t('quota.window.weekly')
          : kind === 'primary'
            ? t('quota.window.primary')
            : kind === 'secondary'
              ? t('quota.window.secondary')
              : kind === 'tertiary'
                ? t('quota.window.tertiary')
                : null;
  if (!semanticLabel) return window.windowLabel;
  const separator = window.windowLabel.lastIndexOf('·');
  const explicitPrefix = separator > 0 ? window.windowLabel.slice(0, separator).trim() : '';
  const rawLabel = window.windowLabel.trim();
  // A bare duration is already a complete semantic label. Stripping "-day"
  // first would turn "7-day" into a spurious account prefix of "7".
  const normalizedRawLabel = rawLabel.toLowerCase().replace(/\s+/g, ' ');
  if (normalizedRawLabel === semanticLabel.toLowerCase() || GENERIC_QUOTA_WINDOW_LABELS.has(normalizedRawLabel)) {
    return semanticLabel;
  }
  const compactInferredPrefix = compactQuotaPrefix(rawLabel, window.providerId);
  const inferredPrefix = separator <= 0 && compactInferredPrefix !== rawLabel ? compactInferredPrefix : '';
  const prefix = compactQuotaPrefix(explicitPrefix || inferredPrefix, window.providerId);
  if (prefix) return `${prefix} · ${semanticLabel}`;
  if (explicitPrefix) return semanticLabel;
  return `${rawLabel} · ${semanticLabel}`;
}

export function providerEmptyActionLabel(
  provider: Pick<QuotaProviderEnvelope, 'providerId' | 'displayName'> & Partial<Pick<QuotaProviderEnvelope, 'scope'>>,
  action: Exclude<ReturnType<typeof validateQuotaAction>, null>,
): string {
  if (action.kind === 'show-command') return t('quota.action.copy', { value: action.value });
  if (action.kind === 'open-url') return t('quota.action.openUrl');
  return t(localQuotaProvider(provider.providerId)?.setupActionKey ?? 'quota.action.authorize');
}

export function providerEmptyStateLabel(
  provider: Pick<QuotaProviderEnvelope, 'status'>,
  action: Exclude<ReturnType<typeof validateQuotaAction>, null> | null,
): string {
  if (provider.status === 'auth-required') return t('quota.state.authRequired');
  if (provider.status === 'unsupported') return t('quota.state.unsupported');
  if (provider.status === 'error') return t('quota.state.error');
  if (action?.kind === 'open-settings') return t('quota.state.configure');
  if (action?.kind === 'show-command') return t('quota.state.command');
  if (action?.kind === 'open-url') return t('quota.state.help');
  return t('quota.state.empty');
}

export const SCOPE_LABELS = localized<QuotaWindowSnapshot['scope']>({
  'consumer-subscription': 'quota.scope.consumer',
  'api-organization': 'quota.scope.apiOrg',
  'manual-budget': 'quota.scope.manual',
});

export const SOURCE_LABELS = localized<QuotaWindowSnapshot['source']>({
  'official-api': 'quota.source.officialApi',
  'local-authorized': 'quota.source.local',
  manual: 'quota.source.manual',
});

export const CAPABILITY_LABELS = localized<QuotaProviderEnvelope['capability']>({
  stable: 'quota.capability.stable',
  'plan-dependent': 'quota.capability.planDependent',
  experimental: 'quota.capability.experimental',
  manual: 'quota.capability.manual',
  unsupported: 'quota.capability.unsupported',
});

/** 离重置还有多久：完整写法（「38 分钟后重置」）与短写法（「38 分钟后」）。 */
export function describeReset(resetsAt: string | undefined, now: number): { long: string; short: string } | null {
  if (!resetsAt) return null;
  const at = new Date(resetsAt).getTime();
  if (!Number.isFinite(at)) return null;
  const minutes = Math.round((at - now) / 60_000);
  if (minutes <= 0) return { long: t('widgetCard.reset.now'), short: t('widgetCard.reset.nowShort') };
  if (minutes < 60) {
    return {
      long: t('widgetCard.reset.minutes', { minutes }),
      short: t('widgetCard.reset.minutesShort', { minutes }),
    };
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return {
      long: t('widgetCard.reset.hours', { hours, minutes: minutes % 60 }),
      short: t('widgetCard.reset.hoursShort', { hours, minutes: minutes % 60 }),
    };
  }
  const days = Math.floor(hours / 24);
  return {
    long: t('widgetCard.reset.days', { days, hours: hours % 24 }),
    short: t('widgetCard.reset.daysShort', { days, hours: hours % 24 }),
  };
}

/** 重置是几点：今天只写钟点，一周内写星期，再远写日期（只写星期会认错周）。 */
function resetClock(at: Date, now: number): string {
  const today = new Date(now);
  const days = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
    - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (days >= 7) return formatLocalDateTime(at, getLang(), 'monthDayTimeNarrow');
  return formatLocalDateTime(at, getLang(), days >= 1 ? 'weekdayTime' : 'clock');
}

/** 24 小时内同时写钟点和还有多久，更远只写哪天几点。 */
export function formatReset(value: string | undefined, now: number) {
  if (!value) return t('quota.reset.unknown');
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t('quota.reset.raw', { value });
  const minutes = Math.round((date.getTime() - now) / 60_000);
  if (minutes <= 0) return t('quota.reset.now');
  const time = resetClock(date, now);
  return minutes < 1_440
    ? t('quota.reset.soon', { time, left: describeReset(value, now)!.short })
    : t('quota.reset.at', { time });
}

/** 这个窗口此刻用不了：自己用完，或同一账号更长的窗口用完了。各处都用这一份说法。 */
export interface QuotaBlock {
  /** 自己用完了；false 表示自己还有余量，是被更长的窗口卡住。 */
  self: boolean;
  /** 「已用完」或「每周已用完」。 */
  state: string;
  /** 「周五 00:20」，给窄格子用；来源没给重置时间时为 null。 */
  when: string | null;
  /** 「周五 00:20 恢复」；来源没给重置时间就写未知，不猜。 */
  recovery: string;
  /** 完整一句。 */
  text: string;
}

function quotaBlock(self: boolean, state: string, resetsAt: string | undefined, now: number): QuotaBlock {
  const when = resetsAt ? resetClock(new Date(resetsAt), now) : null;
  const recovery = when ? t('quota.block.recovers', { time: when }) : t('quota.block.unknown');
  return { self, state, when, recovery, text: t('quota.block.text', { state, recovery }) };
}

export interface QuotaBlocker {
  label: string;
  resetsAt?: string;
}

/**
 * 同一来源、同一账号或模型分组里，比这个窗口更长又已经用完的窗口；有几个时取最晚恢复的。
 * 时长认不出来的窗口不参与：不知道谁管着谁，就不下结论。
 */
export function quotaBlocker(window: QuotaWindowSnapshot, siblings: readonly QuotaWindowSnapshot[], now: number): QuotaBlocker | null {
  const length = quotaWindowOrder(window);
  const { groupLabel } = quotaWindowParts(window);
  let found: QuotaBlocker | null = null;
  let latest = Number.NEGATIVE_INFINITY;
  for (const other of siblings) {
    const otherLength = quotaWindowOrder(other);
    if (otherLength <= length || otherLength === Number.MAX_SAFE_INTEGER) continue;
    const parts = quotaWindowParts(other);
    const reading = readQuotaWindow(other, now);
    if (parts.groupLabel !== groupLabel || !reading || !quotaUsedUp(reading, now)) continue;
    const at = resetTime(reading.resetsAt);
    if (at > latest) { latest = at; found = { label: parts.label, resetsAt: reading.resetsAt }; }
  }
  return found;
}

/** 没给重置时间当作最晚：不知道就不能说会先恢复。 */
function resetTime(resetsAt: string | undefined): number {
  return resetsAt ? new Date(resetsAt).getTime() : Number.POSITIVE_INFINITY;
}

/** 由读数与 `quotaBlocker` 的结果得出；都没用完时为 null。自己也用完时，恢复时间取两者里更晚的。 */
export function describeQuotaBlock(reading: QuotaWindowReading, blocker: QuotaBlocker | null, now: number): QuotaBlock | null {
  const active = blocker && resetTime(blocker.resetsAt) > now ? blocker : null;
  if (quotaUsedUp(reading, now)) {
    const later = active && resetTime(active.resetsAt) > resetTime(reading.resetsAt) ? active : reading;
    return quotaBlock(true, t('quota.block.usedUp'), later.resetsAt, now);
  }
  return active ? quotaBlock(false, t('quota.block.byWindow', { window: active.label }), active.resetsAt, now) : null;
}

function intlLocale(): string {
  return localeForLang(getLang());
}

// 读数是 Date（`observedTimeOf` 已经把非法值拦在前面）；非法 Date 现在得到
// 「时间未知」而不是 Intl 抛的 RangeError——只会发生在上游漏校验时。
function observedTime(date: Date): string {
  return formatLocalDateTime(date, getLang(), 'monthDayTime');
}

export function observedTimeOf(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? t('quota.observed.unknown') : observedTime(date);
}

/** 公司额度与按时长命名的窗口在卡片里只写短名：「每周额度」→「每周」，Weekly quota → Weekly。 */
function shortQuotaLabel(label: string): string {
  if (label === t('quota.company.daily')) return t('quota.company.dailyShort');
  if (label === t('quota.company.monthly')) return t('quota.company.monthlyShort');
  return label
    .replace(/^(每周|每日|\d+\s*(?:分钟|小时|天))额度$/, '$1')
    .replace(/^(Weekly|Daily|\d+-(?:minute|hour|day)) quota$/, '$1');
}

export function formatObserved(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t('quota.observed.unknown');
  return t('quota.observed', { time: observedTime(date) });
}

export function quotaWindowState(window: QuotaWindowSnapshot, now: number) {
  const rawValues = validateQuotaWindowValues(window);
  const timelineValid = validateQuotaWindowTimeline(window);
  const freshnessStatus = timelineValid
    ? window.status === 'ok' && quotaWindowOutdated(window, now) ? 'stale' : window.status
    : 'error';
  const valueContractRejected = (
    rawValues === null || !timelineValid || (isCompanyQuotaProvider(window.providerId) && rawValues.kind !== 'percent')
  ) && quotaStatusAllowsValues(window.status);
  const effectiveStatus = valueContractRejected ? 'error' : freshnessStatus;
  const values = quotaStatusAllowsValues(effectiveStatus) ? rawValues : null;
  const used = values?.kind === 'percent' ? values.used : null;
  const remainingDisplay = used === null ? null : remainingPercent(used);
  const effectiveReasonCode = valueContractRejected
    ? 'source_schema_unsupported'
    : window.reasonCode || (effectiveStatus === 'stale' ? 'observation_stale' : undefined);
  const effectiveReasonLabel = quotaReasonLabel(effectiveReasonCode, t('quota.windowUnavailable'));
  const hasAbsoluteValue = values?.kind === 'absolute' || values?.kind === 'unlimited';
  const absoluteUnit = window.unit === 'usd'
    ? t('quota.unit.usd')
    : window.unit === 'credits'
      ? t('quota.unit.credits')
      : window.unit === 'requests'
        ? t('quota.unit.requests')
        : window.unit === 'tokens'
          ? 'Token'
          : window.unit;
  const currency = window.unit === 'currency' ? window.currency : undefined;
  const absoluteAmount = (amount: number) => currency
    ? formatQuotaCurrencyAmount(amount, currency)
    : `${amount.toLocaleString(intlLocale())} ${absoluteUnit}`;
  const absoluteHeadline = values?.kind === 'unlimited'
    ? t('quota.unlimited')
    : values?.kind === 'absolute' && values.remaining !== undefined
      ? absoluteAmount(values.remaining)
      : values?.kind === 'absolute' && values.used !== undefined
        ? t('quota.absUsed', { amount: absoluteAmount(values.used) })
        : values?.kind === 'absolute' && values.limit !== undefined
          ? t('quota.absLimit', { amount: absoluteAmount(values.limit) })
          : '';
  return { values, used, remainingDisplay, effectiveStatus, effectiveReasonCode, effectiveReasonLabel, hasAbsoluteValue, absoluteHeadline };
}

export interface QuotaDisplayGroup {
  key: string;
  label: string;
  windows: QuotaWindowSnapshot[];
}

export function quotaWindowParts(window: QuotaWindowSnapshot) {
  const fullLabel = isCompanyQuotaProvider(window.providerId)
    ? companyQuotaWindowLabel(window.windowId) || window.windowLabel
    : quotaWindowDisplayLabel(window);
  const separator = fullLabel.lastIndexOf(' · ');
  // This is display grouping, not an account identity or a wire deduplication key.
  // Only separate a prefix when a known duration/kind supplies the suffix.
  const knownKind = /^(five-hour|seven-day|weekly|primary|secondary|tertiary|.*credits.*)$/.test(quotaWindowKind(window.windowId));
  const prefix = separator > 0 && (window.windowMinutes !== undefined || knownKind)
    ? fullLabel.slice(0, separator) : '';
  const groupLabel = window.accountLabel?.trim() || prefix;
  const label = prefix && prefix === groupLabel ? fullLabel.slice(separator + 3) : fullLabel;
  return { groupLabel, label: shortQuotaLabel(label) };
}

function quotaWindowOrder(window: QuotaWindowSnapshot): number {
  if (window.windowId === 'user-daily') return 1440;
  if (window.windowId === 'user-monthly') return 43200;
  if (window.windowMinutes !== undefined) return window.windowMinutes;
  const kind = quotaWindowKind(window.windowId);
  return kind === 'five-hour' ? 300 : kind === 'seven-day' || kind === 'weekly' ? 10080 : Number.MAX_SAFE_INTEGER;
}

export function groupQuotaWindows(windows: readonly QuotaWindowSnapshot[]): QuotaDisplayGroup[] {
  const groups = new Map<string, QuotaWindowSnapshot[]>();
  for (const window of windows) {
    const label = quotaWindowParts(window).groupLabel;
    const group = groups.get(label) || [];
    group.push(window);
    groups.set(label, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'zh-CN')).map(([label, entries]) => {
    const ordered = [...entries].sort((a, b) => {
      const order = quotaWindowOrder(a) - quotaWindowOrder(b);
      if (order) return order;
      const av = validateQuotaWindowValues(a), bv = validateQuotaWindowValues(b);
      const used = (bv?.kind === 'percent' ? bv.used : -1) - (av?.kind === 'percent' ? av.used : -1);
      return used || a.windowId.localeCompare(b.windowId);
    });
    return { label, windows: ordered,
      key: ordered.map(window => `${window.providerId}:${window.scope}:${window.windowId}`).sort().join('|') };
  });
}

export interface QuotaPaceView {
  pace: QuotaPace;
  /** 规则层文案（T10.153 §5.2）；不预测、已用完或刚开始且已告急时为 null。 */
  copy: QuotaPaceCopy | null;
  /** 不预测的原因：只放行内详情，不给数字；额度条、历史标记或“重置时间未知”已说明的情况为 null。 */
  reason: string | null;
}

const RESET_PRECISION_UNIT_LABELS: Readonly<Record<number, MessageKey>> = { 86_400: 'quota.precision.day', 3_600: 'quota.precision.hour', 60: 'quota.precision.minute' };

/**
 * 规则层判定不预测、而额度面板别处还没说明的原因（T10.153 §3.1）。只说为什么不算，不给任何数字；
 * 已用完、历史数据、缺少重置时间与非百分比窗口已有额度条、历史标记或“重置时间未知”说明，不重复。
 */
function quotaPaceReasonLabel(pace: QuotaPace): string | null {
  if (pace.exhausted || (pace.usedPercent !== null && pace.usedPercent >= 100)) return null;
  switch (pace.reason) {
    case 'reset-imprecise': {
      const unit = pace.resetPrecisionSeconds === null ? undefined : RESET_PRECISION_UNIT_LABELS[pace.resetPrecisionSeconds];
      return unit ? t('quota.pace.precision', { unit: t(unit) }) : t('quota.pace.imprecise');
    }
    case 'provider-experimental': return t('quota.pace.experimental');
    case 'window-length-unknown': return t('quota.pace.lengthUnknown');
    case 'timeline-inconsistent': return t('quota.pace.timeline');
    default: return null;
  }
}

export function quotaPaceView(
  window: QuotaWindowSnapshot,
  now: number,
  providerCapability: QuotaProviderEnvelope['capability'],
): QuotaPaceView {
  // 第三个参数必填：窗口所属 envelope 的能力（T10.153 §3.1 第 2 条）。契约还没有 reset 精度字段，
  // 精度由规则层按时间戳推断；界面不另设来源白名单，也不自己判断哪些窗口可信。
  const pace = computeQuotaPace(window, now, { providerCapability });
  return { pace, copy: describeQuotaPace(pace, now), reason: quotaPaceReasonLabel(pace) };
}

/** 行内详情里的一句：刚开始写结论与门槛，能预测时写方法与区间，不预测时只写原因。 */
export function quotaPaceDetail({ pace, copy, reason }: QuotaPaceView): string | null {
  if (!copy) return reason;
  const parts = pace.status === 'insufficient' ? [copy.text, copy.method] : [copy.method, copy.interval];
  return parts.filter(Boolean).join(t('quota.pace.join'));
}
