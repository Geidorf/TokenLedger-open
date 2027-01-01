import { isModelTab, type Tab } from '../types';
import { t } from '../i18n';

/**
 * 「用量」子页的身份与去向唯一表。
 *
 * 顺序即侧栏二级入口与页内顺序；`USAGE_SUB_TABS` 是子页 → Tab 的正向映射，
 * `usageSubForTab` 是同一个表的反查。两处都从这一张表派生，避免左右各写一份而漂移。
 * 概览 / 请求 / 会话、额度单列一页：原「记录」与一级入口「活动明细」合并为「请求」，
 * 原「行为分析」改名「会话」（U-100）。
 */
export type UsageSub = 'overview' | 'requests' | 'sessions' | 'allowances' | 'reports';

/** 用量页子页与侧栏二级入口共用的 子页 → Tab 映射。 */
export const USAGE_SUB_TABS: Record<UsageSub, Tab> = {
  overview: 'dashboard',
  requests: 'logs',
  sessions: 'behavior',
  allowances: 'allowances',
  reports: 'reports',
};

/** 用量子页清单：侧栏二级入口与标题共用，标签按界面语言惰性取值。 */
const USAGE_SUB_OPTIONS: { id: UsageSub; label: string }[] = [
  { id: 'overview', get label() { return t('usage.sub.overview'); } },
  { id: 'requests', get label() { return t('usage.sub.requests'); } },
  { id: 'sessions', get label() { return t('usage.sub.sessions'); } },
  { id: 'allowances', get label() { return t('usage.sub.allowances'); } },
  { id: 'reports', get label() { return t('usage.sub.reports'); } },
];

const USAGE_SUB_BY_TAB = new Map<Tab, UsageSub>(
  (Object.keys(USAGE_SUB_TABS) as UsageSub[]).map((sub) => [USAGE_SUB_TABS[sub], sub]),
);

/**
 * 侧栏的一级入口：概览、额度各是一页；账目含明细、会话、报告；接入含 Agent、供应商、网关、路由；设置单列在底部。
 * 组内的页由页头的分段切换。侧栏、页头与「搜索或跳转」都从这里取，不各写一份。
 */
export type NavGroup = 'overview' | 'allowances' | 'ledger' | 'access' | 'settings';

export interface NavPage { tab: Tab; readonly label: string }

export const LEDGER_PAGES: NavPage[] = [
  { tab: 'logs', get label() { return t('usage.sub.requests'); } },
  { tab: 'behavior', get label() { return t('usage.sub.sessions'); } },
  { tab: 'reports', get label() { return t('usage.sub.reports'); } },
];

export const ACCESS_PAGES: NavPage[] = [
  { tab: 'agents', get label() { return t('shell.nav.agents'); } },
  { tab: 'providers', get label() { return t('shell.nav.providers'); } },
  { tab: 'gateway', get label() { return t('shell.nav.gateway'); } },
  { tab: 'routing', get label() { return t('shell.nav.routing'); } },
];

export function navGroupForTab(tab: Tab): NavGroup {
  if (tab === 'dashboard') return 'overview';
  if (tab === 'allowances' || tab === 'settings') return tab;
  return isModelTab(tab) ? 'access' : 'ledger';
}

/** 用量 Tab → 子页；非用量页返回 null。 */
export function usageSubForTab(tab: Tab): UsageSub | null {
  return USAGE_SUB_BY_TAB.get(tab) ?? null;
}

/** 子页的可读名称；未知子页原样返回 id。 */
export function usageSubLabel(sub: UsageSub): string {
  return USAGE_SUB_OPTIONS.find((option) => option.id === sub)?.label ?? sub;
}

/**
 * 「用量」子页可直达的 hash 锚点。合并前的地址必须继续可用：
 * `#behavior`、`#dashboard`（U-100），以及「记录」「活动明细」合并进「请求」前的 `#records`、`#logs`。
 */
const USAGE_HASH_TABS: Record<string, Tab> = {
  dashboard: 'dashboard',
  overview: 'dashboard',
  usage: 'dashboard',
  requests: 'logs',
  'usage-requests': 'logs',
  records: 'logs',
  'usage-records': 'logs',
  logs: 'logs',
  details: 'logs',
  behavior: 'behavior',
  'behavior-analysis': 'behavior',
  sessions: 'behavior',
  'usage-sessions': 'behavior',
  allowances: 'allowances',
  'usage-allowances': 'allowances',
  quota: 'allowances',
  quotas: 'allowances',
  reports: 'reports',
  report: 'reports',
  'usage-reports': 'reports',
  weekly: 'reports',
  monthly: 'reports',
};

export function usageTabFromHash(hash: string | null | undefined): Tab | null {
  const key = (hash ?? '').replace(/^#/, '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(USAGE_HASH_TABS, key) ? USAGE_HASH_TABS[key] : null;
}
