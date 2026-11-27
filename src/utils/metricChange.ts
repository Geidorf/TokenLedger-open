// 同期变化的展示语义：把一项差值变成 KPI 文案（新增 / 持平 / 百分比 / 基线缺失）。
//
// 这段此前住在 `src/components/MetricsGrid.tsx` 里，却被三个模块使用：趋势卡、挂件的纯数据
// 模型（`components/widget/cardModel.ts`）与挂件卡片。一个纯数据模型去 import 一个 UI 面板
// 只为拿一条文案，是典型的「纯逻辑被组件拥有」。
//
// 依赖方向：`utils` 不得依赖 `components`（架构门禁会拦）。

import type { ComparisonDeltaMetric } from '../types';
import { t } from '../i18n';
/** KPI 卡上的同期变化：中性色、箭头加正负号，不用红绿表达好坏（T10.154 / T10.156 草案）。 */
export interface MetricChange {
  direction: 'up' | 'down' | 'flat' | null;
  /** 主文字：`+12%`、`新增`、`持平`、`基线缺失`。 */
  headline: string;
  /** 绝对变化：`+1.2M`、`−$3.20`；没有意义时为 null。 */
  absolute: string | null;
  /** 对比口径：`较上周同期` 等。 */
  period: string;
  /** 读屏与悬停用的完整句子。 */
  description: string;
}

/** 差值带符号，负号用 U+2212（T10.154 §4.1：差值带符号、不带 ≈）。 */
export function signed(value: number, format: (absolute: number) => string): string {
  return `${value > 0 ? '+' : '−'}${format(Math.abs(value))}`;
}

/** |百分比| ≥ 10 取整，否则保留 1 位小数；正负号总是显示。 */
export function formatChangePercent(percent: number): string {
  const magnitude = Math.abs(percent);
  const text = magnitude >= 10 ? String(Math.round(magnitude)) : magnitude.toFixed(1);
  return `${percent > 0 ? '+' : '−'}${text}%`;
}

/**
 * 把一项同期差值变成 KPI 文案。上期为 0 时只写“新增”或“持平”，从不给百分比
 * （既不写 0%，也不写 ∞）；变化小于 0.05% 时写“持平”。
 */
export function describeMetricChange(
  delta: Pick<ComparisonDeltaMetric, 'absolute' | 'percent' | 'direction'>,
  formatAbsolute: (absolute: number) => string,
  period: string,
  subject: string,
): MetricChange {
  // Runtime comparison fields can be unavailable even when the main total is
  // known. Never turn a missing/non-finite difference into a proven zero.
  if (!Number.isFinite(delta.absolute) || !['up', 'down', 'flat', 'new'].includes(delta.direction)) {
    return incomparableChange(period, subject, t('metrics.changeUnavailable'));
  }
  const absolute = delta.absolute;
  if (delta.direction === 'new') {
    const text = absolute > 0 ? signed(absolute, formatAbsolute) : null;
    return {
      direction: 'up',
      headline: t('metrics.new'),
      absolute: text,
      period,
      description: text ? t('metrics.newDescAmount', { subject, period, amount: text }) : t('metrics.newDesc', { subject, period }),
    };
  }
  const percent = typeof delta.percent === 'number' && Number.isFinite(delta.percent) ? delta.percent : null;
  if (delta.direction === 'flat' || absolute === 0 || (percent !== null && Math.abs(percent) < 0.05)) {
    return { direction: 'flat', headline: t('metrics.flat'), absolute: null, period, description: t('metrics.flatDesc', { subject, period }) };
  }
  const direction = absolute > 0 ? 'up' : 'down';
  const absoluteText = signed(absolute, formatAbsolute);
  if (percent === null) {
    return { direction, headline: absoluteText, absolute: null, period, description: t('metrics.absoluteDesc', { subject, period, amount: absoluteText }) };
  }
  const percentText = formatChangePercent(percent);
  return {
    direction,
    headline: percentText,
    absolute: absoluteText,
    period,
    description: t(direction === 'up' ? 'metrics.upDesc' : 'metrics.downDesc', { subject, period, pct: percentText.slice(1), amount: absoluteText }),
  };
}

export function incomparableChange(period: string, subject: string, reason: string): MetricChange {
  return { direction: null, headline: t('metrics.notComparable'), absolute: null, period, description: t('metrics.notComparableDesc', { subject, period, reason }) };
}

export function baselineMissing(period: string, subject: string): MetricChange {
  return {
    direction: null,
    headline: t('trend.baselineMissing'),
    absolute: null,
    period,
    description: t('metrics.baselineMissingDesc', { subject }),
  };
}
