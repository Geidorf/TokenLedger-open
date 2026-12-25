import { LogOut, Pause, RotateCcw, Router } from 'lucide-react';
import { Select } from '../../components/Select';
import { useCallback, useEffect, useRef, useState } from 'react';
import { gatewayStatus, restoreConnectedAgents, setGatewayPaused, setGatewayPort } from './api';
import { useBusyAction } from '../../hooks/useBusyAction';
import { userFacingErrorText } from '../../utils/errorText';
import { useAgentGuard } from './agentGuard';
import { SUPPORTED_AGENTS, type AgentAdapter } from './agents';
import type { GatewayStatus } from './types';
import { SettingsCard, SettingsGroup, SettingsRow, SettingsToggleRow } from '../../components/settings/SettingsPrimitives';
import { t, useLang } from '../../i18n';

const MIN_GATEWAY_PORT = 1024;
const MAX_GATEWAY_PORT = 65535;

/** 端口输入的唯一判据：1024–65535 的整数。返回 null 表示非法。 */
export function parseGatewayPort(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= MIN_GATEWAY_PORT && value <= MAX_GATEWAY_PORT ? value : null;
}

/** 状态行的文案：四种状态各自可读，不把「未监听」和「监听失败」混成一句。 */
export function gatewayRuntimeStatusText(status: GatewayStatus | null): string {
  if (!status) return '';
  if (status.error) return t('gatewayRuntime.status.failed', { error: status.error });
  if (status.paused) return t('gatewayRuntime.status.paused', { port: status.port });
  if (status.running) return t('gatewayRuntime.status.running', { baseUrl: status.baseUrl ?? `127.0.0.1:${status.port}` });
  return t('gatewayRuntime.status.stopped');
}

const QUIT_CHOICES = [
  { value: 'ask', label: 'gatewayRuntime.quit.ask' },
  { value: 'restore', label: 'gatewayRuntime.quit.restore' },
  { value: 'keep', label: 'gatewayRuntime.quit.keep' },
] as const;
type QuitChoice = (typeof QUIT_CHOICES)[number]['value'];

/** 退出应用时还有 Agent 接着网关怎么办；走设置的通用保存。 */
export interface QuitProtection {
  value: string;
  onChange: (value: QuitChoice) => void;
}

export interface GatewayRuntimeCardProps {
  /** 总开关关着时整张卡不显示：暂停/端口对没启用的网关没有意义。 */
  enabled: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  agents?: AgentAdapter[];
  quitProtection?: QuitProtection;
}

/**
 * 网关运行时：临时暂停、监听端口、恢复已接管的 Agent 配置。
 *
 * 暂停不动总开关，改端口会重启监听并把已接管的 Agent 换到新地址，恢复只碰 Agent 自己的
 * 配置文件。它们和「模型接入总开关」是两种决定——总开关是「要不要用网关」，
 * 这里是「现在这一会儿怎么跑」。暂停前与关总开关一样先看谁会断线。
 */
