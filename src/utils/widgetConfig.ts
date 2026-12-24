import type { AppSettings, RangeKey } from '../types';
import type { QuotaWindowHighlight } from './quotaOverview';
import { t } from '../i18n';

/**
 * 桌面挂件的内容配置（T10.124）。
 *
 * 桌面端有两块挂件：托盘挂件是"我主动去看一眼"，桌面小组件是"它一直在那儿"。
 * 两者用途不同，因此各自持有一份配置，对齐 Android 的每实例 `WidgetConfig`
 * （`mode / providerId / range / theme`）。取值是闭合集合，Rust 的
 * `settings.rs` 用同一组字符串，两端都以"未知即回落到默认"为准。
 */

export type WidgetSurface = 'popover' | 'desktop';
export type WidgetLayout = 'usage' | 'combo' | 'quota' | 'compact' | 'routing' | 'panel';
export type WidgetThemeMode = 'system' | 'light' | 'dark';
/** 挂件只提供主看板范围的一个子集；写成 `Extract` 是为了两边不会各自漂移。 */
export type WidgetRange = Extract<RangeKey, 'today' | 'week' | 'month'>;

export interface WidgetConfig {
  layout: WidgetLayout;
  theme: WidgetThemeMode;
  range: WidgetRange;
  /** null = 自动挑最吃紧的一条窗口；否则只看这个来源。 */
  providerId: string | null;
}

export const WIDGET_LAYOUTS: ReadonlyArray<{
  id: WidgetLayout;
  label: string;
  description: string;
}> = [
  { id: 'usage', get label() { return t('widgetCfg.layout.usage.label'); }, get description() { return t('widgetCfg.layout.usage.description'); } },
  { id: 'combo', get label() { return t('widgetCfg.layout.combo.label'); }, get description() { return t('widgetCfg.layout.combo.description'); } },
  { id: 'quota', get label() { return t('widgetCfg.layout.quota.label'); }, get description() { return t('widgetCfg.layout.quota.description'); } },
  { id: 'compact', get label() { return t('widgetCfg.layout.compact.label'); }, get description() { return t('widgetCfg.layout.compact.description'); } },
  { id: 'routing', get label() { return t('widgetCfg.layout.routing.label'); }, get description() { return t('widgetCfg.layout.routing.description'); } },
  { id: 'panel', get label() { return t('widgetCfg.layout.panel.label'); }, get description() { return t('widgetCfg.layout.panel.description'); } },
];

/** 托盘挂件的默认板式（Rust `DEFAULT_POPOVER_LAYOUT`）：一屏看完额度、今日用量与网关，还能直接开关。 */
const DEFAULT_POPOVER_LAYOUT: WidgetLayout = 'panel';

/** 托盘数字显示哪一项（`tray_text_metric`）；Rust `TRAY_TEXT_METRICS` 用同一组字符串。 */
export type TrayTextMetric = 'cost' | 'quota';
export const TRAY_TEXT_METRICS: ReadonlyArray<{ id: TrayTextMetric; label: string }> = [
  { id: 'cost', get label() { return t('widgetCfg.metric.cost'); } },
  { id: 'quota', get label() { return t('widgetCfg.metric.quota'); } },
];

export function parseTrayTextMetric(value: unknown): TrayTextMetric {
  return value === 'quota' ? 'quota' : 'cost';
}

// 主题三个取值的名字已经说尽了它们的行为，不再配 description：
// 下拉框里写着「跟随系统」，旁边再写一行「随系统深浅色切换」只是重复。
export const WIDGET_THEMES: ReadonlyArray<{ id: WidgetThemeMode; label: string }> = [
  { id: 'system', get label() { return t('widgetCfg.theme.system'); } },
  { id: 'light', get label() { return t('widgetCfg.theme.light'); } },
  { id: 'dark', get label() { return t('widgetCfg.theme.dark'); } },
];

export const WIDGET_RANGES: ReadonlyArray<{
  id: WidgetRange;
  label: string;
  previous: string;
}> = [
  { id: 'today', get label() { return t('range.today'); }, get previous() { return t('widgetCfg.range.todayPrevious'); } },
  { id: 'week', get label() { return t('range.week'); }, get previous() { return t('widgetCfg.range.weekPrevious'); } },
  { id: 'month', get label() { return t('range.month'); }, get previous() { return t('widgetCfg.range.monthPrevious'); } },
];

/**
 * 托盘悬停的停留时长（T10.125）。托盘图标只有十几像素宽，去点旁边的图标、
 * 去右下角看时间都会从它上面扫过；没有停留判定就变成"路过即弹出"。
 * 数值单位是毫秒，与 Rust 的 `HOVER_SHOW_DELAY_MS` / `TRAY_HOVER_DELAY_MAX_MS` 对齐。
 */
export const TRAY_HOVER_DELAY_CHOICES: ReadonlyArray<{
  ms: number;
  label: string;
  hint: string;
}> = [
  { ms: 0, get label() { return t('widgetCfg.delay.instant.label'); }, get hint() { return t('widgetCfg.delay.instant.hint'); } },
  { ms: 250, get label() { return t('widgetCfg.delay.quick.label'); }, get hint() { return t('widgetCfg.delay.quick.hint'); } },
  { ms: 450, get label() { return t('widgetCfg.delay.standard.label'); }, get hint() { return t('widgetCfg.delay.standard.hint'); } },
  { ms: 900, get label() { return t('widgetCfg.delay.relaxed.label'); }, get hint() { return t('widgetCfg.delay.relaxed.hint'); } },
];

