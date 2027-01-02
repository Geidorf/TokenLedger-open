import { useRef } from 'react';
import type { QuotaProviderEnvelope } from '../types';
import { useMovedItems } from '../hooks/useMovedItems';
import { useNowTick } from '../hooks/useNowTick';
import { validateQuotaProviderEnvelopeStructure } from '../utils/contracts/quota';
import { isCompanyQuotaProvider } from '../utils/quotaProviders';
import { compareQuotaUrgency } from '../utils/quotaPace';
import { providerDisplayName, quotaLevel, readQuotaWindow } from '../utils/quotaOverview';
import { companyQuotaWindowLabel, describeQuotaBlock, formatReset, quotaBlocker, quotaPaceView, quotaWindowDisplayLabel, selectCompanyQuotaWindows } from '../utils/quotaDisplay';
import { BrandIcon, ProviderFallbackIcon } from './brand/BrandIcon';
import { resolveBrandIconKey } from './brand/brandIcons';
import { Meter } from './Meter';
import { QuotaPaceLine } from './QuotaPaceLine';
import { t, useLang } from '../i18n';
import '../styles/quotaHighlights.css';

/** 与完整额度列表共用契约与标签；仅呈现服务商直接提供的可用百分比。 */
export function QuotaHighlights({ providers, allProviders = providers, refreshFailed, onOpen, onChooseSources }: {
  providers: readonly QuotaProviderEnvelope[];
  /** Every source including hidden ones, so a name does not change when a sibling account is hidden. */
  allProviders?: readonly QuotaProviderEnvelope[];
  refreshFailed: boolean;
  onOpen: () => void;
  /** 选哪些来源放在这里；只有一个来源时没什么可选，不传。 */
  onChooseSources?: () => void;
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
      const stale = refreshFailed || provider.status === 'stale' || reading.status === 'stale';
      const block = describeQuotaBlock(reading, quotaBlocker(window, windows, now), now);
      // 旧读数和此刻用不了的窗口不预测；刚开始的也只在额度页的详情里说。
      const { pace, copy } = quotaPaceView(window, now, provider.capability);
      const forecast = !stale && !block && pace.status !== 'insufficient' ? copy : null;
      return [{ ...reading,
        pace: forecast,
        exhaustsAt: forecast && pace.exhaustsAt,
        key: JSON.stringify([provider.providerId, provider.scope, window.windowId]),
        // 图标按来源认，不受账号后缀影响。
        iconName: providerDisplayName(provider),
        providerName: providerDisplayName(provider, allProviders),
        label: company ? companyQuotaWindowLabel(window.windowId)! : quotaWindowDisplayLabel(window),
        block,
        stale,
        // 用完了就是用完了，读数旧一点也一样。
        level: stale && !block?.self ? 'stale' as const : quotaLevel(reading.remaining),
      }];
    });
  }).sort((a, b) => compareQuotaUrgency(a, b, now) || a.key.localeCompare(b.key));
  const tightest = highlights.slice(0, 3);
  const items = useRef<HTMLDivElement>(null);
  useMovedItems(items, tightest.map((item) => item.key).join());
  // 一项都没有就整块不出现；是因为有来源被藏起来时，留着能放回来的入口。
  const hiding = Boolean(onChooseSources && allProviders && providers.length < allProviders.length);
  if (!highlights.length && !hiding) return null;
  const viewAllText = highlights.length > 3
    ? t('quotaHighlights.viewAllCount', { count: highlights.length })
    : t('quotaHighlights.viewAll');
  return <section className="quota-highlights" aria-label={t('quotaHighlights.regionAria')}>
    <div className="quota-highlights-heading">
      <h2>{t('quotaHighlights.heading')}</h2>
      {onChooseSources && <button type="button" aria-haspopup="dialog" onClick={onChooseSources}>{t('quotaHighlights.choose')}</button>}
      <button type="button" aria-label={highlights.length > 3 ? t('quotaHighlights.viewAllAria', { count: highlights.length }) : undefined} onClick={onOpen}>{viewAllText}</button>
    </div>
    {highlights.length === 0 && <p className="usage-split-note">{t('quotaHighlights.hidden')}</p>}
    <div ref={items} className="quota-highlights-items">
      {tightest.map(item => <div key={item.key} className="quota-highlight" data-level={item.level}>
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
        <Meter percent={item.remaining} level={item.level} className="quota-highlight-meter" aria-hidden="true" />
        <span className="quota-highlight-reset">{item.block && <>{item.block.self ? item.block.recovery : item.block.text}{item.stale && ' · '}</>}
          {item.pace ? <QuotaPaceLine copy={item.pace} /> : item.stale ? t(refreshFailed ? 'quotaHighlights.refreshFailed' : 'quotaHighlights.staleHint') : !item.block && formatReset(item.resetsAt, now)}</span>
      </div>)}
    </div>
  </section>;
}
