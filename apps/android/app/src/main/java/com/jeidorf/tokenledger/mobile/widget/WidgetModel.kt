package com.jeidorf.tokenledger.mobile.widget

import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.QuotaDisplayValue
import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.QuotaWindowStatus
import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.formatCurrencyAmount
import com.jeidorf.tokenledger.mobile.formatTokenMagnitude
import com.jeidorf.tokenledger.mobile.formatWidgetChangePercent
import com.jeidorf.tokenledger.mobile.quotaAvailablePercent
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import kotlin.math.roundToLong
import com.jeidorf.tokenledger.mobile.VALUE_UNAVAILABLE
import com.jeidorf.tokenledger.mobile.formatCurrencyAmountOrNull
import com.jeidorf.tokenledger.mobile.TextLookup

/**
 * 小组件呈现模式。前四项是当前公开 Provider 的固定样式；[MultiBar] 仅用于读取旧实例，
 * 不再出现在新增/重新配置流程中。
 */
internal enum class WidgetMode(
    val storageValue: String,
    /** 文案进资源（ADR-ARCH-291）；枚举保持无 Compose / 无 Resources 依赖。 */
    @StringRes val labelRes: Int,
    @StringRes val descriptionRes: Int
) {
    MultiRing(
        "multi_ring",
        R.string.widget_mode_multi_ring,
        R.string.widget_mode_multi_ring_description
    ),
    SingleUsage(
        "single_usage",
        R.string.widget_mode_single_usage,
        R.string.widget_mode_single_usage_description
    ),
    BarUsage(
        "bar_usage",
        R.string.widget_mode_bar_usage,
        R.string.widget_mode_bar_usage_description
    ),
    QuotaBars(
        "quota_bars",
        R.string.widget_mode_quota_bars,
        R.string.widget_mode_quota_bars_description
    ),
    MultiBar(
        "multi_bar",
        R.string.widget_mode_multi_bar,
        R.string.widget_mode_multi_bar_description
    );

    companion object {
        fun fromStorage(value: String?): WidgetMode = when (value) {
            "multi_ring", "quota" -> MultiRing
            "single_usage", "usage" -> SingleUsage
            "multi_bar" -> MultiBar
            "bar_usage", "combo" -> BarUsage
            "quota_bars" -> QuotaBars
            else -> BarUsage
        }
    }
}

/** 每个桌面实例独立选择主题，不改变应用内主题。 */
internal enum class WidgetThemeMode(
    val storageValue: String,
    @StringRes val labelRes: Int,
    @StringRes val descriptionRes: Int
) {
    System("system", R.string.widget_theme_system, R.string.widget_theme_system_description),
    Light("light", R.string.widget_theme_light, R.string.widget_theme_light_description),
    Dark("dark", R.string.widget_theme_dark, R.string.widget_theme_dark_description);

    companion object {
        fun fromStorage(value: String?): WidgetThemeMode =
            entries.firstOrNull { it.storageValue == value } ?: System
    }
}

/** 用量统计范围（今日/本周/本月），映射到既有 [RangeKey]。 */
internal enum class WidgetRange(
    val storageValue: String,
    val rangeKey: RangeKey,
    @StringRes val labelRes: Int
) {
    Today("today", RangeKey.Today, R.string.widget_range_today),
    Week("week", RangeKey.Week, R.string.widget_range_week),
    Month("month", RangeKey.Month, R.string.widget_range_month);

    companion object {
        fun fromStorage(value: String?): WidgetRange =
            entries.firstOrNull { it.storageValue == value } ?: Today
    }
}

/**
 * 单个小组件实例的持久化配置（T8.2 骨架，写入 T8.5 完成）。
 * [providerId] 为 null 表示"跟随第一个可用 provider"。
 */
internal data class WidgetConfig(
    val mode: WidgetMode = WidgetMode.BarUsage,
    val providerId: String? = null,
    val range: WidgetRange = WidgetRange.Today,
    val theme: WidgetThemeMode = WidgetThemeMode.System,
    /** 仅 [WidgetMode.QuotaBars] 使用：底部附一行最近的网关路由（数据经云端中转，默认关）。 */
    val showRouting: Boolean = false
)

/**
 * 小组件渲染状态。诚实额度原则（REQ-WIDGET-02）：任何缺失/校验失败一律落到
 * [NeedLogin]/[NoData] 或以 stale/error 徽标如实呈现，绝不补 0 或伪装满额。
 */
