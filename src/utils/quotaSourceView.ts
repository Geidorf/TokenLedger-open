// 额度设置页的视图模型：把 Provider 信封、来源探测与设置项翻成可直接渲染的视图。
//
// 这些函数原先长在 `src/components/settings/QuotaSection.tsx`（2,116 行）里，与那个页面
// 的九个组件混住：改任何一条来源的状态或文案，都要打开所有来源共同所在的那个文件。它们
// 本身是纯函数——不碰 React、不读 DOM，只依赖契约类型与文案表。归到 `utils/` 之后：
//   - 设置页组件只负责画；
//   - 「来源有哪五种状态、哪种算需要处理」只有一处定义；
//   - 纯函数可被单测直接钉住，不必渲染整页。
//
// 依赖方向：`utils` 不得依赖 `components`，因此这里只从 `types` / `i18n` / 兄弟 `utils` 取事实。

import type {
  CustomQuotaEndpointView,
  QuotaExperimentalPlanView,
  QuotaProviderEnvelope,
  QuotaSourceDetection,
  AppSettings,
} from '../types';
import { getLang, localized, t, type MessageKey } from '../i18n';
import { FALLBACK_CLI_NAME, formatQuotaCurrencyAmount, quotaWindowDisplayLabel } from './quotaDisplay';
import { readQuotaWindow } from './quotaOverview';

export interface OrphanedCustomQuotaProvider {
  providerId: string;
  displayName: string;
}

export interface QuotaOverviewSummary {
  localEnabledCount: number;
  localConnectedCount: number;
  localAttentionCount: number;
  companyConfiguredCount: number;
  companyEnabledCount: number;
  syncLabel: string;
}

export function quotaOverviewSummary(
  appSettings: Pick<
    AppSettings,
    | 'quota_codex_local_enabled'
    | 'quota_claude_enabled'
    | 'quota_antigravity_local_enabled'
  >,
  endpoints: CustomQuotaEndpointView[],
  syncLabel: string,
  localStates: readonly QuotaSourceCardState[] = [],
): QuotaOverviewSummary {
  return {
    localEnabledCount: [
      appSettings.quota_codex_local_enabled,
      appSettings.quota_claude_enabled,
      appSettings.quota_antigravity_local_enabled,
    ].filter(Boolean).length,
    localConnectedCount: localStates.filter((state) => state === 'connected').length,
    localAttentionCount: localStates.filter((state) => state === 'login-required' || state === 'read-failed').length,
    companyConfiguredCount: endpoints.length,
    companyEnabledCount: endpoints.filter((endpoint) => endpoint.enabled).length,
    syncLabel,
  };
}

/** 设置页每个本机来源一张状态卡，状态只有这五种（REQ-QUOTA-09）。 */
export type QuotaSourceCardState = 'not-installed' | 'needs-authorization' | 'connected' | 'login-required' | 'read-failed';

export type QuotaSourceAction = 'install' | 'read';

export interface QuotaSourceWindowView {
  windowId: string;
  label: string;
  remaining: number;
  resetLabel: string | null;
}

export interface QuotaSourceCardView {
  state: QuotaSourceCardState;
  label: string;
  sentence: string;
  action: QuotaSourceAction | null;
  /** ⓘ 悬停时显示的原因原文。 */
  detail?: string;
  windows: QuotaSourceWindowView[];
  /** 读取失败但保留旧值时，旧值的观测时间。 */
  asOf?: string;
}

export interface QuotaSourceCardInput {
  name: string;
  enabled: boolean;
  /** null 表示检测结果未知（检测失败或尚未返回），不据此置灰。 */
  installed: boolean | null;
  provider: QuotaProviderEnvelope | undefined;
  now: number;
}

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

const LOGIN_REASON_CODES = new Set([
  'app_server_auth_required',
  'claude_native_authorization_required',
  'antigravity_native_authorization_required',
]);

/** 实验来源兜底调用的第三方命令行工具名；文案表里写作 `{cli}`。 */
const SOURCE_REASON_COPY: Record<string, ReasonCopyKeys> = {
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

function sourceReasonCopy(reasonCode: string | undefined): ReasonCopy {
  const keys = reasonCode ? SOURCE_REASON_COPY[reasonCode] : undefined;
  if (!keys) return { sentence: t('qs.readFailedGeneric'), action: 'read', detail: '' };
  return { sentence: t(keys.sentence, { cli: FALLBACK_CLI_NAME }), action: keys.action, detail: t(keys.detail, { cli: FALLBACK_CLI_NAME }) };
}

function formatSourceRelative(observedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - observedAt) / 60_000));
  if (minutes < 1) return t('qs.justNow');
  if (minutes < 60) return t('qs.ago.minutes', { n: minutes });
  if (minutes < 1_440) return t('qs.ago.hours', { n: Math.floor(minutes / 60) });
  return t('qs.ago.days', { n: Math.floor(minutes / 1_440) });
}

