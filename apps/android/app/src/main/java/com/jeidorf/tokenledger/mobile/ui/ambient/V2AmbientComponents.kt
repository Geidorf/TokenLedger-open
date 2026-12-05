package com.jeidorf.tokenledger.mobile.ui.ambient

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jeidorf.tokenledger.mobile.AmbientFont
import com.jeidorf.tokenledger.mobile.AmbientRenderProfile
import com.jeidorf.tokenledger.mobile.AmbientRhythmSeries
import com.jeidorf.tokenledger.mobile.AmbientViewportPolicy
import com.jeidorf.tokenledger.mobile.ChartStyle
import com.jeidorf.tokenledger.mobile.DailyQuoteSnapshot
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.DeltaPresentation
import com.jeidorf.tokenledger.mobile.DeltaTone
import com.jeidorf.tokenledger.mobile.FillPolicy
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalLedgerNow
import com.jeidorf.tokenledger.mobile.LowPowerPolicy
import com.jeidorf.tokenledger.mobile.MINUS_SIGN
import com.jeidorf.tokenledger.mobile.ProgressStyle
import com.jeidorf.tokenledger.mobile.QuotaProviderEnvelope
import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.QuotaUiState
import com.jeidorf.tokenledger.mobile.QuotaWindowSnapshot
import com.jeidorf.tokenledger.mobile.RefreshCadence
import com.jeidorf.tokenledger.mobile.SmoothCurvePoint
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TABULAR_NUMERALS
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.addSmoothCurve
import com.jeidorf.tokenledger.mobile.comparisonKindPresentation
import com.jeidorf.tokenledger.mobile.dailyQuoteFor
import com.jeidorf.tokenledger.mobile.deltaPresentation
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.drawableProgressWindows
import com.jeidorf.tokenledger.mobile.effectiveQuotaProgressPresentation
import com.jeidorf.tokenledger.mobile.groupedQuotaWindowsForDisplay
import com.jeidorf.tokenledger.mobile.orderedQuotaProvidersForDisplay
import com.jeidorf.tokenledger.mobile.paddedChartMaximum
import com.jeidorf.tokenledger.mobile.quotaAvailableAccessibilityLabel
import com.jeidorf.tokenledger.mobile.quotaProgressWindowsForDisplay
import com.jeidorf.tokenledger.mobile.quotaWindowAccessibilityDescription
import com.jeidorf.tokenledger.mobile.rankedQuotaWindowsForDisplay
import com.jeidorf.tokenledger.mobile.ui.charts.V2HeatmapChart
import com.jeidorf.tokenledger.mobile.ui.charts.V2LineLegend
import com.jeidorf.tokenledger.mobile.ui.charts.V2TrendChart
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.tokenModeToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.v2CacheHit
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatPercent
import com.jeidorf.tokenledger.mobile.ui.foundation.quotaReasonText
import com.jeidorf.tokenledger.mobile.ui.foundation.render
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ResetLabel
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime
import com.jeidorf.tokenledger.mobile.ui.hero.V2MetricDivider
import com.jeidorf.tokenledger.mobile.ui.hero.V2MiniMetric
import com.jeidorf.tokenledger.mobile.ui.quota.v2QuotaStatusColor
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import com.jeidorf.tokenledger.mobile.renderDisplayName
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_METRIC_UNAVAILABLE
import com.jeidorf.tokenledger.mobile.ui.foundation.nextTokenDisplayMode
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import android.content.res.Resources
import androidx.compose.ui.platform.LocalConfiguration
import com.jeidorf.tokenledger.mobile.ComparisonKindPresentation
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

/** 涨跌语义 -> 颜色。E-ink 调色板里 green/amber 本身已是灰阶，无需特判。 */
internal fun MobileV2Palette.deltaColor(tone: DeltaTone): Color = when (tone) {
    DeltaTone.Positive -> green
    DeltaTone.Warning -> amber
    DeltaTone.Neutral -> muted
}

/** 刷新节奏的说法在资源里（ADR-ARCH-286）：这里只做枚举 → 资源键的映射。 */
internal fun ambientCadenceLabel(profile: AmbientRenderProfile, res: Resources): String = res.getString(
    when (profile.refreshCadence) {
        RefreshCadence.OnDataChange -> R.string.ambient_cadence_on_data_change
        RefreshCadence.AlignedQuarterHour -> R.string.ambient_cadence_quarter_hour
    }
)

