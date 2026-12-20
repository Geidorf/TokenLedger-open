import type {
  AppSettings,
  DbInfo,
  QuotaProviderEnvelope,
  QuotaSyncStatus,
} from "../types";
import { t, type MessageKey } from "../i18n";

export type SettingsNavigationStatusTone = "attention" | "ready" | "neutral";

export interface SettingsNavigationStatus {
  label: string;
  tone: SettingsNavigationStatusTone;
}

export type SettingsDestinationIcon =
  "Cloud" | "CircleGauge" | "Sliders" | "ImageIcon" | "DollarSign" | "Database" | "AppWindow" | "Route" | "Wallet";
export interface SettingsDestination {
  id: string;
  /** 分组名与说明的消息键：侧栏渲染与搜索都取当前语言的译文，不再各存一份中文。 */
  labelKey: MessageKey;
  descriptionKey: MessageKey;
  keywords: string[];
  /**
   * 分区里那些设置项自己印着的字。搜索原来只看 label/description/keywords，
   * 于是「停留」搜不到「停留多久才弹出」——用户按控件上的字去搜是最自然的做法，
   * 却什么都搜不出来（T10.128 P1）。
   *
   * 这些设置项自己已经有消息键，所以这里存**键**而不是中文副本：界面改名时搜索自动跟上，
   * 不会出现「界面换了词、搜索找不到」（backlog 1c 的正解）。
   */
  itemKeys: MessageKey[];
  /** 少数没有独立消息键的检索词（如「扫描间隔」这类说法），仍然写字面量。 */
  extraTerms?: string[];
  icon: SettingsDestinationIcon;
}

/** 目录的顺序也是设置的产品优先级：先日常偏好，再账户与低频管理。 */
export const SETTINGS_DESTINATIONS: SettingsDestination[] = [
  {
    id: "settings-scan",
    itemKeys: [
      "shell.scan.aria", "scanStartup.autostart.label", "scanStartup.startMinimized.label", "scanStartup.trayNumber.label",
    ],
    extraTerms: ["扫描间隔", "今天的预估费用"],
    labelKey: 'settingsNav.scan.label',
    descriptionKey: 'settingsNav.scan.description',
    keywords: ["常用", "日志", "托盘", "菜单栏", "开机"],
    icon: "Sliders",
  },
  {
    id: "settings-widget",
    itemKeys: [
      "widgetSection.popover.showOnHover.label", "widgetSection.popoverDelay.label", "widgetSection.popover.pinOnLaunch.label", "widgetSection.desktop.enabled.label",
      "widgetSection.layout.label", "widgetSection.theme.label", "widgetSection.defaultRange.label", "widgetSection.quotaSource.label",
    ],
    labelKey: 'settingsNav.widget.label',
    descriptionKey: 'settingsNav.widget.description',
    keywords: ["常用", "托盘", "挂件", "小组件", "悬停", "常驻"],
    icon: "AppWindow",
  },
  {
    id: "settings-wallpaper",
    itemKeys: [
      "wall.desktop.enable", "wall.lock.enable", "wall.lock.interval", "wall.source",
      "wall.devices",
    ],
    extraTerms: ["桌面壁纸刷新间隔", "壁纸效果预览"],
    labelKey: 'settingsNav.wallpaper.label',
    descriptionKey: 'settingsNav.wallpaper.description',
    keywords: ["常用", "动态背景", "锁屏", "预览"],
    icon: "ImageIcon",
  },
  {
    id: "settings-cloud",
    itemKeys: [
      "cloud.email", "cloud.password", "cloud.signInStatus", "cloud.config.edit",
      "qs.sync.status",
    ],
    extraTerms: ["Supabase URL", "Publishable Key"],
    labelKey: 'settingsNav.cloud.label',
    descriptionKey: 'settingsNav.cloud.description',
    keywords: ["账户", "同步", "supabase"],
    icon: "Cloud",
  },
  {
    id: "settings-quota",
    itemKeys: [
      "qs.claude.configAria", "qs.claude.probe", "qs.custom.nameAria", "qs.custom.urlAria",
      "qs.custom.keyAria", "qs.sync.toggle", "qs.snapshots.title",
    ],
    extraTerms: ["允许读取 Claude Code 额度快照", "授权读取 Claude 订阅额度"],
    labelKey: 'settingsNav.quota.label',
    descriptionKey: 'settingsNav.quota.description',
    keywords: ["账户", "codex", "claude", "antigravity"],
    icon: "CircleGauge",
  },
  {
    id: "settings-budget",
    itemKeys: [
      "budget.notify.label", "budget.form.addTitle", "budget.form.periodAria", "budget.form.scopeAria",
      "budget.form.limitAria", "budget.form.warnAria", "webhook.enabled.label", "webhook.form.addTitle",
      "webhook.action.test",
    ],
    labelKey: 'settingsNav.budget.label',
    descriptionKey: 'settingsNav.budget.description',
    keywords: ["预算", "超支", "告警", "通知", "费用", "token", "webhook", "飞书", "钉钉", "企业微信", "slack", "discord", "群机器人"],
    icon: "Wallet",
  },
  {
    id: "settings-model-access",
    itemKeys: [
      "settingsNav.modelAccess.label",
    ],
    labelKey: 'settingsNav.modelAccess.label',
    descriptionKey: 'settingsNav.modelAccess.description',
    keywords: ["网关", "供应商", "路由", "Agent", "CC Switch"],
    icon: "Route",
  },
  {
    id: "settings-pricing",
    itemKeys: [
      "pricing.json.aria", "pricing.mode.aria", "settingsNav.pricing.label",
    ],
    labelKey: 'settingsNav.pricing.label',
    descriptionKey: 'settingsNav.pricing.description',
    keywords: ["数据", "费用", "美元", "models.dev"],
    icon: "DollarSign",
  },
  {
    id: "settings-data",
    itemKeys: [
      "dataHelp.cleanup.dateAria", "dataHelp.db.reclaimable", "dataHelp.db.size", "dataHelp.db.total",
      "dataHelp.db.span", "project.toggle", "project.hide",
    ],
    labelKey: 'settingsNav.data.label',
    descriptionKey: 'settingsNav.data.description',
    keywords: ["数据", "csv", "回收", "战报", "项目", "工作目录", "隐私"],
    icon: "Database",
  },
];

