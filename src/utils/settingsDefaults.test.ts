import { describe, expect, it } from 'vitest';
import golden from '../../fixtures/settings-defaults-v1/defaults.json';
import { DAY_ROLLOVER_HOURS } from '../components/settings/DayRolloverCard';
import { parseGatewayPort } from '../features/gateway/GatewayRuntimeCard';
import { DEFAULT_SETTINGS } from '../types';
import { FALLBACK_CLI_NAME } from './quotaDisplay';
import {
  parseTrayHoverDelay,
  TRAY_HOVER_DELAY_CHOICES,
  TRAY_TEXT_METRICS,
  WIDGET_LAYOUTS,
  WIDGET_RANGES,
  WIDGET_THEMES,
} from './widgetConfig';

describe('settings-defaults-v1', () => {
  it('界面默认值与后端同一份', () => {
    const defaults = Object.fromEntries(Object.entries(golden.defaults)
      .map(([key, value]) => [key.replace('{bridge}', FALLBACK_CLI_NAME.toLowerCase()), value]));
    expect(DEFAULT_SETTINGS).toEqual(defaults);
    for (const key of golden.backendOnly) expect(DEFAULT_SETTINGS).not.toHaveProperty(key);
  });

  it('设置控件只给后端认得的取值', () => {
    const ids = (options: ReadonlyArray<{ id: string }>) => options.map((option) => option.id);
    expect(ids(TRAY_TEXT_METRICS)).toEqual(golden.choices.tray_text_metric);
    expect(ids(WIDGET_LAYOUTS)).toEqual(golden.choices.widget_popover_layout);
    expect(ids(WIDGET_THEMES)).toEqual(golden.choices.widget_popover_theme);
    expect(ids(WIDGET_RANGES)).toEqual(golden.choices.widget_popover_range);
  });

  it('设置控件的范围与后端收敛的边界相同', () => {
    const { tray_hover_delay_ms: delay, day_rollover_hour: hour, gateway_port: port } = golden.ranges;
    expect(parseTrayHoverDelay(delay.max + 1)).toBe(delay.max);
    expect(Math.max(...TRAY_HOVER_DELAY_CHOICES.map((choice) => choice.ms))).toBeLessThanOrEqual(delay.max);
    expect(Math.max(...DAY_ROLLOVER_HOURS)).toBe(hour.max);
    expect(parseGatewayPort(String(port.min))).toBe(port.min);
    expect(parseGatewayPort(String(port.min - 1))).toBeNull();
  });
});
