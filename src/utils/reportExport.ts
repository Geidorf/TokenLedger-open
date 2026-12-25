import { isCloudComparisonBaselineUnverified } from './comparisonBaseline';
import type { ComparisonDeltaMetric, CustomDateRange, DataScope, ModelStat, RangeKey, StatsData, ToolStat, UsageComparison } from '../types';
import { effectiveTokenTotal, summaryEffectiveTokens } from '../types';
import { formatCacheReuse, formatEstimatedUsd, formatNum, formatTokens, isKnownCost, localeForLang } from './format';
import { estimatedCostNote } from './costCopy';
import { buildRhythm, deriveInsightTimeContext, detectSpikes } from './insightRules';
import { escapeHtml } from './frontendContracts';
import { formatCacheNetSavedUsd, provenCacheReuse, resolveCacheBreakdown } from './cacheDisplay';
import { modelCostDistribution, splitModelCacheRead } from './modelDistribution';
import { rangeDisplayName } from './rangeDisplay';
import { buildShareSummary, type ShareLayoutKey } from './shareSummary';
import { DIGEST_THEMES } from './reportTheme';
import { rankBar, reportDocumentOpen } from './reportHtml';
import { parseCacheSavings } from './contracts/statsQuery';
import { getLang, t, type Lang, type MessageKey } from '../i18n';

export interface VisualDigestOptions {
  stats: StatsData;
  /** Companion visual direction selected in the share modal. */
  layout?: ShareLayoutKey;
  range: RangeKey;
  /** range === 'custom' 时的日期闭区间，用于标题与文件名。 */
  customRange?: CustomDateRange | null;
  scope: DataScope;
  appVersion: string;
  generatedAt?: string;
  /** 与分享弹窗“隐藏金额”开关一致（T10.163）：为 true 时，简报中所有金额、金额占比与金额同期变化一律显示“已隐藏”或整行省略，Token 与记录数不受影响。 */
  hideCosts?: boolean;
  /** 简报的语言；缺省跟随界面。 */
  lang?: Lang;
}

type Say = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * `StatsData.tools/models` 在运行时是 `Record<string, T>`（契约 v1/v2），而旧调用方
 * 与测试 fixture 直接传数组。只认数组会让真实 App 的两张表永远为空，因此两种形态
 * 都在此归一，并按有效 Token 降序保证排行语义。
 */
function normalizeStatList<T extends { name: string; input?: number; output?: number }>(value: unknown): T[] {
  const items = Array.isArray(value)
    ? (value as T[])
    : value && typeof value === 'object'
      ? Object.values(value as Record<string, T>)
      : [];
  return [...items].sort((a, b) => effectiveTokenTotal(b.input, b.output) - effectiveTokenTotal(a.input, a.output));
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}


/**
 * 同期变化文案：只在有可信百分比或 new/flat 语义时给出结论，其余一律返回
 * null 由调用方省略整行，不伪造 0%（与 `MetricsGrid.describeMetricChange` 同一约定——
 * 挂件卡片的 `cardModel.describeWidgetChange` 也调用它；`WidgetView.describeDelta`
 * 已随 T10.192 删除。简报是离线自包含文件，不跨文件复用组件内的实现）。
 *
 * 纵深防御（复核修复 P3-3）：导出是离线文件，不能假定 delta 一定经过 React
 * 边界校验——非有限 percent 一律省略而不是输出「+Infinity%」「−NaN%」；
 * direction 不是已知的四个字面量之一时视为不可得，不能被最后一行的三元表达式
 * 悄悄归类成「下降」。
 */
function describePeriodDelta(delta: ComparisonDeltaMetric | null | undefined, baselineUnverified: boolean, say: Say): string | null {
  if (!delta) return null;
  if (baselineUnverified) return say('periodReport.delta.baselineMissing');
  if (!Number.isFinite(delta.absolute)) return null;
  if (delta.direction === 'new') return say('reportExport.delta.new');
  if (delta.direction === 'flat') return say('periodReport.delta.flat');
  if (delta.direction !== 'up' && delta.direction !== 'down') return null;
  if (!Number.isFinite(delta.percent)) return null;
  const sign = delta.direction === 'up' ? '+' : '−';
  return `${sign}${Math.abs(delta.percent as number).toFixed(1)}%`;
}

