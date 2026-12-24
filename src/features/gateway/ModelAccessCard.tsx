import { useModalFocus } from './useModalFocus';
import { AlertTriangle, Plug } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { AppSettings } from '../../types';
import { ActionLabel } from '../../components/ActionLabel';
import { DisclosureNote } from '../../components/Disclosure';
import { SettingsCard, SettingsGroup, SettingsToggleRow } from '../../components/settings/SettingsPrimitives';
import { setModelAccess } from './api';
import { useBusyAction } from '../../hooks/useBusyAction';
import { userFacingErrorText } from '../../utils/errorText';
import { SUPPORTED_AGENTS, type AgentAdapter } from './agents';
import { t, useLang } from '../../i18n';
import { GatewayRuntimeCard } from './GatewayRuntimeCard';
import { ModalDialogShell } from '../../components/ModalDialogShell';

export interface ModelAccessCardProps {
  /** undefined：设置还没读到，开关先禁用。 */
  enabled: boolean | undefined;
  onChanged: (settings: AppSettings) => void;
  onNotify: (message: string) => void;
  /** 运行时三件套需要能报成功与失败两种语气；未提供时退回单参数版本。 */
  onNotifyResult?: (type: 'success' | 'error', message: string) => void;
  agents?: AgentAdapter[];
}

export interface AgentCloseState {
  agent: AgentAdapter;
  state: 'onGateway' | 'offGateway' | 'unreadable';
  error?: string;
  result?: 'restored' | 'unchanged' | 'failed';
}

/** A failed inspection is unknown, never evidence that closing is safe. */
async function inspectCloseAgents(agents: AgentAdapter[]): Promise<AgentCloseState[]> {
  return Promise.all(agents.map(async (agent) => {
    try { return { agent, state: (await agent.inspect()).pointsToGateway ? 'onGateway' : 'offGateway' } as AgentCloseState; }
    catch (error) { return { agent, state: 'unreadable', error: userFacingErrorText(error) } as AgentCloseState; }
  }));
}

type AccessAction = 'toggle' | 'restore' | `check:${string}`;

export function ModelAccessCard({ enabled, onChanged, onNotify, onNotifyResult, agents = SUPPORTED_AGENTS }: ModelAccessCardProps) {
  useLang();
  const triggerRef = useRef<HTMLElement>(null);
  const { busy, run } = useBusyAction<AccessAction>({ onError: onNotify });
  const notify = onNotifyResult ?? ((_type: 'success' | 'error', message: string) => onNotify(message));
  const [pending, setPending] = useState<AgentCloseState[] | null>(null);

  const apply = async (next: boolean) => {
    onChanged(await setModelAccess(next));
  };

  const toggle = (next: boolean) => {
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return run('toggle', async () => {
      if (next) {
        await apply(true);
        return;
      }
      const checked = await inspectCloseAgents(agents);
      if (checked.every((item) => item.state === 'offGateway')) {
        await apply(false);
        return;
      }
      setPending(checked);
    });
  };

  const retryInspection = (id: string) => run(`check:${id}`, async () => {
    const item = pending?.find((entry) => entry.agent.id === id);
    if (!item) return;
    const [checked] = await inspectCloseAgents([item.agent]);
    setPending((current) => current?.map((entry) => entry.agent.id === id ? { ...checked, result: entry.result } : entry) ?? null);
  });

  const restoreAndClose = (items: AgentCloseState[]) => run('restore', async () => {
    const results: AgentCloseState[] = [];
    for (const item of items) {
      // 本来就没接网关的不在这次处理之列，结果里也不列出来。
      if (item.result === 'restored' || item.state === 'offGateway' || item.state === 'unreadable') {
        results.push(item.state === 'unreadable' ? { ...item, result: item.result ?? 'unchanged' } : item);
        continue;
      }
      try {
        await item.agent.restore(false);
        const [checked] = await inspectCloseAgents([item.agent]);
        results.push({ ...checked, result: 'restored' });
      } catch (error) {
        const [checked] = await inspectCloseAgents([item.agent]);
        results.push({ ...checked, result: 'failed', error: userFacingErrorText(error) });
      }
      setPending([...results, ...items.slice(results.length)]);
    }
    setPending(results);
    const failed = results.filter((item) => item.result === 'failed');
    if (failed.length) onNotify(t('modelAccess.partialFail', { items: failed.map((item) => t('modelAccess.itemError', { name: item.agent.name, error: item.error ?? '' })).join(t('modelAccess.itemJoin')) }));
    if (results.every((item) => item.state === 'offGateway') && failed.length === 0) {
      await apply(false);
      notify('success', t('modelAccess.restoredOff'));
    }
  });

  return (
    <SettingsCard title={t('modelAccess.card')}>
      <SettingsGroup>
        <SettingsToggleRow
          label={t('modelAccess.label')}
          hint={t('modelAccess.hint')}
          icon={Plug}
          checked={enabled === true}
          disabled={enabled === undefined || busy !== null}
          busy={busy === 'toggle'}
          onChange={(next) => void toggle(next)}
        />
      </SettingsGroup>
      <GatewayRuntimeCard
        enabled={enabled === true}
        known={enabled !== undefined}
        onNotify={notify}
      />
      {pending && (
        <ModelAccessCloseDialog
          items={pending}
          closed={enabled === false}
          triggerRef={triggerRef}
          busy={busy}
          onRetry={(id) => void retryInspection(id)}
          onRestore={() => void restoreAndClose(pending)}
          onCloseOnly={() => {
            setPending(null);
            void run('toggle', () => apply(false));
          }}
          onCancel={() => { if (!busy) setPending(null); }}
        />
      )}
    </SettingsCard>
  );
}

