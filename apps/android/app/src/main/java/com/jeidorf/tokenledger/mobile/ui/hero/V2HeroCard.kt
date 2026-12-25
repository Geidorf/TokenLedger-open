package com.jeidorf.tokenledger.mobile.ui.hero

import androidx.compose.foundation.background
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.ArrowDropUp
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalToggleCostMask
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.costMaskAccessibilityDescription
import com.jeidorf.tokenledger.mobile.costMaskActionLabel
import com.jeidorf.tokenledger.mobile.costMaskStateDescription
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.shouldStackDashboardHeroValues
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.trendCoverage
import com.jeidorf.tokenledger.mobile.ui.charts.V2TrendChart
import com.jeidorf.tokenledger.mobile.ui.charts.V2TrendLegend
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSize
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2IconSwap
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Reserved
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_TEXT
import com.jeidorf.tokenledger.mobile.ui.foundation.nextTokenDisplayMode
import com.jeidorf.tokenledger.mobile.ui.foundation.tokenModeToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import com.jeidorf.tokenledger.mobile.ui.navigation.TodayReviewAction
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.renderTokensLabel
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

/**
 * 用量概览主区（重构方案 v2，对齐参考设计）：一句变化说明 → 一张分格汇总卡 → 一张 Token 走势卡。
 *
 * 汇总卡上半是 Token 与预估费用两格（窄屏或大字时上下排），下半是活跃、缓存复用率、记录数三格，
 * 格间只用发丝线分隔，不再有品牌光晕与盒中盒。主数字仍是唯一的 Token 口径切换入口，
 * 费用格仍是费用隐身开关；走势卡底部保留「查看趋势」行动行。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun V2HeroCard(
    palette: MobileV2Palette,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    onOpenInsights: (InsightPane) -> Unit
) {
    val summary = stats.summary
    val comparison = stats.comparison
    val tokenCapsule = heroChangeCapsule(comparison, comparison?.delta?.tokens)
    val costCapsule = heroChangeCapsule(comparison, comparison?.delta?.cost)
    val displayedTokens = displayedTokenCount(tokenDisplayMode, summary.effectiveTokens, summary.cachedTokens)
    val costText = v2FormatMoney(LocalContext.current, summary.totalCost, LocalCostMaskEnabled.current, LocalDashboardCurrency.current)
    // 半宽格放不下长金额（如 ¥1,234,567.89）时整卡改为上下排，金额不截断。
    val stackValues = shouldStackDashboardHeroValues(LocalDensity.current.fontScale, LocalConfiguration.current.screenWidthDp) ||
        costText.length > HERO_COST_INLINE_MAX_CHARS
    val baseline = heroBaselineCaption(comparison)?.let { LocalContext.current.resources.getString(it) }
    val subline = heroTokenSubline(summary, tokenDisplayMode).render(LocalContext.current.resources)
    val peak = todayPeakLabel(stats)
    val actionLabel = todayTrendAction(peak).render(LocalContext.current.resources)
    val metricSlots = todayMetricStrip(stats)
    val coverage = trendCoverage(comparison, stats.trends, ReportMetricMode.Tokens)
    Column(verticalArrangement = Arrangement.spacedBy(LedgerSpace.md)) {
        HeroChangeLine(palette, tokenCapsule, baseline, tokenDisplayMode)
        V2Card(palette, contentPadding = PaddingValues(0.dp)) {
            val tokenCell: @Composable (Modifier) -> Unit = { modifier ->
                Column(modifier.padding(LedgerSpace.lg), verticalArrangement = Arrangement.spacedBy(LedgerSpace.xs)) {
                    Text(tokenDisplayMode.renderTokensLabel(LocalContext.current.resources), color = palette.muted, style = LedgerType.caption)
                    V2HeroTokenValueRow(
                        palette = palette,
                        displayedTokens = displayedTokens,
                        tokenDisplayMode = tokenDisplayMode,
                        onTokenDisplayModeChange = onTokenDisplayModeChange
                    )
                    Text(subline, color = palette.faint, style = LedgerType.meta)
                }
            }
            val costCell: @Composable (Modifier) -> Unit = { modifier ->
                Box(modifier.padding(LedgerSpace.lg)) {
                    V2HeroCostToggle(
                        palette,
                        summary.totalCost,
                        stacked = true,
                        costCapsule = costCapsule,
                        horizontalAlignment = Alignment.Start
                    )
                }
            }
            if (stackValues) {
                tokenCell(Modifier.fillMaxWidth())
                HeroGridRule(palette)
                costCell(Modifier.fillMaxWidth())
            } else {
                // 两格各占一半，中线画在行背景上：不用固有高度约束，Token 格里口径胶囊折行时仍能完整长高。
                val divider = palette.divider
                Row(
                    Modifier
                        .fillMaxWidth()
                        .drawBehind {
                            val line = LedgerStroke.hairline.toPx()
                            drawRect(divider, topLeft = Offset((size.width - line) / 2f, 0f), size = Size(line, size.height))
                        }
                ) {
                    tokenCell(Modifier.weight(1f))
                    costCell(Modifier.weight(1f))
                }
            }
            HeroGridRule(palette)
            Box(Modifier.padding(horizontal = LedgerSpace.sm, vertical = LedgerSpace.xs)) {
                TodayMetricStrip(palette, metricSlots, stacked = stackValues) {
                    onOpenInsights(InsightPane.Details)
                }
            }
        }
        // 四边与别的卡一样是 16，标题与上下两张卡左边对齐；底下那一行自己就有 48dp 高，留 4 看着正好是 16。
        V2Card(palette, contentPadding = PaddingValues(start = LedgerSpace.lg, end = LedgerSpace.lg, top = LedgerSpace.lg, bottom = LedgerSpace.xs)) {
            // 口径切到含缓存也没有缓存分桶。趋势单位与实虚线说明在图内即可读到。
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(LedgerSpace.xs)
            ) {
                Text(
                    LocalContext.current.resources.getString(R.string.hero_trend_title),
                    color = palette.text,
                    style = LedgerType.titleM,
                    modifier = Modifier.padding(end = LedgerSpace.sm)
                )
                V2TrendLegend(palette, coverage, modifier = Modifier.align(Alignment.CenterVertically))
            }
            Spacer(Modifier.height(LedgerSpace.sm))
            V2TrendChart(
                palette = palette,
                comparison = stats.comparison,
                fallback = stats.trends,
                modifier = Modifier.fillMaxWidth().height(108.dp),
                compact = true
            )
            TodayTrendActionRow(palette, actionLabel) {
                onOpenInsights(TodayReviewAction.ExplainChange.targetPane!!)
            }
        }
    }
}

/** 半宽费用格在 360dp 级屏幕上能完整放下的金额字符数（含币种符号、千分位与小数点）。 */
internal const val HERO_COST_INLINE_MAX_CHARS = 10

