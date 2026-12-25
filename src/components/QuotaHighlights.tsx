import type { QuotaProviderEnvelope } from '../types';
import { useNowTick } from '../hooks/useNowTick';
import { validateQuotaProviderEnvelopeStructure } from '../utils/contracts/quota';
import { isCompanyQuotaProvider } from '../utils/quotaProviders';
import { compareQuotaReadings, providerDisplayName, quotaLevel, readQuotaWindow } from '../utils/quotaOverview';
import { companyQuotaWindowLabel, describeQuotaBlock, formatReset, quotaBlocker, quotaWindowDisplayLabel, selectCompanyQuotaWindows } from '../utils/quotaDisplay';
import { meterFillTransform } from '../utils/motion';
import { BrandIcon, ProviderFallbackIcon } from './brand/BrandIcon';
import { resolveBrandIconKey } from './brand/brandIcons';
import { t, useLang } from '../i18n';
import '../styles/quotaHighlights.css';

/** 与完整额度列表共用契约与标签；仅呈现服务商直接提供的可用百分比。 */
export function QuotaHighlights({ providers, allProviders = providers, refreshFailed, onOpen }: {
  providers: readonly QuotaProviderEnvelope[];
  /** Every source including hidden ones, so a name does not change when a sibling account is hidden. */
  allProviders?: readonly QuotaProviderEnvelope[];
  refreshFailed: boolean;
  onOpen: () => void;
}) {
  useLang();
  const now = useNowTick();
  const highlights = providers.flatMap(provider => {
    if (!validateQuotaProviderEnvelopeStructure(provider) || !['ok', 'stale'].includes(provider.status)) return [];
    const company = isCompanyQuotaProvider(provider.providerId);
    const windows = company ? selectCompanyQuotaWindows(provider.windows) : provider.windows;
    return windows.flatMap(window => {
      const reading = readQuotaWindow(window, now);
      if (!reading) return [];
      return [{ ...reading,
        key: JSON.stringify([provider.providerId, provider.scope, window.windowId]),
        // 图标按来源认，不受账号后缀影响。
        iconName: providerDisplayName(provider),
        providerName: providerDisplayName(provider, allProviders),
        label: company ? companyQuotaWindowLabel(window.windowId)! : quotaWindowDisplayLabel(window),
        block: describeQuotaBlock(reading, quotaBlocker(window, windows, now), now),
        stale: refreshFailed || provider.status === 'stale' || reading.status === 'stale',
      }];
    });
  }).sort((a, b) => compareQuotaReadings(a, b) || a.key.localeCompare(b.key));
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
      {highlights.slice(0, 3).map(item => <div key={item.key} className="quota-highlight" data-level={item.stale && !item.block?.self ? 'stale' : quotaLevel(item.remaining)}>
        <div className="quota-highlight-title">
          <span className="quota-highlight-provider">
            {resolveBrandIconKey(item.iconName) ? <BrandIcon name={item.iconName} size={16} /> : <ProviderFallbackIcon name={item.iconName} size={16} />}
            <strong title={item.providerName}>{item.providerName}</strong>
          </span>
          <span>{item.label}</span>
        </div>
        <div className="quota-highlight-reading">{item.block?.self
          ? <strong>{item.block.state}</strong>
          : <><strong>{item.remaining}%</strong><span>{t(item.stale ? 'quotaHighlights.staleAvailable' : 'quotaHighlights.available')}</span></>}</div>
        <div className="quota-highlight-meter" aria-hidden="true">
          <span style={{ transform: meterFillTransform(item.remaining) }} />
        </div>
        <span className="quota-highlight-reset">{item.block && <>{item.block.self ? item.block.recovery : item.block.text}{item.stale && ' · '}</>}
          {item.stale ? t(refreshFailed ? 'quotaHighlights.refreshFailed' : 'quotaHighlights.staleHint') : !item.block && formatReset(item.resetsAt, now)}</span>
      </div>)}
    </div>
  </section>;
}
