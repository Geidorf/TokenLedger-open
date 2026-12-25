import { afterEach, describe, expect, it } from "vitest";

// 工程没装 @types/node；这条用例只需要 cwd，声明一下比引入整套类型便宜。
declare const process: { cwd(): string };
import {
  findSettingsDestinations,
  legacySettingsRedirect,
  resolveSettingsAnchor,
  settingsNavigationStatus,
  SETTINGS_DESTINATIONS,
  type SettingsNavigationState,
} from "./settingsNavigation";
import { setLangPreference, t } from "../i18n";

function pricingState(pricing: Partial<SettingsNavigationState["pricing"]>): SettingsNavigationState {
  return {
    cloud: { configured: true, authenticated: true, capabilityVerified: true, firstSyncCompleted: true },
    quotaSyncStatus: { enabled: false, state: "disabled" },
    quotaProviders: [],
    appSettings: {
      quota_codex_local_enabled: false,
      quota_claude_enabled: false,
      quota_claude_statusline_enabled: false,
      quota_claude_fallback_cli_enabled: false,
      quota_antigravity_local_enabled: false,
      quota_antigravity_fallback_cli_enabled: false,
      wallpaper_consent_version: 1,
      wallpaper_desktop_enabled: false,
      wallpaper_lockscreen_enabled: false,
      autostart_enabled: false,
      start_minimized: false,
      tray_hover_widget_enabled: false,
      widget_open_at_startup: false,
      desktop_widget_enabled: false,
    },
    pricing: { error: "", dirty: false, migrationNoticeOpen: false, ...pricing },
    dbInfo: null,
    dbInfoError: "",
  };
}

describe("「模型价格」目录徽章", () => {
  it("价格整理提示没关时挂「已整理」，与其他提醒同一种样式", () => {
    expect(settingsNavigationStatus("settings-pricing", pricingState({ migrationNoticeOpen: true })))
      .toEqual({ label: "已整理", tone: "attention" });
    expect(settingsNavigationStatus("settings-pricing", pricingState({})))
      .toEqual({ label: "已加载", tone: "ready" });
  });

  it("价格表坏了或有未保存的修改时，这两件事优先", () => {
    expect(settingsNavigationStatus("settings-pricing", pricingState({ migrationNoticeOpen: true, error: "价格表读取失败" })))
      .toEqual({ label: "需修复", tone: "attention" });
    expect(settingsNavigationStatus("settings-pricing", pricingState({ migrationNoticeOpen: true, dirty: true })))
      .toEqual({ label: "未保存", tone: "attention" });
  });
});

describe("英文界面的目录徽章", () => {
  afterEach(() => setLangPreference("zh"));

  it("各种状态下都不出现中文", () => {
    setLangPreference("en");
    const base = pricingState({});
    const states: SettingsNavigationState[] = [
      base,
      { ...base, dbInfoError: "failed" },
      ...["error", "auth-required", "syncing", "active"].map((state) => ({ ...base, quotaSyncStatus: { enabled: true, state } }) as SettingsNavigationState),
      { ...base, quotaProviders: [{ providerId: "company-openapi-rnd", status: "ok" }] },
      { ...base, appSettings: { ...base.appSettings, start_minimized: true, quota_codex_local_enabled: true, tray_hover_widget_enabled: true, wallpaper_desktop_enabled: true } },
      { ...base, appSettings: { ...base.appSettings, desktop_widget_enabled: true, wallpaper_consent_version: 0 } },
      { ...base, appSettings: { ...base.appSettings, desktop_widget_enabled: true, tray_hover_widget_enabled: true, model_access_enabled: true } },
      ...[{ error: "x" }, { dirty: true }, { migrationNoticeOpen: true }].map(pricingState),
      ...[0, 1, 2, 3, 4].map((done) => ({
        ...base,
        cloud: { configured: done > 0, authenticated: done > 1, capabilityVerified: done > 2, firstSyncCompleted: done > 3 },
        dbInfo: { unsyncedRecords: 12 },
      })),
      { ...base, dbInfo: { unsyncedRecords: 0 } },
    ];
    const labels = states.flatMap((state) => SETTINGS_DESTINATIONS.map(({ id }) => settingsNavigationStatus(id, state)?.label ?? ""));
    expect(labels.filter((label) => /[\u4e00-\u9fff]/u.test(label))).toEqual([]);
    expect(labels).toContain("Sign in · 12");
  });
});

describe("「模型接入」分区（U-112）", () => {
  it("目录徽章跟随总开关", () => {
    const state = pricingState({});
    expect(settingsNavigationStatus("settings-model-access", state))
      .toEqual({ label: "已关闭", tone: "neutral" });
    const enabled = { ...state, appSettings: { ...state.appSettings, model_access_enabled: true } };
    expect(settingsNavigationStatus("settings-model-access", enabled))
      .toEqual({ label: "已开启", tone: "ready" });
  });

  it("搜网关或 CC Switch 只落到独立的模型接入分区", () => {
    expect(findSettingsDestinations("网关").map((item) => item.id)).toEqual(["settings-model-access"]);
    expect(findSettingsDestinations("cc switch").map((item) => item.id)).toEqual(["settings-model-access"]);
  });
});

