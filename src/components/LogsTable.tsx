import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AlertCircle, ArrowUp, CalendarDays, Check, ChevronDown, ChevronRight, Copy, Download, Filter, FolderSearch, History, LoaderCircle, Monitor, RefreshCw, RotateCcw, Search, SearchX, Undo2, X } from 'lucide-react';
import { ActionLabel, IconSwap, SpinIcon } from './ActionLabel';
import { Disclosure, DisclosureChevron, DisclosureRow } from './Disclosure';
import { InfoTip } from './InfoTip';
import { EmptyState } from './EmptyState';
import type { CustomDateRange, DataScope, DayDrillCopy, DetailFilters, EntityKind, LogHistoryItem, RangeKey, UsageDetailsResponse } from '../types';
import { colorForTool, effectiveTokenTotal, isEstimatedLogItem, toolColorMap } from '../types';
import { CACHE_METRIC_LABEL_KEY, cacheDetailMetrics, provenCacheReuse } from '../utils/cacheDisplay';
import { detailGranularityLabel, rowGranularityLabel } from '../utils/detailGranularity';
import { toolDisplayName } from '../utils/toolDisplayName';
import { formatCacheReuse, formatEstimatedUsd, formatLatency, formatLocalDateTime, formatNum, formatTokens, splitCostAtCents } from '../utils/format';
import { outputTokensPerSecond } from '../utils/usageSplit';
import { rangeControlLabel } from '../utils/rangeDisplay';
import { useAwaited } from '../hooks/useAwaited';
import { useDisclosure } from '../hooks/useDisclosure';
import { useExitTransition } from '../hooks/useExitTransition';
import { useHeldScroll } from '../hooks/useHeldScroll';
import { useMovedItems } from '../hooks/useMovedItems';
import { useTheme } from '../hooks/useTheme';
import { FilterMultiSelect } from './FilterMultiSelect';
import { BrandIcon } from './brand/BrandIcon';
import { recordSourceLabelKey } from './usage/usageSummary';
import SessionAnalysisDrawer from './SessionAnalysisDrawer';
import type { SessionAnalysisRecord } from '../types/sessionAnalysis';
import { ContextComposition } from './usage/ContextComposition';
import { isRealSessionId, openSessionDetail } from '../features/sessionDetail/sessionDetailRoute';
import { CountBadge } from './CountBadge';
import '../styles/overviewDrill.css';
import './usage/detailFilters.css';
import { getLang, t, useLang } from '../i18n';
import { prefersReducedMotion } from '../utils/motion';
import { isFar } from '../utils/scrollToElement';

type SessionCopyState = {
  id: string;
  status: 'copying' | 'retrying' | 'copied' | 'failed';
};

interface LogsTableProps {
  details: UsageDetailsResponse | null;
  filters: DetailFilters;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  scope: DataScope;
  range: RangeKey;
  customRange?: CustomDateRange | null;
  onFilterChange: (key: keyof DetailFilters, value: string | string[]) => void;
  onClearFilters: () => void;
  onRetry: () => void;
  onLoadMore: () => void;
  onOpenEntity: (kind: EntityKind, name: string, tool?: string) => void;
  /** 从总览下钻来的单日复盘：显示正在查看的日期与“返回原范围”入口（审计 P0-1）。 */
  dayDrill?: DayDrillCopy | null;
  onReturnFromDayDrill?: () => void;
  /** 作为用量 · 请求子页渲染时为 true：页面标题已由用量页给出，这里只留读屏与焦点落点。 */
  hasPageTitle?: boolean;
  /** 导出当前范围与筛选下的全部行为 CSV（不只是已加载的页）；不传则不显示入口。 */
  /** 后台读到的新第一页；`null` 表示没有新内容。 */
  update?: UsageDetailsResponse | null;
  onApplyUpdate?: () => void;
  onExportCsv?: () => void;
  exporting?: boolean;
  /** The local ledger has no rows at all: the empty state offers a scan instead of clearing filters. */
  ledgerEmpty?: boolean;
  onScan?: () => void;
  scanBusy?: boolean;
}

export interface DetailActionCopy {
  busy: boolean;
  label: string;
  ariaLabel: string;
}

export function detailActionCopy(action: 'retry' | 'search' | 'loadMore', busy: boolean): DetailActionCopy {
  if (action === 'retry') {
    return busy
      ? { busy: true, label: t('logs.loading'), ariaLabel: t('logs.retry.busyAria') }
      : { busy: false, label: t('logs.retry.label'), ariaLabel: t('logs.retry.aria') };
  }
  if (action === 'search') {
    return busy
      ? { busy: true, label: t('logs.search.busy'), ariaLabel: t('logs.search.busyAria') }
      : { busy: false, label: t('logs.search.label'), ariaLabel: t('logs.search.aria') };
  }
  return busy
    ? { busy: true, label: t('logs.more.busy'), ariaLabel: t('logs.more.busyAria') }
    : { busy: false, label: t('logs.more.label'), ariaLabel: t('logs.more.aria') };
}

// 解析失败时回显原始串（明细表宁可显示脏数据也不隐藏行）；格式化本身归 format.ts。
function formatTimestamp(value: string) {
  return formatLocalDateTime(value, getLang(), 'compact', value);
}

/** 每行的回调：父组件里用 ref 取最新值，对象本身一直不变，行组件的 memo 才不会被它打破。 */
interface LogRowActions {
  toggleExpanded: (rowKey: string) => void;
  openEntity: (kind: EntityKind, name: string, tool?: string) => void;
  toggleMachine: (machine: string) => void;
  analyze: (record: SessionAnalysisRecord) => void;
  copySession: (sessionId: string) => void;
}

