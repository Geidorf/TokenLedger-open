import { Command, Gauge, RefreshCw, Settings2, Sparkles, Terminal } from 'lucide-react';
import { ActionLabel } from './ActionLabel';
import { useId, useRef, useState, type ReactNode } from 'react';
import type { QuotaProviderEnvelope, QuotaSyncStatus, QuotaWindowSnapshot } from '../types';
import { effectiveVisibleQuotaSourceKeys } from '../hooks/useDashboardDisplayPreferences';
import { useMovedItems } from '../hooks/useMovedItems';
import { useNowTick } from '../hooks/useNowTick';
import {
  validateQuotaAction,
  validateQuotaProviderEnvelopeStructure,
} from '../utils/frontendContracts';
import { providerDisplayName, quotaLevel, readQuotaWindow } from '../utils/quotaOverview';
import { isCompanyQuotaProvider } from '../utils/quotaProviders';
import { easeOffPercent } from '../utils/quotaPace';
import { quotaHeadline, sortQuotaGroups, type QuotaHeadlineGroup } from '../utils/quotaHeadline';
import {
  CAPABILITY_LABELS,
  SCOPE_LABELS,
  SOURCE_LABELS,
  describeQuotaBlock,
  formatObserved,
  formatReset,
  groupQuotaWindows,
  observedTimeOf,
  providerEmptyActionLabel,
  providerEmptyStateLabel,
  quotaBlocker,
  quotaPaceDetail,
  quotaPaceView,
  quotaProviderHasRenderableWindows,
  quotaReasonLabel,
  quotaWindowParts,
  quotaWindowState,
  selectCompanyQuotaWindows,
  type QuotaBlock,
  type QuotaDisplayGroup,
} from '../utils/quotaDisplay';
import { Disclosure, DisclosureChevron, DisclosureDetails, DisclosureNote } from './Disclosure';
import { EmptyState } from './EmptyState';
import { Meter } from './Meter';
import { QuotaBurn, burnGeometry } from './QuotaBurn';
import { QuotaPaceLine } from './QuotaPaceLine';
import { BrandIcon, ProviderFallbackIcon } from './brand/BrandIcon';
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
  /** 列表下面的一行：额度提醒的开关。有额度可看时才出现。 */
  footer?: ReactNode;
}

/** 自己用完，或被同组更长的窗口卡住；`siblings` 是同一来源的全部窗口。 */
function windowBlock(window: QuotaWindowSnapshot, siblings: readonly QuotaWindowSnapshot[], now: number): QuotaBlock | null {
  const reading = readQuotaWindow(window, now);
  return reading && describeQuotaBlock(reading, quotaBlocker(window, siblings, now), now);
}

