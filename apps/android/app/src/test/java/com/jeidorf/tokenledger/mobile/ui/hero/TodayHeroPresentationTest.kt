package com.jeidorf.tokenledger.mobile.ui.hero

import com.jeidorf.tokenledger.mobile.CacheSavings
import com.jeidorf.tokenledger.mobile.CacheSavingsPriceBasis
import com.jeidorf.tokenledger.mobile.ComparisonDelta
import com.jeidorf.tokenledger.mobile.ComparisonPeriod
import com.jeidorf.tokenledger.mobile.ComparisonSeriesPoint
import com.jeidorf.tokenledger.mobile.ComparisonWindow
import com.jeidorf.tokenledger.mobile.MetricDelta
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.Summary
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.ToolStat
import com.jeidorf.tokenledger.mobile.UsageComparison
import com.jeidorf.tokenledger.mobile.assignToolChartSlots
import com.jeidorf.tokenledger.mobile.ui.foundation.LEDGER_CHART_SLOT_OTHER
import com.jeidorf.tokenledger.mobile.ui.foundation.v2CacheHit
import com.jeidorf.tokenledger.mobile.ui.sources.todaySourceRows
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.jeidorf.tokenledger.mobile.R

class TodayHeroPresentationTest {
    @Test
    fun changeCapsuleUsesFourNeutralPhrases() {
        val comparison = comparison(tokens = MetricDelta(10.0, 8.2, "up"))
        val up = heroChangeCapsule(comparison, comparison.delta.tokens)
        assertEquals(HeroBaselineKind.Percent, up.kind)
        assertEquals("+8.2%", up.percentText)
        assertEquals(true, up.arrowUp)

        val down = heroChangeCapsule(comparison, MetricDelta(-4.0, -3.2, "down"))
        assertEquals("−3.2%", down.percentText)
        assertEquals(false, down.arrowUp)

        val flat = heroChangeCapsule(comparison, MetricDelta(0.0, 0.04, "flat"))
        assertEquals("0.0%", flat.percentText)
        assertNull(flat.arrowUp)

        val fresh = heroChangeCapsule(comparison, MetricDelta(10.0, null, "new"))
        assertEquals(HeroBaselineKind.New, fresh.kind)
        // ADR-ARCH-279：三种非百分比说法只断语义，句子在资源里。
        assertNull(fresh.percentText)
        assertNull(fresh.arrowUp)

        val missing = heroChangeCapsule(comparison, MetricDelta(0.0, null, "flat"))
        assertEquals(HeroBaselineKind.Missing, missing.kind)
        assertNull(missing.percentText)
        assertNull(missing.arrowUp)

        val noAuto = heroChangeCapsule(null, comparison.delta.tokens)
        assertEquals(HeroBaselineKind.NoAuto, noAuto.kind)
        assertNull(noAuto.percentText)
        assertNull(noAuto.arrowUp)
        assertNull(heroBaselineCaption(null))
        assertEquals(R.string.comparison_day_baseline, heroBaselineCaption(comparison))
    }

    @Test
    fun metricStripKeepsThreeSlotsAndOmitsUnprovenCache() {
        val withCache = stats(summary = provenSummary(), comparison = hourlyComparison())
        val full = todayMetricStrip(withCache)
        assertEquals(TODAY_SECONDARY_SLOT_COUNT, full.size)
        // ADR-ARCH-280：断槽位、数值与备注语义，标签与单位在资源里。
        assertEquals(
            listOf(HeroMetricSlot.ActiveHours, HeroMetricSlot.CacheReuse, HeroMetricSlot.Records),
            full.map { it?.slot }
        )
        assertEquals("2/3", full[0]?.value)
        assertEquals(HeroUnit.Hours, full[0]?.unit)
        assertEquals(v2CacheHit(provenSummary()), full[1]?.value)
        assertEquals(
            listOf(HeroMetricNote.CacheRead(v2FormatTokens(216_400L))),
            full[1]?.notes
        )
        assertEquals(v2FormatNumber(3_127L), full[2]?.value)
        assertTrue(full[2]?.notes?.any { it is HeroMetricNote.Baseline } == true)

        val unknownCache = todayMetricStrip(stats(summary = Summary(totalRequests = 4L), comparison = null))
        assertEquals(TODAY_SECONDARY_SLOT_COUNT, unknownCache.size)
        assertNull(unknownCache[0])
        assertNull(unknownCache[1])
        assertEquals(HeroMetricSlot.Records, unknownCache[2]?.slot)
        assertEquals(emptyList<HeroMetricNote>(), unknownCache[2]?.notes)

        // 不写净节省、不写金额：语义层里根本不存在这两种说法。
        val spoken = full.joinToString(" ") { metric ->
            listOfNotNull(metric?.value, metric?.notes?.joinToString(" ")).joinToString(" ")
        }
        assertFalse(spoken.contains("净节省"))
        assertFalse(spoken.contains("12.40"))
    }

    @Test
    fun streakOnlyWhenHeatmapCoverageIsComplete() {
        assertEquals(HeroMetricNote.Streak(3, openEnded = true), provenStreakNote(mapOf(
            "2026-07-13" to 1L,
            "2026-07-14" to 2L,
            "2026-07-15" to 3L
        )))
        assertEquals(HeroMetricNote.Streak(2, openEnded = false), provenStreakNote(mapOf(
            "2026-07-13" to 0L,
            "2026-07-14" to 2L,
            "2026-07-15" to 3L
        )))
        assertNull(provenStreakNote(mapOf(
            "2026-07-13" to 1L,
            "2026-07-15" to 3L
        )))
    }

