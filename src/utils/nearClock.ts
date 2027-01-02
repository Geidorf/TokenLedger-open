import { getLang } from '../i18n';
import { formatLocalDateTime } from './format';

/** 不远的将来是几点：今天只写钟点，一周内写星期，再远写日期（只写星期会认错周）。重置与预测的用完时刻共用。 */
export function nearClock(at: Date, now: number): string {
  const today = new Date(now);
  const days = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
    - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (days >= 7) return formatLocalDateTime(at, getLang(), 'monthDayTimeNarrow');
  return formatLocalDateTime(at, getLang(), days >= 1 ? 'weekdayTime' : 'clock');
}
