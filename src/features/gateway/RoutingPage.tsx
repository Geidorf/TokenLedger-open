import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Pencil, Plus, RefreshCw, Split, Trash2 } from 'lucide-react';
import { ActionLabel, SpinIcon } from '../../components/ActionLabel';
import { Disclosure, DisclosureChevron, DisclosureDetails, DisclosureList, DisclosureNote } from '../../components/Disclosure';
import { EmptyState } from '../../components/EmptyState';
import { GroupIcon } from '../../components/kit';
import { MoveButtons } from '../../components/MoveButtons';
import { Switch } from '../../components/Switch';
import { useBusyAction } from '../../hooks/useBusyAction';
import { useMovedItems } from '../../hooks/useMovedItems';
import { useVisiblePoll } from '../../hooks/useVisiblePoll';
import type { RequestConfirmation } from '../../utils/confirmation';
import { deleteRoutingGroup, listProviders, listRoutingGroups, recentRouteDecisions, routingCooldowns, upsertRoutingGroup } from './api';
import { userFacingErrorText } from '../../utils/errorText';
import {
  ATTEMPT_OUTCOME_LABEL,
  DECISION_REASON_LABEL,
  decisionDetail,
  defaultCondition,
  MAX_WEIGHT,
  memberWeight,
  modelOptions,
  RULE_KIND_LABEL,
  ruleSummary,
  shortTime,
  slugId,
  STRATEGY_HINT,
  STRATEGY_LABEL,
  TTL_OPTIONS,
  ttlLabel,
  weightShare,
} from './helpers';
import { HealthBadge, useProviderHealth } from './ProviderHealth';
import type { CoolingMember, ProviderHealth, ProviderView, RouteDecision, RoutingGroup, RoutingRule, RoutingStrategy, RuleCondition, RuleKind } from './types';
import { Sheet } from './ui';
import { InfoTip } from '../../components/InfoTip';
import { RoutingStage, RoutingStageEmpty } from './RoutingStage';
import { DecisionTrace } from './DecisionTrace';
import { readExternalGateway, useRoutingLive } from './useRoutingLive';
import { t, useLang } from '../../i18n';
import type { GatewayNotify } from './types';
import { Select } from '../../components/Select';

interface PageProps {
  onNotify: GatewayNotify;
  onConfirm: RequestConfirmation;
}

const STRATEGIES = Object.keys(STRATEGY_LABEL) as RoutingStrategy[];
const RULE_KINDS = Object.keys(RULE_KIND_LABEL) as RuleKind[];

function splitList(text: string): string[] {
  return text.split(/[\s,\uff0c]+/).map((item) => item.trim()).filter(Boolean);
}

function ConditionFields({ condition, onChange }: { condition: RuleCondition; onChange: (next: RuleCondition) => void }) {
  switch (condition.kind) {
    case 'inputCharsOver':
      return <input type="number" min={1} aria-label={t('routing.cond.chars')} value={condition.chars} onChange={(event) => onChange({ kind: 'inputCharsOver', chars: Math.max(1, Number(event.target.value) || 1) })} />;
    case 'reasoningEffort':
      return <input aria-label={t('routing.ruleKind.reasoningEffort')} value={condition.efforts.join(',')} onChange={(event) => onChange({ kind: 'reasoningEffort', efforts: splitList(event.target.value) })} placeholder="high,xhigh" />;
    case 'agent':
      return <input aria-label="Agent" value={condition.agents.join(',')} onChange={(event) => onChange({ kind: 'agent', agents: splitList(event.target.value) })} placeholder="codex" />;
    case 'timeWindow':
      return (
        <>
          <input type="time" aria-label={t('routing.cond.start')} value={condition.start} onChange={(event) => onChange({ ...condition, start: event.target.value })} />
          <span className="mw-faint">{t('routing.cond.to')}</span>
          <input type="time" aria-label={t('routing.cond.end')} value={condition.end} onChange={(event) => onChange({ ...condition, end: event.target.value })} />
        </>
      );
    default:
      return null;
  }
}

