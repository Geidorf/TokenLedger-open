import type { CustomDateRange, DataScope, RangeKey } from '../../types';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { CloudDeviceSelect, RangeControl, ShareCardButton } from '../RangeControls';
import { periodTitle, stepPeriod } from '../../utils/periodStep';
import { t, useLang } from '../../i18n';

export interface UsageToolbarProps {
  /** 概览带战报；明细只按同一范围与设备取数，不显示它。 */
  variant: 'overview' | 'requests';
  dataScope: DataScope;
  range: RangeKey;
  customRange: CustomDateRange | null;
  onRangeChange: (range: RangeKey, bounds?: CustomDateRange | null) => void;
  deviceFilter: string;
  deviceList: string[];
  onDeviceFilterChange: (filter: string) => void;
  onOpenShareCard?: () => void;
  now?: () => Date;
  /** 一天从几点开始；只有本机数据按它分天，云端汇总按日历日。 */
  dayStartHour?: number;
}

const currentTime = () => new Date();

/** 正在看的是哪一段，以及它的前一段、后一段。 */
export function PeriodStepper({ range, customRange, onRangeChange, now = currentTime, dayStartHour }: Pick<UsageToolbarProps, 'range' | 'customRange' | 'onRangeChange'> & { now?: () => Date; dayStartHour: number }) {
  const at = now();
  const { dates, name } = periodTitle(range, customRange, at, dayStartHour);
  const step = (direction: -1 | 1) => {
    const target = stepPeriod(range, customRange, direction, now(), dayStartHour);
    if (target) onRangeChange(target.range, target.bounds);
  };
  if (range === 'all') return null;
  return (
    <div className="period-stepper" role="group" aria-label={t('period.aria')}>
      <button type="button" aria-label={t('period.previous')} title={t('period.previous')} onClick={() => step(-1)}><ChevronLeft aria-hidden="true" /></button>
      <span aria-live="polite">{dates || name}</span>
      <button type="button" aria-label={t('period.next')} title={t('period.next')} disabled={!stepPeriod(range, customRange, 1, at, dayStartHour)} onClick={() => step(1)}><ChevronRight aria-hidden="true" /></button>
    </div>
  );
}

/** 概览与明细的工具行：看哪一段时间、哪台设备，概览还有战报。 */
export function UsageToolbar({
  variant,
  dataScope,
  range,
  customRange,
  onRangeChange,
  deviceFilter,
  deviceList,
  onDeviceFilterChange,
  onOpenShareCard,
  now = currentTime,
  dayStartHour = 0,
}: UsageToolbarProps) {
  useLang();
  const startHour = dataScope === 'local' ? dayStartHour : 0;
  return (
    <div className="usage-toolbar" role="group" aria-label={variant === 'overview' ? t('usage.toolbar.overviewAria') : t('usage.toolbar.requestsAria')}>
      <RangeControl range={range} customRange={customRange} onRangeChange={onRangeChange} now={now} dayStartHour={startHour} />
      <PeriodStepper range={range} customRange={customRange} onRangeChange={onRangeChange} now={now} dayStartHour={startHour} />
      {/* 明细自己有设备筛选；只有从概览带着一台设备过来时，才把它写在这里、也在这里取消。 */}
      {dataScope === 'cloud' && (variant === 'overview' || deviceFilter !== 'all_cloud') && (
        <CloudDeviceSelect deviceFilter={deviceFilter} deviceList={deviceList} onDeviceFilterChange={onDeviceFilterChange} />
      )}
      {variant === 'overview' && onOpenShareCard && (
        <div className="usage-toolbar-end"><ShareCardButton onOpenShareCard={onOpenShareCard} /></div>
      )}
    </div>
  );
}