/**
 * 旧 API 配置锚点进入恢复设置；总开关关闭时也能处理旧恢复凭据。
 */
const LEGACY_SETTINGS_REDIRECTS: Readonly<Record<string, "settings-model-access">> = {
  "settings-api-profiles": "settings-model-access",
  "api-profiles": "settings-model-access",
};

export function legacySettingsRedirect(anchor: string | null | undefined): "settings-model-access" | null {
  const key = (anchor ?? "").replace(/^#/, "");
  return Object.prototype.hasOwnProperty.call(LEGACY_SETTINGS_REDIRECTS, key)
    ? LEGACY_SETTINGS_REDIRECTS[key]
    : null;
}

export function findSettingsDestinations(query: string): SettingsDestination[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return SETTINGS_DESTINATIONS;
  return SETTINGS_DESTINATIONS.filter((destination) =>
    [
      t(destination.labelKey),
      t(destination.descriptionKey),
      ...destination.keywords,
      ...destination.itemKeys.map((key) => t(key)),
      ...(destination.extraTerms ?? []),
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(normalized),
  );
}

export interface SettingsNavigationState {
  cloud: {
    configured: boolean;
    authenticated: boolean;
    capabilityVerified: boolean;
    firstSyncCompleted: boolean;
  };
  quotaSyncStatus: Pick<QuotaSyncStatus, "enabled" | "state">;
  quotaProviders: Array<Pick<QuotaProviderEnvelope, "providerId" | "status">>;
  appSettings: Pick<
    AppSettings,
    | "quota_codex_local_enabled"
    | "quota_claude_statusline_enabled"
    | "quota_claude_codexbar_enabled"
    | "quota_antigravity_local_enabled"
    | "wallpaper_consent_version"
    | "wallpaper_desktop_enabled"
    | "wallpaper_lockscreen_enabled"
    | "autostart_enabled"
    | "start_minimized"
    | "tray_hover_widget_enabled"
    | "widget_open_at_startup"
    | "desktop_widget_enabled"
    | "model_access_enabled"
  >;
  pricing: {
    error: string;
    dirty: boolean;
    /**
     * 「设置 → 模型价格」顶部的价格整理提示还开着（没点「知道了，不再提示」）。
     * 多数人很久才会打开这一节，目录上挂「已整理」，提示才不会一直没人看到
     * （T10.189 评审 §9 第 2 点，T10.202）。
     */
    migrationNoticeOpen: boolean;
  };
  dbInfo: Pick<DbInfo, "unsyncedRecords"> | null;
  /**
   * 读取数据库信息失败时的错误文案。没有它的话，`dbInfo` 为 null 这一个状态
   * 同时表示「正在读」和「读失败了」，目录徽章就会在失败后永远停在「读取中」——
   * 面板里明明已经显示了错误，目录却在骗人。
   */
  dbInfoError: string;
}

function pendingDataStatusLabel(
  unsyncedRecords: number,
  cloud: SettingsNavigationState["cloud"],
): string {
  const countLabel = `${unsyncedRecords}条`;
  if (!cloud.configured) return `先配置 · ${countLabel}`;
  if (!cloud.authenticated) return `先登录 · ${countLabel}`;
  if (!cloud.capabilityVerified) return `先验证 · ${countLabel}`;
  if (!cloud.firstSyncCompleted) return `首次同步 · ${countLabel}`;
  return `${unsyncedRecords} 条待同步`;
}

export function settingsNavigationStatus(
  id: string,
  state: SettingsNavigationState,
): SettingsNavigationStatus | null {
  switch (id) {
    case "settings-cloud":
      if (!state.cloud.configured)
        return { label: "未配置", tone: "attention" };
      if (!state.cloud.authenticated)
        return { label: "未登录", tone: "attention" };
      if (!state.cloud.capabilityVerified)
        return { label: "待验证", tone: "attention" };
      if (!state.cloud.firstSyncCompleted)
        return { label: "待同步", tone: "attention" };
      return { label: "已就绪", tone: "ready" };
    case "settings-quota": {
      const localEnabledCount = [
        state.appSettings.quota_codex_local_enabled,
        state.appSettings.quota_claude_statusline_enabled ||
          state.appSettings.quota_claude_codexbar_enabled,
        state.appSettings.quota_antigravity_local_enabled,
      ].filter(Boolean).length;
      if (state.quotaSyncStatus.state === "error")
        return { label: "需处理", tone: "attention" };
      if (state.quotaSyncStatus.state === "auth-required")
        return { label: "待登录", tone: "attention" };
      if (state.quotaSyncStatus.state === "syncing")
        return { label: "同步中", tone: "neutral" };
      if (
        state.quotaSyncStatus.enabled &&
        state.quotaSyncStatus.state === "active"
      )
        return { label: "已同步", tone: "ready" };
      const companySnapshotCount = state.quotaProviders.filter(
        (provider) =>
          provider.providerId.startsWith("company-openapi-") &&
          (provider.status === "ok" || provider.status === "stale"),
      ).length;
      if (companySnapshotCount > 0)
        return { label: `${companySnapshotCount} 个来源`, tone: "ready" };
      return localEnabledCount > 0
        ? { label: `${localEnabledCount} 个启用`, tone: "ready" }
        : { label: "待授权", tone: "neutral" };
    }
    case "settings-scan":
      return state.appSettings.start_minimized
        ? { label: "已配置", tone: "ready" }
        : { label: "默认", tone: "neutral" };
    case "settings-model-access":
      return state.appSettings.model_access_enabled === true
        ? { label: "已开启", tone: "ready" }
        : { label: "已关闭", tone: "neutral" };
    case "settings-widget": {
      // 徽章要能一眼看出「现在到底有几块挂件会出现」，所以按两块分别报，
      // 而不是把开关数加起来——启动时钉住只是托盘挂件的一个附加行为。
      const tray = state.appSettings.tray_hover_widget_enabled ||
        state.appSettings.widget_open_at_startup;
      const desktop = state.appSettings.desktop_widget_enabled;
      if (tray && desktop) return { label: "托盘+桌面", tone: "ready" };
      if (tray) return { label: "仅托盘", tone: "ready" };
      if (desktop) return { label: "仅桌面", tone: "ready" };
      return { label: "已关闭", tone: "neutral" };
    }
    case "settings-wallpaper":
      if (state.appSettings.wallpaper_consent_version < 1)
        return { label: "需确认", tone: "attention" };
      return state.appSettings.wallpaper_desktop_enabled ||
        state.appSettings.wallpaper_lockscreen_enabled
        ? { label: "已启用", tone: "ready" }
        : { label: "已暂停", tone: "neutral" };
    case "settings-pricing":
      if (state.pricing.error) return { label: "需修复", tone: "attention" };
      if (state.pricing.dirty) return { label: "未保存", tone: "attention" };
      if (state.pricing.migrationNoticeOpen)
        return { label: "已整理", tone: "attention" };
      return { label: "已加载", tone: "ready" };
    case "settings-data":
      if (state.dbInfoError) return { label: "读取失败", tone: "attention" };
      if (!state.dbInfo) return { label: "读取中", tone: "neutral" };
      return state.dbInfo.unsyncedRecords > 0
        ? {
            label: pendingDataStatusLabel(
              state.dbInfo.unsyncedRecords,
              state.cloud,
            ),
            tone: "attention",
          }
        : { label: "无待同步", tone: "ready" };
    default:
      return null;
  }
}
