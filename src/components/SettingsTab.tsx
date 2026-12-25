import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppWindow,
  Archive,
  CircleGauge,
  Cloud,
  Database,
  DollarSign,
  Image as ImageIcon,
  Route,
  Search,
  Sliders,
  Wallet,
  X,
} from "lucide-react";
import {
  showsMacDynamicBackgroundControls,
  showsWindowsLockscreenControls,
} from "../utils/frontendContracts";
import {
  findSettingsDestinations,
  resolveSettingsAnchor,
  settingsNavigationStatus,
} from "../utils/settingsNavigation";
import { useSegmentedIndicator } from "../hooks/useSegmentedIndicator";
import "../styles/settings-navigation.css";
import { CloudAccountSection } from "./settings/CloudAccountSection";
import type { CloudAccountSectionProps } from "./settings/CloudAccountSection";
import { BudgetSection } from "./settings/BudgetSection";
import { QuotaSection } from "./settings/QuotaSection";
import type { QuotaSectionProps } from "./settings/QuotaSection";
import { WallpaperSection } from "./settings/WallpaperSection";
import type { WallpaperSectionProps } from "./settings/WallpaperSection";
import { ScanStartupSection } from "./settings/ScanStartupSection";
import type { ScanStartupSectionProps } from "./settings/ScanStartupSection";
import { WidgetSection } from "./settings/WidgetSection";
import type { WidgetSectionProps } from "./settings/WidgetSection";
import { PricingSection } from "./settings/PricingSection";
import type { PricingSectionProps } from "./settings/PricingSection";
import { PriceMigrationNoticeOpenContext } from "./settings/PriceMigrationNotice";
import { BackupSyncSection } from "./settings/BackupSyncSection";
import { DataHelpSection } from "./settings/DataHelpSection";
import type { DataHelpSectionProps } from "./settings/DataHelpSection";
import { SettingsSection } from "./settings/SettingsPrimitives";
import { ModelAccessCard } from "../features/gateway/ModelAccessCard";
import type { ModelAccessCardProps } from "../features/gateway/ModelAccessCard";
import { LegacyRestoreCard } from "../features/gateway/LegacyRestoreCard";
import { t, useLang } from "../i18n";

type WallpaperInput = Omit<
  WallpaperSectionProps,
  "showDynamicBackgroundControls" | "showLockscreenControls"
>;
interface SettingsTabProps {
  cloud: CloudAccountSectionProps;
  quota: QuotaSectionProps;
  wallpaper: WallpaperInput;
  scanStartup: ScanStartupSectionProps;
  widget: WidgetSectionProps;
  pricing: PricingSectionProps;
  dataHelp: Omit<DataHelpSectionProps, "onOpenCloudSection">;
  modelAccess?: ModelAccessCardProps;
  settingsAnchor?: string | null;
  onSettingsAnchorHandled?: () => void;
}
const ICONS = { Cloud, CircleGauge, Sliders, ImageIcon, DollarSign, Database, AppWindow, Route, Wallet, Archive };
const DEFAULT_SECTION = "settings-scan";

/** 地址栏里的锚点落在哪个分区、哪张卡；认不出的回到第一个分区。 */
function hashTarget() {
  return resolveSettingsAnchor(window.location.hash) ?? { section: DEFAULT_SECTION };
}