/** 汇总卡格间的横向发丝线。 */
@Composable
private fun HeroGridRule(palette: MobileV2Palette) {
    Box(Modifier.fillMaxWidth().height(LedgerStroke.hairline).background(palette.divider))
}

/** 卡片上方的一行变化说明：基线名 + 不带颜色的变化胶囊；无基线时只写「无自动基线」等说法。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeroChangeLine(
    palette: MobileV2Palette,
    capsule: HeroChangeCapsule,
    baseline: String?,
    mode: TokenDisplayMode
) {
    FlowRow(
        Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(LedgerSpace.xs),
        horizontalArrangement = Arrangement.spacedBy(LedgerSpace.sm)
    ) {
        if (baseline != null) {
            val caption = if (mode == TokenDisplayMode.All) {
                LocalContext.current.resources.getString(R.string.hero_effective_baseline, baseline)
            } else {
                baseline
            }
            Text(
                caption,
                color = palette.muted,
                style = LedgerType.meta,
                modifier = Modifier.align(Alignment.CenterVertically)
            )
        }
        HeroChangeCapsuleView(palette, capsule)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun V2HeroTokenValueRow(
    palette: MobileV2Palette,
    displayedTokens: Long,
    tokenDisplayMode: TokenDisplayMode,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    modifier: Modifier = Modifier
) {
    val formattedTokens = v2FormatTokens(displayedTokens)
    val nextMode = nextTokenDisplayMode(tokenDisplayMode)
    FlowRow(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(LedgerRadius.sm))
            .tokenModeToggle(
                tokenDisplayMode,
                onTokenDisplayModeChange,
                LocalContext.current.resources,
                displayedValue = formattedTokens
            ),
        horizontalArrangement = Arrangement.spacedBy(LedgerSpace.sm),
        verticalArrangement = Arrangement.spacedBy(LedgerSpace.xs)
    ) {
        Text(
            formattedTokens,
            color = palette.text,
            style = LedgerType.numL,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.align(Alignment.CenterVertically)
        )
        Row(
            modifier = Modifier
                .align(Alignment.CenterVertically)
                .heightIn(min = 24.dp)
                .clip(RoundedCornerShape(LedgerRadius.sm))
                .background(palette.raised)
                .padding(horizontal = LedgerSpace.sm),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(tokenDisplayMode.renderLabel(LocalContext.current.resources), color = palette.text, style = LedgerType.labelS, fontWeight = FontWeight.SemiBold)
            Text(" ⇄ ", color = palette.faint, style = LedgerType.labelS)
            Text(nextMode.renderLabel(LocalContext.current.resources), color = palette.faint, style = LedgerType.labelS)
        }
    }
}

@Composable
internal fun V2HeroCostToggle(
    palette: MobileV2Palette,
    totalCost: Double,
    stacked: Boolean,
    costCapsule: HeroChangeCapsule? = null,
    horizontalAlignment: Alignment.Horizontal = Alignment.End
) {
    // `semantics { }` 不是 composable（ADR-ARCH-272）：先取文本通道。
    val costMaskLook = ResourceTextLookup(LocalContext.current.resources)
    val context = LocalContext.current
    val isCostMasked = LocalCostMaskEnabled.current
    val onToggleCostMask = LocalToggleCostMask.current
    val currency = LocalDashboardCurrency.current
    val modifier = Modifier
        .heightIn(min = 48.dp)
        .then(if (stacked) Modifier.fillMaxWidth() else Modifier.widthIn(min = 48.dp))
        .clip(RoundedCornerShape(LedgerRadius.sm))
        .toggleable(
            value = isCostMasked,
            role = Role.Switch,
            onValueChange = { onToggleCostMask() }
        )
        .semantics {
            contentDescription = costMaskAccessibilityDescription(isCostMasked, costMaskLook)
            stateDescription = costMaskStateDescription(isCostMasked, costMaskLook)
            onClick(costMaskActionLabel(isCostMasked, costMaskLook), null)
        }
        .padding(horizontal = LedgerSpace.xs, vertical = LedgerSpace.hairline)
    Column(modifier = modifier, horizontalAlignment = horizontalAlignment) {
        V2HeroCostLabel(palette, isCostMasked)
        // 保留单个可读的文本节点。字号放大或金额特别长时允许自然换行，不截去末位。
        Text(
            v2FormatMoney(context, totalCost, isCostMasked, currency),
            color = palette.text,
            style = LedgerType.numM
        )
        // 藏起费用时变化胶囊只隐去、位子还在：按一下眼睛，下面半页不跟着动。
        if (costCapsule != null && costCapsule.kind != HeroBaselineKind.NoAuto && costCapsule.kind != HeroBaselineKind.Missing) {
            V2Reserved(palette, visible = !isCostMasked) { HeroChangeCapsuleView(palette, costCapsule) }
        }
    }
}

@Composable
internal fun V2HeroCostLabel(palette: MobileV2Palette, isCostMasked: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            LocalContext.current.resources.getString(R.string.hero_estimated_cost),
            color = palette.muted,
            style = LedgerType.caption
        )
        Spacer(Modifier.width(LedgerSpace.xs))
        V2IconSwap(
            palette,
            if (isCostMasked) Icons.Default.VisibilityOff else Icons.Default.Visibility,
            tint = palette.muted,
            size = V2_ICON_TEXT
        )
    }
}

@Composable
internal fun HeroChangeCapsuleView(palette: MobileV2Palette, capsule: HeroChangeCapsule) {
    Row(
        // 最小高度而非固定高度：200% 字号下数字比 22dp 高，固定高度会把字上下裁掉（视觉审查 A1）。
        modifier = Modifier
            .heightIn(min = 22.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(palette.raised)
            .padding(horizontal = LedgerSpace.sm),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (capsule.arrowUp != null) {
            Icon(
                if (capsule.arrowUp) Icons.Filled.ArrowDropUp else Icons.Filled.ArrowDropDown,
                contentDescription = null,
                tint = palette.muted,
                modifier = Modifier.size(V2_ICON_TEXT)
            )
        }
        Text(capsule.render(LocalContext.current.resources), color = palette.muted, style = LedgerType.labelS, maxLines = 1, softWrap = false)
    }
}

/**
 * 横排始终三格等宽，空槽不把旁边的格子拉宽（0–3 格不跳版）。
 * 纵排（窄屏或大字）只画出有数的格，避免空白行，每格仍是同一套「标签左、数值右」。
 */