/** 箭头与说法都由语义决定（ADR-ARCH-287），不再从渲染出来的字符串里猜方向。 */
internal fun ambientDirectionalDelta(delta: DeltaPresentation, res: Resources): String =
    "${delta.arrow()} ${delta.render(res)}"

/** 解析不出来时返回 null，「待同步」由调用点从资源取（ADR-ARCH-286）。 */
internal fun ambientUpdatedTime(state: DashboardUiState): String? =
    state.lastUpdatedEpochMillis?.let { epochMillis ->
        Instant.ofEpochMilli(epochMillis)
            .atZone(ZoneId.systemDefault())
            .format(DateTimeFormatter.ofPattern("HH:mm"))
    }

internal fun ambientUpdatedTime(state: DashboardUiState, res: Resources): String =
    ambientUpdatedTime(state) ?: res.getString(R.string.ambient_pending_sync)

@Composable
internal fun V2LandscapeDailyQuote(
    palette: MobileV2Palette,
    snapshot: DailyQuoteSnapshot?,
    modifier: Modifier
) {
    val today = snapshot?.date ?: LocalDate.now()
    val quote = snapshot?.quote ?: remember(today) { dailyQuoteFor(today) }
    // 模式串进资源、按**配置里的 Locale** 格式化：中文下与旧图逐像素一致，英文才换写法（ADR-ARCH-286）。
    // 不能用 `Locale.getDefault()`——它是 JVM 默认值，不跟 `@Preview(locale=…)` 或系统语言走。
    val datePattern = LocalContext.current.resources.getString(R.string.ambient_date_pattern)
    val dateLocale = LocalConfiguration.current.locales[0]
    val dateLabel = remember(today, datePattern, dateLocale) {
        today.format(DateTimeFormatter.ofPattern(datePattern, dateLocale))
    }
            // `semantics { }` 不是 composable（ADR-ARCH-272）：整句先在资源里算好。
        val quoteA11y = LocalContext.current.resources.getString(
            R.string.ambient_quote_a11y,
            quote.text,
            quote.source
        )
        Column(
            modifier = modifier
                .padding(horizontal = 22.dp, vertical = 8.dp)
                        .semantics { contentDescription = quoteA11y },
        verticalArrangement = Arrangement.Center
    ) {
        Text(dateLabel, color = palette.faint, fontSize = AmbientFont.small, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp)
        Spacer(Modifier.height(16.dp))
        Text(
            quote.text,
            color = palette.text,
            fontSize = AmbientFont.numeral,
            lineHeight = 31.sp,
            fontWeight = FontWeight.Medium,
        )
        Spacer(Modifier.height(14.dp))
        Text(
            "— ${quote.source}",
            color = palette.muted,
            fontSize = AmbientFont.body,
            lineHeight = 12.sp,
            letterSpacing = 0.6.sp,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
internal fun V2AmbientTokenBlock(
    palette: MobileV2Palette,
    state: DashboardUiState,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode,
    onTokenDisplayModeChange: ((TokenDisplayMode) -> Unit)?,
    modifier: Modifier
) {
    val displayedTokens = displayedTokenCount(
        tokenDisplayMode,
        stats.summary.effectiveTokens,
        stats.summary.cachedTokens
    )
    val displayedTokenLabel = v2FormatTokens(displayedTokens)
    // `semantics { }` 不是 composable 上下文（ADR-ARCH-263 的坑）。
    val tokenModeWord = tokenDisplayMode.renderLabel(LocalContext.current.resources)
    val density = LocalDensity.current
    val preferredTokenSize = when (displayedTokenLabel.length) {
        in 0..5 -> 172f
        6 -> 120f
        7 -> 100f
        else -> 88f
    }
            val delta = v2FormatPercent(
            stats.comparison?.delta?.tokens?.percent,
            LocalContext.current.resources
        )
        val heroA11y = LocalContext.current.resources.getString(
            R.string.ambient_hero_a11y,
            LocalContext.current.resources.getString(state.query.range.labelRes),
            tokenModeWord,
            displayedTokenLabel,
            delta
        )
    BoxWithConstraints(
        modifier = modifier
            .then(
                if (onTokenDisplayModeChange != null) {
                    Modifier.tokenModeToggle(tokenDisplayMode, onTokenDisplayModeChange, tokenDisplayMode.renderLabel(LocalContext.current.resources), nextTokenDisplayMode(tokenDisplayMode).renderLabel(LocalContext.current.resources), ResourceTextLookup(LocalContext.current.resources))
                } else {
                    Modifier
                }
            )
            .semantics {
                                contentDescription = heroA11y
            }
    ) {
        val reservedHeight = 54f
        val tokenSize = min(
            preferredTokenSize,
            (maxHeight.value - reservedHeight).coerceAtLeast(54f)
        )
        val tokenFontSize = (tokenSize / density.fontScale).sp
        val tokenLineHeight = ((tokenSize + 2f) / density.fontScale).sp
        val tokenLetterSpacing = (-tokenSize * 0.07f / density.fontScale).sp
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center) {
            Text(
                "TOKENLEDGER",
                color = palette.faint,
                fontSize = AmbientFont.small,
                fontWeight = FontWeight.Bold,
                letterSpacing = 2.6.sp
            )
            Spacer(Modifier.height(12.dp))
            Text(
                displayedTokenLabel,
                color = palette.text,
                fontSize = tokenFontSize,
                lineHeight = tokenLineHeight,
                fontWeight = FontWeight.Bold,
                letterSpacing = tokenLetterSpacing,
                maxLines = 1
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "${LocalContext.current.resources.getString(state.query.range.labelRes)} · $tokenModeWord Token",
                    color = palette.muted,
                    fontSize = AmbientFont.bodyLarge,
                    letterSpacing = 0.6.sp
                )
                Spacer(Modifier.width(16.dp))
                Text(delta, color = palette.blue, fontSize = AmbientFont.label, fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(4.dp))
                                Text(
                    stringResource(R.string.ambient_period_same),
                    color = palette.faint,
                    fontSize = AmbientFont.small
                )
            }
        }
    }
}


@Composable
internal fun V2AmbientFooter(
    palette: MobileV2Palette,
    stats: StatsData,
    modifier: Modifier
) {
            val costMasked = LocalCostMaskEnabled.current
        val currency = LocalDashboardCurrency.current
        // 字标读屏：`semantics { }` 里不能调 composable（ADR-ARCH-272）。
        val signatureA11y = LocalContext.current.resources.getString(R.string.ambient_signature_a11y)
        Row(modifier, verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(0.95f), verticalAlignment = Alignment.CenterVertically) {
                        V2MiniMetric(
                stringResource(R.string.ambient_metric_input),
                v2FormatTokens(stats.summary.inputTokens),
                palette,
                Modifier.weight(1f)
            )
            V2MiniMetric(
                stringResource(R.string.ambient_metric_output),
                v2FormatTokens(stats.summary.outputTokens),
                palette,
                Modifier.weight(1f)
            )
            V2MiniMetric(
                stringResource(R.string.ambient_metric_cost),
                v2FormatMoney(LocalContext.current, stats.summary.totalCost, costMasked, currency),
                palette,
                Modifier.weight(1f)
            )
        }
        Column(Modifier.weight(1.12f).padding(horizontal = 24.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                    stringResource(R.string.ambient_activity_weeks_12),
                    color = palette.faint,
                    fontSize = AmbientFont.micro,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.sp
                )
                Spacer(Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            V2HeatmapChart(palette, stats.heatmap, Modifier.fillMaxWidth().height(66.dp), weeks = 12)
        }
        Text(
            "JEIDORF",
            color = palette.blue,
            style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS),
            fontWeight = FontWeight.Bold,
            fontSize = AmbientFont.label,
            letterSpacing = 3.6.sp,
            modifier = Modifier
                .width(146.dp)
                .semantics { contentDescription = signatureA11y }
        )
    }
}

