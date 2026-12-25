import { type MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Check, Cloud, FileDiff, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type {
  AppSettings,
  BusyState,
  CloudStatus,
  QuotaProviderEnvelope,
  QuotaSyncStatus,
  SettingChange,
} from '../../types';
import { LOCAL_QUOTA_PROVIDERS, type LocalQuotaProviderId } from '../../utils/quotaProviders';
import {
  orphanedCustomQuotaProviders,
  quotaOverviewSummary,
  quotaSourceCardView,
} from '../../utils/quotaSourceView';
import {
  type ClaudeStatuslinePreview,
  useQuotaClaudeStatusline,
} from '../../hooks/useQuotaClaudeStatusline';
import { useModalDialogFocus } from '../../hooks/useModalDialogFocus';
import { useMovedItems } from '../../hooks/useMovedItems';
import { useQuotaCustomEndpoints } from '../../hooks/useQuotaCustomEndpoints';
import { useQuotaSnapshotActions } from '../../hooks/useQuotaSnapshotActions';
import { useQuotaSourceDetections } from '../../hooks/useQuotaSourceDetections';
import { useQuotaSourceRead } from '../../hooks/useQuotaSourceRead';
import { QuotaBalanceCard } from './QuotaBalanceCard';
import { QuotaExperimentalPlansCard } from './QuotaExperimentalPlansCard';
import { QuotaLocalSourceCard } from './QuotaLocalSourceCard';
import { ModalDialogShell } from '../ModalDialogShell';
import {
  DangerZone,
  DisclosurePanel,
  SettingsCard,
  SettingsEmptyRow,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
} from './SettingsPrimitives';
import type { RequestConfirmation } from '../../utils/confirmation';
import { quotaClearFeedback, quotaSyncCapacityMessage } from '../../utils/frontendContracts';
import { QUOTA_ALERT_THRESHOLDS, toggleQuotaAlertThreshold, useQuotaAlertSettings } from '../../hooks/useQuota';
import { t, useLang } from '../../i18n';
import { ActionLabel } from '../ActionLabel';
import { Disclosure, DisclosureList, DisclosureNote } from '../Disclosure';

/** 只有 Claude 有一键接入与命令行探测，按这个 ID 往它的卡片里加内容。 */
const CLAUDE_PROVIDER_ID: LocalQuotaProviderId = 'anthropic-claude-consumer';

export interface QuotaSectionProps {
  /** 设置分区是否当前可见；隐藏时清理未提交的密钥草稿。 */
  isActive?: boolean;
  appSettings: AppSettings;
  cloudStatus: CloudStatus;
  quotaProviders: QuotaProviderEnvelope[];
  quotaSyncStatus: QuotaSyncStatus;
  busy: BusyState;
  onSettingChange: SettingChange;
  /** 切换手动读取所依赖的开关；打开后由上层立即读一次。 */
  onLocalQuotaReadingChange: (providerId: LocalQuotaProviderId, enabled: boolean) => void;
  onReadLocalQuota: (providerId: LocalQuotaProviderId) => void;
  onQuotaSyncToggle: (enabled: boolean) => void;
  onQuotaSyncNow: () => void;
  onDeleteQuotaProvider: (providerId: string, scope: string) => Promise<boolean> | void;
  onClearQuotaSnapshots: () => Promise<boolean> | void;
  onConfirm: RequestConfirmation;
  onCustomQuotaChanged: () => void;
}

export type { ClaudeStatuslinePreview };

function ClaudeSetupPreviewDialog({ preview, busy, onCancel, onConfirm }: {
  preview: ClaudeStatuslinePreview;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { dialogRef, cancelRef } = useModalDialogFocus({
    onEscape: onCancel,
    tabScope: 'button:not([disabled]), pre[tabindex]',
  });

  const dialog = (
    <ModalDialogShell
      title={t('qs.claude.previewTitle')}
      titleId="claude-setup-preview-title"
      role="dialog"
      icon={<FileDiff className="h-5 w-5" />}
      busy={busy}
      onClose={onCancel}
      sectionRef={dialogRef}
      footer={
        <>
          <button ref={cancelRef} className="ghost-inline" type="button" onClick={onCancel} disabled={busy}>
            {t('qs.cancel')}
          </button>
          <button
            className="primary-inline"
            type="button"
            onClick={onConfirm}
            disabled={busy || !preview.changed}
            aria-busy={busy || undefined}
          >
            <ActionLabel now={busy && { text: t('qs.writing') }}>{t('qs.confirmWrite')}</ActionLabel>
          </button>
        </>
      }
    >
      <p className="confirm-dialog-description">
        {preview.fileExists ? preview.settingsPath : t('qs.newFile', { path: preview.settingsPath })}
      </p>
      {preview.changed ? (
        <pre className="settings-code settings-code-block" aria-label={t('qs.claude.previewAria')} tabIndex={0}>{preview.diff}</pre>
      ) : (
        <p className="confirm-dialog-description">{t('qs.claude.alreadyWired')}</p>
      )}
      <p className="confirm-dialog-description">
        {preview.keepsOriginal ? t('qs.claude.keepsOriginal') : t('qs.claude.backupFirst')}
      </p>
    </ModalDialogShell>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}

/** 本机额度告警（REQ-QUOTA-07）：默认关闭，只对百分比窗口生效。 */
function QuotaAlertsCard() {
  const { settings, loaded, saving, error, save } = useQuotaAlertSettings();
  const disabled = !loaded || saving;
  return (
    <SettingsCard title={t('qs.alerts.title')}>
      <SettingsGroup>
        <SettingsToggleRow
          label={t('qs.alerts.toggle')}
          hint={t('qs.alerts.toggleHint')}
          icon={Bell}
          checked={settings.enabled}
          disabled={disabled}
          busy={saving}
          onChange={(enabled) => void save({ ...settings, enabled })}
        />
        <SettingsRow label={t('qs.alerts.levels')} hint={t('qs.alerts.levelsHint')}>
          <div className="settings-inline-actions" role="group" aria-label={t('qs.alerts.levels')}>
            {QUOTA_ALERT_THRESHOLDS.map((threshold) => {
              const selected = settings.thresholds.includes(threshold);
              const onlySelected = selected && settings.thresholds.length === 1;
              return (
                <button
                  key={threshold}
                  type="button"
                  className={selected ? 'primary-inline' : 'secondary-inline'}
                  aria-pressed={selected}
                  disabled={disabled || !settings.enabled || onlySelected}
                  title={onlySelected ? t('qs.alerts.keepOne') : undefined}
                  onClick={() => void save({
                    ...settings,
                    thresholds: toggleQuotaAlertThreshold(settings.thresholds, threshold),
                  })}
                >
                  {threshold}%
                </button>
              );
            })}
          </div>
        </SettingsRow>
        <DisclosureNote className="settings-error" role="alert">{error}</DisclosureNote>
      </SettingsGroup>
    </SettingsCard>
  );
}

export function QuotaSection(props: QuotaSectionProps) {
  useLang();
  const { appSettings, busy, cloudStatus, quotaSyncStatus } = props;
  const {
    setup: claudeSetup,
    statuslineCommand: claudeStatuslineCommand,
    statuslineBlock: claudeStatuslineBlock,
    statuslineReady: claudeStatuslineReady,
    backup: claudeBackup,
    action: claudeSetupAction,
    preview: claudePreview,
    error: claudeSetupError,
    notice: claudeSetupNotice,
    copyState: statuslineCopyState,
    reload: reloadClaudeSetup,
    copyStatusline: copyClaudeStatuslineCommand,
    previewSetup: previewClaudeSetup,
    applySetup: applyClaudeSetup,
    restoreSetup: restoreClaudeSetup,
    cancelPreview: cancelClaudePreview,
  } = useQuotaClaudeStatusline({ confirm: props.onConfirm });

  const {
    endpoints: customEndpoints,
    loaded: customEndpointsLoaded,
    error: customEndpointError,
    busy: customEndpointBusy,
    editingId: customEditingId,
    name: customName,
    url: customUrl,
    apiKey: customApiKey,
    setName: setCustomName,
    setUrl: setCustomUrl,
    setApiKey: setCustomApiKey,
    actionBusy: customEndpointActionBusy,
    saveBusy: customEndpointSaveBusy,
    save: saveCustomEndpoint,
    edit: editCustomEndpoint,
    cancelEdit: resetCustomEditor,
    toggle: toggleCustomEndpoint,
    remove: deleteCustomEndpoint,
  } = useQuotaCustomEndpoints({
    isActive: props.isActive,
    settingsBusy: busy.settings,
    confirm: props.onConfirm,
    onChanged: props.onCustomQuotaChanged,
  });
  // 开始、取消编辑时多一枚、少一枚「取消编辑」，保存按钮滑过去让位。
  const customFormActions = useRef<HTMLDivElement>(null);
  useMovedItems(customFormActions, String(customEditingId !== null));

  const {
    busy: quotaSnapshotBusy,
    allBusy: quotaSnapshotAllBusy,
    providerBusy: quotaSnapshotProviderBusy,
    runDelete: runDeleteQuotaSnapshot,
    runClear: runClearQuotaSnapshots,
  } = useQuotaSnapshotActions({
    settingsBusy: busy.settings,
    onDeleteQuotaProvider: props.onDeleteQuotaProvider,
    onClearQuotaSnapshots: props.onClearQuotaSnapshots,
  });

  const { busyFor: quotaSourceBusyFor, read: runQuotaRead } = useQuotaSourceRead({
    settingsBusy: busy.settings,
    onRead: (providerId) => {
      if (providerId === CLAUDE_PROVIDER_ID) reloadClaudeSetup();
      props.onReadLocalQuota(providerId);
    },
  });

  const { installedById } = useQuotaSourceDetections();

  // 本机配置还没读到时说不出哪条是只剩云端的，不能先列出来再收走。
  const orphanedCustomProviders = customEndpointsLoaded ? orphanedCustomQuotaProviders(customEndpoints, props.quotaProviders) : [];

  // 只服务于「N 分钟前 / N 分钟后重置」这类相对文案，不参与任何请求。
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const quotaSyncRecoveryMessage = quotaSyncCapacityMessage(quotaSyncStatus)
    ?? (quotaSyncStatus.reasonCode === 'quota_sync_remote_clear_incomplete'
      || quotaSyncStatus.reasonCode?.startsWith('quota_sync_clear_')
      ? quotaClearFeedback(quotaSyncStatus).message
      : undefined);
  const quotaSyncLabel = (() => {
    if (quotaSyncRecoveryMessage) return quotaSyncRecoveryMessage;
    switch (quotaSyncStatus.state) {
      case 'active': return quotaSyncStatus.lastSyncedAt ? t('qs.sync.synced') : t('qs.sync.waitingFirst');
      case 'syncing': return t('qs.sync.syncing');
      case 'paused': return t('qs.sync.paused');
      case 'auth-required': return t('qs.sync.authRequired');
      case 'unavailable': return t('qs.sync.unavailable');
      case 'error': return t('qs.sync.error');
      default: return t('qs.sync.off');
    }
  })();
  const quotaSyncBusy = quotaSyncStatus.state === 'syncing';
  const quotaSyncButtonAriaLabel = quotaSyncBusy ? t('qs.sync.busyAria') : t('qs.sync.button');
  const quotaSyncActionDisabledReason = busy.settings
    ? t('qs.sync.savingWait')
    : quotaSyncBusy
      ? t('qs.sync.syncingWait')
      : !appSettings.quota_snapshot_sync_enabled
        ? cloudStatus.authenticated
          ? t('qs.sync.enableFirst')
          : t('qs.sync.signInFirst')
        : undefined;
  const quotaSyncButtonTitle = quotaSyncActionDisabledReason
    ? t('qs.sync.ariaWithReason', { label: quotaSyncButtonAriaLabel, reason: quotaSyncActionDisabledReason })
    : t('qs.sync.nowAria');
  const claudeNotWired = appSettings.quota_claude_enabled && claudeSetup && !claudeSetup.statusLineWired;
  const localSources = LOCAL_QUOTA_PROVIDERS.map((provider) => {
    const installed = installedById(provider.id);
    const view = quotaSourceCardView({
      name: provider.clientName,
      enabled: appSettings[provider.enabledKey],
      installed,
      provider: props.quotaProviders.find((item) => item.providerId === provider.id),
      now,
    });
    if (provider.id === CLAUDE_PROVIDER_ID && claudeNotWired && view.state === 'needs-authorization') {
      return { provider, installed, view: { ...view, sentence: t('qs.claude.notWired') } };
    }
    return { provider, installed, view };
  });
  const overview = quotaOverviewSummary(
    appSettings,
    customEndpoints,
    quotaSyncLabel,
    localSources.map(({ view }) => view.state),
  );

  const customEndpointSaveLabel = customEndpointSaveBusy
    ? customEditingId ? t('qs.custom.savingBusy') : t('qs.custom.addingBusy')
    : customEditingId ? t('qs.custom.saveRefresh') : t('qs.custom.addRefresh');
  const customEndpointSaveTitle = customEndpointSaveBusy
    ? t('qs.custom.pleaseWait', { label: customEndpointSaveLabel })
    : customEndpointSaveLabel;

  const claudeSetupRows = (
    <>
      <SettingsRow
        label={t('qs.claude.setup')}
        hint={claudeSetupNotice || (claudeSetup?.statusLineWired
          ? claudeSetup.chainPresent ? t('qs.claude.chainKept') : t('qs.claude.wired')
          : appSettings.quota_claude_enabled
            ? t('qs.claude.previewFirst')
            : t('qs.claude.turnOnFirst'))}
        busy={claudeSetupAction !== null}
      >
        <div className="settings-inline-actions">
          {!claudeSetup?.statusLineWired && (
            <button
              className="secondary-inline"
              type="button"
              disabled={!claudeSetup || !appSettings.quota_claude_enabled || claudeSetupAction !== null}
              aria-busy={claudeSetupAction === 'preview' || undefined}
              onClick={() => void previewClaudeSetup()}
            >
              <ActionLabel now={claudeSetupAction === 'preview' && { text: t('qs.reading') }}>{t('qs.claude.setup')}</ActionLabel>
            </button>
          )}
          {claudeBackup && (
            <button
              className="secondary-inline"
              type="button"
              disabled={claudeSetupAction !== null}
              aria-busy={claudeSetupAction === 'restore' || undefined}
              onClick={() => void restoreClaudeSetup()}
            >
              <ActionLabel now={claudeSetupAction === 'restore' && { text: t('qs.claude.restoring') }}>{t('qs.claude.restoreOriginal')}</ActionLabel>
            </button>
          )}
        </div>
      </SettingsRow>
      <DisclosureNote className="settings-error" role="alert">{claudeSetupError}</DisclosureNote>
      <DisclosurePanel title={t('qs.claude.manual')} ariaLabel={t('qs.claude.manualAria')} decorative>
        <p>
          {claudeSetup?.settingsPath
            ? t('qs.claude.manualMergeInto', { path: claudeSetup.settingsPath })
            : t('qs.claude.manualMerge')}
        </p>
        <pre className="settings-code settings-code-block" aria-label={t('qs.claude.configAria')}>{claudeStatuslineBlock || claudeStatuslineCommand}</pre>
        <button
          className="secondary-inline"
          type="button"
          onClick={copyClaudeStatuslineCommand}
          disabled={!claudeStatuslineReady}
        >
          <ActionLabel
            now={statuslineCopyState === 'copied'
              ? { text: t('qs.copied'), icon: Check, tone: 'success' }
              : statuslineCopyState === 'manual' && { text: t('qs.copyManually'), icon: null }}
          >
            {t('qs.copyAll')}
          </ActionLabel>
        </button>
      </DisclosurePanel>
    </>
  );
  const claudeProbeRow = (
    <Disclosure open={appSettings.quota_claude_fallback_cli_enabled}>{() => (
      <SettingsRow label={t('qs.claude.probe')} hint={t('qs.claude.probeHint')} wideControl>
        {claudeSetup && claudeSetup.cliCandidates.length === 0 ? (
          <span className="settings-value quota-setup-stage quota-setup-stage-blocked">
            {t('qs.claude.noCli')}
          </span>
        ) : (
          <ul className="quota-cli-candidates">
            {(claudeSetup?.cliCandidates ?? []).map((candidate) => (
              <li key={candidate}><code>{candidate}</code></li>
            ))}
          </ul>
        )}
      </SettingsRow>
    )}</Disclosure>
  );

  return (
    <SettingsSection id="quota" title={t('qs.title')}>
      <section className="quota-overview" aria-label={t('qs.overview.aria')}>
        <div className="quota-overview-head">
          <div>
            <span className="quota-overview-kicker">{t('qs.overview.kicker')}</span>
            <h3>{t('qs.overview.title')}</h3>
            <p>{t('qs.overview.body')}</p>
          </div>
          <span className={`quota-overview-badge tl-fade${overview.localConnectedCount + overview.companyEnabledCount > 0 ? ' is-active' : ''}`} data-open={customEndpointsLoaded || undefined}>
            {overview.localAttentionCount > 0
              ? t('qs.overview.needsAttention')
              : overview.localConnectedCount + overview.companyEnabledCount > 0 ? t('qs.overview.someConnected') : t('qs.overview.waiting')}
          </span>
        </div>
        <div className="quota-overview-grid">
          <div className="quota-overview-item">
            <span>{t('qs.overview.localConnected')}</span>
            <strong>{overview.localConnectedCount}/{LOCAL_QUOTA_PROVIDERS.length}</strong>
            <small>
              {overview.localEnabledCount > 0 ? t('qs.overview.enabledCount', { n: overview.localEnabledCount }) : t('qs.overview.notEnabled')}
              {overview.localAttentionCount > 0 ? t('qs.overview.attentionCount', { n: overview.localAttentionCount }) : ''}
            </small>
          </div>
          <div className="quota-overview-item">
            <span>{t('qs.company')}</span>
            <strong>{overview.companyConfiguredCount > 0 ? `${overview.companyEnabledCount}/${overview.companyConfiguredCount}` : '—'}</strong>
            <small className="tl-fade" data-open={customEndpointsLoaded || undefined}>{overview.companyConfiguredCount > 0 ? t('qs.overview.companyCount', { configured: overview.companyConfiguredCount, enabled: overview.companyEnabledCount }) : t('qs.overview.noCompany')}</small>
          </div>
          <div className="quota-overview-item">
            <span>{t('qs.sync.title')}</span>
            <strong>{overview.syncLabel}</strong>
            <small>{t('qs.overview.syncNote')}</small>
          </div>
        </div>
      </section>
      {localSources.map(({ provider, installed, view }) => (
        <QuotaLocalSourceCard
          key={provider.id}
          provider={provider}
          view={view}
          installed={installed}
          appSettings={appSettings}
          settingsBusy={busy.settings}
          readBusy={quotaSourceBusyFor(provider.id)}
          {...(provider.id === CLAUDE_PROVIDER_ID ? { setup: claudeSetupRows, advanced: claudeProbeRow } : {})}
          onRead={() => runQuotaRead(provider.id)}
          onReadingChange={props.onLocalQuotaReadingChange}
          onSettingChange={props.onSettingChange}
        />
      ))}
      {claudePreview && (
        <ClaudeSetupPreviewDialog
          preview={claudePreview}
          busy={claudeSetupAction === 'apply'}
          onCancel={cancelClaudePreview}
          onConfirm={() => void applyClaudeSetup()}
        />
      )}

      <QuotaExperimentalPlansCard
        quotaProviders={props.quotaProviders}
        now={now}
        disabled={busy.settings}
        onChanged={props.onCustomQuotaChanged}
      />
      <SettingsCard title={t('qs.company')}>
        <SettingsGroup>
          <SettingsEmptyRow loaded={customEndpointsLoaded} empty={customEndpoints.length === 0} label={t('qs.custom.empty')} hint={t('qs.custom.emptyHint')}>
            <span className="settings-value">{t('qs.custom.none')}</span>
          </SettingsEmptyRow>
          <DisclosureList className="settings-fold" items={customEndpoints} idOf={(endpoint) => endpoint.id} ready={customEndpointsLoaded}>
            {(endpoint) => {
              const toggleBusy = customEndpointActionBusy('toggle', endpoint.id);
              const deleteBusy = customEndpointActionBusy('delete', endpoint.id);
              const cloudDeleteBusy = quotaSnapshotProviderBusy(endpoint.providerId);
              const toggleLabel = endpoint.enabled ? t('qs.custom.disable') : t('qs.custom.enable');
              const toggleBusyLabel = endpoint.enabled ? t('qs.custom.disabling') : t('qs.custom.enabling');
              const apiKeyLabel = endpoint.hasApiKey === true
                ? t('qs.custom.keySaved')
                : endpoint.hasApiKey === false
                  ? t('qs.custom.keyMissing')
                  : t('qs.custom.keyUnchecked');
              return (
                <SettingsRow
                  label={endpoint.displayName}
                  hint={endpoint.url}
                  icon={KeyRound}
                  wideControl
                >
                <div className="settings-inline-actions">
                  <span className="settings-value">
                    {endpoint.enabled ? t('qs.custom.enabled') : t('qs.custom.disabled')} · {apiKeyLabel} · {endpoint.schemaVerified ? t('qs.custom.schemaVerified') : t('qs.custom.schemaUnverified')}
                  </span>
                  <button
                    className="secondary-inline"
                    type="button"
                    disabled={customEndpointBusy || busy.settings}
                    onClick={() => void toggleCustomEndpoint(endpoint)}
                    aria-label={toggleBusy ? `${toggleBusyLabel} ${endpoint.displayName}` : `${toggleLabel} ${endpoint.displayName}`}
                    aria-busy={toggleBusy || undefined}
                    title={toggleBusy ? `${toggleBusyLabel} ${endpoint.displayName}` : `${toggleLabel} ${endpoint.displayName}`}
                  >
                    <ActionLabel now={toggleBusy && { text: t('qs.working') }}>{toggleLabel}</ActionLabel>
                  </button>
                  <button
                    className="secondary-inline"
                    type="button"
                    disabled={customEndpointBusy || busy.settings}
                    onClick={() => editCustomEndpoint(endpoint)}
                    aria-label={t('qs.custom.editAria', { name: endpoint.displayName })}
                    title={t('qs.custom.editAria', { name: endpoint.displayName })}
                  >
                    {t('qs.edit')}
                  </button>
                  <button
                    className="secondary-inline"
                    type="button"
                    disabled={customEndpointBusy || busy.settings || !cloudStatus.authenticated || quotaSnapshotBusy}
                    onClick={(event: ReactMouseEvent<HTMLButtonElement>) => void runDeleteQuotaSnapshot(
                      endpoint.providerId,
                      'api-organization',
                      event.currentTarget,
                    )}
                    aria-label={t(cloudDeleteBusy ? 'qs.cloudDelete.busyAria' : 'qs.cloudDelete.aria', { name: endpoint.displayName })}
                    aria-busy={cloudDeleteBusy || undefined}
                    title={t(cloudDeleteBusy ? 'qs.cloudDelete.busyAria' : 'qs.cloudDelete.aria', { name: endpoint.displayName })}
                  >
                    <ActionLabel now={cloudDeleteBusy && { text: t('qs.deleting') }}>{t('qs.cloudDelete.button')}</ActionLabel>
                  </button>
                  <button
                    className="danger-inline"
                    type="button"
                    disabled={customEndpointBusy || busy.settings}
                    onClick={() => void deleteCustomEndpoint(endpoint)}
                    aria-label={t(deleteBusy ? 'qs.localDelete.busyAria' : 'qs.localDelete.aria', { name: endpoint.displayName })}
                    aria-busy={deleteBusy || undefined}
                    title={t(deleteBusy ? 'qs.localDelete.busyAria' : 'qs.localDelete.aria', { name: endpoint.displayName })}
                  >
                    <ActionLabel now={deleteBusy && { text: t('qs.deleting') }}>{t('qs.localDelete.button')}</ActionLabel>
                  </button>
                </div>
                </SettingsRow>
              );
            }}
          </DisclosureList>
          <DisclosureList className="settings-fold" items={orphanedCustomProviders} idOf={(provider) => provider.providerId} ready={customEndpointsLoaded}>
            {(provider) => {
              const cloudDeleteBusy = quotaSnapshotProviderBusy(provider.providerId);
              return (
                <SettingsRow
                  label={provider.displayName}
                  hint={t('qs.orphan.hint')}
                  icon={Cloud}
                  wideControl
                >
                  <div className="settings-inline-actions">
                    <span className="settings-value">{t('qs.orphan.cloudHistory')}</span>
                    <button
                      className="danger-inline"
                      type="button"
                      disabled={customEndpointBusy || busy.settings || !cloudStatus.authenticated || quotaSnapshotBusy}
                      onClick={(event: ReactMouseEvent<HTMLButtonElement>) => void runDeleteQuotaSnapshot(
                        provider.providerId,
                        'api-organization',
                        event.currentTarget,
                      )}
                      aria-label={t(cloudDeleteBusy ? 'qs.cloudDelete.busyAria' : 'qs.cloudDelete.aria', { name: provider.displayName })}
                      aria-busy={cloudDeleteBusy || undefined}
                      title={t(cloudDeleteBusy ? 'qs.cloudDelete.busyAria' : 'qs.cloudDelete.aria', { name: provider.displayName })}
                    >
                      <ActionLabel now={cloudDeleteBusy && { text: t('qs.deleting') }}>{t('qs.orphan.delete')}</ActionLabel>
                    </button>
                  </div>
                </SettingsRow>
              );
            }}
          </DisclosureList>

          <form onSubmit={saveCustomEndpoint}>
            <SettingsRow
              label={customEditingId ? t('qs.custom.editTitle') : t('qs.custom.addTitle')}
              hint={t('qs.custom.nameHint')}
              icon={Plus}
              wideControl
              busy={customEndpointSaveBusy}
            >
              <input
                className="settings-input"
                value={customName}
                onChange={(event) => setCustomName(event.target.value)}
                placeholder={t('qs.custom.namePlaceholder')}
                maxLength={40}
                required
                aria-label={t('qs.custom.nameAria')}
              />
            </SettingsRow>
            <SettingsRow label={t('qs.custom.url')} hint={t('qs.custom.urlHint')} wideControl>
              <input
                className="settings-input"
                value={customUrl}
                onChange={(event) => setCustomUrl(event.target.value)}
                placeholder="https://your-gateway.example.com/v1/me/quota"
                inputMode="url"
                required
                aria-label={t('qs.custom.urlAria')}
              />
            </SettingsRow>
            <SettingsRow
              label="API key"
              hint={customEditingId ? t('qs.custom.keyKeepHint') : t('qs.custom.keyStoreHint')}
              wideControl
            >
              <input
                className="settings-input"
                type="password"
                value={customApiKey}
                disabled={customEndpointSaveBusy}
                onChange={(event) => setCustomApiKey(event.target.value)}
                placeholder={customEditingId ? t('qs.custom.keyKeepPlaceholder') : t('qs.custom.keyPlaceholder')}
                autoComplete="new-password"
                required={!customEditingId}
                aria-label={t('qs.custom.keyAria')}
              />
              <div ref={customFormActions} className="settings-inline-actions">
                <button
                  className="secondary-inline"
                  type="submit"
                  disabled={customEndpointBusy || busy.settings || (customEndpoints.length >= 5 && !customEditingId)}
                  aria-busy={customEndpointSaveBusy || undefined}
                  aria-label={customEndpointSaveLabel}
                  title={customEndpointSaveTitle}
                >
                  <ActionLabel now={customEndpointSaveBusy && { text: t('qs.saving') }}>{customEditingId ? t('qs.custom.saveRefresh') : t('qs.custom.addRefresh')}</ActionLabel>
                </button>
                {customEditingId && (
                  <button className="secondary-inline" type="button" disabled={customEndpointBusy} onClick={resetCustomEditor}>
                    {t('qs.custom.cancelEdit')}
                  </button>
                )}
              </div>
            </SettingsRow>
          </form>
          <DisclosureNote className="settings-error" role="alert">{customEndpointError}</DisclosureNote>
          <DisclosurePanel ariaLabel={t('qs.custom.boundary')} openSignal={customEndpoints.length} ready={customEndpointsLoaded}>
            <p>{t('qs.custom.boundary1')}</p>
            <p>{t('qs.custom.boundary2')}</p>
            <p>{t('qs.custom.boundary3a')}<code>Authorization: Bearer</code>{t('qs.custom.boundary3b')}</p>
            <p>{t('qs.custom.boundary4')}</p>
            <p>{t('qs.custom.boundary5')}</p>
          </DisclosurePanel>
        </SettingsGroup>
      </SettingsCard>

      <QuotaBalanceCard
        quotaProviders={props.quotaProviders}
        now={now}
        disabled={busy.settings}
        onChanged={props.onCustomQuotaChanged}
      />
      <QuotaAlertsCard />

      <SettingsCard title={t('qs.sync.title')}>
        <SettingsGroup>
          <SettingsToggleRow
            label={t('qs.sync.toggle')}
            hint={t('qs.sync.toggleHint')}
            icon={Cloud}
            checked={appSettings.quota_snapshot_sync_enabled}
            disabled={busy.settings || (!appSettings.quota_snapshot_sync_enabled && !cloudStatus.authenticated)}
            busy={busy.settings}
            onChange={props.onQuotaSyncToggle}
          />
          <SettingsRow label={t('qs.sync.status')} hint={t('qs.sync.statusHint')} busy={quotaSyncBusy} wideControl={Boolean(quotaSyncRecoveryMessage)}>
            <span
              className="settings-value"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              style={quotaSyncRecoveryMessage ? { display: 'block', overflow: 'visible', WebkitLineClamp: 'unset' } : undefined}
            >{quotaSyncLabel}</span>
            {quotaSyncActionDisabledReason && (
              <span className="sr-only" id="quota-sync-action-hint">{quotaSyncActionDisabledReason}</span>
            )}
            <button
              className="secondary-inline"
              type="button"
              onClick={props.onQuotaSyncNow}
              aria-label={quotaSyncButtonAriaLabel}
              aria-describedby={quotaSyncActionDisabledReason ? 'quota-sync-action-hint' : undefined}
              title={quotaSyncButtonTitle}
              disabled={busy.settings || !appSettings.quota_snapshot_sync_enabled || quotaSyncBusy}
            >
              <ActionLabel icon={RefreshCw} now={quotaSyncBusy && { text: t('qs.sync.busy') }}>{t('qs.sync.button')}</ActionLabel>
            </button>
          </SettingsRow>
          <DisclosurePanel ariaLabel={t('qs.sync.boundary')} openSignal={Number(appSettings.quota_snapshot_sync_enabled)}>
            <p>{t('qs.sync.boundary1')}</p>
            <p>{t('qs.sync.boundary2')}</p>
            <p>{t('qs.sync.boundary3')}</p>
          </DisclosurePanel>
          <DangerZone>
            <SettingsRow
              label={t('qs.snapshots.title')}
              hint={t('qs.snapshots.hint')}
              icon={Trash2}
              danger
              wideControl
            >
              <div className="settings-inline-actions">
                {LOCAL_QUOTA_PROVIDERS.map(({ id: providerId, name: displayName }) => {
                  const cloudDeleteBusy = quotaSnapshotProviderBusy(providerId);
                  return (
                    <button
                      key={providerId}
                      className="secondary-inline"
                      type="button"
                      disabled={busy.settings || !cloudStatus.authenticated || quotaSnapshotBusy}
                      onClick={(event: ReactMouseEvent<HTMLButtonElement>) => void runDeleteQuotaSnapshot(
                        providerId,
                        'consumer-subscription',
                        event.currentTarget,
                      )}
                      aria-label={t(cloudDeleteBusy ? 'qs.cloudDelete.busyAria' : 'qs.cloudDelete.aria', { name: displayName })}
                      aria-busy={cloudDeleteBusy || undefined}
                      title={t(cloudDeleteBusy ? 'qs.cloudDelete.busyAria' : 'qs.cloudDelete.aria', { name: displayName })}
                    >
                      <ActionLabel now={cloudDeleteBusy && { text: t('qs.deleting') }}>{t('qs.cloudDelete.aria', { name: displayName })}</ActionLabel>
                    </button>
                  );
                })}
                <button
                  className="danger-inline"
                  type="button"
                  disabled={busy.settings || !cloudStatus.authenticated || quotaSnapshotBusy}
                  onClick={(event: ReactMouseEvent<HTMLButtonElement>) => void runClearQuotaSnapshots(event.currentTarget)}
                  aria-label={quotaSnapshotAllBusy ? t('qs.snapshots.deletingAll') : t('qs.snapshots.deleteAll')}
                  aria-busy={quotaSnapshotAllBusy || undefined}
                  title={quotaSnapshotAllBusy ? t('qs.snapshots.deletingAll') : t('qs.snapshots.deleteAll')}
                >
                  <ActionLabel now={quotaSnapshotAllBusy && { text: t('qs.deleting') }}>{t('qs.snapshots.deleteAll')}</ActionLabel>
                </button>
              </div>
            </SettingsRow>
          </DangerZone>
        </SettingsGroup>
      </SettingsCard>
    </SettingsSection>
  );
}
