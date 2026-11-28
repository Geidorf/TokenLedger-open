import { type MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Cloud, FileDiff, FlaskConical, Gauge, KeyRound, LoaderCircle, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type {
  AppSettings,
  BusyState,
  CloudStatus,
  QuotaProviderEnvelope,
  QuotaSyncStatus,
} from '../../types';
import { FALLBACK_CLI_NAME } from '../../utils/quotaDisplay';
import {
  orphanedCustomQuotaProviders,
  quotaOverviewSummary,
  quotaSourceCardView,
  type QuotaSourceCardView,
} from '../../utils/quotaSourceView';
import {
  type ClaudeStatuslinePreview,
  useQuotaClaudeStatusline,
} from '../../hooks/useQuotaClaudeStatusline';
import { useQuotaCustomEndpoints } from '../../hooks/useQuotaCustomEndpoints';
import { useQuotaSnapshotActions } from '../../hooks/useQuotaSnapshotActions';
import { useQuotaSourceDetections } from '../../hooks/useQuotaSourceDetections';
import { useQuotaSourceRead } from '../../hooks/useQuotaSourceRead';
import { QuotaBalanceCard } from './QuotaBalanceCard';
import { QuotaExperimentalPlansCard } from './QuotaExperimentalPlansCard';
import { QuotaSourceStatus } from './QuotaSourceStatus';
import {
  DangerZone,
  DisclosurePanel,
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
  useFirstEnableSignal,
} from './SettingsPrimitives';
import type { RequestConfirmation } from '../../utils/confirmation';
import { focusWrapTarget, quotaClearFeedback, quotaSyncCapacityMessage } from '../../utils/frontendContracts';
import { QUOTA_ALERT_THRESHOLDS, toggleQuotaAlertThreshold, useQuotaAlertSettings } from '../../hooks/useQuota';
import { t, useLang } from '../../i18n';

export interface QuotaSectionProps {
  /** 设置分区是否当前可见；隐藏时清理未提交的密钥草稿。 */
  isActive?: boolean;
  appSettings: AppSettings;
  cloudStatus: CloudStatus;
  quotaProviders: QuotaProviderEnvelope[];
  quotaSyncStatus: QuotaSyncStatus;
  busy: BusyState;
  onSettingChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  onClaudeNativeQuotaChange: (enabled: boolean) => void;
  onAntigravityLocalQuotaChange: (enabled: boolean) => void;
  onAuthorizeClaudeNativeQuota: () => void;
  onAuthorizeAntigravityQuota: () => void;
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
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => cancelRef.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      const dialog = dialogRef.current;
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), pre[tabindex]'));
      if (focusable.length === 0) return;
      const wrapTarget = focusWrapTarget(
        event.shiftKey ? 'backward' : 'forward',
        document.activeElement === focusable[0],
        document.activeElement === focusable[focusable.length - 1],
      );
      if (wrapTarget === 'last') {
        event.preventDefault();
        focusable[focusable.length - 1].focus();
      } else if (wrapTarget === 'first') {
        event.preventDefault();
        focusable[0].focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
      previous?.focus({ preventScroll: true });
    };
  }, []);

  const dialog = (
    <div
      className="modal-overlay confirm-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className="modal-content confirm-dialog confirm-dialog-primary"
        role="dialog"
        aria-modal="true"
        aria-labelledby="claude-setup-preview-title"
        tabIndex={-1}
      >
        <div className="confirm-dialog-icon" aria-hidden="true">
          <FileDiff className="h-5 w-5" />
        </div>
        <div className="confirm-dialog-copy">
          <h2 id="claude-setup-preview-title" className="confirm-dialog-title">{t('qs.claude.previewTitle')}</h2>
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
        </div>
        <footer className="confirm-dialog-actions">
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
            {busy ? t('qs.writing') : t('qs.confirmWrite')}
          </button>
        </footer>
      </section>
    </div>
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
        {error && <p className="settings-error" role="alert">{error}</p>}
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
    onReadClaude: props.onAuthorizeClaudeNativeQuota,
    onReadAntigravity: props.onAuthorizeAntigravityQuota,
  });

  const { installedById } = useQuotaSourceDetections();

  const orphanedCustomProviders = orphanedCustomQuotaProviders(customEndpoints, props.quotaProviders);

  // 只服务于「N 分钟前 / N 分钟后重置」这类相对文案，不参与任何请求。
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const codexSignal = useFirstEnableSignal(appSettings.quota_codex_local_enabled);
  const claudeSignal = useFirstEnableSignal(appSettings.quota_claude_enabled);
  const antigravitySignal = useFirstEnableSignal(appSettings.quota_antigravity_local_enabled);
  const syncSignal = useFirstEnableSignal(appSettings.quota_snapshot_sync_enabled);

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
  const quotaSyncButtonLabel = quotaSyncBusy ? t('qs.sync.busy') : t('qs.sync.button');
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
  const claudeReadBusy = quotaSourceBusyFor('claude');
  const antigravityReadBusy = quotaSourceBusyFor('antigravity');
  const providerById = (providerId: string) => props.quotaProviders.find((provider) => provider.providerId === providerId);
  const codexInstalled = installedById('openai-codex-local');
  const claudeInstalled = installedById('anthropic-claude-consumer');
  const antigravityInstalled = installedById('google-antigravity-consumer');
  const codexView = quotaSourceCardView({
    name: 'Codex',
    enabled: appSettings.quota_codex_local_enabled,
    installed: codexInstalled,
    provider: providerById('openai-codex-local'),
    now,
  });
  const claudeBaseView = quotaSourceCardView({
    name: 'Claude Code',
    enabled: appSettings.quota_claude_enabled,
    installed: claudeInstalled,
    provider: providerById('anthropic-claude-consumer'),
    now,
  });
  const claudeView: QuotaSourceCardView = appSettings.quota_claude_enabled
    && claudeBaseView.state === 'needs-authorization'
    && claudeSetup
    && !claudeSetup.statusLineWired
    ? { ...claudeBaseView, sentence: t('qs.claude.notWired') }
    : claudeBaseView;
  const antigravityView = quotaSourceCardView({
    name: 'Antigravity',
    enabled: appSettings.quota_antigravity_local_enabled,
    installed: antigravityInstalled,
    provider: providerById('google-antigravity-consumer'),
    now,
  });
  const overview = quotaOverviewSummary(
    appSettings,
    customEndpoints,
    quotaSyncLabel,
    [codexView.state, claudeView.state, antigravityView.state],
  );

  const customEndpointSaveLabel = customEndpointSaveBusy
    ? customEditingId ? t('qs.custom.savingBusy') : t('qs.custom.addingBusy')
    : customEditingId ? t('qs.custom.saveRefresh') : t('qs.custom.addRefresh');
  const customEndpointSaveTitle = customEndpointSaveBusy
    ? t('qs.custom.pleaseWait', { label: customEndpointSaveLabel })
    : customEndpointSaveLabel;

  return (
    <SettingsSection id="quota" title={t('qs.title')}>
      <section className="quota-overview" aria-label={t('qs.overview.aria')}>
        <div className="quota-overview-head">
          <div>
            <span className="quota-overview-kicker">{t('qs.overview.kicker')}</span>
            <h3>{t('qs.overview.title')}</h3>
            <p>{t('qs.overview.body')}</p>
          </div>
          <span className={`quota-overview-badge${overview.localConnectedCount + overview.companyEnabledCount > 0 ? ' is-active' : ''}`}>
            {overview.localAttentionCount > 0
              ? t('qs.overview.needsAttention')
              : overview.localConnectedCount + overview.companyEnabledCount > 0 ? t('qs.overview.someConnected') : t('qs.overview.waiting')}
          </span>
        </div>
        <div className="quota-overview-grid">
          <div className="quota-overview-item">
            <span>{t('qs.overview.localConnected')}</span>
            <strong>{overview.localConnectedCount}/3</strong>
            <small>
              {overview.localEnabledCount > 0 ? t('qs.overview.enabledCount', { n: overview.localEnabledCount }) : t('qs.overview.notEnabled')}
              {overview.localAttentionCount > 0 ? t('qs.overview.attentionCount', { n: overview.localAttentionCount }) : ''}
            </small>
          </div>
          <div className="quota-overview-item">
            <span>{t('qs.company')}</span>
            <strong>{overview.companyConfiguredCount > 0 ? `${overview.companyEnabledCount}/${overview.companyConfiguredCount}` : '—'}</strong>
            <small>{overview.companyConfiguredCount > 0 ? t('qs.overview.companyCount', { configured: overview.companyConfiguredCount, enabled: overview.companyEnabledCount }) : t('qs.overview.noCompany')}</small>
          </div>
          <div className="quota-overview-item">
            <span>{t('qs.sync.title')}</span>
            <strong>{overview.syncLabel}</strong>
            <small>{t('qs.overview.syncNote')}</small>
          </div>
        </div>
      </section>
      <SettingsCard title="Codex">
        <QuotaSourceStatus
          providerId="openai-codex-local"
          name="Codex"
          view={codexView}
          readLabel={t('qs.codex.readNow')}
          readBusyLabel={t('qs.codex.readBusy')}
          readBusy={false}
          readDisabled
        />
        <SettingsGroup>
          <SettingsToggleRow
            label={t('qs.codex.toggle')}
            hint={t('qs.codex.toggleHint')}
            icon={Gauge}
            checked={appSettings.quota_codex_local_enabled}
            disabled={busy.settings || (codexInstalled === false && !appSettings.quota_codex_local_enabled)}
            busy={busy.settings}
            onChange={(checked) => props.onSettingChange('quota_codex_local_enabled', checked)}
          />
          <DisclosurePanel ariaLabel={t('qs.codex.boundary')} openSignal={codexSignal}>
            <p>{t('qs.codex.boundary1')}</p>
            <p>{t('qs.codex.boundary2')}</p>
          </DisclosurePanel>
        </SettingsGroup>
      </SettingsCard>

      <SettingsCard title="Claude">
        <QuotaSourceStatus
          providerId="anthropic-claude-consumer"
          name="Claude"
          view={claudeView}
          readLabel={t('qs.claude.readNow')}
          readBusyLabel={t('qs.claude.readBusy')}
          readBusy={claudeReadBusy}
          readDisabled={busy.settings}
          onRead={appSettings.quota_claude_codexbar_enabled
            ? () => { reloadClaudeSetup(); runQuotaRead('claude'); }
            : undefined}
        />
        <SettingsGroup>
          <SettingsToggleRow
            label={t('qs.claude.toggle')}
            hint={t('qs.claude.toggleHint')}
            icon={Gauge}
            checked={appSettings.quota_claude_enabled}
            disabled={busy.settings || (claudeInstalled === false && !appSettings.quota_claude_enabled)}
            busy={busy.settings}
            onChange={(checked) => props.onSettingChange('quota_claude_enabled', checked)}
          />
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
                  {claudeSetupAction === 'preview' && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {claudeSetupAction === 'preview' ? t('qs.reading') : t('qs.claude.setup')}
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
                  {claudeSetupAction === 'restore' && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {claudeSetupAction === 'restore' ? t('qs.claude.restoring') : t('qs.claude.restoreOriginal')}
                </button>
              )}
            </div>
          </SettingsRow>
          {claudeSetupError && <p className="settings-error" role="alert">{claudeSetupError}</p>}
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
              {statuslineCopyState === 'copied' ? t('qs.copied') : statuslineCopyState === 'manual' ? t('qs.copyManually') : t('qs.copyAll')}
            </button>
          </DisclosurePanel>
          <DisclosurePanel title={t('qs.advanced')} ariaLabel={t('qs.claude.advancedAria')} decorative>
            <SettingsToggleRow
              label={t('qs.claude.experimental', { cli: FALLBACK_CLI_NAME })}
              hint={t('qs.claude.experimentalHint')}
              icon={FlaskConical}
              checked={appSettings.quota_claude_codexbar_enabled}
              disabled={busy.settings || !appSettings.quota_claude_enabled}
              busy={busy.settings}
              onChange={props.onClaudeNativeQuotaChange}
            />
            {appSettings.quota_claude_codexbar_enabled && (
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
            )}
          </DisclosurePanel>
          <DisclosurePanel ariaLabel={t('qs.claude.boundary')} openSignal={claudeSignal}>
            <p>{t('qs.claude.boundary1')}</p>
            <p>{t('qs.claude.boundary2')}</p>
          </DisclosurePanel>
        </SettingsGroup>
      </SettingsCard>
      {claudePreview && (
        <ClaudeSetupPreviewDialog
          preview={claudePreview}
          busy={claudeSetupAction === 'apply'}
          onCancel={cancelClaudePreview}
          onConfirm={() => void applyClaudeSetup()}
        />
      )}

      <SettingsCard title="Antigravity">
        <QuotaSourceStatus
          providerId="google-antigravity-consumer"
          name="Antigravity"
          view={antigravityView}
          readLabel={t('qs.antigravity.readNow')}
          readBusyLabel={t('qs.antigravity.readBusy')}
          readBusy={antigravityReadBusy}
          readDisabled={busy.settings}
          onRead={appSettings.quota_antigravity_local_enabled ? () => runQuotaRead('antigravity') : undefined}
        />
        <SettingsGroup>
          <SettingsToggleRow
            label={t('qs.antigravity.toggle')}
            hint={t('qs.antigravity.toggleHint')}
            icon={Gauge}
            checked={appSettings.quota_antigravity_local_enabled}
            disabled={busy.settings || (antigravityInstalled === false && !appSettings.quota_antigravity_local_enabled)}
            busy={busy.settings}
            onChange={props.onAntigravityLocalQuotaChange}
          />
          <DisclosurePanel title={t('qs.advanced')} ariaLabel={t('qs.antigravity.advancedAria')} decorative>
            <SettingsToggleRow
              label={t('qs.antigravity.fallbackCli', { cli: FALLBACK_CLI_NAME })}
              hint={t('qs.antigravity.fallbackCliHint', { cli: FALLBACK_CLI_NAME })}
              icon={FlaskConical}
              checked={appSettings.quota_antigravity_codexbar_enabled}
              disabled={busy.settings || !appSettings.quota_antigravity_local_enabled}
              busy={busy.settings}
              onChange={(checked) => props.onSettingChange('quota_antigravity_codexbar_enabled', checked)}
            />
          </DisclosurePanel>
          <DisclosurePanel ariaLabel={t('qs.antigravity.boundary')} openSignal={antigravitySignal}>
            <p>{t('qs.antigravity.boundary1')}</p>
            <p>{t('qs.antigravity.boundary2', { cli: FALLBACK_CLI_NAME })}</p>
          </DisclosurePanel>
        </SettingsGroup>
      </SettingsCard>
      <QuotaExperimentalPlansCard
        quotaProviders={props.quotaProviders}
        now={now}
        disabled={busy.settings}
        onChanged={props.onCustomQuotaChanged}
      />
      <SettingsCard title={t('qs.company')}>
        <SettingsGroup>
          {customEndpoints.length === 0 && (
            <SettingsRow label={t('qs.custom.empty')} hint={t('qs.custom.emptyHint')}>
              <span className="settings-value">{t('qs.custom.none')}</span>
            </SettingsRow>
          )}
          {customEndpoints.map((endpoint) => {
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
                key={endpoint.id}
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
                  {toggleBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {toggleBusy ? t('qs.working') : toggleLabel}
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
                  {cloudDeleteBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {cloudDeleteBusy ? t('qs.deleting') : t('qs.cloudDelete.button')}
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
                  {deleteBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {deleteBusy ? t('qs.deleting') : t('qs.localDelete.button')}
                </button>
              </div>
              </SettingsRow>
            );
          })}
          {orphanedCustomProviders.map((provider) => {
            const cloudDeleteBusy = quotaSnapshotProviderBusy(provider.providerId);
            return (
              <SettingsRow
                key={provider.providerId}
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
                    {cloudDeleteBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                    {cloudDeleteBusy ? t('qs.deleting') : t('qs.orphan.delete')}
                  </button>
                </div>
              </SettingsRow>
            );
          })}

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
              <div className="settings-inline-actions">
                <button
                  className="secondary-inline"
                  type="submit"
                  disabled={customEndpointBusy || busy.settings || (customEndpoints.length >= 5 && !customEditingId)}
                  aria-busy={customEndpointSaveBusy || undefined}
                  aria-label={customEndpointSaveLabel}
                  title={customEndpointSaveTitle}
                >
                  {customEndpointSaveBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {customEndpointSaveBusy ? t('qs.saving') : customEditingId ? t('qs.custom.saveRefresh') : t('qs.custom.addRefresh')}
                </button>
                {customEditingId && (
                  <button className="secondary-inline" type="button" disabled={customEndpointBusy} onClick={resetCustomEditor}>
                    {t('qs.custom.cancelEdit')}
                  </button>
                )}
              </div>
            </SettingsRow>
          </form>
          {customEndpointError && <p className="settings-error" role="alert">{customEndpointError}</p>}
          <DisclosurePanel ariaLabel={t('qs.custom.boundary')} openSignal={customEndpoints.length + orphanedCustomProviders.length}>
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
              <RefreshCw className={`h-4 w-4 ${quotaSyncBusy ? 'animate-spin' : ''}`} />
              {quotaSyncButtonLabel}
            </button>
          </SettingsRow>
          <DisclosurePanel ariaLabel={t('qs.sync.boundary')} openSignal={syncSignal}>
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
                {[
                  ['openai-codex-local', 'Codex'],
                  ['anthropic-claude-consumer', 'Claude'],
                  ['google-antigravity-consumer', 'Antigravity'],
                ].map(([providerId, displayName]) => {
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
                      {cloudDeleteBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                      {cloudDeleteBusy ? t('qs.deleting') : t('qs.cloudDelete.aria', { name: displayName })}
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
                  {quotaSnapshotAllBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {quotaSnapshotAllBusy ? t('qs.deleting') : t('qs.snapshots.deleteAll')}
                </button>
              </div>
            </SettingsRow>
          </DangerZone>
        </SettingsGroup>
      </SettingsCard>
    </SettingsSection>
  );
}

export default QuotaSection;
