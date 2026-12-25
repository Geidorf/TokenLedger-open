import type {
  AppSettings,
  DbInfo,
  QuotaProviderEnvelope,
  QuotaSyncStatus,
} from "../types";
import { t, type MessageKey } from "../i18n";
import {
  enabledLocalQuotaProviderCount,
  isCompanyQuotaProvider,
  LOCAL_QUOTA_PROVIDERS,
  type LocalQuotaSettings,
} from "./quotaProviders";

export type SettingsNavigationStatusTone = "attention" | "ready" | "neutral";

export interface SettingsNavigationStatus {
  label: string;
  tone: SettingsNavigationStatusTone;
}

export type SettingsDestinationIcon =
  "Cloud" | "CircleGauge" | "Sliders" | "ImageIcon" | "DollarSign" | "Database" | "AppWindow" | "Route" | "Wallet" | "Archive";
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
   * 不会出现「界面换了词、搜索找不到」。
   */
  itemKeys: MessageKey[];
  /** 少数没有独立消息键的检索词（如「扫描间隔」这类说法），仍然写字面量。 */
  extraTerms?: string[];
  /**
   * 用户按「想做的事」去搜时会用、但界面上没有印着的说法（恢复、换电脑、价格……），
   * 一条消息里用空格隔开，中英各写各的（模拟用户评审）。
   */
  searchTermsKey?: MessageKey;
  icon: SettingsDestinationIcon;
}

