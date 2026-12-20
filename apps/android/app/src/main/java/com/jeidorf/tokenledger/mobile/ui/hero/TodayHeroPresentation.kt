package com.jeidorf.tokenledger.mobile.ui.hero

import com.jeidorf.tokenledger.mobile.ComparisonSeriesPoint
import com.jeidorf.tokenledger.mobile.MetricDelta
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.Summary
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.UsageComparison
import com.jeidorf.tokenledger.mobile.comparisonKindPresentation
import com.jeidorf.tokenledger.mobile.formatChangePercent
import com.jeidorf.tokenledger.mobile.formatSignedInteger
import com.jeidorf.tokenledger.mobile.ui.foundation.v2CacheHit
import com.jeidorf.tokenledger.mobile.ui.foundation.v2SignedNumber
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import java.time.LocalDate
import android.content.res.Resources
import com.jeidorf.tokenledger.mobile.R
import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.formatChangePercentOrNull

/**
 * 今日主卡的纯展示（T10.173 §4.5、§7.1，并入 C6 / Q3 推荐项 B）。
 *
 * 变化胶囊只有四种说法，且不带颜色：有百分比、新增、基线缺失、无自动基线。
 * 云端「上期全 0 仍不可证明」的判定属于 C2，本包不改比较语义：比较对象缺失才写
 * 「无自动基线」，`direction = new` 写「新增」，百分比缺失写「基线缺失」；已给出的百分比照常显示。
 * Android 概览不放缓存净节省。
 */
internal enum class HeroBaselineKind { Percent, New, Missing, NoAuto }

/**
 * 变化胶囊的**语义**（ADR-ARCH-279）：百分比是数据，其余三种说法是资源。
 *
 * 以前 `text` 里直接放中文，于是这个纯函数在英文界面下也说中文，测试还钉在句子上。
 */
internal data class HeroChangeCapsule(
    val kind: HeroBaselineKind,
    /** 仅 [HeroBaselineKind.Percent] 有值。 */
    val percentText: String?,
    /** 仅百分比胶囊使用；持平与后三种说法不画箭头。 */
    val arrowUp: Boolean?
) {
    fun render(res: Resources): String = when (kind) {
        HeroBaselineKind.Percent -> percentText ?: res.getString(R.string.hero_capsule_missing)
        HeroBaselineKind.New -> res.getString(R.string.hero_capsule_new)
        HeroBaselineKind.Missing -> res.getString(R.string.hero_capsule_missing)
        HeroBaselineKind.NoAuto -> res.getString(R.string.hero_capsule_no_baseline)
    }
}

/** 趋势入口的语义：有峰值就带上，没有就不编。 */
internal data class HeroTrendAction(val peak: String?) {
    fun render(res: Resources): String = if (peak.isNullOrBlank()) {
        res.getString(R.string.hero_trend_action)
    } else {
        res.getString(R.string.hero_trend_action_with_peak, peak)
    }
}

/** 主卡副行的语义：两个数 + 口径，措辞在资源里。 */
internal data class HeroTokenSubline(
    val mode: TokenDisplayMode,
    val first: String,
    val second: String
) {
    fun render(res: Resources): String = when (mode) {
        TokenDisplayMode.All -> res.getString(R.string.hero_subline_all, first, second)
        TokenDisplayMode.Effective -> res.getString(R.string.hero_subline_effective, first, second)
    }
}

/** 三格固定槽位；标签与单位都在资源里（ADR-ARCH-280）。 */
internal enum class HeroMetricSlot { ActiveHours, ActiveDays, CacheReuse, Records }

internal enum class HeroUnit { Hours, Days }

/** 第二行说明的语义；一格最多两条，渲染时用 ` · ` 连。 */
internal sealed interface HeroMetricNote {
    /** 与上一周期相比的增减；单位随槽位（小时 / 天）。 */
    data class Delta(val amount: String) : HeroMetricNote
    data class Streak(val count: Int, val openEnded: Boolean) : HeroMetricNote
    data class CacheRead(val tokens: String) : HeroMetricNote
    /** 基线说法 + 绝对值（基线说法本身已本地化，来自 [comparisonKindPresentation]）。 */
    data class Baseline(@StringRes val labelRes: Int, val amount: String) : HeroMetricNote
    data object New : HeroMetricNote
}

