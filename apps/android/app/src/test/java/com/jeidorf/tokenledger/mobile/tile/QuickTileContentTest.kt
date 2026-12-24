package com.jeidorf.tokenledger.mobile.tile

import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.widget.QuickTileStore
import com.jeidorf.tokenledger.mobile.widget.WidgetQuota
import com.jeidorf.tokenledger.mobile.widget.WidgetQuotaBarRow
import com.jeidorf.tokenledger.mobile.widget.WidgetRange
import com.jeidorf.tokenledger.mobile.widget.WidgetState
import com.jeidorf.tokenledger.mobile.widget.WidgetUsage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.jeidorf.tokenledger.mobile.tileFixtures
import com.jeidorf.tokenledger.mobile.widget.quickTileKickDue
import com.jeidorf.tokenledger.mobile.widget.widgetRefreshRanges

/** 快捷设置磁贴：挑最紧窗口、可用口径、历史与费用回退、隐藏费用与读屏。 */
class QuickTileContentTest {
    private fun row(
        provider: String,
        window: String?,
        percent: Int?,
        rank: Int,
        status: QuotaProviderStatus = QuotaProviderStatus.Ok,
        reset: Long? = null,
        substitute: Boolean = false,
        compact: String = provider
    ) = WidgetQuotaBarRow(
        key = "$provider:$window", providerId = provider.lowercase(), providerName = provider, windowLabel = window,
        status = status, availableFraction = percent?.let { it / 100f }, availablePercent = percent,
        resetAtMillis = reset, freshnessAtMillis = System.currentTimeMillis() - 150_000L, rank = rank, groupOrder = rank, roleSubstitute = substitute,
        compactProviderName = compact
    )

    private fun usage(cost: Double?, range: WidgetRange = WidgetRange.Today) =
        WidgetUsage(range, effectiveTokens = 1_000, cost = cost, requests = 3, freshnessAtMillis = System.currentTimeMillis(), tokenDelta = null, currency = com.jeidorf.tokenledger.mobile.CurrencyUnit.CNY)

    private fun ready(rows: List<WidgetQuotaBarRow>, usage: WidgetUsage? = usage(12.5)) =
        WidgetState.Ready(quota = WidgetQuota(providers = emptyList(), rows = rows), usage = usage)

    @Test
    fun showsTheTightestAvailableWindowAndTodaysCost() {
        val content = quickTileContent(
            ready(listOf(
                row("Codex", "每周", 72, rank = 0),
                row("Claude 订阅额度", "5 小时", 12, rank = 1, // 多给 30 秒余量：格式化在稍后才发生，不能正好卡在分钟边界上。
                reset = System.currentTimeMillis() + 49 * 60_000L + 30_000L,
                compact = "Claude"),
                row("Antigravity", "5 小时", 40, rank = 2)
            )),
            costMasked = false
        , look = tileFixtures())
        assertEquals("可用 12%", content.label)
        // 副行只写来源：今日费用接在后面会被系统省略号吃掉金额，留在读屏里。
        assertEquals("Claude 5 小时", content.subtitle)
        assertTrue(content.active)
        assertEquals("Claude 5 小时，可用 12%（额度告急），49 分钟后重置，今日预估费用 ≈¥12.50", content.stateDescription)
    }

    @Test
    fun tiesGoToTheHigherPriorityWindowAndErrorsAreSkipped() {
        val rows = listOf(
            row("Codex", "5 小时", 30, rank = 3),
            row("Claude", "每周", 30, rank = 1),
            row("Antigravity", null, null, rank = 4, status = QuotaProviderStatus.Error)
        )
        assertEquals("Claude", tightestQuotaRow(rows)?.providerName)
    }

    @Test
    fun substituteWindowIsLabelledInText() {
        val content = quickTileContent(ready(listOf(row("Codex", "5 小时", 50, 0, substitute = true))), costMasked = false, look = tileFixtures())
        assertEquals("Codex 替代·5 小时", content.subtitle)
    }

    @Test
    fun staleWindowsAreHistoricalAndNotActive() {
        val content = quickTileContent(
            ready(listOf(row("Claude", "5 小时", 40, 0, status = QuotaProviderStatus.Stale)), usage = null),
            costMasked = false
        , look = tileFixtures())
        assertEquals("历史 40%", content.label)
        assertEquals("Claude 5 小时 · 待刷新", content.subtitle)
        assertFalse(content.active)
    }

