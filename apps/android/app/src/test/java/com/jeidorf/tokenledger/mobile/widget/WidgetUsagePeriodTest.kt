package com.jeidorf.tokenledger.mobile.widget

import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.tile.quickTileContent
import com.jeidorf.tokenledger.mobile.tileFixtures
import com.jeidorf.tokenledger.mobile.widgetFixtures
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 跨期后缓存没更新时，小组件写数据日期，不把旧数写成「今日」。 */
class WidgetUsagePeriodTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    private fun at(month: Int, day: Int, hour: Int, minute: Int = 0) = ZonedDateTime.of(2026, month, day, hour, minute, 0, 0, zone)
    private fun usage(range: WidgetRange, savedAt: ZonedDateTime?) = WidgetUsage(
        range, effectiveTokens = 1_280_000, cost = 12.5, requests = 3,
        freshnessAtMillis = savedAt?.toInstant()?.toEpochMilli(), tokenDelta = null, currency = CurrencyUnit.CNY
    )
    private fun period(range: WidgetRange, savedAt: ZonedDateTime?, now: ZonedDateTime) =
        widgetUsagePeriod(usage(range, savedAt), widgetFixtures(), now)

    @Test
    fun todayBecomesTheDataDateRightAtMidnight() {
        val saved = at(12, 24, 23, 58)
        assertEquals("今日", period(WidgetRange.Today, saved, at(12, 24, 23, 59)))
        assertEquals("12-24", period(WidgetRange.Today, saved, at(12, 25, 0)))
        assertEquals("今日", period(WidgetRange.Today, at(12, 25, 0), at(12, 25, 0)))
        assertEquals("时间未知", period(WidgetRange.Today, null, at(12, 25, 0)))
    }

    @Test
    fun theDayStartsAtMidnightOfThePhonesOwnZone() {
        val saved = at(12, 25, 1) // UTC 仍是 12-24
        assertEquals("今日", period(WidgetRange.Today, saved, at(12, 25, 9)))
        val utc = at(12, 25, 9).withZoneSameInstant(ZoneId.of("UTC"))
        assertEquals("12-24", period(WidgetRange.Today, saved, utc))
    }

    @Test
    fun weekStartsOnMondayAndMonthOnTheFirst() {
        // 2026-12-21 是周一。
        assertEquals("本周", period(WidgetRange.Week, at(12, 21, 0), at(12, 27, 23)))
        assertEquals("截至 12-20", period(WidgetRange.Week, at(12, 20, 23), at(12, 21, 0)))
        assertEquals("本月", period(WidgetRange.Month, at(12, 1, 0), at(12, 31, 23)))
        assertEquals("截至 11-30", period(WidgetRange.Month, at(11, 30, 23), at(12, 1, 0)))
    }

    @Test
    fun labelAndScreenReaderSayTheDateInsteadOfToday() {
        val now = at(12, 25, 8)
        val old = usage(WidgetRange.Today, at(12, 24, 22))
        assertEquals("12-24 有效 Token", widgetUsageTokensLabel(old, widgetFixtures(), now))
        val spoken = widgetUsageDescription(old, masked = false, look = widgetFixtures(), now = now)
        assertTrue(spoken, spoken.startsWith("12-24 有效 Token 1.3M"))
        assertFalse(spoken, spoken.contains("今日"))
        val fresh = usage(WidgetRange.Today, at(12, 25, 7))
        assertEquals("今日有效 Token", widgetUsageTokensLabel(fresh, widgetFixtures(), now))
    }

    @Test
    fun theTileUsesTheSameJudgement() {
        val now = at(12, 25, 8)
        fun tile(savedAt: ZonedDateTime?) = quickTileContent(
            WidgetState.Ready(WidgetQuota(emptyList(), emptyList()), usage(WidgetRange.Today, savedAt)),
            costMasked = false, now = now, look = tileFixtures()
        )
        for (saved in listOf(at(12, 24, 23, 59), at(12, 25, 0), at(12, 25, 7), null)) {
            val widgetSaysToday = period(WidgetRange.Today, saved, now) == "今日"
            assertEquals("$saved", widgetSaysToday, tile(saved).label.startsWith("今日"))
        }
    }

    /** 最窄的一行放不下日期时写「待更新」，不留下一个没有日期的旧数。 */
    @Test
    fun aLineTooNarrowForTheDateNeverShowsTheBareOldNumber() {
        val line = widgetPrimaryLine("12-24 1.3M", "待更新", baseFontSp = 15f, availableWidthDp = 50f, fontScale = 1f)
        assertEquals("待更新", line.text)
    }

    /** 每一档小组件都经同一处取期名；直接写「今日」标签就绕过了跨期判断。 */
    @Test
    fun everyCardSizeGoesThroughThePeriodLabel() {
        val base = java.io.File("src/main/java/com/jeidorf/tokenledger/mobile/widget")
        val cards = java.io.File(base, "WidgetModeCards.kt").readText()
        assertFalse(cards.contains("range.labelRes"))
        assertEquals(4, Regex("widgetUsageTokensLabel\\(").findAll(cards).count())
        assertEquals(2, Regex("widgetUsagePeriod\\(").findAll(cards).count())
    }
}
