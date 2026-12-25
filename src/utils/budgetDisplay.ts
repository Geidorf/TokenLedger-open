// 预算的展示语义：范围名、规则标题、读数文案，以及「同步到手机」开关下面的说明。
//
// 这四条纯函数此前住在 `src/components/settings/BudgetSection.tsx`（设置页的预算编辑表单）里，
// 却被概览页的预算卡（`dashboard/BudgetOverviewCard.tsx`）与周期总结（`report/PeriodReportView.tsx`）
// 跨组件 import ——同一个预算在两个页面里必须说同一句话，而「同一句话」的实现在一个表单组件里。
// 归到 `utils/` 之后：组件只负责编辑与渲染，读数文案可单独测。
//
// 依赖方向：`utils` 不得依赖 `components`（架构门禁会拦）。

import type { BudgetMetric, BudgetRule, BudgetSettings, BudgetStatus, BudgetStatusReport, PhoneSyncStatus } from './contracts/budget';
import { BUDGET_METRIC_LABELS, BUDGET_PERIOD_LABELS, BUDGET_SCOPE_LABELS } from './contracts/budget';
import { formatEstimatedUsd, formatTokens, localeForLang } from './format';
import { toolDisplayName } from './toolDisplayName';
import { getLang, t } from '../i18n';

export function budgetScopeName(rule: Pick<BudgetRule, 'scopeKind' | 'scopeId'>): string {
  if (rule.scopeKind === 'all') return BUDGET_SCOPE_LABELS.all;
  const name = rule.scopeKind === 'tool' ? toolDisplayName(rule.scopeId) : rule.scopeId;
  return `${BUDGET_SCOPE_LABELS[rule.scopeKind]} · ${name}`;
}

/** 「同步到手机」开关下面的说明：开着时说清现在有没有送到云端。 */
export function phoneSyncHint(enabled: boolean, status: PhoneSyncStatus): string {
  const base = t('budget.phone.base');
  if (!enabled) return base;
  switch (status.state) {
    case 'ok':
      return status.lastPublishedAt
        ? t('budget.phone.okAt', { time: new Date(status.lastPublishedAt).toLocaleTimeString(localeForLang(getLang()), { hour: '2-digit', minute: '2-digit' }) })
        : t('budget.phone.ok');
    case 'signed-out':
      return t('budget.phone.signedOut');
    case 'not-deployed':
      return t('budget.phone.notDeployed');
    case 'error':
      return t('budget.phone.error', { error: status.error ?? t('budget.phone.errorUnknown') });
    default:
      return t('budget.phone.pending');
  }
}

export function budgetRuleTitle(rule: BudgetRule): string {
  return `${BUDGET_PERIOD_LABELS[rule.period]} · ${budgetScopeName(rule)} · ${BUDGET_METRIC_LABELS[rule.metric]}`;
}

function formatAmount(metric: BudgetMetric, value: number | null): string {
  return metric === 'cost' ? formatEstimatedUsd(value) : formatTokens(value);
}

/** 上限的确切写法：金额固定两位小数，点和逗号哪个是千位一眼能看出来。 */
export function budgetLimitText(metric: BudgetMetric, limit: number): string {
  return metric === 'cost'
    ? `$${limit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`
    : `${limit.toLocaleString('en-US')} Token`;
}

export interface BudgetAlert {
  rule: BudgetRule;
  status: BudgetStatus & { level: 'warn' | 'over'; used: number; percent: number };
}

/** 接近或超出的预算，与系统通知同一顺序：先超出，再按已用比例从高到低。读数与当前规则对不上的不算。 */
export function budgetAlerts(settings: BudgetSettings, report: BudgetStatusReport | null): BudgetAlert[] {
  const statusById = new Map((report?.statuses ?? []).map((status) => [status.ruleId, status]));
  return settings.rules.flatMap((rule): BudgetAlert[] => {
    const status = rule.enabled ? statusById.get(rule.id) : undefined;
    if (!status || status.limit !== rule.limit || status.used === null || status.percent === null) return [];
    if (status.level !== 'warn' && status.level !== 'over') return [];
    return [{ rule, status: { ...status, level: status.level, used: status.used, percent: status.percent } }];
  }).sort((a, b) => Number(b.status.level === 'over') - Number(a.status.level === 'over') || b.status.percent - a.status.percent);
}

/** 读数文案：已用 / 上限 · 百分比；读不到时说明原因，不当成 0。 */
export function budgetReading(rule: BudgetRule, status: BudgetStatus | undefined, uncappedPercent = false): string {
  if (!rule.enabled) return t('budget.reading.disabled', { limit: formatAmount(rule.metric, rule.limit) });
  if (!status) return t('budget.reading.loading', { limit: formatAmount(rule.metric, rule.limit) });
  if (status.level === 'unavailable' || status.used === null) {
    const reason = rule.scopeKind === 'provider'
      ? t('budget.reason.provider')
      : rule.metric === 'cost' ? t('budget.reason.unpriced') : t('budget.reason.unreadable');
    return t('budget.reading.unavailable', { limit: formatAmount(rule.metric, rule.limit), reason });
  }
  const percent = Math.floor(status.percent ?? 0);
  const shown = percent > 999 && !uncappedPercent ? '>999%' : `${percent}%`;
  return t('budget.reading.used', { used: formatAmount(rule.metric, status.used), limit: formatAmount(rule.metric, rule.limit), percent: shown });
}
