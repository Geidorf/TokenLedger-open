import { useCallback, useEffect, useState } from 'react';
import type { CustomDateRange, DataScope, DayDrillCopy, DetailFilters, RangeKey, Tab } from '../types';
import { isoCalendarDayValue, sameCustomRange } from '../utils/frontendContracts';
import { rangeControlLabel } from '../utils/rangeDisplay';
import { EMPTY_DETAIL_FILTERS } from './useUsageDetails';
import { localized, t } from '../i18n';
import { focusWhenMounted } from '../utils/focusWhenMounted';

/**
 * 总览的“查看当日明细”（审计 P0-1）。明细搜索只匹配工具、模型、设备与会话
 * （dashboard-stats-v2 §4.1），把日期塞进搜索永远是 0 条。正确做法与行为页一致：
 * 切到该日的单日自定义范围并清空筛选；同时记住原范围、筛选与来源页，明细页
 * 据此给出“返回”，恢复后回到来源页。用户自己改了范围或筛选，记忆立即作废。
 */

export interface DayDrillOrigin {
  /** 下钻时的数据作用域；返回或退出时据此决定设备筛选能否恢复。 */
  scope: DataScope;
  tab: Tab;
  range: RangeKey;
  customRange: CustomDateRange | null;
  filters: DetailFilters;
}

export type DayDrillEntity = Pick<DetailFilters, 'tools' | 'models' | 'providers'>;

export interface DayDrill {
  /** 被复盘的本地日期 `YYYY-MM-DD`。 */
  date: string;
  /** 下钻设下的实际范围。同一日期可以按起始时刻分天，也可以是日历日，两者不是同一次复盘。 */
  bounds: CustomDateRange;
  origin: DayDrillOrigin;
  /** 从只看某个 Agent / 模型 / 账号的热力图点进来时带上的筛选；只要筛选还是它，复盘就仍有效。 */
  entity?: DayDrillEntity;
}

/**
 * 行为页点开某天要查的范围。图上的一天按起始时刻分，明细取同一个「一天」；当前范围
 * 本来就只有这一天时，图上是什么记录就查什么记录，沿用原范围。
 */
export function behaviorDayRange(
  date: string,
  range: RangeKey,
  customRange: CustomDateRange | null,
  dayStartHour: number,
): CustomDateRange {
  if (range === 'custom' && customRange?.start === date && customRange.end === date) return customRange;
  return dayStartHour > 0 ? { start: date, end: date, byDayStart: true } : { start: date, end: date };
}

const sameValues = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/** 当前查询是否仍是这次下钻设下的单日范围与空筛选；任何偏离都视为用户改了条件。 */
export function isDayDrillQuery(
  drill: DayDrill,
  range: RangeKey,
  customRange: CustomDateRange | null,
  filters: DetailFilters,
): boolean {
  return range === 'custom'
    && sameCustomRange(customRange, drill.bounds)
    && sameValues(filters.tools, drill.entity?.tools ?? [])
    && sameValues(filters.models, drill.entity?.models ?? [])
    && sameValues(filters.providers ?? [], drill.entity?.providers ?? [])
    && filters.machines.length === 0
    && filters.search === '';
}

// 页面名来自 `usage.sub.*` 与 `shell.nav.*`，范围名用范围控件的写法。「返回」按钮说出的名字
// 必须和用户刚离开的那个页面一模一样。
const ORIGIN_TAB_LABELS: Record<Tab, string> = localized({
  dashboard: 'usage.sub.overview',
  behavior: 'usage.sub.sessions',
  logs: 'usage.sub.requests',
  allowances: 'usage.sub.allowances',
  reports: 'usage.sub.reports',
  settings: 'shell.settings',
  agents: 'shell.nav.agents',
  providers: 'shell.nav.providers',
  gateway: 'shell.nav.gateway',
  gatewaylog: 'workspace.gatewaylog.title',
  routing: 'shell.nav.routing',
});

