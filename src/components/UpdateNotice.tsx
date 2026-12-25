import { X } from 'lucide-react';
import { useRef } from 'react';
import { useExitTransition } from '../hooks/useExitTransition';
import { useUpdateCheck } from '../hooks/useUpdateCheck';
import { t } from '../i18n';
import { hasUpdate, shouldShowUpdateNotice } from '../utils/updateCheck';
import '../styles/updateNotice.css';

/**
 * 顶栏右侧的新版本提示。没有新版本、开关关着、或这个版本已经点过「不再提醒」时什么都不画。
 * 点版本号去发布页（系统浏览器），点叉号对这个版本不再提醒；在设置里可以收回。
 */
export function UpdateNotice() {
  const { status, dismissedVersion, dismiss, openReleasePage } = useUpdateCheck();
  const notice = useRef<HTMLDivElement>(null);
  const shown = hasUpdate(status) && shouldShowUpdateNotice(status, dismissedVersion);
  useExitTransition(notice, shown);
  if (!shown) return null;
  const label = t(status.latestIsPrerelease ? 'updateNotice.prerelease' : 'updateNotice.stable', { version: status.latestVersion });
  return (
    <div ref={notice} className="update-notice" role="status" data-window-drag-block>
      <a
        className="update-notice-link"
        href={status.releaseUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
        title={`${label} · ${t('updateNotice.openTitle')}`}
        onClick={(event) => {
          event.preventDefault();
          void openReleasePage();
        }}
      >
        <span className="update-notice-dot" aria-hidden="true" />
        {/* 页头较挤时只留版本号（见 updateNotice.css）；完整说法始终在可访问名称里。 */}
        <span className="update-notice-label">{label}</span>
        <span className="update-notice-version" aria-hidden="true">{status.latestVersion}</span>
      </a>
      <button
        className="update-notice-close"
        type="button"
        aria-label={t('updateNotice.dismissAria', { version: status.latestVersion })}
        title={t('updateNotice.dismiss')}
        onClick={(event) => {
          // 提示一撤，叉号也跟着没了：把焦点交给旁边的页头控件，键盘用户不至于掉回页面开头。
          const shell = event.currentTarget.closest('.header-controls-shell');
          const next = shell?.querySelector<HTMLElement>('#header-controls :is(button, select, a[href]):not(:disabled)')
            ?? event.currentTarget.closest('header')?.querySelector<HTMLElement>('.header-view-toggle');
          dismiss();
          next?.focus();
        }}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
