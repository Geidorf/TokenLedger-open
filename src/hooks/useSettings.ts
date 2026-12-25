import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { resolveWallpaperConsentSettings } from '../utils/frontendContracts';
import {
  AppSettings,
  BusyState,
  CloudStatus,
  type GeneralSettingKey,
  ShowMessage,
} from '../types';
import { localQuotaSettingsFingerprint } from '../utils/quotaProviders';
import type { RequestConfirmation } from '../utils/confirmation';
import { t } from '../i18n';
import { useBusyTask } from './useBusyTask';
import { useNativeEvents } from './useNativeEvents';
import { useSettingsEdits } from './useSettingsEdits';
import { causeText } from '../utils/errorText';
import { takeInlineSaveFeedback } from '../utils/settingsSaveFeedback';

export interface UseSettingsProps {
  showMessage: ShowMessage;
  confirm: RequestConfirmation;
  loadQuotas: () => Promise<boolean | void>;
  loadQuotaSyncStatus: () => Promise<void>;
  cloudStatus: CloudStatus;
  cloudSetup: {
    capabilityVerified: boolean;
    firstSyncCompleted: boolean;
  };
  openSettings: (anchor: string) => void;
  setBusy: Dispatch<SetStateAction<BusyState>>;
}

export function useSettings({
  showMessage,
  confirm,
  loadQuotas,
  loadQuotaSyncStatus,
  cloudStatus,
  cloudSetup,
  openSettings,
  setBusy,
}: UseSettingsProps) {
  const [wallpaperError, setWallpaperError] = useState('');
  const runBusy = useBusyTask({ showMessage, confirm, setBusy });

  const {
    appSettings,
    loadSettings,
    saveSettings,
    saveSettingsLater,
    flushSettings,
    writeSettings,
    noteSavedFields,
  } = useSettingsEdits({
    showMessage,
    onSavingChange: (saving) => setBusy((p) => ({ ...p, settings: saving })),
    onSaved: async (result, before) => {
      setWallpaperError(result.wallpaperWarning || '');
      // 设置行自己会在名字后面说「已保存」；这里只留需要多说一句的情况（壁纸没应用上、额度清理还在排队）。
      const inlineFeedback = takeInlineSaveFeedback();
      const type = result.wallpaperWarning ? 'warning' : result.quotaCleanupPending ? 'info' : 'success';
      if (type !== 'success' || !inlineFeedback) showMessage(type, result.wallpaperWarning || result.message);
      if (localQuotaSettingsFingerprint(result.settings) !== localQuotaSettingsFingerprint(before)) {
        await loadQuotas();
        await loadQuotaSyncStatus();
      }
    },
  });

  // 托盘菜单勾选“桌面小组件”、关闭小组件窗口等原生入口改了设置后，
  // 设置页的开关要跟着刷新，不能停在旧值（T10.110）。
  useNativeEvents(() => listen('settings-updated', () => void loadSettings(true)), [loadSettings]);

  const autostartMutationRef = useRef(false);
  const setAutostartEnabled = useCallback(async (enabled: boolean): Promise<boolean> => {
    if (autostartMutationRef.current) return false;
    autostartMutationRef.current = true;
    try {
      await writeSettings(
        { autostart_enabled: enabled },
        () => invoke<AppSettings>('set_autostart_enabled', { enabled }),
      );
      showMessage('success', enabled ? t('settingsHook.autostart.on') : t('settingsHook.autostart.off'));
      return true;
    } catch (err) {
      showMessage('error', t('settingsHook.autostart.failed', { error: causeText(err) }));
      await loadSettings(true);
      return false;
    } finally {
      autostartMutationRef.current = false;
    }
  }, [loadSettings, showMessage, writeSettings]);

  const updateSetting = useCallback(<K extends GeneralSettingKey | 'autostart_enabled'>(key: K, value: AppSettings[K]) => {
    if (key === 'autostart_enabled') {
      return setAutostartEnabled(value as boolean);
    }
    if (
      key === 'wallpaper_use_cloud'
      && value === true
      && !(cloudStatus.authenticated && cloudSetup.capabilityVerified && cloudSetup.firstSyncCompleted)
    ) {
      showMessage('warning', t('settingsHook.sync.notReady'));
      return false;
    }
    return saveSettings({ [key]: value });
  }, [cloudSetup.capabilityVerified, cloudSetup.firstSyncCompleted, cloudStatus.authenticated, saveSettings, setAutostartEnabled, showMessage]);

  const updateSettingDebounced = useCallback(<K extends GeneralSettingKey>(key: K, value: AppSettings[K]) => {
    saveSettingsLater({ [key]: value });
  }, [saveSettingsLater]);

  const refreshWallpaper = useCallback(async () => {
    await runBusy({
      busy: 'wallpaper',
      failure: (error) => {
        const message = t('settingsHook.wallpaper.applyFailed', { error: causeText(error) });
        setWallpaperError(message);
        return message;
      },
      run: async () => {
        const result = await invoke<{ desktop: boolean; message: string }>('update_wallpaper', { target: 'desktop' });
        if (!result.desktop) throw new Error(t('settingsHook.wallpaper.notApplied'));
        setWallpaperError('');
        showMessage('success', result.message);
      },
    });
  }, [runBusy, showMessage]);

  const cleanupWallpaper = useCallback(async () => {
    await runBusy({
      busy: 'settings',
      confirm: {
        title: t('settingsHook.wallpaper.cleanupTitle'),
        description: t('settingsHook.wallpaper.cleanupDescription'),
        confirmLabel: t('settingsHook.wallpaper.cleanupConfirm'),
        tone: 'danger',
      },
      cancelled: t('settingsHook.wallpaper.cleanupCancelled'),
      failure: (error) => t('settingsHook.wallpaper.cleanupFailed', { error: causeText(error) }),
      run: async () => {
        const result = await invoke<{ message: string }>('cleanup_wallpaper');
        showMessage('success', result.message);
        await loadSettings();
      },
    });
  }, [loadSettings, runBusy, showMessage]);

  const resolveWallpaperConsent = useCallback(async (restoreHistoricalChoices: boolean) => {
    const cloudWallpaperReady = cloudStatus.authenticated
      && cloudSetup.capabilityVerified
      && cloudSetup.firstSyncCompleted;
    const resolution = resolveWallpaperConsentSettings(
      appSettings,
      restoreHistoricalChoices,
      cloudWallpaperReady,
    );
    if (resolution.kind === 'blocked') {
      openSettings('settings-cloud');
      showMessage('warning', resolution.message);
      return;
    }
    const { settings: decided } = resolution;
    const saved = await saveSettings({
      wallpaper_consent_version: decided.wallpaper_consent_version,
      wallpaper_desktop_enabled: decided.wallpaper_desktop_enabled,
      wallpaper_lockscreen_enabled: decided.wallpaper_lockscreen_enabled,
      wallpaper_dynamic_bg_enabled: decided.wallpaper_dynamic_bg_enabled,
      wallpaper_use_cloud: decided.wallpaper_use_cloud,
    });
    if (saved) {
      showMessage(
        'success',
        restoreHistoricalChoices ? t('settingsHook.wallpaper.consentRestored') : t('settingsHook.wallpaper.consentAllOff'),
      );
    }
  }, [appSettings, cloudSetup.capabilityVerified, cloudSetup.firstSyncCompleted, cloudStatus.authenticated, saveSettings, openSettings, showMessage]);

  return {
    appSettings,
    loadSettings,
    saveSettings,
    noteSavedFields,
    updateSetting,
    updateSettingDebounced,
    flushSettings,
    wallpaperError,
    refreshWallpaper,
    cleanupWallpaper,
    resolveWallpaperConsent,
  };
}
