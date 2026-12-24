package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.share.formatCompactTokens
import com.jeidorf.tokenledger.mobile.share.formatNetSaved
import com.jeidorf.tokenledger.mobile.ui.sources.ModelCostShare
import com.jeidorf.tokenledger.mobile.ui.sources.modelCostShare
import com.jeidorf.tokenledger.mobile.widget.formatWidgetCost
import com.jeidorf.tokenledger.mobile.widget.formatCompactNumber as widgetCompactNumber
import com.jeidorf.tokenledger.mobile.widget.formatCompactTokens as widgetCompactTokens
import com.jeidorf.tokenledger.mobile.widget.formatDeltaPercent
import com.jeidorf.tokenledger.mobile.widget.WidgetQuotaValue
import com.jeidorf.tokenledger.mobile.widget.widgetRemainingValue
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.Assert.assertNull

/**
 * T10.207（T10.172 C1，并入 T10.154 A3）：应用、摆件、小组件与海报共用一个格式层。
 *
 * 任务书列的边界值逐条钉在这里：999,499、999,500、999,999、负值、<0.01、NaN（额度的 49.5、50.4、
 * 79.5、80.4、99.6 见 [QuotaWindowConsistencyTest]）。Token 用例直接读桌面与托盘共用的黄金用例
 * `fixtures/token-format-v1/cases.json`，不再内联副本（T10.207 评审 P3-4；T10.204 改舍入后三端同一份）；
 * 金额用例同样读 `fixtures/estimated-usd-format-v1/cases.json`，Android 金额与桌面逐字相同（带 ≈，体验评审 P5）。
 */
class FormatLayerBoundaryTest {

    // region Token（A-Q1：K 一位、M 与 B 两位，先舍入再选单位）

