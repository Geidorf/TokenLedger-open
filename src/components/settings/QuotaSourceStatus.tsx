// 一个额度来源的状态卡：五种状态各自的色调、安装入口与「读取」动作。
//
// 从 `QuotaSection.tsx` 拆出：设置页主体与「实验套餐」卡片都要渲染它，原先两边共用
// 同一个文件里的私有组件，任何一个页面改样式都要动那个巨型文件。

import { useRef } from 'react';
import { useExitTransition } from '../../hooks/useExitTransition';
import { t } from '../../i18n';
import { type QuotaSourceCardState, type QuotaSourceCardView } from '../../utils/quotaSourceView';
import { quotaLevel } from '../../utils/quotaOverview';
import { QuotaSourceStatusShell } from './QuotaSourceStatusShell';
import { ActionLabel } from '../ActionLabel';
import { Meter } from '../Meter';

const SOURCE_STATE_TONES: Record<QuotaSourceCardState, 'pending' | 'waiting' | 'ready' | 'blocked'> = {
  'not-installed': 'pending',
  'needs-authorization': 'waiting',
  connected: 'ready',
  'login-required': 'waiting',
  'read-failed': 'blocked',
};

interface ManualRead {
  label: string;
  busyLabel: string;
  busy: boolean;
  disabled: boolean;
  onRead: () => void;
}

/** 打开、关掉来源时这枚按钮在原处淡入淡出，句子不挪。 */
function ReadNowButton({ read }: { read: ManualRead }) {
  const button = useRef<HTMLButtonElement>(null);
  useExitTransition(button, true, { pinned: true });
  return (
    <button
      ref={button}
      className="secondary-inline tl-arrive"
      type="button"
      disabled={read.disabled}
      aria-label={read.busy ? read.busyLabel : read.label}
      aria-busy={read.busy || undefined}
      title={read.busy ? read.busyLabel : read.label}
      onClick={read.onRead}
    >
      <ActionLabel now={read.busy && { text: t('qs.reading') }}>{t('qs.readNow')}</ActionLabel>
    </button>
  );
}

export function QuotaSourceStatus({ name, view, installUrl, read }: {
  name: string;
  view: QuotaSourceCardView;
  installUrl?: string;
  /** 来源当前不能手动读取时不传，卡上就不出现读取按钮。 */
  read?: ManualRead;
}) {
  return (
    <QuotaSourceStatusShell
      state={view.state}
      tone={SOURCE_STATE_TONES[view.state]}
      label={view.label}
      asOf={view.asOf}
      sentence={view.sentence}
      detail={view.detail}
      name={name}
      actions={
        <>
          {view.action === 'install' && installUrl && (
            <a className="secondary-inline" href={installUrl} target="_blank" rel="noopener noreferrer" aria-label={t('qs.installAria', { name })}>
              {t('qs.installGuide')}
            </a>
          )}
          {view.action === 'read' && read && <ReadNowButton read={read} />}
        </>
      }
    >
      {view.windows.length > 0 && (
        <ul className="quota-source-windows" aria-label={t('qs.windowsAria', { name })}>
          {view.windows.map((window) => (
            <li key={window.windowId} className="quota-source-window" data-level={quotaLevel(window.remaining)}>
              <div className="quota-source-window-head">
                <span>{window.label}</span>
                <b>{t('qs.remaining', { pct: window.remaining })}</b>
              </div>
              <Meter
                percent={window.remaining}
                level={quotaLevel(window.remaining)}
                className="quota-source-meter"
                role="progressbar"
                aria-label={t('qs.remainingAria', { name, window: window.label })}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={window.remaining}
              />
              {window.resetLabel && <small>{window.resetLabel}</small>}
            </li>
          ))}
        </ul>
      )}
    </QuotaSourceStatusShell>
  );
}
