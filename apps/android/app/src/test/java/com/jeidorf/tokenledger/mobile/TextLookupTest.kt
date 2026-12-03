package com.jeidorf.tokenledger.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class TextLookupTest {
    @Test
    fun mapLookupFillsPositionalPlaceholders() {
        val lookup = MapTextLookup(mapOf(7 to "%1\$s有效 Token %2\$s，更新于%3\$s"))
        assertEquals("本周有效 Token 1.28M，更新于刚刚", lookup.text(7, "本周", "1.28M", "刚刚"))
    }

    @Test
    fun mapLookupCollapsesEscapedPercent() {
        // 资源里写 `%%` 才渲染出一个百分号（ADR-ARCH-290），这条钉子防止替身把 `%%` 原样吐出来。
        val lookup = MapTextLookup(mapOf(9 to "额度未同步 · 不代表 0%%"))
        assertEquals("额度未同步 · 不代表 0%", lookup.text(9))
    }

    @Test
    fun mapLookupFailsLoudlyOnMissingId() {
        val lookup = MapTextLookup(emptyMap())
        assertThrows(IllegalArgumentException::class.java) { lookup.text(42) }
    }

    @Test
    fun noArgumentTemplateIgnoresExtraArgs() {
        val lookup = MapTextLookup(mapOf(3 to "已完成"))
        assertEquals("已完成", lookup.text(3))
    }
}
