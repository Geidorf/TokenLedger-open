import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, Copy, Download, FileText, Image as ImageIcon, RefreshCw, ShieldCheck, X } from 'lucide-react';
import '../styles/shareCardModal.css';
import { ActionLabel, Tick } from './ActionLabel';
import { DisclosureNote } from './Disclosure';
import { Switch } from './Switch';
import { TokenLedgerIcon } from './brand/TokenLedgerIcon';
import type { CustomDateRange, DataScope, RangeKey, StatsData } from '../types';
import type { ShareLayoutKey } from '../utils/shareSummary';
import { formatEstimatedUsd, formatNum, formatTokens } from '../utils/format';
import { buildShareSummary, COSTS_HIDDEN_NOTE, SHARE_DATA_UNAVAILABLE } from '../utils/shareSummary';
import { focusablesWithin } from '../utils/focusTrap';
import { motionTiming } from '../utils/motion';
import { useModalDialogFocus } from '../hooks/useModalDialogFocus';
import { useExitTransition } from '../hooks/useExitTransition';
import { downloadVisualDigest } from '../utils/reportExport';
import { t } from '../i18n';
import {
  SHARE_LAYOUTS,
  shareLayoutText,
  copyShareCardToClipboard,
  downloadShareCardImage,
  ensureShareCardAssetsReady,
  renderShareCardToCanvas,
  shareCardCostFacts,
} from '../utils/shareCardRenderer';