    /**
     * token-format-v1 的全部整数用例，从仓库根目录的文件读（从当前目录逐级向上找，Gradle 与离线检查都能找到）；
     * `null → —` 一条只有能读到 null 的调用方才有，Long 入参没有这种状态。
     */
    private val desktopTokenCases: List<Pair<Long, String>> by lazy {
        Regex(""""input":\s*(-?\d+)\s*,\s*"expected":\s*"([^"]*)"""")
            .findAll(sharedFixture("fixtures/token-format-v1/cases.json"))
            .map { it.groupValues[1].toLong() to it.groupValues[2] }
            .toList()
    }

    @Test
    fun appAndPosterTokensMatchTheDesktopGoldenCasesVerbatim() {
        // 文件里的整数用例一条不少（含 T10.204 的居中值 1,150、1,005,000 与负数 -1,150）。
        assertTrue("黄金用例条数 ${desktopTokenCases.size}", desktopTokenCases.size >= 30)
        assertTrue(desktopTokenCases.containsAll(listOf(1_150L to "1.2K", 1_005_000L to "1.01M", -1_150L to "-1.2K")))
        for ((input, expected) in desktopTokenCases) {
            assertEquals("应用 $input", expected, v2FormatTokens(input))
            assertEquals("海报 $input", expected, formatCompactTokens(input))
        }
    }

    @Test
    fun theOldThousandKBoundaryIsGoneEverywhere() {
        // 旧应用与海报：999,500 → `%.0fK` → 「1000K」；旧小组件：999,950 → 「1000.0K」。
        listOf(999_500L, 999_950L, 999_999L).forEach { value ->
            listOf(v2FormatTokens(value), formatCompactTokens(value), widgetCompactTokens(value)).forEach { text ->
                assertEquals("$value → $text", false, text.startsWith("1000") && text.endsWith("K"))
            }
        }
        assertEquals("999.5K", v2FormatTokens(999_499L))
        assertEquals("999.5K", v2FormatTokens(999_500L))
        assertEquals("1.00M", v2FormatTokens(999_999L))
    }

    @Test
    fun widgetKeepsOneDecimalButCarriesLikeTheApp() {
        // REQ-WIDGET-03：小组件 M、B 也只留一位，进位规则与应用相同。
        assertEquals("999.5K", widgetCompactTokens(999_499L))
        assertEquals("999.5K", widgetCompactTokens(999_500L))
        assertEquals("1.0M", widgetCompactTokens(999_950L))
        assertEquals("1.0M", widgetCompactTokens(999_999L))
        assertEquals("1.1M", widgetCompactTokens(1_125_000L))
        assertEquals("1.0B", widgetCompactTokens(999_950_000L))
        assertEquals("-1.0M", widgetCompactTokens(-999_999L))
        assertEquals("999", widgetCompactTokens(999L))
    }

    @Test
    fun widgetRemainingQuotaAmountCarriesLikeTheApp() {
        // 小组件额度绝对量「剩 N」：不足 10,000 写整数；旧版 999,950 写「1000.0K」、999,950,000 写「1000.0M」。
        assertEquals("9999", widgetCompactNumber(9_999L))
        assertEquals("10.0K", widgetCompactNumber(10_000L))
        assertEquals("999.9K", widgetCompactNumber(999_949L))
        assertEquals("1.0M", widgetCompactNumber(999_950L))
        assertEquals("1.0M", widgetCompactNumber(999_999L))
        assertEquals("999.9M", widgetCompactNumber(999_949_999L))
        assertEquals("1.0B", widgetCompactNumber(999_950_000L))
    }

    @Test
    fun widgetRemainingQuotaTextNeverTurnsUnknownIntoZero() {
        // T10.207 评审 P2-1（GLB-01）：剩余量缺失时写「—」，不拿已用量顶替、不写「剩 0」。
        // 值语义化（ADR-ARCH-384）：缺值就是 Unavailable，不再用「—」这种显示文本当断言。
        assertEquals(WidgetQuotaValue.Unavailable, widgetRemainingValue(null))
        assertEquals(WidgetQuotaValue.Unavailable, widgetRemainingValue(Double.NaN))
        assertEquals(WidgetQuotaValue.Unavailable, widgetRemainingValue(Double.POSITIVE_INFINITY))
        assertEquals(WidgetQuotaValue.Remaining("0"), widgetRemainingValue(0.0))
        assertEquals(WidgetQuotaValue.Remaining("9999"), widgetRemainingValue(9_999.4))
        assertEquals(WidgetQuotaValue.Remaining("1.0M"), widgetRemainingValue(999_950.0))
    }

    @Test
    fun signedTokenAndCountDeltasUseTheTrueMinusSign() {
        assertEquals("+1.5K", formatSignedTokens(1_500L))
        assertEquals("−1.5K", formatSignedTokens(-1_500L))
        assertEquals("−1.00M", formatSignedTokens(-999_999L))
        assertEquals("0", formatSignedTokens(0L))
        assertEquals("+1,234", formatSignedInteger(1_234L))
        assertEquals("−12", formatSignedInteger(-12L))
        assertEquals("0", formatSignedInteger(0L))
    }

    // endregion

    // region 金额（与桌面 formatEstimatedUsd 相同：≈、千分位、两位；<0.01；不可得；已知 0）

    /**
     * estimated-usd-format-v1 的全部用例，从仓库根目录的文件读（与 token 用例同一套找法）。
     *
     * 此前这里**逐字内联**了一份 29 条副本，内联没有任何好处——只会让 fixture 加一条边界值时
     * 安卓悄悄少测一条，而两边都不会报错。体验评审 P5 之后 Android 也带 `≈`，美元写法与桌面
     * **逐字相同**，断言不再剥前缀。
     */
    private val desktopUsdCases: List<Pair<String?, String>> by lazy {
        // input 是十进制字符串或 null（读不到）；expected 是带 ≈ 的桌面写法。
        Regex(""""input":\s*(null|"([^"]*)")\s*,\s*"expected":\s*"([^"]*)"""").findAll(sharedFixture("fixtures/estimated-usd-format-v1/cases.json"))
            .map { it.groupValues[2].takeIf(String::isNotEmpty) to it.groupValues[3] }
            .toList()
    }

    @Test
    fun moneyMatchesTheDesktopGoldenCasesVerbatim() {
        assertTrue("黄金用例条数 ${desktopUsdCases.size}", desktopUsdCases.size >= 29)
        for ((input, expected) in desktopUsdCases) {
            val value = input?.toDouble()
            assertEquals("USD $input", expected, formatCurrencyAmount(value, CurrencyUnit.USD))
            // 人民币只换符号，≈ 的有无与美元同一条规则。
            assertEquals("CNY $input", expected.replace("$", "¥"), formatCurrencyAmount(value, CurrencyUnit.CNY))
        }
    }

    @Test
    fun estimateMarkIsOnEveryAmountExceptBelowThresholdAndDeltas() {
        assertEquals("≈$18.04", formatCurrencyAmount(18.04, CurrencyUnit.USD))
        assertEquals("≈¥132.46", formatCurrencyAmount(132.46, CurrencyUnit.CNY))
        assertEquals("≈$0.00", formatCurrencyAmount(0.0, CurrencyUnit.USD))
        // 「小于」本身已经说明不是精确值，不再叠一个 ≈（桌面同）。
        assertEquals("<$0.01", formatCurrencyAmount(0.004, CurrencyUnit.USD))
        assertEquals("<¥0.0001", formatCurrencyAmount(0.00004, CurrencyUnit.CNY, CostPrecision.Record))
        // 差值的数字部分不带 ≈。
        assertEquals("$18.04", formatCurrencyMagnitudeOrNull(18.04, CurrencyUnit.USD))
        assertNull(formatCurrencyMagnitudeOrNull(null, CurrencyUnit.USD))
        // 隐藏费用的掩码不带 ≈。
        assertEquals("$***.*", formatCostForDisplay(18.04, exchangeRate = 7.2, masked = true, currency = CurrencyUnit.USD))
        // 默认币种是美元（与桌面一致），不换算，所以汇率读不懂也照常显示。
        assertEquals(CurrencyUnit.USD, CurrencyUnit.DEFAULT)
        assertEquals("≈$18.04", formatCostForDisplay(18.04, exchangeRate = Double.NaN))
    }

    @Test
    fun knownZeroAndUnknownAreDistinguishableOnEverySurface() {
        // 应用与摆件（formatCostForDisplay / v2FormatMoney）、小组件（formatWidgetCost）、海报（formatNetSaved）同一个出口。
        val cny = CurrencyUnit.CNY
        assertEquals("≈¥0.00", formatCostForDisplay(0.0, exchangeRate = 7.2, currency = cny))
        assertEquals("≈¥0.00", formatCostForDisplay(-0.0, exchangeRate = 7.2, currency = cny))
        assertEquals("不可得", formatCostForDisplay(null, exchangeRate = 7.2, currency = cny))
        assertEquals("不可得", formatCostForDisplay(Double.NaN, exchangeRate = 7.2, currency = cny))
        assertEquals("不可得", formatCostForDisplay(-1.0, exchangeRate = 7.2, currency = cny))
        assertEquals("不可得", formatCostForDisplay(1.0, exchangeRate = Double.NaN, currency = cny))
        assertEquals("≈¥0.00", formatWidgetCost(0.0, cny))
        assertEquals("不可得", formatWidgetCost(null, cny))
        assertEquals("不可得", formatWidgetCost(Double.NaN, cny))
        assertEquals("不可得", formatNetSaved(Double.NaN, cny))
        // ADR-ARCH-328 起 `CurrencyUnit.format` 缺值返回 null（渲染交给调用点的资源），仍是「可区分」的。
        assertNull(CurrencyUnit.CNY.format(null, exchangeRate = 7.2))
    }

    @Test
    fun sameAmountReadsTheSameOnAppWidgetAndPoster() {
        // 0.001 美元 × 7.2 = ¥0.0072：三处都写 <¥0.01；1,786.7 美元 × 7.2 = ¥12,864.24：三处都带千分位。
        val cny = CurrencyUnit.CNY
        assertEquals("<¥0.01", formatCostForDisplay(0.001, exchangeRate = 7.2, currency = cny))
        assertEquals("<¥0.01", formatWidgetCost(0.001 * 7.2, cny))
        assertEquals("<¥0.01", formatNetSaved(0.001 * 7.2, cny))
        val usd = 1_786.7
        val app = formatCostForDisplay(usd, exchangeRate = 7.2, currency = cny)
        assertEquals("≈¥12,864.24", app)
        assertEquals(app, formatWidgetCost(CurrencyUnit.CNY.convertFromUsd(usd, 7.2), cny))
        assertEquals(app, formatNetSaved(usd * 7.2, cny))
        // 选美元时三处同样一致，且不经过汇率。
        val appUsd = formatCostForDisplay(usd, exchangeRate = 7.2, currency = CurrencyUnit.USD)
        assertEquals("≈$1,786.70", appUsd)
        assertEquals(appUsd, formatWidgetCost(CurrencyUnit.USD.convertFromUsd(usd, 7.2), CurrencyUnit.USD))
        assertEquals(appUsd, formatNetSaved(usd, CurrencyUnit.USD))
        assertEquals("$***.*", formatWidgetCost(usd, CurrencyUnit.USD, masked = true))
        assertEquals("¥***.*", formatWidgetCost(usd, cny, masked = true))
    }

    @Test
    fun recordPrecisionKeepsFourDecimalsBelowOneUnit() {
        // §4.1「单条记录」：v < 1 保留 4 位，0 < v < 0.00005 写 <$0.0001；v ≥ 1 两位。
        assertEquals("≈$0.0012", formatCurrencyAmount(0.0012, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("<$0.0001", formatCurrencyAmount(0.00004, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("≈$0.0001", formatCurrencyAmount(0.00005, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("≈$1.25", formatCurrencyAmount(1.25, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("≈$0.00", formatCurrencyAmount(0.0, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("不可得", formatCurrencyAmount(-0.1, CurrencyUnit.USD, CostPrecision.Record))
        // 先按 4 位舍入，结果达到 1 时改用 2 位（桌面 T10.186 评审 P3-4 同一条）。
        assertEquals("≈$1.00", formatCurrencyAmount(0.99995, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("≈$0.9999", formatCurrencyAmount(0.99994, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals(
            "≈¥0.0086",
            formatCostForDisplay(0.0012, exchangeRate = 7.2, currency = CurrencyUnit.CNY, precision = CostPrecision.Record)
        )
    }

    @Test
    fun recordCarryAndSummaryShareTheSameTwoDecimalOutput() {
        // 单条记录进位到 1 与普通金额走同一个两位小数出口：写法逐字相同，千分位也相同。
        for (currency in CurrencyUnit.entries) {
            assertEquals(
                formatCurrencyAmount(1.0, currency),
                formatCurrencyAmount(0.99995, currency, CostPrecision.Record)
            )
            assertEquals(
                formatCurrencyMagnitudeOrNull(1.0, currency),
                formatCurrencyMagnitudeOrNull(0.999999, currency, CostPrecision.Record)
            )
            for (value in listOf(1.0, 1.005, 999.995, 1_234.5, 128_640.34, 1e6)) {
                assertEquals(
                    "$currency $value",
                    formatCurrencyAmount(value, currency),
                    formatCurrencyAmount(value, currency, CostPrecision.Record)
                )
            }
        }
        assertEquals("≈¥1.00", formatCurrencyAmount(0.99995, CurrencyUnit.CNY, CostPrecision.Record))
        assertEquals("≈$1,234.50", formatCurrencyAmount(1_234.5, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("≈¥128,640.34", formatCurrencyAmount(128_640.34, CurrencyUnit.CNY, CostPrecision.Record))
        // 进位只发生在 4 位舍入达到 1 时；不到 1 的仍是 4 位，汇总精度下不足 0.01 的仍写「小于」。
        assertEquals("≈$0.9999", formatCurrencyAmount(0.99994, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("≈$0.0050", formatCurrencyAmount(0.005, CurrencyUnit.USD, CostPrecision.Record))
        assertEquals("<$0.01", formatCurrencyAmount(0.005, CurrencyUnit.USD))
        assertEquals("≈$1.00", formatCurrencyAmount(0.99995, CurrencyUnit.USD))
        // 换算后进位：0.138882 美元 × 7.2 = ¥0.99995…，单条记录写 ≈¥1.00。
        assertEquals(
            "≈¥1.00",
            formatCostForDisplay(0.99996 / 7.2, exchangeRate = 7.2, currency = CurrencyUnit.CNY, precision = CostPrecision.Record)
        )
        // 不可得与掩码不经过这个出口，两种精度下都不变。
        for (precision in CostPrecision.entries) {
            assertNull(formatCurrencyAmountOrNull(null, CurrencyUnit.USD, precision))
            assertNull(formatCurrencyAmountOrNull(Double.NaN, CurrencyUnit.USD, precision))
            assertNull(formatCurrencyAmountOrNull(-0.5, CurrencyUnit.USD, precision))
            assertEquals("不可得", formatCostForDisplay(null, exchangeRate = 7.2, currency = CurrencyUnit.CNY, precision = precision))
            assertEquals(
                "¥***.*",
                formatCostForDisplay(0.99995, exchangeRate = 7.2, masked = true, currency = CurrencyUnit.CNY, precision = precision)
            )
            assertEquals(
                "$***.*",
                formatCostForDisplay(null, exchangeRate = 7.2, masked = true, currency = CurrencyUnit.USD, precision = precision)
            )
        }
    }

    @Test
    fun signedMoneyUsesSignWithoutApproxAndKeepsTheLessThanCentRule() {
        assertEquals("+$3.20", formatSignedCurrencyAmount(3.2, CurrencyUnit.USD))
        assertEquals("−$1.05", formatSignedCurrencyAmount(-1.05, CurrencyUnit.USD))
        assertEquals("+<$0.01", formatSignedCurrencyAmount(0.004, CurrencyUnit.USD))
        assertEquals("−<$0.01", formatSignedCurrencyAmount(-0.004, CurrencyUnit.USD))
        assertEquals("−¥1,234.50", formatSignedCurrencyAmount(-1_234.5, CurrencyUnit.CNY))
        assertEquals("$0.00", formatSignedCurrencyAmount(0.0, CurrencyUnit.USD))
        assertEquals("不可得", formatSignedCurrencyAmount(Double.NaN, CurrencyUnit.USD))
        assertEquals("不可得", formatSignedCurrencyAmount(null, CurrencyUnit.USD))
    }

    // endregion

    // region 百分比（R-11：与桌面 MetricsGrid.formatChangePercent 同式）

    @Test
    fun changePercentMatchesTheDesktopRule() {
        val cases = listOf(
            5.0 to "+5.0%", -5.0 to "−5.0%", 9.94 to "+9.9%", 9.95 to "+9.9%",
            // 与桌面相同：先按原值判断 ≥ 10，再舍入，所以 9.96 写 +10.0%。
            9.96 to "+10.0%", 10.0 to "+10%", 10.5 to "+11%", -10.5 to "−11%", 49.5 to "+50%", 150.0 to "+150%",
            0.05 to "+0.1%", -0.06 to "−0.1%"
        )
        for ((input, expected) in cases) assertEquals("$input", expected, formatChangePercent(input))
    }

    @Test
    fun changePercentRoundedToZeroIsUnsignedAndNonFiniteIsUnavailable() {
        // 舍入后为 0 不带符号（不把 0.04% 说成上涨）；桌面此处由调用方先写「持平」，见任务日志。
        assertEquals("0.0%", formatChangePercent(0.0))
        assertEquals("0.0%", formatChangePercent(0.04))
        assertEquals("0.0%", formatChangePercent(-0.04))
        assertEquals("不可得", formatChangePercent(Double.NaN))
        assertEquals("不可得", formatChangePercent(Double.POSITIVE_INFINITY))
        assertEquals("不可得", formatChangePercent(Double.NEGATIVE_INFINITY))
    }

    @Test
    fun widgetChangePercentIsWholeNumbersWithTheSameSigns() {
        assertEquals("+12%", formatWidgetChangePercent(12.4))
        assertEquals("−5%", formatWidgetChangePercent(-4.5))
        assertEquals("0%", formatWidgetChangePercent(-0.4))
        assertEquals("不可得", formatWidgetChangePercent(Double.NaN))
        assertEquals("+12%", formatDeltaPercent(12.4))
    }

    @Test
    fun sharesRoundToWholePercentOnEverySurface() {
        assertEquals("50%", formatSharePercent(49.5))
        assertEquals("0%", formatSharePercent(0.4))
        assertEquals("33%", formatSharePercent(100.0 / 3))
        assertEquals("不可得", formatSharePercent(Double.NaN))
        assertEquals(ModelCostShare.Value("50%"), modelCostShare(costMasked = false, sharePercent = 49.5))
        assertEquals(ModelCostShare.Unavailable, modelCostShare(costMasked = false, sharePercent = Double.NaN))
    }

    // endregion

    // region 缓存复用率（一位小数，0 也写出来）

    @Test
    fun cacheReuseRateHasOneDecimalAndOnlyDisappearsWhenItCannotBeComputed() {
        fun summary(input: Long, read: Long, write: Long = 0L) = Summary(
            inputTokens = input,
            cachedTokens = read + write,
            cacheReadTokens = read,
            cacheWriteTokens = write,
            cacheSplitKnown = true
        )
        assertEquals("80.5%", cacheReuseRateLabel(summary(195, 805)))
        assertEquals("66.7%", cacheReuseRateLabel(summary(1, 2)))
        assertEquals("28.8%", cacheReuseRateLabel(summary(57, 23)))
        assertEquals("100.0%", cacheReuseRateLabel(summary(0, 5)))
        assertEquals("0.0%", cacheReuseRateLabel(summary(10, 0)))
        assertEquals("0.0%", cacheReuseRateLabel(summary(10, 0, write = 7)))

        assertNull("没有输入也没有读取", cacheReuseRateLabel(summary(0, 0)))
        assertNull("来源没声明拆分", cacheReuseRateLabel(summary(10, 5).copy(cacheSplitKnown = false)))
        assertNull("读写之和对不上", cacheReuseRateLabel(summary(10, 5).copy(cachedTokens = 9)))
        assertNull("分母溢出", cacheReuseRateLabel(summary(Long.MAX_VALUE, 1)))
    }

    @Test
    fun cacheReuseRateKeepsLatinDigitsInEveryLocale() {
        val saved = Locale.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("ar-EG-u-nu-arab"))
            val summary = Summary(
                inputTokens = 195, cachedTokens = 805, cacheReadTokens = 805, cacheSplitKnown = true
            )
            assertEquals("80.5%", cacheReuseRateLabel(summary))
        } finally {
            Locale.setDefault(saved)
        }
    }

    // endregion
}