function formatSourceReset(resetsAt: string | undefined, now: number): string | null {
  if (!resetsAt) return null;
  const at = new Date(resetsAt).getTime();
  if (!Number.isFinite(at)) return null;
  const minutes = Math.round((at - now) / 60_000);
  if (minutes <= 0) return t('qs.resetting');
  if (minutes < 120) return t('qs.resetIn.minutes', { n: minutes });
  if (minutes < 2_880) return t('qs.resetIn.hours', { n: Math.round(minutes / 60) });
  return t('qs.resetIn.days', { n: Math.round(minutes / 1_440) });
}

export function formatSourceAsOf(observedAt: string): string {
  const date = new Date(observedAt);
  if (Number.isNaN(date.getTime())) return observedAt;
  return new Intl.DateTimeFormat(getLang() === 'en' ? 'en-US' : 'zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

function latestObservedAt(provider: QuotaProviderEnvelope | undefined): string | undefined {
  let latest: string | undefined;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const window of provider?.windows ?? []) {
    const at = new Date(window.observedAt).getTime();
    if (Number.isFinite(at) && at > latestMs) {
      latestMs = at;
      latest = window.observedAt;
    }
  }
  return latest;
}

function sourceWindows(provider: QuotaProviderEnvelope | undefined, now: number): QuotaSourceWindowView[] {
  if (!provider || (provider.status !== 'ok' && provider.status !== 'stale')) return [];
  return provider.windows.flatMap((window) => {
    const reading = readQuotaWindow(window, now);
    if (!reading) return [];
    return [{
      windowId: window.windowId,
      label: quotaWindowDisplayLabel(window),
      remaining: reading.remaining,
      resetLabel: formatSourceReset(reading.resetsAt, now),
    }];
  });
}

/**
 * 状态只由开关、本机检测和既有 envelope 的 status/reasonCode/windows 推导，
 * 不新增 wire 字段（DESIGN §5.6）。
 */
export function quotaSourceCardView({ name, enabled, installed, provider, now }: QuotaSourceCardInput): QuotaSourceCardView {
  if (!enabled) {
    if (installed === false) {
      return { state: 'not-installed', label: t('qs.state.notInstalled'), sentence: t('qs.notInstalled', { name }), action: 'install', windows: [] };
    }
    return { state: 'needs-authorization', label: t('qs.state.needsAuth'), sentence: t('qs.offUntilEnabled'), action: null, windows: [] };
  }
  if (!provider) {
    return { state: 'needs-authorization', label: t('qs.state.needsAuth'), sentence: t('qs.waitingFirstRead'), action: null, windows: [] };
  }
  const windows = sourceWindows(provider, now);
  const observedAt = latestObservedAt(provider);
  const reasonCode = provider.reasonCode;
  const copy = sourceReasonCopy(reasonCode);
  const detail = reasonCode ? t('qs.detailWithCode', { detail: copy.detail || copy.sentence, code: reasonCode }) : undefined;
  if (provider.status === 'ok') {
    const observedMs = observedAt ? new Date(observedAt).getTime() : Number.NaN;
    return {
      state: 'connected',
      label: Number.isFinite(observedMs) ? t('qs.connectedAgo', { ago: formatSourceRelative(observedMs, now) }) : t('qs.connected'),
      sentence: windows.length > 0 ? t('qs.fromOfficialClient') : t('qs.connectedNoWindows'),
      action: 'read',
      windows,
    };
  }
  if ((reasonCode && LOGIN_REASON_CODES.has(reasonCode))
    || (provider.status === 'auth-required' && !reasonCode?.endsWith('_local_authorization_required'))) {
    return {
      state: 'login-required',
      label: t('qs.state.loginRequired'),
      sentence: copy.sentence,
      action: copy.action,
      detail,
      windows,
      asOf: windows.length > 0 ? observedAt : undefined,
    };
  }
  if (provider.status === 'auth-required') {
    return { state: 'needs-authorization', label: t('qs.state.needsAuth'), sentence: t('qs.authPending'), action: null, detail, windows: [] };
  }
  if (installed === false && windows.length === 0) {
    return { state: 'not-installed', label: t('qs.state.notInstalled'), sentence: t('qs.notInstalled', { name }), action: 'install', detail, windows: [] };
  }
  if (reasonCode === 'claude_statusline_snapshot_missing' && windows.length === 0) {
    return { state: 'needs-authorization', label: t('qs.state.needsAuth'), sentence: copy.sentence, action: null, detail, windows: [] };
  }
  return {
    state: 'read-failed',
    label: windows.length > 0 ? t('qs.state.readFailedKept') : t('qs.state.readFailed'),
    sentence: copy.sentence,
    action: copy.action,
    detail,
    windows,
    asOf: windows.length > 0 ? observedAt : undefined,
  };
}

export function parseQuotaSourceDetections(value: unknown): Map<string, QuotaSourceDetection> {
  const detections = new Map<string, QuotaSourceDetection>();
  if (!Array.isArray(value)) return detections;
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { providerId, installed, candidatePaths } = item as Record<string, unknown>;
    if (typeof providerId !== 'string' || typeof installed !== 'boolean') continue;
    detections.set(providerId, {
      providerId,
      installed,
      candidatePaths: Array.isArray(candidatePaths) ? candidatePaths.filter((path): path is string => typeof path === 'string') : [],
    });
  }
  return detections;
}