    @Test
    fun trendActionNamesThePeakWithoutInventingAClock() {
        val stats = stats(comparison = hourlyComparison())
        assertEquals("10:00", todayPeakLabel(stats))
        assertEquals("10:00", todayTrendAction(todayPeakLabel(stats)).peak)
        assertNull(todayTrendAction(null).peak)
        assertEquals("13:05", peakClockLabel("2026-07-15T13:05:00+08:00"))
        assertEquals("07-15", peakClockLabel("2026-07-15"))
        assertNull(peakClockLabel("25:00"))
        // ADR-ARCH-279：断两个数与口径，不再断句子。
        val effective = heroTokenSubline(provenSummary(), TokenDisplayMode.Effective)
        assertEquals(TokenDisplayMode.Effective, effective.mode)
        assertEquals(v2FormatTokens(920_000L), effective.first)
        assertEquals(v2FormatTokens(360_000L), effective.second)
        val all = heroTokenSubline(provenSummary(), TokenDisplayMode.All)
        assertEquals(TokenDisplayMode.All, all.mode)
        assertEquals(v2FormatTokens(provenSummary().effectiveTokens), all.first)
    }

    @Test
    fun sourceRowsKeepTopThreeAndNeutralRemainder() {
        val tools = listOf(
            tool("codex", 500L),
            tool("claude", 400L),
            tool("pi", 300L),
            tool("antigravity", 200L),
            tool("grok", 100L)
        )
        val rows = todaySourceRows(tools, TokenDisplayMode.Effective, displayedTotal = 1_500L, limit = 3, otherLabel = "其他")
        assertEquals(listOf("codex", "claude", "pi", "其他"), rows.map { it.name })
        assertEquals(assignToolChartSlots(listOf("codex", "claude", "pi")), rows.take(3).map { it.slot })
        assertEquals(LEDGER_CHART_SLOT_OTHER, rows.last().slot)
        assertEquals(300L, rows.last().tokens)
        assertTrue(rows.take(3).all { it.opensEntity })
        assertFalse(rows.last().opensEntity)

        val collided = todaySourceRows(
            listOf(tool("codex", 10L), tool("marvis", 9L)),
            TokenDisplayMode.Effective,
            displayedTotal = 19L,
            limit = 3,
            otherLabel = "其他"
        )
        assertEquals(listOf(2, 3), collided.map { it.slot })
        assertEquals(listOf("codex", "marvis"), collided.map { it.name })
    }

    private fun provenSummary() = Summary(
        inputTokens = 920_000L,
        outputTokens = 360_000L,
        cachedTokens = 248_400L,
        cacheReadTokens = 216_400L,
        cacheWriteTokens = 32_000L,
        totalRequests = 3_127L,
        cacheSavings = CacheSavings(
            readSavedUsd = 12.40,
            writePremiumUsd = 1.0,
            netSavedUsd = 12.40,
            fallbackPricedReadTokens = 0L,
            fallbackPricedWriteTokens = 0L,
            priceBasis = CacheSavingsPriceBasis.LocalPrices
        )
    )

    private fun stats(
        summary: Summary = provenSummary(),
        comparison: UsageComparison? = null,
        heatmap: Map<String, Long> = emptyMap()
    ) = StatsData(
        summary = summary,
        tools = emptyMap(),
        models = emptyMap(),
        trends = emptyList(),
        heatmap = heatmap,
        history = emptyList(),
        machines = emptyList(),
        meta = null,
        comparison = comparison
    )

    private fun hourlyComparison(): UsageComparison = comparison(
        tokens = MetricDelta(200.0, 12.4, "up"),
        requests = MetricDelta(348.0, 12.5, "up"),
        series = listOf(
            ComparisonSeriesPoint("09:00", tokens = 0L, requests = 0L, cost = 0.0),
            ComparisonSeriesPoint("10:00", tokens = 700L, requests = 2L, cost = 0.2),
            ComparisonSeriesPoint("11:00", tokens = 100L, requests = 1L, cost = 0.1)
        ),
        previous = listOf(
            ComparisonSeriesPoint("09:00", tokens = 50L, requests = 1L, cost = 0.0)
        )
    )

    private fun comparison(
        tokens: MetricDelta,
        requests: MetricDelta = MetricDelta(1.0, 1.0, "up"),
        series: List<ComparisonSeriesPoint> = emptyList(),
        previous: List<ComparisonSeriesPoint> = emptyList()
    ) = UsageComparison(
        window = ComparisonWindow(
            kind = "dayOverDay",
            timezone = "Asia/Shanghai",
            bucket = "hour",
            currentStart = "2026-07-15T00:00:00+08:00",
            currentEnd = "2026-07-15T11:00:00+08:00",
            previousStart = "2026-07-14T00:00:00+08:00",
            previousEnd = "2026-07-14T11:00:00+08:00",
            alignedThrough = "11:00"
        ),
        current = ComparisonPeriod(summary = Summary(), series = series),
        previous = ComparisonPeriod(summary = Summary(), series = previous),
        delta = ComparisonDelta(
            tokens = tokens,
            requests = requests,
            cost = MetricDelta(0.2, 4.0, "up")
        )
    )

    private fun tool(name: String, tokens: Long) = ToolStat(
        name = name,
        input = tokens,
        output = 0L,
        cached = 0L,
        total = tokens,
        cost = 0.0,
        requests = 1L
    )
}