/** 一条规则。换了条件，要填的格数跟着变：放不下就折行，后面的几格滑过去，这一框的高度一起走。 */
function RuleRow({ rule, members, onChange, onRemove }: { rule: RoutingRule; members: string[]; onChange: (next: RoutingRule) => void; onRemove: () => void }) {
  const row = useRef<HTMLDivElement>(null);
  useMovedItems(row, rule.condition.kind, { follow: true });
  return (
    <div ref={row} className="mw-rule-edit">
      <span>{t('routing.editor.when')}</span>
      <Select className="mw-native-select is-compact" aria-label={t('routing.editor.ruleCondition')} value={rule.condition.kind} onChange={(event) => onChange({ ...rule, condition: defaultCondition(event.target.value as RuleKind) })}>
        {RULE_KINDS.map((kind) => <option key={kind} value={kind}>{RULE_KIND_LABEL[kind]}</option>)}
      </Select>
      <ConditionFields condition={rule.condition} onChange={(condition) => onChange({ ...rule, condition })} />
      <span>{t('routing.editor.useFirst')}</span>
      <Select className="mw-native-select is-compact is-fluid" aria-label={t('routing.editor.ruleMember')} value={rule.member} onChange={(event) => onChange({ ...rule, member: event.target.value })}>
        {members.map((member) => <option key={member} value={member}>{member}</option>)}
      </Select>
      <button type="button" className="mw-icon-btn" aria-label={t('routing.editor.deleteRule')} onClick={onRemove}><Trash2 className="h-3.5 w-3.5" /></button>
    </div>
  );
}