/** 目录的顺序也是设置的产品优先级：先日常偏好，再账户与低频管理。 */
export const SETTINGS_DESTINATIONS: SettingsDestination[] = [
  {
    id: "settings-scan",
    itemKeys: [
      "language.card.title", "language.option.system", "dayRollover.card.title",
      "shell.scan.aria", "scanStartup.autostart.label", "scanStartup.startMinimized.label", "scanStartup.trayNumber.label",
    ],
    extraTerms: ["扫描间隔", "今天的预估费用"],
    labelKey: 'settingsNav.scan.label',
    descriptionKey: 'settingsNav.scan.description',
    keywords: ["常用", "日志", "托盘", "菜单栏", "开机", "language", "english", "chinese"],
    searchTermsKey: 'settingsNav.scan.searchTerms',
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
    keywords: ["账户", ...LOCAL_QUOTA_PROVIDERS.map((provider) => provider.name.toLowerCase())],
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
    searchTermsKey: 'settingsNav.pricing.searchTerms',
    icon: "DollarSign",
  },
  {
    // 评审 I11：备份、恢复与几种不经云端的同步原来挤在「数据与帮助」里，单独成区。
    id: "settings-backup",
    itemKeys: [
      "backup.title", "backup.export.action", "backup.restore.preview", "backup.auto.enabled",
      "peer.title", "externalLedger.title",
    ],
    labelKey: 'settingsNav.backup.label',
    descriptionKey: 'settingsNav.backup.description',
    keywords: ["webdav", "tlbackup", "backup", "restore"],
    searchTermsKey: 'settingsNav.backup.searchTerms',
    icon: "Archive",
  },
  {
    id: "settings-data",
    itemKeys: [
      "dataHelp.cleanup.dateAria", "dataHelp.db.reclaimable", "dataHelp.db.size", "dataHelp.db.total",
      "dataHelp.db.span", "project.toggle", "project.hide",
      "dataHelp.aboutCard.title", "updateCheck.versionLabel", "updateCheck.toggleLabel",
    ],
    labelKey: 'settingsNav.data.label',
    descriptionKey: 'settingsNav.data.description',
    keywords: ["数据", "csv", "回收", "战报", "项目", "工作目录", "隐私", "update", "version", "release"],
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

/**
 * 分区内的卡片锚点：分区之间搬过家的那几张卡（评审 I11）各有一个不随分区变的地址，
 * 以后再调整分区，只改这张表，链接、原生事件与手册里的地址都不用动。
 * 值是卡片现在所在的分区；卡片元素的 id 就是键本身。
 */
const SETTINGS_ITEM_SECTIONS: Readonly<Record<string, string>> = {
  "settings-language": "settings-scan",
  "settings-day-start": "settings-scan",
  "settings-local-backup": "settings-backup",
  "settings-webdav-sync": "settings-backup",
  "settings-peer-usage": "settings-backup",
  "settings-external-ledger": "settings-backup",
  "settings-update": "settings-data",
};

export interface SettingsAnchorTarget {
  /** 要打开的分区。 */
  section: string;
  /** 分区里要滚到的卡片（元素 id）；整区锚点没有。 */
  item?: string;
}

/**
 * 任何一个设置锚点最终落在哪：现有分区、分区内卡片、或旧版本用过的地址。
 * 设置页、`useHashNavigation` 与原生 `open-settings` 事件都经这一处解析，认不出的返回 null。
 */
export function resolveSettingsAnchor(anchor: string | null | undefined): SettingsAnchorTarget | null {
  const key = (anchor ?? "").replace(/^#/, "").trim().toLowerCase();
  if (!key) return null;
  if (SETTINGS_DESTINATIONS.some((destination) => destination.id === key)) return { section: key };
  if (Object.prototype.hasOwnProperty.call(SETTINGS_ITEM_SECTIONS, key)) {
    return { section: SETTINGS_ITEM_SECTIONS[key], item: key };
  }
  const legacy = legacySettingsRedirect(key);
  return legacy ? { section: legacy } : null;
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
      destination.searchTermsKey ? t(destination.searchTermsKey) : '',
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
    | "wallpaper_consent_version"
    | "wallpaper_desktop_enabled"
    | "wallpaper_lockscreen_enabled"
    | "autostart_enabled"
    | "start_minimized"
    | "tray_hover_widget_enabled"
    | "widget_open_at_startup"
    | "desktop_widget_enabled"
    | "model_access_enabled"
  > & LocalQuotaSettings;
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
  count: number,
  cloud: SettingsNavigationState["cloud"],
): string {
  if (!cloud.configured) return t('settingsNav.status.pendingConfigure', { count });
  if (!cloud.authenticated) return t('settingsNav.status.pendingSignIn', { count });
  if (!cloud.capabilityVerified) return t('settingsNav.status.pendingVerify', { count });
  if (!cloud.firstSyncCompleted) return t('settingsNav.status.pendingFirstSync', { count });
  return t('settingsNav.status.pending', { count });
}

export function settingsNavigationStatus(
  id: string,
  state: SettingsNavigationState,
): SettingsNavigationStatus | null {
  switch (id) {
    case "settings-cloud":
      if (!state.cloud.configured)
        return { label: t('settingsNav.status.notConfigured'), tone: "attention" };
      if (!state.cloud.authenticated)
        return { label: t('settingsNav.status.signedOut'), tone: "attention" };
      if (!state.cloud.capabilityVerified)
        return { label: t('settingsNav.status.needsVerify'), tone: "attention" };
      if (!state.cloud.firstSyncCompleted)
        return { label: t('settingsNav.status.needsSync'), tone: "attention" };
      return { label: t('settingsNav.status.ready'), tone: "ready" };
    case "settings-quota": {
      const localEnabledCount = enabledLocalQuotaProviderCount(state.appSettings);
      if (state.quotaSyncStatus.state === "error")
        return { label: t('settingsNav.status.needsAttention'), tone: "attention" };
      if (state.quotaSyncStatus.state === "auth-required")
        return { label: t('settingsNav.status.needsSignIn'), tone: "attention" };
      if (state.quotaSyncStatus.state === "syncing")
        return { label: t('settingsNav.status.syncing'), tone: "neutral" };
      if (
        state.quotaSyncStatus.enabled &&
        state.quotaSyncStatus.state === "active"
      )
        return { label: t('settingsNav.status.synced'), tone: "ready" };
      const companySnapshotCount = state.quotaProviders.filter(
        (provider) =>
          isCompanyQuotaProvider(provider.providerId) &&
          (provider.status === "ok" || provider.status === "stale"),
      ).length;
      if (companySnapshotCount > 0)
        return { label: t('settingsNav.status.sourceCount', { count: companySnapshotCount }), tone: "ready" };
      return localEnabledCount > 0
        ? { label: t('settingsNav.status.enabledCount', { count: localEnabledCount }), tone: "ready" }
        : { label: t('settingsNav.status.needsAuthorize'), tone: "neutral" };
    }
    case "settings-scan":
      return state.appSettings.start_minimized
        ? { label: t('settingsNav.status.configured'), tone: "ready" }
        : { label: t('settingsNav.status.default'), tone: "neutral" };
    case "settings-model-access":
      return state.appSettings.model_access_enabled === true
        ? { label: t('settingsNav.status.on'), tone: "ready" }
        : { label: t('settingsNav.status.off'), tone: "neutral" };
    case "settings-widget": {
      // 徽章要能一眼看出「现在到底有几块挂件会出现」，所以按两块分别报，
      // 而不是把开关数加起来——启动时钉住只是托盘挂件的一个附加行为。
      const tray = state.appSettings.tray_hover_widget_enabled ||
        state.appSettings.widget_open_at_startup;
      const desktop = state.appSettings.desktop_widget_enabled;
      if (tray && desktop) return { label: t('settingsNav.status.trayAndDesktop'), tone: "ready" };
      if (tray) return { label: t('settingsNav.status.trayOnly'), tone: "ready" };
      if (desktop) return { label: t('settingsNav.status.desktopOnly'), tone: "ready" };
      return { label: t('settingsNav.status.off'), tone: "neutral" };
    }
    case "settings-wallpaper":
      if (state.appSettings.wallpaper_consent_version < 1)
        return { label: t('settingsNav.status.needsConsent'), tone: "attention" };
      return state.appSettings.wallpaper_desktop_enabled ||
        state.appSettings.wallpaper_lockscreen_enabled
        ? { label: t('settingsNav.status.enabled'), tone: "ready" }
        : { label: t('settingsNav.status.paused'), tone: "neutral" };
    case "settings-pricing":
      if (state.pricing.error) return { label: t('settingsNav.status.needsRepair'), tone: "attention" };
      if (state.pricing.dirty) return { label: t('settingsNav.status.unsaved'), tone: "attention" };
      if (state.pricing.migrationNoticeOpen)
        return { label: t('settingsNav.status.tidied'), tone: "attention" };
      return { label: t('settingsNav.status.loaded'), tone: "ready" };
    case "settings-data":
      if (state.dbInfoError) return { label: t('settingsNav.status.readFailed'), tone: "attention" };
      if (!state.dbInfo) return { label: t('settingsNav.status.reading'), tone: "neutral" };
      return state.dbInfo.unsyncedRecords > 0
        ? {
            label: pendingDataStatusLabel(
              state.dbInfo.unsyncedRecords,
              state.cloud,
            ),
            tone: "attention",
          }
        : { label: t('settingsNav.status.nothingToSync'), tone: "ready" };
    default:
      return null;
  }
}
