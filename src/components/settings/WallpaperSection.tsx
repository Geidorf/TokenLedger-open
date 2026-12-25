import { useState } from 'react';
import { WallpaperPreview } from './WallpaperPreview';
import '../../styles/wallpaper-settings.css';
import { Cloud, Image as ImageIcon, Monitor, ShieldAlert, Timer, Trash2 } from 'lucide-react';
import type { AppSettings, BusyState, GeneralSettingKey, SettingChange } from '../../types';
import {
  SettingsActionRow,
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
  useSettingAutoSave,
} from './SettingsPrimitives';
import { t, useLang } from '../../i18n';
import { deviceOptionLabel, useLocalDeviceId } from '../../hooks/useLocalDeviceId';
import { ActionLabel } from '../ActionLabel';
import { Disclosure, DisclosureNote } from '../Disclosure';
import { IntervalSelect } from './IntervalSelect';
import { Select } from '../Select';

/** 壁纸刷新间隔的档位（分钟）。桌面默认 1 分钟、锁屏默认 5 分钟；后端下限仍是 15 秒与 30 秒。 */
const WALLPAPER_INTERVAL_MINUTES = [1, 5, 15, 30, 60] as const;

export interface WallpaperSectionProps {
  appSettings: AppSettings;
  busy: BusyState;
  deviceList: string[];
  showDynamicBackgroundControls: boolean;
  showLockscreenControls: boolean;
  cloudWallpaperReady: boolean;
  cloudWallpaperHint: string;
  onSettingChange: SettingChange;
  onSettingChangeDebounced: SettingChange<GeneralSettingKey>;
  onFlushSettingChange: () => void;
  onConsentDecision: (restoreHistoricalChoices: boolean) => void | Promise<void>;
  onCleanupWallpaper: () => void | Promise<void>;
  onRefreshWallpaper?: () => void | Promise<void>;
  onOpenCloudSection?: () => void;
  wallpaperError?: string;
}