export function orphanedCustomQuotaProviders(
  endpoints: CustomQuotaEndpointView[],
  providers: QuotaProviderEnvelope[],
): OrphanedCustomQuotaProvider[] {
  const configured = new Set(endpoints.map((endpoint) => endpoint.providerId));
  const seen = new Set<string>();
  return providers.flatMap((provider) => {
    if (
      !provider.providerId.startsWith('company-openapi-')
      || configured.has(provider.providerId)
      || seen.has(provider.providerId)
    ) {
      return [];
    }
    seen.add(provider.providerId);
    return [{ providerId: provider.providerId, displayName: provider.displayName }];
  });
}

/** 与看板共用币种规则（契约 §2.2）：CNY/USD/EUR/GBP/JPY 用符号，其余照写 ISO 代码。 */
export function formatBalanceAmount(remaining: number, currency: string): string {
  return formatQuotaCurrencyAmount(remaining, currency);
}

export interface BalanceAmountView {
  windowId: string;
  currency: string;
  text: string;
}

export type BalanceCardState = 'off' | 'waiting' | 'connected' | 'key-required' | 'read-failed';

export interface BalanceCardView {
  state: BalanceCardState;
  label: string;
  sentence: string;
  detail?: string;
  amounts: BalanceAmountView[];
  asOf?: string;
}

export function balanceAmounts(provider: QuotaProviderEnvelope | undefined): BalanceAmountView[] {
  if (!provider || (provider.status !== 'ok' && provider.status !== 'stale')) return [];
  return provider.windows.flatMap((window) => {
    const { currency, remaining } = window;
    if (
      window.unit !== 'currency'
      || typeof currency !== 'string'
      || !/^[A-Z]{3}$/.test(currency)
      || typeof remaining !== 'number'
      || !Number.isFinite(remaining)
      || remaining < 0
    ) return [];
    return [{ windowId: window.windowId, currency, text: formatBalanceAmount(remaining, currency) }];
  });
}

const BALANCE_REASON_SENTENCES = localized<string>({
  balance_unavailable: 'qs.msg.balanceUnavailable',
  rate_limited: 'qs.msg.rateLimited',
  upstream_unavailable: 'qs.msg.upstreamUnavailable',
  source_temporarily_unavailable: 'qs.msg.sourceTemporarilyUnavailable',
  source_schema_unsupported: 'qs.msg.balanceSchemaUnsupported',
  secure_storage_unavailable: 'qs.msg.secureStorageUnavailable',
  provider_worker_failed: 'qs.msg.balanceWorkerFailed',
});

