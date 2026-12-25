package com.jeidorf.tokenledger.mobile

import android.content.res.Resources
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Locale
import androidx.annotation.StringRes

// 展示层文案与数值格式化：Token 口径、金额、百分比、无障碍描述、标题截断。
//
// 从 `LedgerUiLogic.kt` 拆出的第一块。这些函数是**同一个语义在界面上的唯一写法**：
// 「有效 Token 怎么数」「金额保留几位」「变化百分比带不带正负号」都只在这里定义一次。
// 桌面端的对应物是 `src/utils/format.ts` 与 `quotaDisplay.ts`。
//
// 同包顶层函数之间不需要 import，所以拆出来对调用方零改动。

/** 「含缓存」是展示口径：有效 Token 加缓存，不会被写回 Stats v2 的 query.tokenMode。 */
internal fun displayedTokenCount(
    mode: TokenDisplayMode,
    effectiveTokens: Long,
    cachedTokens: Long
): Long = when (mode) {
    TokenDisplayMode.Effective -> effectiveTokens
    TokenDisplayMode.All -> safeTokenAdd(effectiveTokens, cachedTokens)
}

// 隐藏费用开关的三句读屏文案（T10.154 §4.11、A02）：动作名、整体描述与状态只在这里写一次。
// 句子进资源、经 `TextLookup` 取（ADR-ARCH-305），这样 JVM 单测仍能断言整句。
internal fun costMaskAccessibilityDescription(masked: Boolean, look: TextLookup): String = look.text(
    if (masked) R.string.cost_mask_hidden_hint else R.string.cost_mask_shown_hint
)

internal fun costMaskStateDescription(masked: Boolean, look: TextLookup): String = look.text(
    if (masked) R.string.cost_mask_state_hidden else R.string.cost_mask_state_shown
)

internal fun costMaskActionLabel(masked: Boolean, look: TextLookup): String = look.text(
    if (masked) R.string.cost_mask_show_action else R.string.cost_mask_hide_action
)

/**
 * 读不到、非有限或为负的金额，以及读不到的变化率，一律写「不可得」，绝不画成 0
 * （GLB-01、T10.154 §2.8；桌面 `COST_UNAVAILABLE`）。
 */
internal const val VALUE_UNAVAILABLE = "不可得"

/** 差值与变化率的负号统一用 U+2212，与桌面 `formatSignedUsd`、`formatChangePercent` 相同。 */
internal const val MINUS_SIGN = "−"

/**
 * 预估费用的前缀，与桌面 `formatEstimatedUsd` 相同：所有金额都是按价格表算出来的估算，
 * 不是账单。差值、坐标刻度、`<¥0.01` 与隐藏费用的掩码不带。
 */
internal const val ESTIMATE_MARK = "≈"

/**
 * 人民币汇率的**初始值**（1 美元兑多少元），来自构建配置 `TOKENLEDGER_CNY_EXCHANGE_RATE`（默认 7.2）。
 * 只在用户没有手动改过时使用；实际生效的值由 `PrivacyStore.getCnyExchangeRate` 给出，
 * 所以换算与格式化函数都**不给汇率默认值**——漏传会在编译期报错，而不是悄悄用回这个常量。
 * 只有两处夹具用的入口保留了这个默认值（`HeatmapValueFormat`、`buildShareSummary`），它们的
 * 生产调用点都显式传当前生效的汇率。
 */
internal val DEFAULT_CNY_EXCHANGE_RATE: Double = BuildConfig.TOKENLEDGER_CNY_EXCHANGE_RATE

/** 手动汇率的合理范围与精度（与 T10.154 §4.12 订阅换算汇率同一规则：1–20，最多 4 位小数）。 */
internal const val CNY_EXCHANGE_RATE_MIN = 1.0
internal const val CNY_EXCHANGE_RATE_MAX = 20.0
internal const val CNY_EXCHANGE_RATE_MAX_DECIMALS = 4

