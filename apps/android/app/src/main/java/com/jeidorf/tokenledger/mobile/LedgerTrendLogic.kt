package com.jeidorf.tokenledger.mobile

import java.util.Locale
import kotlin.math.roundToInt
import android.content.res.Resources
import androidx.annotation.StringRes

// 趋势与对比：口径文案、表格行、缺失态说明、scrub 读数。
//
// 从 `LedgerUiLogic.kt` 拆出。「趋势不可得」的判定与「scrub 不造假」的规则都在这里——
// 它们各自对应一次显示事故（把未知画成 0、把别的序列读进当前点）。

internal data class ComparisonKindPresentation(
    @StringRes val windowLabelRes: Int,
    @StringRes val heroBaselineRes: Int,
    val alignsToDayClock: Boolean
)

/**
 * The StatsData v2 wire contract uses the `*Over*` values. The shorter values were emitted by
 * early Android fixtures and may still exist in an encrypted cache, so keep them readable without
 * letting them remain the production test oracle.
 */
internal fun comparisonKindPresentation(kind: String?): ComparisonKindPresentation = when (kind) {
    "dayOverDay", "day" -> ComparisonKindPresentation(
        windowLabelRes = R.string.comparison_day_window,
        heroBaselineRes = R.string.comparison_day_baseline,
        alignsToDayClock = true
    )
    "weekOverWeek", "week" -> ComparisonKindPresentation(
        windowLabelRes = R.string.comparison_week_window,
        heroBaselineRes = R.string.comparison_week_baseline,
        alignsToDayClock = false
    )
    "monthOverMonth", "month" -> ComparisonKindPresentation(
        windowLabelRes = R.string.comparison_month_window,
        heroBaselineRes = R.string.comparison_month_baseline,
        alignsToDayClock = false
    )
    else -> ComparisonKindPresentation(
        windowLabelRes = R.string.comparison_default_window,
        heroBaselineRes = R.string.comparison_default_baseline,
        alignsToDayClock = false
    )
}

internal enum class DeltaTone { Positive, Warning, Neutral }

/** 变化率的**种类**（ADR-ARCH-287）：三种说法进资源，百分比本身是数据。 */
internal enum class DeltaLabelKind { Percent, New, NoBaseline, Unavailable }

internal data class DeltaPresentation(
    val kind: DeltaLabelKind,
    /** 仅 [DeltaLabelKind.Percent] 有值。 */
    val percentText: String?,
    val tone: DeltaTone
) {
    fun render(res: Resources): String = when (kind) {
        DeltaLabelKind.Percent -> percentText ?: ""
        DeltaLabelKind.New -> res.getString(R.string.delta_label_new)
        DeltaLabelKind.NoBaseline -> res.getString(R.string.delta_label_no_baseline)
        DeltaLabelKind.Unavailable -> res.getString(R.string.delta_label_unavailable)
    }

    /** 箭头由**数据**决定，不看渲染出来的字符串（ADR-ARCH-265：此前靠 `label == "本期新增"`）。 */
    fun arrow(): String = when (kind) {
        DeltaLabelKind.New -> "↑"
        DeltaLabelKind.NoBaseline, DeltaLabelKind.Unavailable -> "→"
        DeltaLabelKind.Percent -> when {
            percentText.orEmpty().startsWith("+") -> "↑"
            percentText.orEmpty().startsWith(MINUS_SIGN) || percentText.orEmpty().startsWith("-") -> "↓"
            else -> "→"
        }
    }
}

internal fun deltaPresentation(delta: MetricDelta?): DeltaPresentation {
    if (delta == null) return DeltaPresentation(DeltaLabelKind.Unavailable, null, DeltaTone.Neutral)
    // 非有限的变化率（NaN / ±Infinity）不是「涨了多少」，是「算不出来」（ADR-ARCH-392）：
    // 先判有限性，再决定是否走 Percent——否则格式化返回 null，界面会渲染成空白却仍带涨跌色。
    val percent = delta.percent?.takeIf { it.isFinite() }
    val kind = when {
        delta.direction == "new" -> DeltaLabelKind.New
        percent == null && delta.percent == null -> DeltaLabelKind.NoBaseline
        percent == null -> DeltaLabelKind.Unavailable
        else -> DeltaLabelKind.Percent
    }
    // 数字写法走共用的变化率格式（R-11）；此前这里跟随系统 Locale（德语系统写 +12,5%）。
    val label = if (kind == DeltaLabelKind.Percent) formatChangePercentOrNull(percent!!) else null
    val tone = when {
        kind == DeltaLabelKind.Unavailable -> DeltaTone.Neutral
        delta.direction == "down" -> DeltaTone.Positive
        delta.direction == "up" || delta.direction == "new" -> DeltaTone.Warning
        else -> DeltaTone.Neutral
    }
    return DeltaPresentation(kind, label, tone)
}

