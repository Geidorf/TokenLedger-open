import type { QuotaProviderEnvelope } from '../types';
import { useNowTick } from '../hooks/useNowTick';
import { validateQuotaProviderEnvelopeStructure } from '../utils/contracts/quota';
import { providerDisplayName, quotaLevel, readQuotaWindow } from '../utils/quotaOverview';
import { companyQuotaWindowLabel, formatReset, isCompanyQuotaProvider, quotaWindowDisplayLabel, selectCompanyQuotaWindows } from '../utils/quotaDisplay';
import { meterFillTransform } from '../utils/motion';
import { BrandIcon, ProviderFallbackIcon } from './brand/BrandIcon';
import { resolveBrandIconKey } from './brand/brandIcons';
import { t, useLang } from '../i18n';
import '../styles/quotaHighlights.css';

/** 与完整额度列表共用契约与标签；仅呈现服务商直接提供的可用百分比。 */
export function QuotaHighlights({ providers, refreshFailed, onOpen }: {
  providers: readonly QuotaProviderEnvelope[];
  refreshFailed: boolean;
  onOpen: () => void;
}) {
  useLang();
  const now = useNowTick();
  const highlights = providers.flatMap(provider => {
    if (!validateQuotaProviderEnvelopeStructure(provider) || !['ok', 'stale'].includes(provider.status)) return [];
    const company = isCompanyQuotaProvider(provider.providerId);
    return (company ? selectCompanyQuotaWindows(provider.windows) : provider.windows).flatMap(window => {
      const reading = readQuotaWindow(window, now);
      if (!reading) return [];
      return [{ ...reading,
        key: JSON.stringify([provider.providerId, provider.scope, window.windowId]),
        providerName: providerDisplayName(provider),
        label: company ? companyQuotaWindowLabel(window.windowId)! : quotaWindowDisplayLabel(window),
        stale: refreshFailed || provider.status === 'stale' || reading.status === 'stale',
      }];
    });
  }).sort((a, b) => a.remaining - b.remaining || ((a.resetsAt ? Date.parse(a.resetsAt) : Infinity) - (b.resetsAt ? Date.parse(b.resetsAt) : Infinity)) || a.key.localeCompare(b.key));
  if (!highlights.length) return null;
  const viewAllText = highlights.length > 3
    ? t('quotaHighlights.viewAllCount', { count: highlights.length })
    : t('quotaHighlights.viewAll');
  return <section className="quota-highlights" aria-label={t('quotaHighlights.regionAria')}>
    <div className="quota-highlights-heading">
      <span>{t('quotaHighlights.heading')}</span>
      <button type="button" onClick={onOpen}>{viewAllText} →</button>
    </div>
    <div className="quota-highlights-items">
      {highlights.slice(0, 3).map(item => <div key={item.key} className="quota-highlight" data-level={item.stale ? 'stale' : quotaLevel(item.remaining)}>
        <div className="quota-highlight-title">
          <span className="quota-highlight-provider">
            {resolveBrandIconKey(item.providerName) ? <BrandIcon name={item.providerName} size={16} /> : <ProviderFallbackIcon name={item.providerName} size={16} />}
            <strong>{item.providerName}</strong>
          </span>
          <span>{item.label}</span>
        </div>
        <div className="quota-highlight-reading"><strong>{item.remaining}%</strong><span>{t(item.stale ? 'quotaHighlights.staleAvailable' : 'quotaHighlights.available')}</span></div>
        <div className="quota-highlight-meter" aria-hidden="true">
          <span style={{ transform: meterFillTransform(item.remaining) }} />
        </div>
        <span className="quota-highlight-reset">{item.stale ? t(refreshFailed ? 'quotaHighlights.refreshFailed' : 'quotaHighlights.staleHint') : formatReset(item.resetsAt, now)}</span>
      </div>)}
    </div>
  </section>;
}