/** 汇率输入的校验结果；非法时不保存，由设置页在输入框下原位提示。 */
internal sealed interface CnyExchangeRateInput {
    data class Valid(val rate: Double, val canonical: String) : CnyExchangeRateInput
    data object Empty : CnyExchangeRateInput
    data object NotANumber : CnyExchangeRateInput
    data object TooManyDecimals : CnyExchangeRateInput
    data object OutOfRange : CnyExchangeRateInput
}

private val CNY_EXCHANGE_RATE_PATTERN = Regex("^\\d{1,9}(\\.\\d*)?$")

/**
 * 解析用户输入的汇率。只认普通十进制写法（`7.2`、`7`、`7.`），不认科学计数法、正负号、
 * 千分位与全角数字；范围 [[CNY_EXCHANGE_RATE_MIN], [CNY_EXCHANGE_RATE_MAX]]，最多
 * [CNY_EXCHANGE_RATE_MAX_DECIMALS] 位小数。[CnyExchangeRateInput.Valid.canonical] 是去掉多余 0 的写法，
 * 持久化与回显都用它。
 */
internal fun parseCnyExchangeRateInput(raw: String?): CnyExchangeRateInput {
    val text = raw?.trim().orEmpty()
    if (text.isEmpty()) return CnyExchangeRateInput.Empty
    if (!CNY_EXCHANGE_RATE_PATTERN.matches(text)) return CnyExchangeRateInput.NotANumber
    val decimal = text.trimEnd('.').toBigDecimalOrNull() ?: return CnyExchangeRateInput.NotANumber
    if (decimal.stripTrailingZeros().scale() > CNY_EXCHANGE_RATE_MAX_DECIMALS) return CnyExchangeRateInput.TooManyDecimals
    if (decimal < BigDecimal.valueOf(CNY_EXCHANGE_RATE_MIN) || decimal > BigDecimal.valueOf(CNY_EXCHANGE_RATE_MAX)) {
        return CnyExchangeRateInput.OutOfRange
    }
    return CnyExchangeRateInput.Valid(decimal.toDouble(), formatCnyExchangeRate(decimal.toDouble()))
}

/** 汇率的显示与持久化写法：最多 4 位小数、去掉多余的 0（`7.2`、`7`、`7.1234`）。 */
internal fun formatCnyExchangeRate(rate: Double): String =
    if (!rate.isFinite()) rate.toString() else BigDecimal.valueOf(rate).setScale(CNY_EXCHANGE_RATE_MAX_DECIMALS, java.math.RoundingMode.HALF_UP)
        .stripTrailingZeros().let { if (it.scale() < 0) it.setScale(0) else it }.toPlainString()

/**
 * 读出持久化的手动汇率。没存过、读不懂或超出范围都返回 null，调用方回到 [DEFAULT_CNY_EXCHANGE_RATE]
 * ——存储被改坏时宁可用内置值，也不能拿一个离谱的数去乘金额。
 */
internal fun storedCnyExchangeRateOrNull(raw: String?): Double? =
    (parseCnyExchangeRateInput(raw) as? CnyExchangeRateInput.Valid)?.rate

/**
 * 没有保存过币种时该用哪个（P5-b）。新安装默认美元，与桌面一致；从旧版本升级上来、当时
 * 默认就是人民币的用户保持人民币——旧版本从不写「默认值」，所以「没存过」本身分不出这两种人，
 * 只能看安装记录：[firstInstallTime] 与 [lastUpdateTime] 不相等说明这台设备上的应用被升级过。
 * 读不到安装记录（[firstInstallTime] 或 [lastUpdateTime] 不为正）按新安装处理。
 */
internal fun initialCurrencyFor(firstInstallTime: Long, lastUpdateTime: Long): CurrencyUnit =
    if (firstInstallTime > 0L && lastUpdateTime > 0L && firstInstallTime != lastUpdateTime) CurrencyUnit.CNY
    else CurrencyUnit.USD