@Composable
internal fun V2LandscapeWidgetContent(
    palette: MobileV2Palette,
    state: DashboardUiState,
    stats: StatsData,
    profile: AmbientRenderProfile,
    tokenDisplayMode: TokenDisplayMode,
    policy: LowPowerPolicy,
    viewport: AmbientViewportPolicy,
    onTokenDisplayModeChange: ((TokenDisplayMode) -> Unit)?
) {
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().weight(viewport.consoleTopWeight),
            verticalAlignment = Alignment.Top
        ) {
            V2AmbientTokenBlock(
                palette,
                state,
                stats,
                tokenDisplayMode,
                onTokenDisplayModeChange,
                Modifier.weight(5f).fillMaxHeight()
            )
            V2LandscapeDailyQuote(palette, state.dailyQuote, Modifier.weight(4f).fillMaxHeight())
            V2AmbientQuotaCluster(palette, state, profile, policy, Modifier.weight(3f).fillMaxHeight())
        }
        Column(Modifier.fillMaxWidth().weight(viewport.consoleChartWeight)) {
            V2TrendChart(
                palette,
                stats.comparison,
                stats.trends,
                Modifier.fillMaxWidth().weight(1f),
                compact = true,
                normalizeRange = true
            )
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                                V2LineLegend(palette.blue, false, stringResource(R.string.ambient_period_current), palette)
                                V2LineLegend(palette.muted, true, stringResource(R.string.ambient_period_previous), palette)
            }
        }
        V2AmbientFooter(palette, stats, Modifier.fillMaxWidth().weight(viewport.consoleFooterWeight))
    }
}

