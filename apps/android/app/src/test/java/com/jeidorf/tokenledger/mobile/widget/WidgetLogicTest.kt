package com.jeidorf.tokenledger.mobile.widget

import com.jeidorf.tokenledger.mobile.CurrencyUnit.CNY
import com.jeidorf.tokenledger.mobile.CurrencyUnit.USD
import com.jeidorf.tokenledger.mobile.Summary
import com.jeidorf.tokenledger.mobile.QuotaDisplayValue
import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.QuotaScope
import com.jeidorf.tokenledger.mobile.QuotaSource
import com.jeidorf.tokenledger.mobile.QuotaUnit
import com.jeidorf.tokenledger.mobile.QuotaWindowSnapshot
import com.jeidorf.tokenledger.mobile.QuotaWindowStatus
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import com.jeidorf.tokenledger.mobile.widgetFixtures

/**
 * 小组件纯逻辑单测（T8.7）。仅覆盖脱离 Android 框架的纯函数（切换循环、阈值分档、
 * 渲染态裁决、格式化边界、四端口径恒等）。Context/加密缓存/Glance 渲染相关逻辑不在此测，
 * 由真机验收覆盖。组织方式对照 StatsJsonTest。
 */
class WidgetLogicTest {

    // region 模式持久化

    @Test
    fun modeFromStorageMapsLegacyAndNewKeys() {
        assertEquals(WidgetMode.MultiRing, WidgetMode.fromStorage("multi_ring"))
        assertEquals(WidgetMode.MultiRing, WidgetMode.fromStorage("quota"))
        assertEquals(WidgetMode.MultiBar, WidgetMode.fromStorage("multi_bar"))
        assertEquals(WidgetMode.SingleUsage, WidgetMode.fromStorage("usage"))
        assertEquals(WidgetMode.SingleUsage, WidgetMode.fromStorage("single_usage"))
        assertEquals(WidgetMode.BarUsage, WidgetMode.fromStorage("bar_usage"))
        assertEquals(WidgetMode.BarUsage, WidgetMode.fromStorage("combo"))
        assertEquals(WidgetMode.BarUsage, WidgetMode.fromStorage(null))
    }

    @Test
    fun publicProvidersHaveFixedModesWhileLegacyProviderRetainsCompatibilityChoices() {
        assertEquals(
            listOf(WidgetMode.MultiRing, WidgetMode.SingleUsage, WidgetMode.BarUsage, WidgetMode.QuotaBars),
            publicWidgetModes()
        )
        assertEquals(
            WidgetMode.MultiRing,
            providerLockedWidgetMode("com.jeidorf.tokenledger.mobile.widget.TokenLedgerRingWidgetReceiver")
        )
        assertEquals(
            WidgetMode.SingleUsage,
            providerLockedWidgetMode("com.jeidorf.tokenledger.mobile.widget.TokenLedgerBarWidgetReceiver")
        )
        assertEquals(
            WidgetMode.BarUsage,
            providerLockedWidgetMode("com.jeidorf.tokenledger.mobile.widget.TokenLedgerComboWidgetReceiver")
        )
        assertEquals(null, providerLockedWidgetMode("com.jeidorf.tokenledger.mobile.widget.TokenLedgerWidgetReceiver"))
        assertEquals(
            listOf(
                WidgetMode.MultiRing, WidgetMode.SingleUsage, WidgetMode.BarUsage, WidgetMode.QuotaBars, WidgetMode.MultiBar
            ),
            configurableWidgetModes(WidgetMode.MultiBar)
        )
        assertEquals(publicWidgetModes(), configurableWidgetModes(WidgetMode.SingleUsage))
    }

    @Test
    fun sharedRefreshStopsOnlyAfterEveryProviderInstanceIsGone() {
        assertTrue(shouldCancelWidgetRefresh(0))
        assertTrue(!shouldCancelWidgetRefresh(1))
        assertTrue(!shouldCancelWidgetRefresh(4))
    }

    // endregion

    // region 范围循环

