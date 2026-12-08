package com.jeidorf.tokenledger.mobile.ui.quota

import com.jeidorf.tokenledger.mobile.QuotaAmount
import com.jeidorf.tokenledger.mobile.QuotaDisplayValue
import com.jeidorf.tokenledger.mobile.QuotaUnit
import com.jeidorf.tokenledger.mobile.QuotaValueText
import com.jeidorf.tokenledger.mobile.quotaValueText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 大号额度数值的「主数字 + 次级标签」拆法（ADR-ARCH-256）。
 *
 * 拆不拆只看 `QuotaValueText` 的**语义**：`Available` 才把「可用」摘成次级标签，其余保持一句话。
 * 渲染（`可用` 这个词、单位怎么写）由 `QuotaValueText.render(res)` 与 `QuotaAmount.render(res)` 决定，
 * 它们属于 composable 层，纯 JUnit 里拿不到 `Resources`——所以这里断语义，不端句子。
 */
class V2QuotaHeadlinePresentationTest {

    @Test
    fun availablePercentageBecomesAmountPlusQualifier() {
        val text = quotaValueText(
            QuotaDisplayValue.Progress(43.0, 100.0, 57.0, QuotaUnit.Percent, 0.43f)
        )
        assertEquals(QuotaValueText.Available(QuotaAmount("57", QuotaUnit.Percent, null)), text)
        assertTrue(text is QuotaValueText.Available)
    }

    @Test
    fun availableCreditsUseTheSameQualifierPath() {
        val text = quotaValueText(QuotaDisplayValue.Absolute(null, 100.0, 2.5, QuotaUnit.Credits))
        assertEquals(QuotaValueText.Available(QuotaAmount("2.5", QuotaUnit.Credits, null)), text)
    }

    @Test
    fun usedAmountAndUnavailableStatusKeepTheirOriginalMeaning() {
        assertEquals(
            QuotaValueText.Used(QuotaAmount("17", QuotaUnit.Requests, null)),
            quotaValueText(QuotaDisplayValue.Absolute(17.0, null, null, QuotaUnit.Requests))
        )
        // 没有数值时是 null：调用点退回状态文案，而不是画一个假数字。
        assertEquals(null, quotaValueText(null))
    }
}
