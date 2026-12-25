import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarClock } from 'lucide-react';
import { useModalDialogFocus } from '../../hooks/useModalDialogFocus';
import { t } from '../../i18n';
import {
  applyPriceToAllHistory,
  latestPriceChange,
  movePriceChange,
  pricePeriods,
  withdrawPriceChange,
  type PricePeriod,
} from '../../utils/priceSchedule';
import { ModalDialogShell } from '../ModalDialogShell';
import '../../styles/priceSchedule.css';

function periodLabel({ from, until }: PricePeriod) {
  if (from && until) return t('pricing.schedule.between', { from, until });
  if (from) return t('pricing.schedule.from', { date: from });
  return t('pricing.schedule.before', { date: until ?? '' });
}

/** 一个型号的价格段：看每段用什么价，撤回最近一次改价、换生效日或改成用于全部历史。 */
export function PriceScheduleDialog({ model, config, onChange, onClose }: {
  model: string;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const { dialogRef, cancelRef } = useModalDialogFocus({ onEscape: onClose });
  const current = latestPriceChange(config)?.date ?? '';
  const [date, setDate] = useState(current);
  const moved = date === current ? null : movePriceChange(config, date);
  const apply = (next: Record<string, unknown>) => {
    onChange(next);
    onClose();
  };
  const rate = (value: number | null) => (value === null ? '—' : String(value));

  return createPortal(
    <ModalDialogShell
      title={t('pricing.schedule.title', { model })}
      titleId="price-schedule-title"
      describedBy="price-schedule-note"
      role="dialog"
      variantClass="confirm-dialog-primary price-schedule-dialog"
      icon={<CalendarClock className="h-5 w-5" />}
      onClose={onClose}
      sectionRef={dialogRef}
      stopPropagation
      footer={(
        <>
          <button ref={cancelRef} className="ghost-inline" type="button" onClick={onClose}>{t('ui.cancel')}</button>
          <button className="ghost-inline" type="button" onClick={() => apply(applyPriceToAllHistory(config))}>
            {t('pricing.schedule.all')}
          </button>
          <button className="ghost-inline" type="button" onClick={() => apply(withdrawPriceChange(config))}>
            {t('pricing.schedule.withdraw')}
          </button>
          <button className="primary-inline" type="button" disabled={!moved} onClick={() => moved && apply(moved)}>
            {t('pricing.schedule.move')}
          </button>
        </>
      )}
    >
      <table className="price-schedule-table">
        <thead>
          <tr>
            <th scope="col">{t('pricing.schedule.period')}</th>
            <th scope="col">{t('pricing.column.input')}</th>
            <th scope="col">{t('pricing.column.output')}</th>
            <th scope="col">{t('pricing.column.cacheInput')}</th>
            <th scope="col">{t('pricing.column.cacheWrite')}</th>
          </tr>
        </thead>
        <tbody>
          {pricePeriods(config).map((period) => (
            <tr key={period.until ?? 'current'}>
              <th scope="row">{periodLabel(period)}</th>
              <td>{rate(period.rates.input)}</td>
              <td>{rate(period.rates.output)}</td>
              <td>{rate(period.rates.cache_input)}</td>
              <td>{rate(period.rates.cache_write)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="price-schedule-date">
        {t('pricing.schedule.date')}
        <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </label>
      <p id="price-schedule-note" className="confirm-dialog-description">{t('pricing.schedule.note')}</p>
    </ModalDialogShell>,
    document.body,
  );
}