    @Test
    fun rangeCyclesTodayWeekMonth() {
        assertEquals(WidgetRange.Week, nextWidgetRange(WidgetRange.Today))
        assertEquals(WidgetRange.Month, nextWidgetRange(WidgetRange.Week))
        assertEquals(WidgetRange.Today, nextWidgetRange(WidgetRange.Month))
    }

    // endregion

    // region 来源选择

    private fun provider(id: String) = WidgetQuotaProvider(
        id = id,
        name = id,
        status = QuotaProviderStatus.Ok,
        primary = null,
        secondary = null,
        resetAtMillis = null,
        freshnessAtMillis = System.currentTimeMillis(),
        stale = false
    )

    @Test
    fun providerSelectionDefaultsToStableTopThree() {
        val providers = listOf(provider("codex"), provider("claude"), provider("antigravity"), provider("other"))
        assertEquals(listOf("codex", "claude", "antigravity"), selectWidgetProviders(providers, null).map { it.id })
    }

    @Test
    fun providerSelectionCanPinOneVisibleSourceWithoutCycling() {
        val companyProviderId = "company-openapi-0123456789abcdef01234567"
        val providers = listOf(
            provider("codex"),
            provider("claude"),
            provider("antigravity"),
            provider(companyProviderId)
        )
        assertEquals(listOf("claude"), selectWidgetProviders(providers, "claude").map { it.id })
        assertEquals(
            listOf(companyProviderId),
            selectWidgetProviders(providers, companyProviderId).map { it.id }
        )
        assertEquals(providers.take(3), selectWidgetProviders(providers, "missing"))
    }

    // endregion

    // region 可用额度阈值分档（20% / 50% 分界，严格小于，D4/T10.152 三端统一）

    @Test
    fun thresholdBandBoundaries() {
        assertEquals(WidgetThresholdBand.Danger, widgetAvailabilityBand(0f))
        assertEquals(WidgetThresholdBand.Danger, widgetAvailabilityBand(0.199f))
        // 边界落在档位的下沿：0.20 属于偏紧，0.50 属于正常；写清楚免得后来人改成 <=。
        assertEquals(WidgetThresholdBand.Warn, widgetAvailabilityBand(0.20f))
        assertEquals(WidgetThresholdBand.Warn, widgetAvailabilityBand(0.499f))
        assertEquals(WidgetThresholdBand.Normal, widgetAvailabilityBand(0.50f))
        assertEquals(WidgetThresholdBand.Normal, widgetAvailabilityBand(1.0f))
    }

    /** 0/100% 是最常见的真实取值，两端都不应落错档位。 */
    @Test
    fun thresholdBandExtremes() {
        assertEquals(WidgetThresholdBand.Danger, widgetAvailabilityBand(0f))
        assertEquals(WidgetThresholdBand.Normal, widgetAvailabilityBand(1f))
    }

    /**
     * 负值与超过 100% 的可用比例不应落错档位：都只应比正常边界更极端，不应翻转。
     * T10.152 评审曾指出这两端此前未被覆盖。
     */
    @Test
    fun thresholdBandOutOfRangeFractionsStayInBounds() {
        assertEquals(WidgetThresholdBand.Danger, widgetAvailabilityBand(-1f))
        assertEquals(WidgetThresholdBand.Normal, widgetAvailabilityBand(2f))
    }

    /**
     * `<` 对 NaN 的 IEEE 754 比较恒为 false，所以两个分支都不成立，此前落到
     * `else -> Normal`——把「未知」折算成了「正常」。T10.152 曾把这当作既有行为
     * 锁定；T10.170 与桌面 `quotaOverview.ts` 的 `quotaLevel`
     * （`!Number.isFinite(remainingPercent)` 判 critical）及 [QuotaSeverityTest]
     * 的同一改动对齐，非有限值现在单列第一分支判 Danger，不再 fail-open
     * （GLB-01：未知不得看起来安全）。±Infinity 同属非有限值，一并覆盖：两个
     * 方向都不会被误判为「正常」。
     */
    @Test
    fun nonFiniteFractionsFailClosedToDangerMatchingDesktop() {
        assertEquals(WidgetThresholdBand.Danger, widgetAvailabilityBand(Float.NaN))
        assertEquals(WidgetThresholdBand.Danger, widgetAvailabilityBand(Float.POSITIVE_INFINITY))
        assertEquals(WidgetThresholdBand.Danger, widgetAvailabilityBand(Float.NEGATIVE_INFINITY))
    }

