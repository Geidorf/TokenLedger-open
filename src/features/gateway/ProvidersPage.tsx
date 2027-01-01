import { emit } from '@tauri-apps/api/event';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, KeyRound, Plug, Plus, Search, Wallet } from 'lucide-react';
import { ActionLabel } from '../../components/ActionLabel';
import { Disclosure, DisclosureChevron, DisclosureList, DisclosureNote } from '../../components/Disclosure';
import { EmptyState } from '../../components/EmptyState';
import { BrandIcon } from '../../components/kit';
import { Switch } from '../../components/Switch';
import { useBusyAction } from '../../hooks/useBusyAction';
import type { RequestConfirmation } from '../../utils/confirmation';
import { deleteProvider, listProviders, setProviderKey, upsertProvider } from './api';
import { userFacingErrorText } from '../../utils/errorText';
import { parseModels, RESERVED_PROVIDER_IDS, slugId, WIRE_SHORT_LABEL } from './helpers';
import { hostOf, PROVIDER_PRESET_GROUPS, type ProviderPreset } from './presets';
import { healthByProvider, HealthBadge, HealthDetail, HealthSpark, ProbeBar, useHealthReport } from './ProviderHealth';
import type { AuthMode, ProviderHealth, ProviderRecord, ProviderView, WireApi } from './types';
import {
  beginProviderSave,
  bumpProviderMutationEpoch,
  clearProviderDraft,
  endProviderSave,
  getProviderMutationEpoch,
  isProviderSaving,
  readProviderDraft,
  useProviderMutationEpoch,
  useProviderSaving,
  writeProviderDraft,
} from './providerDrafts';
import { ProviderIcon, Sheet } from './ui';
import { t, useLang } from '../../i18n';
import type { GatewayNotify } from './types';
import { Select } from '../../components/Select';

interface PageProps {
  onNotify: GatewayNotify;
  onConfirm: RequestConfirmation;
  onChanged?: () => void;
}

const WIRE_OPTIONS: { value: WireApi; label: string }[] = [
  { value: 'chat', label: 'Chat Completions' },
  { value: 'responses', label: 'Responses' },
  { value: 'anthropic', label: 'Anthropic Messages' },
];

function KeyState({ provider }: { provider: ProviderView }) {
  if (provider.authMode === 'none') return <span className="mw-chip">{t('providers.key.none')}</span>;
  if (provider.hasKey) return <span className="mw-chip is-success">{t('providers.key.set')}</span>;
  return <span className="mw-chip is-warning">{t('providers.key.missing')}</span>;
}

const OFFICIAL_BALANCE_HOSTS = new Set(['api.moonshot.cn', 'api.moonshot.ai', 'api.deepseek.com', 'openrouter.ai', 'api.siliconflow.cn', 'api.siliconflow.com']);

export function balanceEntryHint(baseUrl: string): string {
  return OFFICIAL_BALANCE_HOSTS.has(hostOf(baseUrl).toLowerCase())
    ? t('providers.balance.official')
    : t('providers.balance.relay');
}

function openBalanceSettings() {
  void emit('open-settings', { anchor: 'settings-quota' })
    .catch(() => {
      window.location.hash = '#settings-quota';
    });
}

function BalanceEntry({ provider }: { provider: ProviderView }) {
  return (
    <div className="mw-key-row">
      <Wallet className="h-4 w-4" aria-hidden="true" />
      <span>{t('providers.balance.label', { hint: balanceEntryHint(provider.baseUrl) })}</span>
      <button type="button" className="mw-btn is-ghost" onClick={openBalanceSettings} aria-label={t('providers.balance.aria', { name: provider.name })}>{t('providers.balance.view')}</button>
    </div>
  );
}

