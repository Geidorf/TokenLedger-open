import { ChevronDown, Command, Gauge, Globe2, LoaderCircle, Network, RefreshCw, Settings2, Sparkles, Terminal } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { QuotaProviderEnvelope, QuotaSyncStatus, QuotaWindowSnapshot } from '../types';
import { effectiveVisibleQuotaSourceKeys } from '../hooks/useDashboardDisplayPreferences';
import {
  validateQuotaAction,
  validateQuotaProviderEnvelopeStructure,
} from '../utils/frontendContracts';
import { providerDisplayName, quotaLevel } from '../utils/quotaOverview';
import type { QuotaPaceCopy } from '../utils/quotaPace';
import {
  CAPABILITY_LABELS,
  SCOPE_LABELS,
  SOURCE_LABELS,
  formatObserved,
  formatReset,
  groupQuotaWindows,
  isCompanyQuotaProvider,
  observedTimeOf,
  providerEmptyActionLabel,
  providerEmptyStateLabel,
  quotaPaceDetail,
  quotaPaceView,
  quotaProviderHasRenderableWindows,
  quotaReasonLabel,
  quotaWindowParts,
  quotaWindowState,
  selectCompanyQuotaWindows,
  type QuotaDisplayGroup,
} from '../utils/quotaDisplay';
import { EmptyState } from './EmptyState';
import { BrandIcon } from './brand/BrandIcon';
import { resolveBrandIconKey } from './brand/brandIcons';
import { t, useLang } from '../i18n';

// 额度面板：只做渲染。窗口标签、金额、分组、速度预测等语义在 `src/utils/quotaDisplay.ts`。

interface QuotaPanelProps {
  providers: QuotaProviderEnvelope[];
  loading: boolean;
  error: string;
  /** The dashboard owns the primary recovery actions; the panel can keep context-only status. */
  showRecoveryActions?: boolean;
  quotaSyncStatus: QuotaSyncStatus;
  onRefresh: () => void;
  onSyncNow: () => void;
  onOpenSettings: () => void;
  onNotify: (message: string) => void;
  sourceOrder?: string[];
  hiddenSourceIds?: string[];
}


/** 细条下方的一行速度：前置可见的“预测”标签，文字本身完整表达结论，语气只辅助着色；读屏读规则层给的整句。 */
function QuotaPaceLine({ copy }: { copy: QuotaPaceCopy }) {
  const tone = copy.tone === 'danger' ? 'text-danger' : copy.tone === 'warning' ? 'text-warning' : 'text-secondary';
  return (
    <span
      className={`quota-window-pace mt-0.5 flex flex-wrap items-center gap-x-1.5 ${tone}`}
      title={[copy.method, copy.interval].filter(Boolean).join(t('quota.pace.join'))}
    >
      <span className="sr-only">{copy.ariaLabel}</span>
      <span className="badge badge-subtle" aria-hidden="true">{copy.tag}</span>
      <span aria-hidden="true">{copy.text}</span>
    </span>
  );
}

function WindowCard({ window, now, sharedStatus, providerCapability }: {
  window: QuotaWindowSnapshot; now: number; sharedStatus?: string;
  /** 窗口所属 envelope 的能力；给出时才计算速度（余额卡不传）。 */
  providerCapability?: QuotaProviderEnvelope['capability'];
}) {
  const windowLabel = quotaWindowParts(window).label;
  const { values, used, remainingDisplay, effectiveStatus, hasAbsoluteValue, absoluteHeadline } = quotaWindowState(window, now);
  const statusLabel = t(effectiveStatus === 'stale' ? 'quota.status.stale' : 'quota.status.unavailable');
  // 行内只放能给出结论的速度；窗口刚开始与不预测的原因只在行内详情里说明（T10.153 §5.2）。
  const pace = providerCapability && used !== null ? quotaPaceView(window, now, providerCapability) : null;
  const paceCopy = pace?.copy && pace.pace.status !== 'insufficient' ? pace.copy : null;
  return (
    <div className="quota-window-gauge" data-value-kind={values?.kind || 'unavailable'}>
      <div className="quota-window-head">
        <strong title={windowLabel}>{windowLabel}</strong>
        {effectiveStatus !== 'ok' && effectiveStatus !== sharedStatus && <span className={`quota-status quota-status-${effectiveStatus}`}>{statusLabel}</span>}
        {effectiveStatus === 'ok' && <span className="sr-only">{t('quota.fresh', { observed: formatObserved(window.observedAt) })}</span>}
      </div>
      {used !== null ? (
        <>
          <div className="quota-value-row"><b>{remainingDisplay}%</b></div>
          <div className="quota-progress" data-level={quotaLevel(remainingDisplay ?? 0)}
            role="progressbar" aria-label={t('quota.meterAria', { label: windowLabel })} aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={remainingDisplay ?? undefined}
            aria-valuetext={remainingDisplay === null ? undefined : t('quota.meterText', { n: remainingDisplay })}>
            <span style={{ width: `${100 - used}%` }} />
          </div>
        </>
      ) : hasAbsoluteValue ? (
        <div className="quota-absolute-value"><strong>{absoluteHeadline}</strong></div>
      ) : <div className="quota-unavailable-copy">{t('quota.unavailableShort')}</div>}
      {used !== null && window.resetsAt && <div className="quota-window-meta">
        {formatReset(window.resetsAt, now)}
        {paceCopy && <QuotaPaceLine copy={paceCopy} />}
      </div>}
    </div>
  );
}

