package com.jeidorf.tokenledger.mobile.wallpaper

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WallpaperTextTest {
    /** 一个汉字算两格宽，其余一格。 */
    private fun width(text: String): Float = text.sumOf { (if (it.code > 0x2E7F) 2 else 1).toInt() }.toFloat()

    private fun lines(sentence: String, ago: String?, maxWidth: Int) = twoLines(sentence, ago, maxWidth.toFloat(), ::width)

    @Test
    fun aShortSentenceStaysOnOneLine() {
        assertEquals(listOf("codex 的请求由 openai/gpt-5 完成 · 9 秒前"), lines("codex 的请求由 openai/gpt-5 完成", "9 秒前", 60))
        assertEquals(listOf("Gateway idle"), lines("Gateway idle", null, 60))
    }

    @Test
    fun englishBreaksBetweenWords() {
        assertEquals(
            listOf("A request from codex was served by", "deepseek/deepseek-chat · 9 s ago"),
            lines("A request from codex was served by deepseek/deepseek-chat", "9 s ago", 36)
        )
    }

    @Test
    fun aSentenceThatJustFitsLeavesTheTimeAloneOnTheSecondLine() {
        assertEquals(listOf("codex 的请求由 openai/gpt-5 完成", "9 秒前"), lines("codex 的请求由 openai/gpt-5 完成", "9 秒前", 34))
    }

    @Test
    fun theTimeIsNeverCutOff() {
        val sentence = "codex 的请求（group/long-context）：moonshot/kimi-k2 返回 429、zhipu/glm-4.6 返回 503，已切换到 deepseek/deepseek-chat，已接通"
        for (max in 24..120) {
            val lines = lines(sentence, "12 分钟前", max)
            assertTrue("at $max: $lines", lines.size <= 2)
            assertTrue("at $max: $lines", lines.last().endsWith("12 分钟前"))
            assertTrue("at $max: $lines", lines.all { width(it) <= max })
        }
    }

    @Test
    fun oneEndlessWordIsBrokenAnywayAndNothingIsLost() {
        val name = "x".repeat(50)
        assertEquals(listOf("x".repeat(30), "x".repeat(20)), lines(name, null, 30))
    }
}