@Composable
internal fun V2LedgerRule(palette: MobileV2Palette, thick: Boolean = false) {
    HorizontalDivider(
        color = if (palette.isEInk) Color.Black else palette.divider,
        thickness = if (thick) 2.dp else 1.dp
    )
}

@Composable
internal fun V2LedgerSectionTitle(palette: MobileV2Palette, title: String) {
    Text(
        title,
        color = palette.muted,
        fontSize = AmbientFont.body,
        fontWeight = FontWeight.Bold,
        fontFamily = FontFamily.Monospace,
        letterSpacing = 2.sp,
        modifier = Modifier.semantics { heading() }
    )
}

@Composable
internal fun V2AmbientMetricTriple(
    palette: MobileV2Palette,
    stats: StatsData,
    profile: AmbientRenderProfile,
    modifier: Modifier = Modifier
) {
    val costMasked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    Row(
        modifier
            .ambientContainerFill(profile, palette)
            .padding(vertical = 10.dp, horizontal = 6.dp)
    ) {
                V2MiniMetric(
            stringResource(R.string.ambient_metric_cost),
            v2FormatMoney(LocalContext.current, stats.summary.totalCost, costMasked, currency),
            palette,
            Modifier.weight(1f)
        )
        V2MetricDivider(palette)
        V2MiniMetric(
            stringResource(R.string.hero_metric_records),
            v2FormatNumber(stats.summary.totalRequests),
            palette,
            Modifier.weight(1f)
        )
        V2MetricDivider(palette)
        V2MiniMetric(
            stringResource(R.string.hero_metric_cache_reuse),
            v2CacheHit(stats.summary) ?: V2_METRIC_UNAVAILABLE,
            palette,
            Modifier.weight(1f)
        )
    }
}