function WindowCard({ window, now, sharedStatus, providerCapability, block = null }: {
  window: QuotaWindowSnapshot; now: number; sharedStatus?: string;
  /** 此刻用不了的说法；余额卡不传。 */
  block?: QuotaBlock | null;
  /** 窗口所属 envelope 的能力；给出时才计算速度（余额卡不传）。 */
  providerCapability?: QuotaProviderEnvelope['capability'];
}) {
  const windowLabel = quotaWindowParts(window).label;
  const { values, used, remainingDisplay, effectiveStatus, hasAbsoluteValue, absoluteHeadline } = quotaWindowState(window, now);
  const statusLabel = t(effectiveStatus === 'stale' ? 'quota.status.stale' : 'quota.status.unavailable');
  const level = effectiveStatus === 'stale' && !block?.self ? 'stale' : quotaLevel(remainingDisplay ?? 0);
  // 行内只放能给出结论的速度；窗口刚开始与不预测的原因只在行内详情里说明（T10.153 §5.2）。
  // 此刻用不了的窗口不预测：照什么速度都用不了。
  const pace = providerCapability && used !== null && !block ? quotaPaceView(window, now, providerCapability) : null;
  const paceCopy = pace?.copy && pace.pace.status !== 'insufficient' ? pace.copy : null;
  const burn = pace && burnGeometry(pace.pace);
  const easeOff = pace && easeOffPercent(pace.pace);
  const meter = {
    role: 'progressbar', 'aria-label': t('quota.meterAria', { label: windowLabel }), 'aria-valuemin': 0, 'aria-valuemax': 100,
    'aria-valuenow': remainingDisplay ?? undefined,
    'aria-valuetext': remainingDisplay === null ? undefined : block?.self ? block.text : t('quota.meterText', { n: remainingDisplay }),
  } as const;
  // 能不能推算随读数变，行高不跟着变：给了时长和重置时间的窗口一直留着图的位置。
  const roomy = used !== null && providerCapability !== 'experimental' && window.windowMinutes !== undefined && Boolean(window.resetsAt);
  return (
    <div className="quota-window-gauge" data-value-kind={values?.kind || 'unavailable'} data-roomy={roomy || undefined}>
      <div className="quota-window-head">
        <strong title={windowLabel}>{windowLabel}</strong>
        {effectiveStatus !== 'ok' && effectiveStatus !== sharedStatus && <span className={`quota-status quota-status-${effectiveStatus}`}>{statusLabel}</span>}
        {effectiveStatus === 'ok' && <span className="sr-only">{t('quota.fresh', { observed: formatObserved(window.observedAt) })}</span>}
      </div>
      {used !== null ? (
        <>
          <div className="quota-value-row" data-level={level}>
            {block?.self ? <b>{block.state}</b> : <><b>{remainingDisplay}%</b> <span>{t('quotaHighlights.available')}</span></>}
          </div>
          <div className="quota-window-plot">{pace && burn
            ? <QuotaBurn {...meter} pace={pace.pace} geometry={burn} level={level} now={now} />
            : <Meter {...meter} percent={100 - used} level={level} className="quota-progress" />}</div>
        </>
      ) : hasAbsoluteValue ? (
        <div className="quota-absolute-value"><strong>{absoluteHeadline}</strong></div>
      ) : <div className="quota-unavailable-copy">{t('quota.unavailableShort')}</div>}
      {used !== null && (block || window.resetsAt) && <div className="quota-window-meta" data-blocked={block ? 'true' : undefined}>
        {paceCopy && <QuotaPaceLine copy={paceCopy} />}
        <span>{block ? (block.self ? block.recovery : block.text) : formatReset(window.resetsAt, now)}</span>
        {easeOff && <span>{easeOff < 100 ? t('quota.easeOff', { n: easeOff }) : t('quota.easeOffStop')}</span>}
      </div>}
    </div>
  );
}

