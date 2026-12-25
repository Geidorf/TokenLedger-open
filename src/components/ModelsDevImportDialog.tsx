import { userFacingErrorText } from '../utils/errorText';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { AlertTriangle, Database, LoaderCircle, RefreshCw, Search, X } from 'lucide-react';
import type { ModelsDevCandidate, ModelsDevSearchResponse } from '../types';
import { useAwaited } from '../hooks/useAwaited';
import { useModalDialogFocus } from '../hooks/useModalDialogFocus';
import { t } from '../i18n';
import { formatLocalDateTime } from '../utils/format';
import { ActionLabel, Tick } from './ActionLabel';
import { DisclosureNote } from './Disclosure';
import { useExitTransition } from '../hooks/useExitTransition';

type CurrentPrice = Record<'input' | 'output' | 'cache_input' | 'cache_write', number>;
type SearchAction = 'initial' | 'search' | 'refresh' | null;

interface ModelsDevImportDialogProps {
  modelKey: string;
  observedModel: string;
  tools: string[];
  currentPrice: CurrentPrice;
  pricesDirty: boolean;
  saving: boolean;
  onClose: () => void;
  onImport: (modelKey: string, candidate: ModelsDevCandidate) => Promise<boolean>;
}

const PRICE_ROWS = [
  { key: 'input', currentKey: 'input', get label() { return t('modelsDev.field.input'); } },
  { key: 'output', currentKey: 'output', get label() { return t('modelsDev.field.output'); } },
  { key: 'cacheInput', currentKey: 'cache_input', get label() { return t('modelsDev.field.cacheInput'); } },
  { key: 'cacheWrite', currentKey: 'cache_write', get label() { return t('modelsDev.field.cacheWrite'); } },
] as const;

function formatPrice(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? `$${value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}` : t('modelsDev.priceMissing');
}

