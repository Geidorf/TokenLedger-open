package com.jeidorf.tokenledger.mobile

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.ui.details.DetailListSummary
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailListHeader
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailRow
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailSearch
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Palette
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test

/** 只挂载明细组件，不登录、不读缓存。需在有 Android 运行时的验收机执行。 */
class UsageDetailsNativeTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun appliedSearchClearsWithoutEditingTheTermAgain() {
        val changes = mutableListOf<String?>()
        compose.setContent {
            val current = remember { mutableStateOf<String?>(null) }
            V2DetailSearch(v2Palette(LedgerAppearance.Light), current.value, "hour") {
                current.value = it
                changes.add(it)
            }
        }
        compose.onNode(hasSetTextAction()).performTextInput("  tool  ")
        compose.onNodeWithText("搜索").performClick()
        compose.onNodeWithText("清除").performClick()
        compose.runOnIdle { assertEquals(listOf("tool", null), changes) }
    }

    @Test
    fun largeTypeLeavesTotalsUnclippedAndHourlyNumbersReachableWithoutLeakingCost() {
        val header = DetailListSummary("3,127 条记录 · 1.28M 含缓存 Token", "缓存复用 19%")
        val detail = LogHistoryItem(
            id = 1, tool = "tool", model = "long-model-name", machineId = "studio",
            inputTokens = 1_234_567, outputTokens = 12_000, cachedTokens = 30_000,
            timestamp = "2026-07-15T10:00:00+08:00", sessionId = "agg", cost = 37.49, requests = 18
        )
        compose.setContent {
            val palette = v2Palette(LedgerAppearance.Dark)
            CompositionLocalProvider(
                LocalDensity provides Density(LocalDensity.current.density, 2f),
                LocalDashboardCurrency provides CurrencyUnit.USD,
                LocalCostMaskEnabled provides true
            ) {
                Column(Modifier.width(320.dp)) {
                    V2DetailListHeader(palette, header)
                    V2DetailRow(palette, detail, TokenDisplayMode.All, "hour") {}
                }
            }
        }
        val layouts = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(header.totals, useUnmergedTree = true)
            .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        assertFalse(layouts.single().hasVisualOverflow)
        val amount = hasText("37.49", substring = true) or hasContentDescription("37.49", substring = true)
        compose.onAllNodes(amount, useUnmergedTree = true).assertCountEquals(0)
        compose.onNode(hasClickAction()).performClick()
        compose.onNodeWithText("小时聚合记录").assertIsDisplayed()
        compose.onNodeWithText("1,276,567", useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithText(detail.timestamp, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        compose.onAllNodes(amount, useUnmergedTree = true).assertCountEquals(0)
        compose.onNodeWithText("agg", substring = true).assertDoesNotExist()
        compose.onNodeWithText("按此会话过滤").assertDoesNotExist()
        compose.onNodeWithText("关闭").performClick()
        compose.onNodeWithText("小时聚合记录").assertDoesNotExist()
    }
}