    // endregion

    // region 渲染态裁决

    private val sampleQuota = WidgetQuota(providers = emptyList())
    private val sampleUsage = WidgetUsage(
        range = WidgetRange.Today,
        effectiveTokens = 1L,
        cost = 0.0,
        requests = 0L,
        freshnessAtMillis = null,
        tokenDelta = null
    )

    @Test
    fun noSessionResolvesToNeedLogin() {
        assertEquals(
            WidgetState.NeedLogin,
            resolveWidgetState(hasSession = false, quota = sampleQuota, usage = sampleUsage)
        )
    }

    @Test
    fun sessionWithoutAnyCacheResolvesToNoData() {
        assertEquals(
            WidgetState.NoData,
            resolveWidgetState(hasSession = true, quota = null, usage = null)
        )
    }

    @Test
    fun sessionWithEitherCacheResolvesToReady() {
        assertTrue(resolveWidgetState(true, quota = sampleQuota, usage = null) is WidgetState.Ready)
        assertTrue(resolveWidgetState(true, quota = null, usage = sampleUsage) is WidgetState.Ready)
    }

    // endregion

    // region 四端口径恒等：有效 Token = 输入 + 输出（引用现有 Summary 模型）

    @Test
    fun effectiveTokensIsInputPlusOutput() {
        val summary = Summary(totalTokens = 999, inputTokens = 400, outputTokens = 600, cachedTokens = 123)
        assertEquals(1000L, summary.effectiveTokens)
    }

    // endregion

    // region compact 格式化边界

    @Test
    fun compactTokenBoundaries() {
        assertEquals("999", formatCompactTokens(999L))
        assertEquals("1.0K", formatCompactTokens(1_000L))
        assertEquals("1.2M", formatCompactTokens(1_200_000L))
        assertEquals("987.6M", formatCompactTokens(987_600_000L))
        assertEquals("2.1B", formatCompactTokens(2_100_000_000L))
    }

    /** A-Q1：小组件保留一位小数（REQ-WIDGET-03），但与应用一样先舍入再选单位，不再出现 `1000.0K`。 */
    @Test
    fun compactTokensCarryIntoTheNextUnitAfterRounding() {
        assertEquals("999.5K", formatCompactTokens(999_499L))
        assertEquals("999.5K", formatCompactTokens(999_500L))
        assertEquals("1.0M", formatCompactTokens(999_950L))
        assertEquals("1.0M", formatCompactTokens(999_999L))
        assertEquals("1.0B", formatCompactTokens(999_950_000L))
        assertEquals("-1.0M", formatCompactTokens(-999_999L))
    }

    @Test
    fun cnyFormattingKeepsFiveAndSixDigitCostsStable() {
        assertEquals("≈¥12,345.67", formatWidgetCost(12_345.67, CNY))
        assertEquals("≈¥128,640.34", formatWidgetCost(128_640.34, CNY))
        // 币种跟应用里选的一致：选美元时小组件也是美元。
        assertEquals("≈$17,866.71", formatWidgetCost(17_866.71, USD))
        assertEquals("$***.*", formatWidgetCost(17_866.71, USD, masked = true))
        assertEquals("¥***.*", formatWidgetCost(128_640.34, CNY, masked = true))
    }

    /** T10.154 A19：挂件与应用同一个金额格式；读不到写「不可得」，已知 0 写 ≈¥0.00，两者分得开。 */
    @Test
    fun cnyFormattingNeverTurnsUnknownIntoZero() {
        assertEquals("≈¥0.00", formatWidgetCost(0.0, CNY))
        assertEquals("<¥0.01", formatWidgetCost(0.004, CNY))
        assertEquals("不可得", formatWidgetCost(null, CNY))
        assertEquals("不可得", formatWidgetCost(Double.NaN, CNY))
        assertEquals("不可得", formatWidgetCost(Double.POSITIVE_INFINITY, CNY))
        assertEquals("不可得", formatWidgetCost(-1.0, CNY))
        assertEquals("¥***.*", formatWidgetCost(null, CNY, masked = true))
    }

