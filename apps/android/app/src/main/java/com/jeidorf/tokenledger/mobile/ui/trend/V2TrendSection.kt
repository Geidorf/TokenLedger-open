package com.jeidorf.tokenledger.mobile.ui.trend

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalToggleCostMask
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.TrendCoverage
import com.jeidorf.tokenledger.mobile.costMaskActionLabel
import com.jeidorf.tokenledger.mobile.costMaskStateDescription
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.inSentence
import com.jeidorf.tokenledger.mobile.isLandscapeOrCompactHeight
import com.jeidorf.tokenledger.mobile.renderTokensLabel
import com.jeidorf.tokenledger.mobile.trendAvailabilityMessage
import com.jeidorf.tokenledger.mobile.trendCoverage
import com.jeidorf.tokenledger.mobile.ui.charts.V2TrendChart
import com.jeidorf.tokenledger.mobile.ui.charts.V2TrendLegend
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2IconButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2IconSwap
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Reserved
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.foundation.nextTokenDisplayMode
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ui.foundation.tokenModeToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.comparisonKindText
import com.jeidorf.tokenledger.mobile.ui.foundation.render
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.hero.HeroChangeCapsuleView
import com.jeidorf.tokenledger.mobile.ui.hero.heroChangeCapsule
import com.jeidorf.tokenledger.mobile.ui.foundation.v2SignedNumber
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.pluralQuantity
import kotlin.math.abs

