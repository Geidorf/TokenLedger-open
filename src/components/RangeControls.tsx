import { localDateKey, userDay } from '../utils/localDate';
import { Calendar, Share2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { deviceOptionLabel, useLocalDeviceId } from '../hooks/useLocalDeviceId';
import { useSegmentedIndicator } from '../hooks/useSegmentedIndicator';
import type { CustomDateRange, RangeKey } from '../types';
import { MAX_CUSTOM_RANGE_DAYS, validateCustomRange } from '../utils/frontendContracts';
import { formatCustomRangeLabel } from '../utils/rangeDisplay';
import { FOCUSABLE_SELECTOR, focusAfterPopoverTrigger, useAnchoredPopover } from './anchoredPopover';
import { t, useLang, type MessageKey } from '../i18n';
import { DisclosureNote } from './Disclosure';
import { useExitTransition } from '../hooks/useExitTransition';
import { Select } from './Select';

const RANGE_OPTIONS: Array<[RangeKey, MessageKey]> = [
  ['today', 'range.today'],
  ['week', 'range.week'],
  ['month', 'range.month'],
  ['year', 'range.year'],
  ['all', 'range.all'],
];

const defaultNow = () => new Date();

function shiftDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

export interface CustomRangePreset {
  id: string;
  label: string;
  /** `userToday` 是按「一天从几点开始」算出的今天；只有「近 N 天」从它往回数，末尾仍写日历上的今天。 */
  resolve: (today: Date, userToday: Date) => CustomDateRange;
}

/** 常用复盘区间，全部相对“今天”按本地日历解析；周一为一周首日，与 Rust `week` 口径一致。 */
const CUSTOM_RANGE_PRESETS: ReadonlyArray<CustomRangePreset> = [
  {
    id: 'yesterday',
    get label() { return t('range.preset.yesterday'); },
    resolve: (today) => {
      const day = localDateKey(shiftDays(today, -1));
      return { start: day, end: day };
    },
  },
  { id: 'last-3-days', get label() { return t('range.preset.last3'); }, resolve: (today, userToday) => ({ start: localDateKey(shiftDays(userToday, -2)), end: localDateKey(today) }) },
  { id: 'last-7-days', get label() { return t('range.preset.last7'); }, resolve: (today, userToday) => ({ start: localDateKey(shiftDays(userToday, -6)), end: localDateKey(today) }) },
  { id: 'last-30-days', get label() { return t('range.preset.last30'); }, resolve: (today, userToday) => ({ start: localDateKey(shiftDays(userToday, -29)), end: localDateKey(today) }) },
  {
    id: 'last-week',
    get label() { return t('range.preset.lastWeek'); },
    resolve: (today) => {
      const monday = shiftDays(today, -((today.getDay() + 6) % 7));
      const start = shiftDays(monday, -7);
      return { start: localDateKey(start), end: localDateKey(shiftDays(start, 6)) };
    },
  },
  {
    id: 'last-month',
    get label() { return t('range.preset.lastMonth'); },
    resolve: (today) => ({
      start: localDateKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
      end: localDateKey(new Date(today.getFullYear(), today.getMonth(), 0)),
    }),
  },
  {
    id: 'this-quarter',
    get label() { return t('range.preset.thisQuarter'); },
    resolve: (today) => ({
      start: localDateKey(new Date(today.getFullYear(), Math.floor(today.getMonth() / 3) * 3, 1)),
      end: localDateKey(today),
    }),
  },
  {
    id: 'last-quarter',
    get label() { return t('range.preset.lastQuarter'); },
    resolve: (today) => {
      const quarterStart = Math.floor(today.getMonth() / 3) * 3;
      return {
        start: localDateKey(new Date(today.getFullYear(), quarterStart - 3, 1)),
        end: localDateKey(new Date(today.getFullYear(), quarterStart, 0)),
      };
    },
  },
];

/** 返回给用户看的校验错误；通过时返回 null。规则与 `normalizeStatsQuery` / Rust 一致。 */
function validateCustomRangeInput(start: string, end: string, todayIso: string): string | null {
  const result = validateCustomRange({ start, end, todayIso });
  if (result.ok) return null;
  switch (result.code) {
    case 'missing': return t('range.error.missing');
    case 'format': return t('range.error.format');
    case 'order': return t('range.error.order');
    case 'future': return t('range.error.future');
    case 'too-long': return t('range.error.tooLong', { days: MAX_CUSTOM_RANGE_DAYS });
  }
}

interface RangeControlProps {
  range: RangeKey;
  /** range === 'custom' 时的日期闭区间；触发按钮据此显示已选范围。 */
  customRange?: CustomDateRange | null;
  onRangeChange: (range: RangeKey, bounds?: CustomDateRange | null) => void;
  /** 注入“今天”：预设区间与日期上限据此计算，测试可固定时间。 */
  now?: () => Date;
  /**
   * 一天从几点开始。「近 N 天」从用户的今天往回数：过了零点、还没到起始时刻时，
   * 不会比会话页原来的快选少一天（与 `quickRangeBounds` 同一口径）。
   */
  dayStartHour?: number;
}

/** 全局统计时间范围：五个预设 + 「自定义」日期弹层。概览、明细与会话三个子页共用这一个控件（评审 I6）。 */
export function RangeControl({ range, customRange = null, onRangeChange, now = defaultNow, dayStartHour = 0 }: RangeControlProps) {
  useLang();
  const [customMenuOpen, setCustomMenuOpen] = useState(false);
  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');
  const [customError, setCustomError] = useState('');
  const customMenuRef = useRef<HTMLDivElement>(null);
  const customPopoverRef = useRef<HTMLDivElement>(null);
  const customButtonRef = useRef<HTMLButtonElement>(null);
  const customStartRef = useRef<HTMLInputElement>(null);
  const todayIso = localDateKey(now());
  const customRangeLabel = customRange ? formatCustomRangeLabel(customRange.start, customRange.end) : t('range.custom');
  // One sliding selection pill per segmented group (T10.150); aria-pressed stays the source of truth.
  const rangeIndicatorRef = useSegmentedIndicator<HTMLDivElement>();
  const customPopoverStyle = useAnchoredPopover(customMenuOpen, customButtonRef, customPopoverRef, 10, 344);
  useExitTransition(customPopoverRef, customMenuOpen);

  // 点外部或键盘移出关闭；Escape 关闭并把焦点还给触发按钮。
  useEffect(() => {
    if (!customMenuOpen) return undefined;
    const closeFromOutside = (event: Event) => {
      if (
        event.target instanceof Node
        && !customMenuRef.current?.contains(event.target)
        && !customPopoverRef.current?.contains(event.target)
      ) {
        setCustomMenuOpen(false);
      }
    };
    const closeFromEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setCustomMenuOpen(false);
      customButtonRef.current?.focus();
    };
    document.addEventListener('mousedown', closeFromOutside);
    document.addEventListener('focusin', closeFromOutside);
    document.addEventListener('keydown', closeFromEscape);
    const frame = window.requestAnimationFrame(() => customStartRef.current?.focus());
    return () => {
      document.removeEventListener('mousedown', closeFromOutside);
      document.removeEventListener('focusin', closeFromOutside);
      document.removeEventListener('keydown', closeFromEscape);
      window.cancelAnimationFrame(frame);
    };
  }, [customMenuOpen]);

  const toggleCustomMenu = () => {
    if (customMenuOpen) {
      setCustomMenuOpen(false);
      return;
    }
    const today = now();
    setDraftStart(customRange?.start ?? localDateKey(shiftDays(today, -6)));
    setDraftEnd(customRange?.end ?? localDateKey(today));
    setCustomError('');
    setCustomMenuOpen(true);
  };

  const applyCustomRange = (bounds: CustomDateRange) => {
    onRangeChange('custom', bounds);
    setCustomMenuOpen(false);
    customButtonRef.current?.focus();
  };

  const submitCustomDraft = () => {
    const error = validateCustomRangeInput(draftStart, draftEnd, todayIso);
    if (error) {
      setCustomError(error);
      return;
    }
    applyCustomRange({ start: draftStart, end: draftEnd });
  };

  const handleCustomMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      const popover = customPopoverRef.current;
      if (!popover) return;
      const focusable = [...popover.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((element) => element.tabIndex >= 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && event.target === first) {
        event.preventDefault();
        setCustomMenuOpen(false);
        customButtonRef.current?.focus();
      } else if (!event.shiftKey && event.target === last) {
        event.preventDefault();
        setCustomMenuOpen(false);
        if (customButtonRef.current) focusAfterPopoverTrigger(customButtonRef.current);
      }
      return;
    }
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      submitCustomDraft();
    }
  };

  return (
    <div ref={rangeIndicatorRef} className="segmented range-control tl-seg" role="group" data-range-control aria-label={t('range.groupAria')}>
      {RANGE_OPTIONS.map(([key, label]) => (
        <button
          key={key}
          className={range === key ? 'active' : ''}
          aria-pressed={range === key}
          onClick={() => onRangeChange(key)}
        >
          {t(label)}
        </button>
      ))}
      <div className="custom-range-menu" ref={customMenuRef}>
        <button
          ref={customButtonRef}
          type="button"
          className={range === 'custom' ? 'active' : ''}
          aria-pressed={range === 'custom'}
          aria-haspopup="dialog"
          aria-expanded={customMenuOpen}
          aria-label={range === 'custom' && customRange ? t('range.customAria', { label: customRangeLabel }) : t('range.customDialog')}
          title={t('range.customTitle')}
          onClick={toggleCustomMenu}
        >
          <Calendar className="h-3.5 w-3.5" />
          <span>{range === 'custom' && customRange ? customRangeLabel : t('range.custom')}</span>
        </button>
        {customMenuOpen && createPortal(
          <div
            className="custom-range-popover"
            data-header-popover
            ref={customPopoverRef}
            role="dialog"
            aria-label={t('range.customDialog')}
            style={customPopoverStyle}
            onKeyDown={handleCustomMenuKeyDown}
          >
            <div className="theme-menu-heading">{t('range.customDialog')}</div>
            <div className="custom-range-presets" role="group" aria-label={t('range.presetsAria')}>
              {CUSTOM_RANGE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="custom-range-preset"
                  onClick={() => { const today = now(); applyCustomRange(preset.resolve(today, userDay(today, dayStartHour))); }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="custom-range-fields">
              <label className="custom-range-field">
                <span>{t('range.start')}</span>
                <input
                  ref={customStartRef}
                  type="date"
                  value={draftStart}
                  max={todayIso}
                  onChange={(event) => { setDraftStart(event.target.value); setCustomError(''); }}
                />
              </label>
              <label className="custom-range-field">
                <span>{t('range.end')}</span>
                <input
                  type="date"
                  value={draftEnd}
                  min={draftStart || undefined}
                  max={todayIso}
                  onChange={(event) => { setDraftEnd(event.target.value); setCustomError(''); }}
                />
              </label>
            </div>
            <DisclosureNote className="custom-range-error" role="alert">{customError}</DisclosureNote>
            <div className="custom-range-actions">
              <span className="custom-range-hint">{t('range.hint', { days: MAX_CUSTOM_RANGE_DAYS })}</span>
              <button type="button" className="custom-range-apply" onClick={submitCustomDraft}>{t('range.apply')}</button>
            </div>
          </div>,
          document.body,
        )}
      </div>
    </div>
  );
}

interface TokenModeToggleProps {
  showTotalTokens: boolean;
  onToggleTokenMode: () => void;
  cachedTokens?: number;
}

/** 概览指标的「有效 / 含缓存」口径；趋势与专属分析始终用有效 Token。 */
export function TokenModeToggle({ showTotalTokens, onToggleTokenMode, cachedTokens }: TokenModeToggleProps) {
  useLang();
  const tokenModeIndicatorRef = useSegmentedIndicator<HTMLDivElement>();
  return (
    <div ref={tokenModeIndicatorRef} className="segmented tl-seg" role="group" aria-label={t('tokenMode.aria')}>
      <button
        className={!showTotalTokens ? 'active' : ''}
        aria-pressed={!showTotalTokens}
        onClick={() => showTotalTokens && onToggleTokenMode()}
        title={cachedTokens === 0
          ? t('tokenMode.effectiveNoCache')
          : t('tokenMode.effectiveTitle')}
      >
        {t('tokenMode.effective')}
      </button>
      <button
        className={showTotalTokens ? 'active' : ''}
        aria-pressed={showTotalTokens}
        onClick={() => !showTotalTokens && onToggleTokenMode()}
        title={cachedTokens === 0
          ? t('tokenMode.totalNoCache')
          : t('tokenMode.totalTitle')}
      >
        {t('tokenMode.total')}
      </button>
    </div>
  );
}

interface CloudDeviceSelectProps {
  deviceFilter: string;
  deviceList: string[];
  onDeviceFilterChange: (filter: string) => void;
}

/** 云端汇总下的设备筛选；本机视图没有这一项。 */
export function CloudDeviceSelect({ deviceFilter, deviceList, onDeviceFilterChange }: CloudDeviceSelectProps) {
  useLang();
  const localDeviceId = useLocalDeviceId();
  return (
    <Select
      className="control-select"
      aria-label={t('cloudDevice.aria')}
      value={deviceFilter}
      onChange={(event) => onDeviceFilterChange(event.target.value)}
    >
      <option value="all_cloud">{t('cloudDevice.all')}</option>
      {deviceList.map((machine) => (
        <option key={machine} value={machine}>
          {deviceOptionLabel(machine, localDeviceId)}
        </option>
      ))}
    </Select>
  );
}

export function ShareCardButton({ onOpenShareCard }: { onOpenShareCard: () => void }) {
  useLang();
  return (
    <button
      className="icon-command share-card-toggle"
      title={t('shareCard.title')}
      aria-label={t('shareCard.title')}
      onClick={onOpenShareCard}
    >
      <Share2 className="h-4 w-4" />
      <span>{t('shareCard.label')}</span>
    </button>
  );
}
