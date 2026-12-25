package com.jeidorf.tokenledger.mobile.ui.details

import com.jeidorf.tokenledger.mobile.CurrencyUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T10.175：云端明细按小时聚合上传，`session_id` 固定为 `"agg"`（T10.172 P1-3），
 * 会话 ID 与「按此会话过滤」对这类行没有意义。覆盖标题改名、云端行不出现会话过滤、
 * 以及行点击的 TalkBack 提示写清会打开什么；本机若存在非 `"hour"` 粒度的真实会话，
 * 三者都应保持改动前的会话详情行为。
 */
class V2DetailRowTest {
    @Test
    fun costDisplayPreservesUnknownZeroRecordPrecisionAndPrivacy() {
        assertEquals("不可得", detailCostText(null, false, CurrencyUnit.USD, 7.2, "不可得"))
        assertEquals("不可得", detailCostText(Double.NaN, false, CurrencyUnit.USD, 7.2, "不可得"))
        assertEquals("≈$0.00", detailCostText(0.0, false, CurrencyUnit.USD, 7.2, "不可得"))
        assertEquals("≈$0.0025", detailCostText(0.0025, false, CurrencyUnit.USD, 7.2, "不可得"))
        // 人民币按传入的汇率换算；单条记录不足 1 元保留 4 位。
        assertEquals("≈¥0.0180", detailCostText(0.0025, false, CurrencyUnit.CNY, 7.2, "不可得"))
        assertNull(detailCostText(42.0, true, CurrencyUnit.USD, 7.2, "不可得"))
        assertNull(detailCostText(null, true, CurrencyUnit.CNY, 7.2, "不可得"))
    }

    @Test
    fun cloudSearchDoesNotPromiseIndividualSessions() {
        assertEquals(DetailSearchHintKind.Aggregate, detailSearchHintKind("HOUR"))
        assertEquals(DetailSearchHintKind.Session, detailSearchHintKind("request"))
    }

    @Test
    fun clearActionRequiresAnAppliedTermAndDoesNotReplaceNewSearches() {
        assertFalse(detailSearchCanClear(null, ""))
        assertFalse(detailSearchCanClear(null, "new"))
        assertTrue(detailSearchCanClear("tool", "tool"))
        assertTrue(detailSearchCanClear("tool", " tool "))
        assertTrue(detailSearchCanClear("tool", " "))
        assertFalse(detailSearchCanClear("tool", "model"))
    }

    @Test
    fun cloudHourlyGranularityRenamesDialogToHourlyAggregateRecord() {
        // ADR-ARCH-238：这里只断「是哪一种弹窗」，措辞在 values*/strings.xml。
        assertEquals(V2DetailDialogKind.CloudAggregate, v2DetailDialogKind("hour"))
        // 详情 v2 RPC 与旧三参回退大小写可能不同，判断需要不区分大小写。
        assertEquals(V2DetailDialogKind.CloudAggregate, v2DetailDialogKind("HOUR"))
    }

    @Test
    fun nonCloudGranularityKeepsOriginalSessionDialogTitle() {
        assertEquals(V2DetailDialogKind.Session, v2DetailDialogKind("request"))
        assertEquals(V2DetailDialogKind.Session, v2DetailDialogKind(""))
    }

    @Test
    fun cloudHourlyGranularityReplacesSessionIdWithAggregateNotice() {
        assertTrue(v2DetailNeedsAggregateNotice("hour"))
    }

    @Test
    fun nonCloudGranularityHasNoAggregateNoticeSoSessionIdStillShows() {
        assertFalse(v2DetailNeedsAggregateNotice("request"))
    }

    @Test
    fun cloudHourlyGranularityNeverShowsSessionFilterEvenWithHandlerAndSessionId() {
        assertFalse(v2DetailShowSessionFilter(granularity = "hour", sessionId = "agg", hasFilterHandler = true))
        // 聚合行有时会话 ID 非空（真实历史数据），仍然不该出现过滤入口。
        assertFalse(v2DetailShowSessionFilter(granularity = "hour", sessionId = "not-blank", hasFilterHandler = true))
    }

    @Test
    fun nonCloudGranularityKeepsSessionFilterWhenHandlerAndSessionIdPresent() {
        assertTrue(v2DetailShowSessionFilter(granularity = "request", sessionId = "real-session", hasFilterHandler = true))
    }

    @Test
    fun nonCloudGranularityStillRequiresHandlerAndNonBlankSessionId() {
        assertFalse(v2DetailShowSessionFilter(granularity = "request", sessionId = "real-session", hasFilterHandler = false))
        assertFalse(v2DetailShowSessionFilter(granularity = "request", sessionId = "", hasFilterHandler = true))
    }

    @Test
    fun rowClickAccessibilityLabelStatesHourlyAggregateRecordForCloudRows() {
        assertEquals(V2DetailDialogKind.CloudAggregate, v2DetailDialogKind("hour"))
        // 读屏提示 = 「打开 %1$s」套上**这个身份自己的**标题。以前两条用例都只断身份枚举，
        // 传错标题或把动作名整个丢掉仍然会绿（每晚评审 P1-4）。
        assertEquals(
            "打开小时聚合记录",
            v2DetailOpenLabel("打开%1\$s", "小时聚合记录")
        )
        // 两种身份必须指向不同的标题资源——那条断言在 `test:frontend` 里读源码做
        // （JVM 单测跑在资源桩上，所有 R.string.* 都是 0，比 id 没有意义）。
    }

    @Test
    fun rowClickAccessibilityLabelStatesSessionDetailForNonCloudRows() {
        assertEquals(V2DetailDialogKind.Session, v2DetailDialogKind("request"))
        assertEquals("打开会话详情", v2DetailOpenLabel("打开%1\$s", "会话详情"))
        // 英文模板同样要落在「动词 + 标题」上；下标写错（比如 %2$s）这里会直接对不上。
        assertEquals("Open Hourly aggregate", v2DetailOpenLabel("Open %1\$s", "Hourly aggregate"))
        assertEquals("Open Session details", v2DetailOpenLabel("Open %1\$s", "Session details"))
    }
}
