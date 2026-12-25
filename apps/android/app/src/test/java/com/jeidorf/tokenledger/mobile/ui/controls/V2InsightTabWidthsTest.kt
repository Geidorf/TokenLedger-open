package com.jeidorf.tokenledger.mobile.ui.controls

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 用量子页签各格多宽。数字按 1dp = 1px 写：字的两边至少各留 4，要滚动时各留 8，每格至少 48。 */
class V2InsightTabWidthsTest {
    private fun widths(texts: List<Int>, viewport: Int) =
        v2InsightTabWidths(texts, viewport, tight = 4, roomy = 8, touch = 48)

    @Test
    fun namesOfTheSameLengthShareTheRowEvenly() {
        assertArrayEquals("360dp 的手机", FloatArray(6) { 332 / 6f }, widths(List(6) { 28 }, viewport = 332), 0.001f)
        assertArrayEquals("字号 150%", FloatArray(6) { 332 / 6f }, widths(List(6) { 42 }, viewport = 332), 0.001f)
    }

    @Test
    fun namesOfDifferentLengthsKeepTheSameGapBetweenThem() {
        val names = listOf(58, 41, 52, 57, 60, 58)
        val row = widths(names, viewport = 384)
        assertEquals("放得下就正好铺满整行", 384f, row.sum(), 0.01f)
        assertEquals("词两边的空一样宽", 1, row.mapIndexed { index, width -> ((width - names[index]) * 10).toInt() }.toSet().size)
    }

    @Test
    fun aRowThatCannotFitGrowsPastTheViewportInsteadOfSqueezing() {
        val row = widths(listOf(58, 37, 52, 57, 60, 58), viewport = 332)
        assertArrayEquals(floatArrayOf(74f, 53f, 68f, 73f, 76f, 74f), row, 0f)
        assertTrue("比视口宽，由外面滚动", row.sum() > 332f)
        assertTrue("320dp、字号 200% 的中文也一样", widths(List(6) { 56 }, viewport = 292).all { it == 72f })
    }

    @Test
    fun everyTabStaysTouchable() {
        assertTrue(widths(listOf(90, 10, 10, 10, 10, 10), viewport = 400).all { it >= 48f })
        assertTrue(widths(listOf(90, 10, 10, 10, 10, 10), viewport = 292).all { it >= 48f })
    }
}
