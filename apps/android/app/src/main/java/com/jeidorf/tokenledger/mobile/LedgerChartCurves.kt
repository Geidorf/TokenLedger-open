package com.jeidorf.tokenledger.mobile

import androidx.compose.ui.graphics.Path
import kotlin.math.atan2
import kotlin.math.roundToInt
import kotlin.math.sqrt

// 图表曲线数学：单调三次插值、Catmull-Rom 平滑、路径构建。
//
// 从 `LedgerUiLogic.kt` 拆出的第三块。与桌面壁纸的 `wallpaper/curve.rs` 是同一条规则的两端实现：
// **插值不得在数据点之间制造假峰**，否则用户会看到一条不存在的趋势。
//
// 同包顶层函数之间不需要 import，所以拆出来对调用方零改动。

internal data class SmoothCurvePoint(val x: Float, val y: Float)

internal data class SmoothCurveSegment(
    val start: SmoothCurvePoint,
    val control1: SmoothCurvePoint,
    val control2: SmoothCurvePoint,
    val end: SmoothCurvePoint
)

/**
 * Streams Fritsch-Carlson monotone cubic spline segments directly to [consumer] without
 * allocating intermediate [SmoothCurveSegment] or [SmoothCurvePoint] wrapper objects.
 *
 * Hermite derivatives are initialized and constrained via Fritsch-Carlson conditions
 * so that within any monotonic interval, Bézier control points never overshoot adjacent
 * endpoints (zero-overshoot guarantee).
 */
internal inline fun streamMonotoneCubicSegments(
    points: List<SmoothCurvePoint>,
    tension: Float = 1.0f,
    minY: Float = Float.NEGATIVE_INFINITY,
    maxY: Float = Float.POSITIVE_INFINITY,
    consumer: (c1x: Float, c1y: Float, c2x: Float, c2y: Float, endX: Float, endY: Float) -> Unit
) {
    val n = points.size
    if (n < 2) return

    val deltas = FloatArray(n - 1)
    val h = FloatArray(n - 1)
    for (i in 0 until n - 1) {
        val dx = points[i + 1].x - points[i].x
        val dy = points[i + 1].y - points[i].y
        h[i] = dx
        deltas[i] = if (dx > 0f) dy / dx else 0f
    }

    val d = FloatArray(n)
    for (i in 1 until n - 1) {
        val d0 = deltas[i - 1]
        val d1 = deltas[i]
        if (d0 * d1 <= 0f) {
            d[i] = 0f
        } else {
            val h0 = h[i - 1]
            val h1 = h[i]
            val sumH = h0 + h1
            d[i] = if (sumH > 0f) (h1 * d0 + h0 * d1) / sumH else 0f
        }
    }
    d[0] = deltas[0]
    d[n - 1] = deltas[n - 2]

    val t = tension.coerceIn(0f, 1f)
    for (i in 0 until n - 1) {
        val p0 = points[i]
        val p1 = points[i + 1]
        val dx = h[i]
        val delta = deltas[i]

        if (dx <= 0f) {
            val c1y = p0.y.coerceIn(minY, maxY)
            val c2y = p1.y.coerceIn(minY, maxY)
            consumer(p0.x, c1y, p1.x, c2y, p1.x, p1.y)
            continue
        }

        var m0 = d[i]
        var m1 = d[i + 1]

        if (delta == 0f) {
            m0 = 0f
            m1 = 0f
        } else {
            var alpha = m0 / delta
            var beta = m1 / delta
            if (alpha < 0f) {
                alpha = 0f
                m0 = 0f
            }
            if (beta < 0f) {
                beta = 0f
                m1 = 0f
            }
            val sumSq = alpha * alpha + beta * beta
            if (sumSq > 9f) {
                val tau = 3f / kotlin.math.sqrt(sumSq)
                m0 = tau * alpha * delta
                m1 = tau * beta * delta
            }
        }

        val pMin = minOf(p0.y, p1.y)
        val pMax = maxOf(p0.y, p1.y)
        var c1y = (p0.y + (m0 * dx / 3f) * t).coerceIn(pMin, pMax)
        var c2y = (p1.y - (m1 * dx / 3f) * t).coerceIn(pMin, pMax)

        if (minY <= maxY) {
            c1y = c1y.coerceIn(minY, maxY)
            c2y = c2y.coerceIn(minY, maxY)
        }

        val c1x = p0.x + (dx / 3f) * t
        val c2x = p1.x - (dx / 3f) * t

        consumer(c1x, c1y, c2x, c2y, p1.x, p1.y)
    }
}

/**
 * Streams cubic curve control and endpoint coordinates directly to [consumer]
 * without allocating intermediate [SmoothCurveSegment] or [SmoothCurvePoint] wrapper objects.
 * Delegates to [streamMonotoneCubicSegments] to guarantee zero overshoot.
 */