interface LogRowProps {
  log: LogHistoryItem;
  rowKey: string;
  /** 后台刚读到的新行，出现时短暂高亮。 */
  fresh: boolean;
  expanded: boolean;
  toolColor: string;
  machineSelected: boolean;
  singleToolFilter: string | null;
  scope: DataScope;
  detailsGranularity: UsageDetailsResponse['granularity'];
  sessionCopyStatus: SessionCopyState['status'] | null;
  actions: LogRowActions;
}

/** 金额列按小数点对齐：两位小数之后的位数放进固定宽度的尾巴里（见 `splitCostAtCents`）。 */
function CostCell({ text }: { text: string }) {
  const { head, tail } = splitCostAtCents(text);
  // 「不可得」这类不是金额的写法没有小数点可对，原样右对齐。
  if (!/\.\d{2}/u.test(head)) return <>{text}</>;
  // 尾巴为空时两段连起来就是完整金额；有尾巴时给读屏一份没被拆开的写法。
  return (
    <span className="cost-aligned">
      {tail && <span className="sr-only">{text}</span>}
      <span aria-hidden={tail ? true : undefined}>{head}</span>
      <span className="cost-aligned-tail" aria-hidden="true">{tail}</span>
    </span>
  );
}

function logRowKey(log: Pick<LogHistoryItem, 'id' | 'sessionId' | 'timestamp'>): string {
  return `${log.id}-${log.sessionId}-${log.timestamp}`;
}

/** 展开行里的内容；收着的行不画它。 */
function LogRowDetail({ log, scope, detailsGranularity, sessionCopyStatus, actions }: Pick<LogRowProps, 'log' | 'scope' | 'detailsGranularity' | 'sessionCopyStatus' | 'actions'>) {
  useLang();
  const copied = sessionCopyStatus === 'copied';
  const copying = sessionCopyStatus === 'copying' || sessionCopyStatus === 'retrying';
  // 再试一次期间，上一次没成的说明还写着，有了结果再换。
  const copyFailed = sessionCopyStatus === 'failed' || sessionCopyStatus === 'retrying';
  return (
    <>
      <div className="log-detail-grid">
        <div><span>{t('logs.detail.input')}</span><strong>{formatNum(log.inputTokens)}</strong></div>
        <div><span>{t('logs.detail.output')}</span><strong>{formatNum(log.outputTokens)}</strong></div>
        {cacheDetailMetrics(log).map((metric) => (
          <div key={metric.kind}>
            <span>{t(CACHE_METRIC_LABEL_KEY[metric.kind])}</span>
            <strong>{formatNum(metric.tokens)}</strong>
          </div>
        ))}
        {(() => {
          const hit = provenCacheReuse(log);
          return hit === null ? null : <div><span>{t('logs.cacheHit')}</span><strong>{formatCacheReuse(hit)}</strong></div>;
        })()}
        {(() => {
          const speed = outputTokensPerSecond(log.outputTokens, log.latencyMs);
          return log.latencyMs ? (
            <>
              <div><span>{t('logs.detail.latency')}</span><strong>{formatLatency(log.latencyMs)}</strong></div>
              {speed !== null && <div title={t('logs.speed.title')}><span>{t('logs.speed')}</span><strong>{speed.toFixed(1)} tok/s</strong></div>}
            </>
          ) : null;
        })()}
        <div><span>{t('logs.records')}</span><strong>{formatNum(log.requests || 1)}</strong></div>
        <div><span>{t('logs.detail.granularity')}</span><strong>{rowGranularityLabel(log, { granularity: detailsGranularity })}</strong></div>
        <div><span>{t('logs.detail.source')}</span><strong>{t(recordSourceLabelKey(log))}</strong></div>
        {log.provider && <div className="log-detail-wide"><span>{t('logs.detail.provider')}</span><code title={log.provider}>{log.provider}</code></div>}
        <div className="log-detail-wide"><span>{t('logs.detail.modelId')}</span><code title={log.model}>{log.model}</code></div>
        {scope === 'local' && (
          <div className="log-detail-wide"><span>Session ID</span><code title={log.sessionId || '—'}>{log.sessionId || '—'}</code></div>
        )}
        <div className="log-detail-wide"><span>{t('logs.detail.fullTime')}</span><code title={log.timestamp}>{log.timestamp}</code></div>
        <ContextComposition log={log} />
      </div>
      <div className="log-detail-actions">
        <span className="flex flex-wrap items-center gap-2">
          {scope === 'local' && isRealSessionId(log.sessionId) && (
            <button className="ghost-inline" type="button" aria-label={t('sessionDetail.openAria', { id: log.sessionId })} onClick={() => openSessionDetail({ sessionId: log.sessionId, tool: log.tool })}>{t('sessionDetail.open')}</button>
          )}
          {scope === 'local' && log.sessionId && Number.isSafeInteger(log.id) && log.id > 0 && ['claude', 'codex'].includes(log.tool.toLowerCase()) && (
            <button className="ghost-inline" type="button" onClick={() => actions.analyze({ id: log.id, sessionId: log.sessionId, tool: log.tool })}>{t('logs.analyze')}</button>
          )}
        </span>
        {scope !== 'local' && log.sessionId && <span className="text-xs text-muted">{t('logs.analyzeElsewhere')}</span>}
        {isEstimatedLogItem(log) && <span className="estimated-badge">{t('logs.estimated')}</span>}
        {/* 写在按钮左边的空位里：按钮留在原处，好再按一次。 */}
        {copyFailed && <span className="log-session-copy-hint tl-arrive">{t('logs.copy.failedHint')}</span>}
        {scope === 'local' && log.sessionId && (
          <button
            className="ghost-inline"
            type="button"
            aria-label={t(copying ? 'logs.copy.busy' : copyFailed ? 'logs.copy.failedAria' : copied ? 'logs.copy.done' : 'logs.copy.action')}
            title={copying ? t('logs.copy.busy') : copyFailed ? t('logs.copy.failedTitle') : log.sessionId}
            disabled={copying}
            aria-busy={copying || undefined}
            onClick={() => { if (!copying) actions.copySession(log.sessionId!); }}
          >
            <ActionLabel
              icon={Copy}
              now={copying
                ? { text: t('logs.copy.busyShort') }
                : copied
                  ? { text: t('logs.copy.doneShort'), icon: Check, tone: 'success' }
                  : copyFailed && { text: t('logs.copy.failedShort'), icon: AlertCircle, tone: 'danger' }}
            >
              {t('logs.copy.action')}
            </ActionLabel>
          </button>
        )}
        <span className="sr-only" role="status" aria-live="polite">
          {copying ? t('logs.copy.busy') : copied ? t('logs.copy.done') : copyFailed ? t('logs.copy.failedStatus') : ''}
        </span>
      </div>
    </>
  );
}

