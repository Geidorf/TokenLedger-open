// 预算与超支提醒的数据契约（对应 `src-tauri/src/budget.rs`）。
//
// 这里只放**非 React** 的事实：取值枚举、Wire 类型、默认值、界面文案键与解析函数。
// React 状态（读设置、读状态、防抖刷新）留在 `src/hooks/useBudget.ts`。
//
// 拆开的理由不是「文件太长」，而是依赖方向：`src/utils/periodReport.ts`、周期总结导出
// 与设置页都需要同一份预算规则语义，但它们不是 React 组件；契约放在 hook 里会让纯函数
// 模块反向依赖 React 侧文件（架构门禁 `scripts/check-architecture.mjs` 会拦住）。

import { localized } from '../../i18n';
import { finiteNumber } from './numeric';

export const BUDGET_PERIODS = ['day', 'week', 'month'] as const;
export const BUDGET_METRICS = ['cost', 'tokens'] as const;
export const BUDGET_SCOPE_KINDS = ['all', 'tool', 'model', 'provider'] as const;
export const BUDGET_WARN_PERCENTS = [50, 70, 80, 90] as const;
/** 契约上限，与 `budget.rs` 的 `MAX_BUDGET_RULES` 一致。 */
export const MAX_BUDGET_RULES = 32;

export type BudgetPeriod = (typeof BUDGET_PERIODS)[number];
export type BudgetMetric = (typeof BUDGET_METRICS)[number];
export type BudgetScopeKind = (typeof BUDGET_SCOPE_KINDS)[number];
export type BudgetLevel = 'ok' | 'warn' | 'over' | 'unavailable';

export interface BudgetRule {
  id: string;
  enabled: boolean;
  period: BudgetPeriod;
  metric: BudgetMetric;
  scopeKind: BudgetScopeKind;
  scopeId: string;
  limit: number;
  warnPercent: number;
  /** 只对账号预算有效：超出后路由组把它排到最后。 */
  routeAround?: boolean;
}

export interface BudgetSettings {
  /** null = 用户还没选过；存着的 false 一律当作用户自己关的。 */
  notify: boolean | null;
  syncToPhone: boolean;
  rules: BudgetRule[];
}

export interface BudgetStatus {
  ruleId: string;
  periodStart: string;
  used: number | null;
  limit: number;
  percent: number | null;
  level: BudgetLevel;
}

export interface BudgetChoices {
  tools: string[];
  models: string[];
  providers: string[];
  providersAvailable: boolean;
}

export type PhoneSyncState = 'off' | 'signed-out' | 'ok' | 'not-deployed' | 'error';

export interface PhoneSyncStatus {
  state: PhoneSyncState;
  lastPublishedAt: string | null;
  error: string | null;
}

export interface BudgetStatusReport {
  generatedAt: string;
  statuses: BudgetStatus[];
  choices: BudgetChoices;
  phoneSync: PhoneSyncStatus;
}

export const DEFAULT_BUDGET_SETTINGS: BudgetSettings = { notify: null, syncToPhone: false, rules: [] };
export const OFF_PHONE_SYNC: PhoneSyncStatus = { state: 'off', lastPublishedAt: null, error: null };
export const EMPTY_BUDGET_CHOICES: BudgetChoices = { tools: [], models: [], providers: [], providersAvailable: false };

export const BUDGET_PERIOD_LABELS = localized<BudgetPeriod>({ day: 'budget.period.day', week: 'budget.period.week', month: 'budget.period.month' });
export const BUDGET_METRIC_LABELS = localized<BudgetMetric>({ cost: 'budget.metric.cost', tokens: 'budget.metric.tokens' });
export const BUDGET_SCOPE_LABELS = localized<BudgetScopeKind>({
  all: 'budget.scope.all',
  tool: 'budget.scope.tool',
  model: 'budget.scope.model',
  provider: 'budget.scope.provider',
});

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null =>
  typeof value === 'string' && (values as readonly string[]).includes(value) ? (value as T) : null;