interface ModelAccessCloseDialogProps {
  triggerRef: RefObject<HTMLElement | null>;
  items: AgentCloseState[];
  /** 总开关已经关上，只剩看结果。 */
  closed: boolean;
  busy: AccessAction | null;
  onRetry: (id: string) => void;
  onRestore: () => void;
  onCloseOnly: () => void;
  onCancel: () => void;
}

const RESULT_TONE = { restored: 'success', failed: 'danger', unchanged: undefined } as const;

function ModelAccessCloseDialog({ items, closed, triggerRef, busy, onRetry, onRestore, onCloseOnly, onCancel }: ModelAccessCloseDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  useModalFocus(dialogRef, onCancel, triggerRef);
  useLang();
  const locked = busy !== null;
  // 逐个恢复的途中只有各行自己在变；整句话和按钮等全部做完才换说法。
  const reported = useRef(false);
  if (!locked) reported.current = items.some((item) => item.result);
  const hasResults = reported.current;
  useEffect(() => { if (hasResults && !locked) summaryRef.current?.focus(); }, [hasResults, locked]);
  const listed = items.filter((item) => item.state !== 'offGateway' || item.result);
  const names = listed.map((item) => item.agent.name).join(t('modelAccess.nameJoin'));
  return createPortal(
    <ModalDialogShell
      title={t('modelAccess.closeTitle')}
      titleId="model-access-close-title"
      describedBy="model-access-close-description"
      role="alertdialog"
      icon={<AlertTriangle className="h-5 w-5" />}
      busy={locked}
      onClose={onCancel}
      sectionRef={dialogRef}
      overlayAttrs={{ 'data-gateway-modal': true }}
      footer={closed && hasResults ? (
        <button key="done" className="primary-inline tl-arrive" type="button" onClick={onCancel}>{t('modelAccess.done')}</button>
      ) : (
        <>
          <button data-initial-focus className="ghost-inline" type="button" disabled={locked} onClick={onCancel}>{hasResults ? t('modelAccess.done') : t('modelAccess.cancel')}</button>
          <button className="ghost-inline" type="button" disabled={locked} onClick={onCloseOnly}>{t('modelAccess.closeOnly')}</button>
          <button className="primary-inline" type="button" disabled={locked || items.some((item) => item.state === 'unreadable') || !items.some((item) => item.state === 'onGateway' && item.result !== 'restored')} onClick={onRestore}>
            <ActionLabel now={busy === 'restore' && { text: t('agents.restoring') }}>{hasResults ? t('modelAccess.retryClose') : t('modelAccess.restoreClose')}</ActionLabel>
          </button>
        </>
      )}
    >
      {/* 两句话占同一格：做完换说法时弹窗不变高。 */}
      <p ref={summaryRef} tabIndex={-1} id="model-access-close-description" className="confirm-dialog-description model-access-summary" role="status" aria-live="polite">
        <span className="tl-fade" data-open={!hasResults || undefined}>{t('modelAccess.stillOn')}{t('modelAccess.listSep')}{names}</span>
        <span className="tl-fade" data-open={hasResults || undefined}>{t('modelAccess.results')}{t('modelAccess.listSep')}{names}</span>
      </p>
      <p className="confirm-dialog-description">{t('modelAccess.closeNote')}</p>
      <ul className="model-access-agents">{listed.map((item) => (
        <li key={item.agent.id}>
          <strong>{item.agent.name}</strong>
          <span data-tone={item.state === 'unreadable' ? 'danger' : item.result && RESULT_TONE[item.result]}>
            {item.result === 'restored' ? t('modelAccess.r.restored') : item.result === 'failed' ? t('modelAccess.r.failed') : item.result === 'unchanged' ? t('modelAccess.r.unchanged') : t('modelAccess.r.notRestored')} · {item.state === 'onGateway' ? t('modelAccess.s.on') : item.state === 'offGateway' ? t('modelAccess.s.off') : t('modelAccess.s.unreadable')}
          </span>
          {item.state === 'unreadable' && (
            <button type="button" className="ghost-inline" disabled={locked} onClick={() => onRetry(item.agent.id)}>
              <ActionLabel now={busy === `check:${item.agent.id}` && { text: t('legacy.checking') }}>{t('modelAccess.retry', { name: item.agent.name })}</ActionLabel>
            </button>
          )}
          <DisclosureNote className="model-access-error" role="alert">{item.error}</DisclosureNote>
        </li>
      ))}</ul>
    </ModalDialogShell>, document.body,
  );
}