enum class CurrencyUnit(
    val symbol: String,
    val code: String,
    /** 币种的中文/英文叫法在资源里（ADR-ARCH-293）；枚举保持无 Compose 依赖。 */
    @StringRes val labelRes: Int
) {
    USD("$", "USD", R.string.currency_usd),
    CNY("¥", "CNY", R.string.currency_cny);

    /**
     * 美元金额换算到本币种。美元金额非有限、人民币汇率非有限或不为正、或乘积溢出时返回 null
     * （不可得）；此前一律返回 0.0，未知就被画成了 ¥0.00（T10.154 A03）。负数照常换算，
     * 由格式化那一层决定：单个金额为负是不可得，差值为负带 −。
     */
    fun convertFromUsd(usdAmount: Double, exchangeRate: Double): Double? {
        if (!usdAmount.isFinite()) return null
        val converted = when (this) {
            USD -> usdAmount
            CNY -> if (exchangeRate.isFinite() && exchangeRate > 0.0) usdAmount * exchangeRate else return null
        }
        return converted.takeIf { it.isFinite() }
    }

    /** 汇总精度的金额（§4.1 Android 行）；隐藏费用时只给掩码，读不到写「不可得」。 */
    fun format(
        usdAmount: Double?,
        exchangeRate: Double,
        masked: Boolean = false
    ): String? = formatCostForDisplayOrNull(usdAmount, exchangeRate, masked, this)

    /** 坐标刻度式的缩写金额，不带 ≈（桌面 `formatUsd` 同理）。 */
    fun formatCompact(
        usdAmount: Double,
        exchangeRate: Double,
        masked: Boolean = false
    ): String {
        if (masked) return "${symbol}***"
        val converted = convertFromUsd(usdAmount, exchangeRate) ?: return VALUE_UNAVAILABLE
        return formatCompactMonetaryAmount(converted, this)
    }

    companion object {
        /**
         * 默认币种与桌面一致，用美元（P5-b）。从旧版本升级、当时默认人民币的用户由
         * `PrivacyStore.getPreferredCurrency` 按 [initialCurrencyFor] 保持原样。
         */
        val DEFAULT: CurrencyUnit = USD

        /**
         * 持久化只写 [code]（`PrivacyStore` 写 `currency.code`），所以这里按 name / code / symbol 认，
         * **不再比对本地化叫法**——拿界面文案当持久化键，换语言就认不出来（ADR-ARCH-293）。
         */
        fun fromStored(value: String?, fallback: CurrencyUnit = DEFAULT): CurrencyUnit =
            entries.firstOrNull {
                it.name.equals(value, ignoreCase = true) ||
                    it.code.equals(value, ignoreCase = true) ||
                    it.symbol == value?.trim()
            } ?: fallback
    }
}

internal fun formatCompactMonetaryAmount(value: Double, unit: CurrencyUnit): String {
    if (!value.isFinite() || value <= 0.0) return "${unit.symbol}0"

    val symbol = unit.symbol
    return when (unit) {
        CurrencyUnit.USD -> when {
            value >= 1_000_000_000.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value / 1_000_000_000.0))}B"
            value >= 1_000_000.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value / 1_000_000.0))}M"
            value >= 1_000.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value / 1_000.0))}K"
            value >= 100.0 -> "${symbol}${String.format(Locale.US, "%.0f", value)}"
            value >= 10.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value))}"
            else -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.2f", value))}"
        }
        CurrencyUnit.CNY -> when {
            value >= 100_000_000.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value / 100_000_000.0))}亿"
            value >= 10_000.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value / 10_000.0))}W"
            value >= 1_000.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value / 1_000.0))}K"
            value >= 100.0 -> "${symbol}${String.format(Locale.US, "%.0f", value)}"
            value >= 10.0 -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.1f", value))}"
            else -> "${symbol}${trimTrailingZeros(String.format(Locale.US, "%.2f", value))}"
        }
    }
}

private fun trimTrailingZeros(formatted: String): String {
    if (!formatted.contains('.')) return formatted
    return formatted.trimEnd('0').trimEnd('.')
}

/** 金额精度（T10.154 §4.1）：汇总两位；明细单条记录不足 1 个币种单位时保留 4 位。 */
internal enum class CostPrecision { Summary, Record }

