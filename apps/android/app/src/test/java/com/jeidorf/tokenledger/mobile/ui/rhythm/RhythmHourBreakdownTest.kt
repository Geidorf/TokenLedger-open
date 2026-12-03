package com.jeidorf.tokenledger.mobile.ui.rhythm

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 读屏用的「有量的小时」列表（ADR-ARCH-260）。
 *
 * 以前这里断言的是整句中文（含「有用量的时段：」与顿号），措辞一改就红；现在只断言**挑哪些小时、
 * 按什么顺序**，句子由 `rhythmHourBreakdown(tokens, res)` 用资源拼。
 */
class RhythmHourBreakdownTest {
    @Test
    fun listsOnlyHoursWithUsageInOrder() {
        val hours = List(24) { 0L }.toMutableList().apply {
            this[9] = 1_200L
            this[14] = 35_000L
        }
        assertEquals(listOf(9 to 1_200L, 14 to 35_000L), rhythmHourUsage(hours))
    }

    @Test
    fun reportsNoHoursWhenEveryHourIsEmpty() {
        assertEquals(emptyList<Pair<Int, Long>>(), rhythmHourUsage(List(24) { 0L }))
    }
}