@Composable
internal fun V2AmbientRhythmChart(
    palette: MobileV2Palette,
    series: AmbientRhythmSeries,
    profile: AmbientRenderProfile,
    modifier: Modifier,
    showPrevious: Boolean,
    fillArea: Boolean,
    showCurrentMarker: Boolean = false,
    emptyMessage: String? = null
) {
    val previous = if (showPrevious) series.previous else emptyList()
    val peak = remember(series, showPrevious) {
        ((series.current + previous).maxOrNull() ?: 0f).coerceAtLeast(0f)
    }
    val maximum = remember(series, showPrevious) {
        paddedChartMaximum(series.current + previous)
    }
            val chartRes = LocalContext.current.resources
        val description = remember(series, previous, peak, chartRes) {
            buildString {
                append(series.title)
                append(chartRes.getString(R.string.ambient_series_points, series.current.size))
                if (previous.isNotEmpty()) {
                    append(chartRes.getString(R.string.ambient_series_prev_points, series.previousLabel, previous.size))
                }
                append(chartRes.getString(R.string.ambient_series_peak, v2FormatTokens(peak.toLong())))
            }
        }
    val stepped = profile.chartStyle == ChartStyle.SteppedBar
    Box(
        modifier = modifier
            .semantics { contentDescription = description }
            .drawWithCache {
                if (series.current.isEmpty()) {
                    onDrawBehind { }
                } else {
                    val top = 4.dp.toPx()
                    val bottom = size.height - 4.dp.toPx()
                    val left = 0f
                    val right = size.width
                    val span = series.axisSpan.coerceAtLeast(1).toFloat()
                    fun points(values: List<Float>): List<SmoothCurvePoint> =
                        values.mapIndexed { index, value ->
                            SmoothCurvePoint(
                                x = left + (right - left) * (index / span).coerceIn(0f, 1f),
                                y = bottom - (bottom - top) * (value / maximum).coerceIn(0f, 1f)
                            )
                        }
                    val currentPoints = points(series.current)
                    val previousPoints = previous.takeIf { it.isNotEmpty() }?.let(::points)
                    val currentStroke = Stroke(width = profile.strokeWidthDp.dp.toPx(), cap = StrokeCap.Round)
                    val previousStroke = Stroke(
                        width = (profile.strokeWidthDp * 0.7f).coerceAtLeast(1f).dp.toPx(),
                        pathEffect = PathEffect.dashPathEffect(
                            floatArrayOf(6.dp.toPx(), 5.dp.toPx())
                        ),
                        cap = StrokeCap.Butt
                    )
                    val barWidth = ((right - left) / (span + 1f)).coerceAtLeast(1f)
                    val currentPath = if (stepped) null else Path().apply {
                        currentPoints.firstOrNull()?.let { first ->
                            moveTo(first.x, first.y)
                            addSmoothCurve(currentPoints, minY = top, maxY = bottom)
                        }
                    }
                    val previousPath = if (stepped || previousPoints == null) null else Path().apply {
                        previousPoints.firstOrNull()?.let { first ->
                            moveTo(first.x, first.y)
                            addSmoothCurve(previousPoints, minY = top, maxY = bottom)
                        }
                    }
                    val areaPath = if (stepped || !fillArea || currentPoints.isEmpty()) {
                        null
                    } else {
                        Path().apply {
                            val first = currentPoints.first()
                            moveTo(first.x, bottom)
                            lineTo(first.x, first.y)
                            addSmoothCurve(currentPoints, minY = top, maxY = bottom)
                            lineTo(currentPoints.last().x, bottom)
                            close()
                        }
                    }
                    val areaBrush = Brush.verticalGradient(
                        listOf(palette.blue.copy(alpha = 0.24f), Color.Transparent)
                    )
                    onDrawBehind {
                        drawLine(palette.divider, Offset(left, bottom), Offset(right, bottom), 1f)
                        if (showCurrentMarker && series.isHourly) {
                            currentPoints.lastOrNull()?.let { current ->
                                drawLine(
                                    color = palette.faint.copy(alpha = 0.72f),
                                    start = Offset(current.x, top),
                                    end = Offset(current.x, bottom),
                                    strokeWidth = 1.dp.toPx(),
                                    pathEffect = PathEffect.dashPathEffect(
                                        floatArrayOf(4.dp.toPx(), 4.dp.toPx())
                                    )
                                )
                            }
                        }
                        if (stepped) {
                            previousPoints?.forEach { p ->
                                drawRect(
                                    color = palette.muted,
                                    topLeft = Offset(p.x - barWidth / 2f, p.y),
                                    size = Size(barWidth, (bottom - p.y).coerceAtLeast(0f)),
                                    style = Stroke(width = 1.dp.toPx())
                                )
                            }
                            currentPoints.forEach { p ->
                                drawRect(
                                    color = palette.text,
                                    topLeft = Offset(p.x - barWidth * 0.3f, p.y),
                                    size = Size(barWidth * 0.6f, (bottom - p.y).coerceAtLeast(0f))
                                )
                            }
                        } else {
                            previousPath?.let { drawPath(it, color = palette.muted, style = previousStroke) }
                            areaPath?.let { drawPath(it, brush = areaBrush) }
                            currentPath?.let { drawPath(it, color = palette.blue, style = currentStroke) }
                        }
                        if (showCurrentMarker && series.isHourly) {
                            currentPoints.lastOrNull()?.let { current ->
                                drawCircle(
                                    color = palette.blue,
                                    radius = 3.dp.toPx(),
                                    center = Offset(current.x, current.y)
                                )
                            }
                        }
                    }
                }
            }
    ) {
        if (emptyMessage != null && series.current.isEmpty()) {
            Text(
                emptyMessage,
                color = palette.muted,
                fontSize = AmbientFont.label,
                modifier = Modifier.align(Alignment.Center).padding(8.dp)
            )
        }
    }
}


