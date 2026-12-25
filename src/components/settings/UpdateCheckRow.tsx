import { BellRing, ExternalLink, RefreshCw } from 'lucide-react';
import { useRef } from 'react';
import { useExitTransition } from '../../hooks/useExitTransition';
import { useUpdateCheck } from '../../hooks/useUpdateCheck';
import { t } from '../../i18n';
import type { UpdateCheckStatus } from '../../types/updateCheck';
import { formatLocalDateTime } from '../../utils/format';
import { hasUpdate } from '../../utils/updateCheck';
import { ActionLabel } from '../ActionLabel';
import { Disclosure } from '../Disclosure';
import { SettingsActionRow, SettingsRow, SettingsToggleRow } from './SettingsPrimitives';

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

/** 关掉检查时这枚按钮淡出，说明那一栏的宽度不变。 */
function CheckNowButton({ shown, checking, onCheck }: { shown: boolean; checking: boolean; onCheck: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useExitTransition(button, shown);
  if (!shown) return null;
  return (
    <button ref={button} className="secondary-inline tl-arrive" type="button" onClick={onCheck} disabled={checking} aria-busy={checking || undefined}>
      <ActionLabel icon={RefreshCw} now={checking && { text: t('updateCheck.checking') }}>{t('updateCheck.checkNow')}</ActionLabel>
    </button>
  );
}

/**
 * 设置里的「版本与更新」：当前版本与查到的最新版本、「检查新版本」开关（关掉后不发请求）、
 * 立即检查、去发布页，以及收回「这个版本不再提醒」。读不到状态时整块不显示。
 */
export function UpdateCheckRow() {
  const { status, dismissedVersion, checking, saving, setEnabled, checkNow, restore, openReleasePage } = useUpdateCheck();
  return (
    <Disclosure open={status !== null} ready={status !== null} className="settings-fold">{() => status && (
      <>
        <SettingsRow label={t('updateCheck.versionLabel')} hint={describeUpdateCheck(status)} icon={BellRing}>
          <CheckNowButton shown={status.enabled} checking={checking} onCheck={() => void checkNow()} />
        </SettingsRow>
        {/* 查到新版本才推开这一行，「立即检查」留在原处。 */}
        <Disclosure open={hasUpdate(status)} className="settings-fold">{() => hasUpdate(status) && (
          <SettingsActionRow>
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
            {dismissedVersion === status.latestVersion && (
              <button
                className="ghost-inline"
                type="button"
                onClick={(event) => {
                  // 点完这枚按钮就撤了，焦点交给旁边那一枚。
                  event.currentTarget.parentElement?.querySelector('a')?.focus();
                  restore();
                }}
              >
                {t('updateCheck.restoreReminder', { version: status.latestVersion })}
              </button>
            )}
          </SettingsActionRow>
        )}</Disclosure>
        <SettingsToggleRow
          label={t('updateCheck.toggleLabel')}
          hint={t('updateCheck.toggleHint')}
          icon={RefreshCw}
          checked={status.enabled}
          busy={saving}
          onChange={(enabled) => void setEnabled(enabled)}
        />
      </>
    )}</Disclosure>
  );
}