/** 可以当作已知费用展示的值：有限且不为负（桌面 `isKnownCost`）。 */
internal fun isKnownCost(value: Double?): Boolean = value != null && value.isFinite() && value >= 0.0

/**
 * 应用、摆件、小组件与海报共用的**唯一**金额写法（T10.154 §4.1 Android 行，T10.207）：
 * `≈¥` 或 `≈$`、千分位、两位小数，与桌面 `formatEstimatedUsd` 逐字相同（只差币种符号）；
 * 0 < v < 0.01 写 `<¥0.01`（不带 ≈）；已知为 0（含 −0）写 `≈¥0.00`；读不到、非有限或为负写
 * 「不可得」。明细单条记录（[CostPrecision.Record]）不足 1 时保留 4 位，0 < v < 0.00005 写
 * `<¥0.0001`；先按 4 位舍入，结果达到 1 时改用 2 位（0.99995 写 `≈¥1.00`）。
 *
 * [amount] 已经换算成 [currency]，阈值按显示币种判断。舍入与桌面 `Intl.NumberFormat` 相同：
 * `String.format` 的 `%f` 在最短十进制串上四舍五入（1.005 写 1.01、999.995 写 1,000.00）。
 *
 * 此前 Android 金额不带 ≈（T10.154 §4.1 Android 行：标签承担「预估」语义、保护小组件宽度）；
 * 2026-12 体验评审 P5 后改为与桌面一致，小组件多出的一个字符由各版式已有的缩字与折行吸收。
 */
/**
 * 同 [formatCurrencyAmountOrNull]，但把「不可得」就地渲染成 `不可得`。
 *
 * 这两个常量最终要消失（ADR-ARCH-321）：新代码用 `...OrNull` + `look.text(R.string.common_unavailable)`，
 * 老调用点暂时走这个包装，行为零变化。
 */
internal fun formatCurrencyAmount(
    amount: Double?,
    currency: CurrencyUnit,
    precision: CostPrecision = CostPrecision.Summary
): String = formatCurrencyAmountOrNull(amount, currency, precision) ?: VALUE_UNAVAILABLE

internal fun formatCurrencyAmountOrNull(
    amount: Double?,
    currency: CurrencyUnit,
    precision: CostPrecision = CostPrecision.Summary
): String? {
    val magnitude = formatCurrencyMagnitudeOrNull(amount, currency, precision) ?: return null
    return if (magnitude.startsWith("<")) magnitude else ESTIMATE_MARK + magnitude
}

/**
 * 金额的数字部分，不带 ≈：给差值（正负号由 [formatSignedCurrencyAmountOrNull] 加）用，
 * 也是 [formatCurrencyAmountOrNull] 的底。桌面对应 `formatUsdMagnitude`。
 */
internal fun formatCurrencyMagnitudeOrNull(
    amount: Double?,
    currency: CurrencyUnit,
    precision: CostPrecision = CostPrecision.Summary
): String? {
    if (!isKnownCost(amount)) return null
    val value = amount!!
    val symbol = currency.symbol
    if (value == 0.0) return "${symbol}0.00"
    // 两位小数只有函数末尾那一个出口；单条记录进位到 1 时把进位后的值交给它，不另写一份格式串。
    var twoDecimalValue = value
    if (precision == CostPrecision.Record && value < 1.0) {
        if (value < 0.00005) return "<${symbol}0.0001"
        val rounded4 = String.format(Locale.US, "%.4f", value)
        if (rounded4.toDouble() < 1.0) return symbol + rounded4
        twoDecimalValue = rounded4.toDouble()
    } else if (value < 0.01) {
        return "<${symbol}0.01"
    }
    return String.format(Locale.US, "%s%,.2f", symbol, twoDecimalValue)
}

/**
 * 金额差值（§4.1「差值」行）：带正负号、不带 ≈（与桌面 `formatSignedUsd` 相同），负号 U+2212（`+¥3.20`、`−¥1.05`）；
 * 0 < |v| < 0.01 写 `+<¥0.01` / `−<¥0.01`；0 写 `¥0.00`；读不到或非有限写「不可得」。
 */
