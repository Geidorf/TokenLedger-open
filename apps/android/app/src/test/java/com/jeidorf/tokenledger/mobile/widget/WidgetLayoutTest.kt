package com.jeidorf.tokenledger.mobile.widget

import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import org.junit.Assert.*
import org.junit.Test
import com.jeidorf.tokenledger.mobile.widgetFixtures

class WidgetLayoutTest {
    private fun provider(id: String) = WidgetQuotaProvider(id, id, QuotaProviderStatus.Ok,
        WidgetQuotaWindow("周额度", .57f, WidgetQuotaValue.Percent(57)), null, null, null, false)

    @Test fun ringBudgetUsesActualSizeAndPreservesHiddenSources() {
        assertEquals(3, widgetRingLayout(400f, 200f, 1f, 5).visibleCount)
        assertEquals(2, widgetRingLayout(200f, 200f, 1f, 5).visibleCount)
        assertEquals(1, widgetRingLayout(320f, 200f, 2f, 5).visibleCount)
        assertEquals(0, widgetRingLayout(150f, 58f, 2f, 5).visibleCount)
        val all = (1..5).map { provider("p$it") }
        assertEquals(all, widgetLayoutProviders(all, null))
        assertEquals(listOf(all[4]), widgetLayoutProviders(all, "p5"))
        assertEquals(all.take(3), selectWidgetProviders(all, null)) // 旧 MultiBar 保留
    }

    @Test fun compactRingAcceptsHostOptionRangesAndFractionalHeights() {
        // 输入覆盖XML范围和100附近取整，并非把UIAutomator外框当作LocalSize。
        for (width in listOf(110f, 149.9f, 150f, 179.9f, 180f, 187.9f, 188f, 200f, 240f, 320f)) {
            for (height in listOf(80f, 90f, 99f, 99.5f, 99.99f, 100f, 100.01f, 110f)) {
                val plan = widgetRingLayout(width, height, 1f, 4)
                assertTrue("$width x $height has no complete ring", plan.visibleCount >= 1)
                assertTrue(plan.diameterDp >= 40f)
            }
        }
    }

    @Test fun compactRingReducesColumnsWithoutRepeatingOverflow() {
        for (width in listOf(188f, 200f, 320f, 400f)) {
            val plan = widgetRingLayout(width, 99f, 1f, 4)
            assertEquals(1, plan.visibleCount)
            assertTrue(plan.compactOverflow)
        }
        assertEquals(0, widgetRingLayout(110f, 100f, 2f, 4).visibleCount)
        assertEquals(0, widgetRingLayout(180f, 100f, 2f, 4).visibleCount)
        assertEquals(0, widgetRingLayout(110f, 60f, 1f, 4).visibleCount)
        assertEquals(0, widgetRingLayout(110f, 100f, 1f, 0).visibleCount)
    }

    @Test fun regularRingHierarchyDoesNotChange() {
        assertEquals(WidgetRingLayout(2, 72f), widgetRingLayout(200f, 200f, 1f, 4))
        // 200% 字号：三行字共约 94dp，环从 66dp 让到 60dp，状态那一行才不会被「+N 来源」盖掉一截。
        assertEquals(WidgetRingLayout(1, 60f), widgetRingLayout(320f, 200f, 2f, 4))
        assertEquals(WidgetRingLayout(3, 72f), widgetRingLayout(400f, 200f, 1f, 4))
    }

    @Test fun ringValueStaysInsideTheRing() {
        assertEquals(17, widgetRingValueSp("57%", 72f, 1f))
        assertEquals(17, widgetRingValueSp("100%", 72f, 1f))
        assertEquals(14, widgetRingValueSp("57%", 40f, 1f))
        for (text in listOf("4%", "57%", "100%", "不限额", "剩 128K")) {
            for ((diameter, scale) in listOf(72f to 1f, 40f to 1f, 60f to 2f, 80f to 2f, 60f to 1.5f)) {
                val sp = widgetRingValueSp(text, diameter, scale)
                val width = estimateWidgetTextWidthDp(text, sp.toFloat(), scale, bold = true)
                assertTrue("$text in $diameter dp x$scale", width <= diameter * 10f / 12f)
            }
        }
    }

