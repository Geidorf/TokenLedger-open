import { Sun } from 'lucide-react';
import { SettingsCard, SettingsGroup, SettingsRow, useSettingAutoSave } from './SettingsPrimitives';
import { t, useLang } from '../../i18n';
import { Select } from '../Select';

/** 日切小时的可选值：后端 `settings.rs` 把 `day_rollover_hour` 夹在 0–6。 */
export const DAY_ROLLOVER_HOURS = [0, 1, 2, 3, 4, 5, 6] as const;

export interface DayRolloverCardProps {
  /** 当前设置值；`undefined` 表示设置还没读到，控件先禁用。 */
  value: number | undefined;
  disabled?: boolean;
  /** 立即保存；返回（或 resolve 成）false 表示没存上，行内会给「重试」。 */
  onChange: (next: number) => unknown;
}

/**
 * 「每天的起始时刻」。
 *
 * 为什么要单独一张卡：它改变的是**日期归属**，不是显示格式。把它混进外观设置里，
 * 用户会以为调的是排版；而它的真实后果是「凌晨 2 点的用量算今天还是昨天」。
 *
 * 只做 0–6 点：更晚的日切会让「今天」跨越两个自然工作日，看板与预算的语义都会变得难以解释。
 */
export function DayRolloverCard({ value, disabled = false, onChange }: DayRolloverCardProps) {
  useLang();
  const current = value ?? 0;
  const save = useSettingAutoSave<'day_rollover_hour'>((_key: string, next: number) => onChange(next));
  return (
    <SettingsCard id="settings-day-start" title={t('dayRollover.card.title')} description={t('dayRollover.card.hint')}>
      <SettingsGroup>
        <SettingsRow
          label={t('dayRollover.card.title')}
          hint={t('dayRollover.note')}
          icon={Sun}
          saveFeedback={save.feedbackFor('day_rollover_hour')}
        >
          <Select
            className="settings-select"
            aria-label={t('dayRollover.select.aria')}
            value={current}
            disabled={disabled || value === undefined}
            onChange={(event) => save.change('day_rollover_hour', Number(event.target.value))}
          >
            {DAY_ROLLOVER_HOURS.map((hour) => (
              <option key={hour} value={hour}>
                {hour === 0 ? t('dayRollover.option.zero') : t('dayRollover.option.hour', { hour })}
              </option>
            ))}
          </Select>
        </SettingsRow>
      </SettingsGroup>
    </SettingsCard>
  );
}