function parseRule(value: unknown): BudgetRule | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const period = oneOf(BUDGET_PERIODS, record.period);
  const metric = oneOf(BUDGET_METRICS, record.metric);
  const scopeKind = oneOf(BUDGET_SCOPE_KINDS, record.scopeKind);
  const limit = finiteNumber(record.limit);
  if (typeof record.id !== 'string' || !record.id || !period || !metric || !scopeKind || limit === null || limit <= 0) {
    return null;
  }
  return {
    id: record.id,
    enabled: record.enabled !== false,
    period,
    metric,
    scopeKind,
    scopeId: typeof record.scopeId === 'string' ? record.scopeId : '',
    limit,
    warnPercent: finiteNumber(record.warnPercent) ?? 80,
    ...(scopeKind === 'provider' && record.routeAround === true ? { routeAround: true } : {}),
  };
}

export function parseBudgetSettings(value: unknown): BudgetSettings {
  if (!value || typeof value !== 'object') return DEFAULT_BUDGET_SETTINGS;
  const record = value as { notify?: unknown; syncToPhone?: unknown; rules?: unknown };
  const rules = Array.isArray(record.rules)
    ? record.rules.map(parseRule).filter((rule): rule is BudgetRule => rule !== null)
    : [];
  return { notify: typeof record.notify === 'boolean' ? record.notify : null, syncToPhone: record.syncToPhone === true, rules };
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

export function parseBudgetStatusReport(value: unknown): BudgetStatusReport | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { generatedAt?: unknown; statuses?: unknown; choices?: unknown; phoneSync?: unknown };
  if (!Array.isArray(record.statuses)) return null;
  const statuses = record.statuses.flatMap((item): BudgetStatus[] => {
    if (!item || typeof item !== 'object') return [];
    const status = item as Record<string, unknown>;
    const level = oneOf(['ok', 'warn', 'over', 'unavailable'] as const, status.level);
    const limit = finiteNumber(status.limit);
    if (typeof status.ruleId !== 'string' || !level || limit === null) return [];
    return [{
      ruleId: status.ruleId,
      periodStart: typeof status.periodStart === 'string' ? status.periodStart : '',
      used: finiteNumber(status.used),
      limit,
      percent: finiteNumber(status.percent),
      level,
    }];
  });
  const choices = (record.choices && typeof record.choices === 'object' ? record.choices : {}) as Record<string, unknown>;
  const phone = (record.phoneSync && typeof record.phoneSync === 'object' ? record.phoneSync : {}) as Record<string, unknown>;
  return {
    generatedAt: typeof record.generatedAt === 'string' ? record.generatedAt : '',
    statuses,
    choices: {
      tools: stringList(choices.tools),
      models: stringList(choices.models),
      providers: stringList(choices.providers),
      providersAvailable: choices.providersAvailable === true,
    },
    phoneSync: {
      state: oneOf(['off', 'signed-out', 'ok', 'not-deployed', 'error'] as const, phone.state) ?? 'off',
      lastPublishedAt: typeof phone.lastPublishedAt === 'string' ? phone.lastPublishedAt : null,
      error: typeof phone.error === 'string' ? phone.error : null,
    },
  };
}

/** 新增一条预算。新建预算就是想被提醒：还没选过时提醒随之打开，用户关过的不动。 */
export function withNewBudgetRule(settings: BudgetSettings, rule: BudgetRule): BudgetSettings {
  return { ...settings, notify: settings.notify ?? true, rules: [...settings.rules, rule] };
}

/** 规则 id 只在本机区分规则，不进云端；字母数字即可。 */
export function newBudgetRuleId(now: number = Date.now(), random: number = Math.random()): string {
  return `b${now.toString(36)}${Math.floor(random * 1e6).toString(36)}`;
}