internal sealed interface WidgetState {
    data object NeedLogin : WidgetState

    data object NoData : WidgetState

    data class Ready(
        val quota: WidgetQuota?,
        val usage: WidgetUsage?,
        /** 只有开了「显示实时路由」的额度条实例才读取；其余为 null。 */
        val routing: WidgetRoutingSummary? = null
    ) : WidgetState
}

internal data class WidgetQuota(
    val providers: List<WidgetQuotaProvider>,
    /** 额度条用：每个可绘制窗口一行（外加没有窗口的待处理来源），见 [WidgetQuotaBarRow]。 */
    val rows: List<WidgetQuotaBarRow> = emptyList()
)

internal data class WidgetQuotaProvider(
    val id: String,
    val name: String,
    /** 生效后的状态（Ok 但窗口已过期时降级为 Stale）。 */
    val status: QuotaProviderStatus,
    val primary: WidgetQuotaWindow?,
    /** 最近一次未来重置的时刻（epoch 毫秒）；无未来重置时为 null。倒计时在渲染时算（ADR-ARCH-342）。 */
    val resetAtMillis: Long?,
    /** 该 Provider 最新来源观测时刻（epoch 毫秒），而不是云端投影生成时间；缺失时为 null。 */
    val freshnessAtMillis: Long?,
    val stale: Boolean,
    /**
     * primary 之外还剩多少个可绘制窗口。Antigravity 常有 4 个窗口而这里只放得下 1 个，
     * 剩余数量必须能显式呈现（“+N”），不得静默截断。
     */
    val hiddenWindowCount: Int = 0,
    /**
     * 窄宽度（环形/组合卡标题、钉住来源的卡头）用的紧凑名，由 `QuotaProviderLabel` 派生（ADR-ARCH-249）。
     * 完整 `name` 留给读屏；默认与 `name` 相同，只为兼容手工构造的测试夹具。
     */
    val compactName: String = name
)

/** 挂件额度窗口「显示什么值」。**值不是句子**：四种语义各占一个分支（ADR-ARCH-383）。 */
sealed interface WidgetQuotaValue {
    /** 进度型：可用百分比（已量化到显示的整数）。 */
    data class Percent(val percent: Int) : WidgetQuotaValue

    /** 上游给的绝对量文本，例如「剩 12K」。 */
    data class Text(val text: String) : WidgetQuotaValue

    /** 绝对量：只存数字文本，「剩 N」这句话在渲染时落字。 */
    data class Remaining(val amount: String) : WidgetQuotaValue

    /** 不限额的来源。 */
    data object Unlimited : WidgetQuotaValue

    /** 读不出值。 */
    data object Unavailable : WidgetQuotaValue

    /** 状态词（需授权 / 不支持）。 */
    data class Status(val status: com.jeidorf.tokenledger.mobile.QuotaProviderStatus) : WidgetQuotaValue
}

/** 值 → 展示文本；状态词与两句固定说法走资源。 */
internal fun WidgetQuotaValue.render(look: TextLookup): String = when (this) {
    is WidgetQuotaValue.Percent -> "$percent%"
    is WidgetQuotaValue.Text -> text
    is WidgetQuotaValue.Remaining -> look.text(R.string.widget_remaining_amount, amount)
    WidgetQuotaValue.Unlimited -> look.text(R.string.widget_quota_unlimited)
    WidgetQuotaValue.Unavailable -> look.text(R.string.widget_unavailable)
    is WidgetQuotaValue.Status -> statusLabel(status, look)
}

internal data class WidgetQuotaWindow(
    val label: String,
    /**
     * 可用分数 0..1；非进度型窗口（绝对值/不限额）为 null。进度型窗口的值已量化到显示的整数
     * 百分比（[widgetProgressQuotaWindow]），环、条与档位跟着显示的数走（A-Q2）。
     */
    val availableFraction: Float?,
    val value: WidgetQuotaValue,
    val status: com.jeidorf.tokenledger.mobile.QuotaWindowStatus =
        com.jeidorf.tokenledger.mobile.QuotaWindowStatus.Ok
)