function ProviderRow({ provider, health, onOpen, onToggle, busy }: { provider: ProviderView; health?: ProviderHealth; onOpen: () => void; onToggle: () => void; busy: boolean }) {
  return (
    <div className={`mw-row ${provider.enabled ? '' : 'is-off'}`}>
      <button type="button" className="mw-row-main" onClick={onOpen}>
        <ProviderIcon provider={provider} size={28} />
        <span className="mw-row-title">
          <strong>{provider.name}</strong>
          <small>{t('providers.row.meta', { host: hostOf(provider.baseUrl), count: provider.models.length, wire: WIRE_SHORT_LABEL[provider.wire] ?? provider.wire })}</small>
        </span>
        <span className="mw-row-meta">
          {health && health.stats.requests > 0 && <HealthSpark buckets={health.buckets} label={provider.name} />}
          {provider.enabled && <HealthBadge health={health} />}
          {provider.enabled && provider.overBudget && <span className="mw-chip is-warning" title={t('providers.overBudget.title')}>{t('providers.overBudget')}</span>}
          <KeyState provider={provider} />
        </span>
      </button>
      <Switch aria-label={t('providers.row.enableAria', { name: provider.name })} checked={provider.enabled} saving={busy} onChange={onToggle} />
      <ChevronRight className="mw-row-arrow" aria-hidden="true" />
    </div>
  );
}

interface FormState {
  id: string;
  name: string;
  baseUrl: string;
  wire: WireApi;
  authMode?: AuthMode;
  models: string;
  key: string;
}

function newProviderIdError(id: string, takenIds: readonly string[]): string {
  const trimmed = id.trim();
  if (!trimmed) return '';
  if (RESERVED_PROVIDER_IDS.includes(trimmed)) {
    return t('providers.form.idReserved', { id: trimmed });
  }
  if (takenIds.includes(trimmed)) {
    return t('providers.form.idConflict', { id: trimmed });
  }
  return '';
}