    /** R-11：挂件变化率一律取整，负号 U+2212，与应用同一套符号规则。 */
    @Test
    fun widgetDeltaPercentIsRoundedAndSigned() {
        assertEquals("+12%", formatDeltaPercent(12.4))
        assertEquals("−5%", formatDeltaPercent(-4.5))
        assertEquals("0%", formatDeltaPercent(0.4))
        assertEquals("", formatDeltaPercent(null))
    }

    @Test
    fun constrainedQuotaLabelsExposeHiddenAndSubstituteSemanticsAsText() {
        assertEquals(null, formatHiddenWindowCount(0))
        assertEquals(null, formatHiddenWindowCount(-1))
        assertEquals("+2", formatHiddenWindowCount(2))
        assertEquals("每周", formatWidgetWindowLabel("每周", roleSubstitute = false, look = widgetFixtures()))
        assertEquals("替代·5 小时", formatWidgetWindowLabel("5 小时", roleSubstitute = true, look = widgetFixtures()))
    }

    @Test
    fun quotaRingUsesAvailableFractionNotUsedFraction() {
        fun percent(used: Double) = QuotaDisplayValue.Progress(used, 100.0, 100.0 - used, QuotaUnit.Percent, (used / 100.0).toFloat())
        val window = widgetProgressQuotaWindow("周额度", percent(43.0), QuotaWindowStatus.Ok)
        assertEquals(0.57f, window.availableFraction!!, 0.0001f)
        assertEquals(WidgetQuotaValue.Percent(57), window.value)
        // 非百分比窗口按 used ÷ limit 折算；超额钳到 0。
        val requests = QuotaDisplayValue.Progress(110.0, 100.0, null, QuotaUnit.Requests, 1f)
        assertEquals(0f, widgetProgressQuotaWindow("请求", requests, QuotaWindowStatus.Ok).availableFraction!!, 0.0001f)
    }

    /**
     * A-Q2：环、条、文字与档位都跟**显示的整数**走。已用 80.4% 显示「20%」，档位是偏紧；
     * 此前比例按未取整的 19.6% 画、文字却四舍五入成 20%，同一个环数字说偏紧、颜色说告急。
     */
    @Test
    fun quotaRingFractionAndBandFollowTheDisplayedInteger() {
        fun percent(used: Double) = QuotaDisplayValue.Progress(used, 100.0, 100.0 - used, QuotaUnit.Percent, (used / 100.0).toFloat())
        val cases = listOf(
            49.5 to ("50%" to WidgetThresholdBand.Normal),
            50.4 to ("50%" to WidgetThresholdBand.Normal),
            50.5 to ("49%" to WidgetThresholdBand.Warn),
            79.5 to ("20%" to WidgetThresholdBand.Warn),
            80.4 to ("20%" to WidgetThresholdBand.Warn),
            80.5 to ("19%" to WidgetThresholdBand.Danger),
            99.6 to ("0%" to WidgetThresholdBand.Danger)
        )
        for ((used, expected) in cases) {
            val window = widgetProgressQuotaWindow("周额度", percent(used), QuotaWindowStatus.Ok)
            assertEquals("已用 $used", expected.first, window.value.render(widgetFixtures()))
            assertEquals("已用 $used", expected.second, widgetAvailabilityBand(window.availableFraction!!))
        }
    }

    @Test
    fun themeStorageDefaultsToSystemAndRoundTrips() {
        assertEquals(WidgetThemeMode.System, WidgetThemeMode.fromStorage(null))
        assertEquals(WidgetThemeMode.Light, WidgetThemeMode.fromStorage("light"))
        assertEquals(WidgetThemeMode.Dark, WidgetThemeMode.fromStorage("dark"))
    }

