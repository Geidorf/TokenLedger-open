import { Plug } from 'lucide-react';
import type { AppSettings } from '../../types';
import { SettingsCard, SettingsGroup, SettingsToggleRow } from '../../components/settings/SettingsPrimitives';
import { setModelAccess } from './api';
import { useAgentGuard } from './agentGuard';
import { useBusyAction } from '../../hooks/useBusyAction';
import { SUPPORTED_AGENTS, type AgentAdapter } from './agents';
import { t, useLang } from '../../i18n';
import { GatewayRuntimeCard, type QuitProtection } from './GatewayRuntimeCard';

export interface ModelAccessCardProps {
  /** undefined：设置还没读到，开关先禁用。 */
  enabled: boolean | undefined;
  onChanged: (settings: AppSettings) => void;
  onNotify: (message: string) => void;
  /** 运行时三件套需要能报成功与失败两种语气；未提供时退回单参数版本。 */
  onNotifyResult?: (type: 'success' | 'error', message: string) => void;
  agents?: AgentAdapter[];
  quitProtection?: QuitProtection;
}

export function ModelAccessCard({ enabled, onChanged, onNotify, onNotifyResult, agents = SUPPORTED_AGENTS, quitProtection }: ModelAccessCardProps) {
  useLang();
  const notify = onNotifyResult ?? ((_type: 'success' | 'error', message: string) => onNotify(message));
  const { busy: opening, run } = useBusyAction<'write'>({ onError: onNotify });
  const apply = async (next: boolean) => { onChanged(await setModelAccess(next)); };
  const guard = useAgentGuard({ action: 'close', agents, perform: () => apply(false), onNotify: notify });
  const busy = opening !== null || guard.busy;

  return (
    <SettingsCard title={t('modelAccess.card')}>
      <SettingsGroup>
        <SettingsToggleRow
          label={t('modelAccess.label')}
          hint={t('modelAccess.hint')}
          icon={Plug}
          checked={enabled === true}
          disabled={enabled === undefined || busy}
          busy={busy}
          onChange={(next) => void (next ? run('write', () => apply(true)) : guard.request())}
        />
      </SettingsGroup>
      <GatewayRuntimeCard
        enabled={enabled === true}
        known={enabled !== undefined}
        agents={agents}
        quitProtection={quitProtection}
        onNotify={notify}
      />
      {guard.dialog}
    </SettingsCard>
  );
}
