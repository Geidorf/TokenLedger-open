import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "../../i18n";
import { Coins, FolderSearch, Gauge, Power, Rocket, Timer } from "lucide-react";
import type { AppSettings, BusyState } from "../../types";
import { TRAY_TEXT_METRICS, parseTrayTextMetric } from "../../utils/widgetConfig";
import { beginRequest, invalidateRequest, isCurrentRequest } from "../../utils/contracts/statsQuery";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
} from "./SettingsPrimitives";

export interface ScanStartupSectionProps {
  appSettings: AppSettings;
  busy: BusyState;
  onSettingChange: <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
  ) => void;
  onSettingChangeDebounced: <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
  ) => void;
  onFlushSettingChange: () => void;
}

export function scanFrequencyHint(seconds: number): string {
  const minutes = seconds / 60;
  const frequency =
    minutes >= 60
      ? t('scanStartup.frequency.hours', { hours: (minutes / 60).toFixed(minutes % 60 ? 1 : 0) })
      : t('scanStartup.frequency.minutes', { minutes: Math.max(1, Math.round(minutes)) });
  return t('scanStartup.frequency.hint', { frequency });
}

/** 每行一个目录；去掉首尾空白、空行与重复项。 */
export function parseExtraDirs(text: string): string[] {
  const dirs: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const dir = line.trim();
    if (dir && !dirs.includes(dir)) dirs.push(dir);
  }
  return dirs;
}

interface AutostartStatus {
  supported: boolean;
  enabled: boolean | null;
  error: string | null;
}

type AutostartState =
  | { phase: "loading" }
  | { phase: "unsupported" }
  | { phase: "error"; message: string }
  | { phase: "ready"; enabled: boolean };

function parseAutostartStatus(value: unknown): AutostartStatus | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const status = value as Record<string, unknown>;
  if (
    typeof status.supported !== "boolean"
    || (status.enabled !== null && typeof status.enabled !== "boolean")
    || (status.error !== null && typeof status.error !== "string")
  ) {
    return null;
  }
  return {
    supported: status.supported,
    enabled: status.enabled,
    error: status.error,
  };
}

