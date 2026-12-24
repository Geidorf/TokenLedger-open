import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, DollarSign, Download, RefreshCw, Search, X } from 'lucide-react';
import { useSegmentedIndicator } from '../../hooks/useSegmentedIndicator';
import type { BusyState, ModelsDevCandidate } from '../../types';
import { ModelsDevImportDialog } from '../ModelsDevImportDialog';
import { PriceMigrationNotice } from './PriceMigrationNotice';
import { PriceTableStatusRow } from './PriceTableStatusRow';
import { SettingsActionRow, SettingsGroup, SettingsRow, SettingsSection, SettingsSubmitNote } from './SettingsPrimitives';
import { localized, t } from '../../i18n';

export interface PricingSectionProps {
  pricesText: string;
  pricesError: string;
  pricesLoadError: string;
  pricesLoading: boolean;
  pricesDirty: boolean;
  busy: BusyState;
  onPricesChange: (text: string) => void;
  onReloadPrices: () => void | Promise<void>;
  onSavePrices: () => void;
  onResetPrices: () => void;
  onImportModelsDevPrice: (modelKey: string, candidate: ModelsDevCandidate) => Promise<boolean>;
}

// 字段顺序与列标题分开：顺序是常量，标题要随语言变。
// 早先写成 `{ key, label: t(...) }` 会在模块加载时把语言冻住。
const PRICE_FIELD_KEYS = ['input', 'output', 'cache_input', 'cache_write'] as const;

type PriceField = (typeof PRICE_FIELD_KEYS)[number];

const PRICE_FIELD_LABELS: Record<PriceField, string> = localized({
  input: 'pricing.column.input',
  output: 'pricing.column.output',
  cache_input: 'pricing.column.cacheInput',
  cache_write: 'pricing.column.cacheWrite',
});
type PriceModelConfig = Partial<Record<PriceField, number>> & Record<string, unknown>;
type PricesConfig = Record<string, PriceModelConfig>;

function parsePricesText(text: string): PricesConfig | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.some(([, value]) => !value || typeof value !== 'object' || Array.isArray(value))) return null;
    return parsed as PricesConfig;
  } catch {
    return null;
  }
}

function formatPriceValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function autoDiscoveredFallback(config: PriceModelConfig) {
  const meta = config._meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const record = meta as Record<string, unknown>;
  if (record.status !== 'auto_discovered') return null;
  return typeof record.fallback_key === 'string' ? record.fallback_key : 'default';
}

function autoDiscoveredInfo(config: PriceModelConfig) {
  const fallback = autoDiscoveredFallback(config);
  if (!fallback) return null;
  const meta = config._meta as Record<string, unknown>;
  return {
    fallback,
    observedModel: typeof meta.observed_model === 'string' ? meta.observed_model : '',
    tools: Array.isArray(meta.tools) ? meta.tools.filter((tool): tool is string => typeof tool === 'string') : [],
  };
}

/** 长上下文分档的最低阈值（K Token）；没有分档时为空。 */
function longContextThreshold(config: PriceModelConfig) {
  if (!Array.isArray(config.tiers)) return null;
  const thresholds = config.tiers
    .map((tier) => (tier && typeof tier === 'object' ? (tier as Record<string, unknown>).above_prompt_tokens : null))
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return thresholds.length > 0 ? Math.round(Math.min(...thresholds) / 1000) : null;
}

/** 最近一次调价的生效时间（旧价段里最晚的 until）；没有调价记录时为空。 */
function lastPriceChange(config: PriceModelConfig) {
  if (!Array.isArray(config.history)) return null;
  const dates = config.history
    .map((segment) => (segment && typeof segment === 'object' ? (segment as Record<string, unknown>).until : null))
    .filter((value): value is string => typeof value === 'string');
  return dates.length > 0 ? dates.sort()[dates.length - 1].slice(0, 10) : null;
}

function modelsDevProvider(config: PriceModelConfig) {
  const meta = config._meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const record = meta as Record<string, unknown>;
  if (record.status !== 'models_dev_imported') return null;
  return typeof record.provider_name === 'string'
    ? record.provider_name
    : typeof record.provider_id === 'string'
      ? record.provider_id
      : 'models.dev';
}

