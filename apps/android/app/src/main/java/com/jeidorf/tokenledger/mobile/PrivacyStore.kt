package com.jeidorf.tokenledger.mobile

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.staticCompositionLocalOf

internal val LocalCostMaskEnabled = staticCompositionLocalOf { false }
internal val LocalToggleCostMask = staticCompositionLocalOf<() -> Unit> { {} }
internal val LocalDashboardCurrency = staticCompositionLocalOf { CurrencyUnit.DEFAULT }
internal val LocalSetDashboardCurrency = staticCompositionLocalOf<(CurrencyUnit) -> Unit> { {} }

/**
 * 当前生效的人民币汇率（1 美元兑多少元）。static：改汇率是低频操作，换来的是汇率一变，
 * 整棵界面树重组，所有金额（包括经 `v2FormatMoney` 直接读存储的）一起换算，不会新旧混排。
 */
internal val LocalCnyExchangeRate = staticCompositionLocalOf { DEFAULT_CNY_EXCHANGE_RATE }
internal val LocalSetCnyExchangeRate = staticCompositionLocalOf<(Double?) -> Unit> { {} }

/**
 * 「隐藏费用」存储（T8.10；叫法按 T10.154 A23）。全局控制预估费用的脱敏显示状态（¥***.*）。
 * 选项经 SharedPreferences 持久化，主应用与桌面小组件共享这一状态。显示币种与人民币汇率也存在这里。
 * 这只是显示层遮蔽：不删除、不加密也不阻止本地缓存或已启用的云同步。
 */
internal object PrivacyStore {
    private const val PREFS_NAME = "tokenledger_privacy"
    private const val KEY_COST_MASK = "cost_mask_enabled"
    private const val KEY_CURRENCY = "preferred_currency"
    private const val KEY_CNY_EXCHANGE_RATE = "cny_exchange_rate"

    /**
     * 显示币种。存过就用存的；没存过时按 [initialCurrencyFor] 定一次并**写回**（[readPreferredCurrency]）：
     * 新安装是美元（与桌面一致），从旧版本升级上来的保持旧默认人民币。
     */
    fun getPreferredCurrency(context: Context): CurrencyUnit {
        val app = context.applicationContext ?: context
        return readPreferredCurrency(app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)) {
            // 预览与截图环境没有安装记录：读不到就按新安装。
            runCatching {
                val info = app.packageManager.getPackageInfo(app.packageName, 0)
                info.firstInstallTime to info.lastUpdateTime
            }.getOrNull()
        }
    }

    fun setPreferredCurrency(context: Context, currency: CurrencyUnit) {
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_CURRENCY, currency.code)
            .apply()
    }

    /** 用户有没有手动改过汇率；没改过时设置页写「内置默认值」。 */
    fun hasCustomCnyExchangeRate(context: Context): Boolean =
        runCatching { readCustomCnyExchangeRate(preferences(context)) }.getOrNull() != null

    /**
     * 当前生效的人民币汇率：用户手动改过就用改过的，否则用构建时的初始值
     * [DEFAULT_CNY_EXCHANGE_RATE]。应用、桌面小组件、快捷开关与海报都从这里取，不各自读常量。
     */
    fun getCnyExchangeRate(context: Context): Double =
        runCatching { readCustomCnyExchangeRate(preferences(context)) }.getOrNull() ?: DEFAULT_CNY_EXCHANGE_RATE

    /** 保存手动汇率；传 null 恢复内置默认值。不合法的值不写入（[writeCnyExchangeRate]）。 */
    fun setCnyExchangeRate(context: Context, rate: Double?) {
        writeCnyExchangeRate(preferences(context), rate)
    }

    private fun preferences(context: Context): SharedPreferences =
        (context.applicationContext ?: context).getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /**
     * 读显示币种，必要时定下初始值。[installTimes] 给出（首次安装时间, 最近更新时间），读不到返回 null。
     *
     * 没存过时把定下来的币种**写回**：否则这次按「新安装」拿到美元的用户，下次升级后安装记录变成
     * 「升级过」，又会被当成旧版本用户而翻成人民币。存了但认不出的值（存储被改坏）回到默认美元。
     */
    internal fun readPreferredCurrency(
        preferences: SharedPreferences,
        installTimes: () -> Pair<Long, Long>?
    ): CurrencyUnit {
        val raw = preferences.getString(KEY_CURRENCY, null)
        if (raw != null) return CurrencyUnit.fromStored(raw, fallback = CurrencyUnit.DEFAULT)
        val times = installTimes()
        val initial = if (times == null) CurrencyUnit.DEFAULT else initialCurrencyFor(times.first, times.second)
        // 写不进（预览环境）就下次再定，不影响这一次的显示。
        runCatching { preferences.edit().putString(KEY_CURRENCY, initial.code).apply() }
        return initial
    }

    /** 手动保存过且仍然合法的汇率；没存过、读不懂或超出范围返回 null（调用方回到内置默认值）。 */
    internal fun readCustomCnyExchangeRate(preferences: SharedPreferences): Double? =
        storedCnyExchangeRateOrNull(preferences.getString(KEY_CNY_EXCHANGE_RATE, null))

    /** null 清掉手动值；合法值按规范写法保存；不合法（非有限、超出范围、小数位过多）什么都不写。 */
    internal fun writeCnyExchangeRate(preferences: SharedPreferences, rate: Double?) {
        if (rate == null) {
            preferences.edit().remove(KEY_CNY_EXCHANGE_RATE).apply()
            return
        }
        val valid = rate.takeIf { it.isFinite() }
            ?.let { parseCnyExchangeRateInput(java.math.BigDecimal.valueOf(it).toPlainString()) as? CnyExchangeRateInput.Valid }
            ?: return
        preferences.edit().putString(KEY_CNY_EXCHANGE_RATE, valid.canonical).apply()
    }

    fun isCostMaskEnabled(context: Context): Boolean {
        return context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_COST_MASK, false)
    }

    fun setCostMaskEnabled(context: Context, enabled: Boolean) {
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_COST_MASK, enabled)
            .apply()
    }

    fun toggleCostMaskEnabled(context: Context): Boolean {
        val next = !isCostMaskEnabled(context)
        setCostMaskEnabled(context, next)
        return next
    }

    fun observeCostMask(context: Context, onChanged: (Boolean) -> Unit): () -> Unit {
        val preferences = context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { shared, key ->
            if (key == KEY_COST_MASK) {
                onChanged(shared.getBoolean(KEY_COST_MASK, false))
            }
        }
        preferences.registerOnSharedPreferenceChangeListener(listener)
        return { preferences.unregisterOnSharedPreferenceChangeListener(listener) }
    }
}
