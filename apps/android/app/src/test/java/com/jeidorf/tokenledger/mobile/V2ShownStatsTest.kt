package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.foundation.V2ShownStatsHolder
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ShownStatsTracker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** 查询先换、数据后到的那一段，屏上放哪一份（[V2ShownStatsTracker]）。 */
class V2ShownStatsTest {
    private val today = DashboardQuery(range = RangeKey.Today)
    private val week = DashboardQuery(range = RangeKey.Week)

    private fun stats(tokens: Long): StatsData = StatsData(
        summary = Summary(inputTokens = tokens),
        tools = emptyMap(),
        models = emptyMap(),
        trends = emptyList(),
        heatmap = emptyMap(),
        history = emptyList(),
        machines = emptyList(),
        meta = null
    )

    @Test
    fun changingTheRangeKeepsTheOldNumbersInPlaceAndSaysTheyArePrevious() {
        val tracker = V2ShownStatsTracker()
        val old = stats(100)
        assertFalse(tracker.frame(ROOT, today, old, loading = false).previous)

        val waiting = tracker.frame(ROOT, week, old, loading = true)
        assertSame(old, waiting.stats)
        assertTrue(waiting.previous)
        // 解释这份旧数要按它自己回答的查询，不能按人刚换的那个。
        assertEquals(today, waiting.query)

        val fresh = stats(700)
        val arrived = tracker.frame(ROOT, week, fresh, loading = false)
        assertSame(fresh, arrived.stats)
        assertFalse(arrived.previous)
        assertEquals(week, arrived.query)
    }

    @Test
    fun changingBackBeforeTheNewNumbersArriveMakesTheOldOnesCurrentAgain() {
        val tracker = V2ShownStatsTracker()
        val old = stats(100)
        tracker.frame(ROOT, today, old, loading = false)
        assertTrue(tracker.frame(ROOT, week, old, loading = true).previous)

        val back = tracker.frame(ROOT, today, old, loading = true)
        assertSame(old, back.stats)
        assertFalse(back.previous)
        assertEquals(today, back.query)
    }

    @Test
    fun withNothingToShowTheQueryIsAlwaysTheOneBeingAsked() {
        val tracker = V2ShownStatsTracker()
        assertEquals(today, tracker.frame(ROOT, today, null, loading = true).query)
        val failed = tracker.frame(ROOT, week, null, loading = false)
        assertEquals(week, failed.query)
        assertFalse(failed.previous)
    }

    @Test
    fun refreshingTheSameQueryNeverMarksTheNumbersAsPrevious() {
        val tracker = V2ShownStatsTracker()
        val shown = stats(100)
        tracker.frame(ROOT, today, shown, loading = false)

        assertFalse(tracker.frame(ROOT, today, shown, loading = true).previous)
        // 重读途中手里那份被清掉（跨日）：同一页留着的那份仍然顶着，直到读完。
        assertEquals(shown, tracker.frame(ROOT, today, null, loading = true).stats)
        assertNull(tracker.frame(ROOT, today, null, loading = false).stats)
    }

    @Test
    fun aPageBelowNeverShowsTheNumbersOfThePageItWasOpenedFrom() {
        val tracker = V2ShownStatsTracker()
        val root = stats(100)
        tracker.frame(ROOT, today, root, loading = false)

        // 刚点进去：手里还是上一页的那份，这一页按「还没有」处理。
        assertNull(tracker.frame(TOOL, today, root, loading = true).stats)
        val tool = stats(40)
        assertSame(tool, tracker.frame(TOOL, today, tool, loading = true).stats)
        // 从工具页再进模型页，同样不拿工具页的数顶着。
        assertNull(tracker.frame(MODEL, today, tool, loading = true).stats)
    }

    @Test
    fun goingBackShowsWhatWasThereWhenLeavingWithoutABlankStep() {
        val tracker = V2ShownStatsTracker()
        val root = stats(100)
        val tool = stats(40)
        val model = stats(9)
        tracker.frame(ROOT, week, root, loading = false)
        tracker.frame(TOOL, week, tool, loading = false)
        tracker.frame(MODEL, week, model, loading = false)

        val backToTool = tracker.frame(TOOL, week, model, loading = true)
        assertSame(tool, backToTool.stats)
        assertFalse(backToTool.previous)
        tracker.frame(TOOL, week, tool, loading = false)
        val backToRoot = tracker.frame(ROOT, week, tool, loading = true)
        assertSame(root, backToRoot.stats)
        assertFalse(backToRoot.previous)

        // 退回来以后，后面那几页的就丢掉了：再进去是一次新的读取。
        tracker.frame(ROOT, week, root, loading = false)
        assertNull(tracker.frame(TOOL, week, root, loading = true).stats)
    }

    @Test
    fun aFailedReadLeavesNothingBehind() {
        val tracker = V2ShownStatsTracker()
        val root = stats(100)
        tracker.frame(ROOT, today, root, loading = false)
        tracker.frame(TOOL, today, root, loading = true)

        assertNull(tracker.frame(TOOL, today, null, loading = false).stats)
        // 重试途中也没有旧内容可放。
        assertNull(tracker.frame(TOOL, today, null, loading = true).stats)
    }

    @Test
    fun aScreenRebuiltHalfwayStillKnowsWhichQueryTheOldNumbersAnswer() {
        val holder = V2ShownStatsHolder()
        val old = stats(100)
        holder.trackerFor(ACCOUNT).frame(ROOT, today, old, loading = false)
        holder.trackerFor(ACCOUNT).frame(ROOT, week, old, loading = true)

        // 读到一半转了屏：重建后的第一帧，手里仍是上一个范围的数。
        val rebuilt = holder.trackerFor(ACCOUNT).frame(ROOT, week, old, loading = true)
        assertSame(old, rebuilt.stats)
        assertTrue(rebuilt.previous)
        assertEquals(today, rebuilt.query)
    }

    @Test
    fun signingOutLeavesNoNumbersForTheNextAccountOrTheNextSignIn() {
        val holder = V2ShownStatsHolder()
        holder.trackerFor(ACCOUNT).frame(ROOT, today, stats(100), loading = false)

        assertNull(holder.trackerFor("another-account").frame(ROOT, today, null, loading = true).stats)
        holder.trackerFor(null)
        assertNull(holder.trackerFor(ACCOUNT).frame(ROOT, today, null, loading = true).stats)
    }

    private companion object {
        const val ROOT = "dashboard-root:global"
        const val ACCOUNT = "account"
        const val TOOL = "tool:codex:global"
        const val MODEL = "model:gpt-5:global"
    }
}