/**
 * 一条明细及其展开行。只接收这一行用到的值，搜索框打字、展开别的行、
 * 「加载更多」追加新行时，已画好的行不再重新渲染（行数上千时每次按键原本要重算全部行）。
 */
const LogRow = memo(function LogRow({
  log,
  rowKey,
  fresh,
  expanded,
  toolColor,
  machineSelected,
  singleToolFilter,
  scope,
  detailsGranularity,
  sessionCopyStatus,
  actions,
}: LogRowProps) {
  // Memoized rows subscribe on their own so a language switch still repaints them.
  useLang();
  const machine = log.machineId || 'localhost';
  return (
    <>
      <tr className={[fresh && 'is-fresh', expanded && 'log-row-expanded'].filter(Boolean).join(' ')}>
        <td className="log-mobile-summary">
          <div className="log-mobile-summary-topline">
            <button
              className="table-entity-link log-mobile-tool capitalize"
              type="button"
              onClick={() => actions.openEntity('tool', log.tool)}
              title={t('logs.openBoard', { name: toolDisplayName(log.tool) })}
            >
              <span className="entity-dot" style={{ color: toolColor }} />
              {toolDisplayName(log.tool)}
            </button>
            <time className="log-mobile-time font-mono" dateTime={log.timestamp}>{formatTimestamp(log.timestamp)}</time>
          </div>
          <button
            className="table-entity-link table-model-link log-mobile-model"
            type="button"
            onClick={() => actions.openEntity('model', log.model, singleToolFilter ?? log.tool)}
            title={t('logs.openBoard', { name: log.model })}
          >
            {log.model}
          </button>
          <div className="log-mobile-summary-stats" aria-label={t('logs.row.statsAria')}>
            <span><strong>{formatNum(effectiveTokenTotal(log.inputTokens, log.outputTokens))}</strong><small>{t('logs.effectiveTokens')}</small></span>
            <span><strong>{formatEstimatedUsd(log.cost, 'record')}</strong><small>{t('logs.row.cost')}</small></span>
            {log.cachedTokens ? <span><strong>{formatNum(log.cachedTokens)}</strong><small>{t('logs.row.cache')}</small></span> : null}
          </div>
        </td>
        <td className="log-desktop-cell log-desktop-context">
          <button
            className="table-entity-link capitalize"
            type="button"
            onClick={() => actions.openEntity('tool', log.tool)}
            title={t('logs.openBoard', { name: toolDisplayName(log.tool) })}
          >
            <BrandIcon name={log.tool} color={toolColor} size={15} />
            <span className="entity-dot" style={{ color: toolColor }} />
            {toolDisplayName(log.tool)}
          </button>
        </td>
        <td className="log-desktop-cell log-desktop-context">
          <button
            className="table-entity-link table-model-link"
            type="button"
            onClick={() => actions.openEntity('model', log.model, singleToolFilter ?? log.tool)}
            title={t('logs.openBoard', { name: log.model })}
          >
            {log.model}
          </button>
        </td>
        <td className="log-desktop-cell text-right num">{formatNum(log.inputTokens)}</td>
        <td className="log-desktop-cell text-right num">{formatNum(log.outputTokens)}</td>
        <td className="log-desktop-cell text-right num text-tertiary">
          {log.cachedTokens ? formatNum(log.cachedTokens) : '—'}
        </td>
        <td className="log-desktop-cell text-right num">
          <CostCell text={formatEstimatedUsd(log.cost, 'record')} />
        </td>
        <td className="log-desktop-cell font-mono text-xs text-faint">{formatTimestamp(log.timestamp)}</td>
        <td className="log-desktop-cell">
          <button
            className="machine-filter-button"
            type="button"
            aria-pressed={machineSelected}
            aria-label={machineSelected ? t('logs.machine.removeAria', { machine }) : t('logs.machine.addAria', { machine })}
            onClick={() => actions.toggleMachine(machine)}
            title={machineSelected ? t('logs.machine.removeTitle', { machine }) : t('logs.machine.addTitle', { machine })}
          >
            <span className="machine-filter-surface">
              <IconSwap icon={Monitor} to={Check} active={machineSelected} className="h-3.5 w-3.5" />
              <span className="machine-filter-label">{machine}</span>
            </span>
          </button>
        </td>
        <td className="log-detail-toggle-cell">
          <button
            className="log-detail-toggle"
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? t('logs.row.collapse') : t('logs.row.expand')}
            onClick={() => actions.toggleExpanded(rowKey)}
          >
            <DisclosureChevron open={expanded} />
          </button>
        </td>
      </tr>
      <DisclosureRow open={expanded} colSpan={10} className="log-detail-row">
        <LogRowDetail log={log} scope={scope} detailsGranularity={detailsGranularity} sessionCopyStatus={sessionCopyStatus} actions={actions} />
      </DisclosureRow>
    </>
  );
});