@Composable
@OptIn(ExperimentalLayoutApi::class)
internal fun V2TrendInsightCard(
    palette: MobileV2Palette,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    metricMode: ReportMetricMode,
    currency: CurrencyUnit,
    onMetricChange: (ReportMetricMode) -> Unit,
    onCurrencyChange: (CurrencyUnit) -> Unit,
    includeDetails: Boolean = false,
    onOpenBucket: ((String, InsightPane) -> Unit)? = null
) {
    // `semantics { }` 不是 composable（ADR-ARCH-272）：先取文本通道。
    val costMaskLook = ResourceTextLookup(LocalContext.current.resources)
    val context = LocalContext.current
    val resources = context.resources
    val isCostMasked = LocalCostMaskEnabled.current
    val displayedTokens = displayedTokenCount(tokenDisplayMode, stats.summary.effectiveTokens, stats.summary.cachedTokens)
    val comparison = stats.comparison
    val delta = if (metricMode == ReportMetricMode.Tokens) comparison?.delta?.tokens else comparison?.delta?.cost
    val showTokens = metricMode == ReportMetricMode.Tokens
    val nextMetric = if (showTokens) ReportMetricMode.Cost else ReportMetricMode.Tokens
    val nextCurrency = if (currency == CurrencyUnit.CNY) CurrencyUnit.USD else CurrencyUnit.CNY
    val coverage = trendCoverage(comparison, stats.trends, metricMode)

    // 按下去标题就变成它：说的是同一个名字。
    val nextTitle = if (showTokens) {
        resources.getString(R.string.trend_estimated_cost)
    } else {
        tokenDisplayMode.renderTokensLabel(resources)
    }

    V2Card(palette) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            FlowRow(
                modifier = Modifier.weight(1f).heightIn(min = V2_TOUCH_TARGET).clip(V2_PRESS_SHAPE).clickable(
                    role = Role.Button,
                    onClickLabel = resources.getString(R.string.trend_switch_to_metric, nextTitle.inSentence())
                ) { onMetricChange(nextMetric) },
                horizontalArrangement = Arrangement.spacedBy(LedgerSpace.sm),
                verticalArrangement = Arrangement.Center
            ) {
                Text(
                    if (showTokens) {
                        tokenDisplayMode.renderTokensLabel(resources)
                    } else {
                        resources.getString(R.string.trend_estimated_cost)
                    },
                    color = palette.text,
                    style = LedgerType.titleM,
                    modifier = Modifier.align(Alignment.CenterVertically)
                )
                Row(Modifier.align(Alignment.CenterVertically), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.SwapHoriz, contentDescription = null, tint = palette.blue, modifier = Modifier.size(V2_ICON_INLINE))
                    Spacer(Modifier.width(LedgerSpace.xs))
                    Text(nextTitle, color = palette.blue, style = LedgerType.labelS)
                }
            }
            // 眼睛只管费用。看 Token 时它隐去、位子还在：标题不会跟着变宽变窄，在原处再按一下也不会误把费用藏起来。
            V2Reserved(palette, visible = !showTokens, modifier = Modifier.offset(x = LedgerSpace.md)) {
                val toggleMask = LocalToggleCostMask.current
                V2IconButton(
                    onClick = toggleMask,
                    modifier = Modifier.size(V2_TOUCH_TARGET).semantics {
                        contentDescription = costMaskActionLabel(isCostMasked, costMaskLook)
                        stateDescription = costMaskStateDescription(isCostMasked, costMaskLook)
                    }
                ) {
                    V2IconSwap(palette, if (isCostMasked) Icons.Default.VisibilityOff else Icons.Default.Visibility, palette.muted)
                }
            }
        }
        V2Disclosure(palette, metricMode == ReportMetricMode.Tokens && tokenDisplayMode == TokenDisplayMode.All) {
            Text(resources.getString(R.string.trend_incl_cache_note), color = palette.muted, fontSize = LedgerFont.caption)
        }
        Spacer(Modifier.height(4.dp))
        val formattedTokens = v2FormatTokens(displayedTokens)
        val formattedCost = v2FormatMoney(context, stats.summary.totalCost, isCostMasked, currency)
        // 变化胶囊占和大数字那一行一样的高、居中摆，两个就对得齐；大字号放不下时它换到下一行。
        val headlineHeight = with(LocalDensity.current) { LedgerType.numL.lineHeight.toDp() }
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Column(
                modifier = Modifier
                    .heightIn(min = V2_TOUCH_TARGET)
                    .clip(RoundedCornerShape(8.dp))
                    .then(
                        if (metricMode == ReportMetricMode.Tokens) {
                            Modifier.tokenModeToggle(
                                tokenDisplayMode,
                                onTokenDisplayModeChange,
                                resources,
                                displayedValue = formattedTokens
                            )
                        } else {
                            Modifier.clickable(
                                role = Role.Button,
                                onClickLabel = resources.getString(
                                    R.string.trend_switch_currency_to,
                                    resources.getString(nextCurrency.labelRes)
                                )
                            ) {
                                onCurrencyChange(nextCurrency)
                            }.semantics {
                                contentDescription = resources.getString(R.string.trend_cost_a11y, formattedCost)
                            }
                        }
                    )
            ) {
                Text(
                    if (metricMode == ReportMetricMode.Tokens) formattedTokens else formattedCost,
                    color = palette.text,
                    style = LedgerType.numL
                )
                Text(
                    resources.getString(
                        R.string.trend_switch_to,
                        if (showTokens) {
                            nextTokenDisplayMode(tokenDisplayMode).renderTokensLabel(resources).inSentence()
                        } else {
                            resources.getString(nextCurrency.labelRes)
                        }
                    ),
                    color = palette.blue,
                    style = LedgerType.labelS
                )
            }
            if (comparison != null) {
                // 藏起费用时胶囊只隐去、位子还在；淡出途中仍是它原来那句，不会先露出费用的变化。
                val hidden = !showTokens && isCostMasked
                V2Reserved(palette, visible = !hidden, modifier = Modifier.heightIn(min = headlineHeight).wrapContentHeight()) {
                    HeroChangeCapsuleView(palette, rememberV2Held(heroChangeCapsule(comparison, delta), keep = hidden))
                }
            }
        }
        // 「 · 记录数 X」整段进模板，而不是只把后缀成键：**Android 字符串资源会去掉首尾空白**，
        // 以空格开头的后缀会被 aapt 削掉前导空格，逗号前后就贴在一起了（ADR-ARCH-254）。
        val comparisonLabel = comparison?.delta?.requests?.let {
            resources.getQuantityString(
                R.plurals.trend_comparison_with_records,
                pluralQuantity(abs(it.absolute).toLong()),
                comparisonKindText(comparison).render(resources),
                v2SignedNumber(it.absolute)
            )
        } ?: comparisonKindText(comparison).render(resources)
        Text(comparisonLabel, color = palette.muted, fontSize = LedgerFont.caption,
            modifier = Modifier.padding(vertical = 6.dp))
        val isCompactHeight = isLandscapeOrCompactHeight(LocalConfiguration.current.screenHeightDp)
        V2TrendChart(
            palette = palette,
            comparison = stats.comparison,
            fallback = stats.trends,
            modifier = Modifier.fillMaxWidth().height(if (isCompactHeight) 120.dp else 170.dp),
            compact = false,
            metricMode = metricMode,
            isCostMasked = isCostMasked,
            currency = currency,
            interactive = true,
            honestEmptyState = true,
            readingKey = stats.meta?.query,
            onOpenBucket = onOpenBucket
        )
        if (coverage != TrendCoverage.Empty) {
            trendAvailabilityMessage(
                stats.comparison, stats.trends, metricMode,
                ResourceTextLookup(LocalContext.current.resources)
            )?.let {
                Text(it, color = palette.muted, fontSize = LedgerFont.label)
            }
            if (LocalDensity.current.fontScale >= 1.5f || LocalConfiguration.current.screenWidthDp < 360) {
                val periods = listOf(
                    resources.getString(R.string.trend_current) to stats.comparison?.current?.series.orEmpty(),
                    resources.getString(R.string.trend_previous) to stats.comparison?.previous?.series.orEmpty()
                )
                periods.filter { it.second.isNotEmpty() }.forEach { (name, points) ->
                    Text(
                        resources.getString(R.string.trend_period_range, name, points.first().bucket, points.last().bucket),
                        color = palette.muted,
                        fontSize = LedgerFont.caption
                    )
                }
                if (stats.comparison == null && stats.trends.isNotEmpty()) {
                    Text(resources.getString(R.string.trend_current_range, stats.trends.first().date, stats.trends.last().date), color = palette.muted, fontSize = LedgerFont.caption)
                }
            }
        }
        V2TrendLegend(
            palette,
            coverage,
            activeColor = if (!showTokens && !palette.isEInk) palette.amber else palette.blue,
            modifier = Modifier.padding(top = LedgerSpace.sm)
        )
        if (includeDetails) {
            HorizontalDivider(color = palette.divider, modifier = Modifier.padding(top = 12.dp))
            V2TrendTable(palette, stats, metricMode, currency, collapsible = true, embedded = true)
        }
    }
}