internal fun formatSignedCurrencyAmount(amount: Double?, currency: CurrencyUnit): String =
    formatSignedCurrencyAmountOrNull(amount, currency) ?: VALUE_UNAVAILABLE

internal fun formatSignedCurrencyAmountOrNull(amount: Double?, currency: CurrencyUnit): String? {
    if (amount == null || !amount.isFinite()) return null
    if (amount == 0.0) return "${currency.symbol}0.00"
    val magnitude = formatCurrencyMagnitudeOrNull(kotlin.math.abs(amount), currency) ?: return null
    return (if (amount > 0.0) "+" else MINUS_SIGN) + magnitude
}

/** 美元金额 → 本币种文案；看板、趋势、来源、明细、摆件都经过这里（[formatCurrencyAmount]）。 */
internal fun formatCostForDisplay(
    value: Double?,
    exchangeRate: Double,
    masked: Boolean = false,
    currency: CurrencyUnit = CurrencyUnit.DEFAULT,
    precision: CostPrecision = CostPrecision.Summary
): String = formatCostForDisplayOrNull(value, exchangeRate, masked, currency, precision) ?: VALUE_UNAVAILABLE

internal fun formatCostForDisplayOrNull(
    value: Double?,
    exchangeRate: Double,
    masked: Boolean = false,
    currency: CurrencyUnit = CurrencyUnit.DEFAULT,
    precision: CostPrecision = CostPrecision.Summary
): String? {
    if (masked) return "${currency.symbol}***.*"
    return formatCurrencyAmountOrNull(value?.let { currency.convertFromUsd(it, exchangeRate) }, currency, precision)
}

/** Display-only projection: hidden costs never reach visible or accessibility strings. */
internal data class DailyAmountLabel(val text: String, val accessibility: String)

internal fun dailyAmountLabel(
    amountUsd: Double?,
    masked: Boolean,
    currency: CurrencyUnit = CurrencyUnit.DEFAULT,
    exchangeRate: Double,
    look: TextLookup
): DailyAmountLabel {
    if (masked) {
        return DailyAmountLabel(
            "${currency.symbol}***.*",
            look.text(R.string.daily_amount_masked_accessibility)
        )
    }
    val unavailable = DailyAmountLabel(
        look.text(R.string.common_unavailable),
        look.text(R.string.daily_amount_unavailable_accessibility)
    )
    // 单日费用的 0 按不可得处理：旧 RPC 用 0 表示「没有算」，这是数据口径（T10.118b），不是格式。
    if (amountUsd == null || !amountUsd.isFinite() || amountUsd <= 0.0) return unavailable
    val amount = currency.convertFromUsd(amountUsd, exchangeRate)?.takeIf { it > 0.0 } ?: return unavailable
    val unit = look.text(
        if (currency == CurrencyUnit.CNY) R.string.daily_amount_unit_cny else R.string.daily_amount_unit_usd
    )
    val text = formatCurrencyAmountOrNull(amount, currency) ?: return unavailable
    if (amount < 0.01) return DailyAmountLabel(text, look.text(R.string.daily_amount_below_cent, unit))
    return DailyAmountLabel(
        text,
        look.text(R.string.daily_amount_accessibility, text.removePrefix(ESTIMATE_MARK).removePrefix(currency.symbol), unit)
    )
}

internal data class RecentDailyActivityRow(
    val date: String,
    val effectiveTokens: Long,
    val tokenLabel: String,
    val amount: DailyAmountLabel,
    val fraction: Float
)

