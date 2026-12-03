package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime
import java.time.Instant
import java.util.Locale

// 额度卡的呈现模型：状态、标题、窗口行、时间戳、引导文案、金额。
//
// 从 `LedgerUiLogic.kt` 拆出。这里决定「一张额度卡上写什么」——与 `LedgerQuotaLogic.kt`
// 的「先显示谁、用哪个窗口」分开：前者是文案与状态，后者是排序与选择。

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
// `headline` 是**语义**而不是译文：徽标文案由 `ui/quota` 用资源渲染，判「要不要显示徽标」也只比类型，
// 不再拿中文当枚举值（ADR-ARCH-235）。
internal data class QuotaCardPresentation(
    val status: QuotaProviderStatus,
    val headline: QuotaProviderHeadline,
    val windows: List<QuotaCardWindowPresentation>
)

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
        if (partialHistory) {
            QuotaProviderHeadline.PartialHistory
        } else {
            quotaProviderHeadline(groupStatus, cached, QuotaWindowStatus.Ok in ownStatuses)
        },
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

/**
 * 额度卡标题的**语义**，不是译文（ADR-ARCH-235，与 ADR-ARCH-226「存键不存译文」同一类）：
 * 纯逻辑层只判定「是哪一种标题」，怎么念由 `ui/quota` 用资源决定。
 */
internal sealed interface QuotaProviderHeadline {
    data class ProviderStatus(val status: QuotaProviderStatus) : QuotaProviderHeadline
    data object CachedSnapshot : QuotaProviderHeadline
    data object Historical : QuotaProviderHeadline
    data object NoData : QuotaProviderHeadline
    data object Updated : QuotaProviderHeadline
    data object PartialHistory : QuotaProviderHeadline
}

internal fun quotaProviderHeadline(
    status: QuotaProviderStatus,
    showingCachedData: Boolean,
    hasFreshWindow: Boolean
): QuotaProviderHeadline = when {
    status == QuotaProviderStatus.Error ||
        status == QuotaProviderStatus.AuthRequired ||
        status == QuotaProviderStatus.Unsupported -> QuotaProviderHeadline.ProviderStatus(status)
    showingCachedData -> QuotaProviderHeadline.CachedSnapshot
    status == QuotaProviderStatus.Stale -> QuotaProviderHeadline.Historical
    !hasFreshWindow -> QuotaProviderHeadline.NoData
    else -> QuotaProviderHeadline.Updated
}

/** 「历史数据 · 更新于 10:30」里的可变部分只是这两个字段，连接词属于文案，进资源。 */
internal data class QuotaHistoryMetadata(
    val status: QuotaProviderStatus,
    val observedLabel: String
)

internal fun quotaHistoryMetadata(
    status: QuotaProviderStatus,
    observedLabel: String
): QuotaHistoryMetadata? = when (status) {
    QuotaProviderStatus.Ok -> null
    QuotaProviderStatus.Stale,
    QuotaProviderStatus.AuthRequired,
    QuotaProviderStatus.Error,
    QuotaProviderStatus.Unsupported -> QuotaHistoryMetadata(status, observedLabel)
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