@Composable
internal fun V2AmbientComparisonTable(
    palette: MobileV2Palette,
    stats: StatsData,
    modifier: Modifier = Modifier
) {
    val comparison = stats.comparison
    if (comparison == null) {
                Text(
            stringResource(R.string.ambient_previous_unavailable),
            color = palette.muted,
            fontSize = AmbientFont.bodyLarge,
            modifier = modifier
        )
        return
    }
    val context = LocalContext.current
    val costMasked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    val presentation = comparisonKindPresentation(comparison.window.kind)
    val rows = listOf(
                        Triple(
                    R.string.ambient_metric_effective_tokens,
            v2FormatTokens(comparison.current.summary.effectiveTokens) to
                v2FormatTokens(comparison.previous.summary.effectiveTokens),
            deltaPresentation(comparison.delta.tokens)
        ),
                        Triple(
                    R.string.ambient_metric_cost,
            v2FormatMoney(context, comparison.current.summary.totalCost, costMasked, currency) to
                v2FormatMoney(context, comparison.previous.summary.totalCost, costMasked, currency),
            deltaPresentation(comparison.delta.cost)
        ),
                        Triple(
                    R.string.hero_metric_records,
            v2FormatNumber(comparison.current.summary.totalRequests) to
                v2FormatNumber(comparison.previous.summary.totalRequests),
            deltaPresentation(comparison.delta.requests)
        )
    )
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row {
            Text(
                stringResource(presentation.windowLabelRes),
                color = palette.faint,
                fontSize = AmbientFont.small,
                fontFamily = FontFamily.Monospace,
                modifier = Modifier.weight(1.2f)
            )
            Text(
                                                stringResource(R.string.ambient_period_current_short),
                color = palette.faint,
                fontSize = AmbientFont.small,
                style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS),
                textAlign = TextAlign.End,
                modifier = Modifier.weight(1f)
            )
            Text(
                                                stringResource(R.string.ambient_period_previous_short),
                color = palette.faint,
                fontSize = AmbientFont.small,
                style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS),
                textAlign = TextAlign.End,
                modifier = Modifier.weight(1f)
            )
            Text(
                "Δ",
                color = palette.faint,
                fontSize = AmbientFont.small,
                fontFamily = FontFamily.Monospace,
                textAlign = TextAlign.End,
                modifier = Modifier.weight(0.9f)
            )
        }
                        rows.forEach { (labelRes, values, delta) ->
                    // `semantics { }` 不是 composable：标签先取成字符串，整句也先在资源里算好（ADR-ARCH-272）。
                    val labelText = context.getString(labelRes)
                    val rowA11y = context.getString(
                        R.string.ambient_row_a11y,
                        labelText,
                        values.first,
                        values.second,
                        delta.render(LocalContext.current.resources)
                    )
                    Row(Modifier.semantics { contentDescription = rowA11y }) {
                        Text(
                            labelText,
                    color = palette.muted,
                    fontSize = AmbientFont.bodyLarge,
                    style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS),
                    modifier = Modifier.weight(1.2f)
                )
                Text(
                    values.first,
                    color = palette.text,
                    fontSize = AmbientFont.bodyLarge,
                    fontFamily = FontFamily.Monospace,
                    textAlign = TextAlign.End,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    values.second,
                    color = palette.muted,
                    fontSize = AmbientFont.bodyLarge,
                    fontFamily = FontFamily.Monospace,
                    textAlign = TextAlign.End,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    delta.render(LocalContext.current.resources),
                    color = palette.deltaColor(delta.tone),
                    fontSize = AmbientFont.bodyLarge,
                    fontFamily = FontFamily.Monospace,
                    textAlign = TextAlign.End,
                    maxLines = 1,
                    modifier = Modifier.weight(0.9f)
                )
            }
        }
    }
}