internal enum class ReportMetricMode(val storedValue: String) {
    // 枚举上不再有 `label`（ADR-ARCH-268）：瘦路由 `renderLabel(res)` 取，措辞在资源里。
    Tokens("tokens"),
    // T10.154 A04：读屏随之念「预估费用视图」。
    Cost("cost");

    companion object {
        fun fromStored(value: String?): ReportMetricMode = entries.firstOrNull {
            it.storedValue == value
        } ?: Tokens
    }
}

internal data class TrendTableRow(val current: ComparisonSeriesPoint?, val previous: ComparisonSeriesPoint?) {
    val bucket: String get() = current?.bucket ?: previous?.bucket.orEmpty()
}

/** 收起态只取当前期已观测的最近行；展开态继续使用完整的对齐表。 */
internal fun collapsedTrendTableRows(rows: List<TrendTableRow>, limit: Int = 3): List<TrendTableRow> =
    rows.filter { it.current != null }.takeLast(limit.coerceAtLeast(0))

/** 对齐表分成三段：[pinned] 收起时也在，[earlier] 与 [later]（还没发生的桶）展开时才露出来。 */
internal data class TrendTableSections(
    val earlier: List<TrendTableRow>,
    val pinned: List<TrendTableRow>,
    val later: List<TrendTableRow>
)

/** 两期按下标对齐，本期已观测的桶总排在前面，所以留下的几行必然相邻，前后各切一刀即可。 */
internal fun trendTableSections(rows: List<TrendTableRow>): TrendTableSections {
    val pinned = collapsedTrendTableRows(rows)
    val start = if (pinned.isEmpty()) rows.size else rows.indexOfLast { it.current != null } + 1 - pinned.size
    return TrendTableSections(rows.take(start), pinned, rows.drop(start + pinned.size))
}

internal fun trendTableRows(stats: StatsData, mode: ReportMetricMode, limit: Int = 8): List<TrendTableRow> {
    val comparison = stats.comparison
    if (comparison == null) {
        if (mode == ReportMetricMode.Cost) return emptyList()
        return stats.trends.takeLast(limit.coerceAtLeast(0)).map { point ->
            TrendTableRow(ComparisonSeriesPoint(point.date,
                point.values.filterKeys { !it.startsWith("__") }.values.sum(), point.requests, 0.0), null)
        }
    }
    val current = comparison.current.series
    val previous = comparison.previous.series
    return (0 until maxOf(current.size, previous.size)).toList().takeLast(limit.coerceAtLeast(0)).map {
        TrendTableRow(current.getOrNull(it), previous.getOrNull(it))
    }
}

internal enum class TrendCoverage { Empty, Current, Compared }

/**
 * 与 metricSeriesValues 同源：有比较对象时不得拿 fallback 补本期；费用没有 fallback。
 * 图例和空提示只需看是否有桶，不必为此再遍历所有点、分配两组 Float 列表。
 */
internal fun trendCoverage(
    comparison: UsageComparison?, fallback: List<TrendPoint>, mode: ReportMetricMode
): TrendCoverage = when {
    comparison == null && mode == ReportMetricMode.Tokens && fallback.isNotEmpty() -> TrendCoverage.Current
    comparison == null || comparison.current.series.isEmpty() -> TrendCoverage.Empty
    comparison.previous.series.isEmpty() -> TrendCoverage.Current
    else -> TrendCoverage.Compared
}

internal fun trendAvailabilityMessage(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>,
    mode: ReportMetricMode,
    look: TextLookup
): String? = when (trendCoverage(comparison, fallback, mode)) {
    TrendCoverage.Empty -> look.text(
        if (mode == ReportMetricMode.Cost) {
            R.string.trend_empty_cost
        } else {
            R.string.trend_empty_tokens
        }
    )
    TrendCoverage.Current -> look.text(R.string.trend_previous_unavailable)
    TrendCoverage.Compared -> null
}