internal data class TodaySecondaryMetric(
    val slot: HeroMetricSlot,
    val value: String,
    val unit: HeroUnit? = null,
    val notes: List<HeroMetricNote> = emptyList(),
    val opensDetails: Boolean = false
) {
    fun labelText(res: Resources): String = res.getString(
        when (slot) {
            HeroMetricSlot.ActiveHours -> R.string.hero_metric_active_hours
            HeroMetricSlot.ActiveDays -> R.string.hero_metric_active_days
            HeroMetricSlot.CacheReuse -> R.string.hero_metric_cache_reuse
            HeroMetricSlot.Records -> R.string.hero_metric_records
        }
    )

    fun valueText(res: Resources): String = when (unit) {
        HeroUnit.Hours -> res.getString(R.string.hero_unit_hours, value)
        HeroUnit.Days -> res.getString(R.string.hero_unit_days, value)
        null -> value
    }

    fun noteText(res: Resources): String = notes.joinToString(" · ") { note ->
        when (note) {
            is HeroMetricNote.Delta -> when (unit) {
                HeroUnit.Hours -> res.getString(R.string.hero_unit_hours, note.amount)
                else -> res.getString(R.string.hero_unit_days, note.amount)
            }
            is HeroMetricNote.Streak -> if (note.openEnded) {
                res.getString(R.string.hero_note_streak_open, note.count)
            } else {
                res.getString(R.string.hero_note_streak, note.count)
            }
            is HeroMetricNote.CacheRead -> res.getString(R.string.hero_note_cache_read, note.tokens)
            is HeroMetricNote.Baseline ->
                res.getString(R.string.hero_note_baseline, res.getString(note.labelRes), note.amount)
            HeroMetricNote.New -> res.getString(R.string.hero_capsule_new)
        }
    }
}

internal const val TODAY_SECONDARY_SLOT_COUNT = 3

internal fun heroChangeCapsule(comparison: UsageComparison?, delta: MetricDelta?): HeroChangeCapsule {
    if (comparison == null) return HeroChangeCapsule(HeroBaselineKind.NoAuto, null, null)
    if (delta == null) return HeroChangeCapsule(HeroBaselineKind.Missing, null, null)
    if (delta.direction == "new") return HeroChangeCapsule(HeroBaselineKind.New, null, null)
    val percent = delta.percent
    if (percent == null || !percent.isFinite()) return HeroChangeCapsule(HeroBaselineKind.Missing, null, null)
    val text = formatChangePercentOrNull(percent) ?: return HeroChangeCapsule(HeroBaselineKind.Missing, null, null)
    // 持平不画箭头。判据用数值而不是「渲染出来是不是 0.0%」（ADR-ARCH-265 的反面案例）：
    // 百分比按一位小数显示，绝对值小于 0.05 时显示为 0.0%。
    val arrowUp = if (kotlin.math.abs(percent) < 0.05) null else percent > 0.0
    return HeroChangeCapsule(HeroBaselineKind.Percent, text, arrowUp)
}

/** 基线说法给的是**资源 id**（ADR-ARCH-318）：句子在资源里，调用点决定什么时候渲染。 */
internal fun heroBaselineCaption(comparison: UsageComparison?): Int? =
    comparison?.let { comparisonKindPresentation(it.window.kind).heroBaselineRes }

/** 有效口径写输入 / 输出；含缓存口径写有效 / 缓存。有效 Token 仍是输入 + 输出。 */
internal fun heroTokenSubline(summary: Summary, mode: TokenDisplayMode): HeroTokenSubline = when (mode) {
    TokenDisplayMode.All -> HeroTokenSubline(
        mode,
        v2FormatTokens(summary.effectiveTokens),
        v2FormatTokens(summary.cachedTokens)
    )
    TokenDisplayMode.Effective -> HeroTokenSubline(
        mode,
        v2FormatTokens(summary.inputTokens),
        v2FormatTokens(summary.outputTokens)
    )
}

/**
 * 三格固定槽位：活跃、缓存复用率、记录数。缺数据的槽留空，不把旁边的格子拉宽。
 * 记录数始终占第三格（0 是真实的 0）。缓存拆分不可证明时第二格留空，且任何一格都不写缓存净节省。
 */
internal fun todayMetricStrip(stats: StatsData): List<TodaySecondaryMetric?> {
    val slots = listOf(activeMetric(stats), cacheReuseMetric(stats.summary), recordMetric(stats))
    check(slots.size == TODAY_SECONDARY_SLOT_COUNT)
    return slots
}

internal fun todayTrendAction(peak: String?): HeroTrendAction = HeroTrendAction(peak)

/** 峰值时钟取桶上已经写明的时刻或日期，不按设备时区重算。没有时刻也没有日期时不编一个。 */
internal fun todayPeakLabel(stats: StatsData): String? {
    val peak = stats.comparison?.current?.series
        ?.maxWithOrNull(compareBy<ComparisonSeriesPoint> { it.tokens }.thenBy { it.bucket })
        ?.takeIf { it.tokens > 0L }
        ?: return null
    return peakClockLabel(peak.bucket)
}

internal fun peakClockLabel(bucket: String): String? {
    val text = bucket.trim()
    Regex("""^(\d{1,2}):(\d{2})$""").matchEntire(text)?.let { match ->
        val hour = match.groupValues[1].toIntOrNull() ?: return null
        val minute = match.groupValues[2].toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null
        return "%02d:%02d".format(hour, minute)
    }
    Regex("""T(\d{2}):(\d{2})""").find(text)?.let { match ->
        return "${match.groupValues[1]}:${match.groupValues[2]}"
    }
    Regex("""^\d{4}-(\d{2})-(\d{2})$""").matchEntire(text)?.let { match ->
        return "${match.groupValues[1]}-${match.groupValues[2]}"
    }
    return null
}

