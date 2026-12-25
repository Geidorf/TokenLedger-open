import {
  Filter,
  Hourglass,
  LayoutGrid,
  MousePointerClick,
  Palette,
  Rocket,
  Timer,
} from "lucide-react";
import type { AppSettings, BusyState, QuotaProviderEnvelope, SettingChange, GeneralSettingKey } from "../../types";
import { providerDisplayName } from "../../utils/quotaOverview";
import {
  TRAY_HOVER_DELAY_CHOICES,
  WIDGET_LAYOUTS,
  WIDGET_RANGES,
  WIDGET_THEMES,
  parseTrayHoverDelay,
  parseWidgetThemeMode,
  rememberWidgetTheme,
  widgetConfigFromSettings,
  widgetSettingKeys,
  type WidgetSurface,
} from "../../utils/widgetConfig";
import { WidgetPreview } from "../widget/WidgetPreview";
import { RoutingPublishCard } from "./RoutingPublishCard";
import { t } from "../../i18n";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
  useSettingAutoSave,
} from "./SettingsPrimitives";
import { Select } from '../Select';

/**
 * 桌面挂件设置（T10.123 建分区，T10.124 补内容配置）。
 *
 * 桌面端有两块挂件，此前它们没有自己的分区：三个开关散在「扫描与启动」的两张卡片里，
 * 设置目录里也没有对应条目（更边缘的壁纸反而有独立分区）。更糟的是「启动时显示桌面挂件」
 * 这条开关实际打开的是**托盘挂件**（`widget_open_at_startup` → `widget_window::show_pinned`），
 * 名字指向了另一块挂件。这里把两块挂件各自成卡、各自说清楚，命名与托盘菜单保持一致：
 *
 * - **托盘挂件**：从托盘 / 菜单栏图标旁弹出，指针移开即收起，单击钉住。
 * - **桌面小组件**：常驻桌面层（壁纸之上、其他窗口之下），记住拖动后的位置。
 *
 * 两块挂件的**内容配置各存一份**（板式 / 主题 / 默认范围 / 额度来源），对齐 Android 的
 * 每实例 `WidgetConfig`：「扫一眼就走」和「一直摆在那儿」要看的东西本来就不一样。
 */

type QuotaProviderOption = Pick<
  QuotaProviderEnvelope,
  "providerId" | "displayName"
> &
  Partial<Pick<QuotaProviderEnvelope, "scope">>;

export interface WidgetSectionProps {
  appSettings: AppSettings;
  busy: BusyState;
  /** 可钉住的额度来源；空数组时「只看某个来源」这一项只剩「全部来源」。 */
  quotaProviders: QuotaProviderOption[];
  onSettingChange: SettingChange;
}

interface ContentGroupProps extends WidgetSectionProps {
  surface: WidgetSurface;
  /** 用在 aria-label 前缀上：一页里有两组同名控件，读屏必须能区分。 */
  surfaceName: string;
}

/**
 * 悬停停留时长。托盘图标很窄，去点旁边的图标或滑向右下角都会扫过它，
 * 旧实现在 `Enter` 事件上直接弹出，于是"路过"被当成"想看"。
 */
function TrayHoverDelayRow(props: WidgetSectionProps) {
  const { appSettings, busy } = props;
  const delay = parseTrayHoverDelay(appSettings.tray_hover_delay_ms);
  const choice = TRAY_HOVER_DELAY_CHOICES.find((item) => item.ms === delay);
  const save = useSettingAutoSave<GeneralSettingKey>(props.onSettingChange);
  return (
    <SettingsRow
      label={t('widgetSection.popoverDelay.label')}
      hint={choice?.hint ?? t('widgetSection.popoverDelay.hint', { delay })}
      icon={Hourglass}
      saveFeedback={save.feedbackFor("tray_hover_delay_ms")}
    >
      <Select
        className="settings-select"
        aria-label={t('widgetSection.popoverDelay.aria')}
        value={String(delay)}
        disabled={busy.settings || !appSettings.tray_hover_widget_enabled}
        onChange={(event) => save.change("tray_hover_delay_ms", Number(event.target.value))}
      >
        {TRAY_HOVER_DELAY_CHOICES.map((item) => (
          <option key={item.ms} value={item.ms}>
            {item.label}
          </option>
        ))}
        {!choice && <option value={delay}>{t('widgetSection.popoverDelay.custom', { delay })}</option>}
      </Select>
    </SettingsRow>
  );
}

