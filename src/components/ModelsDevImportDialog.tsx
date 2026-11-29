import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { AlertTriangle, Check, Database, RefreshCw, Search, X } from 'lucide-react';
import type { ModelsDevCandidate, ModelsDevSearchResponse } from '../types';
import { focusWrapTarget } from '../utils/frontendContracts';
import { focusablesWithin } from './anchoredPopover';
import { t } from '../i18n';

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
  return typeof value === 'number' && Number.isFinite(value) ? `$${value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}` : '未提供';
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
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  const savingRef = useRef(saving);
  const wasSavingRef = useRef(saving);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    savingRef.current = saving;
    if (saving && !wasSavingRef.current) dialogRef.current?.focus();
    wasSavingRef.current = saving;
  }, [saving]);

  const selected = result?.candidates[selectedIndex] || null;
  const loading = loadingAction !== null;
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
    setError('');
    try {
      const response = await invoke<ModelsDevSearchResponse>('search_models_dev_prices', {
        model: normalized,
        tools,
        forceRefresh,
      });
      setResult(response);
      setSelectedIndex(0);
    } catch (requestError) {
      setResult(null);
      setError(String(requestError));
    } finally {
      setLoadingAction(null);
    }
  };

  useEffect(() => {
    void runSearch(false, true);
    // The initial lookup intentionally runs only when the pending model changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [observedModel]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (closeRef.current?.disabled ? dialogRef.current : closeRef.current)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!savingRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = closeRef.current?.closest('[role="dialog"]');
      if (!dialog) return;
      const focusable = focusablesWithin(dialog);
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const wrapTarget = focusWrapTarget(
        event.shiftKey ? 'backward' : 'forward',
        document.activeElement === first,
        document.activeElement === last,
      );
      if (wrapTarget === 'last') {
        event.preventDefault();
        last.focus();
      } else if (wrapTarget === 'first') {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus();
    };
  }, [modelKey, observedModel]);

  const confirmImport = async () => {
    if (!selected?.importable) return;
    if (await onImport(modelKey, selected)) onClose();
  };

  const dialog = (
    <div className="modal-overlay models-dev-overlay" onClick={() => !saving && onClose()}>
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
          <button ref={closeRef} className="modal-close" type="button" onClick={onClose} disabled={saving} aria-label={t('modelsDev.close')}>
            <X className="h-5 w-5" />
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
            <Search className={`h-4 w-4 ${loadingAction === 'search' ? 'animate-spin' : ''}`} />
            {loadingAction === 'search' ? t('modelsDev.search.busy') : t('modelsDev.search.label')}
          </button>
          <button
            className="ghost-inline"
            type="button"
            onClick={() => void runSearch(true)}
            disabled={loading || saving}
            aria-busy={loadingAction === 'refresh'}
            title={loadingAction === 'refresh' ? t('modelsDev.refresh.busyTitle') : t('modelsDev.refresh.title')}
          >
            <RefreshCw className={`h-4 w-4 ${loadingAction === 'refresh' ? 'animate-spin' : ''}`} />
            {loadingAction === 'refresh' ? t('modelsDev.refresh.busy') : t('modelsDev.refresh.label')}
          </button>
        </div>

        {error && <div className="models-dev-notice models-dev-notice-error" role="alert">{error}</div>}
        {result?.warning && <div className="models-dev-notice models-dev-notice-warning" role="status" aria-live="polite">{result.warning}</div>}
        {pricesDirty && (
          <div className="models-dev-notice models-dev-notice-warning">
            <AlertTriangle className="h-4 w-4" />
            {t('modelsDev.saveHint')}
          </div>
        )}

        <div className="models-dev-body">
          <div className="models-dev-results tl-scrollbar" aria-busy={loading}>
            {loading ? (
              <div className="models-dev-empty">
                <RefreshCw className="h-5 w-5 animate-spin" />
                {t('modelsDev.loading')}
              </div>
            ) : result && result.candidates.length > 0 ? (
              result.candidates.map((candidate, index) => (
                <button
                  key={`${candidate.providerId}:${candidate.modelId}`}
                  className={`models-dev-candidate ${selectedIndex === index ? 'selected' : ''}`}
                  type="button"
                  aria-pressed={selectedIndex === index}
                  onClick={() => setSelectedIndex(index)}
                  disabled={saving}
                >
                  <span className="models-dev-candidate-check">
                    {selectedIndex === index && <Check className="h-3.5 w-3.5" />}
                  </span>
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
              ))
            ) : result ? (
              <div className="models-dev-empty">{t('modelsDev.noMatches')}</div>
            ) : null}
          </div>

          <aside className="models-dev-preview">
            {selected ? (
              <>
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
                {estimatedFields.length > 0 && (
                  <div className="models-dev-inline-warning">
                    <AlertTriangle className="h-4 w-4" />
                    {t('modelsDev.missingFields', { fields: estimatedFields.join('、') })}
                  </div>
                )}
                {selected.hasTieredPricing && (
                  <div className="models-dev-inline-warning">
                    <AlertTriangle className="h-4 w-4" />
                    {t('modelsDev.tieredOnly')}
                  </div>
                )}
                {!selected.importable && (
                  <div className="models-dev-inline-warning danger">
                    {t('modelsDev.notImportable')}
                  </div>
                )}
              </>
            ) : (
              <div className="models-dev-empty">{t('modelsDev.pickCandidate')}</div>
            )}
          </aside>
        </div>

        <footer className="models-dev-footer">
          <div className="models-dev-cache-state">
            <Database className="h-4 w-4" />
            {result ? `${t('modelsDev.catalogAt', { at: new Date(result.fetchedAt).toLocaleString() })}${result.cacheStatus === 'stale' ? t('modelsDev.catalogStale') : ''}` : t('modelsDev.catalogMissing')}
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
              {saving && <RefreshCw className="h-4 w-4 animate-spin" />}
              {saving ? t('modelsDev.save.busy') : t('modelsDev.save.label')}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