describe("settings destinations", () => {
  it("把扫描、挂件与壁纸放在日常偏好的前面", () => {
    expect(SETTINGS_DESTINATIONS.map((item) => item.id).slice(0, 3)).toEqual([
      "settings-scan",
      "settings-widget",
      "settings-wallpaper",
    ]);
  });

  it("按分类词和用户可见名称检索", () => {
    // 托盘同时出现在两节：菜单栏文字属于托盘图标本身，托盘挂件是另一块窗口。
    expect(findSettingsDestinations("托盘").map((item) => item.id)).toEqual([
      "settings-scan",
      "settings-widget",
    ]);
    expect(findSettingsDestinations("账户").map((item) => item.id)).toContain(
      "settings-cloud",
    );
  });

  it("按设置项自己印着的字也能搜到", () => {
    // T10.127 的安装说明让用户去找「停留多久才弹出」，而搜索原来只看分区标题、
    // 描述和一份手写关键词，搜「停留」什么都搜不出来（T10.128 P1）。
    expect(findSettingsDestinations("停留").map((item) => item.id)).toEqual([
      "settings-widget",
    ]);
    expect(findSettingsDestinations("开机自动启动").map((item) => item.id))
      .toEqual(["settings-scan"]);
    expect(findSettingsDestinations("Publishable").map((item) => item.id))
      .toEqual(["settings-cloud"]);
  });

  it("每个分区都登记了自己的设置项，新增分区不能空着", () => {
    // itemKeys 是手工维护的：漏登记就等于那一节的控件在搜索里不存在。
    for (const destination of SETTINGS_DESTINATIONS) {
      expect(destination.itemKeys.length).toBeGreaterThan(0);
      for (const key of destination.itemKeys) {
        expect(findSettingsDestinations(t(key)).map((entry) => entry.id))
          .toContain(destination.id);
      }
    }
  });

  it("items 里的每一条都还能在界面上找到，改名后不能只改界面", async () => {
    // items 是设置页标签的**手抄副本**。界面改了名、这里没改，搜索就会指向
    // 一段已经不存在的文字——而且不会有别的测试变红。这条判据把「副本过期」变成红灯：
    // 每条 item 必须在本文件之外的某个源码/文案表里原样出现。
    //
    // 工程没装 @types/node，所以按 heatmapStyles.test.ts 的做法用变量说明符动态导入。
    const fsModule = "node:fs";
    const pathModule = "node:path";
    const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
      readdirSync(dir: string, options: { withFileTypes: true }): Array<{ name: string; isDirectory(): boolean }>;
      readFileSync(file: string, encoding: "utf8"): string;
    };
    const { join } = (await import(/* @vite-ignore */ pathModule)) as { join(...parts: string[]): string };
    const root = join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!/\.(tsx?|css)$/.test(entry.name)) continue;
        if (full.endsWith("settingsNavigation.ts")) continue;
        files.push(full);
      }
    };
    walk(root);
    const corpus = files.map((file) => readFileSync(file, "utf8")).join("\n");
    // 只有 extraTerms 还是字面量；itemKeys 已经是消息键，不会再过期。
    const stale = SETTINGS_DESTINATIONS
      .flatMap((destination) => destination.extraTerms ?? [])
      .filter((item) => !corpus.includes(item));
    expect(stale).toEqual([]);
  });

  it("菜单栏开关按新叫法「预估费用」检索，旧叫法「成本」不再出现（T10.154 D65）", () => {
    expect(findSettingsDestinations("预估费用").map((item) => item.id)).toEqual([
      "settings-scan",
    ]);
    expect(findSettingsDestinations("成本")).toEqual([]);
  });

  it("搜「项目」「工作目录」「隐私」落到数据与帮助（TOKE-13）", () => {
    for (const term of ["项目", "工作目录", "隐私", "按项目统计本机用量", "隐藏项目名"]) {
      expect(findSettingsDestinations(term).map((item) => item.id)).toContain("settings-data");
    }
  });

  it("语言与起始时刻搬到第一个分区后，搜索跟着落到那里（评审 I11）", () => {
    for (const term of ["起始时刻", "界面语言", "language", "跟随系统"]) {
      expect(findSettingsDestinations(term).map((item) => item.id)).toEqual(["settings-scan"]);
    }
  });

  it("备份、恢复与文件级同步搜得到「备份与同步」，不再落到数据与帮助（评审 I11）", () => {
    for (const term of ["备份", "导出加密备份", "预览备份", "自动备份", "webdav", "共享用量", "外部账本"]) {
      const ids = findSettingsDestinations(term).map((item) => item.id);
      expect(ids, term).toContain("settings-backup");
      expect(ids, term).not.toContain("settings-data");
    }
  });

  it("搜「挂件」「小组件」都只落到桌面挂件这一节", () => {
    // 用户此前在目录里搜不到挂件，只能靠翻「扫描与启动」碰运气。
    for (const term of ["挂件", "小组件"]) {
      expect(findSettingsDestinations(term).map((item) => item.id)).toEqual([
        "settings-widget",
      ]);
    }
  });
});