    @Test fun comboKeepsBothPurposesOrExplicitlyRejectsTheSize() {
        val regular = widgetComboLayout(400f, 200f, 1f, 3)
        assertTrue(regular.sufficient)
        assertFalse(regular.stackedUsage)
        assertEquals(3, regular.visibleCount)
        for (scale in listOf(1f, 1.5f, 2f)) {
            val narrow = widgetComboLayout(320f, 240f, scale, 3)
            assertTrue(narrow.sufficient)
            assertTrue(narrow.visibleCount >= 1)
            assertTrue(narrow.usageHeightDp > 0)
        }
        assertFalse(widgetComboLayout(320f, 80f, 2f, 3).sufficient)
        assertFalse(widgetComboLayout(140f, 240f, 2f, 3).sufficient)
    }

    @Test fun comboRowsShareTheSpareHeightAndNeverOutgrowTheCard() {
        // 放几行不变；剩下的高度匀给每一行，每行最多加 8dp。
        assertEquals(44f, widgetComboLayout(400f, 200f, 1f, 3).quotaRowHeightDp, 0.01f)
        assertEquals(45f, widgetComboLayout(400f, 320f, 1f, 1).quotaRowHeightDp, 0.01f)
        for (scale in listOf(1f, 1.3f, 1.5f, 2f)) for (height in 110..320 step 5) for (count in 1..4) {
            val plan = widgetComboLayout(400f, height.toFloat(), scale, count)
            if (!plan.sufficient) continue
            assertTrue("$height dp x$scale", plan.quotaRowHeightDp >= 37f * scale)
            assertTrue(
                "$height dp x$scale, $count sources",
                14f + plan.usageHeightDp + 12f + plan.visibleCount * plan.quotaRowHeightDp <= height + 0.01f
            )
        }
    }

    @Test fun completeCostAndPeriodRemainAccessibleWhenVisuallyReduced() {
        val usage = WidgetUsage(
            WidgetRange.Month, 987_600_000, 128640.34, 1, System.currentTimeMillis() - 150_000L, null,
            currency = com.jeidorf.tokenledger.mobile.CurrencyUnit.CNY
        )
        val state = WidgetState.Ready(null, usage)
        for (mode in listOf(WidgetMode.SingleUsage, WidgetMode.BarUsage)) {
            val normal = widgetLayoutDescription(state, WidgetConfig(mode), false, widgetFixtures())
            assertTrue(normal.contains("≈¥128,640.34"))
            assertTrue(normal.contains("本月"))
            assertTrue(normal.contains("2 分钟前"))
            val masked = widgetLayoutDescription(state, WidgetConfig(mode), true, widgetFixtures())
            assertTrue(masked.contains("¥***.*"))
            assertFalse(masked.contains("128"))
        }
    }

    @Test fun statusAndWindowMeaningNeverDependOnColorOrTransportOrder() {
        val p = provider("codex").copy(hiddenWindowCount = 2, primaryIsRoleSubstitute = true)
        assertTrue(widgetQuotaCaption(p, widgetFixtures()).contains("替代"))
        assertTrue(widgetQuotaCaption(p, widgetFixtures()).contains("+2"))
        assertEquals("可用 57%", widgetQuotaValue(p, widgetFixtures()))
        for (status in listOf(QuotaProviderStatus.Error, QuotaProviderStatus.AuthRequired)) {
            val error = p.copy(status = status)
            assertFalse(widgetQuotaValue(error, widgetFixtures()).contains("57"))
            assertFalse(providerAccessibilityDescription(error, widgetFixtures()).contains("57"))
            assertTrue(widgetQuotaStatusSymbol(error) != "●")
        }
        assertEquals("历史 57%", widgetQuotaValue(p.copy(status = QuotaProviderStatus.Stale), widgetFixtures()))
    }
}
