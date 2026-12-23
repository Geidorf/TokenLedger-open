package com.jeidorf.tokenledger.mobile.share

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.BuildConfig
import com.jeidorf.tokenledger.mobile.ESTIMATED_TOOLS
import com.jeidorf.tokenledger.mobile.ModelStat
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TextLookup
import com.jeidorf.tokenledger.mobile.ToolStat
import com.jeidorf.tokenledger.mobile.UsageComparison
import com.jeidorf.tokenledger.mobile.formatChangePercent
import com.jeidorf.tokenledger.mobile.v2FormatTokens

internal enum class ShareLayoutKey(
    val stableKey: String,
    /** 名称与一句说明进资源（ADR-ARCH-296）；枚举保持无 Compose 依赖。 */
    @StringRes val labelRes: Int,
    @StringRes val descriptionRes: Int
) {
    Scorecard("scorecard", R.string.share_layout_scorecard, R.string.share_layout_scorecard_description),
    Journal("journal", R.string.share_layout_journal, R.string.share_layout_journal_description),
    Achievement("achievement", R.string.share_layout_achievement, R.string.share_layout_achievement_description),
    Receipt("receipt", R.string.share_layout_receipt, R.string.share_layout_receipt_description),
    Signal("signal", R.string.share_layout_signal, R.string.share_layout_signal_description)
}

internal data class SharePoint(
    val bucket: String,
    val dateLabel: String,
    val weekdayLabel: String?,
    val tokens: Long,
    val requests: Long,
    val inProgress: Boolean = false
)

internal data class ShareSummary(
    val range: RangeKey,
    val title: String,
    /** 手记版式的标题：把「周报/日报/月报/年报」换成「周记/日记/月记/年记」（ADR-ARCH-313）。 */
    val journalTitle: String,
    val periodLabel: String,
    val effectiveTokens: Long,
    val inputTokens: Long,
    val outputTokens: Long,
    val cachedTokens: Long,
    val totalRequests: Long,
    val deltaPercent: Double?,
    val activeDays: Int?,
    val longestStreakDays: Int?,
    val peakLabel: String?,
    val peakTokens: Long?,
    val cacheReusePercent: Double?,
    val costCny: Double?,
    val netSavedCostCny: Double?,
    val topTool: String?,
    val topModel: String?,
    val points: List<SharePoint>,
    val highlight: String,
    val dataSourceLabel: String,
    val generatedDateLabel: String,
    val includesEstimates: Boolean,
    val stale: Boolean,
    val costMasked: Boolean
) {
    val shareCaption: String
        get() = "${title} · ${formatCompactTokens(effectiveTokens)} 有效 Token · 来自 TokenLedger"
}

private data class ShareTimeContext(
    val zoneId: ZoneId,
    val cutoffDate: LocalDate,
    val cutoffHour: Int,
    val cutoffHourInProgress: Boolean
)