export function GatewayRuntimeCard({ enabled, onNotify, agents = SUPPORTED_AGENTS, quitProtection }: GatewayRuntimeCardProps) {
  useLang();
  const [status, setStatus] = useState<GatewayStatus | null>(null);
  const [portDraft, setPortDraft] = useState('');
  const { busy: busyAction, run: runBusy } = useBusyAction<'write'>({ onError: (message) => onNotify('error', message) });
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await gatewayStatus();
      if (!alive.current) return;
      setStatus(next);
      setPortDraft((current) => (current === '' ? String(next.port) : current));
    } catch (error) {
      if (alive.current) onNotify('error', userFacingErrorText(error));
    }
  }, [onNotify]);

  useEffect(() => {
    alive.current = true;
    if (enabled) void refresh();
    return () => { alive.current = false; };
  }, [enabled, refresh]);

  const pauseGuard = useAgentGuard({
    action: 'pause',
    agents,
    perform: async () => { await setGatewayPaused(true); await refresh(); },
    onNotify: (message) => onNotify('error', message),
  });
  const busy = busyAction !== null || pauseGuard.busy;

  if (!enabled) return null;

  const run = async (task: () => Promise<void>) => {
    await runBusy('write', task);
    await refresh();
  };

  // 本来就没在监听时，暂停不会让谁断线，不必问。
  const togglePaused = (next: boolean) => void (next && status?.running
    ? pauseGuard.request()
    : run(async () => { await setGatewayPaused(next); }));

  const nameOf = (id: string) => agents.find((agent) => agent.id === id)?.name ?? id;

  const savePort = () => {
    const port = parseGatewayPort(portDraft);
    if (port === null) {
      onNotify('error', t('gatewayRuntime.port.invalid'));
      return;
    }
    void run(async () => {
      const saved = await setGatewayPort(port);
      const newPort = saved.settings.gateway_port;
      const failed = saved.agents.filter((item) => item.error);
      if (failed.length > 0) {
        const items = failed.map((item) => t('modelAccess.itemError', { name: nameOf(item.agent), error: userFacingErrorText(item.error) })).join(t('modelAccess.itemJoin'));
        onNotify('error', t('gatewayRuntime.port.partial', { port: newPort, items }));
      } else if (saved.agents.length > 0) {
        onNotify('success', t('gatewayRuntime.port.moved', { port: newPort, names: saved.agents.map((item) => nameOf(item.agent)).join(t('modelAccess.nameJoin')) }));
      } else {
        onNotify('success', t('gatewayRuntime.port.saved', { port: newPort }));
      }
    });
  };

  const restore = () => void run(async () => {
    const count = await restoreConnectedAgents();
    onNotify('success', count === 0 ? t('gatewayRuntime.restore.none') : t('gatewayRuntime.restore.done', { count }));
  });

  const portInvalid = portDraft !== '' && parseGatewayPort(portDraft) === null;

  return (
    <SettingsCard title={t('gatewayRuntime.title')} description={t('gatewayRuntime.hint')}>
      <SettingsGroup>
        <SettingsToggleRow
          label={t('gatewayRuntime.paused.label')}
          hint={t('gatewayRuntime.paused.hint')}
          icon={Pause}
          checked={status?.paused ?? false}
          disabled={busy || status === null}
          busy={busy}
          onChange={togglePaused}
        />
        <SettingsRow label={t('gatewayRuntime.port.label')} hint={t('gatewayRuntime.port.hint')} icon={Router}>
          <div className="gateway-port-field">
            <input
              className="settings-input"
              type="number"
              inputMode="numeric"
              min={MIN_GATEWAY_PORT}
              max={MAX_GATEWAY_PORT}
              aria-label={t('gatewayRuntime.port.label')}
              aria-invalid={portInvalid || undefined}
              value={portDraft}
              disabled={busy || status === null}
              onChange={(event) => setPortDraft(event.target.value)}
            />
            <button className="ghost-inline" type="button" disabled={busy || status === null || portDraft.trim() === ''} onClick={savePort}>
              {t('gatewayRuntime.port.save')}
            </button>
          </div>
        </SettingsRow>
        <SettingsRow label={t('gatewayRuntime.restore.label')} hint={t('gatewayRuntime.restore.hint')} icon={RotateCcw}>
          <button className="ghost-inline" type="button" disabled={busy} onClick={restore}>
            {t('gatewayRuntime.restore.action')}
          </button>
        </SettingsRow>
        {quitProtection && (
          <SettingsRow label={t('gatewayRuntime.quit.label')} hint={t('gatewayRuntime.quit.hint')} icon={LogOut}>
            <Select className="settings-select" aria-label={t('gatewayRuntime.quit.label')} value={quitProtection.value} onChange={(event) => quitProtection.onChange(event.target.value as QuitChoice)}>
              {QUIT_CHOICES.map(({ value, label }) => <option key={value} value={value}>{t(label)}</option>)}
            </Select>
          </SettingsRow>
        )}
      </SettingsGroup>
      {portInvalid && <p className="settings-error" role="alert">{t('gatewayRuntime.port.invalid')}</p>}
      {status && <p className="settings-action-hint" role="status">{gatewayRuntimeStatusText(status)}</p>}
      {pauseGuard.dialog}
    </SettingsCard>
  );
}