    @Test
    fun widgetFontScaleNeverCancelsTheUsersSystemScale() {
        assertEquals(1f, widgetFontCompensation(1f), 0.001f)
        assertEquals(1f, widgetFontCompensation(1.5f), 0.001f)
        assertEquals(1f, widgetFontCompensation(2f), 0.001f)
        assertEquals(1f, widgetFontCompensation(2f, maxRenderedScale = 1f), 0.001f)
    }

    @Test
    fun widgetLargeTextReflowsToFewerCompleteProviderUnits() {
        assertEquals(3, visibleWidgetProviderCount(3, 250f, 110f, 1f))
        assertEquals(2, visibleWidgetProviderCount(3, 250f, 110f, 1.5f))
        assertEquals(1, visibleWidgetProviderCount(3, 250f, 110f, 2f))
        assertEquals(1, visibleWidgetProviderCount(3, 170f, 110f, 1f))
    }

    @Test
    fun costLabelGivesWayBeforeTheAmountIsClipped() {
        // 金额带 ≈ 之后多一个字符：窄卡先省标签，金额（含 ≈）始终完整。
        val cny = com.jeidorf.tokenledger.mobile.CurrencyUnit.CNY
        val usd = com.jeidorf.tokenledger.mobile.CurrencyUnit.USD
        fun line(cost: String, widthDp: Float, fontScale: Float = 1f) = widgetFittingText(
            listOf("预估费用 $cost", "预估 $cost", cost), 10f, WidgetMetrics.innerWidthDp(widthDp), fontScale, bold = true
        )
        val large = formatWidgetCost(128_640.34, cny)
        assertEquals("≈¥128,640.34", large)
        // 最窄的 110dp 卡：六位整数的金额放不下全称，退到批准缩写；常见金额仍写全称。
        assertEquals("预估 ≈¥128,640.34", line(large, 110f))
        assertEquals("预估费用 ≈¥128,640.34", line(large, 130f))
        assertEquals("预估费用 ≈$18.04", line(formatWidgetCost(18.04, usd), 110f))
        assertEquals("预估费用 <$0.01", line(formatWidgetCost(0.004, usd), 110f))
        assertEquals("预估费用 不可得", line(formatWidgetCost(null, usd), 110f))
        assertEquals("预估费用 ¥***.*", line(formatWidgetCost(1.0, cny, masked = true), 110f))
        // 再放不下就只写金额；连金额也放不下时仍给金额，不给空串。
        val huge = formatWidgetCost(1_234_567_890.12, cny)
        assertEquals(huge, line(huge, 110f))
        assertEquals(large, line(large, 40f))
        // 截图夹具的尺寸不受影响：320dp、字号 200% 仍写全称。
        assertEquals("预估费用 ≈$128,640.34", line(formatWidgetCost(128_640.34, usd), 320f, 2f))
        // 任何宽度与字号下，选出来的那一行都以完整金额结尾，且放得下时确实放得下。
        for (width in 110..400 step 10) for (scale in listOf(1f, 1.3f, 1.5f, 2f)) {
            val chosen = line(large, width.toFloat(), scale)
            assertTrue("$width@$scale: $chosen", chosen.endsWith(large))
            if (chosen != large) {
                assertTrue(
                    "$width@$scale: $chosen",
                    estimateWidgetTextWidthDp(chosen, 10f, scale, bold = true) <= WidgetMetrics.innerWidthDp(width.toFloat())
                )
            }
        }
        assertEquals("", widgetFittingText(emptyList(), 10f, 100f, 1f))
    }

