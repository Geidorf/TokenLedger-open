// 实验性套餐额度卡片（订阅计划余额）及其风险确认弹窗。
//
// 从 `QuotaSection.tsx` 拆出（该文件原有 2,116 行、九个组件）。风险确认是这条来源特有的
// 交互，独立成文件后「确认后方可读取」的流程只在一处。

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { FlaskConical } from 'lucide-react';
import type { QuotaExperimentalPlanView, QuotaProviderEnvelope } from '../../types';
import { focusWrapTarget } from '../../utils/frontendContracts';
import { experimentalPlanCardView } from '../../utils/quotaSourceView';
import { t, useLang } from '../../i18n';
import { DisclosurePanel, SettingsCard, SettingsGroup, SettingsToggleRow } from './SettingsPrimitives';
import { QuotaSourceStatus } from './QuotaSourceStatus';

function ExperimentalPlanRiskDialog({ plan, busy, onCancel, onConfirm }: {
  plan: QuotaExperimentalPlanView;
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
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])'));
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

  const host = plan.host ?? t('qs.plan.officialHost');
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
        aria-labelledby="experimental-plan-risk-title"
        aria-describedby="experimental-plan-risk-body"
        tabIndex={-1}
      >
        <div className="confirm-dialog-icon" aria-hidden="true">
          <FlaskConical className="h-5 w-5" />
        </div>
        <div className="confirm-dialog-copy">
          <h2 id="experimental-plan-risk-title" className="confirm-dialog-title">{t('qs.plan.riskTitle', { name: plan.displayName })}</h2>
          <div id="experimental-plan-risk-body">
            <p className="confirm-dialog-description">{t('qs.plan.riskUndocumented')}</p>
            <p className="confirm-dialog-description">{t('qs.plan.riskKey', { host })}</p>
            <p className="confirm-dialog-description">{t('qs.plan.riskNoLogin')}</p>
          </div>
          <p className="confirm-dialog-description">{t('qs.plan.riskVersion', { version: plan.riskVersion })}</p>
        </div>
        <footer className="confirm-dialog-actions">
          <button ref={cancelRef} className="ghost-inline" type="button" onClick={onCancel} disabled={busy}>
            {t('qs.cancel')}
          </button>
          <button className="primary-inline" type="button" onClick={onConfirm} disabled={busy} aria-busy={busy || undefined}>
            {busy ? t('qs.plan.enabling') : t('qs.plan.confirmEnable')}
          </button>
        </footer>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}

/** 实验性套餐用量（REQ-QUOTA-11）：收在「高级」里，默认关闭；未确认当前风险版本时后端不读 key、不发请求。 */
export function QuotaExperimentalPlansCard({ quotaProviders, now, disabled, onChanged }: {
  quotaProviders: QuotaProviderEnvelope[];
  now: number;
  disabled: boolean;
  onChanged: () => void;
}) {
  useLang();
  const [plans, setPlans] = useState<QuotaExperimentalPlanView[] | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [riskPlan, setRiskPlan] = useState<QuotaExperimentalPlanView | null>(null);

  useEffect(() => {
    let active = true;
    invoke<QuotaExperimentalPlanView[]>('list_quota_experimental_plans')
      .then((next) => {
        if (active) setPlans(next);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async (plan: QuotaExperimentalPlanView, enabled: boolean, acceptRiskVersion?: number) => {
    setBusyId(plan.providerId);
    setError('');
    try {
      const next = await invoke<QuotaExperimentalPlanView[]>('set_quota_experimental_plan', {
        input: { providerId: plan.providerId, enabled, ...(acceptRiskVersion !== undefined ? { acceptRiskVersion } : {}) },
      });
      setPlans(next);
      setRiskPlan(null);
      onChanged();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusyId(null);
    }
  };

  const enabledCount = plans?.filter((plan) => plan.enabled).length ?? 0;

  return (
    <SettingsCard title={t('qs.plan.title')}>
      <SettingsGroup>
        <DisclosurePanel title={t('qs.advanced')} ariaLabel={t('qs.plan.advancedAria')} decorative openSignal={enabledCount}>
          <p>
            <span className="experimental-badge" style={{ marginRight: 6 }}>{t('qs.plan.experimental')}</span>
            {t('qs.plan.intro')}
          </p>
          {(plans ?? []).map((plan) => {
            const view = experimentalPlanCardView({
              plan,
              provider: quotaProviders.find((provider) => provider.providerId === plan.providerId),
              now,
            });
            const missingProvider = !plan.host;
            return (
              <div key={plan.providerId}>
                <SettingsToggleRow
                  label={plan.displayName}
                  hint={missingProvider ? t('qs.plan.missingProvider') : t('qs.plan.hostExperimental', { host: plan.host ?? '' })}
                  icon={FlaskConical}
                  checked={plan.enabled}
                  disabled={disabled || busyId !== null || (missingProvider && !plan.enabled)}
                  busy={busyId === plan.providerId}
                  onChange={(checked) => {
                    if (checked && !plan.consentCurrent) setRiskPlan(plan);
                    else void save(plan, checked);
                  }}
                />
                {plan.enabled && (
                  <QuotaSourceStatus
                    providerId={plan.providerId}
                    name={plan.displayName}
                    view={view}
                    readLabel=""
                    readBusyLabel=""
                    readBusy={false}
                    readDisabled
                  />
                )}
              </div>
            );
          })}
          {error && <p className="settings-error" role="alert">{error}</p>}
        </DisclosurePanel>
        <DisclosurePanel ariaLabel={t('qs.plan.boundary')}>
          <p>{t('qs.plan.boundary1')}</p>
          <p>{t('qs.plan.boundary2')}</p>
        </DisclosurePanel>
      </SettingsGroup>
      {riskPlan && (
        <ExperimentalPlanRiskDialog
          plan={riskPlan}
          busy={busyId === riskPlan.providerId}
          onCancel={() => { if (busyId === null) setRiskPlan(null); }}
          onConfirm={() => void save(riskPlan, true, riskPlan.riskVersion)}
        />
      )}
    </SettingsCard>
  );
}
