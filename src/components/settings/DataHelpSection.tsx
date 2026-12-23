import { useState } from 'react';
import { Cloud, Database, Download, HardDrive, RefreshCw, RotateCcw, Share2, Sparkles, Timer, Trash2 } from 'lucide-react';
import { requestOpenOnboarding } from '../../features/onboarding/onboardingState';
import type { AppSettings, BusyState, DbInfo, SettingChange } from '../../types';
import { formatNum } from '../../utils/format';
import {
  DangerZone,
  DisclosurePanel,
  InfoStatRow,
  SettingsActionRow,
  SettingsCard,
  SettingsGroup,
  SettingsSection,
} from './SettingsPrimitives';
import { ProjectDimensionCard } from './ProjectDimensionCard';
import { ExternalLedgerImportCard } from './ExternalLedgerImportCard';
import { LocalBackupCard } from './LocalBackupCard';
import { DatabaseHealthCard } from './DatabaseHealthCard';
import { PeerSharedUsageCard } from './PeerSharedUsageCard';
import { PeerSyncCard } from './PeerSyncCard';
import { DayRolloverCard, type DayRolloverCardProps } from './DayRolloverCard';
import { LanguageCard } from './LanguageCard';
import { UsageDimensionsCard } from './UsageDimensionsCard';
import { t, useT } from '../../i18n';

export interface DataHelpSectionProps {
  /** 设置分区是否当前可见；隐藏时清理敏感表单草稿。 */
  isActive?: boolean;
  dbInfo: DbInfo | null;
  dbInfoError: string;
  cloudSetup: {
    configured: boolean;
    authenticated: boolean;
    capabilityVerified: boolean;
    firstSyncCompleted: boolean;
  };
  cleanupDate: string;
  busy: BusyState;
  onExport: () => void | Promise<void>;
  onOpenShareCard?: () => void;
  onRefreshDb: () => void | Promise<void>;
  onCleanupDateChange: (date: string) => void;
  onCleanup: () => void | Promise<void>;
  onReclaimSpace?: () => void | Promise<void>;
  onResetSync: () => void | Promise<void>;
  onOpenCloudSection: () => void;
  /** 每天的起始时刻；不传则不渲染那张卡。 */
  dayRollover?: DayRolloverCardProps;
  appSettings?: AppSettings;
  onSettingChange?: SettingChange;
}

export interface DataSyncGuidance {
  tone: 'attention' | 'ready';
  title: string;
  message: string;
  actionLabel: string;
}

type DataAction = 'export' | 'reset' | 'refresh' | 'cleanup' | 'reclaim';

function prettyBytes(bytes?: number) {
  if (!bytes) return '—';
  return `${(bytes / 1_048_576).toFixed(2)} MB`;
}

/** 清理/去重后 SQLite 只把页挂到空闲链表，文件不会自己变小；这里把它翻译成用户能决策的数字。 */
export function reclaimableSummary(dbInfo: DbInfo | null): { value: string; hint: string } {
  if (!dbInfo || typeof dbInfo.reclaimableBytes !== 'number') {
    return { value: '—', hint: t('dataHelp.reclaim.refreshHint') };
  }
  if (dbInfo.reclaimableBytes < 1_048_576) {
    return { value: t('dataHelp.reclaim.nothing'), hint: t('dataHelp.reclaim.none') };
  }
  const ratio = dbInfo.sizeBytes ? Math.round((dbInfo.reclaimableBytes / dbInfo.sizeBytes) * 100) : 0;
  return { value: prettyBytes(dbInfo.reclaimableBytes), hint: t('dataHelp.reclaim.hint', { ratio }) };
}