internal fun buildShareSummary(
    stats: StatsData,
    range: RangeKey,
    costMasked: Boolean,
    generatedAt: Instant = Instant.now(),
    cnyExchangeRate: Double = BuildConfig.TOKENLEDGER_CNY_EXCHANGE_RATE,
    look: TextLookup
): ShareSummary {
    val summary = stats.summary
    val effectiveTokens = runCatching {
        Math.addExact(summary.inputTokens, summary.outputTokens)
    }.getOrNull() ?: summary.totalTokens.takeIf { it >= 0L } ?: 0L
    val comparison = stats.comparison
    val timeContext = deriveShareTimeContext(stats, range)
    val comparisonPoints = comparison
        ?.takeIf { comparisonMatchesRange(it, range) }
        ?.current
        ?.series
        .orEmpty()
        .mapNotNull { point ->
            if (point.tokens < 0L || point.requests < 0L || timeContext == null) return@mapNotNull null
            if (!bucketIsObserved(point.bucket, range, timeContext)) return@mapNotNull null
            sharePoint(point.bucket, point.tokens, point.requests, range, look, timeContext)
        }
    val fallbackPoints = if (comparisonPoints.isEmpty() && timeContext != null) {
        stats.trends.mapNotNull { point ->
            val tokens = sumNonNegativeLongsOrNull(
                point.values.filterKeys { !it.startsWith("__") }.values
            ) ?: return@mapNotNull null
            if (tokens < 0L || !bucketIsObserved(point.date, range, timeContext)) return@mapNotNull null
            sharePoint(point.date, tokens, point.requests, range, look, timeContext)
        }
    } else {
        emptyList()
    }
    val points = (comparisonPoints.ifEmpty { fallbackPoints }).takeLast(31)
    val activeDates = timeContext?.let { activeDatesForRange(stats, range, points, it) }
    val activeDays = when {
        timeContext == null -> null
        range == RangeKey.Today -> if (effectiveTokens > 0L) 1 else 0
        !activeDates.isNullOrEmpty() -> activeDates.distinct().size
        else -> null
    }
    val longestStreak = activeDates
        ?.takeIf { it.isNotEmpty() }
        ?.let(::longestDateStreak)
    val peak = when {
        timeContext == null -> null
        range == RangeKey.Today -> points.filter { it.tokens > 0L }.maxByOrNull { it.tokens }
        else -> points.filter { it.tokens > 0L }.maxByOrNull { it.tokens }
            ?: heatmapPeakForRange(stats, range, timeContext, look)
    }
    val deltaPercent = comparison
        ?.takeIf { timeContext != null }
        ?.takeIf { range in setOf(RangeKey.Today, RangeKey.Week, RangeKey.Month, RangeKey.Custom) }
        ?.takeIf { comparisonMatchesRange(it, range) }
        ?.takeIf { it.current.summary.effectiveTokens == effectiveTokens }
        ?.delta
        ?.tokens
        ?.percent
        ?.takeIf(Double::isFinite)

    val read = summary.cacheReadTokens
    val write = summary.cacheWriteTokens
    val reliableCacheSplit = summary.cacheSplitKnown && read >= 0L && write >= 0L &&
        runCatching { Math.addExact(read, write) }.getOrNull() == summary.cachedTokens
    // 复用率保留 1 位小数，与桌面 `shareSummary` 及本模块的 `ModelDistribution` 同一口径。
    // 此前这里是整数（`roundToLong`），而海报直接印 "$it%"——同一份数据桌面海报印 80.5%、
    // 安卓海报印 81%，两端各有一份测试却都只断言 null，精度漂移没有任何守卫。
    val cacheReusePercent = if (reliableCacheSplit) {
        val cacheRead = read
        val denominator = runCatching { Math.addExact(summary.inputTokens, cacheRead) }.getOrNull()
        if (cacheRead > 0L && denominator != null && denominator > 0L) {
            (cacheRead * 100.0 / denominator).coerceIn(0.0, 100.0).let { Math.round(it * 10) / 10.0 }
        } else {
            null
        }
    } else {
        null
    }
    val topTool = stats.tools.values
        .filter { it.effectiveTokens > 0L }
        .maxWithOrNull(compareBy<ToolStat> { it.effectiveTokens }.thenByDescending { it.name })
        ?.name
    val topModel = stats.models.values
        .filter { it.effectiveTokens > 0L }
        .maxWithOrNull(compareBy<ModelStat> { it.effectiveTokens }.thenByDescending { it.name })
        ?.name
    val stale = stats.meta?.stale == true
    val visibleCost = !costMasked && summary.totalCost > 0.0 && summary.totalCost.isFinite()
    // 海报展示「缓存净节省」而不是毛值（root 2026-09-25 18:50 决定；用户决定 Q3/Q7；方案
    // §4.6 A3）：只有 netSavedUsd 有限且 > 0、缓存读写拆分可证明、且费用未被隐藏时才显示；
    // 从不画毛值 cacheSavedUsd、负净值或不可得值。旧响应没有 canonical 能力位，即使对象意外
    // 存在也仍按不可得处理；新响应只有显式声明能力才允许消费。
    // root R-36 P3-5：海报没有位置画「含兜底单价」标注（用户决定 Q4 要求），只要任一
    // 兜底计数 > 0 就整体不画净节省，退回其他事实补位，避免呈现一个未标注兜底来源的数字。
    // 对象本身合法仍不等于来源声明了这项能力。旧来源可能携带未知/试验字段；Android 只在
    // canonical 能力位明确为 true 时消费，缺失与 false 都按不可得处理（Stats v2 §2.4）。
    val cacheSavings = summary.cacheSavings.takeIf { stats.capabilities.cacheSavings }
    val netSavedUsd = cacheSavings?.netSavedUsd
    val hasFallbackPricing = cacheSavings != null &&
        (cacheSavings.fallbackPricedReadTokens > 0L || cacheSavings.fallbackPricedWriteTokens > 0L)
    val visibleNetSavedCost = reliableCacheSplit && !costMasked && !hasFallbackPricing &&
        netSavedUsd != null && netSavedUsd.isFinite() && netSavedUsd > 0.0
    val exchangeRate = cnyExchangeRate.takeIf { it.isFinite() && it > 0.0 } ?: 7.2
    val sourceDate = timeContext?.cutoffDate

    return ShareSummary(
        range = range,
        title = shareTitle(range, look),
        journalTitle = shareJournalTitle(range, look),
        periodLabel = sharePeriodLabel(range, comparison, sourceDate, timeContext?.zoneId, look),
        effectiveTokens = effectiveTokens,
        inputTokens = summary.inputTokens,
        outputTokens = summary.outputTokens,
        cachedTokens = summary.cachedTokens,
        totalRequests = summary.totalRequests,
        deltaPercent = deltaPercent,
        activeDays = activeDays,
        longestStreakDays = longestStreak,
        peakLabel = peak?.let { peakLabel(it, look) },
        peakTokens = peak?.tokens,
        cacheReusePercent = cacheReusePercent,
        costCny = summary.totalCost.times(exchangeRate).takeIf { visibleCost },
        netSavedCostCny = netSavedUsd?.times(exchangeRate)?.takeIf { visibleNetSavedCost },
        topTool = topTool,
        topModel = topModel,
        points = points,
        highlight = if (timeContext == null) {
            look.text(R.string.share_highlight_unknown)
        } else {
            shareHighlight(range, activeDays, longestStreak, peak, look)
        },
        dataSourceLabel = look.text(
            if (stale) R.string.share_data_source_stale else R.string.share_data_source
        ),
        generatedDateLabel = generatedAt
            .atZone(timeContext?.zoneId ?: ZoneOffset.UTC)
            .toLocalDate()
            .format(DateTimeFormatter.ofPattern("yyyy.MM.dd")),
        includesEstimates = stats.tools.keys.any { it.lowercase(Locale.ROOT) in ESTIMATED_TOOLS },
        stale = stale,
        costMasked = costMasked
    )
}