export const TRAY_HOVER_DELAY_MAX_MS = 2000;
export const DEFAULT_TRAY_HOVER_DELAY_MS = 450;

/** 手改过的设置文件可能给出任意数字；夹回合法区间，非数字回落默认。 */
export function parseTrayHoverDelay(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TRAY_HOVER_DELAY_MS;
  return Math.min(Math.max(Math.round(value), 0), TRAY_HOVER_DELAY_MAX_MS);
}

export const DEFAULT_WIDGET_CONFIG: WidgetConfig = {
  layout: 'usage',
  theme: 'system',
  range: 'today',
  providerId: null,
};

function parseFrom<T extends string>(
  options: ReadonlyArray<{ id: T }>,
  value: unknown,
  fallback: T,
): T {
  return options.some((option) => option.id === value) ? (value as T) : fallback;
}

export const parseWidgetThemeMode = (value: unknown): WidgetThemeMode =>
  parseFrom(WIDGET_THEMES, value, DEFAULT_WIDGET_CONFIG.theme);
export const parseWidgetRange = (value: unknown): WidgetRange =>
  parseFrom(WIDGET_RANGES, value, DEFAULT_WIDGET_CONFIG.range);

interface WidgetSettingKeys {
  layout: 'widget_popover_layout' | 'widget_desktop_layout';
  theme: 'widget_popover_theme' | 'widget_desktop_theme';
  range: 'widget_popover_range' | 'widget_desktop_range';
  provider: 'widget_popover_provider' | 'widget_desktop_provider';
}

/** 设置键按形态成组，调用方不必在四个地方各拼一次字符串。 */
export function widgetSettingKeys(surface: WidgetSurface): WidgetSettingKeys {
  return surface === 'desktop'
    ? {
        layout: 'widget_desktop_layout',
        theme: 'widget_desktop_theme',
        range: 'widget_desktop_range',
        provider: 'widget_desktop_provider',
      }
    : {
        layout: 'widget_popover_layout',
        theme: 'widget_popover_theme',
        range: 'widget_popover_range',
        provider: 'widget_popover_provider',
      };
}

export function widgetConfigFromSettings(
  settings: Partial<AppSettings> | null | undefined,
  surface: WidgetSurface,
): WidgetConfig {
  const defaultLayout = surface === 'popover' ? DEFAULT_POPOVER_LAYOUT : DEFAULT_WIDGET_CONFIG.layout;
  if (!settings) return { ...DEFAULT_WIDGET_CONFIG, layout: defaultLayout };
  const keys = widgetSettingKeys(surface);
  const provider = settings[keys.provider];
  return {
    layout: parseFrom(WIDGET_LAYOUTS, settings[keys.layout], defaultLayout),
    theme: parseWidgetThemeMode(settings[keys.theme]),
    range: parseWidgetRange(settings[keys.range]),
    providerId: typeof provider === 'string' && provider.trim() ? provider : null,
  };
}

/**
 * 挂件窗口的第一帧画在设置读回来之前。把上次读到的主题留在本机，`index.html` 的开屏脚本和
 * 挂件的初始状态都从它开始，开窗时不会先亮一下别的底色。键名与 `index.html` 里写的是同一个。
 */
const widgetThemeKey = (surface: WidgetSurface) => `tokenledger:widget-theme:${surface}`;

export function rememberedWidgetTheme(surface: WidgetSurface): WidgetThemeMode {
  try {
    return parseWidgetThemeMode(window.localStorage.getItem(widgetThemeKey(surface)));
  } catch {
    return DEFAULT_WIDGET_CONFIG.theme;
  }
}

export function rememberWidgetTheme(surface: WidgetSurface, theme: WidgetThemeMode): void {
  try {
    window.localStorage.setItem(widgetThemeKey(surface), theme);
  } catch {
    // 存不了就等设置读回来再换色，挂件照常可用。
  }
}

/** `system` 跟随系统；显式选择永远压过系统偏好。 */
export function resolveWidgetTheme(mode: WidgetThemeMode, prefersLight: boolean): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  return prefersLight ? 'light' : 'dark';
}

export interface WidgetQuotaSelection {
  highlights: QuotaWindowHighlight[];
  /** 钉住了某个来源、但当前一条都读不到。 */
  pinnedMissing: boolean;
}

/**
 * 按配置挑出要显示的额度窗口。
 *
 * 钉住的来源读不到时返回空集合并置 `pinnedMissing`，由界面显示"这个来源现在读不到"。
 * 不做"回退成全部来源"——Android 的 `widgetLayoutProviders` 正是用 `?: providers`
 * 兜底，结果钉在单一来源上的小组件在该来源掉线后开始显示别人的额度，
 * 用户完全看不出换了对象。
 */
export function selectWidgetQuota(
  highlights: readonly QuotaWindowHighlight[],
  providerId: string | null,
): WidgetQuotaSelection {
  if (!providerId) return { highlights: [...highlights], pinnedMissing: false };
  const matched = highlights.filter((item) => item.providerId === providerId);
  return { highlights: matched, pinnedMissing: matched.length === 0 };
}