/**
 * 自定义区间的日期优先取调用方传入的 customRange；分享弹窗入口迁移后一度丢失
 * 这个字段（回归，复核修复 P1-3：旧的设置页入口会传 customRange，新入口起初
 * 没有），因此在 customRange 缺失、range 又确实是 custom 时，回退到统计结果
 * 自带的查询回显 stats.meta.query.start/end——契约保证 range='custom' 时这两个
 * 字段一定回显（types.ts StatsQueryContext）。两者都没有时才真正显示通用的
 * 「自定义区间」占位标签，不假造日期。标题与下载文件名共用这一份解析，不会
 * 出现标题写了日期、文件名却没写的分叉。
 */
export function resolveEffectiveCustomRange(options: VisualDigestOptions): CustomDateRange | null {
  if (options.customRange) return options.customRange;
  if (options.range !== 'custom') return null;
  const query = options.stats.meta?.query;
  if (query?.start && query?.end) return { start: query.start, end: query.end };
  return null;
}

/**
 * 导出是离线文件，不能依赖调用点一定经过 React 边界校验。
 * 核心统计缺失时宁可拒绝生成，也不能把未知值写成 0。
 */
function assertExportableSummary(stats: StatsData): void {
  const summary = stats.summary;
  const required = ['inputTokens', 'outputTokens', 'cachedTokens', 'totalCost', 'totalRequests', 'avgTokensPerReq'] as const;
  for (const key of required) {
    if (!isNonNegativeFinite(summary?.[key])) {
      throw new Error(t('reportExport.error.missingField', { field: `summary.${key}` }));
    }
  }
  if (!Number.isFinite(effectiveTokenTotal(summary.inputTokens, summary.outputTokens) + summary.cachedTokens)) {
    throw new Error(t('reportExport.error.tokenRange'));
  }
}