internal fun StatsData.matchesShareRange(range: RangeKey): Boolean {
    val responseMeta = meta ?: return false
    if (responseMeta.range != range.rpcValue) return false
    if (range != RangeKey.Custom) return true

    val query = responseMeta.query ?: return false
    if (query.range != RangeKey.Custom.rpcValue) return false
    val start = query.start?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return false
    val end = query.end?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return false
    return !start.isAfter(end)
}

/** 海报的 Token 写法与应用同一套（A-Q1，[formatTokenMagnitude]）；此前这里另有一份，999,500 写成 `1000K`。 */
internal fun formatCompactTokens(value: Long): String = v2FormatTokens(value)

/** 海报的变化率与应用同一套（R-11，[formatChangePercent]）；没有可证明的变化率时整项省略。 */
internal fun formatShareDelta(value: Double?): String? = value?.takeIf(Double::isFinite)?.let(::formatChangePercent)

private fun deriveShareTimeContext(stats: StatsData, range: RangeKey): ShareTimeContext? {
    val meta = stats.meta ?: return null
    val assertedRange = meta.query?.range ?: meta.range
    if (assertedRange != null && assertedRange != range.rpcValue) return null
    val zoneId = meta.timezone.toIanaZoneIdOrNull() ?: return null
    val sourceZone = zoneId.id
    val queryZone = meta.query?.timezone
    if (queryZone != null && queryZone != sourceZone) return null
    val windowZone = stats.comparison?.window?.timezone
    if (windowZone != null && windowZone != sourceZone) return null

    val comparisonEnd = stats.comparison?.window?.currentEnd
    if (comparisonEnd != null && windowZone == sourceZone) {
        comparisonEnd.toCivilCutoffOrNull(zoneId)?.let { return it }
    }

    // generatedAt 只有在 meta/query 双方明确确认同一 IANA 时区时才可作为来源截止点。
    if (queryZone != sourceZone) return null
    return meta.generatedAt.toInstantOrNull()
        ?.atZone(zoneId)
        ?.let { ShareTimeContext(zoneId, it.toLocalDate(), it.hour, cutoffHourInProgress = false) }
}