/** Reuse the current response and calendar coverage; never infer costs from history or totals. */
internal fun recentDailyActivityRows(
    stats: StatsData,
    query: DashboardQuery,
    masked: Boolean,
    currency: CurrencyUnit = CurrencyUnit.DEFAULT,
    exchangeRate: Double,
    look: TextLookup
): List<RecentDailyActivityRow> {
    val axis = buildInsightCalendarAxis(stats, query)
    if (!axis.isTrusted) return emptyList()
    val active = axis.cells.asSequence().filter { it.selectable && it.inQueryRange && it.tokens > 0L }
        .sortedByDescending { it.date }.take(10).toList()
    val maximum = active.maxOfOrNull { it.tokens } ?: 0L
    val echo = stats.meta?.query
    val matchesQuery = !stats.legacyRpc && stats.meta?.entity == null && echo != null && runCatching {
        DashboardQueryContract.canonical(echo) ==
            DashboardQueryContract.canonical(query, requireNotNull(axis.timezone))
    }.getOrDefault(false)
    val costs = stats.dailyCosts?.takeIf {
        matchesQuery && it.coverage.state == DailyCostsCoverageState.Complete &&
            it.coverage.timezone == axis.timezone
    }
    return active.map { cell ->
        val date = cell.date.toString()
        val day = costs?.let { bundle ->
            bundle.days.singleOrNull { it.date == date }?.takeIf {
                date <= bundle.coverage.end && (bundle.coverage.start == null || date >= bundle.coverage.start)
            }
        }
        val amount = day?.takeIf {
            it.status == DailyCostStatus.RecordedEstimate && it.reason == null
        }?.amountUsd
        RecentDailyActivityRow(date, cell.tokens, formatInteger(cell.tokens),
            dailyAmountLabel(amount, masked, currency, exchangeRate, look),
            normalizedDataBarFraction(cell.tokens, maximum))
    }
}

/**
 * Details are a contract-level concept, but raw values such as `hour` and `request` are not
 * user-facing copy. Keep the label aligned with the desktop dashboard and make unknown future
 * values safe instead of leaking protocol text into the Chinese UI.
 */
internal fun detailGranularityLabel(
    granularity: String,
    items: List<LogHistoryItem>,
    look: TextLookup
): String = look.text(
    when {
        granularity.equals("hour", ignoreCase = true) -> R.string.granularity_hour
        items.any { it.requests > 1 } -> R.string.granularity_log
        granularity.equals("request", ignoreCase = true) -> R.string.granularity_request
        else -> R.string.granularity_detail
    }
)

/** Protocol entity kinds are stable transport values, not copy for the UI. */
internal fun entityKindLabel(kind: String, look: TextLookup): String = look.text(
    when (kind.lowercase(Locale.ROOT)) {
        "tool" -> R.string.detail_field_tool
        "model" -> R.string.detail_field_model
        else -> R.string.entity_kind_source
    }
)

private val US_INTEGER_FORMAT: ThreadLocal<NumberFormat> = ThreadLocal.withInitial {
    NumberFormat.getIntegerInstance(Locale.US)
}

/** Formats an integer value with US grouping separators (e.g. 2,206) in a thread-safe manner without per-call allocations. */
internal fun formatInteger(value: Long): String =
    checkNotNull(US_INTEGER_FORMAT.get()).format(value)

private class TokenUnit(base: Long, val suffix: String, val digits: Int) {
    val base: java.math.BigDecimal = java.math.BigDecimal.valueOf(base)
}

/** DESIGN §4.4 与桌面 `formatTokens`：K 一位、M 与 B 两位（A-Q1）。 */
private val APP_TOKEN_UNITS =
    listOf(TokenUnit(1_000L, "K", 1), TokenUnit(1_000_000L, "M", 2), TokenUnit(1_000_000_000L, "B", 2))

/** 小组件 M、B 也只留一位（REQ-WIDGET-03），进位规则与应用相同。 */
private val WIDGET_TOKEN_UNITS =
    listOf(TokenUnit(1_000L, "K", 1), TokenUnit(1_000_000L, "M", 1), TokenUnit(1_000_000_000L, "B", 1))

/** JS `Number.prototype.toFixed`：对二进制精确值舍入，恰好居中取较大者（输入非负）。 */
private fun toFixedHalfUp(value: Double, digits: Int): String =
    java.math.BigDecimal(value).setScale(digits, java.math.RoundingMode.HALF_UP).toPlainString()