function QuotaDetails({ windows, now, label, providerCapability }: {
  windows: QuotaWindowSnapshot[]; now: number; label: string;
  /** 窗口所属 envelope 的能力；速度的方法、区间与不预测的原因放在这里（T10.153 §5.2、§10 第 3 条）。 */
  providerCapability?: QuotaProviderEnvelope['capability'];
}) {
  return <DisclosureDetails
    className="quota-details"
    summaryProps={{ 'aria-label': t('quota.details.aria', { label }), title: t('quota.details.title') }}
    summary={(open) => <><DisclosureChevron open={open} /><span className="sr-only">{t('quota.details.sr')}</span></>}
  >
    <div className="quota-details-content">
      {windows.map(window => {
        const state = quotaWindowState(window, now);
        const paceDetail = providerCapability && state.used !== null && !windowBlock(window, windows, now)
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
  </DisclosureDetails>;
}

export function ProviderEmpty({
  provider,
  name,
  onOpenSettings,
  onNotify,
  compact = false,
  reasonOverride,
}: {
  provider: QuotaProviderEnvelope;
  name: string;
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
  const actionLabel = safeAction ? providerEmptyActionLabel(provider, safeAction) : null;
  const actionAriaLabel = safeAction
    ? actionBusy
      ? t('quota.empty.copyingAria', { name })
      : t('quota.empty.actionAria', { name, action: providerEmptyActionLabel(provider, safeAction) })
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
          title={actionBusy ? actionAriaLabel || undefined : t('quota.empty.actionAria', { name, action: providerEmptyActionLabel(provider, safeAction) })}
          onClick={performAction}
          disabled={actionBusy}
        >
          <ActionLabel now={actionBusy && { text: t('quota.empty.copying') }}>{actionLabel}</ActionLabel>
        </button>
      )}
    </div>
  );
}

interface QuotaProviderView {
  provider: QuotaProviderEnvelope;
  presentationProvider: QuotaProviderEnvelope;
  /** 同一来源有几个账号时带账号后缀。 */
  name: string;
  companyProvider: boolean;
  companyWindows: QuotaWindowSnapshot[];
  hasRenderableWindows: boolean;
}

function QuotaProviderCard({ view, group, pending = false, now, onOpenSettings, onNotify }: {
  view: QuotaProviderView; group?: QuotaDisplayGroup; pending?: boolean; now: number;
  onOpenSettings: () => void; onNotify: (message: string) => void;
}) {
  const { provider, presentationProvider, companyProvider, name } = view;
  const providerHeadingId = useId();
  const windows = group?.windows || [];
  const states = windows.map(window => quotaWindowState(window, now));
  const sharedStatus = states.length && states.every(state => state.effectiveStatus === states[0].effectiveStatus)
    ? states[0].effectiveStatus : undefined;
  const meters = windows.filter((_, i) => !states[i].hasAbsoluteValue);
  const balances = windows.filter((_, i) => states[i].hasAbsoluteValue);
  const hasBrandLogo = !companyProvider && Boolean(resolveBrandIconKey(provider.providerId) || resolveBrandIconKey(name));
  const ProviderIcon = provider.providerId.includes('claude') ? Sparkles : Terminal;
  return (
    <article className={pending ? 'quota-provider-pending' : 'quota-provider'} aria-labelledby={providerHeadingId}
      data-provider-kind={companyProvider ? 'company' : 'standard'}>
      <header className="quota-card-header">
        <span className="quota-source-icon" aria-hidden="true">
          {hasBrandLogo
            ? <BrandIcon name={provider.providerId || name} size={20} />
            : companyProvider ? <ProviderFallbackIcon name={name} size={20} />
              : <ProviderIcon size={20} strokeWidth={1.7} />}
        </span>
        <div className="quota-source-copy">
          <h3 id={providerHeadingId} className="quota-provider-title">
            <strong title={`${name} · ${CAPABILITY_LABELS[provider.capability]} · ${SCOPE_LABELS[provider.scope]}`}>{name}</strong>
            {group?.label && <span className="quota-account-name">{group.label}</span>}
          </h3>
          {!pending && sharedStatus && sharedStatus !== 'ok' && <span className={`quota-status quota-status-${sharedStatus}`}>{t(sharedStatus === 'stale' ? 'quota.status.stale' : 'quota.status.unavailable')}</span>}
          {balances.length > 0 && <div className="quota-balances">{balances.map(window => <WindowCard key={`${window.providerId}:${window.scope}:${window.windowId}`}
            window={window} now={now} sharedStatus={sharedStatus} />)}</div>}
        </div>
      </header>
      {pending ? <ProviderEmpty provider={presentationProvider} name={name} compact
        reasonOverride={companyProvider ? t('quota.company.empty') : undefined}
        onOpenSettings={onOpenSettings} onNotify={onNotify} />
      : presentationProvider.status === 'ok' || presentationProvider.status === 'stale' ? <>
        <div className="quota-window-list">
          {meters.map(window => <WindowCard key={`${window.providerId}:${window.scope}:${window.windowId}`}
            window={window} now={now} sharedStatus={sharedStatus} providerCapability={provider.capability}
            block={windowBlock(window, windows, now)} />)}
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
  footer,
}: QuotaPanelProps) {
  useLang();
  const clock = useNowTick();
  // Sync status is owned by App (single source of truth); the refresh button
  // reloads providers and, when cross-device sync is enabled, delegates the
  // upload to App's handler. App keeps the sole quota-sync-updated listener.
  const refreshQuota = () => {
    onRefresh();
    if (quotaSyncStatus.enabled) onSyncNow();
  };
  const quotaSyncBusy = quotaSyncStatus.state === 'syncing';
  const quotaRefreshBusy = loading || quotaSyncBusy;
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
      name: providerDisplayName(presentationProvider, providers),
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
  const listed: (QuotaHeadlineGroup & { view: QuotaProviderView; group: QuotaDisplayGroup })[] = renderableProviders.flatMap((view) => {
    const groups = groupQuotaWindows(view.companyProvider ? view.companyWindows : view.presentationProvider.windows);
    return groups.map((group) => ({
      key: group.key, sourceKey: sourceKey(view), view, group, windows: group.windows, capability: view.provider.capability,
      name: groups.length > 1 && group.label ? `${view.name} · ${group.label}` : view.name,
    }));
  });
  // 用户在「选来源」里排过，就照用户的顺序；没排过时最急的在前。
  const cards = sourceOrder.length > 0 ? listed : sortQuotaGroups(listed, clock);
  const headline = error ? null : quotaHeadline(cards, clock);
  const list = useRef<HTMLDivElement>(null);
  useMovedItems(list, cards.map((card) => card.key).join());
  return (
    <section className="panel quota-panel" aria-label={t('quota.panel.title')} aria-busy={quotaRefreshBusy}>
      <div className="quota-panel-head">
        <div>
          <h2 className={headline ? 'quota-say' : 'panel-title'} title={t('quota.panel.titleHint')}>{headline?.text ?? t('quota.panel.title')}</h2>
          {(headline?.forecast || quotaSyncStatus.enabled) && <p className="quota-panel-note">
            {headline?.forecast && <><span className="badge badge-subtle">{t('pace.tag')}</span>{t('quota.say.method')}</>}
            {quotaSyncStatus.enabled && <span className="quota-sync-badge">{t('quota.panel.syncBadge')}</span>}
          </p>}
          <DisclosureNote role="status">{quotaSyncStatus.state === 'paused' && t('quota.panel.paused')}</DisclosureNote>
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
              <ActionLabel icon={RefreshCw} now={quotaRefreshBusy && { text: t(loading ? 'quota.refresh.loading' : 'quota.refresh.syncing') }}>
                <span className="quota-refresh-label">{t('quota.refresh')}</span>
              </ActionLabel>
            </button>
          )}
        </div>
      </div>
      <Disclosure open={Boolean(error)}>{error && (showRecoveryActions ? (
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
      ))}</Disclosure>
      {providers.length === 0 && loading ? (
        <div className="quota-panel-loading tl-late" role="status">{t('quota.loading')}</div>
      ) : (
        <>
          {renderableProviders.length > 0 && (
            <div ref={list} className="quota-dashboard" aria-label={t('quota.dashboardAria')}>
              {cards.map(({ key, view, group }) => (
                <QuotaProviderCard key={key} view={view} group={group} now={clock}
                  onOpenSettings={onOpenSettings} onNotify={onNotify} />
              ))}
            </div>
          )}
          {renderableProviders.length > 0 && footer}
          {pendingProviders.length > 0 && (
            <section
              className="quota-pending-providers"
              aria-labelledby="quota-pending-title"
            >
              <div className="quota-pending-head">
                <h3 id="quota-pending-title">{t('quota.pending.title')}</h3>
                <button
                  type="button"
                  className="quota-pending-toggle"
                  aria-expanded={pendingExpanded}
                  aria-controls={pendingListId}
                  onClick={() => setPendingExpanded((value) => !value)}
                >
                  <span>{t('quota.pending.count', { count: pendingProviders.length })}</span>
                  {t(pendingExpanded ? 'quota.pending.collapse' : 'quota.pending.expand')}
                  <DisclosureChevron open={pendingExpanded} size={14} />
                </button>
              </div>
              <Disclosure open={pendingExpanded} id={pendingListId}>
                {() => <div className="quota-pending-list">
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
                </div>}
              </Disclosure>
              <Disclosure open={!pendingExpanded}>
                <div className="quota-pending-summary">
                  <span
                    className="quota-pending-summary-names"
                    title={pendingProviders.map((view) => view.name).join(' · ')}
                  >
                    {pendingProviders.map((view) => view.name).join(' · ')}
                  </span>
                  <div className="quota-pending-summary-actions">
                    <button type="button" className="ghost-inline" onClick={onOpenSettings}>{t('quota.pending.authorize')}</button>
                  </div>
                </div>
              </Disclosure>
            </section>
          )}
          {providers.length === 0 && !error && (
            // 冷启动会有一段安静的空窗：T10.71 移除了启动时的额度同步（避免一开机
            // 就弹钥匙串），首次后台读取改由 5 分钟周期接手。在此之前面板原本什么
            // 都不显示，用户无法区分「还没读」和「没有来源」。两种情况各给一条出路。
            // 冷启动读第一次之前也会短暂落到这里，所以等久了才说。
            <EmptyState
              variant="inset"
              icon={Gauge}
              className="quota-panel-cold-start tl-late"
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
