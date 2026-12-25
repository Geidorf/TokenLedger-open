package com.jeidorf.tokenledger.mobile.ui.charts

import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatAxisMoney
import com.jeidorf.tokenledger.mobile.LocalCnyExchangeRate
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.SmoothCurvePoint
import com.jeidorf.tokenledger.mobile.TrendPoint
import com.jeidorf.tokenledger.mobile.UsageComparison
import com.jeidorf.tokenledger.mobile.addSmoothCurve
import com.jeidorf.tokenledger.mobile.buildSmoothAreaPath
import com.jeidorf.tokenledger.mobile.formatInteger
import com.jeidorf.tokenledger.mobile.formatScrubAccessibilityDescription
import com.jeidorf.tokenledger.mobile.formatTrendAnchorLabel
import com.jeidorf.tokenledger.mobile.metricSeriesValues
import com.jeidorf.tokenledger.mobile.paddedChartMaximum
import com.jeidorf.tokenledger.mobile.scrubIndexForPosition
import com.jeidorf.tokenledger.mobile.scrubReadout
import com.jeidorf.tokenledger.mobile.sharedTrendSlotCount
import com.jeidorf.tokenledger.mobile.trendAvailabilityMessage
import com.jeidorf.tokenledger.mobile.trendChartPoints
import com.jeidorf.tokenledger.mobile.trendSeriesBuckets
import com.jeidorf.tokenledger.mobile.trendTableValue
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Outgoing
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import kotlin.math.max
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.pluralQuantity