function QuotaDetails({ windows, now, label, providerCapability }: {
  windows: QuotaWindowSnapshot[]; now: number; label: string;
  /** 窗口所属 envelope 的能力；速度的方法、区间与不预测的原因放在这里（T10.153 §5.2、§10 第 3 条）。 */
  providerCapability?: QuotaProviderEnvelope['capability'];
}) {
  return <details className="quota-details">
    <summary aria-label={t('quota.details.aria', { label })} title={t('quota.details.title')}><ChevronDown size={16} aria-hidden="true" /><span className="sr-only">{t('quota.details.sr')}</span></summary>
    <div className="quota-details-content">
      {windows.map(window => {
        const state = quotaWindowState(window, now);
        const paceDetail = providerCapability && state.used !== null
          ? quotaPaceDetail(quotaPaceView(window, now, providerCapability))
          : null;
        return <div className="quota-detail-window" key={`${window.providerId}:${window.scope}:${window.windowId}`}>
          <strong>{quotaWindowParts(window).label}</strong>
          <span>{t(state.effectiveStatus === 'ok' ? 'quota.details.fresh' : state.effectiveStatus === 'stale' ? 'quota.details.stale' : 'quota.status.unavailable')}</span>
          {state.effectiveReasonCode && <p>{state.effectiveReasonLabel}</p>}
          <span>{t('quota.details.read', { observed: formatObserved(window.observedAt), fetched: observedTimeOf(window.fetchedAt) })}</span>
          {!window.resetsAt && !isCompanyQuotaProvider(window.providerId) && <span>{t('quota.reset.unknown')}</span>}
          <span>{SCOPE_LABELS[window.scope]} · {SOURCE_LABELS[window.source]}</span>
          {paceDetail && <span className="quota-detail-pace">{t('quota.details.pace', { detail: paceDetail })}</span>}
        </div>;
      })}
    </div>
  </details>;
}