    @Test
    fun textWidthEstimateCountsTheEstimateMarkAndScalesWithFont() {
        val plain = estimateWidgetTextWidthDp("¥128,640.34", 11f, 1f, bold = true)
        val marked = estimateWidgetTextWidthDp("≈¥128,640.34", 11f, 1f, bold = true)
        assertEquals(0.6f * 11f * 1.03f, marked - plain, 0.01f)
        assertEquals(marked * 2f, estimateWidgetTextWidthDp("≈¥128,640.34", 11f, 2f, bold = true), 0.01f)
        assertEquals(40f, estimateWidgetTextWidthDp("预估费用", 10f, 1f), 0.01f)
        // 偏宽取值：Roboto 粗体下「≈¥128,640.34」实际约 6.2em，估算不得小于它。
        assertTrue(marked >= 6.2f * 11f)
        // 小于 1 的字号倍率不缩小估算；非法字号给 0。
        assertEquals(marked, estimateWidgetTextWidthDp("≈¥128,640.34", 11f, 0.85f, bold = true), 0.01f)
        assertEquals(marked, estimateWidgetTextWidthDp("≈¥128,640.34", 11f, Float.NaN, bold = true), 0.01f)
        assertEquals(0f, estimateWidgetTextWidthDp("≈¥1.00", Float.NaN, 1f), 0f)
    }

    @Test
    fun splitUsageFallsBackWhenTheCostColumnCannotHoldTheAmount() {
        val large = estimateWidgetTextWidthDp("≈¥128,640.34", 11f, 1.3f, bold = true)
        // 210dp、字号 130%：右栏 90dp 放不下六位整数的金额，改成上下两条；矮卡只留主 Token。
        assertTrue(large > widgetSplitCostColumnWidthDp(210f))
        assertEquals(WidgetUsageLayout.Stacked, widgetUsageLayout(210f, 110f, 1.3f, large))
        assertEquals(WidgetUsageLayout.PrimaryOnly, widgetUsageLayout(210f, 58f, 1.3f, large))
        // 放得下就照旧分栏；不传金额宽度时行为不变。
        assertEquals(WidgetUsageLayout.Split, widgetUsageLayout(250f, 58f, 1.3f, large))
        assertEquals(WidgetUsageLayout.Split, widgetUsageLayout(210f, 110f, 1.3f))
        val normal = estimateWidgetTextWidthDp("≈¥128,640.34", 11f, 1f, bold = true)
        assertEquals(WidgetUsageLayout.Split, widgetUsageLayout(210f, 58f, 1f, normal))
        assertEquals(WidgetUsageLayout.Split, widgetUsageLayout(400f, 80f, 1f, normal))
        assertEquals(95f, widgetSplitCostColumnWidthDp(220f), 0.01f)
        assertEquals(0f, widgetSplitCostColumnWidthDp(10f), 0f)
    }

    @Test
    fun stackedUsageDropsTheCostLineWhenTheAmountAloneCannotFit() {
        // 110×100dp、字号 200%：内宽放不下单独一个六位整数的金额，只留主 Token（金额在读屏里）。
        val amount = "≈¥128,640.34"
        val wide = estimateWidgetTextWidthDp(amount, 10f, 2f, bold = true)
        assertTrue(wide > WidgetMetrics.innerWidthDp(110f))
        assertEquals(WidgetUsageLayout.PrimaryOnly, widgetUsageLayout(110f, 100f, 2f, stackedCostWidthDp = wide))
        // 常见金额、正常字号、够宽的卡都照旧上下两条；不传宽度时行为不变。
        assertEquals(
            WidgetUsageLayout.Stacked,
            widgetUsageLayout(110f, 100f, 2f, stackedCostWidthDp = estimateWidgetTextWidthDp("≈$18.04", 10f, 2f, bold = true))
        )
        assertEquals(
            WidgetUsageLayout.Stacked,
            widgetUsageLayout(110f, 100f, 1f, stackedCostWidthDp = estimateWidgetTextWidthDp(amount, 10f, 1f, bold = true))
        )
        assertEquals(WidgetUsageLayout.Stacked, widgetUsageLayout(320f, 110f, 2f, stackedCostWidthDp = wide))
        assertEquals(WidgetUsageLayout.Stacked, widgetUsageLayout(110f, 100f, 2f))
        // 任何尺寸与字号：只要排成上下两条，金额那一行就放得下。
        for (width in 110..400 step 10) for (scale in listOf(1f, 1.3f, 1.5f, 2f)) {
            val needed = estimateWidgetTextWidthDp(amount, 10f, scale, bold = true)
            if (widgetUsageLayout(width.toFloat(), 110f, scale, stackedCostWidthDp = needed) == WidgetUsageLayout.Stacked) {
                assertTrue("$width@$scale", needed <= WidgetMetrics.innerWidthDp(width.toFloat()))
            }
        }
    }