function WidgetContentGroup(props: ContentGroupProps) {
  const { appSettings, busy, quotaProviders, surface, surfaceName } = props;
  const keys = widgetSettingKeys(surface);
  const config = widgetConfigFromSettings(appSettings, surface);
  const layout = WIDGET_LAYOUTS.find((item) => item.id === config.layout);
  const save = useSettingAutoSave<GeneralSettingKey>(props.onSettingChange);
  // 钉住的来源可能已被删除或掉线。此时下拉框里必须留一条对应的选项，
  // 否则控件会显示空白，看上去像「没选来源」，而挂件其实还钉着它。
  const pinnedMissing =
    config.providerId !== null &&
    !quotaProviders.some((item) => item.providerId === config.providerId);
  // 钉住的是来源：同一来源有几个账号时只列一次，选中后几个账号都显示。
  const sources = quotaProviders.filter((item, index) => (
    quotaProviders.findIndex((other) => other.providerId === item.providerId) === index
  ));
  return (
    <SettingsGroup>
      <SettingsRow
        label={t('widgetSection.layout.label')}
        hint={layout?.description}
        icon={LayoutGrid}
        saveFeedback={save.feedbackFor(keys.layout)}
      >
        <Select
          className="settings-select"
          aria-label={t('widgetSection.layout.aria', { surface: surfaceName })}
          value={config.layout}
          disabled={busy.settings}
          onChange={(event) => save.change(keys.layout, event.target.value)}
        >
          {WIDGET_LAYOUTS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <SettingsRow label={t('widgetSection.theme.label')} icon={Palette} saveFeedback={save.feedbackFor(keys.theme)}>
        <Select
          className="settings-select"
          aria-label={t('widgetSection.theme.aria', { surface: surfaceName })}
          value={config.theme}
          disabled={busy.settings}
          onChange={(event) => {
            // 挂件窗口可能还没开过：先替它记下，第一次打开就是这个底色。
            rememberWidgetTheme(surface, parseWidgetThemeMode(event.target.value));
            save.change(keys.theme, event.target.value);
          }}
        >
          {WIDGET_THEMES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <SettingsRow
        label={t('widgetSection.defaultRange.label')}
        hint={t('widgetSection.defaultRange.hint')}
        icon={Timer}
        saveFeedback={save.feedbackFor(keys.range)}
      >
        <Select
          className="settings-select"
          aria-label={t('widgetSection.defaultRange.aria', { surface: surfaceName })}
          value={config.range}
          disabled={busy.settings}
          onChange={(event) => save.change(keys.range, event.target.value)}
        >
          {WIDGET_RANGES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <SettingsRow
        label={t('widgetSection.quotaSource.label')}
        hint={
          pinnedMissing
            ? t('widgetSection.quotaSource.unreadableHint')
            : t('widgetSection.quotaSource.autoHint')
        }
        icon={Filter}
        saveFeedback={save.feedbackFor(keys.provider)}
      >
        <Select
          className="settings-select"
          aria-label={t('widgetSection.quotaSource.aria', { surface: surfaceName })}
          value={config.providerId ?? ""}
          disabled={busy.settings}
          onChange={(event) => save.change(keys.provider, event.target.value || null)}
        >
          <option value="">{t('widgetSection.quotaSource.all')}</option>
          {sources.map((item) => (
            <option key={item.providerId} value={item.providerId}>
              {providerDisplayName(item)}
            </option>
          ))}
          {pinnedMissing && (
            <option value={config.providerId ?? ""}>
              {t('widgetSection.quotaSource.unreadable', { provider: config.providerId ?? '' })}
            </option>
          )}
        </Select>
      </SettingsRow>
    </SettingsGroup>
  );
}

export function WidgetSection(props: WidgetSectionProps) {
  const { appSettings, busy } = props;
  return (
    <SettingsSection id="widget" title={t('widgetSection.section.title')}>
      <SettingsCard
        title={t('widgetSection.popover.cardTitle')}
        description={t('widgetSection.popover.cardDescription')}
      >
        <SettingsGroup>
          <SettingsToggleRow
            label={t('widgetSection.popover.showOnHover.label')}
            hint={t('widgetSection.popover.showOnHover.hint')}
            icon={MousePointerClick}
            checked={appSettings.tray_hover_widget_enabled}
            disabled={busy.settings}
            busy={busy.settings}
            onChange={(checked) =>
              props.onSettingChange("tray_hover_widget_enabled", checked)
            }
          />
          <TrayHoverDelayRow {...props} />
          <SettingsToggleRow
            label={t('widgetSection.popover.pinOnLaunch.label')}
            hint={t('widgetSection.popover.pinOnLaunch.hint')}
            icon={Rocket}
            checked={appSettings.widget_open_at_startup}
            disabled={busy.settings}
            busy={busy.settings}
            onChange={(checked) =>
              props.onSettingChange("widget_open_at_startup", checked)
            }
          />
        </SettingsGroup>
        <WidgetContentGroup {...props} surface="popover" surfaceName={t('widgetSection.popover.surfaceName')} />
        {/* 静态预览（T10.192，P12）：复用挂件的同一张卡片，按这块挂件当前的板式、主题与默认范围画示例数据。 */}
        <WidgetPreview surface="popover" config={widgetConfigFromSettings(appSettings, "popover")} />
      </SettingsCard>
      <SettingsCard
        title={t('widgetSection.desktop.cardTitle')}
        description={t('widgetSection.desktop.cardDescription')}
      >
        <SettingsGroup>
          <SettingsToggleRow
            label={t('widgetSection.desktop.enabled.label')}
            hint={t('widgetSection.desktop.enabled.hint')}
            icon={LayoutGrid}
            checked={appSettings.desktop_widget_enabled}
            disabled={busy.settings}
            busy={busy.settings}
            onChange={(checked) =>
              props.onSettingChange("desktop_widget_enabled", checked)
            }
          />
        </SettingsGroup>
        <WidgetContentGroup {...props} surface="desktop" surfaceName={t('widgetSection.desktop.surfaceName')} />
        <WidgetPreview surface="desktop" config={widgetConfigFromSettings(appSettings, "desktop")} />
      </SettingsCard>
      {/* 常驻：路由同步是从「手机动态壁纸」里发现的功能，藏起来只会让人以为没有。
          关闭状态由卡片自己的开关与说明表达，不需要在容器层再做一次可见性判断。 */}
      <RoutingPublishCard
        appSettings={appSettings}
        busy={props.busy}
        onSettingChange={props.onSettingChange}
      />
    </SettingsSection>
  );
}