export function ProviderEmpty({
  provider,
  onOpenSettings,
  onNotify,
  compact = false,
  reasonOverride,
}: {
  provider: QuotaProviderEnvelope;
  onOpenSettings: () => void;
  onNotify: (message: string) => void;
  compact?: boolean;
  reasonOverride?: string;
}) {
  const [actionBusy, setActionBusy] = useState(false);
  const reason = reasonOverride || quotaReasonLabel(provider.reasonCode, t('quota.empty.reason'));
  const safeAction = validateQuotaAction(provider.providerId, provider.action);
  const showCommand = safeAction?.kind === 'show-command';
  const openUrl = safeAction?.kind === 'open-url';
  const actionLabel = safeAction
    ? actionBusy
      ? t('quota.empty.copying')
      : providerEmptyActionLabel(provider, safeAction)
    : null;
  const actionAriaLabel = safeAction
    ? actionBusy
      ? t('quota.empty.copyingAria', { name: providerDisplayName(provider) })
      : t('quota.empty.actionAria', { name: providerDisplayName(provider), action: providerEmptyActionLabel(provider, safeAction) })
    : null;
  const performAction = async () => {
    if (actionBusy) return;
    if (safeAction?.kind === 'open-settings') {
      onOpenSettings();
      return;
    }
    if (showCommand) {
      setActionBusy(true);
      try {
        await navigator.clipboard.writeText(safeAction.value);
        onNotify(t('quota.empty.copied', { value: safeAction.value }));
      } catch {
        onNotify(t('quota.empty.typeInClaude', { value: safeAction.value }));
      } finally {
        setActionBusy(false);
      }
      return;
    }
    if (openUrl) {
      const opened = window.open(safeAction.value, '_blank', 'noopener,noreferrer');
      if (!opened) onNotify(t('quota.empty.openHelp'));
    }
  };
  return (
    <div className={`quota-provider-empty${compact ? ' quota-provider-empty-compact' : ''}`}>
      <div className="quota-provider-icon">
          {showCommand ? <Command className="h-5 w-5" /> : <Settings2 className="h-5 w-5" />}
      </div>
      <div className="quota-provider-empty-copy">
        <div className="quota-provider-empty-heading">
          <strong>{t('quota.empty.title')}</strong>
          <span className={`quota-provider-state quota-provider-state-${provider.status}`}>{providerEmptyStateLabel(provider, safeAction)}</span>
        </div>
        <span>{reason}</span>
      </div>
      {safeAction && (
        <button
          className="secondary-inline"
          type="button"
          aria-label={actionAriaLabel || undefined}
          aria-busy={actionBusy || undefined}
          title={actionBusy ? actionAriaLabel || undefined : t('quota.empty.actionAria', { name: providerDisplayName(provider), action: providerEmptyActionLabel(provider, safeAction) })}
          onClick={performAction}
          disabled={actionBusy}
        >
          {actionBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {actionLabel}
        </button>
      )}
    </div>
  );
}

interface QuotaProviderView {
  provider: QuotaProviderEnvelope;
  presentationProvider: QuotaProviderEnvelope;
  companyProvider: boolean;
  companyWindows: QuotaWindowSnapshot[];
  hasRenderableWindows: boolean;
}

function QuotaProviderCard({ view, group, pending = false, now, onOpenSettings, onNotify }: {
  view: QuotaProviderView; group?: QuotaDisplayGroup; pending?: boolean; now: number;
  onOpenSettings: () => void; onNotify: (message: string) => void;
}) {
  const { provider, presentationProvider, companyProvider } = view;
  const providerHeadingId = useId();
  const windows = group?.windows || [];
  const states = windows.map(window => quotaWindowState(window, now));
  const sharedStatus = states.length && states.every(state => state.effectiveStatus === states[0].effectiveStatus)
    ? states[0].effectiveStatus : undefined;
  const meters = windows.filter((_, i) => !states[i].hasAbsoluteValue);
  const balances = windows.filter((_, i) => states[i].hasAbsoluteValue);
  const name = providerDisplayName(presentationProvider);
  const hasBrandLogo = !companyProvider && Boolean(resolveBrandIconKey(provider.providerId) || resolveBrandIconKey(name));
  const ProviderIcon = companyProvider ? (name.includes('外网') ? Globe2 : Network)
    : provider.providerId.includes('claude') ? Sparkles : Terminal;
  return (
    <article className={pending ? 'quota-provider-pending' : 'quota-provider'} aria-labelledby={providerHeadingId}
      data-provider-kind={companyProvider ? 'company' : 'standard'}
      data-provider-tone={provider.providerId.includes('claude') ? 'claude' : provider.providerId.includes('antigravity') ? 'antigravity' : 'codex'}>
      <header className="quota-card-header">
        <span className="quota-source-icon" aria-hidden="true">
          {hasBrandLogo ? <BrandIcon name={provider.providerId || name} size={20} /> : <ProviderIcon size={20} strokeWidth={1.7} />}
        </span>
        <div className="quota-source-copy">
          <h3 id={providerHeadingId} className="quota-provider-title">
            <strong title={`${CAPABILITY_LABELS[provider.capability]} · ${SCOPE_LABELS[provider.scope]}`}>{name}</strong>
            {group?.label && <span className="quota-account-name">{group.label}</span>}
          </h3>
          {!pending && sharedStatus && sharedStatus !== 'ok' && <span className={`quota-status quota-status-${sharedStatus}`}>{t(sharedStatus === 'stale' ? 'quota.status.stale' : 'quota.status.unavailable')}</span>}
          {balances.length > 0 && <div className="quota-balances">{balances.map(window => <WindowCard key={`${window.providerId}:${window.scope}:${window.windowId}`}
            window={window} now={now} sharedStatus={sharedStatus} />)}</div>}
        </div>
      </header>
      {pending ? <ProviderEmpty provider={presentationProvider} compact
        reasonOverride={companyProvider ? t('quota.company.empty') : undefined}
        onOpenSettings={onOpenSettings} onNotify={onNotify} />
      : presentationProvider.status === 'ok' || presentationProvider.status === 'stale' ? <>
        <div className="quota-window-list">
          {meters.map(window => <WindowCard key={`${window.providerId}:${window.scope}:${window.windowId}`}
            window={window} now={now} sharedStatus={sharedStatus} providerCapability={provider.capability} />)}
        </div>
        <QuotaDetails windows={windows} now={now} label={group?.label ? `${name} · ${group.label}` : name} providerCapability={provider.capability} />
      </> : null}
    </article>
  );
}

export function QuotaPanel({
  providers,
  loading,
  error,
  showRecoveryActions = true,
  quotaSyncStatus,
  onRefresh,
  onSyncNow,
  onOpenSettings,
  onNotify,
  sourceOrder = [],
  hiddenSourceIds = [],
}: QuotaPanelProps) {
  useLang();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // Sync status is owned by App (single source of truth); the refresh button
  // reloads providers and, when cross-device sync is enabled, delegates the
  // upload to App's handler. App keeps the sole quota-sync-updated listener.
  const refreshQuota = () => {
    onRefresh();
    if (quotaSyncStatus.enabled) onSyncNow();
  };
  const quotaSyncBusy = quotaSyncStatus.state === 'syncing';
  const quotaRefreshBusy = loading || quotaSyncBusy;
  const quotaRefreshButtonLabel = t(loading ? 'quota.refresh.loading' : quotaSyncBusy ? 'quota.refresh.syncing' : 'quota.refresh');
  const quotaRefreshAriaLabel = t(loading ? 'quota.refresh.loadingAria' : quotaSyncBusy ? 'quota.refresh.syncingAria' : 'quota.refresh');
  const providerViews: QuotaProviderView[] = (providers || []).map((provider) => {
    const envelopeValid = validateQuotaProviderEnvelopeStructure(provider);
    const companyProvider = isCompanyQuotaProvider(provider.providerId);
    const presentationProvider: QuotaProviderEnvelope = envelopeValid ? provider : {
      ...provider,
      status: 'error',
      windows: [],
      reasonCode: 'source_schema_unsupported',
      action: undefined,
    };
    const companyWindows = companyProvider
      ? selectCompanyQuotaWindows(presentationProvider.windows)
      : [];
    return {
      provider,
      presentationProvider,
      companyProvider,
      companyWindows,
      hasRenderableWindows: quotaProviderHasRenderableWindows(presentationProvider),
    };
  });
  const sourceKey = (view: QuotaProviderView) => `${view.provider.providerId}:${view.provider.scope}`;
  const orderedProviderViews = [...providerViews].sort((left, right) => {
    const leftIndex = sourceOrder.indexOf(sourceKey(left));
    const rightIndex = sourceOrder.indexOf(sourceKey(right));
    const normalizedLeft = leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex;
    const normalizedRight = rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex;
    return normalizedLeft - normalizedRight;
  });
  // Keep a final source visible even when stale storage says every current
  // source is hidden. The dialog uses this same helper, so the UI agrees.
  const displayedSourceKeys = new Set(effectiveVisibleQuotaSourceKeys(orderedProviderViews.map(sourceKey), {
    quotaSourceOrder: sourceOrder,
    hiddenQuotaSourceIds: hiddenSourceIds,
  }));
  const displayedProviderViews = orderedProviderViews.filter(view => displayedSourceKeys.has(sourceKey(view)));
  // 待处理来源默认折叠成一行（REQ-QUOTA-03）：它们不是额度，只是还没授权的入口。
  const [pendingExpanded, setPendingExpanded] = useState(false);
  const pendingListId = useId();
  const renderableProviders = displayedProviderViews.filter((view) => view.hasRenderableWindows);
  const pendingProviders = displayedProviderViews.filter((view) => !view.hasRenderableWindows);
  const hasProviderSnapshot = providers.length > 0;
  return (
    <section className="panel quota-panel" aria-labelledby="quota-panel-title" aria-busy={quotaRefreshBusy}>
      <div className="quota-panel-head">
        <div>
          <h2 id="quota-panel-title" className="panel-title" title={t('quota.panel.titleHint')}>
            <span className="panel-icon tone-primary" aria-hidden="true"><Gauge className="h-4 w-4" /></span>
            {t('quota.panel.title')}
            {quotaSyncStatus.enabled && <span className="quota-sync-badge">{t('quota.panel.syncBadge')}</span>}
            <span className="sr-only">{t('quota.panel.sr')}</span>
          </h2>
          <p className="quota-panel-subtitle">{t('quota.panel.subtitle')}</p>
          {quotaSyncStatus.state === 'paused' && (
            <p role="status">{t('quota.panel.paused')}</p>
          )}
        </div>
        <div className="quota-panel-actions">
          {(!error || showRecoveryActions) && (
            <button
              className="ghost-inline quota-refresh"
              type="button"
              aria-label={quotaRefreshAriaLabel}
              title={quotaRefreshBusy ? quotaRefreshAriaLabel : t('quota.refresh.title')}
              onClick={refreshQuota}
              disabled={quotaRefreshBusy}
            >
              <RefreshCw className={`h-4 w-4 ${quotaRefreshBusy ? 'animate-spin' : ''}`} />
              <span className="quota-refresh-label">{quotaRefreshButtonLabel}</span>
            </button>
          )}
        </div>
      </div>
      {error && (showRecoveryActions ? (
        <div className="quota-panel-error" role="alert">
          <div className="quota-panel-error-copy">
            <strong>{t('quota.error.title')}</strong>
            <span>{error}</span>
            <span className="quota-panel-error-detail">{t('quota.error.detail')}</span>
            {hasProviderSnapshot && <span className="quota-panel-error-detail">{t('quota.error.snapshot')}</span>}
          </div>
          <div className="quota-panel-error-actions">
            <button className="ghost-inline" type="button" onClick={onOpenSettings} disabled={quotaRefreshBusy}>
              {t('quota.error.check')}
            </button>
          </div>
        </div>
      ) : (
        <div className="quota-panel-error quota-panel-error-context" role="status" aria-label={t('quota.error.statusAria')}>
          <div className="quota-panel-error-copy">
            <strong>{t('quota.error.incomplete')}</strong>
            <span>{error}</span>
            {hasProviderSnapshot && <span className="quota-panel-error-detail">{t('quota.error.snapshotTop')}</span>}
          </div>
        </div>
      ))}
      {providers.length === 0 && loading ? (
        <div className="quota-panel-loading">{t('quota.loading')}</div>
      ) : (
        <>
          {renderableProviders.length > 0 && (
            <div className="quota-dashboard" aria-label={t('quota.dashboardAria')}>
              {renderableProviders.flatMap(view => groupQuotaWindows(view.companyProvider ? view.companyWindows : view.presentationProvider.windows).map(group => (
                <QuotaProviderCard key={group.key} view={view} group={group} now={clock}
                  onOpenSettings={onOpenSettings} onNotify={onNotify} />
              )))}
            </div>
          )}
          {pendingProviders.length > 0 && (
            <section
              className="quota-pending-providers"
              aria-labelledby="quota-pending-title"
              data-expanded={pendingExpanded ? 'true' : 'false'}
            >
              <div className="quota-pending-head">
                <h3 id="quota-pending-title">{t('quota.pending.title')}</h3>
                <button
                  type="button"
                  className="link-inline quota-pending-toggle"
                  aria-expanded={pendingExpanded}
                  aria-controls={pendingListId}
                  onClick={() => setPendingExpanded((value) => !value)}
                >
                  <span>{t('quota.pending.count', { count: pendingProviders.length })}</span>
                  {t(pendingExpanded ? 'quota.pending.collapse' : 'quota.pending.expand')}
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>
              {pendingExpanded ? (
                <div className="quota-pending-list" id={pendingListId}>
                  {pendingProviders.map((view) => (
                    <QuotaProviderCard
                      key={`${view.provider.providerId}:${view.provider.scope}`}
                      view={view}
                      pending
                      now={clock}
                      onOpenSettings={onOpenSettings}
                      onNotify={onNotify}
                    />
                  ))}
                </div>
              ) : (
                <div className="quota-pending-summary" id={pendingListId}>
                  <span
                    className="quota-pending-summary-names"
                    title={pendingProviders.map((view) => providerDisplayName(view.presentationProvider)).join(' · ')}
                  >
                    {pendingProviders.map((view) => providerDisplayName(view.presentationProvider)).join(' · ')}
                  </span>
                  <div className="quota-pending-summary-actions">
                    <button type="button" className="ghost-inline" onClick={onOpenSettings}>{t('quota.pending.authorize')}</button>
                  </div>
                </div>
              )}
            </section>
          )}
          {providers.length === 0 && !error && (
            // 冷启动会有一段安静的空窗：T10.71 移除了启动时的额度同步（避免一开机
            // 就弹钥匙串），首次后台读取改由 5 分钟周期接手。在此之前面板原本什么
            // 都不显示，用户无法区分「还没读」和「没有来源」。两种情况各给一条出路。
            <EmptyState
              variant="inset"
              icon={Gauge}
              className="quota-panel-cold-start"
              title={t('empty.quota.title')}
              description={t('empty.quota.description')}
            >
              <button type="button" className="secondary-inline" onClick={onOpenSettings}>{t('empty.quota.action')}</button>
            </EmptyState>
          )}
        </>
      )}
    </section>
  );
}

export default QuotaPanel;