describe("legacySettingsRedirect", () => {
  it("旧「API 配置」锚点改去 Agent 页，其余锚点不受影响", () => {
    expect(legacySettingsRedirect("#settings-api-profiles")).toBe("settings-model-access");
    expect(legacySettingsRedirect("settings-api-profiles")).toBe("settings-model-access");
    expect(legacySettingsRedirect("#api-profiles")).toBe("settings-model-access");
    expect(legacySettingsRedirect("#settings-cloud")).toBeNull();
    expect(legacySettingsRedirect("#gateway")).toBeNull();
    expect(legacySettingsRedirect("constructor")).toBeNull();
    expect(legacySettingsRedirect(undefined)).toBeNull();
    expect(SETTINGS_DESTINATIONS.some((item) => legacySettingsRedirect(item.id))).toBe(false);
  });
});

describe("设置锚点解析（评审 I11：分区搬家后旧地址不能失效）", () => {
  it("每个现有分区的锚点原样可达，带不带 # 都行", () => {
    for (const destination of SETTINGS_DESTINATIONS) {
      expect(resolveSettingsAnchor(destination.id)).toEqual({ section: destination.id });
      expect(resolveSettingsAnchor(`#${destination.id}`)).toEqual({ section: destination.id });
    }
  });

  it("这次调整之前就有的分区锚点一个不少", () => {
    for (const id of [
      "settings-scan", "settings-widget", "settings-wallpaper", "settings-cloud", "settings-quota",
      "settings-budget", "settings-model-access", "settings-pricing", "settings-data",
    ]) {
      expect(resolveSettingsAnchor(id)?.section, id).toBe(id);
    }
  });

  it("搬过家的卡片各有稳定地址，落到它现在所在的分区", () => {
    expect(resolveSettingsAnchor("settings-language")).toEqual({ section: "settings-scan", item: "settings-language" });
    expect(resolveSettingsAnchor("settings-day-start")).toEqual({ section: "settings-scan", item: "settings-day-start" });
    for (const item of ["settings-local-backup", "settings-webdav-sync", "settings-peer-usage", "settings-external-ledger"]) {
      expect(resolveSettingsAnchor(`#${item}`)).toEqual({ section: "settings-backup", item });
    }
  });

  it("「版本与更新」在数据与帮助的「关于」里：有自己的锚点，按界面上的字和常用说法都搜得到", () => {
    expect(resolveSettingsAnchor("#settings-update")).toEqual({ section: "settings-data", item: "settings-update" });
    for (const query of ["版本与更新", "检查新版本", "更新", "update"]) {
      expect(findSettingsDestinations(query).map((destination) => destination.id), query).toContain("settings-data");
    }
  });

  it("卡片锚点指向的分区都真实存在", () => {
    const sections = new Set(SETTINGS_DESTINATIONS.map((destination) => destination.id));
    for (const item of ["settings-language", "settings-day-start", "settings-local-backup", "settings-webdav-sync", "settings-peer-usage", "settings-external-ledger", "settings-update"]) {
      expect(sections.has(resolveSettingsAnchor(item)!.section)).toBe(true);
    }
  });

  it("按想做的事去搜也找得到：恢复、换电脑、语言、价格（模拟用户评审）", () => {
    const ids = (query: string) => findSettingsDestinations(query).map((item) => item.id);
    for (const query of ["恢复", "还原", "导出", "换电脑", "备份", "WebDAV"]) {
      expect(ids(query), query).toContain("settings-backup");
    }
    for (const query of ["语言", "中文", "English"]) {
      expect(ids(query), query).toContain("settings-scan");
    }
    expect(ids("价格")).toContain("settings-pricing");
  });

  it("旧 API 配置锚点仍进模型接入；认不出的返回 null", () => {
    expect(resolveSettingsAnchor("settings-api-profiles")).toEqual({ section: "settings-model-access" });
    expect(resolveSettingsAnchor("#api-profiles")).toEqual({ section: "settings-model-access" });
    expect(resolveSettingsAnchor("settings-not-registered")).toBeNull();
    expect(resolveSettingsAnchor("")).toBeNull();
    expect(resolveSettingsAnchor(null)).toBeNull();
  });
});