export function getDataSyncGuidance(
  cloudSetup: DataHelpSectionProps['cloudSetup'],
  unsyncedRecords: number,
): DataSyncGuidance | null {
  if (unsyncedRecords <= 0) return null;
  const countLabel = formatNum(unsyncedRecords);
  if (!cloudSetup.configured) {
    return {
      tone: 'attention',
      title: t('dataHelp.sync.unavailable'),
      message: t('dataHelp.sync.needsCloudConfig', { count: countLabel }),
      actionLabel: t('dataHelp.sync.goCloudConfig'),
    };
  }
  if (!cloudSetup.authenticated) {
    return {
      tone: 'attention',
      title: t('dataHelp.sync.unavailable'),
      message: t('dataHelp.sync.needsSignIn', { count: countLabel }),
      actionLabel: t('dataHelp.sync.goSignIn'),
    };
  }
  if (!cloudSetup.capabilityVerified) {
    return {
      tone: 'attention',
      title: t('dataHelp.sync.unavailable'),
      message: t('dataHelp.sync.needsVerify', { count: countLabel }),
      actionLabel: t('dataHelp.sync.goVerify'),
    };
  }
  if (!cloudSetup.firstSyncCompleted) {
    return {
      tone: 'attention',
      title: t('dataHelp.sync.unavailable'),
      message: t('dataHelp.sync.needsFirstSync', { count: countLabel }),
      actionLabel: t('dataHelp.sync.goFirstSync'),
    };
  }
  return {
    tone: 'ready',
    title: t('dataHelp.sync.readyTitle'),
    message: t('dataHelp.sync.readyMessage', { count: countLabel }),
    actionLabel: t('dataHelp.sync.goSync'),
  };
}

