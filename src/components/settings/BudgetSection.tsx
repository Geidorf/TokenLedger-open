import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Bell, Pencil, Plus, Smartphone, Trash2, Wallet } from 'lucide-react';
import {
  BUDGET_METRICS,
  BUDGET_METRIC_LABELS,
  BUDGET_PERIODS,
  BUDGET_PERIOD_LABELS,
  BUDGET_SCOPE_KINDS,
  BUDGET_SCOPE_LABELS,
  BUDGET_WARN_PERCENTS,
  EMPTY_BUDGET_CHOICES,
  MAX_BUDGET_RULES,
  newBudgetRuleId,
  OFF_PHONE_SYNC,
  withNewBudgetRule,
  type BudgetMetric,
  type BudgetPeriod,
  type BudgetRule,
  type BudgetScopeKind,
  type BudgetStatus,
} from '../../utils/contracts/budget';
import { useBudgetSettings, useBudgetStatus } from '../../hooks/useBudget';
import { toolDisplayName } from '../../utils/toolDisplayName';
import { budgetLimitText, budgetReading, budgetRuleTitle, phoneSyncHint } from '../../utils/budgetDisplay';
import { numberInputText, parseNumberInput } from '../../utils/parseNumberInput';
import {
  SettingsActionRow,
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
  useInlineDeleteConfirm,
} from './SettingsPrimitives';
import { AlertWebhookCard } from './AlertWebhookCard';
import '../../styles/budget.css';
import { localized, t, useLang } from '../../i18n';

interface Draft {
  id: string | null;
  period: BudgetPeriod;
  metric: BudgetMetric;
  scopeKind: BudgetScopeKind;
  scopeId: string;
  limit: string;
  warnPercent: number;
}

const EMPTY_DRAFT: Draft = {
  id: null,
  period: 'month',
  metric: 'cost',
  scopeKind: 'all',
  scopeId: '',
  limit: '',
  warnPercent: 80,
};

const LEVEL_LABELS = localized<BudgetStatus['level']>({
  ok: 'budget.level.ok',
  warn: 'budget.level.warn',
  over: 'budget.level.over',
  unavailable: 'budget.level.unavailable',
});

type LimitReading =
  | { kind: 'empty' | 'unreadable' | 'too-small' }
  /** `echo`：写法和读出来的数不是一眼就对得上，保存前要写给用户看。 */
  | { kind: 'ok'; limit: number; echo: boolean; ambiguous: boolean };

function readLimit(metric: BudgetMetric, raw: string): LimitReading {
  const text = raw.trim();
  if (!text) return { kind: 'empty' };
  const parsed = parseNumberInput(metric === 'cost' ? text.replace(/^[$\uFF04]/, '') : text);
  if (!parsed) return { kind: 'unreadable' };
  // Token 是整数，三位一组只可能是千位，不算歧义。
  const limit = metric === 'tokens' ? Math.round(parsed.value) : parsed.value;
  if (limit <= 0 || (metric === 'tokens' && parsed.value < 1)) return { kind: 'too-small' };
  const plain = metric === 'tokens' ? /^\d+$/ : /^\d+(\.\d{1,2})?$/;
  return { kind: 'ok', limit, echo: !plain.test(text), ambiguous: parsed.ambiguous && metric === 'cost' };
}

/**
 * 设置 › 预算提醒。预算按今日 / 本周（周一起）/ 本月的日历周期，只看已发生的用量，
 * 与看板同一份本机统计；接近（默认 80%）与超出各提醒一次，托盘提示同时显示。
 */
