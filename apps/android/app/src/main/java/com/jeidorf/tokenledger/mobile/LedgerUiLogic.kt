package com.jeidorf.tokenledger.mobile

import androidx.compose.ui.graphics.Path
import java.time.Instant
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.atan2
import kotlin.math.roundToInt
import kotlin.math.sqrt

enum class LedgerAppearance(val storedValue: String, val label: String) {
    Dark("dark", "深色"),
    Light("light", "浅色"),
    EInk("eink", "E-ink");

    companion object {
        fun fromStored(
            value: String?,
            fallback: LedgerAppearance = Dark
        ): LedgerAppearance = entries.firstOrNull {
            it.storedValue == value
        } ?: fallback
    }
}

internal enum class TokenDisplayMode(val storedValue: String, val label: String) {
    Effective("effective", "有效"),
    // A-Q8（T10.172 Q8）：范围里已有「全部」，Token 口径的这一档改叫「含缓存」，与桌面「概览含缓存」
    // 一致。storedValue 不变，已存的偏好照常读回。
    All("all", "含缓存");

    companion object {
        fun fromStored(value: String?): TokenDisplayMode = entries.firstOrNull {
            it.storedValue == value
        } ?: Effective
    }
}




internal enum class DashboardLayoutMode { Compact, Standard }

internal fun dashboardLayoutMode(widthDp: Int, fontScale: Float): DashboardLayoutMode =
    if (widthDp < 360 || fontScale >= 1.5f) DashboardLayoutMode.Compact
    else DashboardLayoutMode.Standard

/** Narrow screens and large text move cost onto a separate row. */
internal fun shouldStackDashboardHeroValues(fontScale: Float, widthDp: Int = Int.MAX_VALUE): Boolean =
    widthDp < 360 || fontScale >= 1.5f

/**
 * The share sheet has one extra-long "里程碑" option. Wrap it before large text turns the final
 * option into an undiscoverable clipped scroll target, while keeping the normal 390dp row compact.
 */
internal fun shouldWrapSharePeriodSelector(widthDp: Int, fontScale: Float): Boolean =
    widthDp < 350 || fontScale >= 1.5f

/** Large system text needs a taller bottom rail so labels do not compete with the icon row. */
internal fun dashboardNavigationBarHeightDp(fontScale: Float): Int =
    if (fontScale >= 1.5f) 112 else 96

/**
 * The bottom navigation is a real overlay at large font scales on some OEM
 * Compose surfaces. Keep enough scroll tail for the last card to clear it;
 * this is intentionally a content inset, not a visual font compensation.
 */
internal fun dashboardContentBottomPaddingDp(widthDp: Int, fontScale: Float): Int = when {
    fontScale >= 1.5f -> dashboardNavigationBarHeightDp(fontScale) + 16
    widthDp < 600 -> 88
    else -> 24
}

internal enum class DashboardNavigationPlacement { Hidden, BottomBar, Rail }

internal fun dashboardNavigationPlacement(
    widthDp: Int,
    section: DashboardSection
): DashboardNavigationPlacement = when {
    section == DashboardSection.Entity -> DashboardNavigationPlacement.Hidden
    widthDp >= 600 -> DashboardNavigationPlacement.Rail
    else -> DashboardNavigationPlacement.BottomBar
}

/** Orientation locks are disabled in multi-window so the real window remains the layout oracle. */
internal fun shouldLockSensorLandscape(forceLandscape: Boolean, isInMultiWindowMode: Boolean): Boolean =
    forceLandscape && !isInMultiWindowMode

internal fun shouldConsumeDashboardBack(state: DashboardUiState): Boolean =
    state.section == DashboardSection.Entity && state.navigationStack.isNotEmpty()

internal fun quotaWindowAccessibilityDescription(
    providerName: String,
    windowLabel: String,
    statusLabel: String,
    valueLabel: String?,
    resetLabel: String,
    observedLabel: String
): String = buildList {
    add(providerName)
    add(windowLabel)
    add(statusLabel)
    valueLabel?.takeIf(String::isNotBlank)?.let(::add)
    add(resetLabel)
    add("更新于 $observedLabel")
}.joinToString("，")

