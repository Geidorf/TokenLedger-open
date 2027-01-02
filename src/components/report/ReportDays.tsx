import { useId, useState, type CSSProperties } from 'react';
import { LocateFixed } from 'lucide-react';
import { t } from '../../i18n';
import { formatNum, formatTokens } from '../../utils/format';
import { reportBars, type PeriodReport } from '../../utils/periodReport';
import { InfoTip } from '../InfoTip';

const WEEKDAY_KEYS = [
  'periodReport.dayBars.weekday.1',
  'periodReport.dayBars.weekday.2',
  'periodReport.dayBars.weekday.3',
  'periodReport.dayBars.weekday.4',
  'periodReport.dayBars.weekday.5',
  'periodReport.dayBars.weekday.6',
  'periodReport.dayBars.weekday.7',
] as const;

function weekday(date: string) {
  // Dates are already in the selected ledger zone. Do not shift them to the device zone.
  return t(WEEKDAY_KEYS[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7]);
}

export function ReportDays({ report }: { report: PeriodReport }) {
  const titleId = useId();
  const [selection, setSelection] = useState<number | null>(null);
  const { totals, daysComplete } = report;
  const { bars: days, peak: peakDay, monthly } = reportBars(report);
  const shortDate = (date: string) => (monthly ? date : date.slice(5));
  const peak = days.findIndex((day) => day.date === peakDay?.date);
  const index = selection ?? peak;
  const selected = days[index];
  const inspect = t(monthly ? 'reportCopy.inspectMonth' : 'reportCopy.inspect');
  const dense = days.length > 14;
  const interactive = days.length > 1;
  const atPeak = index === peak;
  const peakReading = peakDay ? t('periodReport.dayBars.peak', { date: shortDate(peakDay.date), tokens: formatTokens(peakDay.tokens) }) : '';
  return (
    <section className="panel report-card report-days" aria-labelledby={titleId}>
      <header className="report-card-header">
        <h2 id={titleId}>{t(monthly ? 'periodReport.monthBars.title' : 'periodReport.dayBars.title')}</h2>
        {daysComplete && selected && peakDay && (
          <>
            {interactive && <InfoTip label={inspect}>{inspect}</InfoTip>}
            <div className="report-day-reading">
              <time dateTime={selected.date}>{shortDate(selected.date)}</time>
              <strong>{formatNum(selected.tokens)}</strong>
              <span>Token</span>
              <span className="report-day-share">{t('reportCopy.share', { value: (100 * selected.tokens / totals.effectiveTokens).toFixed(1) })}</span>
            </div>
            {interactive && (
              <button type="button" className="report-peak" onClick={() => setSelection(null)} aria-label={peakReading}>
                {/* 两种说法占同一格，按长的那种留宽度：拖着看每一天时，左边的读数不跟着挪。 */}
                <span className="tl-fade" data-open={atPeak || undefined}><LocateFixed size={15} aria-hidden="true" />{t(monthly ? 'reportCopy.peakMonth' : 'reportCopy.peak')}</span>
                <span className="tl-fade" data-open={!atPeak || undefined}><LocateFixed size={15} aria-hidden="true" />{peakReading}</span>
              </button>
            )}
          </>
        )}
      </header>
      {!daysComplete || !selected || !peakDay ? (
        <p className="report-empty">{!daysComplete ? t('reportCopy.incomplete') : t('periodReport.dayBars.empty')}</p>
      ) : (
        <div className="report-day-bars" data-dense={dense || undefined} style={{ '--day-step': `${100 / days.length}%` } as CSSProperties}>
          {days.map((day, i) => (
            <div key={day.date} className="report-day" aria-hidden="true" data-selected={index === i || undefined}>
              <span className="report-day-bar" style={{ height: `${(day.tokens / peakDay.tokens) * 100}%` }} />
              {(!dense || i === 0 || i === days.length - 1 || i % 7 === 0 && i < days.length - 3) && (
                <span className="report-day-label">{monthly ? Number(day.date.slice(5)) : dense ? day.date.slice(-2) : weekday(day.date)}</span>
              )}
            </div>
          ))}
          {interactive && (
            <input
              type="range" min={1} max={days.length} step={1} value={index + 1}
              aria-labelledby={titleId}
              aria-valuetext={`${selected.date} · ${formatNum(selected.tokens)} Token`}
              onChange={(event) => setSelection(event.target.valueAsNumber - 1)}
            />
          )}
        </div>
      )}
    </section>
  );
}