export function BudgetSection() {
  useLang();
  const { settings, loaded, saving, error, save } = useBudgetSettings();
  const { report, error: statusError, reload } = useBudgetStatus(settings);
  const phoneState = report?.phoneSync.state ?? 'off';
  // 打开同步后发布在后台进行，几秒后再读一次状态，不让说明停在「正在准备」。
  useEffect(() => {
    if (!settings.syncToPhone || phoneState !== 'off') return undefined;
    const timer = setTimeout(reload, 3000);
    return () => clearTimeout(timer);
  }, [settings.syncToPhone, phoneState, reload]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState('');
  /** 刚新增的预算会不会提醒：提醒是这次顺带打开的，或者一直关着，都在按钮旁说清。 */
  const [reminderNote, setReminderNote] = useState(false);
  const limitReading = readLimit(draft.metric, draft.limit);
  const limitEchoId = useId();
  const listId = useId();
  const fallbackFocusRef = useRef<HTMLSelectElement | null>(null);
  const ruleIds = useMemo(() => settings.rules.map((rule) => rule.id), [settings.rules]);
  const deleteConfirm = useInlineDeleteConfirm(ruleIds, fallbackFocusRef);
  const disabled = !loaded || saving;
  const choices = report?.choices ?? EMPTY_BUDGET_CHOICES;
  const statusById = useMemo(
    () => new Map((report?.statuses ?? []).map((status) => [status.ruleId, status])),
    [report],
  );
  const suggestions = draft.scopeKind === 'tool'
    ? choices.tools
    : draft.scopeKind === 'model'
      ? choices.models
      : draft.scopeKind === 'provider' ? choices.providers : [];
  const full = settings.rules.length >= MAX_BUDGET_RULES && draft.id === null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    deleteConfirm.dismiss();
    setReminderNote(false);
    if (limitReading.kind !== 'ok') {
      setFormError(limitReading.kind === 'unreadable'
        ? t('budget.form.unreadable')
        : draft.metric === 'tokens' ? t('budget.form.minTokens') : t('budget.form.positive'));
      return;
    }
    const { limit } = limitReading;
    const scopeId = draft.scopeKind === 'all' ? '' : draft.scopeId.trim();
    if (draft.scopeKind !== 'all' && !scopeId) {
      setFormError(t('budget.form.missingScope', { scope: BUDGET_SCOPE_LABELS[draft.scopeKind] }));
      return;
    }
    setFormError('');
    const rule: BudgetRule = {
      id: draft.id ?? newBudgetRuleId(),
      enabled: true,
      period: draft.period,
      metric: draft.metric,
      scopeKind: draft.scopeKind,
      scopeId,
      limit,
      warnPercent: draft.warnPercent,
    };
    const next = draft.id
      ? { ...settings, rules: settings.rules.map((item) => (item.id === draft.id ? { ...rule, enabled: item.enabled } : item)) }
      : withNewBudgetRule(settings, rule);
    if (!await save(next)) return;
    setDraft(EMPTY_DRAFT);
    setReminderNote(!draft.id && settings.notify !== true);
  };

  const edit = (rule: BudgetRule) => {
    setFormError('');
    setReminderNote(false);
    setDraft({
      id: rule.id,
      period: rule.period,
      metric: rule.metric,
      scopeKind: rule.scopeKind,
      scopeId: rule.scopeId,
      limit: numberInputText(rule.limit),
      warnPercent: rule.warnPercent,
    });
  };

  return (
    <SettingsSection id="budget" title={t('budget.title')}>
      <SettingsCard title={t('budget.notify.card')}>
        <SettingsGroup>
          <SettingsToggleRow
            label={t('budget.notify.label')}
            hint={settings.notify ? `${t('budget.notify.hint')}${t('budget.notify.permission')}` : t('budget.notify.hint')}
            icon={Bell}
            checked={settings.notify === true}
            disabled={disabled}
            busy={saving}
            onChange={(notify) => { deleteConfirm.dismiss(); void save({ ...settings, notify }); }}
          />
          <SettingsToggleRow
            label={t('budget.phone.label')}
            hint={phoneSyncHint(settings.syncToPhone, report?.phoneSync ?? OFF_PHONE_SYNC)}
            icon={Smartphone}
            checked={settings.syncToPhone}
            disabled={disabled}
            busy={saving}
            onChange={(syncToPhone) => { deleteConfirm.dismiss(); void save({ ...settings, syncToPhone }); }}
          />
          {error && <p className="settings-error" role="alert">{error}</p>}
        </SettingsGroup>
      </SettingsCard>

      <SettingsCard
        title={t('budget.list.title')}
        description={t('budget.list.description')}
      >
        <SettingsGroup>
          {settings.rules.length === 0 && (
            <SettingsRow label={t('budget.empty.label')} hint={t('budget.empty.hint')} icon={Wallet}>
              <span />
            </SettingsRow>
          )}
          {settings.rules.map((rule) => {
            const status = statusById.get(rule.id);
            const level = rule.enabled ? status?.level ?? 'ok' : 'ok';
            const percent = rule.enabled && status?.percent !== null && status?.percent !== undefined
              ? Math.min(100, Math.max(0, status.percent))
              : 0;
            const title = budgetRuleTitle(rule);
            return (
              <div key={rule.id} className="budget-rule" data-level={level} data-enabled={rule.enabled}>
                <SettingsRow label={title} hint={budgetReading(rule, status)} icon={Wallet}>
                  {rule.enabled && status && <strong className="budget-rule-level">{LEVEL_LABELS[status.level]}</strong>}
                  <div className="settings-inline-actions">
                    <button
                      ref={deleteConfirm.bindRowFocus(rule.id)}
                      type="button"
                      className="secondary-inline"
                      aria-pressed={rule.enabled}
                      disabled={disabled}
                      onClick={() => {
                        deleteConfirm.dismiss();
                        void save({
                          ...settings,
                          rules: settings.rules.map((item) => (item.id === rule.id ? { ...item, enabled: !item.enabled } : item)),
                        });
                      }}
                    >
                      {rule.enabled ? t('budget.disable') : t('budget.enable')}
                    </button>
                    <button type="button" className="secondary-inline" disabled={disabled} onClick={() => { deleteConfirm.dismiss(); edit(rule); }} aria-label={t('budget.editAria', { title })} title={t('budget.edit')}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    {deleteConfirm.confirmId === rule.id ? (
                      <span className="settings-inline-confirm" {...deleteConfirm.confirmGroupProps(rule.id)}>
                        <button
                          type="button"
                          className="danger-inline"
                          disabled={disabled}
                          aria-label={t('budget.deleteConfirmAria', { title })}
                          onClick={() => {
                            if (draft.id === rule.id) setDraft(EMPTY_DRAFT);
                            void deleteConfirm.confirm(rule.id, () => save({
                              ...settings,
                              rules: settings.rules.filter((item) => item.id !== rule.id),
                            }));
                          }}
                        >
                          {t('budget.deleteConfirm')}
                        </button>
                        <button
                          ref={deleteConfirm.cancelRef}
                          type="button"
                          className="ghost-inline"
                          disabled={disabled}
                          onClick={() => deleteConfirm.cancel(rule.id)}
                        >
                          {t('ui.cancel')}
                        </button>
                      </span>
                    ) : (
                      <button
                        ref={deleteConfirm.bindTrigger(rule.id)}
                        type="button"
                        className="secondary-inline"
                        disabled={disabled}
                        aria-label={t('budget.deleteAria', { title })}
                        title={t('budget.delete')}
                        onClick={() => deleteConfirm.request(rule.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </SettingsRow>
                <div
                  className="budget-meter"
                  role="meter"
                  aria-label={t('budget.meterAria', { title })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(percent)}
                >
                  <span style={{ transform: `scaleX(${percent / 100})` }} />
                </div>
              </div>
            );
          })}
          {statusError && settings.rules.length > 0 && <p className="settings-error" role="alert">{statusError}</p>}
        </SettingsGroup>
      </SettingsCard>

      <SettingsCard title={draft.id ? t('budget.form.editTitle') : t('budget.form.addTitle')}>
        <form onSubmit={(event) => void submit(event)}>
          <SettingsGroup>
            <SettingsRow label={t('budget.form.scopeLabel')} hint={t('budget.form.scopeHint')} icon={Plus} wideControl>
              <div className="budget-form-fields">
                <select
                  ref={fallbackFocusRef}
                  className="settings-select"
                  aria-label={t('budget.form.periodAria')}
                  value={draft.period}
                  onChange={(event) => setDraft({ ...draft, period: event.target.value as BudgetPeriod })}
                >
                  {BUDGET_PERIODS.map((period) => <option key={period} value={period}>{BUDGET_PERIOD_LABELS[period]}</option>)}
                </select>
                <select
                  className="settings-select"
                  aria-label={t('budget.form.scopeAria')}
                  value={draft.scopeKind}
                  onChange={(event) => setDraft({ ...draft, scopeKind: event.target.value as BudgetScopeKind, scopeId: '' })}
                >
                  {BUDGET_SCOPE_KINDS.map((kind) => <option key={kind} value={kind}>{BUDGET_SCOPE_LABELS[kind]}</option>)}
                </select>
                {draft.scopeKind !== 'all' && (
                  <>
                    <input
                      className="settings-input"
                      aria-label={t('budget.form.scopeIdAria', { scope: BUDGET_SCOPE_LABELS[draft.scopeKind] })}
                      placeholder={draft.scopeKind === 'tool' ? t('budget.form.toolPlaceholder') : draft.scopeKind === 'model' ? t('budget.form.modelPlaceholder') : t('budget.form.providerPlaceholder')}
                      value={draft.scopeId}
                      maxLength={128}
                      list={listId}
                      onChange={(event) => setDraft({ ...draft, scopeId: event.target.value })}
                    />
                    <datalist id={listId}>
                      {suggestions.map((value) => (
                        <option key={value} value={value}>
                          {draft.scopeKind === 'tool' ? toolDisplayName(value) : value}
                        </option>
                      ))}
                    </datalist>
                  </>
                )}
              </div>
            </SettingsRow>
            {draft.scopeKind === 'provider' && report && !choices.providersAvailable && (
              <p className="settings-action-hint" role="note">{t('budget.form.noGateway')}</p>
            )}
            <SettingsRow label={t('budget.form.limitLabel')} hint={t('budget.form.limitHint')} wideControl>
              <div className="budget-form-fields">
                <select
                  className="settings-select"
                  aria-label={t('budget.form.metricAria')}
                  value={draft.metric}
                  onChange={(event) => setDraft({ ...draft, metric: event.target.value as BudgetMetric })}
                >
                  {BUDGET_METRICS.map((metric) => <option key={metric} value={metric}>{BUDGET_METRIC_LABELS[metric]}</option>)}
                </select>
                <input
                  className="settings-input"
                  aria-label={t('budget.form.limitAria')}
                  inputMode="decimal"
                  placeholder={draft.metric === 'cost' ? t('budget.form.costPlaceholder') : t('budget.form.tokensPlaceholder')}
                  value={draft.limit}
                  aria-describedby={limitEchoId}
                  onChange={(event) => { setFormError(''); setDraft({ ...draft, limit: event.target.value }); }}
                />
                <select
                  className="settings-select"
                  aria-label={t('budget.form.warnAria')}
                  value={String(draft.warnPercent)}
                  onChange={(event) => setDraft({ ...draft, warnPercent: Number(event.target.value) })}
                >
                  {BUDGET_WARN_PERCENTS.map((value) => <option key={value} value={value}>{t('budget.form.warnOption', { percent: value })}</option>)}
                </select>
                <span id={limitEchoId} className="budget-limit-echo" role="status">
                  {limitReading.kind === 'ok' && limitReading.echo && t(limitReading.ambiguous ? 'budget.form.echoAmbiguous' : 'budget.form.echo', {
                    limit: budgetLimitText(draft.metric, limitReading.limit),
                    other: budgetLimitText(draft.metric, limitReading.limit / 1000),
                    write: numberInputText(limitReading.limit / 1000),
                  })}
                </span>
              </div>
            </SettingsRow>
            {formError && <p className="settings-error" role="alert">{formError}</p>}
            {reminderNote && (
              <p className="budget-reminder-note" role="status">
                <span>{settings.notify ? `${t('budget.form.reminderOn')}${t('budget.notify.permission')}` : t('budget.form.reminderOff')}</span>
                <button type="button" className="ghost-inline" disabled={disabled} onClick={() => void save({ ...settings, notify: !settings.notify })}>
                  {settings.notify ? t('budget.form.turnOff') : t('budget.form.turnOn')}
                </button>
              </p>
            )}
            <SettingsActionRow>
              <button
                type="submit"
                className="primary-inline"
                disabled={disabled || full}
                title={full ? t('budget.form.max', { count: MAX_BUDGET_RULES }) : undefined}
              >
                {draft.id ? t('budget.form.save') : t('budget.form.add')}
              </button>
              {draft.id && (
                <button type="button" className="secondary-inline" onClick={() => { setDraft(EMPTY_DRAFT); setFormError(''); }}>
                  {t('budget.form.cancel')}
                </button>
              )}
            </SettingsActionRow>
          </SettingsGroup>
        </form>
      </SettingsCard>

      <AlertWebhookCard />
    </SettingsSection>
  );
}