export function PricingSection(props: PricingSectionProps) {
  const [pricingMode, setPricingMode] = useState<'visual' | 'json'>('visual');
  const [pricingExpanded, setPricingExpanded] = useState(false);
  const [priceSearch, setPriceSearch] = useState('');
  const modeIndicatorRef = useSegmentedIndicator<HTMLDivElement>();
  const [modelsDevTarget, setModelsDevTarget] = useState<{
    modelKey: string;
    config: PriceModelConfig;
    observedModel: string;
    tools: string[];
  } | null>(null);
  const parsedPrices = useMemo(() => parsePricesText(props.pricesText), [props.pricesText]);
  const priceRows = useMemo(
    () => (parsedPrices ? Object.entries(parsedPrices).sort(([a], [b]) => a.localeCompare(b)) : []),
    [parsedPrices],
  );
  const pendingPriceCount = useMemo(
    () => priceRows.filter(([, config]) => autoDiscoveredInfo(config) !== null).length,
    [priceRows],
  );
  const filteredPriceRows = useMemo(() => {
    const query = priceSearch.trim().toLocaleLowerCase();
    if (!query) return priceRows;
    return priceRows.filter(([model, config]) => {
      const source = modelsDevProvider(config) || '';
      const fallback = autoDiscoveredFallback(config) || '';
      return `${model}\n${source}\n${fallback}`.toLocaleLowerCase().includes(query);
    });
  }, [priceRows, priceSearch]);
  const pricesBusy = props.busy.prices;
  const hasPriceSnapshot = props.pricesText.trim().length > 0;
  const resetPricesLabel = pricesBusy ? t('pricing.action.resetAria') : t('pricing.action.reset');
  const savePricesLabel = pricesBusy ? t('pricing.action.saveAria') : t('pricing.action.save');

  useEffect(() => {
    if (props.pricesError || props.pricesLoadError) setPricingExpanded(true);
  }, [props.pricesError, props.pricesLoadError]);

  const updatePriceField = (model: string, field: PriceField, rawValue: string) => {
    const next = parsePricesText(props.pricesText);
    if (!next) return;
    const modelConfig: PriceModelConfig = { ...(next[model] || {}) };
    if (rawValue.trim() === '') {
      delete modelConfig[field];
    } else {
      const value = Number(rawValue);
      if (!Number.isFinite(value) || value < 0) return;
      modelConfig[field] = value;
    }
    const meta = modelConfig._meta;
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      const metaRecord = meta as Record<string, unknown>;
      if (metaRecord.status === 'auto_discovered') {
        modelConfig._meta = {
          ...metaRecord,
          status: 'user_edited',
          price_source: 'user_override',
        };
      }
    }
    props.onPricesChange(JSON.stringify({ ...next, [model]: modelConfig }, null, 2));
  };

  return (
    <SettingsSection id="pricing" title={t('pricing.section.title')}>
      <PriceMigrationNotice />
      <SettingsGroup>
        <SettingsRow
          label={t('pricing.label')}
          icon={DollarSign}
        >
          <button
            className="settings-pricing-disclosure"
            type="button"
            aria-expanded={pricingExpanded}
            aria-controls={pricingExpanded ? 'settings-pricing-editor' : undefined}
            onClick={() => setPricingExpanded((expanded) => !expanded)}
          >
            <span>
              <strong>{parsedPrices ? t('pricing.summary.models', { count: priceRows.length }) : t('pricing.summary.invalid')}</strong>
              <small>
                {pendingPriceCount > 0
                  ? t('pricing.summary.pending', { count: pendingPriceCount })
                  : t('pricing.summary.noPending')}
              </small>
            </span>
            <ChevronDown className={pricingExpanded ? 'is-expanded' : ''} />
          </button>
        </SettingsRow>
        <PriceTableStatusRow refreshKey={props.pricesDirty ? 'dirty' : props.pricesText} />
        {(props.pricesLoadError || props.pricesLoading) && (
          <div
            className="settings-pricing-load-error"
            role={props.pricesLoadError ? 'alert' : 'status'}
            aria-live={props.pricesLoadError ? 'assertive' : 'polite'}
          >
            <div className="settings-pricing-load-error-copy">
              <strong>{props.pricesLoading ? t('pricing.load.reading') : t('pricing.load.failed')}</strong>
              {!props.pricesLoading && <span>{props.pricesLoadError}</span>}
              {!props.pricesLoading && hasPriceSnapshot && (
                <small>{t('pricing.load.failedHint')}</small>
              )}
            </div>
            <button
              className="secondary-inline"
              type="button"
              onClick={() => void props.onReloadPrices()}
              disabled={props.pricesLoading || pricesBusy}
              aria-busy={props.pricesLoading || undefined}
              aria-label={props.pricesLoading ? t('pricing.reload.ariaReading') : t('pricing.reload.aria')}
              title={props.pricesLoading ? t('pricing.reload.ariaReading') : t('pricing.reload.aria')}
            >
              <RefreshCw className={`h-4 w-4 ${props.pricesLoading ? 'animate-spin' : ''}`} />
              {props.pricesLoading ? t('pricing.reload.reading') : t('pricing.reload.label')}
            </button>
          </div>
        )}
        {pricingExpanded && <div className="settings-pricing-expanded" id="settings-pricing-editor">
          <div className="settings-pricing-toolbar">
            <span className="settings-pricing-unit">{t('pricing.unit')}</span>
            <div ref={modeIndicatorRef} className="segmented settings-mode-toggle tl-seg" role="tablist" aria-label={t('pricing.mode.aria')}>
              <button
                className={pricingMode === 'visual' ? 'active' : ''}
                type="button"
                role="tab"
                aria-selected={pricingMode === 'visual'}
                onClick={() => setPricingMode('visual')}
              >
                {t('pricing.mode.visual')}
              </button>
              <button
                className={pricingMode === 'json' ? 'active' : ''}
                type="button"
                role="tab"
                aria-selected={pricingMode === 'json'}
                onClick={() => setPricingMode('json')}
              >
                JSON
              </button>
            </div>
            <div className="settings-pricing-toolbar-actions">
              {pricingMode === 'visual' && (
                <label className="price-search">
                  <span className="sr-only">{t('pricing.search.srLabel')}</span>
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <input
                    type="search"
                    value={priceSearch}
                    placeholder={t('pricing.search.placeholder')}
                    onChange={(event) => setPriceSearch(event.target.value)}
                  />
                  {priceSearch && (
                    <button type="button" aria-label={t('pricing.search.clear')} onClick={() => setPriceSearch('')}>
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </label>
              )}
              <button
                className="ghost-inline"
                type="button"
                onClick={props.onResetPrices}
                disabled={pricesBusy}
                aria-busy={pricesBusy || undefined}
                aria-label={resetPricesLabel}
                title={resetPricesLabel}
              >
                <RefreshCw className={`h-4 w-4 ${pricesBusy ? 'animate-spin' : ''}`} />
                {pricesBusy ? t('pricing.action.resetting') : t('pricing.action.reset')}
              </button>
            </div>
          </div>
          <div className="settings-editor-row">
          {pricingMode === 'visual' ? (
            parsedPrices && priceRows.length > 0 ? (
              <div className="price-visual tl-scrollbar">
                <table className="price-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('pricing.table.model')}</th>
                      {PRICE_FIELD_KEYS.map((field) => (
                        <th key={field} scope="col">
                          {PRICE_FIELD_LABELS[field]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPriceRows.map(([model, config]) => (
                      <tr key={model}>
                        <th scope="row">
                          <div className="price-model-cell">
                            <span className="price-model-name" title={model}>{model}</span>
                            {autoDiscoveredInfo(config) && (
                              <span
                                className="price-status-badge"
                                title={t('pricing.pending.estimate', { source: autoDiscoveredInfo(config)?.fallback ?? '' })}
                              >
                                {t('pricing.pending.badge', { source: autoDiscoveredInfo(config)?.fallback ?? '' })}
                              </span>
                            )}
                            {longContextThreshold(config) !== null && (
                              <span
                                className="price-status-badge price-status-badge-source"
                                title={t('pricing.longContext.title')}
                              >
                                {t('pricing.longContext.badge', { threshold: longContextThreshold(config) ?? '' })}
                              </span>
                            )}
                            {lastPriceChange(config) && (
                              <span
                                className="price-status-badge price-status-badge-source"
                                title={t('pricing.change.title')}
                              >
                                {t('pricing.change.badge', { date: lastPriceChange(config) ?? '' })}
                              </span>
                            )}
                            {modelsDevProvider(config) && (
                              <span className="price-status-badge price-status-badge-source">
                                models.dev · {modelsDevProvider(config)}
                              </span>
                            )}
                            {autoDiscoveredInfo(config) && (
                              <button
                                className="price-import-button"
                                type="button"
                                onClick={() => {
                                  const info = autoDiscoveredInfo(config);
                                  if (!info) return;
                                  setModelsDevTarget({
                                    modelKey: model,
                                    config,
                                    observedModel: info.observedModel || model,
                                    tools: info.tools,
                                  });
                                }}
                                disabled={props.busy.prices}
                              >
                                <Download className="h-3.5 w-3.5" />
                                {t('pricing.import')}
                              </button>
                            )}
                          </div>
                        </th>
                        {PRICE_FIELD_KEYS.map((field) => (
                          <td key={field}>
                            <input
                              className="price-field-input"
                              type="number"
                              min={0}
                              step="0.000001"
                              value={formatPriceValue(config[field])}
                              onChange={(event) => updatePriceField(model, field, event.target.value)}
                              disabled={props.busy.prices}
                              aria-label={`${model} ${PRICE_FIELD_LABELS[field]}`}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredPriceRows.length === 0 && (
                  <div className="price-search-empty" role="status">
                    {t('pricing.search.empty', { query: priceSearch.trim() })}
                  </div>
                )}
              </div>
            ) : (
              <div className="price-visual-empty">
                {t('pricing.json.invalid')}
              </div>
            )
          ) : (
            <textarea
              className="price-editor tl-scrollbar"
              spellCheck={false}
              value={props.pricesText}
              aria-label={t('pricing.json.aria')}
              onChange={(event) => props.onPricesChange(event.target.value)}
              disabled={props.busy.prices}
              aria-invalid={!!props.pricesError}
              aria-describedby={props.pricesError ? 'price-editor-error' : undefined}
            />
          )}
          {props.pricesError && (
            <p className="form-error" id="price-editor-error">
              {props.pricesError}
            </p>
          )}
          <SettingsActionRow busy={pricesBusy}>
            <SettingsSubmitNote>{t('pricing.action.submitNote')}</SettingsSubmitNote>
            <button
              className="primary-inline"
              type="button"
              onClick={props.onSavePrices}
              disabled={pricesBusy}
              aria-busy={pricesBusy || undefined}
              aria-label={savePricesLabel}
              title={savePricesLabel}
            >
              {pricesBusy && <RefreshCw className="h-4 w-4 animate-spin" />}
              {pricesBusy ? t('pricing.action.saving') : t('pricing.action.save')}
            </button>
          </SettingsActionRow>
          </div>
        </div>}
      </SettingsGroup>
      {modelsDevTarget && (
        <ModelsDevImportDialog
          modelKey={modelsDevTarget.modelKey}
          observedModel={modelsDevTarget.observedModel}
          tools={modelsDevTarget.tools}
          currentPrice={{
            input: typeof modelsDevTarget.config.input === 'number' ? modelsDevTarget.config.input : 1,
            output: typeof modelsDevTarget.config.output === 'number' ? modelsDevTarget.config.output : 3,
            cache_input: typeof modelsDevTarget.config.cache_input === 'number'
              ? modelsDevTarget.config.cache_input
              : (typeof modelsDevTarget.config.input === 'number' ? modelsDevTarget.config.input : 1) * 0.1,
            cache_write: typeof modelsDevTarget.config.cache_write === 'number'
              ? modelsDevTarget.config.cache_write
              : (typeof modelsDevTarget.config.input === 'number' ? modelsDevTarget.config.input : 1) * 1.25,
          }}
          pricesDirty={props.pricesDirty}
          saving={props.busy.prices}
          onClose={() => setModelsDevTarget(null)}
          onImport={props.onImportModelsDevPrice}
        />
      )}
    </SettingsSection>
  );
}