// 草稿留在输入组件内，打字、中文组词都不用遍历已加载的明细行。
function DetailSearch({
  search, scope, loading, onFilterChange,
}: Pick<LogsTableProps, 'scope' | 'loading' | 'onFilterChange'> & { search: string }) {
  const [draft, setDraft] = useState(search);
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const detailSearch = detailActionCopy('search', loading);
  const change = useRef(onFilterChange);
  change.current = onFilterChange;

  useEffect(() => {
    setDraft(search);
    return () => window.clearTimeout(timer.current);
  }, [search]);

  const apply = (value: string) => {
    window.clearTimeout(timer.current);
    if (value !== search) change.current('search', value);
  };

  const edit = (value: string) => {
    setDraft(value);
    window.clearTimeout(timer.current);
    if (!composing.current && value !== search) {
      timer.current = window.setTimeout(() => apply(value), 300);
    }
  };

  const cloudFields = scope === 'cloud'
    ? [t('logs.col.tool'), t('logs.col.model'), t('logs.col.machine')].join(t('multiselect.joiner'))
    : null;
  return (
    <form
      className="detail-search-control"
      onSubmit={(event) => {
        event.preventDefault();
        if (!composing.current) apply(draft);
      }}
    >
      <span className="detail-filter-label">{t('logs.search.title')}</span>
      <div className="detail-search-input">
        <Search className="h-4 w-4" aria-hidden="true" />
        <input
          ref={inputRef}
          value={draft}
          maxLength={256}
          placeholder={cloudFields ?? t('logs.search.placeholder')}
          aria-label={cloudFields
            ? t('multiselect.triggerAria', { label: t('logs.search.title'), summary: cloudFields })
            : t('logs.search.inputAria')}
          onCompositionStart={() => {
            composing.current = true;
            window.clearTimeout(timer.current);
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            edit(event.currentTarget.value);
          }}
          onChange={(event) => edit(event.currentTarget.value)}
          onKeyDown={(event) => {
            // 部分 WebView 先结束组词再派发确认键，此时只有 229 能区分选字与提交。
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              apply(draft);
            } else if (event.key === 'Escape' && draft !== search) {
              event.preventDefault();
              event.stopPropagation();
              edit(search);
            }
          }}
        />
        {draft && (
          <button
            type="button"
            aria-label={t('logs.search.clear')}
            onClick={() => {
              composing.current = false;
              setDraft('');
              apply('');
              inputRef.current?.focus();
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        <button
          type="submit"
          className="detail-search-submit"
          disabled={loading || draft === search}
          aria-label={detailSearch.ariaLabel}
          title={detailSearch.ariaLabel}
          aria-busy={detailSearch.busy || undefined}
        >
          <ActionLabel now={detailSearch.busy && { text: detailSearch.label }}>{t('logs.search.label')}</ActionLabel>
        </button>
      </div>
    </form>
  );
}

function AppliedFilters({
  filters, onFilterChange,
}: Pick<LogsTableProps, 'filters' | 'onFilterChange'>) {
  const dimensions = [
    ['tools', t('logs.col.tool'), filters.tools],
    ['models', t('logs.col.model'), filters.models],
    ['machines', t('logs.col.machine'), filters.machines],
    ['providers', t('logs.account.label'), filters.providers ?? []],
    ['search', t('logs.search.title'), filters.search ? [filters.search] : []],
  ] as const;
  const chips = useRef<HTMLDivElement>(null);
  useMovedItems(chips, dimensions.map(([key, , values]) => `${key}:${values.join()}`).join('|'));
  return (
    <div ref={chips} className="detail-recovery-filters tl-scrollbar" role="group" aria-label={t('logs.filter.aria')}>
      {dimensions.map(([key, label, values]) => values.map((value) => (
        <button
          key={`${key}:${value}`}
          type="button"
          className="detail-recovery-chip"
          aria-label={`${t('logs.filter.clear')} · ${t('multiselect.triggerAria', { label, summary: value })}`}
          onClick={() => onFilterChange(key, key === 'search' ? '' : values.filter((item) => item !== value))}
        >
          <span>{label}</span>
          <bdi>{value}</bdi>
          <X size={14} aria-hidden="true" />
        </button>
      )))}
    </div>
  );
}

/** 离顶部这么近就算没滚动。 */
const AT_TOP_PX = 8;

/** 露出这么高才算看得见第一条记录；停在卡片开头时，上方留一点空。 */
const FIRST_ROW_PX = 64;
const PANEL_MARGIN_PX = 12;

/** 页面的滚动容器在外壳里，见 App.tsx。 */
function scroller(): HTMLElement | null {
  return document.getElementById('main-content');
}

export function LogsTable({
  details,
  filters,
  loading,
  loadingMore,
  error,
  scope,
  range,
  customRange = null,
  onFilterChange,
  onClearFilters,
  onRetry,
  onLoadMore,
  onOpenEntity,
  dayDrill = null,
  onReturnFromDayDrill,
  hasPageTitle = false,
  update = null,
  onApplyUpdate,
  onExportCsv,
  exporting = false,
  ledgerEmpty = false,
  onScan,
  scanBusy = false,
}: LogsTableProps) {
  useLang();
  const exportHintId = useId();
  const { effective } = useTheme();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [analysisRecord, setAnalysisRecord] = useState<SessionAnalysisRecord | null>(null);
  const [sessionCopyState, setSessionCopyState] = useState<SessionCopyState | null>(null);
  const [searchRevision, setSearchRevision] = useState(0);
  const pageRef = useRef<HTMLDivElement>(null);
  useHeldScroll(pageRef, details);
  const filterPanelRef = useRef<HTMLElement>(null);
  // 只有手机宽度下筛选才能收起；更宽时这几格一直在，样式不理会这里的开合。
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const { region: filtersRef, present: filtersPresent } = useDisclosure<HTMLDivElement>(mobileFiltersOpen);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const tableScrollCueRef = useRef<HTMLButtonElement>(null);
  // 表格比窗口宽时「向右查看」一直占着那一行，滚到头只淡出：后面的「导出 CSV」不跟着换位置。
  const [tableColumns, setTableColumns] = useState<'fit' | 'end' | 'more'>('fit');
  const hasMoreTableColumns = tableColumns === 'more';

  useEffect(() => { setAnalysisRecord(null); }, [scope]);

  // 后台来了新记录：人停在第一页顶部、没展开也没翻页时直接换上；否则一动不动，只给提示，点了再换。
  // 换上时新到的行短暂高亮，下面的行让开，和请求日志的尾随一样。
  const rowsRef = useRef<HTMLTableSectionElement>(null);
  const [arrival, setArrival] = useState<{ list: UsageDetailsResponse | null; keys: ReadonlySet<string>; batch: number }>({ list: null, keys: new Set(), batch: 0 });
  useMovedItems(rowsRef, String(arrival.batch));
  const takeUpdate = () => {
    if (!update) return;
    const shown = new Set(details?.items.map(logRowKey));
    const keys = new Set(update.items.map(logRowKey).filter((key) => !shown.has(key)));
    setArrival(({ batch }) => ({ list: update, keys, batch: batch + 1 }));
    onApplyUpdate?.();
  };
  const showUpdate = () => {
    setExpandedKey(null);
    takeUpdate();
    const box = scroller();
    const rows = rowsRef.current;
    const panel = rows?.closest('section');
    if (!box || !rows || !panel) return;
    const topOf = (element: Element) => box.scrollTop + element.getBoundingClientRect().top - box.getBoundingClientRect().top;
    // 窄窗里回到页首还看不到记录，就停在表格这张卡的开头：按下去要看的是新到的行。
    const top = topOf(rows) + FIRST_ROW_PX <= box.clientHeight ? 0 : topOf(panel) - PANEL_MARGIN_PX;
    box.scrollTo({ top, behavior: prefersReducedMotion() || isFar(box.scrollTop - top) ? 'auto' : 'smooth' });
    (top ? tableWrapRef : filterPanelRef).current?.focus({ preventScroll: true });
  };
  const undisturbed = useRef(false);
  undisturbed.current = expandedKey === null
    && !loadingMore
    && (details?.items.length ?? 0) <= (update?.items.length ?? 0);
  const take = useRef(takeUpdate);
  take.current = takeUpdate;
  const [offered, setOffered] = useState(false);
  // 绘制之前就定下来：能直接换上的，提示不闪一下。
  useLayoutEffect(() => {
    const quiet = undisturbed.current && (scroller()?.scrollTop ?? 0) <= AT_TOP_PX;
    setOffered(update !== null && !quiet);
    if (quiet) take.current();
  }, [update]);
  const pillShown = offered && update !== null;
  const pillRef = useRef<HTMLButtonElement>(null);
  useExitTransition(pillRef, pillShown);
  const newRecords = Math.max(0, (update?.totalCount ?? 0) - (details?.totalCount ?? 0));

  // 「已复制」1.6 秒后自动消失；换行再复制时随状态一起换掉计时器，不会误清后一行。
  useEffect(() => {
    if (sessionCopyState?.status !== 'copied') return undefined;
    const timer = window.setTimeout(() => setSessionCopyState(null), 1600);
    return () => window.clearTimeout(timer);
  }, [sessionCopyState]);

  // 只有最近一次复制能改状态：前一行的写入晚到时不能盖掉后一行。
  const latestCopy = useRef(0);
  const latest = useRef({ onOpenEntity, onFilterChange, machines: filters.machines });
  latest.current = { onOpenEntity, onFilterChange, machines: filters.machines };
  const rowActions = useMemo<LogRowActions>(() => ({
    toggleExpanded: (rowKey) => setExpandedKey((current) => (current === rowKey ? null : rowKey)),
    openEntity: (kind, name, tool) => latest.current.onOpenEntity(kind, name, tool),
    toggleMachine: (machine) => {
      const { machines, onFilterChange: change } = latest.current;
      change('machines', machines.includes(machine) ? machines.filter((item) => item !== machine) : [...machines, machine]);
    },
    analyze: setAnalysisRecord,
    copySession: async (sessionId) => {
      const attempt = ++latestCopy.current;
      const settle = (status: SessionCopyState['status']) => {
        if (attempt === latestCopy.current) setSessionCopyState({ id: sessionId, status });
      };
      setSessionCopyState((last) => ({ id: sessionId, status: last?.id === sessionId && last.status === 'failed' ? 'retrying' : 'copying' }));
      try {
        if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
        await navigator.clipboard.writeText(sessionId);
        settle('copied');
      } catch {
        settle('failed');
      }
    },
  }), []);

  const clearFilters = () => {
    // 有未提交的草稿时，已应用的 search 可能本来就是空字符串。显式重置输入与计时器。
    setSearchRevision((revision) => revision + 1);
    filterPanelRef.current?.focus();
    onClearFilters();
  };

  useEffect(() => {
    const element = tableWrapRef.current;
    if (!element) {
      setTableColumns('fit');
      return undefined;
    }

    const update = () => {
      const hasMore = element.scrollWidth - element.clientWidth - element.scrollLeft > 2;
      if (!hasMore && document.activeElement === tableScrollCueRef.current) {
        // 表格比一屏还高：交出焦点时不能把整页带走。
        element.focus({ preventScroll: true });
      }
      setTableColumns(hasMore ? 'more' : element.scrollWidth - element.clientWidth > 2 ? 'end' : 'fit');
    };
    update();
    element.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);

    return () => {
      element.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [details?.items.length]);

  const scrollTableColumnsForward = () => {
    const table = tableWrapRef.current;
    if (!table) return;
    const maxScrollLeft = Math.max(0, table.scrollWidth - table.clientWidth);
    const nextScrollLeft = Math.min(
      maxScrollLeft,
      table.scrollLeft + Math.max(180, Math.round(table.clientWidth * 0.8)),
    );
    table.scrollTo({
      left: nextScrollLeft,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  const handleTableScrollCueKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    scrollTableColumnsForward();
  };
  const removeFilter: LogsTableProps['onFilterChange'] = (key, value) => {
    if (key === 'search') setSearchRevision((revision) => revision + 1);
    filterPanelRef.current?.focus();
    onFilterChange(key, value);
  };
  const exportCount = details?.totalCount ?? 0;
  const accountFilter = filters.providers ?? [];
  const activeFilterCount = filters.tools.length + filters.models.length + filters.machines.length + accountFilter.length + (filters.search ? 1 : 0);
  // Same-view collision-shift for the tool dot: ranked by each tool's summed
  // effective tokens across the rows currently loaded (not just this page's
  // visual order), so the assignment stays stable as more rows load in via
  // "加载更多" instead of reshuffling on every page (T10.178 review P1-1).
  const toolColors = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of details?.items || []) {
      const key = (item.tool || '').toLowerCase();
      totals.set(key, (totals.get(key) || 0) + effectiveTokenTotal(item.inputTokens, item.outputTokens));
    }
    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    return toolColorMap(ranked, effective);
  }, [details, effective]);
  const facets = details?.availableFilters || { tools: [], models: [], machines: [] };
  const summary = details?.filteredSummary;
  const summaryOutputSpeed = summary?.timedRequests ? outputTokensPerSecond(summary.timedOutputTokens, summary.timedLatencyMs) : null;
  const summaryCells = [
    { label: <>{t('logs.details.matchedRows')}<InfoTip label={t('logs.summary.matched')}>{t('logs.details.rowHint')}</InfoTip></>, value: summary && formatNum(details?.totalCount || 0) },
    { label: t('logs.effectiveTokens'), value: summary && formatTokens(effectiveTokenTotal(summary.inputTokens, summary.outputTokens)) },
    { label: t('logs.records'), value: summary && formatNum(summary.totalRequests) },
    { label: t('logs.summary.cost'), value: summary && formatEstimatedUsd(summary.totalCost) },
    { label: t('logs.cacheHit'), title: t('logs.summary.hitTitle'), value: summary && formatCacheReuse(provenCacheReuse(summary)) },
    ...(summary && summaryOutputSpeed !== null ? [{
      label: t('logs.speed'),
      title: t('logs.summary.speedTitle', { count: formatNum(summary.timedRequests || 0) }),
      value: `${summaryOutputSpeed.toFixed(1)} tok/s`,
    }] : []),
  ];
  // 条件刚换、新结果还没到时旧行留在原位；页头写的是下面这些行的时间段，不是刚选的那一段。
  const held = (loading && details !== null) || undefined;
  const waiting = loading && !details;
  const arrived = useAwaited(waiting) ? 'tl-arrive' : undefined;
  const shownRange = details?.meta?.query;
  const rangeLabel = shownRange
    ? rangeControlLabel(shownRange.range, shownRange.start && shownRange.end ? { start: shownRange.start, end: shownRange.end } : null, t('rangeName.custom'))
    : rangeControlLabel(range, customRange, t('rangeName.custom'));
  const detailRetry = detailActionCopy('retry', loading);
  const detailLoadMore = detailActionCopy('loadMore', loadingMore);

  return (
    <div ref={pageRef} className="content-stack details-page">
      <div className="page-heading">
        <div>
          {hasPageTitle
            ? <h2 id="details-page-title" className="sr-only" tabIndex={-1}>{t('logs.title.sub')}</h2>
            : <h1 id="details-page-title" className="page-title" tabIndex={-1}>{t('logs.title')}</h1>}
          <p className="page-subtitle">
            {t('logs.subtitle')}
          </p>
        </div>
        <div className="details-context-badges" aria-label={t('logs.scopeAria')}>
          <span>{scope === 'cloud' ? t('logs.scope.cloud') : t('logs.scope.local')}</span>
          <span>{rangeLabel}</span>
          {/* 第一次读到之前按最常见的说法占住宽度，不出声，也不把左边两枚推来推去。 */}
          <span className="tl-fade" data-open={details ? '' : undefined}>
            {details ? detailGranularityLabel(details) : t(scope === 'cloud' ? 'granularity.cloudHour' : 'granularity.logAggregate')}
          </span>
        </div>
      </div>

      {/* 换了时间段或筛选，这一条就过时了：收起来，不把下面整页一帧提上去。 */}
      <Disclosure open={Boolean(dayDrill && onReturnFromDayDrill)}>
        {() => dayDrill && (
          <div className="details-day-drill" role="group" aria-label={t('logs.drill.aria', { day: dayDrill.day })}>
            <CalendarDays className="details-day-drill-icon h-4 w-4" aria-hidden="true" />
            <span className="details-day-drill-text">
              {t('logs.drill.viewing', { day: dayDrill.day })}
              <span className="details-day-drill-origin">{t('logs.drill.from', { origin: dayDrill.origin })}</span>
            </span>
            <button
              type="button"
              className="secondary-inline details-day-drill-return"
              onClick={onReturnFromDayDrill}
              aria-label={dayDrill.returnAriaLabel}
              title={dayDrill.returnAriaLabel}
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              {dayDrill.returnLabel}
            </button>
          </div>
        )}
      </Disclosure>

      <section
        ref={filterPanelRef}
        tabIndex={-1}
        className={`panel detail-filter-panel${filtersPresent ? ' is-mobile-filters-open' : ''}`}
        aria-label={t('logs.filter.aria')}
        aria-busy={loading || undefined}
      >
        <div className="detail-filter-heading">
          <div>
            <div className="panel-title">
              <Filter className="h-4 w-4 text-primary" />
              {t('logs.filter.title')}
              <CountBadge count={activeFilterCount} className="filter-count-badge" />
            </div>
          </div>
          <div className="detail-filter-heading-actions">
            <button
              className="detail-filter-toggle"
              type="button"
              aria-expanded={mobileFiltersOpen}
              aria-controls="detail-filter-controls"
              onClick={() => setMobileFiltersOpen((open) => !open)}
            >
              <Filter className="h-4 w-4" aria-hidden="true" />
              {mobileFiltersOpen ? t('logs.filter.collapse') : t('logs.filter.expand')}
              <DisclosureChevron open={mobileFiltersOpen} />
            </button>
            <button
              className="ghost-inline"
              type="button"
              onClick={clearFilters}
              disabled={activeFilterCount === 0}
            >
              <RotateCcw className="h-4 w-4" />
              {t('logs.filter.clear')}
            </button>
          </div>
        </div>
        <div ref={filtersRef} id="detail-filter-controls" className="detail-filter-grid tl-fold" inert={filtersPresent && !mobileFiltersOpen}>
          <FilterMultiSelect
            label={t('logs.col.tool')}
            values={filters.tools}
            options={facets.tools}
            disabled={waiting}
            onChange={(values) => onFilterChange('tools', values)}
          />
          <FilterMultiSelect
            label={t('logs.col.model')}
            values={filters.models}
            options={facets.models}
            disabled={waiting}
            onChange={(values) => onFilterChange('models', values)}
          />
          <FilterMultiSelect
            label={t('logs.col.machine')}
            values={filters.machines}
            options={facets.machines}
            disabled={waiting}
            onChange={(values) => onFilterChange('machines', values)}
          />
          <DetailSearch
            key={`${scope}:${searchRevision}`}
            scope={scope}
            search={filters.search}
            loading={loading}
            onFilterChange={onFilterChange}
          />
        </div>
        <Disclosure open={!!details?.items.length && activeFilterCount > accountFilter.length}>
          <AppliedFilters
            filters={{ ...filters, providers: [] }}
            onFilterChange={removeFilter}
          />
        </Disclosure>
        <Disclosure open={accountFilter.length > 0}>
          <div className="detail-account-filter" role="group" aria-label={t('logs.account.aria')}>
            <span className="detail-filter-label">{t('logs.account.label')}</span>
            {accountFilter.map((provider) => (
              <span key={provider} className="detail-account-chip">
                {provider}
                <button
                  type="button"
                  aria-label={t('logs.account.removeAria', { provider })}
                  title={t('logs.account.removeTitle')}
                  onClick={() => onFilterChange('providers', accountFilter.filter((item) => item !== provider))}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            ))}
            <span className="detail-account-note">{t('logs.account.note')}</span>
          </div>
        </Disclosure>
      </section>

      {/* 读失败时没有数字可写，收起来；再试一次期间也不先撑开，免得把按下的按钮推走。 */}
      <Disclosure open={Boolean(summary || (waiting && !error))}>{() => (
        <div className="details-summary tl-held" data-held={held} aria-live="polite">
          {summaryCells.map(({ label, title, value }, index) => (
            <div key={index} title={title}>
              <span>{label}</span>
              {/* 第一次读取时先占住位置，数字到了不把下面的表推下去。 */}
              {value === undefined ? <strong aria-hidden="true">&nbsp;</strong> : <strong className={arrived}>{value}</strong>}
            </div>
          ))}
          <p className="details-summary-note">{t('logs.details.rowRelation')}</p>
        </div>
      )}</Disclosure>

      <div className="logs-update" role="status">
        {pillShown && (
          <button ref={pillRef} type="button" className="logs-update-button" onClick={showUpdate}>
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
            {newRecords > 0 ? t('logs.update.new', { count: formatNum(newRecords) }) : t('logs.update.changed')}
          </button>
        )}
      </div>

      <section className="panel logs-panel" aria-busy={loading || loadingMore}>
        <div className="logs-panel-head">
          <div className="panel-title">
            <History className="h-4 w-4 text-primary" />
            {t('logs.table.title')}
          </div>
          <button
            ref={tableScrollCueRef}
            className={`log-table-scroll-cue${tableColumns === 'fit' ? '' : ' is-visible'}`}
            type="button"
            aria-label={t('logs.table.moreAria')}
            title={t('logs.table.moreAria')}
            aria-controls="detail-log-table"
            aria-hidden={!hasMoreTableColumns}
            tabIndex={hasMoreTableColumns ? 0 : -1}
            onClick={scrollTableColumnsForward}
            onKeyDown={handleTableScrollCueKeyDown}
          >
            <ChevronRight className="h-3.5 w-3.5" />
            {t('logs.table.more')}
          </button>
          {details && (
            <div className="logs-result-count tl-held" data-held={held}>
              <span>{t('logs.table.shown', { shown: formatNum(details.items.length), total: formatNum(details.totalCount) })}</span>
              {onExportCsv && exportCount > 0 && (
                <span id={exportHintId} className="logs-export-scope">
                  <strong>{t('logs.details.exportAll', { rows: formatNum(exportCount) })}</strong> {t('logs.details.exportFields')}
                </span>
              )}
            </div>
          )}
          {onExportCsv && (
            <button
              type="button"
              className="secondary-inline logs-export"
              onClick={onExportCsv}
              disabled={!details || details.totalCount === 0 || exporting || loading}
              aria-busy={exporting || undefined}
              aria-describedby={exportCount > 0 ? exportHintId : undefined}
              title={t('logs.export.title')}
            >
              <ActionLabel icon={Download} now={exporting && { text: t('logs.export.busy') }}>{t('logs.export.action')}</ActionLabel>
            </button>
          )}
        </div>

        {error && !details ? (
          <div className="details-state details-state-error tl-arrive" role="alert">
            <strong>{t('logs.error.title')}</strong>
            <span>{error}</span>
            <button
              className="secondary-inline"
              type="button"
              onClick={onRetry}
              disabled={detailRetry.busy}
              aria-label={detailRetry.ariaLabel}
              title={detailRetry.ariaLabel}
              aria-busy={detailRetry.busy || undefined}
            >
              <ActionLabel icon={RotateCcw} now={detailRetry.busy && { text: detailRetry.label }}>{t('logs.retry.label')}</ActionLabel>
            </button>
          </div>
        ) : waiting ? (
          <div className="details-state tl-late" role="status" aria-live="polite">
            <LoaderCircle className="h-5 w-5 animate-spin" />
            <span>{t('logs.reading')}</span>
          </div>
        ) : ledgerEmpty && activeFilterCount === 0 && (!details || details.items.length === 0) ? (
          <EmptyState variant="inset" icon={FolderSearch} title={t('logs.empty.title')} description={t('logs.empty.description')}>
            {onScan && (
              <button className="primary-inline" type="button" onClick={onScan} disabled={scanBusy} aria-busy={scanBusy || undefined}>
                <SpinIcon icon={RefreshCw} busy={scanBusy} />
                {t('logs.empty.scan')}
              </button>
            )}
          </EmptyState>
        ) : !details || details.items.length === 0 ? (
          <div className="details-state detail-recovery tl-held" data-held={held}>
            <SearchX className="detail-recovery-icon" aria-hidden="true" />
            <strong role="status">{t('logs.noMatch.title')}</strong>
            <span>{t('logs.noMatch.hint')}</span>
            {activeFilterCount > 0 && (
              <>
                <AppliedFilters
                  filters={filters}
                  onFilterChange={removeFilter}
                />
                <button className="secondary-inline" type="button" onClick={clearFilters}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  {t('logs.noMatch.reset')}
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            {/* 右侧还有没露出来的列时，右缘渐隐并在表头给出「横向查看更多字段」（评审 V3）。 */}
            <div className={`log-table-shell tl-drawer-frame tl-held ${arrived ?? ''}`} data-held={held} data-more-columns={hasMoreTableColumns ? '' : undefined}>
              <div
                ref={tableWrapRef}
                id="detail-log-table"
                className="log-table-wrap tl-scrollbar"
                role="region"
                aria-label={t('logs.table.aria')}
                tabIndex={0}
              >
              <table className="log-table">
                <thead>
                  <tr>
                    <th scope="col" className="log-mobile-summary">{t('logs.col.summary')}</th>
                    <th scope="col" className="log-desktop-cell log-desktop-context">{t('logs.col.tool')}</th>
                    <th scope="col" className="log-desktop-cell log-desktop-context">{t('logs.col.model')}</th>
                    <th scope="col" className="log-desktop-cell text-right">{t('logs.col.input')}</th>
                    <th scope="col" className="log-desktop-cell text-right">{t('logs.col.output')}</th>
                    <th scope="col" className="log-desktop-cell text-right">{t('logs.cache.total')}</th>
                    <th scope="col" className="log-desktop-cell text-right">{t('logs.summary.cost')}</th>
                    <th scope="col" className="log-desktop-cell">{t('logs.col.time')}</th>
                    <th scope="col" className="log-desktop-cell">{t('logs.col.machine')}</th>
                    <th scope="col"><span className="sr-only">{t('logs.col.expand')}</span></th>
                  </tr>
                </thead>
                <tbody ref={rowsRef}>
                  {details.items.map((log) => {
                    const rowKey = logRowKey(log);
                    return (
                      <LogRow
                        key={rowKey}
                        log={log}
                        rowKey={rowKey}
                        fresh={arrival.list === details && arrival.keys.has(rowKey)}
                        expanded={expandedKey === rowKey}
                        toolColor={toolColors.get(log.tool.toLowerCase()) ?? colorForTool(log.tool, 0, effective)}
                        machineSelected={filters.machines.includes(log.machineId || 'localhost')}
                        singleToolFilter={filters.tools.length === 1 ? filters.tools[0] : null}
                        scope={scope}
                        detailsGranularity={details.granularity}
                        sessionCopyStatus={scope === 'local' && log.sessionId && sessionCopyState?.id === log.sessionId ? sessionCopyState.status : null}
                        actions={rowActions}
                      />
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
            {error && (
              <div className="details-load-more-error" role="alert">
                <span>{t('logs.more.failed', { error })}</span>
                <button
                  className="secondary-inline"
                  type="button"
                  onClick={onLoadMore}
                  disabled={detailLoadMore.busy}
                  aria-label={detailLoadMore.busy ? t('logs.more.retryBusyAria') : t('logs.more.retryAria')}
                  title={detailLoadMore.busy ? t('logs.more.retryBusyAria') : t('logs.more.retryAria')}
                  aria-busy={detailLoadMore.busy || undefined}
                >
                  <ActionLabel icon={RotateCcw} now={detailLoadMore.busy && { text: t('logs.loading') }}>{t('logs.more.retry')}</ActionLabel>
                </button>
              </div>
            )}
            {details.hasMore && !error && (
              <div className="details-load-more">
                <button
                  className="secondary-inline"
                  type="button"
                  onClick={onLoadMore}
                  disabled={detailLoadMore.busy}
                  aria-label={detailLoadMore.ariaLabel}
                  title={detailLoadMore.ariaLabel}
                  aria-busy={detailLoadMore.busy || undefined}
                >
                  <ActionLabel icon={ChevronDown} now={detailLoadMore.busy && { text: detailLoadMore.label }}>{t('logs.more.label')}</ActionLabel>
                </button>
              </div>
            )}
          </>
        )}
      </section>
      {scope === 'local' && analysisRecord && <SessionAnalysisDrawer record={analysisRecord} onClose={() => setAnalysisRecord(null)} />}
    </div>
  );
}

export default LogsTable;
