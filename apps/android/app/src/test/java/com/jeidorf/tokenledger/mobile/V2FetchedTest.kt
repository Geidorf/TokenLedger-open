package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.foundation.V2Fetched
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 页面自己去读的内容，重读途中与读失败时屏上还剩什么（[V2Fetched]）。 */
class V2FetchedTest {
    private val nothing = V2Fetched<String, String>()

    @Test
    fun nothingReadYetIsNeitherPreviousNorFailed() {
        assertNull(nothing.value)
        assertFalse(nothing.isPreviousFor(TODAY))
        assertNull(nothing.failureFor(TODAY))
    }

    @Test
    fun askingSomethingElseKeepsTheOldAnswerButStopsVouchingForIt() {
        val today = nothing.read(TODAY, "5 个会话")
        assertFalse(today.isPreviousFor(TODAY))
        assertEquals("5 个会话", today.value)
        assertTrue(today.isPreviousFor(WEEK))

        val week = today.read(WEEK, "31 个会话")
        assertEquals("31 个会话", week.value)
        assertFalse(week.isPreviousFor(WEEK))
    }

    @Test
    fun aFailedRereadOfTheSameQuestionKeepsWhatWasRead() {
        val failed = nothing.read(TODAY, "5 个会话").failed(TODAY, "断网")
        assertEquals("5 个会话", failed.value)
        assertFalse(failed.isPreviousFor(TODAY))
        assertEquals("断网", failed.failureFor(TODAY))

        // 再读成了，失败的话就收走。
        assertNull(failed.read(TODAY, "6 个会话").failureFor(TODAY))
    }

    @Test
    fun aFailedNewQuestionDropsTheOldAnswerInsteadOfPassingItOff() {
        val failed = nothing.read(TODAY, "5 个会话").failed(WEEK, "断网")
        assertNull(failed.value)
        assertEquals("断网", failed.failureFor(WEEK))
        // 换回原来的范围：上一个问题的失败不算在它头上。
        assertNull(failed.failureFor(TODAY))
        assertFalse(failed.isPreviousFor(TODAY))
    }

    private companion object {
        const val TODAY = "today"
        const val WEEK = "week"
    }
}