private fun String?.toIanaZoneIdOrNull(): ZoneId? {
    val value = this?.trim().orEmpty()
    if (value !in ZoneId.getAvailableZoneIds()) return null
    return runCatching { ZoneId.of(value) }.getOrNull()
}

private fun String?.toInstantOrNull(): Instant? {
    val value = this?.trim().orEmpty()
    if (value.isEmpty()) return null
    return runCatching { Instant.parse(value) }.getOrNull()
        ?: runCatching { OffsetDateTime.parse(value).toInstant() }.getOrNull()
}

private fun String.toCivilCutoffOrNull(zoneId: ZoneId): ShareTimeContext? {
    val zoned = toInstantOrNull()?.atZone(zoneId)
        ?: runCatching {
            val localDateTime = LocalDateTime.parse(trim())
            val offsets = zoneId.rules.getValidOffsets(localDateTime)
            if (offsets.size != 1) return@runCatching null
            ZonedDateTime.ofStrict(localDateTime, offsets.single(), zoneId)
        }.getOrNull()
        ?: return null
    val closesWholeDay = zoned.hour == 23 && zoned.minute == 59 && zoned.second == 59
    return ShareTimeContext(
        zoneId = zoneId,
        cutoffDate = zoned.toLocalDate(),
        cutoffHour = zoned.hour,
        cutoffHourInProgress = !closesWholeDay
    )
}

private fun bucketIsObserved(bucket: String, range: RangeKey, context: ShareTimeContext): Boolean = when (range) {
    RangeKey.Today -> {
        val value = bucket.trim()
        Regex("^(?:[01]\\d|2[0-3]):00$").matches(value) &&
            value.take(2).toInt() <= context.cutoffHour
    }
    RangeKey.Week -> {
        val date = parseDateBucket(bucket)
        val weekStart = context.cutoffDate.minusDays((context.cutoffDate.dayOfWeek.value - 1).toLong())
        date != null && !date.isBefore(weekStart) && !date.isAfter(context.cutoffDate)
    }
    RangeKey.Month -> {
        val date = parseDateBucket(bucket)
        date != null && date.year == context.cutoffDate.year &&
            date.monthValue == context.cutoffDate.monthValue && !date.isAfter(context.cutoffDate)
    }
    RangeKey.Year -> {
        val value = bucket.trim()
        val month = runCatching { YearMonth.parse(value) }.getOrNull()
        month != null && month.year == context.cutoffDate.year &&
            month <= YearMonth.from(context.cutoffDate)
    }
    RangeKey.All -> parseDateBucket(bucket)?.let { !it.isAfter(context.cutoffDate) } == true
    RangeKey.Custom -> {
        val hour = bucket.trim().takeIf { Regex("^(?:[01]\\d|2[0-3]):00$").matches(it) }
        hour?.take(2)?.toIntOrNull()?.let { it <= context.cutoffHour }
            ?: (parseDateBucket(bucket)?.let { !it.isAfter(context.cutoffDate) } == true)
    }
}

