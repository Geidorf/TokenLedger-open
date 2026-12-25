import { BellRing, ExternalLink, RefreshCw } from 'lucide-react';
import { useUpdateCheck } from '../../hooks/useUpdateCheck';
import { t } from '../../i18n';
import type { UpdateCheckStatus } from '../../types/updateCheck';
import { formatLocalDateTime } from '../../utils/format';
import { hasUpdate } from '../../utils/updateCheck';
import { SettingsRow, SettingsToggleRow } from './SettingsPrimitives';
import '../../styles/updateNotice.css';

/** 当前版本、查到的最新版本、上次什么时候查的，写成一句话。 */
function describeUpdateCheck(status: UpdateCheckStatus): string {
  const current = t('updateCheck.current', { version: status.currentVersion });
  if (!status.enabled) return `${current} · ${t('updateCheck.off')}`;
  if (!status.lastCheckedAt) return `${current} · ${t('updateCheck.pending')}`;
  // 试过但从没读到发布列表（超时、被限流）：不能说「没有更新的版本」。
  if (!status.lastSucceededAt) return `${current} · ${t('updateCheck.unknown')}`;
  const when = formatLocalDateTime(status.lastSucceededAt);
  if (hasUpdate(status)) {
    const key = status.latestIsPrerelease ? 'updateCheck.newPrerelease' : 'updateCheck.newStable';
    return `${current} · ${t(key, { version: status.latestVersion })} · ${t('updateCheck.checkedAt', { when })}`;
  }
  return `${current} · ${t('updateCheck.upToDate')} · ${t('updateCheck.checkedAt', { when })}`;
}

/**
 * 设置里的「版本与更新」：当前版本与查到的最新版本、「检查新版本」开关（关掉后不发请求）、
 * 立即检查、去发布页，以及收回「这个版本不再提醒」。读不到状态时整块不显示。
 */
export function UpdateCheckRow() {
  const { status, dismissedVersion, checking, saving, setEnabled, checkNow, restore, openReleasePage } = useUpdateCheck();
  if (!status) return null;
  const available = hasUpdate(status);
  const dismissed = available && dismissedVersion === status.latestVersion;
  return (
    <>
      {/* 有新版本时按钮有两三枚，挤在右侧会折成两行；这时按钮另起一行排开。 */}
      <SettingsRow label={t('updateCheck.versionLabel')} hint={describeUpdateCheck(status)} icon={BellRing} wideControl={available}>
        <div className="update-check-actions">
          {available && (
            <a
              className="secondary-inline"
              href={status.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                event.preventDefault();
                void openReleasePage();
              }}
            >
              <ExternalLink className="h-4 w-4" />
              {t('updateCheck.openReleasePage')}
            </a>
          )}
          {dismissed && (
            <button className="ghost-inline" type="button" onClick={restore}>
              {t('updateCheck.restoreReminder', { version: status.latestVersion })}
            </button>
          )}
          {status.enabled && (
            <button className="secondary-inline" type="button" onClick={() => void checkNow()} disabled={checking} aria-busy={checking || undefined}>
              <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
              {checking ? t('updateCheck.checking') : t('updateCheck.checkNow')}
            </button>
          )}
        </div>
      </SettingsRow>
      <SettingsToggleRow
        label={t('updateCheck.toggleLabel')}
        hint={t('updateCheck.toggleHint')}
        icon={RefreshCw}
        checked={status.enabled}
        busy={saving}
        onChange={(enabled) => void setEnabled(enabled)}
      />
    </>
  );
}