@Composable
private fun TodayMetricStrip(
    palette: MobileV2Palette,
    slots: List<TodaySecondaryMetric?>,
    stacked: Boolean,
    onOpenDetails: () -> Unit
) {
    // 三格标签与单位都在资源里（ADR-ARCH-280）。
    val metricRes = LocalContext.current.resources
    val openRecords = metricRes.getString(R.string.hero_open_records)
    fun Modifier.metricAction(metric: TodaySecondaryMetric): Modifier =
        if (!metric.opensDetails) this else heightIn(min = LedgerSize.button)
            .clip(RoundedCornerShape(LedgerRadius.sm))
            .clickable(role = Role.Button, onClickLabel = openRecords, onClick = onOpenDetails)
    if (stacked) {
        Column(Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            slots.filterNotNull().forEach { metric ->
                V2MiniMetric(
                    label = metric.labelText(metricRes),
                    value = metric.valueText(metricRes),
                    palette = palette,
                    modifier = Modifier.fillMaxWidth().metricAction(metric),
                    stacked = true,
                    navigable = metric.opensDetails,
                    note = metric.noteText(metricRes)
                )
            }
        }
    } else {
        // 顶对齐：没有第二行说明的格（如活跃时段）不再整体下沉，三格标签同一基线（视觉审查 A10）。
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp),
            verticalAlignment = Alignment.Top
        ) {
            slots.forEachIndexed { index, metric ->
                if (index > 0) V2MetricDivider(palette)
                if (metric == null) {
                    Spacer(Modifier.weight(1f))
                } else {
                    V2MiniMetric(
                        label = metric.labelText(metricRes),
                        value = metric.valueText(metricRes),
                        palette = palette,
                        modifier = Modifier.weight(1f).metricAction(metric),
                        navigable = metric.opensDetails,
                        note = metric.noteText(metricRes)
                    )
                }
            }
        }
    }
}

@Composable
private fun TodayTrendActionRow(palette: MobileV2Palette, label: String, onClick: () -> Unit) {
    val res = LocalContext.current.resources
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(LedgerRadius.md))
            .clickable(role = Role.Button, onClickLabel = res.getString(R.string.hero_view_trend), onClick = onClick)
            .semantics { contentDescription = res.getString(R.string.hero_view_trend_hint, label) },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            Icons.AutoMirrored.Filled.ShowChart,
            contentDescription = null,
            tint = palette.blue,
            modifier = Modifier.size(LedgerSize.iconInline)
        )
        Spacer(Modifier.width(LedgerSpace.sm))
        Text(label, color = palette.blue, style = LedgerType.label, modifier = Modifier.weight(1f))
        Icon(
            Icons.AutoMirrored.Filled.KeyboardArrowRight,
            contentDescription = null,
            tint = palette.blue,
            modifier = Modifier.size(LedgerSize.iconText)
        )
    }
}