/**
 * Token 量级缩写的唯一实现（T10.207），应用、摆件、海报与小组件共用，与桌面
 * `src/utils/format.ts` 的 `formatTokens` 和托盘 `number_format::format_tokens` 逐字相同
 * （`fixtures/token-format-v1/cases.json`，`FormatLayerBoundaryTest` 直接读这份文件）：
 * 绝对值不足 1,000 写千分位整数；按绝对值选单位，先按该单位的小数位舍入，舍入后达到 1000
 * 就进位到下一单位（999,999 写 `1.00M`，不再是旧版的 `1000K`）；B 是最高单位；负数前加 `-`。
 * 小数位按显示值（十进制）四舍五入、半数远离 0，与桌面同规则（T10.204）：用 `BigDecimal`
 * 对整数精确相除，1,150 写 `1.2K`、1,005,000 写 `1.01M`，不受 1.15 的二进制值 1.1499… 影响。
 * [widget] 为 true 时 M、B 也只留一位小数（REQ-WIDGET-03）。
 */
internal fun formatTokenMagnitude(value: Long, widget: Boolean = false): String {
    val magnitude = java.math.BigDecimal.valueOf(value).abs()
    val units = if (widget) WIDGET_TOKEN_UNITS else APP_TOKEN_UNITS
    var unit = units.indexOfLast { magnitude >= it.base }
    if (unit < 0) return formatInteger(value)
    var text = roundTokenUnit(magnitude, units[unit])
    if (text.toDouble() >= 1_000.0 && unit < units.lastIndex) {
        unit += 1
        text = roundTokenUnit(magnitude, units[unit])
    }
    return "${if (value < 0L) "-" else ""}$text${units[unit].suffix}"
}

/** `magnitude ÷ unit.base` 保留 `unit.digits` 位，十进制半数远离 0（输入非负，HALF_UP 即远离 0）。 */
private fun roundTokenUnit(magnitude: java.math.BigDecimal, unit: TokenUnit): String =
    magnitude.divide(unit.base, unit.digits, java.math.RoundingMode.HALF_UP).toPlainString()

/** 应用与海报的 Token 写法（A-Q1）：见 [formatTokenMagnitude]。 */
internal fun v2FormatTokens(value: Long): String = formatTokenMagnitude(value)

internal fun v2FormatNumber(value: Long): String = formatInteger(value)

/**
 * Token 差值：正数 `+`、负数 `−`（U+2212）加缩写，与桌面 `describeMetricChange` 的
 * `signed(absolute, formatTokens)` 相同；0 不带符号。
 */
internal fun formatSignedTokens(value: Long): String = when {
    value > 0L -> "+${formatTokenMagnitude(value)}"
    value < 0L -> "$MINUS_SIGN${formatTokenMagnitude(value).removePrefix("-")}"
    else -> formatTokenMagnitude(0L)
}

/** 整数差值（记录数等）：`+348`、`−12`，千分位；0 不带符号。 */
internal fun formatSignedInteger(value: Long): String = when {
    value > 0L -> "+${formatInteger(value)}"
    value < 0L -> "$MINUS_SIGN${formatInteger(value).removePrefix("-")}"
    else -> formatInteger(0L)
}

/**
 * 变化率的唯一写法（root 决定 R-11，与桌面 `MetricsGrid.formatChangePercent` 同式）：
 * |x| ≥ 10 取整（`Math.round`），否则一位小数（`toFixed(1)`）；正数带 `+`，负数带 `−`
 * （U+2212）；舍入后为 0 的写 `0.0%`，不带符号（不把 0.04% 说成「上涨」）；非有限写「不可得」。
 * 与桌面一样，9.96 写 `+10.0%`（先按原值判断 ≥ 10，再舍入）。
 */
internal fun formatChangePercent(percent: Double): String =
    formatChangePercentOrNull(percent) ?: VALUE_UNAVAILABLE

internal fun formatChangePercentOrNull(percent: Double): String? {
    if (!percent.isFinite()) return null
    val magnitude = kotlin.math.abs(percent)
    val text = if (magnitude >= 10.0) Math.round(magnitude).toString() else toFixedHalfUp(magnitude, 1)
    if (text.toDouble() == 0.0) return "0.0%"
    return "${if (percent > 0.0) "+" else MINUS_SIGN}$text%"
}