private fun activeMetric(stats: StatsData): TodaySecondaryMetric? {
    val comparison = stats.comparison
    val series = comparison?.current?.series.orEmpty()
    if (comparison != null && series.isNotEmpty()) {
        val hourly = comparison.window.bucket.equals("hour", ignoreCase = true) ||
            series.all { peakClockLabel(it.bucket)?.contains(':') == true && !it.bucket.contains('-') }
        val active = series.count { it.tokens > 0L }
        val previous = comparison.previous.series
        val previousActive = previous.count { it.tokens > 0L }
        val diff = active - previousActive
        // 没有上一周期、或差值为 0 时不写这条（原来 `activeDeltaNote` 返回空串）。
        val delta = if (previous.isEmpty() || diff == 0) {
            null
        } else {
            HeroMetricNote.Delta(formatSignedInteger(diff.toLong()))
        }
        return if (hourly) {
            TodaySecondaryMetric(
                HeroMetricSlot.ActiveHours,
                "$active/${series.size}",
                HeroUnit.Hours,
                listOfNotNull(delta)
            )
        } else {
            TodaySecondaryMetric(
                HeroMetricSlot.ActiveDays,
                "$active/${series.size}",
                HeroUnit.Days,
                listOfNotNull(delta, provenStreakNote(stats.heatmap))
            )
        }
    }
    return activeFromHeatmap(stats)
}

private fun activeFromHeatmap(stats: StatsData): TodaySecondaryMetric? {
    val days = completeHeatmap(stats.heatmap) ?: return null
    if (days.isEmpty()) return null
    val active = days.values.count { it > 0L }
    return TodaySecondaryMetric(
        HeroMetricSlot.ActiveDays,
        "$active/${days.size}",
        HeroUnit.Days,
        listOfNotNull(streakNoteFromDays(days))
    )
}

/**
 * 热力覆盖必须从最早一天到最晚一天每天都有键，才写连续天数。
 * 连续段伸到覆盖的第一天时只给下界「≥ N 天」。
 */
internal fun provenStreakNote(heatmap: Map<String, Long>): HeroMetricNote.Streak? {
    val days = completeHeatmap(heatmap) ?: return null
    return streakNoteFromDays(days)
}

private fun streakNoteFromDays(days: Map<LocalDate, Long>): HeroMetricNote.Streak? {
    if (days.isEmpty()) return null
    val earliest = days.keys.min()
    val latest = days.keys.max()
    var cursor = if ((days[latest] ?: 0L) > 0L) latest else latest.minusDays(1)
    if (cursor < earliest || (days[cursor] ?: 0L) <= 0L) return null
    var count = 0
    while (cursor >= earliest && (days[cursor] ?: 0L) > 0L) {
        count++
        cursor = cursor.minusDays(1)
    }
    if (count == 0) return null
    return HeroMetricNote.Streak(count, openEnded = cursor < earliest)
}

private fun completeHeatmap(heatmap: Map<String, Long>): Map<LocalDate, Long>? {
    if (heatmap.isEmpty()) return emptyMap()
    val parsed = LinkedHashMap<LocalDate, Long>(heatmap.size)
    for ((key, tokens) in heatmap) {
        val date = runCatching { LocalDate.parse(key.trim().take(10)) }.getOrNull() ?: return null
        if (parsed.put(date, tokens) != null) return null
    }
    val earliest = parsed.keys.min()
    val latest = parsed.keys.max()
    var day = earliest
    while (!day.isAfter(latest)) {
        if (day !in parsed) return null
        day = day.plusDays(1)
    }
    return parsed
}

/** 拆分不可证明时不占格。副行只写缓存读，不写净节省、毛节省或金额。 */
internal fun cacheReuseMetric(summary: Summary): TodaySecondaryMetric? {
    // 不可证明时 `v2CacheHit` 返回 null（ADR-ARCH-255）。
    val rate = v2CacheHit(summary) ?: return null
    if (!summary.cacheSplitKnown || summary.cacheReadTokens < 0L) return null
    return TodaySecondaryMetric(
        HeroMetricSlot.CacheReuse,
        rate,
        notes = listOf(HeroMetricNote.CacheRead(v2FormatTokens(summary.cacheReadTokens)))
    )
}

private fun recordMetric(stats: StatsData): TodaySecondaryMetric =
    TodaySecondaryMetric(
        HeroMetricSlot.Records,
        v2FormatNumber(stats.summary.totalRequests),
        notes = listOfNotNull(recordNote(stats)),
        opensDetails = true
    )

private fun recordNote(stats: StatsData): HeroMetricNote? {
    val comparison = stats.comparison ?: return null
    val delta = comparison.delta.requests
    return when (heroChangeCapsule(comparison, delta).kind) {
        HeroBaselineKind.New -> HeroMetricNote.New
        HeroBaselineKind.Percent -> HeroMetricNote.Baseline(
            comparisonKindPresentation(comparison.window.kind).heroBaselineRes,
            v2SignedNumber(delta.absolute)
        )
        HeroBaselineKind.Missing, HeroBaselineKind.NoAuto -> null
    }
}