internal data class WidgetUsage(
    val range: WidgetRange,
    val effectiveTokens: Long,
    /** 已换算成 [currency] 的预估费用；汇总费用或汇率非有限时为 null，挂件写「不可得」而不是 0（T10.154 A19）。 */
    val cost: Double?,
    val requests: Long,
    /** 这份统计写入缓存的时刻（epoch 毫秒）；渲染时算相对时间与所属日期（ADR-ARCH-343）。 */
    val freshnessAtMillis: Long?,
    /** 同期涨跌，来自缓存中的 comparison.delta.tokens；缓存不含 comparison 时为 null。 */
    val tokenDelta: WidgetDelta?,
    /** [cost] 的币种：与应用里选的显示币种相同（`PrivacyStore.getPreferredCurrency`）。 */
    val currency: CurrencyUnit = CurrencyUnit.DEFAULT
)

internal data class WidgetDelta(
    val direction: String,
    val percent: Double?
)

/** 手机上现在的时刻与时区；「今日」从这个时区的 0 点起，与查询云端用的时区相同。 */
internal fun widgetNow(): ZonedDateTime = ZonedDateTime.now()

/**
 * 缓存里的统计还算不算当前这一期，小组件与快捷设置磁贴共用这一个判断：写入时刻不早于本期起点才算
 * （今日从 0 点、本周从周一、本月从 1 号起，与云端 `date_trunc` 同口径）。时刻未知时不算。
 */
internal fun isWidgetUsageCurrent(usage: WidgetUsage, now: ZonedDateTime): Boolean {
    val savedAt = usage.freshnessAtMillis ?: return false
    val today = now.toLocalDate()
    val start = when (usage.range) {
        WidgetRange.Today -> today
        WidgetRange.Week -> today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        WidgetRange.Month -> today.withDayOfMonth(1)
    }
    return savedAt >= start.atStartOfDay(now.zone).toInstant().toEpochMilli()
}

/**
 * 用量前面写哪一期：还是当前这一期就写「今日／本周／本月」，跨期后手机没读到新数就写数据日期
 * （今日写「12-24」，本周与本月写「截至 12-24」），时刻未知写「时间未知」，不把旧数冒充今日。
 */
internal fun widgetUsagePeriod(usage: WidgetUsage, look: TextLookup, now: ZonedDateTime): String {
    if (isWidgetUsageCurrent(usage, now)) return look.text(usage.range.labelRes)
    val savedAt = usage.freshnessAtMillis ?: return look.text(R.string.widget_freshness_unknown)
    val date = Instant.ofEpochMilli(savedAt).atZone(now.zone).format(DateTimeFormatter.ofPattern("MM-dd"))
    return if (usage.range == WidgetRange.Today) date else look.text(R.string.widget_usage_until, date)
}

/** 「今日有效 Token」；跨期后是「12-24 有效 Token」。 */
internal fun widgetUsageTokensLabel(usage: WidgetUsage, look: TextLookup, now: ZonedDateTime): String = look.text(
    if (isWidgetUsageCurrent(usage, now)) R.string.widget_range_effective_tokens else R.string.widget_dated_effective_tokens,
    widgetUsagePeriod(usage, look, now)
)

/**
 * 有效 Token 固定为单小数 compact 格式（REQ-WIDGET-03），保证数百 M 时仍不挤压布局。
 * 进位规则与应用共用 [formatTokenMagnitude]：999,950 写 `1.0M`，不再是 `1000.0K`（A-Q1）。
 */
internal fun formatCompactTokens(value: Long): String = formatTokenMagnitude(value, widget = true)

/**
 * 额度绝对量「剩 N」：不足 10,000 写整数；其余按小组件的 [formatTokenMagnitude] 写法（一位小数，
 * 先舍入再选单位），999,950 写 `1.0M`、999,950,000 写 `1.0B`，不再是 `1000.0K` / `1000.0M`（A-Q1）。
 */
internal fun formatCompactNumber(value: Long): String =
    if (value < 10_000L) value.toString() else formatTokenMagnitude(value, widget = true)

/**
 * 额度绝对量窗口的「剩 N」：只用来源给出的剩余量；剩余量缺失或不是有限数时写「—」，
 * 不拿已用量顶替，也不写「剩 0」（GLB-01，T10.207 评审 P2-1）。
 */
internal fun widgetRemainingValue(remaining: Double?): WidgetQuotaValue {
    val value = remaining?.takeIf { it.isFinite() } ?: return WidgetQuotaValue.Unavailable
    return WidgetQuotaValue.Remaining(formatCompactNumber(value.roundToLong()))
}

