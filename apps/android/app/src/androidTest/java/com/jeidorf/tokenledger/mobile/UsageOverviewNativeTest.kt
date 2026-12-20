package com.jeidorf.tokenledger.mobile

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.ui.controls.V2ChoiceSection
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** 生产看板 + 匿名夹具，传空会话不读云端。必须在 Android 运行时执行。 */
class UsageOverviewNativeTest {
    @get:Rule
    val compose = createComposeRule()
    private val list = SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)

    private fun mount(
        state: DashboardUiState = ledgerSnapshotFixture(),
        appearance: LedgerAppearance = LedgerAppearance.Light
    ) {
        val offline = state.copy(sessionState = DashboardSessionState.SignedOut)
        compose.setContent {
            CompositionLocalProvider(LocalInspectionMode provides true) {
                Box(Modifier.width(390.dp)) {
                    LedgerDashboardPreviewHost(appearance, state = offline, tokenDisplayMode = TokenDisplayMode.All)
                }
            }
        }
    }

    @Test
    fun recordCountLeadsToSearchableDetails() {
        mount()
        compose.onNode(list).performScrollToIndex(2)
        compose.onNodeWithText("记录数").performScrollTo().performClick()
        compose.onNodeWithContentDescription("搜索工具、模型或设备").assertIsDisplayed()
    }

    @Test
    fun openTrendFromSummaryReturnsToTokensNotLastCostView() {
        mount(appearance = LedgerAppearance.Dark)
        compose.onNodeWithText("趋势").performClick()
        compose.onNodeWithText("预估费用").performClick()
        compose.onNodeWithText("Token 消耗").assertIsDisplayed()
        compose.onNodeWithText("概览").performClick()
        compose.onNode(list).performScrollToIndex(2)
        compose.onNodeWithText("查看趋势", substring = true).performScrollTo().performClick()
        compose.onNodeWithText("总量含缓存，走势和变化率按有效 Token 计算").assertIsDisplayed()
    }

    @Test
    fun sourcesHeaderOpensReportEvenWithoutRemainderRow() {
        mount()
        compose.onNode(list).performScrollToIndex(3)
        compose.onNodeWithText("全部来源").performScrollTo().performClick()
        compose.onNodeWithText("用量拆分").assertIsDisplayed()
    }

    @Test
    fun updatingShowsAgeAndTemporarilyDisablesSharing() {
        mount(ledgerRefreshingSnapshotFixture())
        compose.onNodeWithContentDescription("正在刷新 · 快照截至 ", substring = true).assertIsDisplayed()
        compose.onNodeWithContentDescription("数据更新后可分享").assertIsNotEnabled()
    }

    @Test
    fun largeTextFindsOptionAfterThirtyTwoWithoutApplyingDuringTyping() {
        val clicks = mutableListOf<String>()
        val options = (1..100).map { "tool-$it" to "tool-$it" }
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                Column(Modifier.width(320.dp)) {
                    V2ChoiceSection(v2Palette(LedgerAppearance.Dark), "工具", options, emptySet(), { clicks.add(it) })
                }
            }
        }
        compose.onNodeWithText("查找工具").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("TOOL-99")
        compose.runOnIdle { assertEquals(emptyList<String>(), clicks) }
        compose.onNodeWithText("tool-99").performClick()
        compose.runOnIdle { assertEquals(listOf("tool-99"), clicks) }
    }
}
