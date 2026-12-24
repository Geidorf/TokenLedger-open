import { Pause, RotateCcw, Router } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { gatewayStatus, restoreConnectedAgents, setGatewayPaused, setGatewayPort } from './api';
import { useBusyAction } from '../../hooks/useBusyAction';
import { userFacingErrorText } from '../../utils/errorText';
import type { GatewayStatus } from './types';
import { ActionLabel } from '../../components/ActionLabel';
import { Disclosure, DisclosureNote } from '../../components/Disclosure';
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

export interface GatewayRuntimeCardProps {
  /** 总开关关着时整张卡不显示：暂停/端口对没启用的网关没有意义。 */
  enabled: boolean;
  /** 总开关还没读到时为假：读到是开着的，卡片直接就位，不往下推开。 */
  known?: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

/**
 * 网关运行时：临时暂停、监听端口、恢复已接管的 Agent 配置。
 *
 * 三者都只作用于**本机监听**：暂停不动总开关，改端口会重启监听，恢复只碰 Agent 自己的
 * 配置文件。它们和「模型接入总开关」是两种决定——总开关是「要不要用网关」，
 * 这里是「现在这一会儿怎么跑」。
 */
export function GatewayRuntimeCard({ enabled, known, onNotify }: GatewayRuntimeCardProps) {
  useLang();
  const [status, setStatus] = useState<GatewayStatus | null>(null);
  const [portDraft, setPortDraft] = useState('');
  const { busy: busyAction, run: runBusy } = useBusyAction<'pause' | 'port' | 'restore'>({ onError: (message) => onNotify('error', message) });
  const busy = busyAction !== null;
  const alive = useRef(true);
  // 调用方每次渲染都给一个新函数，不能因此把状态重读一遍。
  const notify = useRef(onNotify);
  notify.current = onNotify;

  const refresh = useCallback(async () => {
    try {
      const next = await gatewayStatus();
      if (!alive.current) return;
      setStatus(next);
      setPortDraft((current) => (current === '' ? String(next.port) : current));
    } catch (error) {
      if (alive.current) notify.current('error', userFacingErrorText(error));
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    if (enabled) void refresh();
    return () => { alive.current = false; };
  }, [enabled, refresh]);

  // 重新读到状态才算做完，否则开关会先弹回旧位置再过去。
  const run = (action: 'pause' | 'port' | 'restore', task: () => Promise<void>) => runBusy(action, async () => {
    try { await task(); } finally { await refresh(); }
  });

  const togglePaused = (next: boolean) => void run('pause', async () => { await setGatewayPaused(next); });

  const savePort = () => {
    const port = parseGatewayPort(portDraft);
    if (port === null) {
      onNotify('error', t('gatewayRuntime.port.invalid'));
      return;
    }
    void run('port', async () => {
      const saved = await setGatewayPort(port);
      onNotify('success', t('gatewayRuntime.port.saved', { port: saved.gateway_port }));
    });
  };

  const restore = () => void run('restore', async () => {
    const count = await restoreConnectedAgents();
    onNotify('success', count === 0 ? t('gatewayRuntime.restore.none') : t('gatewayRuntime.restore.done', { count }));
  });

  const portInvalid = portDraft !== '' && parseGatewayPort(portDraft) === null;

  return (
    <Disclosure open={enabled} ready={known}>
      {() => (
        <SettingsCard title={t('gatewayRuntime.title')} description={t('gatewayRuntime.hint')}>
          <SettingsGroup>
            <SettingsToggleRow
              label={t('gatewayRuntime.paused.label')}
              hint={t('gatewayRuntime.paused.hint')}
              icon={Pause}
              checked={status?.paused ?? false}
              disabled={busy || status === null}
              busy={busyAction === 'pause'}
              onChange={togglePaused}
            />
            <SettingsRow label={t('gatewayRuntime.port.label')} hint={t('gatewayRuntime.port.hint')} icon={Router}>
              <div className="settings-inline-actions">
                <input
                  className="settings-number"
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
                  <ActionLabel now={busyAction === 'port' && { text: t('settings.toggle.saving') }}>{t('gatewayRuntime.port.save')}</ActionLabel>
                </button>
              </div>
            </SettingsRow>
            <SettingsRow label={t('gatewayRuntime.restore.label')} hint={t('gatewayRuntime.restore.hint')} icon={RotateCcw}>
              <button className="ghost-inline" type="button" disabled={busy} onClick={restore}>
                <ActionLabel now={busyAction === 'restore' && { text: t('agents.restoring') }}>{t('gatewayRuntime.restore.action')}</ActionLabel>
              </button>
            </SettingsRow>
          </SettingsGroup>
          <DisclosureNote className="settings-error" role="alert">{portInvalid && t('gatewayRuntime.port.invalid')}</DisclosureNote>
          {/* 读到之前先占一行，读到时卡片不长高。 */}
          <p className="settings-action-hint" role="status">{gatewayRuntimeStatusText(status) || '\u00a0'}</p>
        </SettingsCard>
      )}
    </Disclosure>
  );
}