private fun comparisonMatchesRange(comparison: UsageComparison, range: RangeKey): Boolean {
    val kind = comparison.window.kind.lowercase(Locale.ROOT).replace("_", "")
    return when (range) {
        RangeKey.Today -> kind == "dayoverday"
        RangeKey.Week -> kind == "weekoverweek"
        RangeKey.Month -> kind == "monthovermonth"
        RangeKey.Year, RangeKey.All -> false
        RangeKey.Custom -> kind == "periodoverperiod"
    }
}

private fun shareTitle(range: RangeKey, look: TextLookup): String = look.text(
    when (range) {
        RangeKey.Today -> R.string.share_title_today
        RangeKey.Week -> R.string.share_title_week
        RangeKey.Month -> R.string.share_title_month
        RangeKey.Year -> R.string.share_title_year
        RangeKey.All -> R.string.share_title_all
        RangeKey.Custom -> R.string.share_title_custom
    }
)

private fun shareJournalTitle(range: RangeKey, look: TextLookup): String = look.text(
    when (range) {
        RangeKey.Today -> R.string.share_title_journal_today
        RangeKey.Week -> R.string.share_title_journal_week
        RangeKey.Month -> R.string.share_title_journal_month
        RangeKey.Year -> R.string.share_title_journal_year
        RangeKey.All -> R.string.share_title_all
        RangeKey.Custom -> R.string.share_title_journal_custom
    }
)

private fun sharePeriodLabel(
    range: RangeKey,
    comparison: UsageComparison?,
    sourceDate: LocalDate?,
    sourceZone: ZoneId?,
    look: TextLookup
): String {
    if (sourceDate == null || sourceZone == null) {
        return look.text(
            when (range) {
                RangeKey.Today -> R.string.share_period_unknown_today
                RangeKey.Week -> R.string.share_period_unknown_week
                RangeKey.Month -> R.string.share_period_unknown_month
                RangeKey.Year -> R.string.share_period_unknown_year
                RangeKey.All -> R.string.share_period_unknown_all
                RangeKey.Custom -> R.string.share_period_unknown_custom
            }
        )
    }
    val matchingComparison = comparison?.takeIf { comparisonMatchesRange(it, range) }
    val start = matchingComparison?.window?.currentStart.toSourceDateOrNull(sourceZone)
    val end = matchingComparison?.window?.currentEnd.toSourceDateOrNull(sourceZone)
        ?.coerceAtMost(sourceDate)
    return when (range) {
        RangeKey.Today -> formatChineseDate(sourceDate, look)
        RangeKey.Week -> if (start != null && end != null) {
            look.text(
                R.string.share_period_week_span,
                start.monthValue,
                start.dayOfMonth,
                end.monthValue,
                end.dayOfMonth
            )
        } else {
            look.text(R.string.share_period_until_date, formatChineseDate(sourceDate, look))
        }
        RangeKey.Month -> if (start != null && end != null) {
            look.text(
                R.string.share_period_month_span,
                start.year,
                start.monthValue,
                end.dayOfMonth
            )
        } else {
            look.text(R.string.share_period_month, sourceDate.year, sourceDate.monthValue)
        }
        RangeKey.Year -> look.text(
            R.string.share_period_year,
            sourceDate.year,
            sourceDate.monthValue,
            sourceDate.dayOfMonth
        )
        RangeKey.All -> look.text(R.string.share_period_all, formatChineseDate(sourceDate, look))
        RangeKey.Custom -> if (start != null && end != null) {
            look.text(
                R.string.share_period_custom_span,
                start.year,
                start.monthValue,
                start.dayOfMonth,
                end.year,
                end.monthValue,
                end.dayOfMonth
            )
        } else {
            look.text(R.string.share_period_until_date, formatChineseDate(sourceDate, look))
        }
    }
}