    @Test
    fun primaryOnlyLineKeepsTheWholeNumberInsteadOfClippingIt() {
        // 够宽：范围和数字写在一行，字号不变。
        assertEquals(WidgetPrimaryLine("本月 987.6M", 17f), widgetPrimaryLine("本月 987.6M", "987.6M", 17f, 234f, 1f))
        // 110dp、字号 200%：先省掉范围，再把字号降到数字放得下为止。
        val inner = WidgetMetrics.innerWidthDp(110f)
        val narrow = widgetPrimaryLine("本月 987.6M", "987.6M", 15f, inner, 2f)
        assertEquals("987.6M", narrow.text)
        assertTrue(narrow.fontSp < 15f && narrow.fontSp >= WIDGET_PRIMARY_MIN_SP)
        assertTrue(estimateWidgetTextWidthDp(narrow.text, narrow.fontSp, 2f, bold = true) <= inner)
        // 任何宽度与字号：选出来的那一行放得下，且数字与单位完整。
        for (width in 110..400 step 10) for (scale in listOf(1f, 1.3f, 1.5f, 2f)) {
            val available = WidgetMetrics.innerWidthDp(width.toFloat())
            val line = widgetPrimaryLine("本月 987.6M", "987.6M", if (width < 180) 15f else 17f, available, scale)
            assertTrue("$width@$scale: $line", line.text.endsWith("987.6M"))
            assertTrue("$width@$scale: $line", estimateWidgetTextWidthDp(line.text, line.fontSp, scale, bold = true) <= available)
        }
        // 实在放不下也不低于最小字号、不给空串。
        assertEquals(WidgetPrimaryLine("9,876.5M", WIDGET_PRIMARY_MIN_SP), widgetPrimaryLine("本月 9,876.5M", "9,876.5M", 15f, 10f, 2f))
    }

    @Test
    fun usageAndMessageLayoutsReflowAtTwoHundredPercentInsteadOfClipping() {
        assertEquals(WidgetUsageLayout.Split, widgetUsageLayout(250f, 58f, 1f))
        assertEquals(WidgetUsageLayout.PrimaryOnly, widgetUsageLayout(250f, 58f, 2f))
        assertEquals(WidgetUsageLayout.Stacked, widgetUsageLayout(250f, 110f, 2f))
        assertTrue(shouldUseCompactWidgetMessage(58f, 1f))
        assertTrue(shouldUseCompactWidgetMessage(110f, 2f))
        assertTrue(!shouldUseCompactWidgetMessage(110f, 1f))
    }

    @Test
    fun freshnessBelongsToTheDisplayedPrimaryWindowNotANewerSecondaryWindow() {
        val now = Instant.parse("2026-07-28T04:00:00Z")
        fun snapshot(id: String, observedAt: Instant) = QuotaWindowSnapshot(
            providerId = "codex",
            windowId = id,
            windowLabel = id,
            scope = QuotaScope.ConsumerSubscription,
            source = QuotaSource.LocalAuthorized,
            status = QuotaWindowStatus.Ok,
            used = 42.0,
            limit = 100.0,
            remaining = 58.0,
            unit = QuotaUnit.Percent,
            windowMinutes = 300,
            resetsAt = null,
            observedAt = observedAt.toString(),
            fetchedAt = observedAt.toString(),
            staleAfterSeconds = 3_600,
            reasonCode = null
        )
        val primary = snapshot("primary", now.minusSeconds(10 * 60))
        val newerSecondary = snapshot("secondary", now.minusSeconds(60))

        val look = widgetFixtures()
        assertEquals(
            "10 分钟前",
            widgetFreshnessText(primaryWindowFreshnessAtMillis(primary), look, now.toEpochMilli())
        )
        assertEquals(
            "1 分钟前",
            widgetFreshnessText(primaryWindowFreshnessAtMillis(newerSecondary), look, now.toEpochMilli())
        )
        assertEquals(
            "时间未知",
            widgetFreshnessText(primaryWindowFreshnessAtMillis(null), look, now.toEpochMilli())
        )
    }