internal fun trendTableValue(
    point: ComparisonSeriesPoint?,
    mode: ReportMetricMode,
    currency: CurrencyUnit,
    exchangeRate: Double,
    masked: Boolean,
    look: TextLookup
): String = when {
    point == null -> look.text(R.string.common_unavailable)
    mode == ReportMetricMode.Tokens -> look.text(R.string.trend_tokens_value, formatInteger(point.tokens))
    else -> currency.format(point.cost, exchangeRate, masked) ?: look.text(R.string.common_unavailable)
}

internal fun metricSeriesValues(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>,
    mode: ReportMetricMode
): Pair<List<Float>, List<Float>> = when (mode) {
    ReportMetricMode.Tokens -> {
        val current = comparison?.current?.series?.map { it.tokens.toFloat() }
            ?: fallback.map { point -> point.values.filterKeys { !it.startsWith("__") }.values.sum().toFloat() }
        val previous = comparison?.previous?.series?.map { it.tokens.toFloat() }.orEmpty()
        current to previous
    }
    ReportMetricMode.Cost -> {
        val current = comparison?.current?.series?.map { it.cost.toFloat() }
            ?: emptyList()
        val previous = comparison?.previous?.series?.map { it.cost.toFloat() }.orEmpty()
        current to previous
    }
}

internal fun scrubIndexForPosition(
    touchX: Float,
    widthPx: Float,
    pointCount: Int,
    leftInsetPx: Float = 0f,
    rightInsetPx: Float = 0f
): Int? {
    if (pointCount <= 0) return null
    if (pointCount == 1) return 0
    val left = leftInsetPx
    val right = (widthPx - rightInsetPx).coerceAtLeast(left + 1f)
    val clampedX = touchX.coerceIn(left, right)
    val fraction = ((clampedX - left) / (right - left)).coerceIn(0f, 1f)
    return (fraction * (pointCount - 1)).roundToInt().coerceIn(0, pointCount - 1)
}

internal data class ScrubReadout(
    val index: Int,
    val bucket: String,
    val tokens: Long,
    /** 该槽位的预估费用；来源没有费用口径时为 null，不能用 0.0 冒充"这一格花了 0 元"。 */
    val cost: Double?,
    val requests: Long,
    val previousTokens: Long?,
    val previousCost: Double?,
    val tokenDeltaPercent: Double?,
    val costDeltaPercent: Double?
)

internal fun scrubReadoutForIndex(
    comparison: UsageComparison?,
    index: Int
): ScrubReadout? {
    val currentPoints = comparison?.current?.series ?: return null
    val currentPoint = currentPoints.getOrNull(index) ?: return null
    val prevPoint = comparison.previous.series.getOrNull(index)

    val tokenDeltaPercent = if (prevPoint != null && prevPoint.tokens > 0) {
        (currentPoint.tokens - prevPoint.tokens).toDouble() / prevPoint.tokens * 100.0
    } else null

    val costDeltaPercent = if (prevPoint != null && prevPoint.cost > 0.0) {
        (currentPoint.cost - prevPoint.cost) / prevPoint.cost * 100.0
    } else null

    return ScrubReadout(
        index = index,
        bucket = currentPoint.bucket,
        tokens = currentPoint.tokens,
        cost = currentPoint.cost,
        requests = currentPoint.requests,
        previousTokens = prevPoint?.tokens,
        previousCost = prevPoint?.cost,
        tokenDeltaPercent = tokenDeltaPercent,
        costDeltaPercent = costDeltaPercent
    )
}

/**
 * 游标读数的唯一入口：读数只能来自图上正在绘制的那条序列。
 *
 * 曾经的写法是 `scrubReadoutForIndex(comparison, index) ?: fallback[index]`。
 * 诚实空态下槽位数取当期与上期序列的较大值，于是 comparison 存在但当期序列更短时，
 * 越界槽位会掉进 `?:` 的右分支，把 stats.trends（另一次查询、另一套时间桶）里同一
 * 下标的点当成当期读数显示。fallback 只有在完全没有 comparison 时才与图上曲线同源，
 * 因此这里按 comparison 是否存在硬分流，不再用 null 兜底串序列。
 */
