package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.widget.WidgetQuotaBarRow
import com.jeidorf.tokenledger.mobile.widget.widgetQuotaBarTitle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 紧凑来源名（ADR-ARCH-249）：窄宽度只放得下「Codex」，放不下「Codex subscription quota」。
 *
 * 旧实现靠 `name.replace(" 订阅额度", "")` 从**渲染好的文本**里削后缀——中文能削掉，英文削不掉，
 * 于是英文界面下 240dp 的额度条会把额度周期挤出标题行（每晚评审 P1-1）。
 */
class QuotaCompactNameTest {

    @Test
    fun compactNameComesFromTheSemanticLabelNotFromTheRenderedText() {
        assertEquals("Codex", QuotaProviderLabel.CanonicalSubscription("Codex").compactName("手动预算"))
        assertEquals("手动预算", QuotaProviderLabel.ManualBudget.compactName("手动预算"))
        assertEquals(
            "Codex · Team A",
            QuotaProviderLabel.CanonicalSuffixed("Codex", "Team A").compactName("手动预算")
        )
        assertEquals("Custom Vendor", QuotaProviderLabel.Raw("Custom Vendor").compactName("手动预算"))
        // 英文界面下「手动预算」这一句是 "Manual budget"；紧凑名跟着界面语言走，但**不再带产品后缀**。
        assertEquals("Manual budget", QuotaProviderLabel.ManualBudget.compactName("Manual budget"))
    }

    @Test
    fun strippingTheSubscriptionSuffixOnlyEverWorkedInChinese() {
        val englishFull = "Codex subscription quota"
        val stripped = englishFull.replace(" 订阅额度", "").replace(" 额度", "").replace("订阅额度", "").trim()
        assertEquals("旧做法在英文完整名上什么也削不掉", englishFull, stripped)
        assertEquals("Codex", QuotaProviderLabel.CanonicalSubscription("Codex").compactName("Manual budget"))
    }

    @Test
    fun englishQuotaBarTitleKeepsTheWindowAndDropsTheProductSuffix() {
        val row = WidgetQuotaBarRow(
            key = "openai-codex-local:5h",
            providerId = "openai-codex-local",
            providerName = "Codex subscription quota",
            windowLabel = "5 h",
            status = QuotaProviderStatus.Ok,
            availableFraction = 0.38f,
            availablePercent = 38,
            resetAtMillis = System.currentTimeMillis() + 49 * 60_000L,
            freshnessAtMillis = System.currentTimeMillis() - 150_000L,
            rank = 0,
            groupOrder = 0,
            compactProviderName = "Codex"
        )
        val title = widgetQuotaBarTitle(row, pinnedProvider = false, look = widgetFixtures())
        assertEquals("Codex · 5 h", title)
        // 240dp 的额度条在右侧同时有「重置 + 百分比」时，单行标题只剩约 93dp；
        // 11sp 下大约 13–15 个半角字符。这里守的是「不会把额度周期挤掉」。
        assertFalse("标题里不该再出现产品后缀：$title", title.contains("subscription"))
        assertTrue("标题长度应落在窄宽度可容范围内：$title", title.length <= 16)
    }
}