function drillDayLabel(date: string, now: Date): string {
  const [year, month, day] = date.split('-').map(Number);
  return year === now.getFullYear()
    ? t('dayDrill.date.monthDay', { month, day })
    : t('dayDrill.date.yearMonthDay', { year, month, day });
}

export function dayDrillCopy(drill: DayDrill, now: Date = new Date()): DayDrillCopy {
  const rangeLabel = rangeControlLabel(drill.origin.range, drill.origin.customRange, t('dayDrill.originalRange'));
  const origin = ORIGIN_TAB_LABELS[drill.origin.tab];
  return {
    day: drillDayLabel(drill.date, now),
    origin,
    returnLabel: t('dayDrill.returnLabel', { range: rangeLabel }),
    returnAriaLabel: t('dayDrill.returnAria', { range: rangeLabel, origin }),
  };
}

/**
 * 返回或退出时恢复的筛选。设备筛选只在各自作用域里有意义：切换作用域时
 * useStats 会清空它，这里不把来源作用域的设备带过去（评审 P2-1）。
 */
export function originFiltersFor(origin: DayDrillOrigin, scope: DataScope): DetailFilters {
  return origin.scope === scope ? origin.filters : { ...origin.filters, machines: [] };
}

export interface UseDayDrillProps {
  scope: DataScope;
  activeTab: Tab;
  range: RangeKey;
  customRange: CustomDateRange | null;
  filters: DetailFilters;
  changeRange: (range: RangeKey, bounds?: CustomDateRange | null) => void;
  setFilters: (filters: DetailFilters) => void;
  changeTab: (tab: Tab, reset?: boolean) => void;
}

export function useDayDrill({
  scope,
  activeTab,
  range,
  customRange,
  filters,
  changeRange,
  setFilters,
  changeTab,
}: UseDayDrillProps) {
  const [drill, setDrill] = useState<DayDrill | null>(null);
  const matching = drill && isDayDrillQuery(drill, range, customRange, filters) ? drill : null;
  const active = matching;

  useEffect(() => {
    // The user changed the range or a filter: the remembered origin is stale.
    // Drop it for good, so undoing the change by hand does not resurrect it.
    if (drill && !matching) setDrill(null);
  }, [drill, matching]);

  /** `byDayStart`：这个日期是按每天的起始时刻分出来的，明细取同一个「一天」。`entity`：从只看某个 Agent、模型或账号的热力图点进来时，明细同时按它筛选，结果与格子一致。 */
  const drillIntoDay = useCallback((date: string, entity?: DayDrillEntity, byDayStart = false) => {
    if (isoCalendarDayValue(date) === null) return false;
    // A second drill keeps the first origin, so "back" still leads home.
    const origin = active?.origin ?? { scope, tab: activeTab, range, customRange, filters };
    const bounds: CustomDateRange = byDayStart ? { start: date, end: date, byDayStart: true } : { start: date, end: date };
    setDrill(entity ? { date, bounds, origin, entity } : { date, bounds, origin });
    changeRange('custom', bounds);
    setFilters(entity
      ? { ...EMPTY_DETAIL_FILTERS, tools: entity.tools, models: entity.models, ...(entity.providers?.length ? { providers: entity.providers } : {}) }
      : EMPTY_DETAIL_FILTERS);
    changeTab('logs', true);
    focusWhenMounted('details-page-title');
    return true;
  }, [active, activeTab, changeRange, changeTab, customRange, filters, range, scope, setFilters]);

  const returnFromDayDrill = useCallback(() => {
    if (!active) return;
    const { origin } = active;
    setDrill(null);
    changeRange(origin.range, origin.customRange);
    setFilters(originFiltersFor(origin, scope));
    changeTab(origin.tab);
    // The return button unmounts with the details page; keep keyboard focus
    // in the content region instead of letting it fall back to BODY.
    focusWhenMounted('main-content');
  }, [active, changeRange, changeTab, scope, setFilters]);

  return {
    dayDrill: active,
    drillIntoDay,
    returnFromDayDrill,
  };
}