function ProviderForm({ target, initial, baseSlug, isNew, takenIds = [], listReady = true, loadError = '', onRetryLoad, hasKey, busy, saveError, onSubmit, onDiscard, onBack, onDeleteKey }: {
  target: string;
  initial: FormState;
  baseSlug: string;
  isNew: boolean;
  takenIds?: string[];
  listReady?: boolean;
  loadError?: string;
  onRetryLoad?: () => void;
  hasKey: boolean;
  busy: boolean;
  saveError: string;
  onSubmit: (form: FormState) => void;
  onDiscard: () => void;
  onBack?: () => void;
  onDeleteKey?: () => void;
}) {
  const saving = useProviderSaving(target);
  const disabled = busy || saving;
  const draft = readProviderDraft(target);
  const [form, setForm] = useState<FormState>(() => ({ ...initial, ...draft, key: initial.key }));
  const [idEditedManually, setIdEditedManually] = useState(() => Boolean(draft?.id && draft.id !== initial.id));
  const [advancedOpen, setAdvancedOpen] = useState(() => Boolean(draft?.id && draft.id !== initial.id));
  const [idError, setIdError] = useState('');

  // 名单延迟返回或更新时：新增模式下若用户尚未手改 ID（或草稿未手改），自动重算不冲突且避开保留字的 ID。
  useEffect(() => {
    if (!isNew) return;
    const conflict = newProviderIdError(form.id, takenIds);
    if (!idEditedManually) {
      if (conflict) {
        const nextId = slugId(form.name.trim() || baseSlug, takenIds);
        setForm((current) => {
          if (current.id === nextId) return current;
          const next = { ...current, id: nextId };
          writeProviderDraft(target, next);
          return next;
        });
      }
      setIdError('');
    } else if (conflict) {
      setIdError(conflict);
      setAdvancedOpen(true);
    } else {
      setIdError('');
    }
  }, [isNew, takenIds, idEditedManually, form.id, form.name, baseSlug, target]);

  const set = (patch: Partial<FormState>) => setForm((current) => {
    const next = { ...current, ...patch };
    writeProviderDraft(target, next);
    return next;
  });
  const handleNameChange = (name: string) => {
    setForm((current) => {
      const next: FormState = { ...current, name };
      if (isNew && !idEditedManually) {
        const source = name.trim();
        next.id = slugId(source || baseSlug, takenIds);
      }
      writeProviderDraft(target, next);
      return next;
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || (isNew && !listReady)) return;
    const normalizedId = form.id.trim() || slugId(form.name.trim() || baseSlug, takenIds);
    if (isNew) {
      const conflict = newProviderIdError(normalizedId, takenIds);
      if (conflict) {
        setIdError(conflict);
        setAdvancedOpen(true);
        return;
      }
    }
    setIdError('');
    onSubmit({ ...form, id: normalizedId });
  };
  const saveBlockedByList = isNew && !listReady;
  // 选了预设，必填的名称和地址都已经有了：直接停在 key 那一格，贴上就能存。
  const keyIsLeft = isNew && Boolean(initial.name && initial.baseUrl);
  return (
    <form className="mw-add-form" onSubmit={submit}>
      <fieldset disabled={disabled} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'contents' }}>
      <label className="mw-field"><span>{t('providers.form.name')}</span><input value={form.name} onChange={(event) => handleNameChange(event.target.value)} placeholder={t('providers.form.namePlaceholder')} required /></label>
      <label className="mw-field"><span>{t('providers.form.baseUrl')}</span><input value={form.baseUrl} onChange={(event) => set({ baseUrl: event.target.value })} placeholder="https://relay.example.com/v1" required /><small>{t(form.wire === 'anthropic' ? 'providers.form.baseUrlAnthropic' : 'providers.form.baseUrlOpenai')}</small></label>
      <label className="mw-field">
        <span>{t('providers.form.wire')}</span>
        <Select className="mw-native-select" value={form.wire} onChange={(event) => set({ wire: event.target.value as WireApi })}>
          {WIRE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
        <small>{t('providers.form.wireHint')}</small>
      </label>
      <label className="mw-field"><span>{t('providers.form.auth')}</span><Select className="mw-native-select" value={form.authMode ?? 'key'} onChange={(event) => set({ authMode: event.target.value as AuthMode })}><option value="key">API key</option><option value="none">{t('providers.form.authNone')}</option></Select><small>{t('providers.form.authHint')}</small></label>
      <label className="mw-field"><span>{t('providers.form.models')}</span><textarea rows={3} value={form.models} onChange={(event) => set({ models: event.target.value })} placeholder={t('providers.form.modelsPlaceholder')} /><small>{t('providers.form.modelsHint')}</small></label>
      <Disclosure open={form.authMode !== 'none'}>
        <label className="mw-field">
          <span>API key {hasKey && <span className="mw-chip is-success">{t('providers.form.keySet')}</span>}</span>
          <input data-initial-focus={keyIsLeft || undefined} type="password" autoComplete="off" value={form.key} onChange={(event) => set({ key: event.target.value })} placeholder={hasKey ? t('providers.form.keyKeep') : 'sk-…'} />
          <small>{t('providers.form.keyHint')}</small>
        </label>
      </Disclosure>
      {isNew && (
        <div className="mw-advanced-id">
          <button
            type="button"
            className="mw-collapse mw-advanced-toggle"
            aria-expanded={advancedOpen}
            aria-label={t('providers.form.advancedToggleAria')}
            onClick={() => setAdvancedOpen((open) => !open)}
          >
            <DisclosureChevron open={advancedOpen} leading />
            <span>{t('providers.form.advancedId', { id: form.id || initial.id })}</span>
          </button>
          <Disclosure open={advancedOpen}>
            <label className="mw-field">
              <span>ID</span>
              <input
                value={form.id}
                aria-invalid={Boolean(idError) || undefined}
                aria-describedby={idError ? 'provider-id-error' : undefined}
                onChange={(event) => {
                  const nextId = event.target.value;
                  setIdEditedManually(true);
                  setIdError(newProviderIdError(nextId, takenIds));
                  set({ id: nextId });
                }}
                required
              />
              <small>{t('providers.form.idHint')}</small>
              <DisclosureNote className="mw-note is-danger" id="provider-id-error" role="alert">{idError}</DisclosureNote>
            </label>
          </Disclosure>
        </div>
      )}
      <DisclosureNote className="mw-note is-danger" role="alert">
        {saveBlockedByList && loadError && (
          <>
            {t('providers.loadFailed', { error: loadError })}{' '}
            {onRetryLoad && (
              <button type="button" className="mw-btn is-ghost" onClick={onRetryLoad}>
                {t('providers.retry')}
              </button>
            )}
          </>
        )}
      </DisclosureNote>
      {/* 自己正在保存也会让名单过期，那时按钮上已经写着「保存中…」，不是在等名单。 */}
      <DisclosureNote className="mw-note" role="status">{saveBlockedByList && !loadError && !disabled && t('providers.form.waitList')}</DisclosureNote>
      <Disclosure open={form.authMode !== 'none' && hasKey && Boolean(onDeleteKey)}>
        <div className="mw-key-row"><KeyRound className="h-4 w-4" aria-hidden="true" /><span>{t('providers.key.set')}</span><button type="button" className="mw-btn is-ghost" disabled={busy} onClick={onDeleteKey}>{t('providers.form.deleteKey')}</button></div>
      </Disclosure>
      <DisclosureNote className="mw-note is-danger" role="alert">{saveError}</DisclosureNote>
      <div className="mw-form-actions">
        {onBack && <button type="button" className="mw-btn is-ghost" onClick={onBack}>{t('providers.form.back')}</button>}
        <button type="button" className="mw-btn is-ghost" disabled={disabled} onClick={() => { clearProviderDraft(target); setIdEditedManually(false); setIdError(''); setForm({ ...initial, key: '' }); onDiscard(); }}>{t('providers.form.discard')}</button>
        <button type="submit" className="mw-btn is-primary" disabled={disabled || saveBlockedByList || Boolean(idError)}><ActionLabel now={disabled && { text: t('providers.form.saving') }}>{t('providers.form.save')}</ActionLabel></button>
      </div>
      </fieldset>
    </form>
  );
}