/**
 * 进度型额度 → 挂件窗口（A-Q2）：数字是「100 − round(已用)」的整数（[quotaAvailablePercent]，与今日卡、
 * 额度页、摆件、桌面同式），比例量化成这个整数 ÷ 100，于是环、条与 [widgetAvailabilityBand] 的档位都跟着
 * 显示的数走。此前比例未取整、文字四舍五入：已用 80.4% 时写「20%」却按 19.6% 画成告急红。
 */
internal fun widgetProgressQuotaWindow(
    label: String,
    value: QuotaDisplayValue.Progress,
    status: QuotaWindowStatus
): WidgetQuotaWindow {
    val percent = quotaAvailablePercent(value)
        ?: return WidgetQuotaWindow(
            label = label,
            availableFraction = null,
            value = WidgetQuotaValue.Unavailable,
            status = status
        )
    return WidgetQuotaWindow(
        label = label,
        availableFraction = percent / 100f,
        value = WidgetQuotaValue.Percent(percent),
        status = status
    )
}

/**
 * 小组件、快捷开关上的预估费用，走应用共用的金额格式（[formatCurrencyAmount]）：`≈`、千分位、两位小数，
 * `<¥0.01`；读不到、非有限或为负写「不可得」，不再画成 ¥0.00（T10.154 A19）。币种跟应用里选的一致。
 */
internal fun formatWidgetCost(value: Double?, currency: CurrencyUnit, masked: Boolean = false): String =
    formatWidgetCostOrNull(value, currency, masked) ?: VALUE_UNAVAILABLE

/** 缺值返回 null，「不可得」由挂件侧从资源取（ADR-ARCH-321）。 */
internal fun formatWidgetCostOrNull(value: Double?, currency: CurrencyUnit, masked: Boolean = false): String? =
    if (masked) "${currency.symbol}***.*" else formatCurrencyAmountOrNull(value, currency)

/** 受限版面未展示的额度窗口数；非正数不占用布局。 */
internal fun formatHiddenWindowCount(count: Int): String? =
    count.takeIf { it > 0 }?.let { "+$it" }

internal fun formatDeltaArrow(direction: String): String = when (direction) {
    "up" -> "↑"
    "down" -> "↓"
    else -> "→"
}

/** 挂件的变化率一律取整（R-11），符号与应用相同：`+12%`、`−5%`（U+2212）、`0%`。 */
internal fun formatDeltaPercent(percent: Double?): String =
    percent?.let(::formatWidgetChangePercent) ?: ""

/** 相对时间角标（句子从资源取）。 */
internal fun formatRelativeTime(ageMillis: Long, look: TextLookup): String {
    val age = ageMillis.coerceAtLeast(0L)
    return when {
        age < 60_000L -> look.text(R.string.widget_freshness_just_now)
        age < 3_600_000L -> look.text(R.string.widget_freshness_minutes, age / 60_000L)
        age < 86_400_000L -> look.text(R.string.widget_freshness_hours, age / 3_600_000L)
        else -> look.text(R.string.widget_freshness_days, age / 86_400_000L)
    }
}

/** 观测时刻 → 相对时间角标；缺失时诚实写「时间未知」，不猜当前时刻（ADR-ARCH-343）。 */
internal fun widgetFreshnessText(
    atMillis: Long?,
    look: TextLookup,
    nowMillis: Long = System.currentTimeMillis()
): String = atMillis?.let { formatRelativeTime(nowMillis - it, look) }
    ?: look.text(R.string.widget_freshness_unknown)

/** 重置倒计时。仅用整数分/时/天，避免 Duration 实验性 API；句子从资源取。 */
internal fun formatResetCountdown(untilMillis: Long, look: TextLookup): String {
    val totalMinutes = (untilMillis / 60_000L).coerceAtLeast(0L)
    val hours = totalMinutes / 60L
    val minutes = totalMinutes % 60L
    return when {
        hours >= 24L -> look.text(R.string.widget_countdown_days_hours, hours / 24L, hours % 24L)
        hours > 0L -> look.text(R.string.widget_countdown_hours_minutes, hours, minutes)
        else -> look.text(R.string.widget_countdown_minutes, minutes)
    }
}