export function WallpaperSection(props: WallpaperSectionProps) {
  useLang();
  const localDeviceId = useLocalDeviceId();
  const { appSettings, busy } = props;
  const [activeAction, setActiveAction] = useState<'restore-consent' | 'disable-consent' | 'cleanup' | null>(null);
  const [pendingAction, setPendingAction] = useState<'cleanup' | null>(null);
  const consentRequired = appSettings.wallpaper_consent_version < 1;
  const deviceFilter =
    appSettings.wallpaper_device_filter === 'all_cloud' || props.deviceList.includes(appSettings.wallpaper_device_filter)
      ? appSettings.wallpaper_device_filter
      : 'all_cloud';

  const runAction = async (
    action: 'restore-consent' | 'disable-consent' | 'cleanup',
    callback: () => void | Promise<void>,
  ) => {
    if (activeAction !== null || busy.settings) return;
    if (action === 'cleanup') setPendingAction(action);
    else setActiveAction(action);
    try {
      await callback();
    } finally {
      if (action === 'cleanup') setPendingAction(null);
      else setActiveAction(null);
    }
  };

  const save = useSettingAutoSave<GeneralSettingKey>(props.onSettingChange);
  const restoreConsentBusy = activeAction === 'restore-consent';
  const disableConsentBusy = activeAction === 'disable-consent';
  const cleanupPending = pendingAction === 'cleanup' && !busy.settings;
  const cleanupBusy = pendingAction === 'cleanup' && busy.settings;
  const desktopEnabled = appSettings.wallpaper_desktop_enabled && !consentRequired;
  const dynamic = props.showDynamicBackgroundControls && appSettings.wallpaper_dynamic_bg_enabled;
  const cloudUnavailable = appSettings.wallpaper_use_cloud && !props.cloudWallpaperReady;
  const actionLocked = busy.wallpaper || busy.settings || activeAction !== null || pendingAction !== null;

  return (
    <SettingsSection id="wallpaper" title={t('wall.title')}>
      <Disclosure open={consentRequired}>
        <div className="wallpaper-consent" role="alert" aria-busy={activeAction !== null || undefined}>
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          <div>
            <strong>{t('wall.consent.title')}</strong>
            <p>{t('wall.consent.body')}</p>
          </div>
          <div className="wallpaper-consent-actions">
            <button
              className="primary-inline"
              type="button"
              disabled={actionLocked}
              aria-busy={restoreConsentBusy || undefined}
              aria-label={restoreConsentBusy ? t('wall.consent.restoringAria') : t('wall.consent.restore')}
              title={restoreConsentBusy ? t('wall.consent.restoringAria') : t('wall.consent.restore')}
              onClick={() => void runAction('restore-consent', () => props.onConsentDecision(true))}
            >
              <ActionLabel now={restoreConsentBusy && { text: t('wall.consent.confirming') }}>{t('wall.consent.restore')}</ActionLabel>
            </button>
            <button
              className="secondary-inline"
              type="button"
              disabled={actionLocked}
              aria-busy={disableConsentBusy || undefined}
              aria-label={disableConsentBusy ? t('wall.consent.disablingAria') : t('wall.consent.disable')}
              title={disableConsentBusy ? t('wall.consent.disablingAria') : t('wall.consent.disable')}
              onClick={() => void runAction('disable-consent', () => props.onConsentDecision(false))}
            >
              <ActionLabel now={disableConsentBusy && { text: t('wall.consent.disabling') }}>{t('wall.consent.disable')}</ActionLabel>
            </button>
          </div>
        </div>
      </Disclosure>
      <div className="wallpaper-status" role="status" aria-live="polite">
        <div>
          <span className="wallpaper-status-eyebrow">{t('wall.status.eyebrow')}</span>
          <h3>{t(consentRequired ? 'wall.status.consent' : props.wallpaperError ? 'wall.status.failed' : !desktopEnabled ? 'wall.status.paused' : cloudUnavailable ? 'wall.status.cloudPending' : dynamic ? 'wall.status.onDynamic' : 'wall.status.onStatic')}</h3>
          <p>{!desktopEnabled
            ? t(dynamic ? 'wall.status.offDynamic' : 'wall.status.offStatic')
            : t(dynamic ? 'wall.status.dynamicNote' : 'wall.status.staticNote')}</p>
        </div>
        <span className="wallpaper-state-badge">
          <ActionLabel now={busy.settings && { text: t('wall.saving') }}>{t('wall.localPref')}</ActionLabel>
        </span>
      </div>
      <DisclosureNote className="wallpaper-error" role="alert">{props.wallpaperError && t(desktopEnabled ? 'wall.error.retry' : 'wall.error.reopen', { error: props.wallpaperError })}</DisclosureNote>
      <SettingsCard title={t('wall.desktop.card')}>
        <SettingsGroup>
          <SettingsToggleRow
            label={t('wall.desktop.enable')}
            hint={t('wall.desktop.enableHint')}
            icon={ImageIcon}
            checked={appSettings.wallpaper_desktop_enabled}
            disabled={actionLocked || consentRequired}
            busy={busy.settings}
            onChange={(checked) => props.onSettingChange('wallpaper_desktop_enabled', checked)}
          />
          {props.showDynamicBackgroundControls && (
            <fieldset className="wallpaper-mode-options tl-held" data-held={actionLocked || consentRequired || undefined} disabled={actionLocked || consentRequired}>
              <legend>{t('wall.style')}</legend>
              <label>
                <input type="radio" name="wallpaper-mode" value="dynamic" checked={dynamic}
                  onChange={() => props.onSettingChange('wallpaper_dynamic_bg_enabled', true)} />
                <span><strong>{t('wall.style.dynamic')}</strong><small>{t('wall.style.dynamicHint')}</small></span>
              </label>
              <label>
                <input type="radio" name="wallpaper-mode" value="static" checked={!dynamic}
                  onChange={() => props.onSettingChange('wallpaper_dynamic_bg_enabled', false)} />
                <span><strong>{t('wall.style.static')}</strong><small>{t('wall.style.staticHint')}</small></span>
              </label>
            </fieldset>
          )}
          <Disclosure open={!dynamic} className="settings-fold"><SettingsRow label={t('wall.interval')} hint={t('wall.interval.hint')} icon={Timer} saveFeedback={save.feedbackFor('desktop_interval_secs')}>
            <IntervalSelect
              seconds={appSettings.desktop_interval_secs}
              presetMinutes={WALLPAPER_INTERVAL_MINUTES}
              aria-label={t('wall.interval.aria')}
              disabled={actionLocked || !desktopEnabled}
              onChange={(seconds) => save.change('desktop_interval_secs', seconds)}
            />
          </SettingsRow></Disclosure>
          <DisclosureNote className="wallpaper-note">{dynamic && t('wall.dynamic.note')}</DisclosureNote>
          <WallpaperPreview dynamic={dynamic}
            refreshKey={`${appSettings.wallpaper_use_cloud}|${appSettings.wallpaper_device_filter}`} />
          <div className="wallpaper-actions">
            {props.onRefreshWallpaper && <button className="primary-inline" type="button"
              disabled={actionLocked || !desktopEnabled || cloudUnavailable}
              onClick={() => void props.onRefreshWallpaper?.()}>
              <ActionLabel now={busy.wallpaper && { text: t('wall.applying') }}>{t('wall.apply')}</ActionLabel>
            </button>}
          </div>
        </SettingsGroup>
      </SettingsCard>

      {props.showLockscreenControls && (
        <SettingsCard title={t('wall.lock.card')}>
          <SettingsGroup>
            <SettingsToggleRow
              label={t('wall.lock.enable')}
              icon={Monitor}
              checked={appSettings.wallpaper_lockscreen_enabled}
              disabled={busy.settings || consentRequired}
              busy={busy.settings}
              onChange={(checked) => props.onSettingChange('wallpaper_lockscreen_enabled', checked)}
            />
            <SettingsRow label={t('wall.lock.interval')} icon={Timer} saveFeedback={save.feedbackFor('lockscreen_interval_secs')}>
              <IntervalSelect
                seconds={appSettings.lockscreen_interval_secs}
                presetMinutes={WALLPAPER_INTERVAL_MINUTES}
                aria-label={t('wall.lock.intervalAria')}
                disabled={busy.settings || consentRequired}
                onChange={(seconds) => save.change('lockscreen_interval_secs', seconds)}
              />
            </SettingsRow>
          </SettingsGroup>
        </SettingsCard>
      )}

      <SettingsCard title={t('wall.source.card')}>
        <SettingsGroup>
          <SettingsRow label={t('wall.source')} hint={t('wall.source.hint')} icon={Cloud} saveFeedback={save.feedbackFor('wallpaper_use_cloud')}>
            <Select className="settings-select" aria-label={t('wall.source')} value={appSettings.wallpaper_use_cloud ? 'cloud' : 'local'}
              disabled={actionLocked || consentRequired}
              onChange={(event) => save.change('wallpaper_use_cloud', event.target.value === 'cloud')}>
              <option value="local">{t('wall.source.local')}</option>
              <option value="cloud" disabled={!props.cloudWallpaperReady}>{t(props.cloudWallpaperReady ? 'wall.source.cloud' : 'wall.source.cloudPending')}</option>
            </Select>
          </SettingsRow>
          {!props.cloudWallpaperReady && <div className="wallpaper-note">
            <p>{t(cloudUnavailable ? 'wall.source.stillCloud' : 'wall.source.useLocal', { hint: props.cloudWallpaperHint })}</p>
            {props.onOpenCloudSection && <button className="secondary-inline" type="button" onClick={props.onOpenCloudSection}>{t('wall.source.openCloud')}</button>}
          </div>}
          <Disclosure open={appSettings.wallpaper_use_cloud} className="settings-fold">
            <SettingsRow label={t('wall.devices')} icon={Monitor} saveFeedback={save.feedbackFor('wallpaper_device_filter')}>
              <Select
                className="settings-select"
                value={deviceFilter}
                aria-label={t('wall.devices')}
                onChange={(event) => save.change('wallpaper_device_filter', event.target.value)}
                disabled={busy.settings || consentRequired}
              >
                <option value="all_cloud">{t('wall.devices.all')}</option>
                {props.deviceList.map((machine) => (
                  <option key={machine} value={machine}>
                    {deviceOptionLabel(machine, localDeviceId)}
                  </option>
                ))}
              </Select>
            </SettingsRow>
          </Disclosure>
        </SettingsGroup>
      </SettingsCard>

      <SettingsCard title={t('wall.maintenance')}>
        <SettingsGroup>
          <div className="wallpaper-history-cleanup"><p className="wallpaper-note">{t('wall.cleanup.note')}</p>
            <SettingsActionRow busy={actionLocked}>
              <button
                className="secondary-inline"
                type="button"
                onClick={() => void runAction('cleanup', props.onCleanupWallpaper)}
                disabled={actionLocked}
                aria-busy={cleanupBusy || undefined}
                aria-label={cleanupPending ? t('wall.cleanup.pending') : cleanupBusy ? t('wall.cleanup.busyAria') : t('wall.cleanup')}
                title={cleanupPending ? t('wall.cleanup.pending') : cleanupBusy ? t('wall.cleanup.busyAria') : t('wall.cleanup')}
              >
                <ActionLabel
                  icon={Trash2}
                  now={cleanupPending ? { text: t('wall.cleanup.pendingShort'), icon: Trash2 } : cleanupBusy && { text: t('wall.cleanup.busy') }}
                >
                  {t('wall.cleanup')}
                </ActionLabel>
              </button>
            </SettingsActionRow>
          </div>
        </SettingsGroup>
      </SettingsCard>
    </SettingsSection>
  );
}
