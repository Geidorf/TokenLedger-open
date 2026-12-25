import { AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ActionLabel } from '../../components/ActionLabel';
import { DisclosureNote } from '../../components/Disclosure';
import { ModalDialogShell } from '../../components/ModalDialogShell';
import { useBusyAction } from '../../hooks/useBusyAction';
import { t, useLang } from '../../i18n';
import { userFacingErrorText } from '../../utils/errorText';
import type { AgentAdapter } from './agents';
import { useModalFocus } from './useModalFocus';

const COPY = {
  close: {
    title: 'agentGuard.close.title',
    stillOn: 'agentGuard.close.stillOn',
    note: 'agentGuard.close.note',
    only: 'agentGuard.close.only',
    restore: 'agentGuard.close.restore',
    retry: 'agentGuard.close.retry',
    restored: 'agentGuard.close.restored',
    partialFail: 'agentGuard.close.partialFail',
  },
  pause: {
    title: 'agentGuard.pause.title',
    stillOn: 'agentGuard.pause.stillOn',
    note: 'agentGuard.pause.note',
    only: 'agentGuard.pause.only',
    restore: 'agentGuard.pause.restore',
    retry: 'agentGuard.pause.retry',
    restored: 'agentGuard.pause.restored',
    partialFail: 'agentGuard.pause.partialFail',
  },
  quit: {
    title: 'agentGuard.quit.title',
    stillOn: 'agentGuard.quit.stillOn',
    note: 'agentGuard.quit.note',
    only: 'agentGuard.quit.only',
    restore: 'agentGuard.quit.restore',
    retry: 'agentGuard.quit.retry',
    restored: 'agentGuard.quit.restored',
    partialFail: 'agentGuard.quit.partialFail',
  },
} as const;

/** 会让本机网关停下的三种操作：关总开关、临时暂停、退出应用。 */
export type GuardAction = keyof typeof COPY;

interface AgentCloseState {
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

type GuardStep = 'request' | 'restore' | 'proceed' | `check:${string}`;

/**
 * 停下网关前先看哪些 Agent 会断线。没有就直接执行，有就弹窗说明并给三个选择：
 * 先恢复原配置再执行、直接执行、取消。三种操作共用这一套检查、恢复与重试。
 */
export function useAgentGuard({ action, agents, perform, onNotify }: {
  action: GuardAction;
  agents: AgentAdapter[];
  /** 真正停下网关的那一步；抛错由 `onNotify` 报出。 */
  perform: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}): { busy: boolean; request: () => Promise<void>; dialog: ReactNode } {
  useLang();
  const triggerRef = useRef<HTMLElement>(null);
  const { busy, run } = useBusyAction<GuardStep>({ onError: (message) => onNotify('error', message) });
  const [pending, setPending] = useState<AgentCloseState[] | null>(null);
  // 网关已经停下，弹窗里只剩看结果。
  const [done, setDone] = useState(false);

  const request = async () => {
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    await run('request', async () => {
      setDone(false);
      const checked = await inspectCloseAgents(agents);
      if (checked.every((item) => item.state === 'offGateway')) await perform();
      else setPending(checked);
    });
  };

  const retryInspection = (id: string) => run(`check:${id}`, async () => {
    const item = pending?.find((entry) => entry.agent.id === id);
    if (!item) return;
    const [checked] = await inspectCloseAgents([item.agent]);
    setPending((current) => current?.map((entry) => entry.agent.id === id ? { ...checked, result: entry.result } : entry) ?? null);
  });

  const restoreAndProceed = (items: AgentCloseState[]) => run('restore', async () => {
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
    if (failed.length) onNotify('error', t(COPY[action].partialFail, { items: failed.map((item) => t('modelAccess.itemError', { name: item.agent.name, error: item.error ?? '' })).join(t('modelAccess.itemJoin')) }));
    if (results.every((item) => item.state === 'offGateway') && failed.length === 0) {
      await perform();
      setDone(true);
      onNotify('success', t(COPY[action].restored));
    }
  });

  const dialog = pending && (
    <AgentGuardDialog
      action={action}
      items={pending}
      done={done}
      triggerRef={triggerRef}
      busy={busy}
      onRetry={(id) => void retryInspection(id)}
      onRestore={() => void restoreAndProceed(pending)}
      onProceed={() => {
        setPending(null);
        void run('proceed', perform);
      }}
      onCancel={() => { if (!busy) setPending(null); }}
    />
  );
  return { busy: busy !== null, request, dialog };
}

interface AgentGuardDialogProps {
  action: GuardAction;
  triggerRef: RefObject<HTMLElement | null>;
  items: AgentCloseState[];
  done: boolean;
  busy: GuardStep | null;
  onRetry: (id: string) => void;
  onRestore: () => void;
  onProceed: () => void;
  onCancel: () => void;
}

const RESULT_TONE = { restored: 'success', failed: 'danger', unchanged: undefined } as const;

function AgentGuardDialog({ action, items, done, triggerRef, busy, onRetry, onRestore, onProceed, onCancel }: AgentGuardDialogProps) {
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
      title={t(COPY[action].title)}
      titleId="model-access-close-title"
      describedBy="model-access-close-description"
      role="alertdialog"
      icon={<AlertTriangle className="h-5 w-5" />}
      busy={locked}
      onClose={onCancel}
      sectionRef={dialogRef}
      overlayAttrs={{ 'data-gateway-modal': true }}
      footer={done && hasResults ? (
        <button key="done" className="primary-inline tl-arrive" type="button" onClick={onCancel}>{t('modelAccess.done')}</button>
      ) : (
        <>
          <button data-initial-focus className="ghost-inline" type="button" disabled={locked} onClick={onCancel}>{hasResults ? t('modelAccess.done') : t('modelAccess.cancel')}</button>
          <button className="ghost-inline" type="button" disabled={locked} onClick={onProceed}>{t(COPY[action].only)}</button>
          <button className="primary-inline" type="button" disabled={locked || items.some((item) => item.state === 'unreadable') || !items.some((item) => item.state === 'onGateway' && item.result !== 'restored')} onClick={onRestore}>
            <ActionLabel now={busy === 'restore' && { text: t('agents.restoring') }}>{hasResults ? t(COPY[action].retry) : t(COPY[action].restore)}</ActionLabel>
          </button>
        </>
      )}
    >
      {/* 两句话占同一格：做完换说法时弹窗不变高。 */}
      <p ref={summaryRef} tabIndex={-1} id="model-access-close-description" className="confirm-dialog-description model-access-summary" role="status" aria-live="polite">
        <span className="tl-fade" data-open={!hasResults || undefined}>{t(COPY[action].stillOn)}{t('modelAccess.listSep')}{names}</span>
        <span className="tl-fade" data-open={hasResults || undefined}>{t('modelAccess.results')}{t('modelAccess.listSep')}{names}</span>
      </p>
      <p className="confirm-dialog-description">{t(COPY[action].note)}</p>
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