function PresetPicker({ onPick }: { onPick: (preset: ProviderPreset) => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const groups = PROVIDER_PRESET_GROUPS.map((group) => ({
    ...group,
    presets: group.presets.filter((preset) => `${preset.name} ${preset.baseUrl}`.toLowerCase().includes(q)),
  })).filter((group) => group.presets.length > 0);
  return (
    <>
      <label className="mw-search">
        <Search className="h-4 w-4" aria-hidden="true" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('providers.search.placeholder')} aria-label={t('providers.search.aria')} />
      </label>
      <div className="mw-preset-groups">
        {groups.map((group) => (
          <section key={group.id}>
            <h3>{group.label}</h3>
            <div className="mw-preset-grid">
              {group.presets.map((preset) => (
                <button key={preset.id} type="button" className="mw-preset" onClick={() => onPick(preset)}>
                  <BrandIcon id={preset.icon} fallback={preset.monogram} size={22} />
                  <span><strong>{preset.name}</strong><small>{preset.keyless ? t('providers.preset.local') : preset.custom ? t('providers.preset.custom') : hostOf(preset.baseUrl)}</small></span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

export function ProvidersPage({ onNotify, onConfirm, onChanged }: PageProps) {
  useLang();
  const [providers, setProviders] = useState<ProviderView[] | null>(null);
  const [syncedEpoch, setSyncedEpoch] = useState<number | null>(null);
  const [loadError, setLoadError] = useState('');
  const { busy: busyAction, run: runBusy } = useBusyAction<'write'>({ onError: (message) => onNotify('error', message) });
  const busy = busyAction !== null;
  const saving = useProviderSaving();
  const mutationEpoch = useProviderMutationEpoch();
  const mounted = useRef(false);
  const editSession = useRef(0);
  const [saveError, setSaveError] = useState('');
  /** 新增已落盘、key 没写入时带进编辑表单的 key；只在内存里，换对象或关抽屉就清。 */
  const [retryKey, setRetryKey] = useState('');
  const nextSession = () => { editSession.current += 1; setSaveError(''); setRetryKey(''); };
  const loadSeqRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [showOff, setShowOff] = useState(false);
  const [adding, setAdding] = useState<ProviderPreset | 'pick' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [healthReport, setHealthReport] = useHealthReport();
  const health = useMemo(() => healthByProvider(healthReport), [healthReport]);

  const commitProviders = useCallback((next: ProviderView[]) => {
    const committedEpoch = bumpProviderMutationEpoch();
    loadSeqRef.current += 1;
    if (!mounted.current) return;
    setProviders(next);
    setSyncedEpoch(committedEpoch);
    setLoadError('');
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const epochAtStart = getProviderMutationEpoch();
    const savingAtStart = isProviderSaving();
    try {
      const next = await listProviders();
      if (!mounted.current || seq !== loadSeqRef.current) return;
      setProviders(next);
      // 在途保存期间启动的读取可能拿到写入前的旧快照，不能标记为最新代次；
      // 仅当无在途保存启动的读取成功返回，才把 syncedEpoch 推进到发起时刻代次。
      setSyncedEpoch(savingAtStart ? null : epochAtStart);
      setLoadError('');
    } catch (error) {
      if (!mounted.current || seq !== loadSeqRef.current) return;
      setLoadError(userFacingErrorText(error));
    }
  }, []);
  useEffect(() => {
    // 首次挂载无论是否有跨页在途保存都需要读取一次名单以呈现列表；
    // 之后仅在无在途保存且当前快照落后于最新写入代次（或在途读未就绪）时刷新，
    // 避免 saving=true 时发起无意义的竞态旧读，也不留跨页刷新窗口。
    if (!hasLoadedOnceRef.current) {
      hasLoadedOnceRef.current = true;
      void load();
      return;
    }
    if (!saving && (syncedEpoch === null || syncedEpoch < mutationEpoch)) {
      void load();
    }
  }, [load, saving, mutationEpoch, syncedEpoch]);

  const listFresh = providers !== null
    && !loadError
    && !saving
    && syncedEpoch !== null
    && syncedEpoch >= mutationEpoch;

  /** `onFail` 接手失败说明（写在抽屉里）；不传就弹提示。 */
  const run = async (action: () => Promise<ProviderView[] | void>, success?: string, onFail?: (message: string) => void) => (await runBusy('write', async () => {
    try {
      const next = await action();
      if (next) commitProviders(next);
      else {
        bumpProviderMutationEpoch();
        await load();
      }
    } catch (error) {
      if (!onFail) throw error;
      onFail(userFacingErrorText(error));
      return false;
    }
    if (success) onNotify('success', success);
    onChanged?.();
    return true;
  })) === true;

  const save = async (form: FormState, existing: ProviderView | null, target: string) => {
    const session = editSession.current;
    // 抽屉还开着就写在保存按钮旁；中途关掉或换了对象，改用提示，免得说错对象。
    const fail = (message: string) => {
      if (mounted.current && editSession.current === session) setSaveError(message);
      else onNotify('error', message);
    };
    setSaveError('');
    const targetId = existing?.id ?? form.id.trim();
    if (!existing) {
      const currentEpoch = getProviderMutationEpoch();
      if (
        providers === null
        || loadError
        || isProviderSaving()
        || syncedEpoch === null
        || syncedEpoch < currentEpoch
      ) {
        fail(t('providers.form.waitList'));
        return;
      }
      const conflict = newProviderIdError(targetId, takenIds);
      if (conflict) {
        fail(conflict);
        return;
      }
    }
    if (!beginProviderSave(target)) return;
    const record: ProviderRecord = {
      id: targetId,
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      wire: form.wire,
      authMode: form.authMode ?? 'key',
      models: parseModels(form.models),
      enabled: existing?.enabled ?? true,
    };
    // 新增时主体是否已落盘：之后写 key 或尾部刷新失败，表单若仍停在「新增」态，
    // 名单里已有同 ID 会被自动避让成 `-2`，用户原样重试就会再建一个同名供应商。
    let created = false;
    try {
      const ok = await run(async () => {
        const next = await upsertProvider(record);
        if (form.key.trim()) {
          // 供应商主体一经落盘即刻推进写入代次并同步快照，避免写 key 或尾部刷新失败时退回旧名单。
          commitProviders(next);
          created = !existing;
          try {
            await setProviderKey(record.id, form.key.trim());
          } catch (error) {
            throw new Error(t('providers.toast.keyFailed', { error: userFacingErrorText(error) }));
          }
          try {
            return await listProviders();
          } catch (error) {
            if (mounted.current) setLoadError(userFacingErrorText(error));
            throw error;
          }
        }
        return next;
      }, t(existing ? 'providers.toast.saved' : 'providers.toast.added', { name: record.name }), fail);
      if (ok) {
        clearProviderDraft(target);
        if (mounted.current && editSession.current === session) {
          nextSession();
          setAdding(null);
          setEditingId(null);
        }
      } else if (created) {
        // 主体已存在：新增草稿作废，表单转为编辑这条记录，重试只会补写同一 ID 的 key。
        // 错误说明与已填的 key 一起带过去。
        clearProviderDraft(target);
        onChanged?.();
        if (mounted.current && editSession.current === session) {
          editSession.current += 1;
          setRetryKey(form.key);
          setAdding(null);
          setEditingId(record.id);
        }
      }
    } finally { endProviderSave(target); }
  };

  const toggle = (provider: ProviderView) => {
    const { id, name, baseUrl, wire, models, authMode } = provider;
    void run(() => upsertProvider({ id, name, baseUrl, wire, models, authMode: authMode ?? 'key', enabled: !provider.enabled }));
  };

  const removeKey = async (provider: ProviderView) => {
    const confirmed = await onConfirm({ title: t('providers.confirm.deleteKeyTitle', { name: provider.name }), description: t('providers.confirm.deleteKeyBody'), confirmLabel: t('providers.form.deleteKey'), tone: 'danger' });
    if (confirmed) await run(() => setProviderKey(provider.id, ''), t('providers.toast.keyDeleted'));
  };

  const remove = async (provider: ProviderView) => {
    const confirmed = await onConfirm({ title: t('providers.confirm.deleteTitle', { name: provider.name }), description: t('providers.confirm.deleteBody'), confirmLabel: t('providers.confirm.delete'), tone: 'danger' });
    if (!confirmed) return;
    if (await run(() => deleteProvider(provider.id), t('providers.toast.deleted', { name: provider.name }))) setEditingId(null);
  };

  const takenIds = useMemo(() => providers?.map((provider) => provider.id) ?? [], [providers]);
  const editing = providers?.find((provider) => provider.id === editingId) ?? null;
  const on = providers?.filter((provider) => provider.enabled) ?? [];
  const off = providers?.filter((provider) => !provider.enabled) ?? [];
  const loaded = providers !== null;
  const missingKey = on.filter((provider) => !provider.hasKey && provider.authMode !== 'none').length;

  return (
    <>
      <div className="mw-toolbar">
        <span className="mw-caption">{loaded && <>{t('providers.toolbar.enabled', { count: on.length })}{missingKey > 0 ? t('providers.toolbar.missing', { count: missingKey }) : ''}{t('providers.toolbar.keychain')}</>}</span>
        <button type="button" className="mw-btn is-primary" onClick={() => { nextSession(); setAdding('pick'); }}><Plus className="h-4 w-4" />{t('providers.add')}</button>
      </div>
      <DisclosureNote className="mw-note is-danger" role="alert">
        {loadError && <>{t('providers.loadFailed', { error: loadError })} <button type="button" className="mw-btn is-ghost" onClick={() => void load()}>{t('providers.retry')}</button></>}
      </DisclosureNote>
      <Disclosure open={loaded && providers.length === 0} ready={loaded}>
        <EmptyState icon={Plug} title={t('empty.providers.title')} description={t('empty.providers.description')}>
          <button type="button" className="mw-btn is-primary" onClick={() => { nextSession(); setAdding('pick'); }}><Plus className="h-4 w-4" />{t('empty.providers.action')}</button>
        </EmptyState>
      </Disclosure>
      <Disclosure open={on.length > 0} ready={loaded}>
        <ProbeBar settings={healthReport?.probe} ready={healthReport !== null} onReport={setHealthReport} onNotify={onNotify} />
        <div className="mw-card mw-rows">
          <DisclosureList items={on} idOf={(provider) => provider.id} ready={loaded}>
            {(provider) => <ProviderRow provider={provider} health={health.get(provider.id)} busy={busy || saving} onOpen={() => { nextSession(); setEditingId(provider.id); }} onToggle={() => toggle(provider)} />}
          </DisclosureList>
        </div>
      </Disclosure>
      <Disclosure open={off.length > 0} ready={loaded}>
        <button type="button" className="mw-collapse" aria-expanded={showOff} onClick={() => setShowOff((value) => !value)}>
          <DisclosureChevron open={showOff} leading />{t('providers.disabled', { count: off.length })}
        </button>
        <Disclosure open={showOff}>
          <div className="mw-card mw-rows">
            <DisclosureList items={off} idOf={(provider) => provider.id}>
              {(provider) => <ProviderRow provider={provider} busy={busy || saving} onOpen={() => { nextSession(); setEditingId(provider.id); }} onToggle={() => toggle(provider)} />}
            </DisclosureList>
          </div>
        </Disclosure>
      </Disclosure>

      {adding && (
        <Sheet
          title={adding === 'pick' ? t('providers.add') : adding.name}
          subtitle={adding === 'pick' ? t('providers.add.subtitle') : adding.custom ? t('providers.add.customSubtitle', { wire: adding.wire === 'anthropic' ? 'Anthropic' : 'OpenAI' }) : hostOf(adding.baseUrl)}
          icon={adding === 'pick' ? <span className="mw-head-icon"><Plus className="h-4 w-4" /></span> : <BrandIcon id={adding.icon} fallback={adding.monogram} size={36} />}
          step={adding === 'pick' ? 0 : 1}
          onClose={() => { nextSession(); setAdding(null); }}
        >
          {adding === 'pick' ? <PresetPicker onPick={setAdding} /> : (
            <ProviderForm
              key={adding.id}
              target={`new:${adding.id}`}
              baseSlug={adding.custom ? 'custom' : adding.id}
              isNew
              takenIds={takenIds}
              listReady={listFresh}
              loadError={loadError}
              onRetryLoad={() => { void load(); }}
              hasKey={false}
              busy={busy || saving}
              saveError={saveError}
              onDiscard={() => setSaveError('')}
              initial={{ id: slugId(adding.custom ? 'custom' : adding.id, takenIds), name: adding.custom ? '' : adding.name, baseUrl: adding.baseUrl, wire: adding.wire, authMode: adding.authMode ?? 'key', models: adding.models.join('\n'), key: '' }}
              onBack={() => { nextSession(); setAdding('pick'); }}
              onSubmit={(form) => void save(form, null, `new:${adding.id}`)}
            />
          )}
        </Sheet>
      )}

      {editing && (
        <Sheet title={editing.name} subtitle={`${editing.id} · ${hostOf(editing.baseUrl)}`} icon={<ProviderIcon provider={editing} size={36} />} onClose={() => { nextSession(); setEditingId(null); }}>
          <ProviderForm
            key={editing.id}
            target={`edit:${editing.id}`}
            baseSlug={editing.id}
            isNew={false}
            hasKey={editing.hasKey}
            busy={busy || saving}
            saveError={saveError}
            onDiscard={() => setSaveError('')}
            initial={{ id: editing.id, name: editing.name, baseUrl: editing.baseUrl, wire: editing.wire, authMode: editing.authMode ?? 'key', models: editing.models.join('\n'), key: retryKey }}
            onSubmit={(form) => void save(form, editing, `edit:${editing.id}`)}
            onDeleteKey={() => void removeKey(editing)}
          />
          {editing.authMode !== 'none' && <BalanceEntry provider={editing} />}
          <HealthDetail health={health.get(editing.id)} name={editing.name} />
          <footer className="mw-sheet-foot"><button type="button" className="mw-btn is-danger-ghost" disabled={busy || saving} onClick={() => void remove(editing)}>{t('providers.delete')}</button></footer>
        </Sheet>
      )}
    </>
  );
}