function GroupEditor({ initial, isNew, options, busy, saveError, onSave }: {
  initial: RoutingGroup;
  isNew: boolean;
  options: { value: string; section: string }[];
  busy: boolean;
  saveError?: string;
  onSave: (group: RoutingGroup) => void;
}) {
  const [group, setGroup] = useState(initial);
  const [candidate, setCandidate] = useState('');
  const membersRef = useRef<HTMLOListElement>(null);
  useMovedItems(membersRef, group.members.join());
  // Rules carry no id of their own; without one, deleting a middle rule would fold the last row.
  const ruleIds = useRef(new WeakMap<RoutingRule, string>());
  const lastRuleId = useRef(0);
  const ruleId = (rule: RoutingRule) => {
    const known = ruleIds.current.get(rule) ?? String(++lastRuleId.current);
    ruleIds.current.set(rule, known);
    return known;
  };
  const set = (patch: Partial<RoutingGroup>) => setGroup((current) => ({ ...current, ...patch }));
  // Subgroups are allowed; cycles and depth are checked when saving.
  const available = options.filter((option) => option.value !== `group/${group.id}` && !group.members.includes(option.value));

  const setWeight = (member: string, value: number) => set({
    weights: { ...group.weights, [member]: Math.min(MAX_WEIGHT, Math.max(1, Math.round(value) || 1)) },
  });
  const removeMember = (member: string) => set({
    members: group.members.filter((item) => item !== member),
    weights: Object.fromEntries(Object.entries(group.weights ?? {}).filter(([key]) => key !== member)),
    rules: group.rules.filter((rule) => rule.member !== member),
    manualMember: group.manualMember === member ? null : group.manualMember,
  });
  const move = (index: number, delta: number) => {
    const members = [...group.members];
    const [item] = members.splice(index, 1);
    members.splice(index + delta, 0, item);
    set({ members });
  };
  const setRule = (index: number, rule: RoutingRule) => {
    ruleIds.current.set(rule, ruleId(group.rules[index]));
    set({ rules: group.rules.map((item, i) => (i === index ? rule : item)) });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { weights: _weights, ...rest } = group;
    const next: RoutingGroup = { ...rest, name: group.name.trim(), manualMember: group.strategy === 'manual' ? group.manualMember ?? group.members[0] ?? null : null };
    if (group.strategy === 'weighted') {
      next.weights = Object.fromEntries(group.members.filter((member) => memberWeight(group, member) !== 1).map((member) => [member, memberWeight(group, member)]));
    }
    onSave(next);
  };

  return (
    <form className="mw-editor" onSubmit={submit}>
      <label className="mw-field"><span>{t('routing.editor.name')}</span><input value={group.name} onChange={(event) => set({ name: event.target.value })} required /></label>
      {isNew && <label className="mw-field"><span>ID</span><input value={group.id} onChange={(event) => set({ id: event.target.value })} required /><small>{t('routing.editor.idHint', { id: group.id || 'ID' })}</small></label>}
      <label className="mw-field">
        <span>{t('routing.editor.strategy')}</span>
        <Select className="mw-native-select" value={group.strategy} onChange={(event) => set({ strategy: event.target.value as RoutingStrategy })}>
          {STRATEGIES.map((strategy) => <option key={strategy} value={strategy}>{STRATEGY_LABEL[strategy]}</option>)}
        </Select>
        <small>{STRATEGY_HINT[group.strategy]}</small>
      </label>

      <section className="mw-field">
        <span>{t('routing.editor.members')}</span>
        <Disclosure open={group.members.length === 0}><small>{t('routing.editor.membersEmpty')}</small></Disclosure>
        <ol ref={membersRef} className="mw-members">
          <DisclosureList as="li" items={group.members} idOf={(member) => member}>
            {(member, index) => (
              <div className="mw-member">
                <span className="mw-member-n">{index + 1}</span>
                <div className="mw-member-main"><strong className="mw-mono-text">{member}</strong></div>
                {group.strategy === 'manual' && (
                  <button type="button" role="radio" aria-checked={group.manualMember === member} aria-label={t('routing.editor.onlyUse', { member })} className={`mw-radio ${group.manualMember === member ? 'is-on' : ''}`} onClick={() => set({ manualMember: member })}><span /></button>
                )}
                {group.strategy === 'weighted' && (
                  <label className="mw-weight">
                    <input type="number" min={1} max={MAX_WEIGHT} aria-label={t('routing.editor.weightOf', { member })} value={memberWeight(group, member)} onChange={(event) => setWeight(member, Number(event.target.value))} />
                    <span className="mw-faint">{weightShare(group, member)}%</span>
                  </label>
                )}
                <MoveButtons index={index} count={group.members.length} onMove={(by) => move(index, by)} className="mw-icon-btn" iconClassName="h-3.5 w-3.5"
                  up={t('routing.editor.moveUp', { member })} down={t('routing.editor.moveDown', { member })} />
                <button type="button" className="mw-icon-btn" aria-label={t('routing.editor.remove', { member })} onClick={() => removeMember(member)}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            )}
          </DisclosureList>
        </ol>
        <div className="mw-editor-row">
          <Select className="mw-native-select is-compact is-fluid" aria-label={t('routing.editor.pickMember')} value={candidate} onChange={(event) => setCandidate(event.target.value)}>
            <option value="">{t('routing.editor.pickMemberPlaceholder')}</option>
            {available.map((option) => <option key={option.value} value={option.value}>{option.value}</option>)}
          </Select>
          <button type="button" className="mw-btn is-ghost" disabled={!candidate} onClick={() => { set({ members: [...group.members, candidate] }); setCandidate(''); }}><Plus className="h-3.5 w-3.5" />{t('routing.editor.addMember')}</button>
        </div>
      </section>

      <section className="mw-field">
        <span>{t(group.strategy === 'manual' ? 'routing.editor.rulesPaused' : 'routing.editor.rules')}</span>
        <small>{t('routing.editor.rulesHint')}</small>
        <DisclosureList items={group.rules} idOf={ruleId}>
          {(rule, index) => (
            <RuleRow rule={rule} members={group.members} onChange={(next) => setRule(index, next)} onRemove={() => set({ rules: group.rules.filter((_, i) => i !== index) })} />
          )}
        </DisclosureList>
        <div className="mw-editor-row">
          <button type="button" className="mw-btn is-ghost" disabled={group.members.length === 0} onClick={() => set({ rules: [...group.rules, { condition: defaultCondition('hasImage'), member: group.members[0] }] })}><Plus className="h-3.5 w-3.5" />{t('routing.editor.addRule')}</button>
        </div>
      </section>

      <label className="mw-field">
        <span>{t('routing.editor.affinity')}</span>
        <Select className="mw-native-select" value={group.sessionTtlSecs} onChange={(event) => set({ sessionTtlSecs: Number(event.target.value) })}>
          {TTL_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          {!TTL_OPTIONS.some((option) => option.value === group.sessionTtlSecs) && <option value={group.sessionTtlSecs}>{ttlLabel(group.sessionTtlSecs)}</option>}
        </Select>
        <small>{t('routing.editor.affinityHint')}</small>
      </label>

      <DisclosureNote className="mw-note is-danger" role="alert">{saveError}</DisclosureNote>
      <div className="mw-form-actions">
        <button type="submit" className="mw-btn is-primary" disabled={busy || group.members.length === 0}><ActionLabel now={busy && { text: t('routing.editor.saving') }}>{t('routing.editor.save')}</ActionLabel></button>
      </div>
    </form>
  );
}

function coolingLabel(item: CoolingMember): string {
  const time = item.remainingSecs >= 60
    ? t('routing.cooling.minutes', { count: Math.ceil(item.remainingSecs / 60) })
    : t('routing.cooling.seconds', { count: item.remainingSecs });
  return t('routing.cooling.label', { time });
}

/** Health of the provider behind a `provider/model` member; groups have none. */
function memberHealth(health: Map<string, ProviderHealth>, member: string): ProviderHealth | undefined {
  if (member.startsWith('group/')) return undefined;
  return health.get(member.split('/')[0]);
}

function GroupCard({ group, busy, cooling, health, onEdit, onToggle, onDelete }: { group: RoutingGroup; busy: boolean; cooling: Map<string, CoolingMember>; health: Map<string, ProviderHealth>; onEdit: () => void; onToggle: () => void; onDelete: () => void }) {
  return (
    <div className={`mw-card mw-group ${group.enabled ? '' : 'is-off'}`}>
      <div className="mw-group-head">
        <GroupIcon size={28} />
        <div className="mw-group-title"><strong>{group.name}</strong><span className="mw-mono-text">group/{group.id}</span></div>
        <span className="mw-chip">{STRATEGY_LABEL[group.strategy]}</span>
        <span className="mw-flex" />
        <button type="button" className="mw-icon-btn" aria-label={t('routing.card.edit', { name: group.name })} onClick={onEdit}><Pencil className="h-3.5 w-3.5" /></button>
        <button type="button" className="mw-icon-btn" aria-label={t('routing.card.delete', { name: group.name })} disabled={busy} onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></button>
        <Switch aria-label={t('routing.card.enable', { name: group.name })} checked={group.enabled} saving={busy} onChange={onToggle} />
      </div>
      <ol className="mw-members">
        {group.members.map((member, index) => (
          <li key={member} className="mw-member">
            <span className="mw-member-n">{index + 1}</span>
            {/* 没有记录的也留着这一格：读到以后名字不往右挪，几行的名字也对得齐。 */}
            <span className="mw-member-health"><HealthBadge health={memberHealth(health, member)} compact /></span>
            <div className="mw-member-main"><strong className="mw-mono-text">{member}</strong></div>
            {group.strategy === 'manual' && group.manualMember === member && <span className="mw-chip is-success">{t('routing.card.pinned')}</span>}
            {group.strategy === 'weighted' && <span className="mw-chip">{t('routing.card.weight', { weight: memberWeight(group, member), share: weightShare(group, member) })}</span>}
            {cooling.has(member) && <span className="mw-chip is-warning" title={t('routing.cooling.failures', { count: cooling.get(member)?.failures ?? 0 })}>{coolingLabel(cooling.get(member) as CoolingMember)}</span>}
          </li>
        ))}
      </ol>
      {group.rules.length > 0 && (
        <div className={`mw-rules ${group.strategy === 'manual' ? 'is-paused' : ''}`}>
          {group.rules.map((rule, index) => (
            <div key={index} className="mw-rule">
              <span className="mw-rule-when">{t('routing.editor.when')} <b>{ruleSummary(rule.condition)}</b></span>
              <span className="mw-rule-arrow">{t('routing.editor.useFirst')}</span>
              <span className="mw-rule-use mw-mono-text">{rule.member}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mw-group-foot">
        <span className="mw-foot-item">{t('routing.card.affinity', { ttl: ttlLabel(group.sessionTtlSecs) })}</span>
      </div>
    </div>
  );
}

/** 上一次画面的高：再进这页时先占住这么高，图到了不把下面的路由组推开。 */
let stageHeight = 0;

function LiveRoutingCard() {
  const { scene, loaded } = useRoutingLive({ readExternal: readExternalGateway });
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => { if (stage.current) stageHeight = stage.current.offsetHeight; });
  const live = scene.sources.some((source) => source.reachable);
  return (
    <section className="mw-card rs-card" aria-label={t('routing.live.title')}>
      <div className="mw-panel-head rs-card-head">
        <h2>{t('routing.live.title')}</h2>
        {loaded && <>
          <span className={`rs-livedot ${live ? 'is-on' : ''}`} aria-hidden="true" />
          <span className="mw-caption">{t(live ? 'routing.live.caption' : 'routing.live.disconnected')}</span>
        </>}
        <span className="mw-flex" />
        {scene.empty === null && (
          <dl className="rs-stats" aria-label={t('routing.live.stats')}>
            <div><dt>{t('routing.live.inflight')}</dt><dd>{scene.stats.inflight}</dd></div>
            <div><dt>{t('routing.live.rerouted')}</dt><dd>{scene.stats.rerouted}</dd></div>
            <div><dt>{t('routing.live.failed')}</dt><dd>{scene.stats.failed}</dd></div>
          </dl>
        )}
      </div>
      {/* 第一条请求来了、网关停了：图和说明一个收一个开，下面的路由组跟着移，不一帧跳过去。 */}
      <div ref={stage} style={{ minHeight: loaded ? undefined : stageHeight }}>
        <Disclosure open={loaded && !scene.empty} ready={loaded || stageHeight === 0}><RoutingStage scene={scene} /></Disclosure>
        <Disclosure open={loaded && Boolean(scene.empty)} ready={loaded || stageHeight === 0}><RoutingStageEmpty scene={scene} /></Disclosure>
      </div>
    </section>
  );
}

function DecisionList({ decisions }: { decisions: RouteDecision[] }) {
  if (decisions.length === 0) return <p className="mw-caption">{t('routing.decisions.empty')}</p>;
  return (
    <ul>
      {decisions.map((decision) => (
        <li key={`${decision.requestId}-${decision.ts}`}>
          <div className="mw-decision-top">
            <span className="mw-decision-time">{shortTime(decision.ts)}</span>
            <span className="mw-mono-text mw-decision-identity" tabIndex={0} title={`group/${decision.group}`}>group/{decision.group}</span>
            <span className="mw-faint">→</span>
            <strong className="mw-mono-text mw-decision-identity" tabIndex={0} title={decision.chosen ?? undefined}>{decision.chosen ?? t('routing.decisions.noMember')}</strong>
          </div>
          <div className="mw-decision-why">
            <span className="mw-chip">{DECISION_REASON_LABEL[decision.reason] ?? decision.reason}</span>
            {decisionDetail(decision) && <span>{decision.detail}</span>}
          </div>
          {decision.attempts.length > 1 && (
            <div className="mw-decision-attempts">
              {decision.attempts.map((attempt, index) => (
                <span key={index} className={`mw-chip ${attempt.outcome === 'ok' ? 'is-success' : attempt.outcome === 'failed' ? 'is-warning' : ''}`} tabIndex={0} title={[attempt.member, attempt.error].filter(Boolean).join(' · ')}>
                  {attempt.member} · {ATTEMPT_OUTCOME_LABEL[attempt.outcome] ?? attempt.outcome}{attempt.status ? ` ${attempt.status}` : ''}
                </span>
              ))}
            </div>
          )}
          {decision.trace && decision.trace.length > 0 && (
            <DisclosureDetails
              className="mw-trace-toggle"
              summary={(open) => <><DisclosureChevron open={open} leading size={14} />{t('routing.decisions.why', { count: decision.trace?.length ?? 0 })}</>}
            >
              <DecisionTrace decision={decision} />
            </DisclosureDetails>
          )}
        </li>
      ))}
    </ul>
  );
}

interface Editing { group: RoutingGroup; isNew: boolean; error?: string }

export function RoutingPage({ onNotify, onConfirm }: PageProps) {
  const [groups, setGroups] = useState<RoutingGroup[] | null>(null);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [decisions, setDecisions] = useState<RouteDecision[]>([]);
  const [cooling, setCooling] = useState<CoolingMember[]>([]);
  const [loadError, setLoadError] = useState('');
  const { busy: busyAction, run } = useBusyAction<'save' | 'delete'>({ onError: (message) => onNotify('error', message) });
  const busy = busyAction !== null;
  const { busy: refreshing, run: runRefresh } = useBusyAction<'refresh'>();
  const [editing, setEditing] = useState<Editing | null>(null);
  const editingNow = useRef(editing);
  editingNow.current = editing;
  // Labels here read the current language directly; subscribing re-renders the page when it changes.
  const lang = useLang();

  const load = useCallback(async () => {
    try {
      const [nextGroups, nextProviders, nextDecisions, nextCooling] = await Promise.all([listRoutingGroups(), listProviders(), recentRouteDecisions(30), routingCooldowns()]);
      setGroups(nextGroups);
      setProviders(nextProviders);
      setDecisions(nextDecisions);
      setCooling(nextCooling);
      setLoadError('');
    } catch (error) {
      setLoadError(userFacingErrorText(error));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Members start and stop cooling without any page action, so keep polling
  // (faster while some are shown), but only while the window is visible.
  useVisiblePoll(() => {
    routingCooldowns().then(setCooling).catch(() => undefined);
  }, { intervalMs: cooling.length > 0 ? 10_000 : 30_000 });
  const health = useProviderHealth();
  const coolingByMember = useMemo(() => new Map(cooling.map((item) => [item.member, item])), [cooling]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `lang` re-derives the translated section labels
  const options = useMemo(() => modelOptions(providers, groups ?? []), [providers, groups, lang]);

  const save = (group: RoutingGroup, success: string) => run('save', async () => {
    setGroups(await upsertRoutingGroup(group));
    onNotify('success', success);
  });

  /** 抽屉里的保存：失败写在保存按钮旁、已填内容保留；中途关掉或换了一组就改用提示。 */
  const saveEditing = (group: RoutingGroup, isNew: boolean) => {
    const opened = editingNow.current?.group;
    const stillOpen = () => editingNow.current?.group === opened;
    setEditing((current) => current && { ...current, error: undefined });
    return run('save', async () => {
      try {
        setGroups(await upsertRoutingGroup(group));
      } catch (error) {
        if (!stillOpen()) throw error;
        setEditing((current) => current && { ...current, error: userFacingErrorText(error) });
        return;
      }
      onNotify('success', t(isNew ? 'routing.toast.created' : 'routing.toast.saved', { name: group.name }));
      if (stillOpen()) setEditing(null);
    });
  };

  const remove = async (group: RoutingGroup) => {
    const confirmed = await onConfirm({ title: t('routing.delete.title', { name: group.name }), description: t('routing.delete.description', { id: group.id }), confirmLabel: t('routing.delete.confirm'), tone: 'danger' });
    if (!confirmed) return;
    await run('delete', async () => {
      setGroups(await deleteRoutingGroup(group.id));
      onNotify('success', t('routing.toast.deleted', { name: group.name }));
    });
  };

  const createNew = () => setEditing({
    isNew: true,
    group: { id: slugId('group', groups?.map((item) => item.id) ?? []), name: '', strategy: 'failover', members: [], manualMember: null, rules: [], sessionTtlSecs: 3600, enabled: true },
  });

  return (
    <div className="mw-routing">
      <div className="mw-routing-main">
        <LiveRoutingCard />
        <div className="mw-toolbar">
          <span className="mw-caption">
            {groups && <>
              {t('routing.toolbar.count', { count: groups.length })}
              <InfoTip label={t('routing.toolbar.info')}>
                <span>{t('routing.toolbar.infoCatalog')}</span>
                <span>{t('routing.toolbar.infoFailover')}</span>
              </InfoTip>
            </>}
          </span>
          <button type="button" className="mw-btn is-primary" disabled={options.length === 0} title={options.length === 0 ? t('routing.toolbar.needProviders') : undefined} onClick={createNew}><Plus className="h-4 w-4" />{t('routing.toolbar.new')}</button>
        </div>
        <DisclosureNote className="mw-note is-danger" role="alert">{loadError && t('routing.loadError', { error: loadError })}</DisclosureNote>
        <Disclosure open={groups !== null && groups.length === 0} ready={groups !== null}>
          <EmptyState
            icon={Split}
            title={t('empty.routing.title')}
            description={t(options.length === 0 ? 'empty.routing.needProviders' : 'empty.routing.description')}
          >
            {options.length > 0 && <button type="button" className="mw-btn is-primary" onClick={createNew}><Plus className="h-4 w-4" />{t('empty.routing.action')}</button>}
          </EmptyState>
        </Disclosure>
        <DisclosureList items={groups ?? []} idOf={(group) => group.id} ready={groups !== null}>
          {(group) => (
            <GroupCard
              group={group}
              busy={busy}
              cooling={coolingByMember}
              health={health}
              onEdit={() => setEditing({ group, isNew: false })}
              onToggle={() => void save({ ...group, enabled: !group.enabled }, t(group.enabled ? 'routing.toast.disabled' : 'routing.toast.enabled', { name: group.name }))}
              onDelete={() => void remove(group)}
            />
          )}
        </DisclosureList>
      </div>
      <section className="mw-card mw-decisions" aria-label={t('routing.decisions.region')}>
        <div className="mw-panel-head"><h2>{t('routing.decisions.title')}</h2><button type="button" className="mw-btn is-ghost" aria-busy={refreshing !== null || undefined} onClick={() => void runRefresh('refresh', load)}><SpinIcon icon={RefreshCw} busy={refreshing !== null} className="h-3.5 w-3.5" />{t('routing.decisions.refresh')}</button></div>
        <Disclosure open={cooling.length > 0} ready={groups !== null}>
          <section className="mw-cooling" aria-label={t('routing.cooling.region')}>
            <h3>{t('routing.cooling.title')}</h3>
            <ul>
              {cooling.map((item) => (
                <li key={item.member}><span className="mw-mono-text">{item.member}</span><span className="mw-chip is-warning">{coolingLabel(item)}</span></li>
              ))}
            </ul>
            <small>{t('routing.cooling.hint')}</small>
          </section>
        </Disclosure>
        {groups && <DecisionList decisions={decisions} />}
      </section>
      {editing && (
        <Sheet title={editing.isNew ? t('routing.toolbar.new') : editing.group.name} subtitle={editing.isNew ? t('routing.sheet.newSubtitle') : `group/${editing.group.id}`} icon={<GroupIcon size={36} />} onClose={() => setEditing(null)}>
          <GroupEditor
            key={editing.group.id}
            initial={editing.group}
            isNew={editing.isNew}
            options={options}
            busy={busy}
            saveError={editing.error}
            onSave={(group) => void saveEditing(group, editing.isNew)}
          />
        </Sheet>
      )}
    </div>
  );
}