export function generateVisualDigestHtml(options: VisualDigestOptions): string {
  const { stats, range, scope, appVersion, hideCosts = false, lang = getLang() } = options;
  const say: Say = (key, vars) => t(key, vars, lang);
  const hiddenCosts = say('periodReport.export.costsHidden');
  const unavailable = say('periodReport.unavailable');
  const hidden = say('periodReport.hidden');
  const costNote = estimatedCostNote(lang);
  assertExportableSummary(stats);
  const nowStr = options.generatedAt || new Date().toLocaleString(localeForLang(lang));
  const effectiveCustomRange = resolveEffectiveCustomRange(options);
  const rangeName = rangeDisplayName(range, effectiveCustomRange, lang);
  const scopeName = say(scope === 'cloud' ? 'periodReport.scope.cloud' : 'periodReport.scope.local');
  const layout = options.layout && Object.prototype.hasOwnProperty.call(DIGEST_THEMES, options.layout) ? options.layout : 'scorecard';
  const theme = DIGEST_THEMES[layout];
  const share = buildShareSummary({ stats, range, scope, hideCosts, lang });
  const period = effectiveCustomRange ? say('reportExport.dateSpan', { start: effectiveCustomRange.start, end: effectiveCustomRange.end }) : share.periodLabel;
  const sourceTime = stats.meta?.generatedAt || say('reportExport.notProvided');
  const sourceZone = stats.meta?.timezone || stats.comparison?.window.timezone || say('reportExport.notProvided');

  const summary = stats.summary;
  const effective = summaryEffectiveTokens(summary);
  const total = effective + (summary.cachedTokens || 0);
  const cacheBreakdown = resolveCacheBreakdown(summary);
  const cacheSavedUsd = cacheBreakdown.kind === 'split' && isKnownCost(summary.cacheSavedUsd) ? summary.cacheSavedUsd : null;
  const cacheSavings = parseCacheSavings(summary.cacheSavings, summary);
  const fallbackPriced = cacheSavings ? cacheSavings.fallbackPricedReadTokens + cacheSavings.fallbackPricedWriteTokens : 0;
  const cacheNetText = cacheSavings
    ? (hideCosts ? hiddenCosts : `${say('reportExport.cache.net', { amount: formatCacheNetSavedUsd(cacheSavings.netSavedUsd, unavailable) })}${cacheSavings.netSavedUsd < 0 ? say('reportExport.cache.netNegative') : ''}`)
    : say('reportExport.cache.netUnavailable');
  const cacheBreakdownText = cacheSavings
    ? (hideCosts ? hiddenCosts : `${say('reportExport.cache.breakdown', { read: formatEstimatedUsd(cacheSavings.readSavedUsd), write: formatEstimatedUsd(cacheSavings.writePremiumUsd), net: cacheNetText })}${fallbackPriced > 0 ? say('reportExport.cache.fallbackPriced', { read: formatTokens(cacheSavings.fallbackPricedReadTokens), write: formatTokens(cacheSavings.fallbackPricedWriteTokens) }) : ''}`)
    : cacheSavedUsd !== null ? (hideCosts ? hiddenCosts : say('reportExport.cache.readOnly', { amount: formatEstimatedUsd(cacheSavedUsd) })) : say('reportExport.cache.detailUnavailable');
  const cacheFlowNote = cacheBreakdown.kind === 'split'
    ? say('reportExport.cache.flow', { read: formatTokens(cacheBreakdown.read), write: formatTokens(cacheBreakdown.write) })
    : say('reportExport.cache.flowUnsplit', { total: formatTokens(cacheBreakdown.total) });
  // 同期变化（审计 Q11）：直接复用 Stats v2 已给出的 comparison.delta，不再自算，
  // 与看板/挂件同一份事实；缺 comparison 或方向不可信时返回 null，调用处整行省略。
  const expectedKinds: Partial<Record<RangeKey, UsageComparison['window']['kind']>> = { today: 'dayOverDay', week: 'weekOverWeek', month: 'monthOverMonth', custom: 'periodOverPeriod' };
  const expectedKind = expectedKinds[range];
  const comparison = stats.comparison?.window.kind === expectedKind ? stats.comparison : null;
  const baselineUnverified = isCloudComparisonBaselineUnverified(scope, comparison);
  const tokenDeltaText = describePeriodDelta(comparison?.delta.tokens, baselineUnverified, say);
  const requestDeltaText = describePeriodDelta(comparison?.delta.requests, baselineUnverified, say);
  const costKnown = comparison && isNonNegativeFinite(comparison.current.summary.totalCost) && isNonNegativeFinite(comparison.previous.summary.totalCost);
  const costDeltaText = hideCosts ? null : comparison && !costKnown ? say('reportExport.delta.costNotComparable') : describePeriodDelta(comparison?.delta.cost, baselineUnverified, say);

  const topTools = normalizeStatList<ToolStat>(stats.tools);
  const topModels = normalizeStatList<ModelStat>(stats.models);
  const modelCostRows = modelCostDistribution(topModels, summary.totalCost);
  // 有明细时复用看板纯规则；导出入口先区分缺趋势与真实全零，不能将汇总中的
  // 消耗或 heatmap 冒充趋势桶。无时段语义（year 月桶）时仍整节省略。
  const insightContext = deriveInsightTimeContext(stats, range, scope, options.generatedAt);
  const trends = Array.isArray(stats.trends) ? stats.trends : [];
  const missingTrends = insightContext && range !== 'year' && trends.length === 0
    && (effective > 0 || summary.cachedTokens > 0 || summary.totalRequests > 0);
  const rhythm = insightContext && !missingTrends ? buildRhythm(trends, insightContext, null, lang) : null;
  const hourlyRhythm = rhythm?.mode === 'hour' || range === 'today'
    || (range === 'custom' && !insightContext?.windowStart);
  const rhythmLabel = say(hourlyRhythm ? 'reportExport.rhythm.hourly' : 'reportExport.rhythm.weekday');
  const rhythmSummary = missingTrends
    ? say(hourlyRhythm ? 'reportExport.rhythm.hourlyMissing' : 'reportExport.rhythm.weekdayMissing')
    : rhythm?.summary;
  const spikeDetection = insightContext && !missingTrends ? detectSpikes(trends, insightContext, lang) : null;
  const spikeSummary = spikeDetection?.spikes.slice(0, 5).map((spike) =>
    say('reportExport.spike.item', { label: spike.label, tokens: formatTokens(spike.value), ratio: spike.ratio }),
  ).join(say('reportExport.spike.separator'));

  const toolRows = topTools.map((tool) => {
    const eff = isNonNegativeFinite(tool.input) && isNonNegativeFinite(tool.output) && Number.isFinite(effectiveTokenTotal(tool.input, tool.output)) ? effectiveTokenTotal(tool.input, tool.output) : null;
    const sharePercent = effective > 0 && eff !== null ? Math.min(100, Math.round((eff / effective) * 1000) / 10) : null;
    const barWidth = sharePercent === null ? 0 : Math.min(100, Math.max(0, sharePercent));
    // 工具费用列（审计 Q11）：直接读 tools[].cost，不重算。已知金额受“隐藏金额”
    // 约束显示“已隐藏”；本就未知（非有限/负值/缺失）的一律“不可得”且不受隐藏
    // 开关影响——“不可得”不是金额，没有可隐藏的数字，绝不落回 0（GLB-01）。
    const toolCostStr = isNonNegativeFinite(tool.cost)
      ? (hideCosts ? hidden : formatEstimatedUsd(tool.cost))
      : unavailable;
    return `
      <tr>
        <td class="name-cell"><span>${escapeHtml(tool.name)}</span>${rankBar(barWidth)}</td>
        <td class="num">${eff === null ? unavailable : formatTokens(eff)}</td>
        <td class="num">${formatTokens(tool.input)}</td>
        <td class="num">${formatTokens(tool.output)}</td>
        <td class="num">${formatTokens(tool.cached)}</td>
        <td class="num">${sharePercent === null ? '—' : `${sharePercent}%`}</td>
        <td class="num cost-cell">${toolCostStr}</td>
      </tr>
    `;
  }).join('');

  // 隐藏金额时按金额排序仍会让读者从「Token 少、排名却靠前」反推出金额高低
  // （复核修复 P3-1：隐藏金额同时要盖住数字和排序语义，参照 T10.136 对 Android
  // 金额隐身的既有规则）；改按有效 Token 降序，与「金额已隐藏」的列内容一致。
  const modelRowsSource = hideCosts
    ? [...modelCostRows].sort((a, b) => (b.effectiveTokens ?? -1) - (a.effectiveTokens ?? -1))
    : modelCostRows;
  const modelRows = modelRowsSource.map((row) => {
    const model = row.model;
    const reuseStr = formatCacheReuse(row.cacheReuse, lang);
    // 金额与金额占比同受“隐藏金额”约束（占比由金额算出，隐藏时一并隐藏）；但
    // 本就不可得的金额没有数字可藏，隐藏开关不改写“不可得”这一诚实状态。
    const costStr = row.cost !== null ? (hideCosts ? hidden : formatEstimatedUsd(row.cost)) : unavailable;
    const shareStr = row.costSharePercent !== null ? (hideCosts ? hidden : `${row.costSharePercent}%`) : '—';
    const barWidth = hideCosts || row.costSharePercent === null ? 0 : Math.min(100, Math.max(0, row.costSharePercent));
    const effectiveStr = row.effectiveTokens !== null ? formatTokens(row.effectiveTokens) : unavailable;
    const { cacheRead } = splitModelCacheRead(model);
    const cacheStr = cacheRead !== null
      ? say('reportExport.cache.read', { tokens: formatTokens(cacheRead) })
      : typeof model.cached === 'number' && Number.isFinite(model.cached) && model.cached >= 0
        ? say('reportExport.cache.totalUnsplit', { tokens: formatTokens(model.cached) })
        : unavailable;
    return `
      <tr>
        <td class="name-cell"><span>${escapeHtml(model.name)}</span>${rankBar(barWidth)}</td>
        <td class="num cost-cell">${costStr}</td>
        <td class="num">${shareStr}</td>
        <td class="num">${effectiveStr}</td>
        <td class="num">${cacheStr}</td>
        <td class="num">${reuseStr}</td>
      </tr>
    `;
  }).join('');

  // 每日预估费用表（审计 Q11）：直接复用 Stats v2 已给出的 dailyCosts，逐日诚实展示；
  // 云端旧契约或本机未提供时该字段整体缺失，此处不臆造，整节省略。
  const dailyCosts = stats.dailyCosts ?? null;
  // year/all 范围可能有上千个活跃日，逐行渲染会把「简报」变成几百 KB 的长表格
  // （复核评审用 1095 个活跃日复现）；超过上限时只展示最近一段并如实注明，不
  // 悄悄截断后假装完整。
  const MAX_DAILY_ROWS = 120;
  const dailyDaysAll = dailyCosts?.days ?? [];
  const dailyTruncated = dailyDaysAll.length > MAX_DAILY_ROWS;
  const dailyDaysShown = dailyTruncated ? dailyDaysAll.slice(-MAX_DAILY_ROWS) : dailyDaysAll;
  const dailyRows = dailyDaysShown.map((day) => {
    // 纵深防御（复核修复 P3-3）：契约要求 recorded-estimate 的 amountUsd 严格
    // 为正的有限数，但导出是离线文件，不能假定调用点一定先过 React/契约校验，
    // 畸形值（null、字符串、负数）一律「不可得」，不能被悄悄转成「≈$0.00」。
    const amountStr = day.status === 'recorded-estimate' && isNonNegativeFinite(day.amountUsd)
      ? (hideCosts ? hidden : formatEstimatedUsd(day.amountUsd))
      : unavailable;
    return `
      <tr>
        <td class="name-cell">${escapeHtml(day.date)}</td>
        <td class="num cost-cell">${amountStr}</td>
      </tr>
    `;
  }).join('');

  return `${reportDocumentOpen({
    title: escapeHtml(say('reportExport.documentTitle', { range: rangeName })),
    rootVariables: `--paper: ${theme.paper}; --text: ${theme.ink}; --accent: ${theme.accent}; --cover: ${theme.cover}; --cover-ink: ${theme.coverInk};`,
    layout,
    lang,
  })}
  <div class="report-container">
    <div class="file-note"><span>OFFLINE EDITION / ${say(theme.name)}</span><span>${say('reportExport.fileNote')}</span></div>

    <header class="report-header">
      <div class="cover-art" aria-hidden="true"></div>
      <div>
        <div class="brand-kicker">TokenLedger</div>
        <span class="edition">${theme.issue}</span>
        <h1 class="brand-title">${escapeHtml(say('reportExport.title', { range: rangeName }))}</h1>
        <p class="brand-sub">${say('reportExport.subtitle', { note: costNote })}</p>
      </div>
      <div class="report-meta">
        <span class="badge">${escapeHtml(scopeName)} · ${escapeHtml(period)}</span>
        ${hideCosts ? `<span class="hidden-costs-badge">${hiddenCosts}</span>` : ''}
        ${stats.meta?.stale ? `<div>${say('reportExport.meta.stale')}</div>` : ''}
        <div>${escapeHtml(say('reportExport.meta.sourceTime', { time: sourceTime }))}</div>
        <div>${escapeHtml(say('reportExport.meta.timezone', { zone: sourceZone }))}</div>
        <div>${escapeHtml(say('reportExport.meta.exportedAt', { time: nowStr }))}</div>
        <div>${escapeHtml(say('periodReport.export.appVersion', { version: appVersion }))}</div>
      </div>
    </header>

    <main>
      <div class="kpi-grid">
        <div class="kpi-card kpi-card-primary">
          <div class="kpi-label">${say('periodReport.tokens')}</div>
          <div class="kpi-value">${formatTokens(effective)}</div>
          <div class="kpi-sub exact-value">${say('reportExport.kpi.effectiveNote', { tokens: formatNum(effective) })}</div>
          <div class="kpi-sub">${say('reportExport.kpi.inputOutput', { input: formatTokens(summary.inputTokens), output: formatTokens(summary.outputTokens) })}</div>
          ${tokenDeltaText ? `<div class="kpi-delta">${escapeHtml(say('reportExport.delta.versus', { change: tokenDeltaText }))}</div>` : ''}
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${say('reportExport.kpi.total')}</div>
          <div class="kpi-value">${formatTokens(total)}</div>
          <div class="kpi-sub">${cacheFlowNote}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${say('periodReport.estimatedCost')}</div>
          <div class="kpi-value">${hideCosts ? hidden : formatEstimatedUsd(summary.totalCost)}</div>
          <div class="kpi-sub">${escapeHtml(cacheNetText)}</div>
          ${costDeltaText ? `<div class="kpi-delta">${escapeHtml(say('reportExport.delta.versus', { change: costDeltaText }))}</div>` : ''}
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${say('reportExport.kpi.cacheReuse')}</div>
          <div class="kpi-value" style="color: var(--accent);">${formatCacheReuse(provenCacheReuse(summary), lang)}</div>
          <div class="kpi-sub">${cacheBreakdown.kind === 'split'
            ? say('reportExport.kpi.cacheFormula')
            : say('reportExport.kpi.cacheUnsplit')}</div>
        </div>
      </div>

      <div class="cache-observation">
        <div>
          <div class="observation-title">${say('reportExport.cache.title')}</div>
          <div class="observation-desc">
            ${cacheBreakdown.kind === 'split'
              ? escapeHtml(say('reportExport.cache.observation', { read: formatTokens(cacheBreakdown.read), write: formatTokens(cacheBreakdown.write), detail: cacheBreakdownText, note: costNote }))
              : say('reportExport.cache.observationUnsplit', { total: formatTokens(cacheBreakdown.total) })}
          </div>
        </div>
        <div class="observation-facts">
          ${escapeHtml(say('reportExport.facts', { models: topModels.length, records: formatNum(summary.totalRequests), change: requestDeltaText ? say('reportExport.factsChange', { change: requestDeltaText }) : '', average: formatTokens(summary.avgTokensPerReq || 0) }))}
        </div>
      </div>

      <h2 class="section-title">${say('reportExport.section.tools')}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${say('reportExport.table.region')}">
        <table>
          <thead>
            <tr>
              <th scope="col">${say('reportExport.column.tool')}</th>
              <th scope="col" class="num">${say('periodReport.tokens')}</th>
              <th scope="col" class="num">${say('reportExport.column.input')}</th>
              <th scope="col" class="num">${say('reportExport.column.output')}</th>
              <th scope="col" class="num">${say('reportExport.column.cache')}</th>
              <th scope="col" class="num">${say('reportExport.column.tokenShare')}</th>
              <th scope="col" class="num">${say('periodReport.estimatedCost')}</th>
            </tr>
          </thead>
          <tbody>
            ${toolRows || `<tr><td colspan="7" style="text-align: center; color: var(--text-muted);">${say('reportExport.empty.tools')}</td></tr>`}
          </tbody>
        </table>
      </div>

      <h2 class="section-title">${say('reportExport.section.models')}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${say('reportExport.table.region')}">
        <table>
          <thead>
            <tr>
              <th scope="col">${say('reportExport.column.model')}</th>
              <th scope="col" class="num">${say('periodReport.estimatedCost')}</th>
              <th scope="col" class="num">${say('reportExport.column.costShare')}</th>
              <th scope="col" class="num">${say('periodReport.tokens')}</th>
              <th scope="col" class="num">${say('reportExport.column.cacheScope')}</th>
              <th scope="col" class="num">${say('periodReport.cacheReuse')}</th>
            </tr>
          </thead>
          <tbody>
            ${modelRows || `<tr><td colspan="6" style="text-align: center; color: var(--text-muted);">${say('reportExport.empty.models')}</td></tr>`}
          </tbody>
        </table>
      </div>

      ${dailyCosts ? `
      <h2 class="section-title">${say('reportExport.section.daily')}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${say('reportExport.table.region')}">
        <table>
          <thead>
            <tr>
              <th scope="col">${say('reportExport.column.date')}</th>
              <th scope="col" class="num">${say('periodReport.estimatedCost')}</th>
            </tr>
          </thead>
          <tbody>
            ${dailyRows || `<tr><td colspan="2" style="text-align: center; color: var(--text-muted);">${say('reportExport.empty.daily')}</td></tr>`}
          </tbody>
        </table>
        <p style="padding: 0 16px 4px; font-size: 12px; color: var(--text-muted);">
          ${escapeHtml(say(dailyCosts.coverage.state === 'partial' ? 'reportExport.daily.coveragePartial' : 'reportExport.daily.coverage', { start: dailyCosts.coverage.start || say('reportExport.daily.ledgerStart'), end: dailyCosts.coverage.end, zone: dailyCosts.coverage.timezone }))}
        </p>
        <p style="padding: 0 16px 14px; font-size: 12px; color: var(--text-muted);">
          ${say('reportExport.daily.note')}${dailyTruncated ? say('reportExport.daily.truncated', { shown: MAX_DAILY_ROWS, total: dailyDaysAll.length }) : ''}
        </p>
      </div>` : ''}

      ${rhythmSummary || spikeDetection ? `
      <h2 class="section-title">${say('reportExport.section.rhythm')}</h2>
      <div class="table-container" tabindex="0" role="region" aria-label="${say('reportExport.table.region')}">
        <table>
          <tbody>
            ${rhythmSummary ? `
            <tr>
              <td class="name-cell">${rhythmLabel}</td>
              <td>${escapeHtml(rhythmSummary)}</td>
            </tr>` : ''}
            ${spikeDetection ? `
            <tr>
              <td class="name-cell">${spikeDetection.thresholdRatio > 0 ? say('reportExport.spike.titleThreshold', { ratio: spikeDetection.thresholdRatio }) : say('reportExport.spike.title')}</td>
              <td>${escapeHtml(
                spikeDetection.state === 'flagged'
                  ? say(spikeDetection.spikes.length > 5 ? 'reportExport.spike.flaggedMore' : 'reportExport.spike.flagged', { count: spikeDetection.spikes.length, list: spikeSummary ?? '' })
                  : spikeDetection.state === 'calm'
                    ? say('reportExport.spike.calm', { count: spikeDetection.bucketCount })
                    : spikeDetection.state === 'sparse'
                      ? say('reportExport.spike.sparse', { count: spikeDetection.bucketCount })
                      : say('reportExport.spike.empty'),
              )}</td>
            </tr>` : ''}
          </tbody>
        </table>
      </div>` : ''}
    </main>

    <footer class="report-footer">
      <strong>TokenLedger / ${say(theme.name)}</strong>
      <p>${say('reportExport.footnote.tokens')}</p>
      <p>${say('reportExport.footnote.cost', { note: costNote })}</p>
      <p>${say(hideCosts ? 'reportExport.footnote.costsOmitted' : 'reportExport.footnote.costsIncluded')} ${say('reportExport.footnote.privacy')}</p>
    </footer>
  </div>
</body>
</html>`;
}

export function downloadVisualDigest(options: VisualDigestOptions): boolean {
  let url: string | null = null;
  try {
    const html = generateVisualDigestHtml(options);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    url = URL.createObjectURL(blob);
    const dateStr = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    // 文件名与标题共用同一份 customRange 解析（复核修复 P1-3），不会出现标题
    // 写了具体日期、文件名却退化成通用 "custom-<导出日>" 的分叉。
    const effectiveCustomRange = resolveEffectiveCustomRange(options);
    const rangeSlug = options.range === 'custom' && effectiveCustomRange
      ? `custom-${effectiveCustomRange.start}_${effectiveCustomRange.end}`
      : options.range;
    a.download = `tokenledger-digest-${rangeSlug}-${dateStr}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  } finally {
    if (url) {
      try {
        const downloadUrl = url;
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000);
      } catch {
        // Cleanup failure must not turn a successful browser download into an error.
      }
    }
  }
}