internal inline fun streamSmoothCurveSegments(
    points: List<SmoothCurvePoint>,
    tension: Float = 1.0f,
    minY: Float = Float.NEGATIVE_INFINITY,
    maxY: Float = Float.POSITIVE_INFINITY,
    consumer: (c1x: Float, c1y: Float, c2x: Float, c2y: Float, endX: Float, endY: Float) -> Unit
) {
    streamMonotoneCubicSegments(points, tension, minY, maxY, consumer)
}

/**
 * Appends Fritsch-Carlson monotone cubic Bézier curve segments to this [Path] from [points]
 * without allocating intermediate objects.
 */
internal fun Path.addMonotoneCubicCurve(
    points: List<SmoothCurvePoint>,
    tension: Float = 1.0f,
    minY: Float = Float.NEGATIVE_INFINITY,
    maxY: Float = Float.POSITIVE_INFINITY
) {
    streamMonotoneCubicSegments(points, tension, minY, maxY) { c1x, c1y, c2x, c2y, endX, endY ->
        cubicTo(c1x, c1y, c2x, c2y, endX, endY)
    }
}

/**
 * Directly appends cubic Bézier curve segments to this [Path] from [points]
 * without allocating intermediate objects.
 *
 * Note: The caller should invoke [Path.moveTo] to the initial point before calling this.
 */
internal fun Path.addSmoothCurve(
    points: List<SmoothCurvePoint>,
    tension: Float = 1.0f,
    minY: Float = Float.NEGATIVE_INFINITY,
    maxY: Float = Float.POSITIVE_INFINITY
) {
    addMonotoneCubicCurve(points, tension, minY, maxY)
}

/**
 * Constructs or populates a [Path] with cubic Bézier curves connecting [points].
 */
internal fun buildSmoothCurvePath(
    points: List<SmoothCurvePoint>,
    tension: Float = 1.0f,
    minY: Float = Float.NEGATIVE_INFINITY,
    maxY: Float = Float.POSITIVE_INFINITY,
    destination: Path = Path()
): Path {
    if (points.isEmpty()) return destination
    destination.moveTo(points.first().x, points.first().y)
    destination.addSmoothCurve(points, tension, minY, maxY)
    return destination
}

/**
 * Converts sampled values to a Fritsch-Carlson monotone cubic curve. Control-point Y values
 * are clamped to the chart bounds so a sharp peak cannot make the rendered curve overshoot its data region.
 */
internal fun smoothCurveSegments(
    points: List<SmoothCurvePoint>,
    tension: Float = 1.0f,
    minY: Float = Float.NEGATIVE_INFINITY,
    maxY: Float = Float.POSITIVE_INFINITY
): List<SmoothCurveSegment> {
    if (points.size < 2) return emptyList()
    val result = ArrayList<SmoothCurveSegment>(points.size - 1)
    var index = 0
    streamSmoothCurveSegments(points, tension, minY, maxY) { c1x, c1y, c2x, c2y, endX, endY ->
        result.add(
            SmoothCurveSegment(
                start = points[index],
                control1 = SmoothCurvePoint(c1x, c1y),
                control2 = SmoothCurvePoint(c2x, c2y),
                end = points[index + 1]
            )
        )
        index++
    }
    return result
}

/**
 * 面积图的填充路径：从基线起笔、沿曲线到终点、再沿基线闭合。
 *
 * 这六行此前在 `V2AmbientComponents`（摆件走势图）与 `TrendChartCanvas`（看板走势图）各写一遍，
 * 逐字相同。闭合一旦漏写或顺序写错，填充区域会跑到曲线**上方**——
 * 那是「图看起来在说相反的事」，而截图回归只在参考图被重录时才会发现。
 *
 * 放在这里是因为本文件就是曲线数学的权威来源：面积路径与 [addSmoothCurve] 必须用同一套
 * 单调三次插值，分开写就可能一个用 `tension` 一个不用。
 *
 * 调用方仍各自决定「要不要填充」（墨水屏不填充、列表为空不填充），这里只负责形状。
 */
internal fun buildSmoothAreaPath(
    points: List<SmoothCurvePoint>,
    baselineY: Float,
    tension: Float = 1.0f,
    minY: Float = Float.NEGATIVE_INFINITY,
    maxY: Float = Float.POSITIVE_INFINITY
): Path {
    val first = points.first()
    return Path().apply {
        moveTo(first.x, baselineY)
        lineTo(first.x, first.y)
        addSmoothCurve(points, tension, minY, maxY)
        lineTo(points.last().x, baselineY)
        close()
    }
}