function useAutostartStatus(busy: boolean) {
  const [state, setState] = useState<AutostartState>({ phase: "loading" });
  const [pendingSnapshot, setPendingSnapshot] = useState(false);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(false);
  const pendingSnapshotRef = useRef(false);
  const mutationBusyRef = useRef(false);
  const previousBusyRef = useRef(busy);
  const finishPendingRef = useRef<() => void>(() => undefined);

  const reload = useCallback(async (allowWhileBusy = false) => {
    if (!allowWhileBusy && mutationBusyRef.current) return;
    const requestId = beginRequest(requestIdRef);
    setState({ phase: "loading" });
    try {
      const value = await invoke<unknown>("get_autostart_status");
      if (!isCurrentRequest(requestIdRef, requestId)) return;
      const status = parseAutostartStatus(value);
      if (!status) {
        setState({
          phase: "error",
          message: t("scanStartup.autostart.unknownStatus"),
        });
        return;
      }
      if (status.error) {
        setState({ phase: "error", message: status.error });
      } else if (!status.supported) {
        setState({ phase: "unsupported" });
      } else if (typeof status.enabled === "boolean") {
        setState({ phase: "ready", enabled: status.enabled });
      } else {
        setState({
          phase: "error",
          message: t("scanStartup.autostart.missingState"),
        });
      }
    } catch (error) {
      if (isCurrentRequest(requestIdRef, requestId)) {
        setState({
          phase: "error",
          message: t("scanStartup.autostart.readFailed", { error: String(error) }),
        });
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void reload();
    const refreshStatus = () => void reload();
    window.addEventListener("focus", refreshStatus);
    document.addEventListener("visibilitychange", refreshStatus);
    return () => {
      mountedRef.current = false;
      invalidateRequest(requestIdRef);
      window.removeEventListener("focus", refreshStatus);
      document.removeEventListener("visibilitychange", refreshStatus);
    };
  }, [reload]);

  const finishPending = useCallback(() => {
    if (!pendingSnapshotRef.current) return;
    pendingSnapshotRef.current = false;
    mutationBusyRef.current = false;
    setPendingSnapshot(false);
    if (mountedRef.current) void reload();
  }, [reload]);
  finishPendingRef.current = finishPending;

  useEffect(() => {
    if (previousBusyRef.current && !busy) finishPendingRef.current();
    previousBusyRef.current = busy;
  }, [busy]);

  const requestChange = useCallback((
    enabled: boolean,
    onChange: (checked: boolean) => Promise<boolean> | void,
  ) => {
    if (pendingSnapshotRef.current) return;
    pendingSnapshotRef.current = true;
    mutationBusyRef.current = true;
    setPendingSnapshot(true);
    try {
      const result = onChange(enabled);
      if (result && typeof result.then === "function") {
        void result.then(finishPending, finishPending);
      }
    } catch {
      // 上层负责显示错误；这里统一释放并回读真实状态。
      finishPending();
    }
  }, [finishPending]);

  return { state, reload, requestChange, busy: pendingSnapshot };
}

function CodexExtraDirsRow(props: ScanStartupSectionProps) {
  const saved = props.appSettings.codex_extra_dirs ?? [];
  const savedText = saved.join("\n");
  const [draft, setDraft] = useState(savedText);
  useEffect(() => setDraft(savedText), [savedText]);
  const commit = () => {
    const next = parseExtraDirs(draft);
    if (next.join("\n") !== savedText) {
      props.onSettingChange("codex_extra_dirs", next);
    }
  };
  return (
    <SettingsRow
      label={t("scanStartup.codexDirs.label")}
      hint={t("scanStartup.codexDirs.hint")}
      icon={FolderSearch}
      wideControl
    >
      <textarea
        className="settings-input settings-dir-list"
        rows={3}
        spellCheck={false}
        value={draft}
        placeholder={"%APPDATA%\\Example\\codex-home\n~/example/codex-home"}
        aria-label={t("scanStartup.codexDirs.label")}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        disabled={props.busy.settings}
      />
    </SettingsRow>
  );
}

export function ScanStartupSection(props: ScanStartupSectionProps) {
  const { appSettings, busy } = props;
  const metric = parseTrayTextMetric(appSettings.tray_text_metric);
  const autostart = useAutostartStatus(busy.settings);

  let autostartControl: React.ReactNode;
  if (autostart.state.phase === "loading") {
    autostartControl = (
      <SettingsRow label={t("scanStartup.autostart.label")} icon={Power} busy>
        <span className="settings-value" role="status" aria-live="polite">
          {t("scanStartup.autostart.reading")}
        </span>
      </SettingsRow>
    );
  } else if (autostart.state.phase === "unsupported") {
    autostartControl = (
      <SettingsRow label={t("scanStartup.autostart.label")} icon={Power}>
        <span className="settings-value">{t("scanStartup.autostart.unsupported")}</span>
      </SettingsRow>
    );
  } else if (autostart.state.phase === "error") {
    autostartControl = (
      <SettingsRow
        label={t("scanStartup.autostart.label")}
        hint={t("scanStartup.autostart.unknownHint")}
        icon={Power}
        wideControl
      >
        <div className="settings-inline-actions">
          <span className="settings-row-hint w-full" role="alert">
            {autostart.state.message}
          </span>
          <button
            className="secondary-inline"
            type="button"
            aria-label={t("scanStartup.autostart.retryAria")}
            disabled={busy.settings || autostart.busy}
            onClick={() => void autostart.reload()}
          >
            {t("scanStartup.autostart.retry")}
          </button>
          <button
            className="secondary-inline"
            type="button"
            disabled={busy.settings || autostart.busy}
            onClick={() =>
              autostart.requestChange(true, (enabled) =>
                props.onSettingChange("autostart_enabled", enabled),
              )
            }
          >
            {t("scanStartup.autostart.reEnable")}
          </button>
        </div>
      </SettingsRow>
    );
  } else {
    autostartControl = (
      <SettingsToggleRow
        label={t("scanStartup.autostart.label")}
        hint={t("scanStartup.autostart.hint")}
        icon={Power}
        checked={autostart.state.enabled}
        disabled={busy.settings || autostart.busy}
        busy={busy.settings || autostart.busy}
        onChange={(checked) =>
          autostart.requestChange(checked, (enabled) =>
            props.onSettingChange("autostart_enabled", enabled),
          )
        }
      />
    );
  }

  return (
    <SettingsSection id="scan" saveMode="automatic" title={t("scanStartup.section.title")}>
      <SettingsCard title={t("scanStartup.scanCard.title")}>
        <SettingsGroup>
          <SettingsRow
            label={t("scanStartup.scan.label")}
            hint={scanFrequencyHint(appSettings.scan_interval_secs)}
            icon={Timer}
          >
            <input
              className="settings-number"
              type="number"
              min={60}
              value={appSettings.scan_interval_secs}
              aria-label={t("scanStartup.scan.intervalAria")}
              onChange={(event) =>
                props.onSettingChangeDebounced(
                  "scan_interval_secs",
                  Number(event.target.value),
                )
              }
              onBlur={() => props.onFlushSettingChange()}
              disabled={busy.settings}
            />
          </SettingsRow>
          <CodexExtraDirsRow {...props} />
        </SettingsGroup>
      </SettingsCard>
      <SettingsCard title={t("scanStartup.startCard.title")}>
        <SettingsGroup>
          {autostartControl}
          <SettingsToggleRow
            label={t("scanStartup.startMinimized.label")}
            hint={t("scanStartup.startMinimized.hint")}
            icon={Rocket}
            checked={appSettings.start_minimized}
            disabled={busy.settings}
            busy={busy.settings}
            onChange={(checked) =>
              props.onSettingChange("start_minimized", checked)
            }
          />
        </SettingsGroup>
      </SettingsCard>
      {/* 两块挂件的开关已迁到独立的「桌面挂件」分区（T10.123）；这里只剩
          菜单栏文字，它是托盘图标本身的呈现，不是挂件窗口。 */}
      <SettingsCard title={t("scanStartup.trayCard.title")}>
        <SettingsGroup>
          <SettingsToggleRow
            label={t("scanStartup.trayNumber.label")}
            hint={t("scanStartup.trayNumber.hint")}
            icon={Coins}
            checked={appSettings.tray_text_enabled}
            disabled={busy.settings}
            busy={busy.settings}
            onChange={(checked) =>
              props.onSettingChange("tray_text_enabled", checked)
            }
          />
          <SettingsRow
            label={t("scanStartup.trayMetric.label")}
            hint={
              metric === "quota"
                ? t("scanStartup.trayMetric.quotaHint")
                : t("scanStartup.trayMetric.costHint")
            }
            icon={Gauge}
          >
            <select
              className="settings-select"
              aria-label={t("scanStartup.trayMetric.aria")}
              value={metric}
              disabled={busy.settings || !appSettings.tray_text_enabled}
              onChange={(event) =>
                props.onSettingChange("tray_text_metric", event.target.value)
              }
            >
              {TRAY_TEXT_METRICS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </SettingsRow>
        </SettingsGroup>
      </SettingsCard>
    </SettingsSection>
  );
}

export default ScanStartupSection;