internal data class QuotaCardWindowPresentation(val window: QuotaWindowSnapshot, val status: QuotaWindowStatus, val value: QuotaDisplayValue?)
internal data class QuotaCardPresentation(val status: QuotaProviderStatus, val headline: String, val windows: List<QuotaCardWindowPresentation>)

/** Page-only disclosure of age aggregation; never changes the Quota v1 verdict or value admission. */
internal fun quotaCardPresentation(provider: QuotaProviderEnvelope, now: Instant, cached: Boolean): QuotaCardPresentation {
    val groupStatus = provider.effectiveStatus(now, cached)
    val ownStatuses = provider.windows.map { it.effectiveStatus(now, cached) }
    val ageOnly = provider.status == QuotaProviderStatus.Ok && provider.windows.all { it.status == QuotaWindowStatus.Ok } &&
        (groupStatus == QuotaProviderStatus.Ok || groupStatus == QuotaProviderStatus.Stale)
    val partialHistory = ageOnly && !cached && QuotaWindowStatus.Ok in ownStatuses && QuotaWindowStatus.Stale in ownStatuses
    val valueAllowed = groupStatus == QuotaProviderStatus.Ok || groupStatus == QuotaProviderStatus.Stale
    val groupWindowStatus = when (groupStatus) {
        QuotaProviderStatus.Ok -> QuotaWindowStatus.Ok
        QuotaProviderStatus.Stale -> QuotaWindowStatus.Stale
        QuotaProviderStatus.AuthRequired -> QuotaWindowStatus.AuthRequired
        else -> QuotaWindowStatus.Error
    }
    return QuotaCardPresentation(groupStatus,
        if (partialHistory) "部分历史" else quotaProviderHeadlineLabel(groupStatus, cached, QuotaWindowStatus.Ok in ownStatuses),
        provider.windows.mapIndexed { index, window ->
            QuotaCardWindowPresentation(window, if (ageOnly) ownStatuses[index] else groupWindowStatus,
                window.displayValue().takeIf { valueAllowed })
        })
}