private fun String?.toSourceDateOrNull(zoneId: ZoneId): LocalDate? {
    val value = this?.trim().orEmpty()
    if (value.isEmpty()) return null
    return toInstantOrNull()?.atZone(zoneId)?.toLocalDate()
        ?: runCatching { LocalDateTime.parse(value).toLocalDate() }.getOrNull()
        ?: runCatching { LocalDate.parse(value) }.getOrNull()
}

private fun sharePoint(
    bucket: String,
    tokens: Long,
    requests: Long,
    range: RangeKey,
    look: TextLookup,
    context: ShareTimeContext? = null
): SharePoint {
    val date = parseDateBucket(bucket)
    return SharePoint(
        bucket = bucket,
        dateLabel = when {
            date != null -> "${date.monthValue}/${date.dayOfMonth}"
            range == RangeKey.Today || (range == RangeKey.Custom && bucket.contains(':')) -> bucket.take(5)
            else -> bucket
        },
        weekdayLabel = date?.let { weekdayLabel(it, look) },
        tokens = tokens,
        requests = requests,
        inProgress = (range == RangeKey.Today || range == RangeKey.Custom) && context != null &&
            context.cutoffHourInProgress && bucket.take(2).toIntOrNull() == context.cutoffHour
    )
}

private fun activeDatesForRange(
    stats: StatsData,
    range: RangeKey,
    points: List<SharePoint>,
    context: ShareTimeContext
): List<LocalDate> {
    if (range == RangeKey.Today || (range == RangeKey.Custom && points.any { it.bucket.contains(':') })) {
        return if (stats.summary.effectiveTokens > 0L) listOf(context.cutoffDate) else emptyList()
    }
    // comparison.current.series 是与本期 summary 同一窗口、同一筛选的稠密序列，
    // 优先用它计算周期活跃日。热力图是跨范围的日历视图，只能在同期序列缺失时后备，
    // 否则一个滞后或不同步的热力图会把本期已经存在的活跃日错误抹掉。
    val pointDates = points.asSequence()
        .filter { it.tokens > 0L }
        .mapNotNull { parseDateBucket(it.bucket) }
        .distinct()
        .sorted()
        .toList()
    if (pointDates.isNotEmpty()) return pointDates
    val heatmapDates = activeHeatmapEntries(stats, range, context).map { it.first }
    if (heatmapDates.isNotEmpty()) return heatmapDates.distinct().sorted()
    return emptyList()
}

private fun activeHeatmapEntries(
    stats: StatsData,
    range: RangeKey,
    context: ShareTimeContext
): List<Pair<LocalDate, Long>> {
    val weekStart = context.cutoffDate.minusDays((context.cutoffDate.dayOfWeek.value - 1).toLong())
    return stats.heatmap.entries.asSequence()
        .filter { it.value > 0L }
        .mapNotNull { (bucket, tokens) -> parseDateBucket(bucket)?.let { it to tokens } }
        .filter { (date) -> !date.isAfter(context.cutoffDate) }
        .filter { (date) ->
            when (range) {
                RangeKey.Today -> date == context.cutoffDate
                RangeKey.Week -> !date.isBefore(weekStart)
                RangeKey.Month -> date.year == context.cutoffDate.year && date.monthValue == context.cutoffDate.monthValue
                RangeKey.Year -> date.year == context.cutoffDate.year
                RangeKey.All -> true
                RangeKey.Custom -> true
            }
        }
        .sortedBy { it.first }
        .toList()
}

private fun heatmapPeakForRange(
    stats: StatsData,
    range: RangeKey,
    context: ShareTimeContext,
    look: TextLookup
): SharePoint? = activeHeatmapEntries(stats, range, context)
    .maxByOrNull { it.second }
    ?.let { (date, tokens) -> sharePoint(date.toString(), tokens, 0L, range, look, context) }

