package com.jeidorf.tokenledger.mobile

import java.time.Instant
import java.time.ZoneId
import java.util.Locale

// 额度卡的呈现模型：状态、标题、窗口行、时间戳、引导文案、金额。
//
// 从 `LedgerUiLogic.kt` 拆出。这里决定「一张额度卡上写什么」——与 `LedgerQuotaLogic.kt`
// 的「先显示谁、用哪个窗口」分开：前者是文案与状态，后者是排序与选择。

/**
 * 一行额度窗口的读屏内容（ADR-ARCH-259）：顺序是「来源、窗口、状态、数值、重置」，最后补更新时刻。
 *
 * 拆成两段是为了**顺序与取舍**可以在纯 JVM 里断言（[quotaWindowAccessibilityParts]），
 * 而「更新于」这类连接词与分隔符（中文是「，」、英文是 `, `）由资源决定。
 */
internal fun quotaWindowAccessibilityParts(
    providerName: String,
    windowLabel: String,
    statusLabel: String,
    valueLabel: String?,
    resetLabel: String
): List<String> = buildList {
    add(providerName)
    add(windowLabel)
    add(statusLabel)
    valueLabel?.takeIf(String::isNotBlank)?.let(::add)
    add(resetLabel)
}

internal fun quotaWindowAccessibilityDescription(
    providerName: String,
    windowLabel: String,
    statusLabel: String,
    valueLabel: String?,
    resetLabel: String,
    observedLabel: String,
    res: android.content.res.Resources
): String = (
    quotaWindowAccessibilityParts(providerName, windowLabel, statusLabel, valueLabel, resetLabel) +
        res.getString(R.string.quota_a11y_updated, observedLabel)
    ).joinToString(res.getString(R.string.a11y_list_separator))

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
/**
 * 完整时间戳（排障用）。**解析不出来时返回 `null`**（ADR-ARCH-258），由调用点渲染「未知」——
 * 这个函数以前把「未知」这两个字焊在自己身上，于是它属于纯计算却带着界面文案。
 */
