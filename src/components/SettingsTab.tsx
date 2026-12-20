import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppWindow,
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
  settingsNavigationStatus,
  SETTINGS_DESTINATIONS,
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
import { DataHelpSection } from "./settings/DataHelpSection";
import { DayRolloverCard } from "./settings/DayRolloverCard";
import type { DayRolloverCardProps } from "./settings/DayRolloverCard";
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
  /** 每天的起始时刻；不传则不渲染那张卡。 */
  dayRollover?: DayRolloverCardProps;
  widget: WidgetSectionProps;
  pricing: PricingSectionProps;
  dataHelp: Omit<DataHelpSectionProps, "onOpenCloudSection">;
  modelAccess?: ModelAccessCardProps;
  settingsAnchor?: string | null;
  onSettingsAnchorHandled?: () => void;
}
const ICONS = { Cloud, CircleGauge, Sliders, ImageIcon, DollarSign, Database, AppWindow, Route, Wallet };
const DEFAULT_SECTION = "settings-scan";

function hashSection(): string {
  const value = window.location.hash.slice(1);
  return SETTINGS_DESTINATIONS.some((destination) => destination.id === value)
    ? value
    : DEFAULT_SECTION;
}

export function SettingsTab(props: SettingsTabProps) {
  useLang();
  const [activeSection, setActiveSection] = useState(() =>
    typeof window === "undefined" ? DEFAULT_SECTION : hashSection(),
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
      focusSectionAfterNavigation.current = true;
      setActiveSection(hashSection());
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
    if (
      !props.settingsAnchor ||
      !SETTINGS_DESTINATIONS.some((item) => item.id === props.settingsAnchor)
    )
      return;
    window.history.replaceState(null, "", `#${props.settingsAnchor}`);
    focusSectionAfterNavigation.current = true;
    pendingExternalAnchor.current = props.settingsAnchor;
    setActiveSection(props.settingsAnchor);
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
    if (!focusSectionAfterNavigation.current) return;
    focusSectionAfterNavigation.current = false;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(activeSection);
      target?.focus({ preventScroll: true });
      // On compact windows the directory is stacked above the content.
      if (window.innerWidth <= 760) target?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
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
          <ScanStartupSection {...props.scanStartup} />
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
          hidden={activeSection !== "settings-data"}
          aria-hidden={activeSection !== "settings-data"}
        >
          {/* 日切小时与「数据」同属日期归属语义。可选：只有真正接上设置读写的宿主才渲染，
              纯展示的测试与嵌入式用法不必为它准备一整套设置状态。 */}
          {props.dayRollover && <DayRolloverCard {...props.dayRollover} />}
          <DataHelpSection {...props.dataHelp} isActive={activeSection === "settings-data"} onOpenCloudSection={openCloud} />
        </section>
      </div>
    </div>
  );
}

export default SettingsTab;