private fun longestDateStreak(dates: List<LocalDate>): Int {
    var longest = 0
    var current = 0
    var previous: LocalDate? = null
    dates.distinct().sorted().forEach { date ->
        current = if (previous?.plusDays(1) == date) current + 1 else 1
        longest = maxOf(longest, current)
        previous = date
    }
    return longest
}

private fun shareHighlight(
    range: RangeKey,
    activeDays: Int?,
    longestStreak: Int?,
    peak: SharePoint?,
    look: TextLookup
): String = when (range) {
    RangeKey.Today -> peak?.let {
        look.text(R.string.share_highlight_today_peak, peakLabel(it, look))
    } ?: look.text(R.string.share_highlight_today_trace)
    RangeKey.Week -> when {
        activeDays != null && activeDays > 0 ->
            look.text(R.string.share_highlight_week_days, activeDays)
        peak != null -> look.text(R.string.share_highlight_week_peak, peakLabel(peak, look))
        else -> look.text(R.string.share_highlight_week_trace)
    }
    RangeKey.Month -> when {
        activeDays != null && activeDays > 0 ->
            look.text(R.string.share_highlight_month_days, activeDays)
        else -> look.text(R.string.share_highlight_month_trace)
    }
    RangeKey.Year -> when {
        longestStreak != null && longestStreak > 1 ->
            look.text(R.string.share_highlight_year_streak, longestStreak)
        activeDays != null && activeDays > 0 ->
            look.text(R.string.share_highlight_year_days, activeDays)
        else -> look.text(R.string.share_highlight_year_trace)
    }
    RangeKey.All -> when {
        activeDays != null && activeDays > 0 ->
            look.text(R.string.share_highlight_all_days, activeDays)
        else -> look.text(R.string.share_highlight_all_trace)
    }
    RangeKey.Custom -> when {
        activeDays != null && activeDays > 0 ->
            look.text(R.string.share_highlight_custom_days, activeDays)
        peak != null -> look.text(R.string.share_highlight_custom_peak, peakLabel(peak, look))
        else -> look.text(R.string.share_highlight_custom_trace)
    }
}

private fun peakLabel(point: SharePoint, look: TextLookup): String {
    val date = parseDateBucket(point.bucket)
    val label = when {
        point.bucket.matches(Regex("^\\d{1,2}:\\d{2}")) -> point.bucket.take(5)
        date != null -> look.text(
            R.string.share_peak_weekday_tokens,
            weekdayLabel(date, look),
            formatCompactTokens(point.tokens)
        )
        else -> point.dateLabel
    }
    return if (point.inProgress) look.text(R.string.share_peak_in_progress, label) else label
}

private fun weekdayLabel(date: LocalDate, look: TextLookup): String = look.text(
    when (date.dayOfWeek.value) {
        1 -> R.string.share_weekday_mon
        2 -> R.string.share_weekday_tue
        3 -> R.string.share_weekday_wed
        4 -> R.string.share_weekday_thu
        5 -> R.string.share_weekday_fri
        6 -> R.string.share_weekday_sat
        else -> R.string.share_weekday_sun
    }
)

private fun formatChineseDate(date: LocalDate, look: TextLookup): String =
    look.text(R.string.share_date_cn, date.year, date.monthValue, date.dayOfMonth)

private fun parseDateBucket(value: String?): LocalDate? {
    val source = value?.trim().orEmpty()
    if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(source)) return null
    return runCatching { LocalDate.parse(source) }.getOrNull()
}

private fun sumNonNegativeLongsOrNull(values: Collection<Long>): Long? {
    var sum = 0L
    for (value in values) {
        if (value < 0L) return null
        sum = runCatching { Math.addExact(sum, value) }.getOrNull() ?: return null
    }
    return sum
}