internal fun quotaFullTimestamp(timestamp: String?, zone: ZoneId = ZoneId.systemDefault()): String? = timestamp?.let {
    runCatching {
        // 写成手机所在地的时间：读屏、排障的人都不用自己换算。
        java.time.OffsetDateTime.parse(it)
            .atZoneSameInstant(zone)
            .format(java.time.format.DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss xxx", Locale.ROOT))
    }.getOrNull()
}

internal fun quotaCacheTimestamp(savedAtEpochMillis: Long, zone: ZoneId = ZoneId.systemDefault()): String? =
    if (savedAtEpochMillis <= 0L) {
        null
    } else {
        quotaFullTimestamp(runCatching { Instant.ofEpochMilli(savedAtEpochMillis).toString() }.getOrNull(), zone)
    }

/**
 * 「怎么恢复」的语义（ADR-ARCH-257）：`reasonCode` 先归一成这里的一档，再由 `render(res)` 说具体怎么办。
 *
 * 这里以前直接返回中文句子，测试只能断言句子，措辞一改就红；`reasonCode` 与「该说什么」也糊在一起。
 */
internal enum class QuotaRecoveryGuide {
    RateLimited,
    SecureStorage,
    Credentials,
    ExperimentalConsent,
    ClaudeStatusline,
    LocalAuthorization,
    NativeAuthorization,
    RefreshSource,
    Balance,
    Unsupported,
    Default
}

internal fun quotaRecoveryGuide(provider: QuotaProviderEnvelope): QuotaRecoveryGuide = when (provider.reasonCode) {
    "rate_limited" -> QuotaRecoveryGuide.RateLimited
    "secure_storage_unavailable" -> QuotaRecoveryGuide.SecureStorage
    "admin_key_required", "api_key_required" -> QuotaRecoveryGuide.Credentials
    "experimental_consent_required" -> QuotaRecoveryGuide.ExperimentalConsent
    "claude_statusline_snapshot_missing" -> QuotaRecoveryGuide.ClaudeStatusline
    "local_authorization_required",
    "claude_local_authorization_required",
    "antigravity_local_authorization_required" -> QuotaRecoveryGuide.LocalAuthorization
    "app_server_auth_required",
    "claude_native_authorization_required",
    "antigravity_native_authorization_required" -> QuotaRecoveryGuide.NativeAuthorization
    "observation_stale", "reset_elapsed" -> QuotaRecoveryGuide.RefreshSource
    "balance_unavailable" -> QuotaRecoveryGuide.Balance
    else -> if (provider.status == QuotaProviderStatus.Unsupported) {
        QuotaRecoveryGuide.Unsupported
    } else {
        QuotaRecoveryGuide.Default
    }
}

internal fun QuotaRecoveryGuide.render(res: android.content.res.Resources): String = res.getString(
    when (this) {
        QuotaRecoveryGuide.RateLimited -> R.string.quota_recovery_rate_limited
        QuotaRecoveryGuide.SecureStorage -> R.string.quota_recovery_secure_storage
        QuotaRecoveryGuide.Credentials -> R.string.quota_recovery_credentials
        QuotaRecoveryGuide.ExperimentalConsent -> R.string.quota_recovery_experimental_consent
        QuotaRecoveryGuide.ClaudeStatusline -> R.string.quota_recovery_claude_statusline
        QuotaRecoveryGuide.LocalAuthorization -> R.string.quota_recovery_local_authorization
        QuotaRecoveryGuide.NativeAuthorization -> R.string.quota_recovery_native_authorization
        QuotaRecoveryGuide.RefreshSource -> R.string.quota_recovery_refresh_source
        QuotaRecoveryGuide.Balance -> R.string.quota_recovery_balance
        QuotaRecoveryGuide.Unsupported -> R.string.quota_recovery_unsupported
        QuotaRecoveryGuide.Default -> R.string.quota_recovery_default
    }
)

/**
 * 额度数值的**语义**（ADR-ARCH-256）：是「可用 / 已用 / 已用与上限 / 上限 / 不限额 / 未知」中的哪一种，
 * 以及各自的数字。
 *
 * 以前这里直接返回中文句子，于是调用方靠 `startsWith("可用 ")` 判断「要不要把可用拆成次级标签」——
 * **渲染产物回流成了判断条件**。现在判断只看 `kind`，措辞由 [render] 决定。
 */
internal sealed interface QuotaValueText {
    data class Available(val amount: QuotaAmount) : QuotaValueText
    data class Used(val amount: QuotaAmount) : QuotaValueText
    data class UsedOfLimit(val used: QuotaAmount, val limit: QuotaAmount) : QuotaValueText
    data class Limit(val amount: QuotaAmount) : QuotaValueText
    data object Unlimited : QuotaValueText
    data object Unknown : QuotaValueText
}

/** 一个额度数值：已按单位精度取整的数字 + 单位（币种值保留 ISO 代码）。 */
internal data class QuotaAmount(val number: String, val unit: QuotaUnit, val currency: String?) {
    fun render(res: android.content.res.Resources): String = when (unit) {
        QuotaUnit.Percent -> res.getString(R.string.quota_amount_percent, number)
        QuotaUnit.Credits -> res.getString(R.string.quota_amount_credits, number)
        QuotaUnit.Tokens -> res.getString(R.string.quota_amount_tokens, number)
        QuotaUnit.Requests -> res.getString(R.string.quota_amount_requests, number)
        QuotaUnit.Usd -> res.getString(R.string.quota_amount_usd, number)
        // 币种值只保留 ISO 代码与数字，符号由 `formatQuotaCurrencyAmount` 决定，不进词表。
        QuotaUnit.Currency -> "$number ${currency.orEmpty()}".trim()
    }
}

private fun quotaAmountNumber(amount: Double, unit: QuotaUnit): String {
    // remaining 往往是 limit - used 的浮点差，直接 toPlainString 会把 IEEE-754 误差
    // 原样端上界面：used = 99.9 的百分比窗口显示成「可用 0.09999999999999432%」。
    // 先按该单位真正有意义的精度取整，再去掉尾随 0。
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

internal fun quotaValueText(value: QuotaDisplayValue?): QuotaValueText? {
    fun amount(raw: Double, unit: QuotaUnit, currency: String?) = QuotaAmount(
        if (unit == QuotaUnit.Currency) formatQuotaCurrencyAmount(raw, currency.orEmpty()) else quotaAmountNumber(raw, unit),
        unit,
        currency
    )
    return when (value) {
        null -> null
        QuotaDisplayValue.UnlimitedCredits -> QuotaValueText.Unlimited
        is QuotaDisplayValue.Progress -> {
            // 百分比窗口一律整数（A-Q2）：此前这里保留一位小数（「可用 19.6%」），今日卡却截断成
            // 「19% 可用」，桌面是「20%」，同一窗口三个数。
            if (value.unit == QuotaUnit.Percent) {
                quotaAvailablePercent(value)
                    ?.let { QuotaValueText.Available(QuotaAmount(it.toString(), QuotaUnit.Percent, null)) }
                    ?: QuotaValueText.Unknown
            } else if (value.remaining != null) {
                QuotaValueText.Available(amount(value.remaining, value.unit, value.currency))
            } else if (value.unit == QuotaUnit.Currency) {
                QuotaValueText.UsedOfLimit(
                    amount(value.used, value.unit, value.currency),
                    amount(value.limit, value.unit, value.currency)
                )
            } else {
                QuotaValueText.UsedOfLimit(
                    QuotaAmount(quotaAmountNumber(value.used, value.unit), value.unit, value.currency),
                    QuotaAmount(quotaAmountNumber(value.limit, value.unit), value.unit, value.currency)
                )
            }
        }
        is QuotaDisplayValue.Absolute -> when {
            value.remaining != null -> QuotaValueText.Available(amount(value.remaining, value.unit, value.currency))
            value.used != null -> QuotaValueText.Used(amount(value.used, value.unit, value.currency))
            value.limit != null -> QuotaValueText.Limit(amount(value.limit, value.unit, value.currency))
            else -> QuotaValueText.Unknown
        }
    }
}

internal fun QuotaValueText.render(res: android.content.res.Resources): String = when (this) {
    is QuotaValueText.Available -> res.getString(R.string.quota_value_available, amount.render(res))
    is QuotaValueText.Used -> res.getString(R.string.quota_value_used, amount.render(res))
    is QuotaValueText.UsedOfLimit -> res.getString(R.string.quota_value_used_limit, used.render(res), limit.render(res))
    is QuotaValueText.Limit -> res.getString(R.string.quota_value_limit, amount.render(res))
    QuotaValueText.Unlimited -> res.getString(R.string.quota_value_unlimited)
    QuotaValueText.Unknown -> res.getString(R.string.quota_value_unknown)
}

internal fun quotaValueLabel(value: QuotaDisplayValue?, res: android.content.res.Resources): String? =
    quotaValueText(value)?.render(res)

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