@Composable
internal fun V2AmbientFreshnessFooter(
    palette: MobileV2Palette,
    state: DashboardUiState,
    profile: AmbientRenderProfile,
    modifier: Modifier = Modifier
) {
    val quota = state.quota as? QuotaUiState.Available
    val res = LocalContext.current.resources
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
                        stringResource(R.string.ambient_freshness),
            color = palette.faint,
            fontSize = AmbientFont.small,
            fontWeight = FontWeight.Bold,
            letterSpacing = 1.6.sp,
            style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS)
        )
        Text(
                        if (state.showingCachedData) {
                res.getString(
                    R.string.ambient_board_time_cached,
                    v2ShortDateTime(state.lastUpdatedEpochMillis?.let { Instant.ofEpochMilli(it).toString() }, res)
                )
            } else {
                res.getString(
                    R.string.ambient_board_time,
                    v2ShortDateTime(state.lastUpdatedEpochMillis?.let { Instant.ofEpochMilli(it).toString() }, res)
                )
            },
            color = palette.muted,
            fontSize = AmbientFont.body,
            style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS)
        )
        if (quota == null) {
                        Text(
                stringResource(R.string.ambient_quota_unsynced_reference),
                color = palette.muted,
                fontSize = AmbientFont.body
            )
        } else {
            quota.snapshot.providers.orderedQuotaProvidersForDisplay().forEach { provider ->
                val observedAt = provider.windows.minOfOrNull { it.observedAt }
                Text(
                    "${provider.renderDisplayName(res)} · ${provider.status.renderLabel(res)} · ${v2ShortDateTime(observedAt, res)}",
                    color = palette.muted,
                    fontSize = AmbientFont.body,
                    style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (quota.showingCachedData) {
                                Text(
                    stringResource(R.string.ambient_quota_cached_label),
                    color = palette.faint,
                    fontSize = AmbientFont.small
                )
            }
        }
    }
}


@Composable
internal fun V2JeidorfWordmark(
    palette: MobileV2Palette,
    compact: Boolean = false
) {
            val shape = RoundedCornerShape(topStart = 2.dp, topEnd = 9.dp, bottomEnd = 2.dp, bottomStart = 9.dp)
        val accent = if (palette.isEInk) palette.text else palette.blue
        val signatureA11y = LocalContext.current.resources.getString(R.string.ambient_signature_a11y)
    Box(
        modifier = Modifier
            .clip(shape)
            .background(Color.Transparent)
            .border(if (palette.isEInk) 1.5.dp else 0.75.dp, accent, shape)
            .padding(horizontal = if (compact) 8.dp else 10.dp, vertical = if (compact) 3.dp else 5.dp)
            .semantics { contentDescription = signatureA11y },
        contentAlignment = Alignment.Center
    ) {
        Text(
            "JEIDORF",
            color = accent,
            style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS),
            fontWeight = FontWeight.Bold,
            fontSize = if (compact) AmbientFont.small else AmbientFont.body,
            letterSpacing = if (compact) 1.2.sp else 1.8.sp
        )
    }
}

/**
 * 按渲染策略给容器加底：报纸式排版只描边，其余用表面色填充；圆角与描边粗细都取自 profile。
 *
 * `V2AmbientMetricTriple` 与额度窗口卡片此前各写一份逐字相同的七行。
 * 这段是「墨水屏不许用实心填充」这条物理约束在容器上的落点——写错不会报错，
 * 只会在 1bit 屏上渲染出一片糊掉的色块。
 *
 * 刻意不放在 `AmbientMode.kt`：那里明确写了不依赖 Compose（好让渲染策略能在 JVM 单测里穷举），
 * 而这个扩展需要 `Modifier` 与 `RoundedCornerShape`。
 */
internal fun Modifier.ambientContainerFill(
    profile: AmbientRenderProfile,
    palette: MobileV2Palette
): Modifier {
    val shape = RoundedCornerShape(profile.cornerRadiusDp.dp)
    return this
        .clip(shape)
        .then(
            if (profile.fillPolicy == FillPolicy.Outline) {
                Modifier.border(profile.strokeWidthDp.dp, palette.divider, shape)
            } else {
                Modifier.background(palette.surface)
            }
        )
}
