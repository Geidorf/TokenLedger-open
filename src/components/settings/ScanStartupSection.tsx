import { PathPickerButton } from "../PathPickerButton";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "../../i18n";
import { Coins, FolderSearch, Gauge, Power, Rocket, Timer } from "lucide-react";
import type { AppSettings, BusyState, GeneralSettingKey, SettingChange } from "../../types";
import { TRAY_TEXT_METRICS, parseTrayTextMetric } from "../../utils/widgetConfig";
import { beginRequest, invalidateRequest, isCurrentRequest } from "../../utils/contracts/statsQuery";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
  useSettingAutoSave,
} from "./SettingsPrimitives";
import { DayRolloverCard, type DayRolloverCardProps } from "./DayRolloverCard";
import { LanguageCard } from "./LanguageCard";
import { IntervalSelect } from "./IntervalSelect";
import { causeText } from '../../utils/errorText';
import { Select } from '../Select';

export interface ScanStartupSectionProps {
  appSettings: AppSettings;
  busy: BusyState;
  onSettingChange: SettingChange;
  onSettingChangeDebounced: SettingChange<GeneralSettingKey>;
  onFlushSettingChange: () => void;
  /** 每天的起始时刻；不传则不渲染那张卡。 */
  dayRollover?: DayRolloverCardProps;
}

/** 目录草稿停手多久后自动保存。 */
const EXTRA_DIRS_SAVE_DELAY_MS = 1000;

/** 扫描间隔的档位（分钟）。默认 15 分钟；后端下限仍是 60 秒。 */
const SCAN_INTERVAL_MINUTES = [5, 15, 30, 60] as const;

/** 每行一个目录；去掉首尾空白、空行与重复项。 */
export function parseExtraDirs(text: string): string[] {
  const dirs: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const dir = line.trim();
    if (dir && !dirs.includes(dir)) dirs.push(dir);
  }
  return dirs;
}

export interface AutostartStatus {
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
          message: t("scanStartup.autostart.readFailed", { error: causeText(error) }),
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

/**
 * 额外的 Codex 目录：多行文本，自动保存。
 *
 * 停手一会儿、失焦、离开设置页或窗口隐藏时都会提交，输入不会因为没点别处而丢。
 * 保存期间不禁用文本框（禁用会夺走焦点、打断输入）；用户正在编辑时也不拿刚存回来的
 * 规范化结果覆盖草稿。
 */
function CodexExtraDirsRow(props: ScanStartupSectionProps) {
  const saved = props.appSettings.codex_extra_dirs ?? [];
  const savedText = saved.join("\n");
  const [draft, setDraft] = useState(savedText);
  const save = useSettingAutoSave<"codex_extra_dirs">(props.onSettingChange);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const savedTextRef = useRef(savedText);
  savedTextRef.current = savedText;
  const focused = useRef(false);
  const timer = useRef<number | null>(null);
  const changeRef = useRef(save.change);
  changeRef.current = save.change;

  const commit = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const next = parseExtraDirs(draftRef.current);
    if (next.join("\n") !== savedTextRef.current) changeRef.current("codex_extra_dirs", next);
  }, []);

  // 外部来的新值（保存结果、别处改动）只在没有未提交草稿时采用。
  useEffect(() => {
    if (focused.current && parseExtraDirs(draftRef.current).join("\n") !== savedText) return;
    if (!focused.current) setDraft(savedText);
  }, [savedText]);

  useEffect(() => {
    window.addEventListener("pagehide", commit);
    return () => {
      window.removeEventListener("pagehide", commit);
      commit();
    };
  }, [commit]);

  return (
    <SettingsRow
      label={t("scanStartup.codexDirs.label")}
      hint={t("scanStartup.codexDirs.hint")}
      icon={FolderSearch}
      wideControl
      saveFeedback={save.feedbackFor("codex_extra_dirs")}
    >
      <div className="settings-dir-list-field">
        <textarea
          className="settings-input settings-dir-list"
          rows={3}
          spellCheck={false}
          value={draft}
          placeholder={"%APPDATA%\\Example\\codex-home\n~/example/codex-home"}
          aria-label={t("scanStartup.codexDirs.label")}
          onChange={(event) => {
            setDraft(event.target.value);
            draftRef.current = event.target.value;
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(commit, EXTRA_DIRS_SAVE_DELAY_MS);
          }}
          onFocus={() => { focused.current = true; }}
          onBlur={() => {
            focused.current = false;
            commit();
            // 没有改动时也把草稿收成规范写法（去空行、去重）。
            if (parseExtraDirs(draftRef.current).join("\n") === savedTextRef.current) setDraft(savedTextRef.current);
          }}
        />
        {/* 选中的文件夹追加成新的一行，立刻走同一条保存路径（`commit`），结果同样显示在这一行。 */}
        <div className="settings-dir-list-actions">
          <PathPickerButton
            kind="folder"
            ariaLabel={t("pathPicker.folderFor", { field: t("scanStartup.codexDirs.label") })}
            onPick={(picked) => {
              const next = parseExtraDirs(`${draftRef.current}\n${picked}`).join("\n");
              setDraft(next);
              draftRef.current = next;
              commit();
            }}
          />
        </div>
      </div>
    </SettingsRow>
  );
}

export function ScanStartupSection(props: ScanStartupSectionProps) {
  const { appSettings, busy } = props;
  const metric = parseTrayTextMetric(appSettings.tray_text_metric);
  const autostart = useAutostartStatus(busy.settings);
  const save = useSettingAutoSave<GeneralSettingKey>(props.onSettingChange);

  let autostartControl: React.ReactNode;
  if (autostart.state.phase === "loading") {
    autostartControl = (
      <SettingsRow label={t("scanStartup.autostart.label")} icon={Power} busy>
        <span className="settings-value tl-late" role="status" aria-live="polite">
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
    <SettingsSection id="scan" title={t("scanStartup.section.title")}>
      <LanguageCard />
      <SettingsCard title={t("scanStartup.scanCard.title")}>
        <SettingsGroup>
          <SettingsRow
            label={t("scanStartup.scan.label")}
            hint={t("scanStartup.scan.hint")}
            icon={Timer}
            saveFeedback={save.feedbackFor("scan_interval_secs")}
          >
            <IntervalSelect
              seconds={appSettings.scan_interval_secs}
              presetMinutes={SCAN_INTERVAL_MINUTES}
              aria-label={t("scanStartup.scan.intervalAria")}
              disabled={busy.settings}
              onChange={(seconds) => save.change("scan_interval_secs", seconds)}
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
            saveFeedback={save.feedbackFor("tray_text_metric")}
          >
            <Select
              className="settings-select"
              aria-label={t("scanStartup.trayMetric.aria")}
              value={metric}
              disabled={busy.settings || !appSettings.tray_text_enabled}
              onChange={(event) => save.change("tray_text_metric", event.target.value)}
            >
              {TRAY_TEXT_METRICS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
      </SettingsCard>
      {props.dayRollover && <DayRolloverCard {...props.dayRollover} />}
    </SettingsSection>
  );
}
