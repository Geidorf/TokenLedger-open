// 余额类额度来源卡片：API key 供应商与中转站的自有余额读取。
//
// 从 `QuotaSection.tsx` 拆出（该文件原有 2,116 行、九个组件）。视图模型仍在
// `src/utils/quotaSourceView.ts`，这里只负责渲染与本地表单状态。

import { userFacingErrorText } from '../../utils/errorText';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Wallet } from 'lucide-react';
import type {
  QuotaBalanceSourceView,
  QuotaBalanceVendor,
  QuotaProviderEnvelope,
  QuotaRelayBalanceConfig,
} from '../../types';
import {
  balanceCardView,
  type BalanceCardState,
  type BalanceCardView,
} from '../../utils/quotaSourceView';
import { localized, t, useLang } from '../../i18n';
import {
  DisclosurePanel,
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';
import { QuotaSourceStatusShell } from './QuotaSourceStatusShell';
import { ActionLabel } from '../ActionLabel';
import { Disclosure, DisclosureNote } from '../Disclosure';

const BALANCE_STATE_TONES: Record<BalanceCardState, 'pending' | 'waiting' | 'ready' | 'blocked'> = {
  off: 'pending',
  waiting: 'waiting',
  connected: 'ready',
  'key-required': 'waiting',
  'read-failed': 'blocked',
};

const BALANCE_VENDOR_HINTS = localized<QuotaBalanceVendor>({
  moonshot: 'qs.vendor.official',
  deepseek: 'qs.vendor.official',
  openrouter: 'qs.vendor.openrouter',
  siliconflow: 'qs.vendor.official',
  relay: 'qs.vendor.relay',
});

type RelayDraft = QuotaRelayBalanceConfig;

function emptyRelayDraft(source: QuotaBalanceSourceView): RelayDraft {
  return source.relay ?? { balanceUrl: `https://${source.host}/`, valuePath: 'data.balance', currency: 'CNY' };
}

function BalanceSourceStatus({ name, view }: { name: string; view: BalanceCardView }) {
  return (
    <QuotaSourceStatusShell
      state={view.state}
      tone={BALANCE_STATE_TONES[view.state]}
      label={view.label}
      asOf={view.asOf}
      sentence={view.sentence}
      detail={view.detail}
      name={name}
    >
      {view.amounts.length > 0 && (
        <ul className="quota-source-windows" aria-label={t('qs.balance.ofName', { name })}>
          {view.amounts.map((amount) => (
            <li key={amount.windowId} className="quota-source-window">
              <div className="quota-source-window-head">
                <span>{t('qs.balance.amount', { currency: amount.currency })}</span>
                <b>{amount.text}</b>
              </div>
            </li>
          ))}
        </ul>
      )}
    </QuotaSourceStatusShell>
  );
}

/** 供应商余额（REQ-QUOTA-10）：复用「供应商」页的 key，逐个开启，只显示余额数值与币种，不画进度。 */
export function QuotaBalanceCard({ quotaProviders, now, disabled, onChanged }: {
  quotaProviders: QuotaProviderEnvelope[];
  now: number;
  disabled: boolean;
  onChanged: () => void;
}) {
  useLang();
  const [sources, setSources] = useState<QuotaBalanceSourceView[] | null>(null);
  /** 没读到清单，还是某一家没存上（写在那一家自己的几行下面，不让人去整列末尾找）。 */
  const [error, setError] = useState<{ source?: string; text: string }>({ text: '' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [relayEditingId, setRelayEditingId] = useState<string | null>(null);
  const [relayDraft, setRelayDraft] = useState<RelayDraft | null>(null);

  useEffect(() => {
    let active = true;
    invoke<QuotaBalanceSourceView[]>('list_quota_balance_sources')
      .then((next) => {
        if (active) setSources(next);
      })
      .catch((reason) => {
        if (active) setError({ text: userFacingErrorText(reason) });
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async (source: QuotaBalanceSourceView, enabled: boolean, relay?: RelayDraft) => {
    setBusyId(source.gatewayProviderId);
    setError({ text: '' });
    try {
      const next = await invoke<QuotaBalanceSourceView[]>('set_quota_balance_source', {
        input: { gatewayProviderId: source.gatewayProviderId, enabled, ...(relay ? { relay } : {}) },
      });
      setSources(next);
      setRelayEditingId(null);
      setRelayDraft(null);
      onChanged();
    } catch (reason) {
      setError({ source: source.gatewayProviderId, text: userFacingErrorText(reason) });
    } finally {
      setBusyId(null);
    }
  };

  const enabledCount = sources?.filter((source) => source.enabled).length ?? 0;

  return (
    <SettingsCard title={t('qs.balance.title')} description={t('qs.balance.description')}>
      <SettingsGroup>
        {sources !== null && sources.length === 0 && (
          <SettingsRow label={t('qs.balance.noProviders')} hint={t('qs.balance.noProvidersHint')}>
            <span className="settings-value">{t('qs.balance.noReadable')}</span>
          </SettingsRow>
        )}
        {(sources ?? []).map((source) => {
          const name = source.gatewayProviderName;
          const isRelay = source.vendor === 'relay';
          const view = balanceCardView({
            enabled: source.enabled,
            provider: quotaProviders.find((provider) => provider.providerId === source.providerId),
            now,
          });
          const busy = busyId === source.gatewayProviderId;
          const editing = relayEditingId === source.gatewayProviderId && relayDraft !== null;
          return (
            <div key={source.gatewayProviderId} className="quota-balance-source">
              <SettingsToggleRow
                label={t('qs.balance.ofName', { name })}
                hint={`${source.host} · ${BALANCE_VENDOR_HINTS[source.vendor]}`}
                icon={Wallet}
                checked={source.enabled}
                disabled={disabled || busyId !== null || (isRelay && !source.relay && !source.enabled)}
                busy={busy}
                onChange={(checked) => void save(source, checked)}
              />
              <Disclosure open={source.enabled}><BalanceSourceStatus name={name} view={view} /></Disclosure>
              <Disclosure open={isRelay && !editing} className="settings-fold">
                <SettingsRow
                  label={t('qs.relay.title')}
                  hint={source.relay ? t('qs.relay.summary', { url: source.relay.balanceUrl, path: source.relay.valuePath, currency: source.relay.currency }) : t('qs.relay.notConfigured')}
                >
                  <button
                    className="secondary-inline"
                    type="button"
                    disabled={disabled || busyId !== null}
                    aria-label={t('qs.relay.configureAria', { name })}
                    onClick={() => {
                      setRelayEditingId(source.gatewayProviderId);
                      setRelayDraft(emptyRelayDraft(source));
                    }}
                  >
                    {source.relay ? t('qs.relay.change') : t('qs.relay.configure')}
                  </button>
                </SettingsRow>
              </Disclosure>
              <Disclosure open={isRelay && editing}>{editing && relayDraft && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save(source, true, relayDraft);
                  }}
                >
                  <SettingsRow label={t('qs.relay.url')} hint={t('qs.relay.urlHint', { host: source.host })} wideControl>
                    <input
                      className="settings-input"
                      value={relayDraft.balanceUrl}
                      onChange={(event) => setRelayDraft({ ...relayDraft, balanceUrl: event.target.value })}
                      inputMode="url"
                      required
                      aria-label={t('qs.relay.urlAria', { name })}
                    />
                  </SettingsRow>
                  <SettingsRow label={t('qs.relay.path')} hint={t('qs.relay.pathHint')} wideControl>
                    <input
                      className="settings-input"
                      value={relayDraft.valuePath}
                      onChange={(event) => setRelayDraft({ ...relayDraft, valuePath: event.target.value })}
                      required
                      aria-label={t('qs.relay.pathAria', { name })}
                    />
                  </SettingsRow>
                  <SettingsRow label={t('qs.relay.currency')} hint={t('qs.relay.currencyHint')} wideControl busy={busy}>
                    <input
                      className="settings-input"
                      value={relayDraft.currency}
                      onChange={(event) => setRelayDraft({ ...relayDraft, currency: event.target.value.toUpperCase() })}
                      maxLength={3}
                      required
                      aria-label={t('qs.relay.currencyAria', { name })}
                    />
                    <div className="settings-inline-actions">
                      <button className="secondary-inline" type="submit" disabled={disabled || busyId !== null} aria-busy={busy || undefined}>
                        <ActionLabel now={busy && { text: t('qs.saving') }}>{t('qs.relay.saveEnable')}</ActionLabel>
                      </button>
                      <button
                        className="secondary-inline"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRelayEditingId(null);
                          setRelayDraft(null);
                        }}
                      >
                        {t('qs.cancel')}
                      </button>
                    </div>
                  </SettingsRow>
                </form>
              )}</Disclosure>
              <DisclosureNote className="settings-error" role="alert">{error.source === source.gatewayProviderId && error.text}</DisclosureNote>
            </div>
          );
        })}
        <DisclosureNote className="settings-error" role="alert">{!error.source && error.text}</DisclosureNote>
        <DisclosurePanel ariaLabel={t('qs.balance.boundary')} openSignal={enabledCount} ready={sources !== null}>
          <p>{t('qs.balance.boundary1')}</p>
          <p>{t('qs.balance.boundary2')}</p>
          <p>{t('qs.balance.boundary3')}</p>
        </DisclosurePanel>
      </SettingsGroup>
    </SettingsCard>
  );
}
