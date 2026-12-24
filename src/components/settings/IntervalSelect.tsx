import { t, useLang } from '../../i18n';
import { Select } from '../Select';

/** 自定义值怎么写：整分钟、整小时写成分钟或小时，其余照实写秒，不四舍五入成一个不存在的档位。 */
export function intervalDurationLabel(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return t('interval.hours', { n: seconds / 3600 });
  if (seconds >= 60 && seconds % 60 === 0) return t('interval.minutes', { n: seconds / 60 });
  return t('interval.seconds', { n: seconds });
}

function presetLabel(minutes: number): string {
  if (minutes === 1) return t('interval.everyMinute');
  if (minutes === 60) return t('interval.everyHour');
  return t('interval.everyMinutes', { n: minutes });
}

/**
 * 「多久做一次」的设置：直接选分钟档位，不让人按秒填数字（评审 I7）。存储仍是秒，后端的下限不变。
 * 已存的值不在档位里（旧版本手填的、或改过配置文件的）时原样保留，显示成「自定义」；
 * 只有用户自己选了别的档位才会改写它。
 */
export function IntervalSelect({
  seconds,
  presetMinutes,
  'aria-label': ariaLabel,
  disabled = false,
  onChange,
}: {
  seconds: number;
  presetMinutes: readonly number[];
  'aria-label': string;
  disabled?: boolean;
  onChange: (seconds: number) => void;
}) {
  useLang();
  const isPreset = presetMinutes.some((minutes) => minutes * 60 === seconds);
  return (
    <Select
      className="settings-select"
      aria-label={ariaLabel}
      value={seconds}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {presetMinutes.map((minutes) => (
        <option key={minutes} value={minutes * 60}>{presetLabel(minutes)}</option>
      ))}
      {!isPreset && (
        <option value={seconds}>{t('interval.custom', { duration: intervalDurationLabel(seconds) })}</option>
      )}
    </Select>
  );
}