export function DataHelpSection(props: DataHelpSectionProps) {
  const t = useT();
  const { dbInfo, busy } = props;
  const hasDbInfoSnapshot = dbInfo !== null;
  const syncGuidance = getDataSyncGuidance(props.cloudSetup, dbInfo?.unsyncedRecords ?? 0);
  const reclaimable = reclaimableSummary(dbInfo);
  const onReclaimSpace = props.onReclaimSpace;
  const [activeAction, setActiveAction] = useState<DataAction | null>(null);

  const runDataAction = async (action: DataAction, callback: () => void | Promise<void>) => {
    if (activeAction !== null || busy.db) return;
    setActiveAction(action);
    try {
      await callback();
    } finally {
      setActiveAction(null);
    }
  };

  const actionBusy = (action: DataAction) => activeAction === action;
  const actionLocked = busy.db || activeAction !== null;
  const reclaimDisabledReason = !dbInfo || typeof dbInfo.reclaimableBytes !== 'number'
    ? t('dataHelp.reclaim.disabledUnknown')
    : dbInfo.reclaimableBytes < 1_048_576
      ? t('dataHelp.reclaim.disabledNone')
      : null;
  const resetSyncDisabledReason = dbInfo !== null && dbInfo.totalRecords <= 0
    ? t('dataHelp.resetSync.disabledEmpty')
    : null;
  const cleanupDisabledReason = !props.cleanupDate
    ? t('dataHelp.cleanup.disabledNoDate')
    : null;
  const maintenanceHintReasons = [
    resetSyncDisabledReason,
    onReclaimSpace ? reclaimDisabledReason : null,
  ].filter((reason): reason is string => Boolean(reason));
  const reclaimReasonId = onReclaimSpace && reclaimDisabledReason ? 'data-help-reclaim-reason' : undefined;
  const resetSyncReasonId = resetSyncDisabledReason ? 'data-help-reset-sync-reason' : undefined;
  const cleanupReasonId = cleanupDisabledReason ? 'data-help-cleanup-reason' : undefined;
  return (
    <SettingsSection id="data" title={t('dataHelp.section.title')}>
      <SettingsCard title={t('dataHelp.dbCard.title')}>
        {props.dbInfoError && (
          <div className="settings-data-error" role="alert">
            <span>{props.dbInfoError}</span>
            {hasDbInfoSnapshot && (
              <span className="settings-data-error-detail">{t('dataHelp.dbCard.staleHint')}</span>
            )}
          </div>
        )}
        <div className="settings-info-grid">
          <InfoStatRow label={t('dataHelp.db.total')} value={dbInfo ? formatNum(dbInfo.totalRecords) : '—'} icon={Database} />
          <InfoStatRow label={t('dataHelp.db.unsynced')} value={dbInfo ? formatNum(dbInfo.unsyncedRecords) : '—'} icon={Cloud} />
          <InfoStatRow label={t('dataHelp.db.size')} value={prettyBytes(dbInfo?.sizeBytes)} icon={Database} />
          <InfoStatRow label={t('dataHelp.db.reclaimable')} value={reclaimable.value} hint={reclaimable.hint} icon={HardDrive} />
          <InfoStatRow
            label={t('dataHelp.db.span')}
            value={dbInfo ? `${(dbInfo.earliest || '—').slice(0, 10)} ~ ${(dbInfo.latest || '—').slice(0, 10)}` : '—'}
            hint={t('dataHelp.db.spanHint')}
            icon={Timer}
          />
        </div>
        {syncGuidance && (
          <div className={`settings-sync-gate settings-sync-gate-${syncGuidance.tone}`}>
            <div className="settings-sync-gate-copy" role="status" aria-live="polite">
              <strong>{syncGuidance.title}</strong>
              <span>{syncGuidance.message}</span>
            </div>
            <button className="secondary-inline" type="button" onClick={props.onOpenCloudSection}>
              {syncGuidance.actionLabel}
            </button>
          </div>
        )}
      </SettingsCard>

      {props.dayRollover && <DayRolloverCard {...props.dayRollover} />}

      <LanguageCard />

      <SettingsCard title={t('onboarding.settings.title')}>
        <SettingsGroup>
          <p className="settings-project-note">{t('onboarding.settings.note')}</p>
          <SettingsActionRow>
            <button className="secondary-inline" type="button" onClick={requestOpenOnboarding}>
              <Sparkles className="h-4 w-4" />
              {t('onboarding.settings.open')}
            </button>
          </SettingsActionRow>
        </SettingsGroup>
      </SettingsCard>

      <ProjectDimensionCard />

      <LocalBackupCard isActive={props.isActive} />

      <DatabaseHealthCard />

      <ExternalLedgerImportCard />

      <PeerSyncCard isActive={props.isActive} />

      <PeerSharedUsageCard />

      {props.appSettings && props.onSettingChange && (
        <UsageDimensionsCard appSettings={props.appSettings} busy={busy} onSettingChange={props.onSettingChange} />
      )}

      <SettingsCard title={t('dataHelp.exportCard.title')}>
        <SettingsGroup>
          <SettingsActionRow busy={busy.db || activeAction !== null}>
            {props.onOpenShareCard && (
              <button className="primary-inline" type="button" onClick={props.onOpenShareCard} disabled={actionLocked}>
                <Share2 className="h-4 w-4" />
                {t('dataHelp.export.shareCard')}
              </button>
            )}
            <button
              className="secondary-inline"
              type="button"
              onClick={() => void runDataAction('export', props.onExport)}
              disabled={actionLocked}
              aria-busy={actionBusy('export') || undefined}
              aria-label={activeAction === 'export' ? t('dataHelp.export.csvBusy') : t('dataHelp.export.csv')}
              title={activeAction === 'export' ? t('dataHelp.export.csvBusy') : t('dataHelp.export.csv')}
            >
              {activeAction === 'export' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {activeAction === 'export' ? t('dataHelp.export.csvBusyShort') : t('dataHelp.export.csv')}
            </button>
          </SettingsActionRow>
          {props.onOpenShareCard && (
            <p className="settings-action-hint">{t('dataHelp.export.htmlHint')}</p>
          )}
        </SettingsGroup>
      </SettingsCard>

      <SettingsCard title={t('dataHelp.maintCard.title')}>
        <SettingsGroup>
          <SettingsActionRow busy={actionLocked}>
            <button
              className="secondary-inline"
              type="button"
              onClick={() => void runDataAction('refresh', props.onRefreshDb)}
              disabled={actionLocked}
              aria-busy={actionBusy('refresh') || undefined}
              aria-label={activeAction === 'refresh' ? t('dataHelp.refresh.busy') : t('dataHelp.refresh.label')}
              title={activeAction === 'refresh' ? t('dataHelp.refresh.busy') : t('dataHelp.refresh.title')}
            >
              <RefreshCw className={`h-4 w-4 ${activeAction === 'refresh' ? 'animate-spin' : ''}`} />
              {activeAction === 'refresh' ? t('dataHelp.refresh.busyShort') : t('dataHelp.refresh.label')}
            </button>
            <button
              className="secondary-inline"
              type="button"
              onClick={() => void runDataAction('reset', props.onResetSync)}
              disabled={actionLocked || resetSyncDisabledReason !== null}
              aria-busy={actionBusy('reset') || undefined}
              aria-describedby={resetSyncReasonId}
              aria-label={activeAction === 'reset' ? t('dataHelp.resetSync.busy') : t('dataHelp.resetSync.label')}
              title={activeAction === 'reset' ? t('dataHelp.resetSync.busy') : (resetSyncDisabledReason ?? t('dataHelp.resetSync.title'))}
            >
              {activeAction === 'reset' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              {activeAction === 'reset' ? t('dataHelp.resetSync.busyShort') : t('dataHelp.resetSync.label')}
            </button>
            {onReclaimSpace && (
              <button
                className="secondary-inline"
                type="button"
                onClick={() => void runDataAction('reclaim', onReclaimSpace)}
                disabled={actionLocked || reclaimDisabledReason !== null}
                aria-busy={actionBusy('reclaim') || undefined}
                aria-describedby={reclaimReasonId}
                aria-label={activeAction === 'reclaim' ? t('dataHelp.reclaim.busy') : t('dataHelp.reclaim.label')}
                title={activeAction === 'reclaim' ? t('dataHelp.reclaim.titleBusy') : (reclaimDisabledReason ?? t('dataHelp.reclaim.title'))}
              >
                {activeAction === 'reclaim' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <HardDrive className="h-4 w-4" />}
                {activeAction === 'reclaim' ? t('dataHelp.reclaim.busyShort') : t('dataHelp.reclaim.label')}
              </button>
            )}
          </SettingsActionRow>
          {maintenanceHintReasons.length > 0 && (
            <div className="settings-action-hint">
              {resetSyncDisabledReason && <span id={resetSyncReasonId}>{resetSyncDisabledReason}</span>}
              {resetSyncDisabledReason && onReclaimSpace && reclaimDisabledReason && ' · '}
              {onReclaimSpace && reclaimDisabledReason && <span id={reclaimReasonId}>{reclaimDisabledReason}</span>}
            </div>
          )}
          <p className="settings-action-hint">{t('dataHelp.maint.hint')}</p>
        </SettingsGroup>
      </SettingsCard>

      <SettingsCard title={t('dataHelp.cleanupCard.title')}>
        <SettingsGroup>
          <DangerZone>
            <SettingsActionRow busy={busy.db || activeAction !== null}>
              <input
                className="settings-input settings-date-input"
                type="date"
                value={props.cleanupDate}
                aria-label={t('dataHelp.cleanup.dateAria')}
                onChange={(event) => props.onCleanupDateChange(event.target.value)}
                disabled={busy.db}
              />
              <button
                className="danger-inline"
                type="button"
                onClick={() => void runDataAction('cleanup', props.onCleanup)}
                disabled={actionLocked || !props.cleanupDate}
                aria-busy={actionBusy('cleanup') || undefined}
                aria-describedby={cleanupReasonId}
                aria-label={activeAction === 'cleanup' ? t('dataHelp.cleanup.busy') : t('dataHelp.cleanup.label')}
                title={activeAction === 'cleanup' ? t('dataHelp.cleanup.busy') : (cleanupDisabledReason ?? t('dataHelp.cleanup.label'))}
              >
                {activeAction === 'cleanup' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                {activeAction === 'cleanup' ? t('dataHelp.cleanup.busyShort') : t('dataHelp.cleanup.label')}
              </button>
            </SettingsActionRow>
            {cleanupDisabledReason && (
              <p className="settings-action-hint" id={cleanupReasonId}>{cleanupDisabledReason}</p>
            )}
            <p className="settings-action-hint">{t('dataHelp.cleanup.hint')}</p>
          </DangerZone>
        </SettingsGroup>
      </SettingsCard>

      <SettingsCard title={t('dataHelp.aboutCard.title')}>
        <SettingsGroup>
          <DisclosurePanel title={t('dataHelp.about.panel')}>
            <p className="settings-text">
              {t('dataHelp.about.before')}<code>Effective Tokens = Input + Output</code>{t('dataHelp.about.after')}
            </p>
          </DisclosurePanel>
        </SettingsGroup>
      </SettingsCard>
    </SettingsSection>
  );
}