internal fun scrubReadout(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>,
    index: Int,
    honestEmptyState: Boolean,
    mode: ReportMetricMode
): ScrubReadout? {
    if (comparison != null) return scrubReadoutForIndex(comparison, index)
    if (!honestEmptyState || mode != ReportMetricMode.Tokens) return null
    val point = fallback.getOrNull(index) ?: return null
    return ScrubReadout(
        index = index,
        bucket = point.date,
        tokens = point.values.filterKeys { !it.startsWith("__") }.values.sum(),
        // stats.trends 只有 Token 与记录数，没有费用口径。此前这里填 0.0，提示卡就会
        // 显示「¥0.00」——一个从未观测到的数字。未知只能是 null。
        cost = null,
        requests = point.requests,
        previousTokens = null,
        previousCost = null,
        tokenDeltaPercent = null,
        costDeltaPercent = null
    )
}

// internal 而非 private：测试要直接读它来钉住「哪些桶算小时/日/月」的口径，
// 用反射去取私有常量会让一次纯搬家变成假失败。
internal val SCRUB_HOUR_REGEX = Regex("^\\d{1,2}:00$")
// internal 而非 private：测试要直接读它来钉住「哪些桶算小时/日/月」的口径，
// 用反射去取私有常量会让一次纯搬家变成假失败。
internal val TREND_DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
// internal 而非 private：测试要直接读它来钉住「哪些桶算小时/日/月」的口径，
// 用反射去取私有常量会让一次纯搬家变成假失败。
internal val TREND_MONTH_REGEX = Regex("^\\d{4}-\\d{2}$")
// internal 而非 private：测试要直接读它来钉住「哪些桶算小时/日/月」的口径，
// 用反射去取私有常量会让一次纯搬家变成假失败。
internal val TREND_ISO_REGEX = Regex("^\\d{4}-(\\d{2}-\\d{2})[T ](\\d{2}:\\d{2})")

internal fun formatScrubBucketLabel(bucket: String): String {
    val trimmed = bucket.trim()
    if (trimmed.matches(SCRUB_HOUR_REGEX)) {
        val hour = trimmed.substringBefore(":").toIntOrNull()
        if (hour != null && hour in 0..23) {
            val nextHour = (hour + 1) % 24
            return String.format(Locale.US, "%02d:00 - %02d:00", hour, nextHour)
        }
    }
    return trimmed
}

internal fun formatScrubAccessibilityDescription(
    readout: ScrubReadout,
    mode: ReportMetricMode,
    exchangeRate: Double,
    isCostMasked: Boolean = false,
    currency: CurrencyUnit = CurrencyUnit.DEFAULT,
    look: TextLookup
): String {
    val timeLabel = formatScrubBucketLabel(readout.bucket)
    val mainLabel = when (mode) {
        ReportMetricMode.Tokens -> look.text(R.string.trend_scrub_tokens, formatInteger(readout.tokens))
        // 费用未知时读屏也不能报一个数，否则盲用户得到的是比明眼用户更难发现的假值。
        ReportMetricMode.Cost -> readout.cost?.takeIf(::isKnownCost)
            ?.let { currency.format(it, exchangeRate, isCostMasked) }
            ?.let { look.text(R.string.trend_cost_value, it) }
            ?: look.text(R.string.daily_amount_unavailable_accessibility)
    }
    val reqLabel = look.text(R.string.detail_record_count, formatInteger(readout.requests))
    return listOf(timeLabel, mainLabel, reqLabel).joinToString(look.text(R.string.a11y_list_separator))
}

internal fun formatTrendAnchorLabel(bucket: String): String {
    val trimmed = bucket.trim()
    if (trimmed.matches(TREND_DATE_REGEX)) {
        return trimmed.substring(5)
    }
    if (trimmed.matches(TREND_MONTH_REGEX)) {
        return trimmed.substring(5)
    }
    val isoMatch = TREND_ISO_REGEX.find(trimmed)
    if (isoMatch != null) {
        return "${isoMatch.groupValues[1]} ${isoMatch.groupValues[2]}"
    }
    return trimmed
}

internal fun ReportMetricMode.renderLabel(res: android.content.res.Resources): String = res.getString(
    when (this) {
        ReportMetricMode.Tokens -> R.string.report_metric_tokens
        ReportMetricMode.Cost -> R.string.report_metric_cost
    }
)