interface ShareCardModalProps {
  onClose: () => void;
  stats: StatsData;
  range: RangeKey;
  /** range === 'custom' 时的日期闭区间；仅用于「导出 HTML 简报」的标题与文件名（T10.163）。 */
  customRange?: CustomDateRange | null;
  scope: DataScope;
  /** 年度回顾所说的公历年；给了它就只出海报，HTML 在报告页导出。 */
  year?: number;
  appVersion?: string;
  onNotify?: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

function buildSharePreviewAriaLabel({
  stats,
  range,
  scope,
  year,
  layout,
  hideCosts,
}: Pick<ShareCardModalProps, 'stats' | 'range' | 'scope' | 'year'> & {
  layout: ShareLayoutKey;
  hideCosts: boolean;
}): string {
  const summary = buildShareSummary({ stats, range, scope, year, hideCosts });
  const layoutName = shareLayoutText(layout).name;
  // T10.154 D55：可访问摘要读全称，不可得不读成 $0。
  const costLabel = hideCosts
    ? COSTS_HIDDEN_NOTE
    : summary.totalCostUsd === null
      ? t('shareCard.costUnavailable')
      : t('shareCard.costLine', { amount: formatEstimatedUsd(summary.totalCostUsd) });
  const boundaryNotes = summary.boundaryNotes.filter((note) => note !== COSTS_HIDDEN_NOTE);
  const parts = [
    t('shareCard.pair', { first: layoutName, second: summary.title }),
    t('shareCard.pair', { first: summary.periodLabel, second: summary.sourceLabel }),
    t('shareCard.tokenLine', { tokens: formatTokens(summary.effectiveTokens), count: formatNum(summary.totalRequests) }),
    costLabel,
  ];
  if (boundaryNotes.length > 0) parts.push(t('shareCard.boundaryNote', { notes: boundaryNotes.join(t('shareCard.listSeparator')) }));
  return t('shareCard.sentences', { parts: parts.join(t('shareCard.sentenceSeparator')) });
}

/**
 * 弹窗的 Tab 顺序：所有看得见的控件，五个布局选项各占一站。
 *
 * 页脚还有一份只在窄屏显示的隐私开关，桌面端由样式隐藏，不能进键盘循环。
 */
function visibleControls(dialog: HTMLElement): HTMLElement[] {
  const candidates = focusablesWithin(dialog).filter((element) => {
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
  // jsdom 没有布局，所有盒子都是空的；至少有一个控件量得到盒子时才按盒子判断。
  const rendered = candidates.filter((element) => element.getClientRects().length > 0);
  return rendered.length > 0 ? rendered : candidates;
}

/** 眼前的改动画到屏幕上以后。 */
const painted = () => new Promise<void>((resolve) => { requestAnimationFrame(() => window.setTimeout(resolve)); });

/** 新海报盖在旧的上面淡入，盖满了才撤掉旧的：中间没有空白，连着换也从当前画面接着走。 */
function layPoster(stage: HTMLElement, poster: HTMLCanvasElement) {
  const covered = [...stage.children];
  stage.append(poster);
  const uncover = () => { for (const old of covered) old.remove(); };
  const timing = motionTiming();
  if (!timing) {
    uncover();
    return;
  }
  for (const old of covered) old.setAttribute('aria-hidden', 'true');
  poster.animate([{ opacity: 0 }, { opacity: 1 }], timing).onfinish = uncover;
}

export function ShareCardModal({
  onClose,
  stats,
  range,
  customRange = null,
  scope,
  year,
  appVersion,
  onNotify,
}: ShareCardModalProps) {
  const [layout, setLayout] = useState<ShareLayoutKey>('scorecard');
  const [hideCosts, setHideCosts] = useState(true);
  const [copied, setCopied] = useState(false);
  const [exportAction, setExportAction] = useState<'copy' | 'download' | null>(null);
  // 上一次复制、保存或导出的结果，写在按钮旁边。
  const [result, setResult] = useState<{ failed: boolean; message: string } | null>(null);
  const openRef = useRef(false);
  // 上一次画的结果：画好了、没画成的原因，还没画过时为空。重画期间它一直留着。
  const [preview, setPreview] = useState<{ error?: string } | null>(null);
  const [drawing, setDrawing] = useState(true);
  const [previewRetry, setPreviewRetry] = useState(0);
  const exporting = exportAction !== null;
  const layoutKeys = Object.keys(SHARE_LAYOUTS) as ShareLayoutKey[];
  const copiedTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  const layoutButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const { dialogRef, cancelRef: closeButtonRef } = useModalDialogFocus<HTMLDivElement>({
    onEscape: onClose,
    tabSequence: visibleControls,
  });
  useExitTransition(dialogRef);

  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);

  // 提示条在弹窗之下，看不全：结果写在弹窗里，弹窗已经关掉时才改用提示。
  const showResult = (message: string, failed = false) => {
    if (openRef.current) setResult({ failed, message });
    else onNotify?.(failed ? 'error' : 'success', message);
  };

  // 换了版式或费用开关，上一次的结果说的就不是眼前这张图了。
  const chooseLayout = (next: ShareLayoutKey) => { setLayout(next); setResult(null); };
  const chooseHideCosts = (next: boolean) => { setHideCosts(next); setResult(null); };

  // Preview and export share the exact same Canvas renderer.
  useEffect(() => {
    const stage = previewContainerRef.current;
    if (!stage) return;
    let cancelled = false;
    setDrawing(true);
    const drawPreview = async () => {
      try {
        // 画一张要占住主线程几十毫秒，先让按下的那一项亮起来。
        await Promise.all([ensureShareCardAssetsReady(layout), painted()]);
        if (cancelled) return;
        const canvas = renderShareCardToCanvas({
          stats,
          range,
          scope,
          year,
          layout,
          hideCosts,
          appVersion,
        });
        canvas.className = 'share-modal-canvas-preview';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', buildSharePreviewAriaLabel({ stats, range, scope, year, layout, hideCosts }));
        layPoster(stage, canvas);
        setPreview({});
      } catch (error) {
        if (cancelled) return;
        const dataUnavailable = error instanceof Error && error.message === SHARE_DATA_UNAVAILABLE;
        stage.replaceChildren();
        setPreview({ error: dataUnavailable ? t(SHARE_DATA_UNAVAILABLE) : t('shareCard.assetsFailed') });
      }
      setDrawing(false);
    };
    void drawPreview();
    return () => { cancelled = true; };
  }, [stats, range, scope, year, layout, hideCosts, appVersion, previewRetry]);

  // T10.154 D56：按当前布局写这张图实际画了哪些费用，取代原先笼统的提示；简报沿用同一开关。
  let currentSummary: ReturnType<typeof buildShareSummary> | null = null;
  try { currentSummary = buildShareSummary({ stats, range, scope, year, hideCosts }); } catch { /* Invalid core values must not crash the dialog. */ }
  const posterCostFacts = hideCosts || !currentSummary ? [] : shareCardCostFacts(layout, currentSummary);
  const posterCostNote = posterCostFacts.length > 0 ? t('shareCard.costFacts.included', { items: posterCostFacts.join(t('shareCard.listSeparator')) }) : t('shareCard.costFacts.excluded');
  const exposedCostNote = year === undefined ? t('shareCard.costFacts.html', { base: posterCostNote }) : posterCostNote;

  const handleCopy = async () => {
    setExportAction('copy');
    setResult(null);
    try {
      const success = await copyShareCardToClipboard({
        stats,
        range,
        scope,
        year,
        layout,
        hideCosts,
        appVersion,
      });
      if (success) {
        setCopied(true);
        showResult(t('shareCard.copied'));
        window.clearTimeout(copiedTimer.current);
        copiedTimer.current = window.setTimeout(() => setCopied(false), 2500);
      } else {
        showResult(t('shareCard.copyFailedSave'), true);
      }
    } catch {
      showResult(t('shareCard.copyFailedRetry'), true);
    } finally {
      setExportAction(null);
    }
  };

  const handleDownload = async () => {
    setExportAction('download');
    setResult(null);
    try {
      await downloadShareCardImage({
        stats,
        range,
        scope,
        year,
        layout,
        hideCosts,
        appVersion,
      });
      // <a download> 只能确认已发起，无法获知下载目录写入是否成功。
      showResult(t('shareCard.downloadStarted'));
    } catch {
      showResult(t('shareCard.imageFailed'), true);
    } finally {
      setExportAction(null);
    }
  };

  // Q11：可留档的 HTML 简报现在从分享弹窗直接导出，沿用同一份 stats/range/scope
  // 与当前隐私开关，不再要求用户先去设置页找入口（原入口已从 DataHelpSection 移除）。
  const handleExportDigest = () => {
    const exported = downloadVisualDigest({
      stats,
      range,
      customRange,
      layout,
      scope,
      appVersion: appVersion ?? '',
      hideCosts,
    });
    showResult(exported ? t('shareCard.htmlStarted') : t('shareCard.htmlFailed'), !exported);
  };

  const handleLayoutKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const currentIndex = layoutKeys.indexOf(layout);
    if (currentIndex < 0) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % layoutKeys.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + layoutKeys.length) % layoutKeys.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = layoutKeys.length - 1;
    }
    if (nextIndex === null || nextIndex === currentIndex) return;

