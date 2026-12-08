package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.foundation.ComparisonKindText
import com.jeidorf.tokenledger.mobile.ui.foundation.comparisonKindText
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

/** 对比标签的**语义**（ADR-ARCH-264）：句子在资源里，这里只断言归到哪一档。 */
class InsightComparisonLabelTest {
    @Test fun customDayDrillDownKeepsItsExistingComparisonLabel() {
        val comparison = requireNotNull(
            StatsJson.parse(File("../../../fixtures/dashboard-stats-v2/complete-v2.json").readText()).comparison
        )
        assertEquals(
            ComparisonKindText.PeriodOverPeriod,
            comparisonKindText(comparison.copy(window = comparison.window.copy(kind = "periodOverPeriod")))
        )
        assertEquals(ComparisonKindText.None, comparisonKindText(null))
        assertEquals(
            ComparisonKindText.None,
            comparisonKindText(comparison.copy(window = comparison.window.copy(kind = "future-kind")))
        )
    }
}
