import { formatTokens } from '../utils/format';
import { getLang, t, type MessageKey } from '../i18n';
import { localDateKey } from '../utils/localDate';
import type { ReactNode } from 'react';
import { rhythmLevel } from '../utils/insightRules';
import { DAY_KEY, heatmapCoverageNote, type HeatmapCoverage } from '../utils/heatmapWindow';

export interface YearHeatmapProps {
  heatmap: Record<string, number>;
  onSelectDate?: (date: string) => void;
  /** 要画的公历年；缺省为今天所在年。 */
  year?: number;
  /** 查询覆盖；缺省视为当年已到来的日期都已查询（专属看板等年度底图的既有语义）。 */
  coverage?: HeatmapCoverage | null;
  /** 今天（YYYY-MM-DD）；缺省用本机日期。 */
  today?: string;
  /** 单格数值的写法；缺省按 Token 写。 */
  formatValue?: (value: number) => string;
}

const formatTokenValue = (value: number) => t('heatmap.tokensUnit', { value: formatTokens(value) });

const WEEKDAY_KEYS: MessageKey[] = ['heatmap.wd.0', 'heatmap.wd.1', 'heatmap.wd.2', 'heatmap.wd.3', 'heatmap.wd.4', 'heatmap.wd.5', 'heatmap.wd.6'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];


/**
 * 查询实际覆盖的本地日期闭区间（YYYY-MM-DD）。区间外且没有记录的日期没有被查询，不能画成 0（GLB-01）。
 * - `start = null`：不设起点（“全部”）。
 * - `end = null`：无法确认这份快照查询到哪一天，只有响应里有记录的日期算已知。
 */
export function YearHeatmap({ heatmap, onSelectDate, year: yearProp, coverage, today, formatValue }: YearHeatmapProps) {
  const todayKey = today && DAY_KEY.test(today) ? today : localDateKey(new Date());
  const year = yearProp ?? Number(todayKey.slice(0, 4));
  const inCoverage = (date: string) => !coverage
    || (coverage.end !== null && (coverage.start === null || date >= coverage.start) && date <= coverage.end);
  // 有记录的日期就是已知数据；覆盖只决定“没有记录”的日期是已知的 0 还是未查询。
  const observedDays = Object.entries(heatmap)
    .filter(([date, tokens]) => date.startsWith(`${year}-`) && date <= todayKey && tokens > 0);
  const totalTokens = observedDays.reduce((sum, [, tokens]) => sum + tokens, 0);
  const peak = observedDays.reduce<[string, number] | null>(
    (current, entry) => (!current || entry[1] > current[1] ? entry : current),
    null,
  );
  // 与分时段节奏格同一把尺（T10.111 `rhythmLevel`）：按本年已知日期的峰值相对分 5 档，单色相由浅到深。
  const maxTokens = peak ? peak[1] : 0;
  const coverageNote = heatmapCoverageNote(year, coverage, todayKey);
  const cellValue = formatValue ?? formatTokenValue;
  const summary = t('heatmap.summary', {
    year,
    days: observedDays.length,
    total: cellValue(totalTokens),
    peak: peak ? t('heatmap.summaryPeak', { date: peak[0], value: cellValue(peak[1]) }) : '',
    note: coverageNote,
  }).trimEnd();
  const hasInteractiveDays = observedDays.length > 0 && typeof onSelectDate === 'function';

  return (
    <div
      className="year-heatmap"
      role="group"
      aria-label={summary}
      tabIndex={hasInteractiveDays ? -1 : 0}
    >
      {Array.from({ length: 12 }, (_, monthIdx) => {
        const month = monthIdx + 1;
        const daysInMonth = new Date(year, month, 0).getDate();
        const firstDay = new Date(year, month - 1, 1).getDay();
        const cells: ReactNode[] = [];

        for (let i = 0; i < firstDay; i += 1) {
          cells.push(<div key={`pad-${i}`} className="heatmap-cell heat-empty" />);
        }

        for (let day = 1; day <= daysInMonth; day += 1) {
          const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const isFuture = date > todayKey;
          const known = !isFuture && (inCoverage(date) || Object.prototype.hasOwnProperty.call(heatmap, date));
          const tokens = known ? heatmap[date] || 0 : 0;
          const level = known ? rhythmLevel(tokens, maxTokens) : 0;
          const isClickable = known && tokens > 0 && typeof onSelectDate === 'function';

          // 未来与未查询的日期没有数据，读屏与悬停提示都不能说成 0 Token。
          const valueLabel = isFuture ? t('heatmap.future') : known ? cellValue(tokens) : t('heatmap.notQueried');
          const title = `${date}: ${valueLabel}${isClickable ? t('heatmap.clickTitle') : ''}`;
          const ariaLabel = isClickable ? t('heatmap.clickAria', { date, value: valueLabel }) : `${date}: ${valueLabel}`;
          const stateClass = isFuture ? ' heat-future' : !known ? ' heat-unknown' : level === 0 ? ' heat-0' : '';
          const cellClass = `heatmap-cell${stateClass}${isClickable ? ' cursor-pointer hover:ring-1 hover:ring-primary' : ''}`;
          const dataLevel = level > 0 ? level : undefined;

          if (isClickable) {
            cells.push(
              <button
                key={date}
                type="button"
                role="button"
                tabIndex={0}
                className={cellClass}
                data-level={dataLevel}
                title={title}
                aria-label={ariaLabel}
                onClick={() => onSelectDate(date)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDate(date);
                  }
                }}
              />,
            );
          } else {
            cells.push(
              <div
                key={date}
                className={cellClass}
                data-level={dataLevel}
                title={title}
                aria-label={ariaLabel}
              />,
            );
          }
        }

        return (
          <div key={month} className="heatmap-month">
            <div className="heatmap-month-title">{t('heatmap.month', { month: getLang() === 'en' ? EN_MONTHS[monthIdx] : month })}</div>
            <div className="heatmap-weekdays">
              {WEEKDAY_KEYS.map((key) => (
                <span key={key}>{t(key)}</span>
              ))}
            </div>
            <div className="heatmap-days">{cells}</div>
          </div>
        );
      })}
    </div>
  );
}

export default YearHeatmap;
