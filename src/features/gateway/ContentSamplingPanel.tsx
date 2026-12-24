import { EyeOff, ShieldCheck, Trash2 } from 'lucide-react';
import { ActionLabel, IconSwap } from '../../components/ActionLabel';
import { Disclosure, DisclosureNote } from '../../components/Disclosure';
import { Switch } from '../../components/Switch';
import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t, useLang } from '../../i18n';
import { useBusyAction } from '../../hooks/useBusyAction';
import { useVisiblePoll } from '../../hooks/useVisiblePoll';
import { userFacingErrorText } from '../../utils/errorText';
import { contentSamplingApi } from './contentSamplingApi';
import type { ContentSamplingInput, ContentSamplingMode, ContentSamplingStatus } from './types';
import { useModalFocus } from './useModalFocus';
import { Seg } from '../../components/kit';
import { ModalDialogShell } from '../../components/ModalDialogShell';
import './contentSampling.css';
import type { GatewayNotify } from './types';

const CONTENT_SAMPLING_POLL_MS = 5000;

export interface SamplingController {
  status: ContentSamplingStatus | null;
  error: string | null;
  refresh: () => Promise<void>;
  replace: (status: ContentSamplingStatus) => void;
}

/** Polling is generation-guarded: a status read started before an action cannot overwrite its result. */
export function useContentSamplingStatus(enabled = true): SamplingController {
  const [status, setStatus] = useState<ContentSamplingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    const mine = ++generation.current;
    inFlight.current = true;
    try {
      const next = await contentSamplingApi.status();
      if (mine !== generation.current) return;
      setStatus(next);
      setError(next.error);
    } catch (reason) {
      if (mine === generation.current) setError(userFacingErrorText(reason));
    } finally {
      if (mine === generation.current) inFlight.current = false;
    }
  }, []);

  const replace = useCallback((next: ContentSamplingStatus) => {
    ++generation.current;
    inFlight.current = false;
    setStatus(next);
    setError(next.error);
  }, []);

  useVisiblePoll(refresh, { intervalMs: CONTENT_SAMPLING_POLL_MS, enabled, immediate: true });

  return { status, error, refresh, replace };
}