@Composable
internal fun V2TrendChart(
    palette: MobileV2Palette,
    comparison: UsageComparison?,
    fallback: List<TrendPoint>,
    modifier: Modifier,
    compact: Boolean,
    normalizeRange: Boolean = false,
    metricMode: ReportMetricMode = ReportMetricMode.Tokens,
    isCostMasked: Boolean = false,
    currency: CurrencyUnit = CurrencyUnit.DEFAULT,
    interactive: Boolean = false,
    honestEmptyState: Boolean = false,
    /** 图上这份数据回答的是哪个查询：换了查询读数就收起来，同一个查询的后台刷新接着读。 */
    readingKey: Any? = null,
    /** 待机屏与摆件传 false：换了数据直接就是新图。 */
    animateChanges: Boolean = true,
    onOpenBucket: ((String, InsightPane) -> Unit)? = null
) {
    val externalAnchors = honestEmptyState && (LocalDensity.current.fontScale >= 1.5f || LocalConfiguration.current.screenWidthDp < 360)
    val numericAxisWidth = if (externalAnchors) 88.dp else if (metricMode == ReportMetricMode.Cost) (80f * LocalDensity.current.fontScale).dp else (48f * LocalDensity.current.fontScale).dp
    // 坐标文字跟随系统字号放大；18dp 固定槽在 200% 时会裁掉字形下沿。
    val horizontalAxisHeight = (18f * LocalDensity.current.fontScale).dp
    val chartBottomInset = if (externalAnchors) 8.dp else horizontalAxisHeight + 4.dp
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var reading by remember(readingKey, metricMode) { mutableStateOf<TrendReading?>(null) }

    val chartData = remember(comparison, fallback, metricMode) {
        metricSeriesValues(comparison, fallback, metricMode)
    }
    val current = chartData.first
    val previous = chartData.second
    val emptyMessage = trendAvailabilityMessage(
        comparison, fallback, metricMode, ResourceTextLookup(LocalContext.current.resources)
    )
    val slotCount = sharedTrendSlotCount(current.size, previous.size)
    val axisLabels = remember(comparison, fallback, honestEmptyState) {
        if (honestEmptyState && comparison != null) (0 until max(comparison.current.series.size, comparison.previous.series.size)).map {
            comparison.current.series.getOrNull(it)?.bucket ?: comparison.previous.series[it].bucket
        } else trendSeriesBuckets(comparison, fallback)
    }
    val maximum = remember(current, previous, normalizeRange) {
        paddedChartMaximum(
            current + previous,
            headroomFraction = if (normalizeRange) 0.14f else 0.12f
        )
    }
    val plot = TrendPlot(
        current = current,
        previous = previous,
        slots = slotCount,
        maximum = maximum,
        metric = metricMode,
        start = if (compact) 0.dp else 8.dp,
        end = if (compact) 0.dp else numericAxisWidth + 12.dp,
        bottom = if (compact) 8.dp else chartBottomInset,
        stroke = if (compact) 2.4.dp else 2.7.dp
    )
    val outgoing = rememberV2Outgoing(palette, plot, animateChanges)

    // `remember { }` 里不能调 composable：口径名与取文本通道先算好（ADR-ARCH-263 的坑）。
    val chartRes = LocalContext.current.resources
    val metricLabel = metricMode.renderLabel(chartRes)
    val look = ResourceTextLookup(chartRes)
    val exchangeRate = LocalCnyExchangeRate.current
    val scrubIndex = reading?.indexIn(axisLabels)
    val readout = remember(comparison, fallback, scrubIndex, honestEmptyState, metricMode) {
        scrubIndex?.let { index -> scrubReadout(comparison, fallback, index, honestEmptyState, metricMode) }
    }

    val description = remember(
        comparison, fallback, current, previous, metricMode, readout, isCostMasked, currency, exchangeRate, honestEmptyState, look
    ) {
        if (readout != null) {
            formatScrubAccessibilityDescription(
                readout,
                metricMode,
                exchangeRate = exchangeRate,
                isCostMasked = isCostMasked,
                currency = currency,
                look = look
            )
        } else if (honestEmptyState) {
            val peak = comparison?.current?.series?.maxByOrNull {
                if (metricMode == ReportMetricMode.Tokens) it.tokens.toDouble() else it.cost
            }
            val fallbackPeak = if (comparison == null && metricMode == ReportMetricMode.Tokens)
                fallback.maxByOrNull { it.values.filterKeys { key -> !key.startsWith("__") }.values.sum() } else null
            listOfNotNull(emptyMessage,
                peak?.let {
                    look.count(
                        R.plurals.trend_peak_a11y,
                        pluralQuantity(it.requests),
                        it.bucket,
                        trendTableValue(it, metricMode, currency, exchangeRate, isCostMasked, look),
                        formatInteger(it.requests)
                    )
                },
                fallbackPeak?.let {
                    look.count(
                        R.plurals.trend_peak_a11y,
                        pluralQuantity(it.requests),
                        it.date,
                        look.text(
                            R.string.trend_tokens_value,
                            formatInteger(it.values.filterKeys { key -> !key.startsWith("__") }.values.sum())
                        ),
                        formatInteger(it.requests)
                    )
                }
            ).joinToString(look.text(R.string.trend_clause_separator))
        } else {
            buildString {
                append(look.text(R.string.trend_smooth_prefix, metricLabel))
                append(current.size)
                append(look.text(R.string.trend_points_suffix))
                if (previous.isNotEmpty()) {
                    append(look.text(R.string.trend_previous_points, previous.size))
                }
                current.maxOrNull()?.let {
                    val formatted = if (metricMode == ReportMetricMode.Tokens) {
                        v2FormatTokens(it.toLong())
                    } else {
                        v2FormatMoney(context, it.toDouble(), isCostMasked, currency, exchangeRate = exchangeRate)
                    }
                    append(look.text(R.string.trend_peak_suffix, formatted))
                }
            }
        }
    }

    // 整个记住：手指划过一格只重画读数标记（[reading] 在绘制时才读），曲线不重算。
    val drawing = remember(palette, plot, axisLabels, readingKey) {
        Modifier.v2TrendPlot(palette, plot, grid = !compact) { reading?.indexIn(axisLabels) }
    }
    val liveLabels by rememberUpdatedState(axisLabels)
    val livePlot by rememberUpdatedState(plot)
    val gestureModifier = if (interactive && current.isNotEmpty()) {
        Modifier.pointerInput(readingKey, metricMode) {
            detectTrendReading(
                now = { reading },
                at = { x ->
                    scrubIndexForPosition(
                        x, size.width.toFloat(), livePlot.slots, livePlot.start.toPx(), livePlot.end.toPx()
                    )?.let { index -> liveLabels.getOrNull(index)?.let { TrendReading(index, it) } }
                }
            ) { next, dragging ->
                if (next != reading) {
                    // 只有手指不抬、划过一格又一格的时候震：那时眼睛在看曲线，靠手感数格子。点一下不用再说一遍。
                    if (dragging && next != null) {
                        runCatching { haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
                    }
                    reading = next
                }
            }
        }
    } else Modifier

    Column(Modifier.fillMaxWidth()) {
        Box(modifier = modifier) {
            Box(
                modifier = Modifier.matchParentSize()
                    .then(gestureModifier)
                    .semantics {
                        contentDescription = description
                        if (readout != null) {
                            liveRegion = LiveRegionMode.Polite
                        }
                    }
                    .then(drawing)
            ) {
                outgoing.value?.let { old ->
                    Box(Modifier.matchParentSize().graphicsLayer { alpha = outgoing.alpha }.v2TrendPlot(palette, old))
                }
                if (emptyMessage != null && current.isEmpty()) {
                    Text(
                        emptyMessage,
                        color = palette.muted,
                        fontSize = LedgerFont.label,
                        modifier = Modifier.align(Alignment.Center).padding(8.dp)
                    )
                }
                if (!compact && current.isNotEmpty()) {
                    Column(
                        Modifier
                            .align(Alignment.TopEnd)
                            .fillMaxHeight()
                            .width(numericAxisWidth)
                            .padding(top = 6.dp, bottom = chartBottomInset),
                        verticalArrangement = Arrangement.SpaceBetween,
                        horizontalAlignment = Alignment.End
                    ) {
                        val maxLabel = if (metricMode == ReportMetricMode.Tokens) {
                            v2FormatTokens(maximum.toLong())
                        } else {
                            v2FormatAxisMoney(context, maximum.toDouble(), isCostMasked, currency, exchangeRate)
                        }
                        Text(maxLabel, color = palette.faint, fontSize = LedgerFont.caption, maxLines = 1, softWrap = false)
                        val middleLabel = if (metricMode == ReportMetricMode.Tokens) v2FormatTokens((maximum / 2).toLong()) else v2FormatAxisMoney(context, (maximum / 2).toDouble(), isCostMasked, currency, exchangeRate)
                        Text(middleLabel, color = palette.faint, fontSize = LedgerFont.caption, maxLines = 1)
                        Text("0", color = palette.faint, fontSize = LedgerFont.caption)
                    }

                    if (!externalAnchors && current.isNotEmpty() && axisLabels.isNotEmpty()) {
                        val startAnchor = axisLabels.firstOrNull()?.let(::formatTrendAnchorLabel).orEmpty()
                        val endAnchor = if (axisLabels.size > 1) axisLabels.last().let(::formatTrendAnchorLabel) else ""
                        val midAnchor = if (axisLabels.size > 2) axisLabels[axisLabels.size / 2].let(::formatTrendAnchorLabel) else ""

                        Box(
                            modifier = Modifier
                                .align(Alignment.BottomStart)
                                .fillMaxWidth()
                                .height(horizontalAxisHeight)
                                .padding(start = 8.dp, end = numericAxisWidth + 12.dp)
                        ) {
                            if (startAnchor.isNotEmpty()) {
                                Text(
                                    text = startAnchor,
                                    color = palette.muted,
                                    fontSize = LedgerFont.caption,
                                    modifier = Modifier.align(Alignment.CenterStart)
                                )
                            }
                            if (midAnchor.isNotEmpty()) {
                                Text(
                                    text = midAnchor,
                                    color = palette.muted,
                                    fontSize = LedgerFont.caption,
                                    modifier = Modifier.align(Alignment.Center)
                                )
                            }
                            if (endAnchor.isNotEmpty()) {
                                Text(
                                    text = endAnchor,
                                    color = palette.muted,
                                    fontSize = LedgerFont.caption,
                                    modifier = Modifier.align(Alignment.CenterEnd)
                                )
                            }
                        }
                    }
                }
            }

            if (interactive) {
                V2TrendReadout(
                    palette, readout, slotCount, metricMode, isCostMasked, currency,
                    edges = PaddingValues(
                        start = if (compact) 6.dp else 10.dp,
                        top = 6.dp,
                        end = if (compact) 6.dp else (numericAxisWidth + 8.dp),
                        bottom = 6.dp
                    ),
                    modifier = Modifier.align(Alignment.TopStart),
                    onOpenBucket = onOpenBucket
                )
            }
        }
    }
}

internal fun trendLineColor(palette: MobileV2Palette, metric: ReportMetricMode): Color =
    if (metric == ReportMetricMode.Cost && !palette.isEInk) palette.amber else palette.blue

/**
 * 图上画着的两条线，连同它们自己的坐标和四边留白。换了数据、换了指标就是另一张图；
 * 颜色不算在内，换主题还是同一张。
 */
private data class TrendPlot(
    val current: List<Float>,
    val previous: List<Float>,
    val slots: Int,
    val maximum: Float,
    val metric: ReportMetricMode,
    val start: Dp,
    val end: Dp,
    val bottom: Dp,
    val stroke: Dp
)

/** 把一张图画在后面。[grid] 是横向网格；[readingAt] 是正在读第几格，只在绘制阶段读。 */
private fun Modifier.v2TrendPlot(
    palette: MobileV2Palette,
    plot: TrendPlot,
    grid: Boolean = false,
    readingAt: () -> Int? = { null }
): Modifier = drawWithCache {
    if (plot.current.isEmpty()) return@drawWithCache onDrawBehind { }
    val lineColor = trendLineColor(palette, plot.metric)
    val left = plot.start.toPx()
    val right = size.width - plot.end.toPx()
    val top = 8.dp.toPx()
    val bottom = size.height - plot.bottom.toPx()
    fun points(values: List<Float>): List<SmoothCurvePoint> =
        trendChartPoints(values, plot.slots, left, right, top, bottom, minimum = 0f, maximum = plot.maximum)
    fun curve(points: List<SmoothCurvePoint>) = Path().apply {
        points.firstOrNull()?.let { first ->
            moveTo(first.x, first.y)
            addSmoothCurve(points, minY = top, maxY = bottom)
        }
    }
    val currentPoints = points(plot.current)
    val currentPath = curve(currentPoints)
    val previousPoints = points(plot.previous)
    val previousPath = if (previousPoints.isNotEmpty()) curve(previousPoints) else null
    val areaPath = if (palette.isEInk) null
    else buildSmoothAreaPath(currentPoints, baselineY = bottom, minY = top, maxY = bottom)
    val areaBrush = Brush.verticalGradient(
        colorStops = arrayOf(
            0.0f to lineColor.copy(alpha = 0.22f),
            0.5f to lineColor.copy(alpha = 0.08f),
            0.85f to lineColor.copy(alpha = 0.02f),
            1.0f to Color.Transparent
        ),
        startY = top,
        endY = bottom
    )
    val gridStroke = Stroke(
        width = 1.dp.toPx(),
        pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 4.dp.toPx())),
        cap = StrokeCap.Round
    )
    val gridColor = if (palette.isEInk) palette.divider else palette.outlineVariant
    val previousStroke = Stroke(
        width = 1.4.dp.toPx(),
        pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx())),
        cap = StrokeCap.Round
    )
    val currentStroke = Stroke(width = plot.stroke.toPx(), cap = StrokeCap.Round)
    val scrubDashStroke = Stroke(
        width = 1.2.dp.toPx(),
        pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())),
        cap = StrokeCap.Round
    )
    val scrubLineColor = if (palette.isEInk) palette.divider else lineColor.copy(alpha = 0.5f)
    val prevOuterRadius = 4.dp.toPx()
    val prevInnerRadius = 2.8.dp.toPx()
    val scrubHaloRadius = 12.dp.toPx()
    val scrubOuterRadius = 6.5.dp.toPx()
    val scrubSpacerRadius = 4.5.dp.toPx()
    val scrubInnerRadius = 2.dp.toPx()

    onDrawBehind {
        if (grid) {
            repeat(3) { index ->
                val y = top + (bottom - top) * index / 2f
                drawLine(
                    color = gridColor,
                    start = Offset(left, y),
                    end = Offset(right, y),
                    strokeWidth = gridStroke.width,
                    pathEffect = gridStroke.pathEffect,
                    cap = gridStroke.cap
                )
            }
        }
        previousPath?.let { drawPath(it, color = palette.muted, style = previousStroke) }
        areaPath?.let { drawPath(it, brush = areaBrush) }
        drawPath(currentPath, color = lineColor, style = currentStroke)
        // 一个桶只有 moveTo、没有线段。用空心/实心点标明真实采样，不延长为虚构曲线。
        previousPoints.singleOrNull()?.let { point ->
            drawCircle(palette.muted, prevOuterRadius, Offset(point.x, point.y))
            drawCircle(palette.surface, prevInnerRadius, Offset(point.x, point.y))
        }
        currentPoints.singleOrNull()?.let { point ->
            drawCircle(lineColor, prevInnerRadius, Offset(point.x, point.y))
        }

        val scrubbed = readingAt()
        if (scrubbed != null && scrubbed in currentPoints.indices) {
            val scrubPt = currentPoints[scrubbed]
            drawLine(
                color = scrubLineColor,
                start = Offset(scrubPt.x, top),
                end = Offset(scrubPt.x, bottom),
                strokeWidth = scrubDashStroke.width,
                pathEffect = scrubDashStroke.pathEffect,
                cap = scrubDashStroke.cap
            )
            previousPoints.getOrNull(scrubbed)?.let { prevPt ->
                drawCircle(color = palette.surface, radius = prevOuterRadius, center = Offset(prevPt.x, prevPt.y))
                drawCircle(color = palette.muted, radius = prevInnerRadius, center = Offset(prevPt.x, prevPt.y))
            }
            if (!palette.isEInk) {
                drawCircle(color = lineColor.copy(alpha = 0.25f), radius = scrubHaloRadius, center = Offset(scrubPt.x, scrubPt.y))
            }
            drawCircle(color = lineColor, radius = scrubOuterRadius, center = Offset(scrubPt.x, scrubPt.y))
            drawCircle(color = palette.surface, radius = scrubSpacerRadius, center = Offset(scrubPt.x, scrubPt.y))
            drawCircle(
                color = if (palette.isEInk) Color.Black else Color.White,
                radius = scrubInnerRadius,
                center = Offset(scrubPt.x, scrubPt.y)
            )
        }
    }
}
