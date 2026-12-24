package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.QuotaCacheTest.InMemorySharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 体验评审 P5-b：默认币种、老用户的迁移、人民币汇率的校验与持久化。
 *
 * 存储层的三个函数（[PrivacyStore.readPreferredCurrency]、[PrivacyStore.readCustomCnyExchangeRate]、
 * [PrivacyStore.writeCnyExchangeRate]）只认 `SharedPreferences`，这里用内存替身跑完整的读写往返。
 */
class CurrencyPreferenceTest {
    private val freshInstall: () -> Pair<Long, Long>? = { 1_000L to 1_000L }
    private val upgraded: () -> Pair<Long, Long>? = { 1_000L to 2_000L }

    // region 默认币种与迁移

    @Test
    fun defaultCurrencyMatchesTheDesktop() {
        assertEquals(CurrencyUnit.USD, CurrencyUnit.DEFAULT)
        assertEquals(CurrencyUnit.USD, CurrencyUnit.fromStored(null))
        assertEquals(CurrencyUnit.USD, CurrencyUnit.fromStored("unknown"))
    }

    @Test
    fun installRecordDecidesTheInitialCurrency() {
        // 首次安装时间与最近更新时间相等：这台设备上没升级过，是新安装。
        assertEquals(CurrencyUnit.USD, initialCurrencyFor(firstInstallTime = 1_000L, lastUpdateTime = 1_000L))
        // 不相等：从旧版本升级上来，旧默认是人民币，保持不变。
        assertEquals(CurrencyUnit.CNY, initialCurrencyFor(firstInstallTime = 1_000L, lastUpdateTime = 2_000L))
        // 读不到安装记录按新安装。
        assertEquals(CurrencyUnit.USD, initialCurrencyFor(0L, 0L))
        assertEquals(CurrencyUnit.USD, initialCurrencyFor(0L, 2_000L))
        assertEquals(CurrencyUnit.USD, initialCurrencyFor(-1L, 2_000L))
    }

    @Test
    fun newInstallDefaultsToUsdAndStaysUsdAfterItsOwnUpgrade() {
        val prefs = InMemorySharedPreferences()
        assertEquals(CurrencyUnit.USD, PrivacyStore.readPreferredCurrency(prefs, freshInstall))
        // 定下来的值被写回：之后这位用户升级，安装记录变成「升级过」，也不会翻成人民币。
        assertEquals("USD", prefs.getString("preferred_currency", null))
        assertEquals(CurrencyUnit.USD, PrivacyStore.readPreferredCurrency(prefs, upgraded))
    }

    @Test
    fun upgradedUserWhoNeverChoseKeepsTheOldCnyDefault() {
        val prefs = InMemorySharedPreferences()
        assertEquals(CurrencyUnit.CNY, PrivacyStore.readPreferredCurrency(prefs, upgraded))
        assertEquals("CNY", prefs.getString("preferred_currency", null))
        // 写回之后不再看安装记录。
        assertEquals(CurrencyUnit.CNY, PrivacyStore.readPreferredCurrency(prefs, freshInstall))
    }

    @Test
    fun explicitChoiceAlwaysWins() {
        for (chosen in CurrencyUnit.entries) {
            for (install in listOf(freshInstall, upgraded, { null })) {
                val prefs = InMemorySharedPreferences()
                prefs.edit().putString("preferred_currency", chosen.code).apply()
                assertEquals(chosen, PrivacyStore.readPreferredCurrency(prefs, install))
                assertEquals(chosen.code, prefs.getString("preferred_currency", null))
            }
        }
    }

    @Test
    fun missingInstallRecordIsTreatedAsANewInstall() {
        val prefs = InMemorySharedPreferences()
        assertEquals(CurrencyUnit.USD, PrivacyStore.readPreferredCurrency(prefs) { null })
        assertEquals("USD", prefs.getString("preferred_currency", null))
    }

    @Test
    fun unreadableStoredCurrencyFallsBackToTheDefault() {
        val prefs = InMemorySharedPreferences()
        prefs.edit().putString("preferred_currency", "EUR").apply()
        assertEquals(CurrencyUnit.USD, PrivacyStore.readPreferredCurrency(prefs, upgraded))
    }

    // endregion

    // region 汇率校验

    private fun valid(raw: String): CnyExchangeRateInput.Valid =
        parseCnyExchangeRateInput(raw) as? CnyExchangeRateInput.Valid ?: error("$raw 应当合法")

    @Test
    fun plainDecimalsWithinRangeAreAccepted() {
        assertEquals(7.2, valid("7.2").rate, 0.0)
        assertEquals("7.2", valid("7.2").canonical)
        assertEquals("7.2", valid(" 7.20 ").canonical)
        assertEquals("7", valid("7").canonical)
        assertEquals("7", valid("7.").canonical)
        assertEquals("7.1234", valid("7.1234").canonical)
        assertEquals("7.1234", valid("7.12340000").canonical)
        // 边界值本身合法。
        assertEquals(1.0, valid("1").rate, 0.0)
        assertEquals(20.0, valid("20").rate, 0.0)
        assertEquals("20", valid("20.0000").canonical)
        assertEquals("7.05", valid("07.05").canonical)
    }