    event.preventDefault();
    chooseLayout(layoutKeys[nextIndex]);
    requestAnimationFrame(() => layoutButtonRefs.current[nextIndex]?.focus());
  };

  const privacyId = useId();
  /** 整行都能按；宽窗在右栏、窄窗在页脚各有一份，由样式二选一。 */
  const renderPrivacyToggle = (place: 'panel' | 'footer') => (
    <label className={`share-privacy-toggle${place === 'footer' ? ' share-privacy-toggle-footer' : ''}${exporting ? '' : ' tl-row'}`}>
      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
      <span>
        <strong id={`${privacyId}-${place}-label`}>{t('shareCard.privacy.hideCosts')}</strong>
        <small id={`${privacyId}-${place}-hint`}>{t(year === undefined ? 'shareCard.privacy.hint' : 'shareCard.privacy.posterHint')}</small>
      </span>
      <Switch
        aria-labelledby={`${privacyId}-${place}-label`}
        aria-describedby={`${privacyId}-${place}-hint`}
        checked={hideCosts}
        disabled={exporting}
        onChange={chooseHideCosts}
      />
    </label>
  );

  return (
    <div
      ref={dialogRef}
      className="share-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      aria-busy={exporting || undefined}
    >
      <div className="share-modal-surface">
        <header className="share-modal-header">
          <div className="share-modal-title-wrap">
            <div className="share-modal-icon">
              <TokenLedgerIcon className="h-4 w-4" />
            </div>
            <div>
              <h2 id="share-modal-title" className="share-modal-title">{t('shareCard.dialogTitle')}</h2>
            </div>
          </div>
          <button ref={closeButtonRef} className="modal-close" type="button" onClick={onClose} aria-label={t('shareCard.close')}>
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="share-modal-body">
          {/* Left Canvas Preview */}
          <div className="share-modal-preview-wrapper" aria-busy={drawing}>
            <div className="share-modal-preview-stage tl-held" data-held={(drawing && preview !== null) || undefined} ref={previewContainerRef}>
              {/* Canvas dynamically attached here */}
            </div>
            {!preview && (
              <div className="share-preview-state tl-late" role="status">
                {t('shareCard.previewGenerating')}
              </div>
            )}
            {preview?.error && (
              <div className="share-preview-state share-preview-error tl-arrive" role="alert">
                <strong>{t('shareCard.previewUnavailable')}</strong>
                <span>{preview.error}</span>
                <button
                  type="button"
                  className="secondary-action share-preview-retry"
                  onClick={() => setPreviewRetry((value) => value + 1)}
                  disabled={exporting || drawing}
                >
                  <ActionLabel icon={RefreshCw} now={drawing && { text: t('shareCard.previewGenerating') }}>{t('shareCard.previewRetry')}</ActionLabel>
                </button>
              </div>
            )}
          </div>

          {/* Right Controls */}
          <div className="share-modal-controls">
            <div className="share-modal-section">
              <span className="share-modal-label">{t('shareCard.layout')}</span>
              <div className="share-layout-selector" role="radiogroup" aria-label={t('shareCard.layout')}>
                {layoutKeys.map((key, index) => {
                  const active = layout === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      className={`share-layout-btn ${active ? 'is-active' : ''} is-${key}`}
                      onClick={() => chooseLayout(key)}
                      onKeyDown={handleLayoutKeyDown}
                      ref={(element) => { layoutButtonRefs.current[index] = element; }}
                      disabled={exporting}
                    >
                      <span className="share-layout-index" aria-hidden="true"><span>{index + 1}</span><Tick on={active} strokeWidth={3} /></span>
                      <span className="share-layout-copy">
                        <strong>{shareLayoutText(key).name}</strong>
                        <small>{shareLayoutText(key).description}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="share-modal-section share-privacy-section">
              <span className="share-modal-label">{t('shareCard.privacy')}</span>
              {renderPrivacyToggle('panel')}
            </div>

            <div className="share-modal-tip">
              <ImageIcon className="h-4 w-4 text-accent" aria-hidden="true" />
              <span>{t('shareCard.privacyDetail')}</span>
            </div>
          </div>
        </div>
        <footer className="share-modal-footer">
          <div className="share-export-notes">
            {/* 播报区一直在页面上，读屏才会念出后来写进去的字；看得见的进度写在按钮上。 */}
            <div className="share-export-status" role="status">
              {exportAction && (
                <span className="sr-only">{t(exportAction === 'copy' ? 'shareCard.action.copying' : 'shareCard.action.rendering')}</span>
              )}
              <DisclosureNote>{!result?.failed && result?.message}</DisclosureNote>
            </div>
            <DisclosureNote className="share-export-status is-error" role="alert">{result?.failed && result.message}</DisclosureNote>
            <p
              id="share-privacy-export-summary"
              className={`share-export-privacy ${hideCosts ? 'is-safe' : 'is-exposed'}`}
              aria-live="polite"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{hideCosts ? t('shareCard.footer.hidden') : exposedCostNote}</span>
            </p>
          </div>
          <div className="share-privacy-mobile">
            {renderPrivacyToggle('footer')}
          </div>
          <div className="share-modal-actions">
            <button
              type="button"
              className="primary-action share-action-copy"
              onClick={handleCopy}
              disabled={exporting || !currentSummary}
              aria-busy={exportAction === 'copy'}
              aria-describedby="share-privacy-export-summary"
            >
              <ActionLabel
                icon={Copy}
                now={copied ? { text: t('shareCard.action.copied'), icon: Check } : exportAction === 'copy' && { text: t('shareCard.action.copying') }}
              >
                {t('shareCard.action.copy')}
              </ActionLabel>
            </button>

            <button
              type="button"
              className="secondary-action share-action-download"
              onClick={handleDownload}
              disabled={exporting || !currentSummary}
              aria-busy={exportAction === 'download'}
              aria-describedby="share-privacy-export-summary"
            >
              <ActionLabel icon={Download} now={exportAction === 'download' && { text: t('shareCard.action.rendering') }}>{t('shareCard.action.save')}</ActionLabel>
            </button>

            {year === undefined && (
              <button
                type="button"
                className="secondary-action share-action-digest"
                onClick={handleExportDigest}
                disabled={exporting || !currentSummary}
                aria-describedby="share-privacy-export-summary"
              >
                <FileText className="h-4 w-4" />
                <span>{t('shareCard.action.html')}</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

export default ShareCardModal;