/** 小组件的变化率一律取整（R-11 允许），符号规则同 [formatChangePercent]；舍入后为 0 写 `0%`。 */
internal fun formatWidgetChangePercent(percent: Double): String {
    if (!percent.isFinite()) return VALUE_UNAVAILABLE
    val rounded = Math.round(kotlin.math.abs(percent))
    if (rounded == 0L) return "0%"
    return "${if (percent > 0.0) "+" else MINUS_SIGN}$rounded%"
}

/** 占比（构成占比、费用占比等）：四舍五入到整数百分比，与桌面 `Math.round` 同式。 */
internal fun formatSharePercentOrNull(percent: Double): String? =
    if (!percent.isFinite()) null else "${Math.round(percent)}%"

/** 同上，但就地渲染「不可得」；新代码优先用 `...OrNull`。 */
internal fun formatSharePercent(percent: Double): String =
    formatSharePercentOrNull(percent) ?: VALUE_UNAVAILABLE

/** 缓存读写拆分可证明：来源声明了拆分，且读写之和等于缓存总量。 */
internal fun hasProvenCacheSplit(summary: Summary): Boolean {
    val read = summary.cacheReadTokens
    val write = summary.cacheWriteTokens
    return summary.cacheSplitKnown && read >= 0L && write >= 0L &&
        runCatching { Math.addExact(read, write) }.getOrNull() == summary.cachedTokens
}

/**
 * 缓存复用率的唯一写法，首页、明细、摆件与海报共用：一位小数，读取为 0 写 `0.0%`。
 * 算不出时返回 null（ADR-ARCH-255），占位写法由调用点决定。
 */
internal fun cacheReuseRateLabel(summary: Summary): String? {
    if (!hasProvenCacheSplit(summary)) return null
    val read = summary.cacheReadTokens
    val denominator = runCatching { Math.addExact(summary.inputTokens, read) }.getOrNull() ?: return null
    return if (denominator <= 0L) null else "${toFixedHalfUp(read * 100.0 / denominator, 1)}%"
}

/**
 * 明细行的记录数（T10.156 IA v2：记录数是账本行数，云端一行是一小时的聚合，不是一次请求）。
 * 旧行为 0 表示来源没给，不显示。
 */
internal fun detailRequestCountLabel(requests: Long, look: TextLookup): String? =
    requests.takeIf { it > 0 }?.let { recordCountText(it, look) }

/** 「1,234 条记录」：汇总行、行内说明与读屏共用。 */
internal fun recordCountText(count: Long, look: TextLookup): String =
    look.count(R.plurals.detail_record_count, pluralQuantity(count), formatInteger(count))

internal fun recordCountText(count: Long, res: Resources): String = recordCountText(count, ResourceTextLookup(res))

/**
 * Loading copy is kept in one place so the visual spinner and the accessibility tree announce
 * the same state. A retained snapshot is not an empty loading screen: it is a refresh over a
 * still-trustworthy frame and must be described as such.
 */
internal fun dashboardLoadingAccessibilityDescription(showingCachedData: Boolean, look: TextLookup): String =
    look.text(
        if (showingCachedData) {
            R.string.dashboard_loading_a11y_refreshing
        } else {
            R.string.dashboard_loading_a11y_loading
        }
    )

/** Large text needs one extra line for freshness/error status before compact actions begin. */
internal fun dashboardStatusMaxLines(fontScale: Float): Int =
    if (fontScale >= 1.5f) 2 else 1

/**
 * Entity and settings titles are user/source supplied strings. Keep them bounded at normal size,
 * while allowing one additional line at large text so the title remains readable without pushing
 * the fixed top-bar actions off the usable row.
 */
internal fun dashboardTitleMaxLines(fontScale: Float): Int =
    if (fontScale >= 1.5f) 2 else 1

/**
 * Top-bar titles can be visually shortened at large text, but source/model identities must remain
 * available as one complete accessibility value instead of exposing the rendered ellipsis.
 */
internal fun dashboardTitleAccessibilityDescription(title: String): String = title.trim()