    @Test
    fun fallsBackToTodaysCostThenToNoData() {
        val costOnly = quickTileContent(ready(emptyList()), costMasked = false, look = tileFixtures())
        assertEquals("今日 ≈¥12.50", costOnly.label)
        assertEquals("额度未同步", costOnly.subtitle)
        // 用量缓存不是「今日」时不冒充今日费用。
        val weekOnly = quickTileContent(ready(emptyList(), usage(99.0, WidgetRange.Week)), costMasked = false, look = tileFixtures())
        assertEquals("暂无数据", weekOnly.subtitle)
        assertFalse(weekOnly.active)
        assertEquals("暂无数据", quickTileContent(WidgetState.NoData, costMasked = false, look = tileFixtures()).subtitle)
        val signedOut = quickTileContent(WidgetState.NeedLogin, costMasked = false, look = tileFixtures())
        assertEquals("未登录", signedOut.subtitle)
        assertFalse(signedOut.active)
    }

    @Test
    fun costCachedBeforeMidnightIsNotCalledToday() {
        val midnight = 1_800_000_000_000L
        fun saved(at: Long?) = usage(12.5).copy(savedAtEpochMillis = at)
        val yesterday = quickTileContent(ready(emptyList(), saved(midnight - 60_000L)), costMasked = false, todayStartEpochMs = midnight, look = tileFixtures())
        assertEquals("暂无数据", yesterday.subtitle)
        assertFalse(yesterday.active)
        val unknown = quickTileContent(ready(emptyList(), saved(null)), costMasked = false, todayStartEpochMs = midnight, look = tileFixtures())
        assertEquals("暂无数据", unknown.subtitle)
        // 额度仍在，只是不再带上隔夜的「今日」费用。
        val withQuota = quickTileContent(
            ready(listOf(row("Claude", "5 小时", 30, 0)), saved(midnight - 60_000L)), costMasked = false, todayStartEpochMs = midnight
        , look = tileFixtures())
        assertEquals("Claude 5 小时", withQuota.subtitle)
        val fresh = quickTileContent(ready(emptyList(), saved(midnight + 60_000L)), costMasked = false, todayStartEpochMs = midnight, look = tileFixtures())
        assertEquals("今日 ≈¥12.50", fresh.label)
    }

    @Test
    fun unknownCostIsSaidNotZeroed() {
        val content = quickTileContent(ready(emptyList(), usage(null)), costMasked = false, look = tileFixtures())
        assertEquals("今日 不可得", content.label)
    }

    @Test
    fun olderSystemsHearTheCostThroughTheContentDescription() {
        val content = quickTileContent(ready(listOf(row("Codex", "每周", 72, 0))), costMasked = false, look = tileFixtures())
        // Android 11 起：看得见的两行，完整的那段走 stateDescription，不念两遍。
        assertEquals("可用 72%，Codex 每周", quickTileContentDescription(content, 30))
        // 更早的系统没有 stateDescription：完整的那段（含今日费用）放进 contentDescription。
        for (sdk in listOf(26, 28, 29)) {
            assertEquals(content.stateDescription, quickTileContentDescription(content, sdk))
            assertTrue(quickTileContentDescription(content, sdk).contains("今日预估费用 ≈¥12.50"))
        }
        val masked = quickTileContent(ready(listOf(row("Codex", "每周", 72, 0))), costMasked = true, look = tileFixtures())
        assertTrue(quickTileContentDescription(masked, 29).endsWith("今日预估费用已隐藏"))
        assertFalse(quickTileContentDescription(masked, 29).contains("12.50"))
    }

    @Test
    fun maskedCostNeverLeaks() {
        val content = quickTileContent(ready(listOf(row("Codex", "每周", 72, 0))), costMasked = true, look = tileFixtures())
        assertEquals("Codex 每周", content.subtitle)
        assertTrue(content.stateDescription.endsWith("今日预估费用已隐藏"))
        assertFalse(content.stateDescription.contains("12.50"))
    }

    @Test
    fun withoutSubtitleTheLabelCarriesTheSource() {
        val content = quickTileContent(ready(listOf(row("Codex", "每周", 72, 0))), costMasked = false, supportsSubtitle = false, look = tileFixtures())
        assertEquals("Codex 每周 可用 72%", content.label)
        assertNull(content.subtitle)
    }

    @Test
    fun kickIsThrottledButSurvivesClockGoingBack() {
        assertTrue(quickTileKickDue(0L, 1_000_000L))
        assertFalse(quickTileKickDue(1_000_000L, 1_000_000L + 60_000L))
        assertTrue(quickTileKickDue(1_000_000L, 1_000_000L + QuickTileStore.KICK_INTERVAL_MS))
        assertTrue(quickTileKickDue(5_000_000L, 1_000_000L))
    }

    @Test
    fun refreshRangesAddTodayForTheQuickTile() {
        val week = setOf(RangeKey.Week)
        assertEquals(week, widgetRefreshRanges(week, tileAdded = false))
        assertEquals(week + RangeKey.Today, widgetRefreshRanges(week, tileAdded = true))
        assertEquals(setOf(RangeKey.Today), widgetRefreshRanges(emptySet(), tileAdded = false))
    }
}
