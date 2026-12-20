package com.jeidorf.tokenledger.mobile

import kotlin.math.atan2
import kotlin.math.roundToInt
import kotlin.math.sqrt

// 图表交互几何：热力格命中、环形扇区命中、tooltip 贴边、桶切分。
//
// 从 `LedgerUiLogic.kt` 拆出。全是纯几何计算（坐标 ↔ 数据索引），与文案无关，
// 因此可以脱离 Compose 直接测。

internal fun filterModelsForTool(
    allModels: List<ModelStat>,
    visibleModelsFallback: List<ModelStat>,
    selectedTool: ToolStat?
): List<ModelStat> {
    if (selectedTool != null) {
        val toolModelNames = selectedTool.models.keys
        return allModels.filter { it.name in toolModelNames }
    }
    return visibleModelsFallback
}

internal fun trendSeriesBuckets(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>
): List<String> {
    if (comparison != null && comparison.current.series.isNotEmpty()) {
        return comparison.current.series.map { it.bucket }
    }
    return fallback.map { it.date }
}

internal fun shouldAnchorTooltipToRight(touchX: Float, chartWidth: Float): Boolean {
    return touchX < chartWidth * 0.5f
}

internal fun heatmapCellAtPosition(
    x: Float,
    y: Float,
    widthPx: Float,
    heightPx: Float,
    columns: Int,
    rows: Int = 7,
    gapPx: Float = 2f
): Pair<Int, Int>? {
    if (columns <= 0 || rows <= 0 || widthPx <= 0f || heightPx <= 0f) return null
    if (x < 0f || y < 0f || x >= widthPx || y >= heightPx) return null
    val cellWidth = ((widthPx - gapPx * (columns - 1)) / columns).coerceAtLeast(1f)
    val cellHeight = ((heightPx - gapPx * (rows - 1)) / rows).coerceAtLeast(1f)
    val col = (x / (cellWidth + gapPx)).toInt()
    val row = (y / (cellHeight + gapPx)).toInt()
    return if (col in 0 until columns && row in 0 until rows) col to row else null
}

internal data class DonutSegment(val sourceIndex: Int?, val value: Long, val startDegrees: Float, val sweepDegrees: Float, val fraction: Double)
internal data class DonutPresentation(val total: Long, val segments: List<DonutSegment>, val valid: Boolean) {
    fun selected(index: Int?): DonutSegment? = index?.let { target -> segments.firstOrNull { it.sourceIndex == target } }
}

/** A single full-response denominator governs arcs, hit testing and selected readings. */
internal fun donutPresentation(values: List<Long>, total: Long): DonutPresentation {
    if (total < 0 || values.any { it < 0 }) return DonutPresentation(total, emptyList(), false)
    var shown = 0L
    for (value in values) {
        if (value > total - shown) return DonutPresentation(total, emptyList(), false)
        shown += value
    }
    if (total == 0L) return DonutPresentation(0, emptyList(), true)
    var start = -90f
    val segments = buildList {
        fun append(index: Int?, value: Long) {
            if (value == 0L) return
            val fraction = value.toDouble() / total.toDouble()
            val sweep = (360.0 * fraction).toFloat()
            add(DonutSegment(index, value, start, sweep, fraction))
            start += sweep
        }
        values.forEachIndexed { index, value -> append(index, value) }
        append(null, total - shown)
    }
    return DonutPresentation(total, segments, true)
}

internal fun donutSegmentAtOffset(presentation: DonutPresentation, x: Float, y: Float, size: Float, ringWidth: Float): Int? {
    if (!presentation.valid || size <= 0f || ringWidth <= 0f) return null
    val dx = x - size / 2f
    val dy = y - size / 2f
    val distance = sqrt(dx * dx + dy * dy)
    if (distance > size / 2f || distance < (size / 2f - ringWidth).coerceAtLeast(0f)) return null
    var angle = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
    if (angle < -90f) angle += 360f
    return presentation.segments.firstOrNull { angle >= it.startDegrees && angle < it.startDegrees + it.sweepDegrees }?.sourceIndex
}

internal fun donutSliceAtOffset(
    touchX: Float,
    touchY: Float,
    sizePx: Float,
    values: List<Long>,
    startAngleOffset: Float = -90f
): Int? {
    if (values.isEmpty() || sizePx <= 0f) return null
    val total = values.sum().coerceAtLeast(1L)
    val centerX = sizePx / 2f
    val centerY = sizePx / 2f
    val dx = touchX - centerX
    val dy = touchY - centerY
    val dist = sqrt(dx * dx + dy * dy)
    val outerRadius = sizePx / 2f
    if (dist > outerRadius * 1.2f || dist < outerRadius * 0.2f) return null

    var angle = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
    var normalized = (angle - startAngleOffset) % 360f
    if (normalized < 0f) normalized += 360f

    var currentAngle = 0f
    for (i in values.indices) {
        val sweep = 360f * values[i] / total
        if (normalized >= currentAngle && normalized < currentAngle + sweep) {
            return i
        }
        currentAngle += sweep
    }
    return values.lastIndex
}

internal fun donutSliceAtOffsetDouble(
    touchX: Float,
    touchY: Float,
    sizePx: Float,
    values: List<Double>,
    startAngleOffset: Float = -90f
): Int? {
    if (values.isEmpty() || sizePx <= 0f) return null
    val total = values.sum().coerceAtLeast(0.0001)
    val centerX = sizePx / 2f
    val centerY = sizePx / 2f
    val dx = touchX - centerX
    val dy = touchY - centerY
    val dist = sqrt(dx * dx + dy * dy)
    val outerRadius = sizePx / 2f
    if (dist > outerRadius * 1.2f || dist < outerRadius * 0.2f) return null

    var angle = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
    var normalized = (angle - startAngleOffset) % 360f
    if (normalized < 0f) normalized += 360f

    var currentAngle = 0f
    for (i in values.indices) {
        val sweep = (360f * values[i] / total).toFloat()
        if (normalized >= currentAngle && normalized < currentAngle + sweep) {
            return i
        }
        currentAngle += sweep
    }
    return values.lastIndex
}

internal fun isLandscapeOrCompactHeight(screenHeightDp: Int): Boolean = screenHeightDp < 500
