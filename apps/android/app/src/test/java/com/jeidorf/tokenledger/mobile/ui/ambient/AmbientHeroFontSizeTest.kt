package com.jeidorf.tokenledger.mobile.ui.ambient

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 全息待机屏的主数字：单位和数字是一个整体，放不下时缩小字号，不能把「1.28M」裁成「1.28」。 */
class AmbientHeroFontSizeTest {
    /** 粗体数字约 0.58 倍字号宽、M 约 0.9、句点约 0.28，字距 −0.07，接近待机屏的主字体。 */
    private fun width(text: String): (Float) -> Float = { size ->
        text.sumOf { char ->
            (when (char) { '.', ',' -> 0.28; 'M', 'B', 'K' -> 0.9; else -> 0.58 }) - 0.07
        }.toFloat() * size
    }

    @Test
    fun textThatFitsKeepsThePreferredSize() {
        assertEquals(172f, ambientHeroFontSize(172f, 600f, width("1.28M")), 0f)
    }

    @Test
    fun textTooWideShrinksUntilTheUnitFits() {
        for (text in listOf("1.28M", "12.8M", "987.6M", "1,234.5M", "12.34B")) {
            for (available in listOf(240f, 300f, 380f, 430f)) {
                val size = ambientHeroFontSize(172f, available, width(text))
                assertTrue("$text @$available 宽 ${width(text)(size)}", width(text)(size) <= available)
                assertTrue("$text @$available 缩得过小：$size", size == 172f || width(text)(size + 2f) > available)
            }
        }
    }

    /** 实际字宽不严格随字号成比例时也不能超出。 */
    @Test
    fun pixelRoundingCannotPushTheUnitOut() {
        val stepped: (Float) -> Float = { size -> kotlin.math.ceil(size * 2.3f) + 3f }
        for (available in 120..400) {
            val size = ambientHeroFontSize(172f, available.toFloat(), stepped)
            assertTrue("$available", stepped(size) <= available)
        }
    }

    @Test
    fun noRoomYetKeepsAValidSize() {
        assertEquals(172f, ambientHeroFontSize(172f, 0f, width("1.28M")), 0f)
    }
}