    @Test
    fun invalidInputIsRejectedWithItsReason() {
        listOf(null, "", "   ").forEach { assertEquals(CnyExchangeRateInput.Empty, parseCnyExchangeRateInput(it)) }
        // 不认正负号、科学计数法、千分位、全角数字、多个小数点与非数字。
        listOf("abc", "-7.2", "+7.2", "7,2", "7.2.1", "1e1", "７.２", ".", ".5", "NaN", "Infinity", "7 .2", "0x10").forEach {
            assertEquals(it, CnyExchangeRateInput.NotANumber, parseCnyExchangeRateInput(it))
        }
        listOf("7.12345", "7.00001", "1.000001").forEach {
            assertEquals(it, CnyExchangeRateInput.TooManyDecimals, parseCnyExchangeRateInput(it))
        }
        listOf("0", "0.0", "0.9999", "20.0001", "21", "72", "999999999").forEach {
            assertEquals(it, CnyExchangeRateInput.OutOfRange, parseCnyExchangeRateInput(it))
        }
        // 位数多到离谱的输入不会抛异常。
        assertEquals(CnyExchangeRateInput.NotANumber, parseCnyExchangeRateInput("1".repeat(400)))
    }

    @Test
    fun rateTextDropsTrailingZeros() {
        assertEquals("7.2", formatCnyExchangeRate(7.2))
        assertEquals("7", formatCnyExchangeRate(7.0))
        assertEquals("10", formatCnyExchangeRate(10.0))
        assertEquals("20", formatCnyExchangeRate(20.0))
        assertEquals("7.1235", formatCnyExchangeRate(7.12345678))
        // 非有限值不抛异常（界面只会拿到合法值，这里钉住不崩）。
        assertEquals("NaN", formatCnyExchangeRate(Double.NaN))
    }

    // endregion

    // region 汇率持久化

    @Test
    fun builtInRateIsOnlyTheInitialValue() {
        val prefs = InMemorySharedPreferences()
        // 没改过：没有手动值，调用方用内置默认值。
        assertNull(PrivacyStore.readCustomCnyExchangeRate(prefs))
        assertTrue(DEFAULT_CNY_EXCHANGE_RATE > 0.0)

        PrivacyStore.writeCnyExchangeRate(prefs, 7.05)
        assertEquals(7.05, PrivacyStore.readCustomCnyExchangeRate(prefs)!!, 0.0)
        assertEquals("7.05", prefs.getString("cny_exchange_rate", null))

        // 恢复默认：清掉手动值。
        PrivacyStore.writeCnyExchangeRate(prefs, null)
        assertNull(PrivacyStore.readCustomCnyExchangeRate(prefs))
        assertNull(prefs.getString("cny_exchange_rate", null))
    }

    @Test
    fun invalidRatesAreNeverSaved() {
        val prefs = InMemorySharedPreferences()
        PrivacyStore.writeCnyExchangeRate(prefs, 6.9)
        listOf(0.0, -7.2, 0.5, 20.5, 720.0, 7.123456, Double.NaN, Double.POSITIVE_INFINITY).forEach {
            PrivacyStore.writeCnyExchangeRate(prefs, it)
            assertEquals("$it 不该覆盖已保存的值", 6.9, PrivacyStore.readCustomCnyExchangeRate(prefs)!!, 0.0)
        }
    }

    @Test
    fun corruptedStoredRateFallsBackToTheBuiltInValue() {
        listOf("abc", "0", "-1", "999", "7.123456", "").forEach { stored ->
            val prefs = InMemorySharedPreferences()
            prefs.edit().putString("cny_exchange_rate", stored).apply()
            assertNull(stored, PrivacyStore.readCustomCnyExchangeRate(prefs))
            assertNull(stored, storedCnyExchangeRateOrNull(stored))
        }
        assertEquals(7.3, storedCnyExchangeRateOrNull("7.3")!!, 0.0)
        assertNull(storedCnyExchangeRateOrNull(null))
    }

    @Test
    fun savedRateDrivesTheConvertedAmount() {
        val prefs = InMemorySharedPreferences()
        PrivacyStore.writeCnyExchangeRate(prefs, 7.0)
        val rate = PrivacyStore.readCustomCnyExchangeRate(prefs) ?: DEFAULT_CNY_EXCHANGE_RATE
        assertEquals("≈¥126.28", formatCostForDisplay(18.04, exchangeRate = rate, currency = CurrencyUnit.CNY))
        // 选美元时汇率不参与。
        assertEquals("≈$18.04", formatCostForDisplay(18.04, exchangeRate = rate, currency = CurrencyUnit.USD))
    }

    // endregion
}