export function balanceCardView({ enabled, provider, now }: {
  enabled: boolean;
  provider: QuotaProviderEnvelope | undefined;
  now: number;
}): BalanceCardView {
  if (!enabled) return { state: 'off', label: t('qs.balance.off'), sentence: t('qs.balance.offSentence'), amounts: [] };
  if (!provider) return { state: 'waiting', label: t('qs.balance.waiting'), sentence: t('qs.waitingFirstRead'), amounts: [] };
  const amounts = balanceAmounts(provider);
  const observedAt = latestObservedAt(provider);
  if (provider.status === 'ok' && amounts.length > 0) {
    const observedMs = observedAt ? new Date(observedAt).getTime() : Number.NaN;
    return {
      state: 'connected',
      label: Number.isFinite(observedMs) ? t('qs.connectedAgo', { ago: formatSourceRelative(observedMs, now) }) : t('qs.connected'),
      sentence: t('qs.balance.fromOfficial'),
      amounts,
    };
  }
  const reasonCode = provider.reasonCode;
  if (provider.status === 'auth-required' || reasonCode === 'api_key_required') {
    return {
      state: 'key-required',
      label: t('qs.balance.needsKey'),
      sentence: t('qs.balance.needsKeySentence'),
      detail: reasonCode ? t('qs.balance.keyRejected', { code: reasonCode }) : undefined,
      amounts,
      asOf: amounts.length > 0 ? observedAt : undefined,
    };
  }
  const sentence = (reasonCode && BALANCE_REASON_SENTENCES[reasonCode]) || t('qs.balance.readFailedGeneric');
  return {
    state: 'read-failed',
    label: amounts.length > 0 ? t('qs.state.readFailedKept') : t('qs.state.readFailed'),
    sentence,
    detail: reasonCode ? t('qs.detailWithCode', { detail: sentence, code: reasonCode }) : undefined,
    amounts,
    asOf: amounts.length > 0 ? observedAt : undefined,
  };
}

const EXPERIMENTAL_PLAN_REASON_SENTENCES = localized<string>({
  experimental_consent_required: 'qs.msg.consentRequired',
  api_key_required: 'qs.msg.apiKeyRequired',
  secure_storage_unavailable: 'qs.msg.secureStorageUnavailable',
  source_schema_unsupported: 'qs.msg.planSchemaUnsupported',
  rate_limited: 'qs.msg.rateLimited',
  upstream_unavailable: 'qs.msg.upstreamUnavailable',
  source_temporarily_unavailable: 'qs.msg.sourceTemporarilyUnavailable',
  provider_worker_failed: 'qs.msg.planWorkerFailed',
});

/** 实验套餐的原因码文案（含 `experimental_consent_required`）；未登记的码统一回落为读取失败。 */
export function experimentalPlanReasonSentence(reasonCode: string | undefined): string {
  return (reasonCode && EXPERIMENTAL_PLAN_REASON_SENTENCES[reasonCode]) || t('qs.plan.readFailedGeneric');
}

/** 状态卡复用订阅来源的五态外观；风险未确认、缺 key 与读取失败各给一句话。 */
export function experimentalPlanCardView({ plan, provider, now }: {
  plan: Pick<QuotaExperimentalPlanView, 'enabled' | 'consentCurrent'>;
  provider: QuotaProviderEnvelope | undefined;
  now: number;
}): QuotaSourceCardView {
  if (!plan.enabled) return { state: 'needs-authorization', label: t('qs.balance.off'), sentence: t('qs.plan.offSentence'), action: null, windows: [] };
  const reasonCode = provider?.reasonCode;
  if (!plan.consentCurrent || reasonCode === 'experimental_consent_required') {
    return { state: 'needs-authorization', label: t('qs.plan.confirmRisk'), sentence: experimentalPlanReasonSentence('experimental_consent_required'), action: null, windows: [] };
  }
  if (!provider) return { state: 'needs-authorization', label: t('qs.balance.waiting'), sentence: t('qs.waitingFirstRead'), action: null, windows: [] };
  const windows = sourceWindows(provider, now);
  const observedAt = latestObservedAt(provider);
  if (provider.status === 'ok' && windows.length > 0) {
    const observedMs = observedAt ? new Date(observedAt).getTime() : Number.NaN;
    return {
      state: 'connected',
      label: Number.isFinite(observedMs) ? t('qs.connectedAgo', { ago: formatSourceRelative(observedMs, now) }) : t('qs.connected'),
      sentence: t('qs.plan.experimentalNote'),
      action: null,
      windows,
    };
  }
  const sentence = experimentalPlanReasonSentence(reasonCode);
  const detail = reasonCode ? t('qs.detailWithCode', { detail: sentence, code: reasonCode }) : undefined;
  if (provider.status === 'auth-required' || reasonCode === 'api_key_required') {
    return { state: 'login-required', label: t('qs.balance.needsKey'), sentence, action: null, detail, windows, asOf: windows.length > 0 ? observedAt : undefined };
  }
  return {
    state: 'read-failed',
    label: windows.length > 0 ? t('qs.state.readFailedKept') : t('qs.state.readFailed'),
    sentence,
    action: null,
    detail,
    windows,
    asOf: windows.length > 0 ? observedAt : undefined,
  };
}