// 刻意保留来源自带的偏移量（见 QuotaCardPresentationTest）：这是排障用的抽屉，
// 「来源说它是几点」比「换算到我这里是几点」更有用。外层面向读者的时间一律走
// v2ShortDateTime，那里换算到设备时区并且只到分钟。
//
// 已知代价：[quotaCacheTimestamp] 走 `Instant.toString()`，因此本机缓存写入时间永远
// 显示成 +00:00，和同一抽屉里的 +08:00 并排。要动它就得让这条断言依赖运行机器的时区，
// 而这处至今没有在界面上被看到过（走查时该值是「未知」），故本轮不改。
internal fun quotaFullTimestamp(timestamp: String?): String = timestamp?.let {
    runCatching { java.time.OffsetDateTime.parse(it).format(java.time.format.DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss xxx", Locale.ROOT)) }.getOrNull()
} ?: "未知"

internal fun quotaCacheTimestamp(savedAtEpochMillis: Long): String =
    if (savedAtEpochMillis <= 0L) "未知" else quotaFullTimestamp(runCatching { Instant.ofEpochMilli(savedAtEpochMillis).toString() }.getOrNull())

internal fun quotaRecoveryGuidance(provider: QuotaProviderEnvelope): String = when (provider.reasonCode) {
    "rate_limited" -> "等待限流解除后，在桌面端刷新并同步，再重新读取。"
    "secure_storage_unavailable" -> "在桌面端解锁安全存储并手动刷新额度，完成同步后重新读取。"
    "admin_key_required", "api_key_required" -> "在桌面端完成对应 API 凭据配置并同步，再重新读取。"
    "experimental_consent_required" -> "在桌面端「订阅额度 · 高级」重新确认风险提示后，再重新读取。"
    "claude_statusline_snapshot_missing" -> "在桌面端完成一次 Claude Code 请求并同步，再重新读取。"
    "local_authorization_required", "claude_local_authorization_required", "antigravity_local_authorization_required" ->
        "在桌面端启用并授权此来源，完成同步后重新读取。"
    "app_server_auth_required", "claude_native_authorization_required", "antigravity_native_authorization_required" ->
        "在桌面端登录对应来源并刷新额度，完成同步后重新读取。"
    "observation_stale", "reset_elapsed" -> "在桌面端刷新来源额度并同步，再重新读取。"
    "balance_unavailable" -> "在桌面端刷新供应商余额并同步，再重新读取；仍失败时检查供应商余额接口。"
    else -> if (provider.status == QuotaProviderStatus.Unsupported) "在桌面端查看此来源支持的计划与读取方式。"
        else "按桌面端额度页提示处理来源，完成刷新与同步后重新读取。"
}

internal fun quotaValueLabel(value: QuotaDisplayValue?): String? {
    // remaining 往往是 limit - used 的浮点差，直接 toPlainString 会把 IEEE-754 误差
    // 原样端上界面：used = 99.9 的百分比窗口显示成「可用 0.09999999999999432%」。
    // 先按该单位真正有意义的精度取整，再去掉尾随 0。
    fun number(amount: Double, unit: QuotaUnit): String {
        val scale = when (unit) {
            QuotaUnit.Usd, QuotaUnit.Currency -> 2
            QuotaUnit.Percent, QuotaUnit.Credits -> 1
            QuotaUnit.Tokens, QuotaUnit.Requests -> 0
        }
        return java.math.BigDecimal.valueOf(amount)
            .setScale(scale, java.math.RoundingMode.HALF_UP)
            .stripTrailingZeros()
            .toPlainString()
    }
    fun unit(unit: QuotaUnit) = when (unit) {
        QuotaUnit.Percent -> "%"
        QuotaUnit.Credits -> " Credits"
        QuotaUnit.Tokens -> " Token"
        QuotaUnit.Requests -> " 次请求"
        QuotaUnit.Usd -> " 美元"
        QuotaUnit.Currency -> ""
    }
    fun amount(value: Double, quotaUnit: QuotaUnit, currency: String?) =
        if (quotaUnit == QuotaUnit.Currency) formatQuotaCurrencyAmount(value, currency.orEmpty())
        else "${number(value, quotaUnit)}${unit(quotaUnit)}"
    return when (value) {
        null -> null
        QuotaDisplayValue.UnlimitedCredits -> "无限 Credits"
        is QuotaDisplayValue.Progress -> {
            // 百分比窗口一律整数（A-Q2）：此前这里保留一位小数（「可用 19.6%」），今日卡却截断成
            // 「19% 可用」，桌面是「20%」，同一窗口三个数。
            if (value.unit == QuotaUnit.Percent) quotaAvailablePercent(value)?.let { "可用 $it%" } ?: "额度数值未知"
            else if (value.remaining != null) "可用 ${amount(value.remaining, value.unit, value.currency)}"
            else if (value.unit == QuotaUnit.Currency) "已用 ${amount(value.used, value.unit, value.currency)} / ${amount(value.limit, value.unit, value.currency)}"
            else "已用 ${number(value.used, value.unit)} / ${number(value.limit, value.unit)}${unit(value.unit)}"
        }
        is QuotaDisplayValue.Absolute -> when {
            value.remaining != null -> "可用 ${amount(value.remaining, value.unit, value.currency)}"
            value.used != null -> "已用 ${amount(value.used, value.unit, value.currency)}"
            value.limit != null -> "上限 ${amount(value.limit, value.unit, value.currency)}"
            else -> "额度数值未知"
        }
    }
}

private val QUOTA_CURRENCY_SYMBOLS = mapOf(
    "CNY" to "¥", "USD" to "$", "EUR" to "€", "GBP" to "£", "JPY" to "JP¥"
)

/** quota-provider-v1 §2.2，与桌面 `formatQuotaCurrencyAmount` 同规则：五种常见币种用符号，其余照写 ISO 代码；JPY 取整，其余两位小数，不换汇。 */
internal fun formatQuotaCurrencyAmount(amount: Double, currency: String): String {
    val text = String.format(Locale.US, if (currency == "JPY") "%,.0f" else "%,.2f", amount)
    return QUOTA_CURRENCY_SYMBOLS[currency]?.let { "$it$text" } ?: "$text $currency"
}

internal fun quotaProviderHeadlineLabel(
    status: QuotaProviderStatus,
    showingCachedData: Boolean,
    hasFreshWindow: Boolean
): String = when {
    status == QuotaProviderStatus.Error ||
        status == QuotaProviderStatus.AuthRequired ||
        status == QuotaProviderStatus.Unsupported -> status.localizedLabel()
    showingCachedData -> "本机历史快照"
    status == QuotaProviderStatus.Stale -> "历史数据"
    !hasFreshWindow -> "暂无额度数据"
    else -> "已更新"
}

internal fun quotaHistoryMetadataLabel(
    status: QuotaProviderStatus,
    observedLabel: String
): String? = when (status) {
    QuotaProviderStatus.Ok -> null
    QuotaProviderStatus.Stale -> "历史数据 · 更新于 $observedLabel"
    QuotaProviderStatus.AuthRequired -> "需要授权 · 更新于 $observedLabel"
    QuotaProviderStatus.Error -> "暂时不可用 · 更新于 $observedLabel"
    QuotaProviderStatus.Unsupported -> "当前不支持 · 更新于 $observedLabel"
}

/**
 * 所有百分比型额度视觉组件共用的有效状态裁决。错误、授权与不支持状态不携带百分比，
 * stale 可以保留 LKG 数值，但必须由调用方以琥珀色和历史更新时间呈现。
 */
internal data class EffectiveQuotaProgressPresentation(
    val status: QuotaProviderStatus,
    val availableFraction: Float?,
    val availablePercent: Int?
)

internal fun effectiveQuotaProgressPresentation(
    provider: QuotaProviderEnvelope,
    window: QuotaWindowSnapshot,
    now: Instant,
    forceStale: Boolean
): EffectiveQuotaProgressPresentation {
    val status = when (provider.status) {
        QuotaProviderStatus.Error,
        QuotaProviderStatus.AuthRequired,
        QuotaProviderStatus.Unsupported -> provider.status
        QuotaProviderStatus.Ok -> when (window.effectiveStatus(now, forceStale)) {
            QuotaWindowStatus.Ok -> QuotaProviderStatus.Ok
            QuotaWindowStatus.Stale -> QuotaProviderStatus.Stale
            QuotaWindowStatus.AuthRequired -> QuotaProviderStatus.AuthRequired
            QuotaWindowStatus.Error -> QuotaProviderStatus.Error
        }
        QuotaProviderStatus.Stale -> QuotaProviderStatus.Stale
    }
    val mayShowValue =
        status == QuotaProviderStatus.Ok || status == QuotaProviderStatus.Stale
    val progress = window.displayValue()
        .takeIf { mayShowValue } as? QuotaDisplayValue.Progress
    val fraction = progress?.let { value ->
        when {
            value.remaining != null && value.limit > 0.0 ->
                (value.remaining / value.limit).toFloat()
            value.limit > 0.0 -> (1f - value.fraction)
            else -> null
        }
    }?.coerceIn(0f, 1f)
    return EffectiveQuotaProgressPresentation(
        status = status,
        // 环与条按精确比例画；数字与档位按 A-Q2 的整数（与桌面 QuotaPanel 同样：条宽 100 − used，数字取整）。
        availableFraction = fraction,
        availablePercent = if (fraction != null) progress?.let(::quotaAvailablePercent) else null
    )
}

internal data class ComparisonKindPresentation(
    val windowLabel: String,
    val heroBaselineLabel: String,
    val alignsToDayClock: Boolean
)

/**
 * The StatsData v2 wire contract uses the `*Over*` values. The shorter values were emitted by
 * early Android fixtures and may still exist in an encrypted cache, so keep them readable without
 * letting them remain the production test oracle.
 */
internal fun comparisonKindPresentation(kind: String?): ComparisonKindPresentation = when (kind) {
    "dayOverDay", "day" -> ComparisonKindPresentation(
        windowLabel = "今日 vs 昨日",
        heroBaselineLabel = "较昨日同期",
        alignsToDayClock = true
    )
    "weekOverWeek", "week" -> ComparisonKindPresentation(
        windowLabel = "本周 vs 上周",
        heroBaselineLabel = "较上周同期",
        alignsToDayClock = false
    )
    "monthOverMonth", "month" -> ComparisonKindPresentation(
        windowLabel = "本月 vs 上月",
        heroBaselineLabel = "较上月同期",
        alignsToDayClock = false
    )
    else -> ComparisonKindPresentation(
        windowLabel = "当前 vs 上一周期",
        heroBaselineLabel = "较上一周期",
        alignsToDayClock = false
    )
}

internal enum class DeltaTone { Positive, Warning, Neutral }

internal data class DeltaPresentation(val label: String, val tone: DeltaTone)

internal fun deltaPresentation(delta: MetricDelta?): DeltaPresentation {
    if (delta == null) return DeltaPresentation("同期不可用", DeltaTone.Neutral)
    val label = when {
        delta.direction == "new" -> "本期新增"
        delta.percent == null -> "无可比基数"
        // 数字写法走共用的变化率格式（R-11）；此前这里跟随系统 Locale（德语系统写 +12,5%）。
        else -> formatChangePercent(delta.percent)
    }
    val tone = when (delta.direction) {
        "down" -> DeltaTone.Positive
        "up", "new" -> DeltaTone.Warning
        else -> DeltaTone.Neutral
    }
    return DeltaPresentation(label, tone)
}

internal enum class ReportMetricMode(val storedValue: String, val label: String) {
    Tokens("tokens", "Token 消耗"),
    // T10.154 A04：读屏随之念「预估费用视图」。
    Cost("cost", "预估费用");

    companion object {
        fun fromStored(value: String?): ReportMetricMode = entries.firstOrNull {
            it.storedValue == value
        } ?: Tokens
    }
}

internal typealias MetricDisplayMode = ReportMetricMode

internal data class TrendTableRow(val current: ComparisonSeriesPoint?, val previous: ComparisonSeriesPoint?) {
    val bucket: String get() = current?.bucket ?: previous?.bucket.orEmpty()
}

/** 收起态只取当前期已观测的最近行；展开态继续使用完整的对齐表。 */
internal fun collapsedTrendTableRows(rows: List<TrendTableRow>, limit: Int = 3): List<TrendTableRow> =
    rows.filter { it.current != null }.takeLast(limit.coerceAtLeast(0))

internal fun trendTableRows(stats: StatsData, mode: ReportMetricMode, limit: Int = 8): List<TrendTableRow> {
    val comparison = stats.comparison
    if (comparison == null) {
        if (mode == ReportMetricMode.Cost) return emptyList()
        return stats.trends.takeLast(limit.coerceAtLeast(0)).map { point ->
            TrendTableRow(ComparisonSeriesPoint(point.date,
                point.values.filterKeys { !it.startsWith("__") }.values.sum(), point.requests, 0.0), null)
        }
    }
    val current = comparison.current.series
    val previous = comparison.previous.series
    return (0 until maxOf(current.size, previous.size)).toList().takeLast(limit.coerceAtLeast(0)).map {
        TrendTableRow(current.getOrNull(it), previous.getOrNull(it))
    }
}

internal fun trendAvailabilityMessage(
    comparison: UsageComparison?, fallback: List<TrendPoint>, mode: ReportMetricMode
): String? {
    val (current, previous) = metricSeriesValues(comparison, fallback, mode)
    return when {
        current.isEmpty() -> if (mode == ReportMetricMode.Cost) "当前范围暂无费用趋势" else "当前范围暂无 Token 趋势"
        previous.isEmpty() -> "上一周期数据不可得"
        else -> null
    }
}

internal fun trendTableValue(point: ComparisonSeriesPoint?, mode: ReportMetricMode, currency: CurrencyUnit, masked: Boolean): String =
    when {
        point == null -> "不可得"
        mode == ReportMetricMode.Tokens -> "${formatInteger(point.tokens)} 有效 Token"
        else -> currency.format(point.cost, masked = masked)
    }

internal fun metricSeriesValues(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>,
    mode: ReportMetricMode
): Pair<List<Float>, List<Float>> = when (mode) {
    ReportMetricMode.Tokens -> {
        val current = comparison?.current?.series?.map { it.tokens.toFloat() }
            ?: fallback.map { point -> point.values.filterKeys { !it.startsWith("__") }.values.sum().toFloat() }
        val previous = comparison?.previous?.series?.map { it.tokens.toFloat() }.orEmpty()
        current to previous
    }
    ReportMetricMode.Cost -> {
        val current = comparison?.current?.series?.map { it.cost.toFloat() }
            ?: emptyList()
        val previous = comparison?.previous?.series?.map { it.cost.toFloat() }.orEmpty()
        current to previous
    }
}

internal fun scrubIndexForPosition(
    touchX: Float,
    widthPx: Float,
    pointCount: Int,
    leftInsetPx: Float = 0f,
    rightInsetPx: Float = 0f
): Int? {
    if (pointCount <= 0) return null
    if (pointCount == 1) return 0
    val left = leftInsetPx
    val right = (widthPx - rightInsetPx).coerceAtLeast(left + 1f)
    val clampedX = touchX.coerceIn(left, right)
    val fraction = ((clampedX - left) / (right - left)).coerceIn(0f, 1f)
    return (fraction * (pointCount - 1)).roundToInt().coerceIn(0, pointCount - 1)
}

internal data class ScrubReadout(
    val index: Int,
    val bucket: String,
    val tokens: Long,
    /** 该槽位的预估费用；来源没有费用口径时为 null，不能用 0.0 冒充"这一格花了 0 元"。 */
    val cost: Double?,
    val requests: Long,
    val previousTokens: Long?,
    val previousCost: Double?,
    val tokenDeltaPercent: Double?,
    val costDeltaPercent: Double?
)

internal fun scrubReadoutForIndex(
    comparison: UsageComparison?,
    index: Int
): ScrubReadout? {
    val currentPoints = comparison?.current?.series ?: return null
    val currentPoint = currentPoints.getOrNull(index) ?: return null
    val prevPoint = comparison.previous.series.getOrNull(index)

    val tokenDeltaPercent = if (prevPoint != null && prevPoint.tokens > 0) {
        (currentPoint.tokens - prevPoint.tokens).toDouble() / prevPoint.tokens * 100.0
    } else null

    val costDeltaPercent = if (prevPoint != null && prevPoint.cost > 0.0) {
        (currentPoint.cost - prevPoint.cost) / prevPoint.cost * 100.0
    } else null

    return ScrubReadout(
        index = index,
        bucket = currentPoint.bucket,
        tokens = currentPoint.tokens,
        cost = currentPoint.cost,
        requests = currentPoint.requests,
        previousTokens = prevPoint?.tokens,
        previousCost = prevPoint?.cost,
        tokenDeltaPercent = tokenDeltaPercent,
        costDeltaPercent = costDeltaPercent
    )
}

/**
 * 游标读数的唯一入口：读数只能来自图上正在绘制的那条序列。
 *
 * 曾经的写法是 `scrubReadoutForIndex(comparison, index) ?: fallback[index]`。
 * 诚实空态下槽位数取当期与上期序列的较大值，于是 comparison 存在但当期序列更短时，
 * 越界槽位会掉进 `?:` 的右分支，把 stats.trends（另一次查询、另一套时间桶）里同一
 * 下标的点当成当期读数显示。fallback 只有在完全没有 comparison 时才与图上曲线同源，
 * 因此这里按 comparison 是否存在硬分流，不再用 null 兜底串序列。
 */
internal fun scrubReadout(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>,
    index: Int,
    honestEmptyState: Boolean,
    mode: ReportMetricMode
): ScrubReadout? {
    if (comparison != null) return scrubReadoutForIndex(comparison, index)
    if (!honestEmptyState || mode != ReportMetricMode.Tokens) return null
    val point = fallback.getOrNull(index) ?: return null
    return ScrubReadout(
        index = index,
        bucket = point.date,
        tokens = point.values.filterKeys { !it.startsWith("__") }.values.sum(),
        // stats.trends 只有 Token 与记录数，没有费用口径。此前这里填 0.0，提示卡就会
        // 显示「¥0.00」——一个从未观测到的数字。未知只能是 null。
        cost = null,
        requests = point.requests,
        previousTokens = null,
        previousCost = null,
        tokenDeltaPercent = null,
        costDeltaPercent = null
    )
}

private val SCRUB_HOUR_REGEX = Regex("^\\d{1,2}:00$")
private val TREND_DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
private val TREND_MONTH_REGEX = Regex("^\\d{4}-\\d{2}$")
private val TREND_ISO_REGEX = Regex("^\\d{4}-(\\d{2}-\\d{2})[T ](\\d{2}:\\d{2})")

internal fun formatScrubBucketLabel(bucket: String): String {
    val trimmed = bucket.trim()
    if (trimmed.matches(SCRUB_HOUR_REGEX)) {
        val hour = trimmed.substringBefore(":").toIntOrNull()
        if (hour != null && hour in 0..23) {
            val nextHour = (hour + 1) % 24
            return String.format(Locale.US, "%02d:00 - %02d:00", hour, nextHour)
        }
    }
    return trimmed
}

internal fun formatScrubAccessibilityDescription(
    readout: ScrubReadout,
    mode: ReportMetricMode,
    exchangeRate: Double = BuildConfig.TOKENLEDGER_CNY_EXCHANGE_RATE,
    isCostMasked: Boolean = false,
    currency: CurrencyUnit = CurrencyUnit.CNY
): String {
    val timeLabel = formatScrubBucketLabel(readout.bucket)
    val mainLabel = when (mode) {
        ReportMetricMode.Tokens -> "有效 Token ${formatInteger(readout.tokens)}"
        // 费用未知时读屏也不能报一个数，否则盲用户得到的是比明眼用户更难发现的假值。
        ReportMetricMode.Cost -> readout.cost?.takeIf(::isKnownCost)?.let { "预估费用 ${currency.format(it, exchangeRate, isCostMasked)}" }
            ?: COST_UNAVAILABLE_SPOKEN
    }
    val reqLabel = "${formatInteger(readout.requests)} 条记录"
    return "$timeLabel，$mainLabel，$reqLabel"
}

internal fun formatTrendAnchorLabel(bucket: String): String {
    val trimmed = bucket.trim()
    if (trimmed.matches(TREND_DATE_REGEX)) {
        return trimmed.substring(5)
    }
    if (trimmed.matches(TREND_MONTH_REGEX)) {
        return trimmed.substring(5)
    }
    val isoMatch = TREND_ISO_REGEX.find(trimmed)
    if (isoMatch != null) {
        return "${isoMatch.groupValues[1]} ${isoMatch.groupValues[2]}"
    }
    return trimmed
}

internal fun filterModelsForTool(
    allModels: List<ModelStat>,
    visibleModelsFallback: List<ModelStat>,
    selectedTool: ToolStat?
): List<ModelStat> {
    if (selectedTool != null) {
        val toolModelNames = selectedTool.models.keys
        return allModels.filter { it.name in toolModelNames }
    }
    return visibleModelsFallback
}

internal fun trendSeriesBuckets(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>
): List<String> {
    if (comparison != null && comparison.current.series.isNotEmpty()) {
        return comparison.current.series.map { it.bucket }
    }
    return fallback.map { it.date }
}

internal fun shouldAnchorTooltipToRight(touchX: Float, chartWidth: Float): Boolean {
    return touchX < chartWidth * 0.5f
}

internal fun heatmapCellAtPosition(
    x: Float,
    y: Float,
    widthPx: Float,
    heightPx: Float,
    columns: Int,
    rows: Int = 7,
    gapPx: Float = 2f
): Pair<Int, Int>? {
    if (columns <= 0 || rows <= 0 || widthPx <= 0f || heightPx <= 0f) return null
    if (x < 0f || y < 0f || x >= widthPx || y >= heightPx) return null
    val cellWidth = ((widthPx - gapPx * (columns - 1)) / columns).coerceAtLeast(1f)
    val cellHeight = ((heightPx - gapPx * (rows - 1)) / rows).coerceAtLeast(1f)
    val col = (x / (cellWidth + gapPx)).toInt()
    val row = (y / (cellHeight + gapPx)).toInt()
    return if (col in 0 until columns && row in 0 until rows) col to row else null
}

internal data class DonutSegment(val sourceIndex: Int?, val value: Long, val startDegrees: Float, val sweepDegrees: Float, val fraction: Double)
internal data class DonutPresentation(val total: Long, val segments: List<DonutSegment>, val valid: Boolean) {
    fun selected(index: Int?): DonutSegment? = index?.let { target -> segments.firstOrNull { it.sourceIndex == target } }
}

/** A single full-response denominator governs arcs, hit testing and selected readings. */
internal fun donutPresentation(values: List<Long>, total: Long): DonutPresentation {
    if (total < 0 || values.any { it < 0 }) return DonutPresentation(total, emptyList(), false)
    var shown = 0L
    for (value in values) {
        if (value > total - shown) return DonutPresentation(total, emptyList(), false)
        shown += value
    }
    if (total == 0L) return DonutPresentation(0, emptyList(), true)
    var start = -90f
    val segments = buildList {
        fun append(index: Int?, value: Long) {
            if (value == 0L) return
            val fraction = value.toDouble() / total.toDouble()
            val sweep = (360.0 * fraction).toFloat()
            add(DonutSegment(index, value, start, sweep, fraction))
            start += sweep
        }
        values.forEachIndexed { index, value -> append(index, value) }
        append(null, total - shown)
    }
    return DonutPresentation(total, segments, true)
}

internal fun donutSegmentAtOffset(presentation: DonutPresentation, x: Float, y: Float, size: Float, ringWidth: Float): Int? {
    if (!presentation.valid || size <= 0f || ringWidth <= 0f) return null
    val dx = x - size / 2f
    val dy = y - size / 2f
    val distance = sqrt(dx * dx + dy * dy)
    if (distance > size / 2f || distance < (size / 2f - ringWidth).coerceAtLeast(0f)) return null
    var angle = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
    if (angle < -90f) angle += 360f
    return presentation.segments.firstOrNull { angle >= it.startDegrees && angle < it.startDegrees + it.sweepDegrees }?.sourceIndex
}

internal fun donutSliceAtOffset(
    touchX: Float,
    touchY: Float,
    sizePx: Float,
    values: List<Long>,
    startAngleOffset: Float = -90f
): Int? {
    if (values.isEmpty() || sizePx <= 0f) return null
    val total = values.sum().coerceAtLeast(1L)
    val centerX = sizePx / 2f
    val centerY = sizePx / 2f
    val dx = touchX - centerX
    val dy = touchY - centerY
    val dist = sqrt(dx * dx + dy * dy)
    val outerRadius = sizePx / 2f
    if (dist > outerRadius * 1.2f || dist < outerRadius * 0.2f) return null

    var angle = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
    var normalized = (angle - startAngleOffset) % 360f
    if (normalized < 0f) normalized += 360f

    var currentAngle = 0f
    for (i in values.indices) {
        val sweep = 360f * values[i] / total
        if (normalized >= currentAngle && normalized < currentAngle + sweep) {
            return i
        }
        currentAngle += sweep
    }
    return values.lastIndex
}

internal fun donutSliceAtOffsetDouble(
    touchX: Float,
    touchY: Float,
    sizePx: Float,
    values: List<Double>,
    startAngleOffset: Float = -90f
): Int? {
    if (values.isEmpty() || sizePx <= 0f) return null
    val total = values.sum().coerceAtLeast(0.0001)
    val centerX = sizePx / 2f
    val centerY = sizePx / 2f
    val dx = touchX - centerX
    val dy = touchY - centerY
    val dist = sqrt(dx * dx + dy * dy)
    val outerRadius = sizePx / 2f
    if (dist > outerRadius * 1.2f || dist < outerRadius * 0.2f) return null

    var angle = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
    var normalized = (angle - startAngleOffset) % 360f
    if (normalized < 0f) normalized += 360f

    var currentAngle = 0f
    for (i in values.indices) {
        val sweep = (360f * values[i] / total).toFloat()
        if (normalized >= currentAngle && normalized < currentAngle + sweep) {
            return i
        }
        currentAngle += sweep
    }
    return values.lastIndex
}

internal fun isLandscapeOrCompactHeight(screenHeightDp: Int): Boolean = screenHeightDp < 500