function Modal({ title, description, busy, onClose, children }: {
  title: string;
  description?: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useModalFocus(dialog, onClose);
  return createPortal(
    <ModalDialogShell
      title={title}
      titleId={titleId}
      describedBy={description ? descriptionId : undefined}
      role="alertdialog"
      variantClass="content-sampling-dialog"
      icon={<ShieldCheck className="h-5 w-5" />}
      busy={busy}
      onClose={onClose}
      sectionRef={dialog}
      overlayAttrs={{ 'data-gateway-modal': true }}
    >
      {description && <p id={descriptionId} className="confirm-dialog-description">{description}</p>}
      {children}
    </ModalDialogShell>,
    document.body,
  );
}

type Dialog = 'enable' | 'stop' | 'delete' | null;

export function ContentSamplingPanel({ compact = false, controller, onNotify }: {
  compact?: boolean;
  controller?: SamplingController;
  onNotify?: GatewayNotify;
}) {
  useLang();
  const ownSampling = useContentSamplingStatus(controller == null);
  const sampling = controller ?? ownSampling;
  const status = sampling.status;
  const authorized = status != null && (status.mode !== 'off' || status.pending === true);
  const active = authorized && !status?.paused;
  const [dialog, setDialog] = useState<Dialog>(null);
  const [mode, setMode] = useState<Exclude<ContentSamplingMode, 'off'>>('next');
  const [count, setCount] = useState(20);
  const [durationHours, setDurationHours] = useState(24);
  const [agent, setAgent] = useState('');
  const [group, setGroup] = useState('');
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [deleteExisting, setDeleteExisting] = useState(true);
  const { busy: busyAction, error: formError, setError: setFormError, run: runBusy } = useBusyAction<'write'>({ withNote: false });
  const busy = busyAction !== null;

  const closeDialog = () => {
    if (!busy) {
      setDialog(null);
      setFormError('');
    }
  };

  const openEnable = () => {
    setMode('next');
    setConfirmed(false);
    setFormError('');
    setDialog('enable');
  };

  const openStop = () => {
    setDeleteExisting(true);
    setFormError('');
    setDialog('stop');
  };

  const run = (task: () => Promise<ContentSamplingStatus>, success: string) => runBusy('write', async () => {
    sampling.replace(await task());
    setDialog(null);
    onNotify?.('success', success);
  });

  const enable = () => {
    if (!confirmed) {
      setFormError(t('sampling.error.confirm'));
      return;
    }
    if (mode === 'filter' && !failuresOnly && !agent.trim() && !group.trim()) {
      setFormError(t('sampling.error.filter'));
      return;
    }
    const input: ContentSamplingInput = mode === 'next'
      ? { mode, count: Math.max(1, Math.min(200, count || 20)), confirmed: true }
      : {
          mode,
          agent: agent.trim() || null,
          group: group.trim() || null,
          failuresOnly,
          durationHours: Math.max(1, Math.min(24, durationHours || 24)),
          confirmed: true,
        };
    void run(() => contentSamplingApi.set(input), t('sampling.notify.enabled'));
  };

  const stop = () => {
    void run(
      () => contentSamplingApi.set({ mode: 'off', deleteExisting }),
      deleteExisting ? t('sampling.notify.stoppedDeleted') : t('sampling.notify.stoppedKept'),
    );
  };

  const removeAll = () => {
    void run(() => contentSamplingApi.remove(null), t('sampling.notify.deleted'));
  };

  const stopLabel = deleteExisting ? t('sampling.stop.actionDelete') : t('sampling.stop.actionKeep');
  const stateLabel = status?.paused
    ? t('sampling.state.paused')
    : active
      ? t('sampling.state.active')
      : status
        ? t('sampling.state.off')
        : t('sampling.state.loading');
  const detail = authorized
    ? status.mode === 'next'
      ? t('sampling.detail.next', { count: status.remaining ?? 0 })
      : [
          status.agent && t('sampling.detail.agent', { value: status.agent }),
          status.group && t('sampling.detail.group', { value: status.group }),
          status.failuresOnly && t('sampling.detail.failuresOnly'),
          status.expiresAt && t('sampling.detail.expires', {
            duration: t('sampling.hours', { count: Math.max(1, Math.ceil((Date.parse(status.expiresAt) - Date.now()) / 3_600_000)) }),
          }),
        ].filter(Boolean).join(' · ')
    : t('sampling.detail.off');

  return (
    <>
      <section className={`${compact ? '' : 'mw-card mw-panel '}content-sampling${compact ? ' is-compact' : ''}${active ? ' is-active' : ''}`} aria-label={t('sampling.title')}>
        <div className="content-sampling-head">
          <div className="content-sampling-title">
            <span className="content-sampling-mark" aria-hidden="true"><IconSwap icon={ShieldCheck} to={EyeOff} active={active} /></span>
            <div>
              <h2>{t('sampling.title')}</h2>
              <p>{detail}</p>
            </div>
          </div>
          <Switch aria-label={t('sampling.switchLabel')} checked={authorized} disabled={!status || busy} onChange={(on) => (on ? openEnable() : openStop())} />
        </div>
        <div className="content-sampling-foot">
          <span className={`content-sampling-state${active ? ' is-active' : ''}${status ? '' : ' tl-late'}`}>{stateLabel}</span>
          {status && <span>{t('sampling.stored', { count: status.storedCount, size: formatBytes(status.storedBytes) })}</span>}
          {status && !compact && <span>{t('sampling.policy')}</span>}
          <span className="mw-flex" />
          {status && status.storedCount > 0 && <button type="button" className="mw-btn is-ghost" disabled={busy} onClick={() => setDialog('delete')}><Trash2 className="h-3.5 w-3.5" />{t('sampling.deleteAll')}</button>}
          {!authorized && status && <button type="button" className="mw-btn is-ghost" disabled={busy} onClick={openEnable}>{t('sampling.configure')}</button>}
        </div>
        <DisclosureNote className="mw-caption is-danger" role="alert">{sampling.error}</DisclosureNote>
      </section>

      {dialog === 'enable' && (
        <Modal title={t('sampling.enable.title')} description={t('sampling.enable.lead')} busy={busy} onClose={closeDialog}>
          <div className="content-sampling-form">
            <Seg
              value={mode}
              options={[{ id: 'next', label: t('sampling.mode.next') }, { id: 'filter', label: t('sampling.mode.filter') }]}
              onChange={setMode}
              label={t('sampling.mode.label')}
              size="sm"
            />
            <Disclosure open={mode === 'next'}>
              <label className="content-sampling-field">{t('sampling.count')}<input type="number" min={1} max={200} value={count} onChange={(event) => setCount(Number(event.target.value))} /></label>
            </Disclosure>
            <Disclosure open={mode === 'filter'}>
              <div className="content-sampling-form">
                <p className="mw-caption">{t('sampling.agentGroupHint')}</p>
                <div className="content-sampling-grid">
                  <label className="content-sampling-field">{t('sampling.agent')}<input value={agent} onChange={(event) => setAgent(event.target.value)} placeholder={t('sampling.any')} /></label>
                  <label className="content-sampling-field">{t('sampling.group')}<input value={group} onChange={(event) => setGroup(event.target.value)} placeholder={t('sampling.any')} /></label>
                  <label className="content-sampling-field">{t('sampling.duration')}<input type="number" min={1} max={24} value={durationHours} onChange={(event) => setDurationHours(Number(event.target.value))} /></label>
                </div>
                <label className="content-sampling-check"><input type="checkbox" checked={failuresOnly} onChange={(event) => setFailuresOnly(event.target.checked)} />{t('sampling.failuresOnly')}</label>
              </div>
            </Disclosure>
            <ul className="content-sampling-warning">
              <li>{t('sampling.warning.content')}</li>
              <li>{t('sampling.warning.context')}</li>
              <li>{t('sampling.warning.attachments')}</li>
              <li>{t('sampling.warning.storage')}</li>
              <li>{t('sampling.warning.limits')}</li>
            </ul>
            <label className="content-sampling-check is-confirm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />{t('sampling.confirm')}</label>
            <DisclosureNote className="mw-caption is-danger" role="alert">{formError}</DisclosureNote>
            <footer className="confirm-dialog-actions">
              <button type="button" className="ghost-inline" disabled={busy} onClick={closeDialog}>{t('sampling.cancel')}</button>
              <button type="button" className="primary-inline" disabled={busy || !confirmed} onClick={enable}><ActionLabel now={busy && { text: t('sampling.enable.action') }}>{t('sampling.enable.action')}</ActionLabel></button>
            </footer>
          </div>
        </Modal>
      )}

      {dialog === 'stop' && (
        <Modal title={t('sampling.stop.title')} description={t('sampling.stop.lead')} busy={busy} onClose={closeDialog}>
          <div className="content-sampling-form">
            <label className="content-sampling-check"><input type="checkbox" checked={deleteExisting} onChange={(event) => setDeleteExisting(event.target.checked)} />{t('sampling.stop.deleteExisting')}</label>
            <p className="mw-caption">{deleteExisting ? t('sampling.stop.deleteHint') : t('sampling.stop.keepHint')}</p>
            <DisclosureNote className="mw-caption is-danger" role="alert">{formError}</DisclosureNote>
            <footer className="confirm-dialog-actions">
              <button type="button" className="ghost-inline" disabled={busy} onClick={closeDialog}>{t('sampling.cancel')}</button>
              <button type="button" className={deleteExisting ? 'danger-inline' : 'primary-inline'} disabled={busy} onClick={stop}><ActionLabel now={busy && { text: stopLabel }}>{stopLabel}</ActionLabel></button>
            </footer>
          </div>
        </Modal>
      )}

      {dialog === 'delete' && (
        <Modal title={t('sampling.delete.title')} description={t('sampling.delete.lead')} busy={busy} onClose={closeDialog}>
          <div className="content-sampling-form">
            <DisclosureNote className="mw-caption is-danger" role="alert">{formError}</DisclosureNote>
            <footer className="confirm-dialog-actions">
              <button type="button" className="ghost-inline" disabled={busy} onClick={closeDialog}>{t('sampling.cancel')}</button>
              <button type="button" className="danger-inline" disabled={busy} onClick={removeAll}><ActionLabel now={busy && { text: t('sampling.delete.action') }}>{t('sampling.delete.action')}</ActionLabel></button>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
