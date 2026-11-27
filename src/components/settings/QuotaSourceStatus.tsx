// 一个额度来源的状态卡：五种状态各自的色调、安装入口与「读取」动作。
//
// 从 `QuotaSection.tsx` 拆出：设置页主体与「实验套餐」卡片都要渲染它，原先两边共用
// 同一个文件里的私有组件，任何一个页面改样式都要动那个巨型文件。

import { Info, LoaderCircle } from 'lucide-react';
import { t } from '../../i18n';
import { formatSourceAsOf, type QuotaSourceCardState, type QuotaSourceCardView } from '../../utils/quotaSourceView';
import { quotaLevel } from '../../utils/quotaOverview';

const QUOTA_SOURCE_INSTALL_URLS: Record<string, string> = {
  'openai-codex-local': 'https://developers.openai.com/codex/cli',
  'anthropic-claude-consumer': 'https://docs.anthropic.com/en/docs/claude-code/setup',
  'google-antigravity-consumer': 'https://antigravity.google/download',
};

const SOURCE_STATE_TONES: Record<QuotaSourceCardState, 'pending' | 'waiting' | 'ready' | 'blocked'> = {
  'not-installed': 'pending',
  'needs-authorization': 'waiting',
  connected: 'ready',
  'login-required': 'waiting',
  'read-failed': 'blocked',
};

export function QuotaSourceStatus({ providerId, name, view, readLabel, readBusyLabel, readBusy, readDisabled, onRead }: {
  providerId: string;
  name: string;
  view: QuotaSourceCardView;
  readLabel: string;
  readBusyLabel: string;
  readBusy: boolean;
  readDisabled: boolean;
  /** 来源不支持手动读取时不传，卡上就不出现读取按钮。 */
  onRead?: () => void;
}) {
  const installUrl = QUOTA_SOURCE_INSTALL_URLS[providerId];
  return (
    <div className="quota-source-status" data-state={view.state}>
      <div className="quota-source-status-head">
        <span className={`settings-value quota-setup-stage quota-setup-stage-${SOURCE_STATE_TONES[view.state]}`} role="status">
          {view.label}
        </span>
        {view.asOf && <span className="quota-source-asof">{t('qs.asOf', { time: formatSourceAsOf(view.asOf) })}</span>}
      </div>
      <div className="quota-source-message">
        <p>
          {view.sentence}
          {view.detail && (
            <span className="quota-source-info" role="note" tabIndex={0} title={view.detail} aria-label={t('qs.detailAria', { name, detail: view.detail })}>
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}
        </p>
        {view.action === 'install' && installUrl && (
          <a className="secondary-inline" href={installUrl} target="_blank" rel="noopener noreferrer" aria-label={t('qs.installAria', { name })}>
            {t('qs.installGuide')}
          </a>
        )}
        {view.action === 'read' && onRead && (
          <button
            className="secondary-inline"
            type="button"
            disabled={readDisabled}
            aria-label={readBusy ? readBusyLabel : readLabel}
            aria-busy={readBusy || undefined}
            title={readBusy ? readBusyLabel : readLabel}
            onClick={onRead}
          >
            {readBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            {readBusy ? t('qs.reading') : t('qs.readNow')}
          </button>
        )}
      </div>
      {view.windows.length > 0 && (
        <ul className="quota-source-windows" aria-label={t('qs.windowsAria', { name })}>
          {view.windows.map((window) => (
            <li key={window.windowId} className="quota-source-window">
              <div className="quota-source-window-head">
                <span>{window.label}</span>
                <b>{t('qs.remaining', { pct: window.remaining })}</b>
              </div>
              <div
                className="quota-source-meter"
                data-level={quotaLevel(window.remaining)}
                role="progressbar"
                aria-label={t('qs.remainingAria', { name, window: window.label })}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={window.remaining}
              >
                <span style={{ width: `${window.remaining}%` }} />
              </div>
              {window.resetLabel && <small>{window.resetLabel}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