export function ModelsDevImportDialog({
  modelKey,
  observedModel,
  tools,
  currentPrice,
  pricesDirty,
  saving,
  onClose,
  onImport,
}: ModelsDevImportDialogProps) {
  const [query, setQuery] = useState(observedModel);
  const [result, setResult] = useState<ModelsDevSearchResponse | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loadingAction, setLoadingAction] = useState<SearchAction>('initial');
  const [error, setError] = useState('');
  const { dialogRef } = useModalDialogFocus({
    onEscape: () => { if (!saving) onClose(); },
    // 保存中关闭按钮是禁用的，焦点改落在对话框本身。
    initialFocus: '.modal-close:not(:disabled)',
    resetKey: JSON.stringify([modelKey, observedModel]),
  });
  const wasSavingRef = useRef(saving);
  const overlayRef = useRef<HTMLDivElement>(null);
  useExitTransition(overlayRef);

  useEffect(() => {
    if (saving && !wasSavingRef.current) dialogRef.current?.focus();
    wasSavingRef.current = saving;
  }, [saving, dialogRef]);

  const selected = result?.candidates[selectedIndex] || null;
  const loading = loadingAction !== null;
  // 第一次还没有目录可看；之后再搜、再刷新，左右两栏先留着上一次的结果，等久了才变淡。
  const firstRead = loading && !result;
  const arrive = useAwaited(firstRead) ? 'tl-arrive' : undefined;
  const estimatedFields = useMemo(() => {
    if (!selected) return [];
    return [
      selected.cacheInput == null ? t('modelsDev.field.cacheInput') : null,
      selected.cacheWrite == null ? t('modelsDev.field.cacheWrite') : null,
    ].filter((field): field is string => !!field);
  }, [selected]);

  const runSearch = async (forceRefresh = false, isInitialLoad = false) => {
    if (!isInitialLoad && (loading || saving)) return;
    const normalized = query.trim();
    if (!normalized) {
      setError(t('modelsDev.error.queryRequired'));
      return;
    }
    setLoadingAction(isInitialLoad ? 'initial' : forceRefresh ? 'refresh' : 'search');
    try {
      const response = await invoke<ModelsDevSearchResponse>('search_models_dev_prices', {
        model: normalized,
        tools,
        forceRefresh,
      });
      setResult(response);
      setError('');
      setSelectedIndex(0);
    } catch (requestError) {
      setResult(null);
      setError(userFacingErrorText(requestError));
    } finally {
      setLoadingAction(null);
    }
  };

  useEffect(() => {
    void runSearch(false, true);
    // The initial lookup intentionally runs only when the pending model changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [observedModel]);

  const confirmImport = async () => {
    if (!selected?.importable) return;
    if (await onImport(modelKey, selected)) onClose();
  };

  const dialog = (
    <div ref={overlayRef} className="modal-overlay models-dev-overlay" onClick={() => !saving && onClose()}>
      <section
        ref={dialogRef}
        className="modal-content models-dev-dialog tl-scrollbar"
        role="dialog"
        aria-modal="true"
        aria-labelledby="models-dev-dialog-title"
        tabIndex={-1}
        aria-busy={saving || loading}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal-header models-dev-header">
          <div>
            <div className="models-dev-eyebrow">MODELS.DEV PRICE IMPORT</div>
            <h2 className="modal-title models-dev-title" id="models-dev-dialog-title">{t('modelsDev.title')}</h2>
            <p className="modal-subtitle">
              {t('modelsDev.subtitle.before')}<code>{observedModel}</code>{t('modelsDev.subtitle.after')}
            </p>
          </div>
          <button className="modal-close" type="button" onClick={onClose} disabled={saving} aria-label={t('modelsDev.close')}>
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="models-dev-search-row">
          <div className="models-dev-search-input-wrap">
            <Search className="h-4 w-4" />
            <input
              className="models-dev-search-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void runSearch(false);
                }
              }}
              disabled={loading || saving}
              aria-label={t('modelsDev.search.aria')}
            />
          </div>
          <button
            className="secondary-inline"
            type="button"
            onClick={() => void runSearch(false)}
            disabled={loading || saving}
            aria-busy={loadingAction === 'search'}
            title={loadingAction === 'search' ? t('modelsDev.search.busyTitle') : t('modelsDev.search.title')}
          >
            <ActionLabel icon={Search} now={loadingAction === 'search' && { text: t('modelsDev.search.busy') }}>{t('modelsDev.search.label')}</ActionLabel>
          </button>
          <button
            className="ghost-inline"
            type="button"
            onClick={() => void runSearch(true)}
            disabled={loading || saving}
            aria-busy={loadingAction === 'refresh'}
            title={loadingAction === 'refresh' ? t('modelsDev.refresh.busyTitle') : t('modelsDev.refresh.title')}
          >
            <ActionLabel icon={RefreshCw} now={loadingAction === 'refresh' && { text: t('modelsDev.refresh.busy') }}>{t('modelsDev.refresh.label')}</ActionLabel>
          </button>
        </div>

        <DisclosureNote className="models-dev-notice models-dev-notice-error" role="alert">{error}</DisclosureNote>
        <DisclosureNote className="models-dev-notice models-dev-notice-warning" role="status">{result?.warning}</DisclosureNote>
        <DisclosureNote className="models-dev-notice models-dev-notice-warning">
          {pricesDirty && <><AlertTriangle className="h-4 w-4" />{t('modelsDev.saveHint')}</>}
        </DisclosureNote>

        <div className="models-dev-body tl-held" data-held={(loading && !firstRead) || undefined}>
          <div className="models-dev-results tl-scrollbar" aria-busy={loading}>
            {firstRead ? (
              <div className="models-dev-empty tl-late" role="status">
                <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" />
                {t('modelsDev.loading')}
              </div>
            ) : result && result.candidates.length > 0 ? (
              <div className={arrive}>{result.candidates.map((candidate, index) => (
                <button
                  key={`${candidate.providerId}:${candidate.modelId}`}
                  className={`models-dev-candidate tl-row ${selectedIndex === index ? 'selected' : ''}`}
                  type="button"
                  aria-pressed={selectedIndex === index}
                  onClick={() => setSelectedIndex(index)}
                  disabled={saving}
                >
                  <span className="models-dev-candidate-check"><Tick on={selectedIndex === index} /></span>
                  <span className="models-dev-candidate-main">
                    <span className="models-dev-candidate-title">
                      <strong title={candidate.modelName}>{candidate.modelName}</strong>
                      <span>{candidate.providerName}</span>
                    </span>
                    <code title={candidate.modelId}>{candidate.modelId}</code>
                    <span className="models-dev-match-reason">{candidate.matchReason}</span>
                  </span>
                  <span className="models-dev-candidate-cost">
                    <strong>{formatPrice(candidate.input)} / {formatPrice(candidate.output)}</strong>
                    <small>{t('modelsDev.pairHint')}</small>
                    {!candidate.importable && <em>{t('modelsDev.incomplete')}</em>}
                  </span>
                </button>
              ))}</div>
            ) : result ? (
              <div className="models-dev-empty">{t('modelsDev.noMatches')}</div>
            ) : null}
          </div>

          <aside className="models-dev-preview">
            {selected ? (
              <div className={arrive ? `models-dev-comparison ${arrive}` : 'models-dev-comparison'}>
                <div className="models-dev-preview-heading">
                  <div>
                    <span>{t('modelsDev.compare', { provider: selected.providerName })}</span>
                    <strong title={selected.modelName}>{selected.modelName}</strong>
                    <code className="models-dev-preview-model-id" title={selected.modelId}>{selected.modelId}</code>
                  </div>
                  {selected.lastUpdated && <small>{t('modelsDev.updatedAt', { at: selected.lastUpdated })}</small>}
                </div>
                <div className="models-dev-price-grid">
                  <div className="models-dev-price-grid-head">{t('modelsDev.grid.project')}</div>
                  <div className="models-dev-price-grid-head">{t('modelsDev.grid.current')}</div>
                  <div className="models-dev-price-grid-head">{t('modelsDev.grid.imported')}</div>
                  {PRICE_ROWS.map((row) => {
                    const imported = selected[row.key];
                    return (
                      <div className="models-dev-price-row" key={row.key}>
                        <span>{row.label}</span>
                        <span>{formatPrice(currentPrice[row.currentKey])}</span>
                        <strong className={imported == null ? 'estimated' : ''}>
                          {imported == null ? t('modelsDev.estimated', { price: formatPrice(currentPrice[row.currentKey]) }) : formatPrice(imported)}
                        </strong>
                      </div>
                    );
                  })}
                </div>
                <DisclosureNote className="models-dev-inline-warning">
                  {estimatedFields.length > 0 && (
                    <>
                      <AlertTriangle className="h-4 w-4" />
                      {t('modelsDev.missingFields', { fields: estimatedFields.join(t('modelsDev.missingFieldSeparator')) })}
                    </>
                  )}
                </DisclosureNote>
                <DisclosureNote className="models-dev-inline-warning">
                  {selected.hasTieredPricing && (
                    <>
                      <AlertTriangle className="h-4 w-4" />
                      {t('modelsDev.tieredOnly')}
                    </>
                  )}
                </DisclosureNote>
                <DisclosureNote className="models-dev-inline-warning danger">{!selected.importable && t('modelsDev.notImportable')}</DisclosureNote>
              </div>
            ) : !firstRead && (
              <div className="models-dev-empty">{t('modelsDev.pickCandidate')}</div>
            )}
          </aside>
        </div>

        <footer className="models-dev-footer">
          <div className="models-dev-cache-state">
            <Database className="h-4 w-4" />
            {result ? `${t('modelsDev.catalogAt', { at: formatLocalDateTime(result.fetchedAt) })}${result.cacheStatus === 'stale' ? t('modelsDev.catalogStale') : ''}` : !loading && t('modelsDev.catalogMissing')}
          </div>
          <div className="models-dev-footer-actions">
            <button className="ghost-inline" type="button" onClick={onClose} disabled={saving}>{t('modelsDev.cancel')}</button>
            <button
              className="primary-inline"
              type="button"
              onClick={() => void confirmImport()}
              disabled={!selected?.importable || saving || loading}
              aria-busy={saving}
              title={saving ? t('modelsDev.save.busyTitle') : t('modelsDev.save.title')}
            >
              <ActionLabel now={saving && { text: t('modelsDev.save.busy') }}>{t('modelsDev.save.label')}</ActionLabel>
            </button>
          </div>
        </footer>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