    @Test
    fun talkBackDescriptionIncludesFullFreshAndStaleSemanticsButNeverErrorPercent() {
        fun accessibleProvider(status: QuotaProviderStatus) = WidgetQuotaProvider(
            id = "codex",
            name = "Codex · 工作账号",
            status = status,
            primary = WidgetQuotaWindow(
                label = "每周",
                availableFraction = if (status == QuotaProviderStatus.Error) null else 0.42f,
                value = if (status == QuotaProviderStatus.Error) {
                    WidgetQuotaValue.Unavailable
                } else {
                    WidgetQuotaValue.Percent(42)
                },
                status = when (status) {
                    QuotaProviderStatus.Stale -> QuotaWindowStatus.Stale
                    QuotaProviderStatus.Error -> QuotaWindowStatus.Error
                    else -> QuotaWindowStatus.Ok
                }
            ),
            secondary = null,
            resetAtMillis = System.currentTimeMillis() + 2 * 3_600_000L + 90_000L,
            freshnessAtMillis = System.currentTimeMillis() - 510_000L,
            stale = status == QuotaProviderStatus.Stale
        )

        val fresh = providerAccessibilityDescription(accessibleProvider(QuotaProviderStatus.Ok), widgetFixtures())
        assertTrue(fresh.contains("Codex · 工作账号"))
        assertTrue(fresh.contains("每周"))
        assertTrue(fresh.contains("42%可用"))
        // 倒计时在渲染时算（ADR-ARCH-342）：给 90 秒余量，避开分钟边界（2h1m ~ 2h2m）。
        assertTrue(fresh.contains("h") && fresh.contains("后重置"))
        assertTrue(fresh.contains("更新于8 分钟前"))

        val stale = providerAccessibilityDescription(accessibleProvider(QuotaProviderStatus.Stale), widgetFixtures())
        assertTrue(stale.contains("历史数据"))
        assertTrue(stale.contains("42%可用"))

        val error = providerAccessibilityDescription(accessibleProvider(QuotaProviderStatus.Error), widgetFixtures())
        assertTrue(error.contains("不可用"))
        assertTrue(!error.contains("42%"))
    }

    // endregion

    // region 相对时间边界（0 / 59m / 1h / 23h59m / 跨天）

    @Test
    fun relativeTimeBoundaries() {
        assertEquals("刚刚", formatRelativeTime(0L, widgetFixtures()))
        assertEquals("59 分钟前", formatRelativeTime(59L * 60_000L, widgetFixtures()))
        assertEquals("1 小时前", formatRelativeTime(60L * 60_000L, widgetFixtures()))
        assertEquals("23 小时前", formatRelativeTime(23L * 3_600_000L + 59L * 60_000L, widgetFixtures()))
        assertEquals("1 天前", formatRelativeTime(24L * 3_600_000L, widgetFixtures()))
    }

    @Test
    fun relativeTimeClampsNegativeToNow() {
        assertEquals("刚刚", formatRelativeTime(-5_000L, widgetFixtures()))
    }

    // endregion

    // region 重置倒计时边界（0 / 59m / 1h / 23h59m / 跨天）

    @Test
    fun resetCountdownBoundaries() {
        assertEquals("0m 后重置", formatResetCountdown(0L, widgetFixtures()))
        assertEquals("59m 后重置", formatResetCountdown(59L * 60_000L, widgetFixtures()))
        assertEquals("1h0m 后重置", formatResetCountdown(60L * 60_000L, widgetFixtures()))
        assertEquals("23h59m 后重置", formatResetCountdown(23L * 3_600_000L + 59L * 60_000L, widgetFixtures()))
        assertEquals("1天0h 后重置", formatResetCountdown(24L * 3_600_000L, widgetFixtures()))
    }

    // endregion
}