export function SettingsTab(props: SettingsTabProps) {
  useLang();
  const [activeSection, setActiveSection] = useState(() =>
    typeof window === "undefined" ? DEFAULT_SECTION : hashTarget().section,
  );
  const [query, setQuery] = useState("");
  const queryInput = useRef<HTMLInputElement>(null);
  const composingQuery = useRef(false);
  // The price section's cleanup notice reports whether it is showing, for the
  // 「已整理」 badge on 「模型价格」 (T10.202).
  const [priceMigrationNoticeOpen, setPriceMigrationNoticeOpen] = useState(false);
  const [navigationRequest, setNavigationRequest] = useState(0);
  const previousSectionRef = useRef(activeSection);
  const focusSectionAfterNavigation = useRef(false);
  const pendingExternalAnchor = useRef<string | null>(null);
  // 分区内的卡片锚点（如 #settings-local-backup）：切到分区后还要滚到那张卡。
  const pendingItem = useRef<string | null>(
    typeof window === "undefined" ? null : hashTarget().item ?? null,
  );
  const onSettingsAnchorHandledRef = useRef(props.onSettingsAnchorHandled);
  const directoryIndicatorRef = useSegmentedIndicator<HTMLElement>();
  const showDynamicBackgroundControls = showsMacDynamicBackgroundControls();
  const showLockscreenControls = showsWindowsLockscreenControls();
  const navigationState = {
    cloud: props.cloud.setup,
    quotaSyncStatus: props.quota.quotaSyncStatus,
    quotaProviders: props.quota.quotaProviders,
    appSettings: props.scanStartup.appSettings,
    pricing: {
      error: props.pricing.pricesError || props.pricing.pricesLoadError,
      dirty: props.pricing.pricesDirty,
      migrationNoticeOpen: priceMigrationNoticeOpen,
    },
    dbInfo: props.dataHelp.dbInfo,
    dbInfoError: props.dataHelp.dbInfoError,
  };
  const destinations = useMemo(() => findSettingsDestinations(query), [query]);
  const flushSettingChange = props.scanStartup.onFlushSettingChange;
  useEffect(() => {
    onSettingsAnchorHandledRef.current = props.onSettingsAnchorHandled;
  }, [props.onSettingsAnchorHandled]);
  useEffect(() => () => flushSettingChange(), [flushSettingChange]);
  useEffect(() => {
    const syncFromLocation = () => {
      const target = hashTarget();
      focusSectionAfterNavigation.current = true;
      pendingItem.current = target.item ?? null;
      setActiveSection(target.section);
      setNavigationRequest((value) => value + 1);
    };
    window.addEventListener("hashchange", syncFromLocation);
    window.addEventListener("popstate", syncFromLocation);
    return () => {
      window.removeEventListener("hashchange", syncFromLocation);
      window.removeEventListener("popstate", syncFromLocation);
    };
  }, []);
  useEffect(() => {
    const target = resolveSettingsAnchor(props.settingsAnchor);
    if (!target) return;
    window.history.replaceState(null, "", `#${target.item ?? target.section}`);
    focusSectionAfterNavigation.current = true;
    pendingExternalAnchor.current = target.section;
    pendingItem.current = target.item ?? null;
    setActiveSection(target.section);
    setNavigationRequest((value) => value + 1);
  }, [props.settingsAnchor]);
  useEffect(() => {
    const content = document.querySelector<HTMLElement>(".app-content");
    // 只有真正切换到不同设置分区时才回到顶部；同分区内刷新、重点当前目录项或同锚点触发时
    // 保留当前滚动位置，不打断浏览。
    if (previousSectionRef.current !== activeSection) {
      previousSectionRef.current = activeSection;
      if (content) content.scrollTop = 0;
    }
    if (
      pendingExternalAnchor.current &&
      pendingExternalAnchor.current !== activeSection
    )
      return;
    const itemId = pendingItem.current;
    if (!focusSectionAfterNavigation.current && !itemId) return;
    const frame = window.requestAnimationFrame(() => {
      // 到真正执行时才清标记：效果被重跑（StrictMode、同帧内的二次导航）时，被取消的那一帧不能把请求吞掉。
      focusSectionAfterNavigation.current = false;
      pendingItem.current = null;
      const target = document.getElementById(activeSection);
      const item = itemId ? document.getElementById(itemId) : null;
      if (item) {
        item.focus({ preventScroll: true });
        item.scrollIntoView?.({ block: "start", behavior: "instant" });
      } else {
        target?.focus({ preventScroll: true });
        // On compact windows the directory is stacked above the content.
        if (window.innerWidth <= 760) target?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
      }
      if (pendingExternalAnchor.current === activeSection && target) {
        pendingExternalAnchor.current = null;
        onSettingsAnchorHandledRef.current?.();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeSection, navigationRequest]);
  const selectSection = (id: string, focusContent = false) => {
    if (window.location.hash !== `#${id}`)
      window.history.pushState(null, "", `#${id}`);
    focusSectionAfterNavigation.current = focusContent;
    pendingExternalAnchor.current = null;
    pendingItem.current = null;
    if (id === activeSection) return;
    setActiveSection(id);
    setNavigationRequest((value) => value + 1);
  };
  const openCloud = () => selectSection("settings-cloud", true);
  const clearQuery = () => {
    setQuery("");
    queryInput.current?.focus();
  };
  const searching = query.trim().length > 0;
  return (
    <div className="settings-page settings-navigation-page">
      <h1 className="sr-only">{t('settingsTab.title')}</h1>
      <div className="settings-directory">
        <div className="settings-directory-search">
          <Search className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">{t('settingsTab.search')}</span>
          <input
            ref={queryInput}
            value={query}
            aria-describedby={searching ? "settings-directory-feedback" : undefined}
            onCompositionStart={() => { composingQuery.current = true; }}
            onCompositionEnd={() => { composingQuery.current = false; }}
            onKeyDown={(event) => {
              if (composingQuery.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape" && query) {
                event.preventDefault();
                clearQuery();
              } else if (event.key === "Enter" && searching && destinations.length === 1) {
                event.preventDefault();
                setQuery("");
                selectSection(destinations[0].id, true);
              }
            }}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('settingsTab.search')}
            placeholder={t('settingsTab.search')}
            type="search"
          />
          {query && (
            <button
              type="button"
              onClick={clearQuery}
              aria-label={t('settingsTab.clearSearch')}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        {searching && (
          <p className="settings-directory-feedback" id="settings-directory-feedback" role="status">
            {destinations.length === 0
              ? t('settingsTab.noMatch')
              : destinations.length === 1
                ? t('settingsTab.oneMatch')
                : t('settingsTab.matchCount', { count: destinations.length })}
          </p>
        )}
        <nav className="settings-directory-list tl-seg" aria-label={t('settingsTab.sections')} ref={directoryIndicatorRef}>
          {destinations.map((destination) => {
            const Icon = ICONS[destination.icon];
            const status = settingsNavigationStatus(
              destination.id,
              navigationState,
            );
            return (
              <button
                key={destination.id}
                type="button"
                className={activeSection === destination.id ? "is-active" : ""}
                aria-current={
                  activeSection === destination.id ? "page" : undefined
                }
                onClick={() => {
                  if (searching) setQuery("");
                  selectSection(destination.id, searching);
                }}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>
                  <strong>{t(destination.labelKey)}</strong>
                  <small>{t(destination.descriptionKey)}</small>
                </span>
                {status && (
                  <em
                    className={`settings-nav-status settings-nav-status-${status.tone}`}
                  >
                    {status.label}
                  </em>
                )}
              </button>
            );
          })}
        </nav>
      </div>
      <div className="settings-main settings-navigation-main">
        <section
          hidden={activeSection !== "settings-scan"}
          aria-hidden={activeSection !== "settings-scan"}
        >
          <ScanStartupSection {...props.scanStartup} dayRollover={props.dataHelp.dayRollover} />
        </section>
        <section
          hidden={activeSection !== "settings-widget"}
          aria-hidden={activeSection !== "settings-widget"}
        >
          <WidgetSection {...props.widget} />
        </section>
        <section
          hidden={activeSection !== "settings-wallpaper"}
          aria-hidden={activeSection !== "settings-wallpaper"}
        >
          <WallpaperSection
            {...props.wallpaper}
            showDynamicBackgroundControls={showDynamicBackgroundControls}
            showLockscreenControls={showLockscreenControls}
          />
        </section>
        {activeSection === "settings-cloud" && (
          <section>
            <CloudAccountSection {...props.cloud} />
          </section>
        )}
        <section
          hidden={activeSection !== "settings-quota"}
          aria-hidden={activeSection !== "settings-quota"}
        >
          <QuotaSection {...props.quota} isActive={activeSection === "settings-quota"} />
        </section>
        {activeSection === "settings-budget" && (
          <section>
            <BudgetSection />
          </section>
        )}
        {props.modelAccess && (
          <section
            hidden={activeSection !== "settings-model-access"}
            aria-hidden={activeSection !== "settings-model-access"}
          >
            <SettingsSection id="model-access" title={t('settingsTab.modelAccess')}>
              <ModelAccessCard {...props.modelAccess} />
              {activeSection === "settings-model-access" && <LegacyRestoreCard
                onConfirm={props.quota.onConfirm}
                onResolved={() => {}}
                allowGatewayChoice={false}
              />}
            </SettingsSection>
          </section>
        )}
        <section
          hidden={activeSection !== "settings-pricing"}
          aria-hidden={activeSection !== "settings-pricing"}
        >
          <PriceMigrationNoticeOpenContext.Provider value={setPriceMigrationNoticeOpen}>
            <PricingSection {...props.pricing} />
          </PriceMigrationNoticeOpenContext.Provider>
        </section>
        <section
          hidden={activeSection !== "settings-backup"}
          aria-hidden={activeSection !== "settings-backup"}
        >
          <BackupSyncSection isActive={activeSection === "settings-backup"} />
        </section>
        <section
          hidden={activeSection !== "settings-data"}
          aria-hidden={activeSection !== "settings-data"}
        >
          <DataHelpSection {...props.dataHelp} isActive={activeSection === "settings-data"} onOpenCloudSection={openCloud} />
        </section>
      </div>
    </div>
  );
}

export default SettingsTab;
