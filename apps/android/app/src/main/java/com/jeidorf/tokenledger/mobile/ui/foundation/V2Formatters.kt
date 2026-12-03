package com.jeidorf.tokenledger.mobile.ui.foundation

import android.content.res.Resources

import android.content.Context
import com.jeidorf.tokenledger.mobile.BuildConfig
import com.jeidorf.tokenledger.mobile.CostPrecision
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.ModelStat
import com.jeidorf.tokenledger.mobile.PrivacyStore
import com.jeidorf.tokenledger.mobile.QuotaCapability
import com.jeidorf.tokenledger.mobile.QuotaDisplayValue
import com.jeidorf.tokenledger.mobile.QuotaProviderEnvelope
import com.jeidorf.tokenledger.mobile.QuotaScope
import com.jeidorf.tokenledger.mobile.QuotaUnit
import com.jeidorf.tokenledger.mobile.Summary
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.UsageComparison
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.formatChangePercent
import com.jeidorf.tokenledger.mobile.formatCostForDisplay
import com.jeidorf.tokenledger.mobile.formatCurrencyAmount
import com.jeidorf.tokenledger.mobile.formatQuotaCurrencyAmount
import com.jeidorf.tokenledger.mobile.formatSharePercent
import com.jeidorf.tokenledger.mobile.formatSignedCurrencyAmount
import com.jeidorf.tokenledger.mobile.formatSignedInteger
import com.jeidorf.tokenledger.mobile.formatSignedTokens
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.formatSharePercentOrNull
import com.jeidorf.tokenledger.mobile.formatCostForDisplayOrNull
import com.jeidorf.tokenledger.mobile.formatSignedCurrencyAmountOrNull

/** 美元金额 → 本币种文案（[formatCostForDisplay]）；读不到写「不可得」，明细单条记录用 [CostPrecision.Record]。 */
internal fun v2FormatMoney(
    context: Context,
    value: Double?,
    masked: Boolean = PrivacyStore.isCostMaskEnabled(context),
    currency: CurrencyUnit = CurrencyUnit.CNY,
    precision: CostPrecision = CostPrecision.Summary
): String = formatCostForDisplayOrNull(value, BuildConfig.TOKENLEDGER_CNY_EXCHANGE_RATE, masked, currency, precision)
    ?: context.getString(R.string.common_unavailable)

/** 变化率（[formatChangePercent]）；没有百分比时回退到「基线缺失」（比较语义由 C2 统一，ADR-ARCH-269）。 */
internal fun v2FormatPercent(value: Double?, res: Resources): String =
    value?.let(::formatChangePercent) ?: res.getString(R.string.comparison_baseline_missing)

internal fun v2Share(value: Long, total: Long): String =
    if (total <= 0) "—" else formatSharePercentOrNull(value * 100.0 / total) ?: "—"

/**
 * 缓存复用率（ADR-ARCH-255）：**不可证明时返回 `null`**，不再返回 `"—"` 让调用方去比字符串。
 *
 * 以前返回的是占位符 `"—"`，于是三处调用点各自写了 `takeUnless { it == "—" || it == "不可得" }`
 * 这类**拿渲染结果当条件**的判断——只要哪天占位符换成别的写法，这些判断会静默失效。
 * 「能不能算出这个比例」是语义问题，用 `null` 表达；「画成什么样」留给调用点。
 */
internal fun v2CacheHit(summary: Summary): String? {
    val read = summary.cacheReadTokens
    val write = summary.cacheWriteTokens
    if (!summary.cacheSplitKnown || read < 0L || write < 0L ||
        runCatching { Math.addExact(read, write) }.getOrNull() != summary.cachedTokens
    ) {
        return null
    }
    val denominator = runCatching { Math.addExact(summary.inputTokens, read) }
        .getOrNull()
        ?: return null
    return if (denominator <= 0L) null else formatSharePercentOrNull(read * 100.0 / denominator)
}

/** 指标缺失时统一的占位符（`—` 是符号，不进词表）。 */
internal const val V2_METRIC_UNAVAILABLE = "—"

/** Token 差值：`+1.5K`、`−2.30M`（U+2212）；读不到写「—」（与桌面 `formatTokens` 的未知写法相同）。 */
internal fun v2SignedTokens(value: Double?): String =
    value?.takeIf { it.isFinite() }?.let { formatSignedTokens(it.toLong()) } ?: "—"

/** 整数差值：`+348`、`−12`（U+2212）；读不到写「—」。 */
internal fun v2SignedNumber(value: Double?): String =
    value?.takeIf { it.isFinite() }?.let { formatSignedInteger(it.toLong()) } ?: "—"

/** 金额差值：`+¥3.20`、`−¥1.05`、`+<¥0.01`；隐藏费用时只给掩码；读不到写「不可得」。 */
internal fun v2SignedMoney(
    context: Context,
    value: Double?,
    masked: Boolean = PrivacyStore.isCostMaskEnabled(context),
    currency: CurrencyUnit = CurrencyUnit.CNY
): String = if (masked) "${currency.symbol}***.*"
    else formatSignedCurrencyAmountOrNull(
        value?.let { currency.convertFromUsd(it, BuildConfig.TOKENLEDGER_CNY_EXCHANGE_RATE) },
        currency
    ) ?: context.getString(R.string.common_unavailable)

// 有效 Token 恒等于 输入+输出，不回退到 model.total（与桌面/Rust/Supabase 口径一致）。
internal fun v2ModelEffectiveTokens(model: ModelStat): Long = model.effectiveTokens

internal fun v2ModelTokens(model: ModelStat, tokenDisplayMode: TokenDisplayMode): Long = displayedTokenCount(
    tokenDisplayMode,
    v2ModelEffectiveTokens(model),
    model.cached
)

/** 对比窗口的种类（ADR-ARCH-264）：语义在这里，句子在资源里。 */
internal enum class ComparisonKindText { DayOverDay, WeekOverWeek, MonthOverMonth, PeriodOverPeriod, None }

internal fun comparisonKindText(comparison: UsageComparison?): ComparisonKindText =
    when (comparison?.window?.kind?.lowercase()) {
        "dayoverday", "day_over_day" -> ComparisonKindText.DayOverDay
        "weekoverweek", "week_over_week" -> ComparisonKindText.WeekOverWeek
        "monthovermonth", "month_over_month" -> ComparisonKindText.MonthOverMonth
        "periodoverperiod", "period_over_period" -> ComparisonKindText.PeriodOverPeriod
        else -> ComparisonKindText.None
    }

internal fun ComparisonKindText.render(res: Resources): String = res.getString(
    when (this) {
        ComparisonKindText.DayOverDay -> R.string.comparison_day_over_day
        ComparisonKindText.WeekOverWeek -> R.string.comparison_week_over_week
        ComparisonKindText.MonthOverMonth -> R.string.comparison_month_over_month
        ComparisonKindText.PeriodOverPeriod -> R.string.comparison_period_over_period
        ComparisonKindText.None -> R.string.comparison_none
    }
)

/**
 * 短时间戳（`MM-dd HH:mm`，按设备时区）。解析不出来时返回 **null**，不返回「未知」——
 * 「未知」是文案，属于资源（ADR-ARCH-281）。需要一句话的地方用下面的 `res` 重载。
 */
internal fun v2ShortDateTime(value: String?): String? = value?.trim()?.takeIf(String::isNotEmpty)?.let { timestamp ->
    runCatching {
        OffsetDateTime.parse(timestamp)
            .atZoneSameInstant(ZoneId.systemDefault())
            .format(DateTimeFormatter.ofPattern("MM-dd HH:mm"))
    }.getOrElse {
        Regex("^(?:\\d{4}-)?(\\d{2}-\\d{2})[T ](\\d{1,2}:\\d{2})")
            .find(timestamp)
            ?.let { match -> "${match.groupValues[1]} ${match.groupValues[2]}" }
            ?: timestamp
    }
}

internal fun v2ShortDateTime(value: String?, res: Resources): String =
    v2ShortDateTime(value) ?: res.getString(R.string.common_unknown)

internal fun v2ResetLabel(value: String?, res: Resources): String =
    value?.let { res.getString(R.string.quota_reset_label, v2ShortDateTime(it, res)) }
        ?: res.getString(R.string.quota_reset_unknown)

internal fun QuotaCapability.render(res: Resources): String = res.getString(
    when (this) {
        QuotaCapability.Stable -> R.string.capability_stable
        QuotaCapability.PlanDependent -> R.string.capability_plan_dependent
        QuotaCapability.Experimental -> R.string.capability_experimental
        QuotaCapability.Manual -> R.string.capability_manual
        QuotaCapability.Unsupported -> R.string.capability_unsupported
    }
)

internal fun QuotaScope.render(res: Resources): String = res.getString(
    when (this) {
        QuotaScope.ConsumerSubscription -> R.string.quota_scope_consumer
        QuotaScope.ApiOrganization -> R.string.quota_scope_api_org
        QuotaScope.ManualBudget -> R.string.quota_scope_manual_budget
    }
)

internal fun QuotaProviderEnvelope.renderSource(res: Resources): String = res.getString(
    when (capability) {
        QuotaCapability.Stable -> R.string.quota_source_stable
        QuotaCapability.Experimental -> R.string.quota_source_experimental
        QuotaCapability.PlanDependent -> R.string.quota_source_plan_dependent
        QuotaCapability.Manual -> R.string.quota_source_configured
        QuotaCapability.Unsupported -> R.string.quota_source_unsupported
    }
)

/**
 * 额度来源的失败原因（ADR-ARCH-253）：先归一成**语义**，再由 [render] 说人话。
 *
 * 以前 `v2QuotaReason` 直接把 `reasonCode` 映射成中文句子，于是「公司额度接口」这种措辞参与了判断
 * （`if (scope == ApiOrganization)`），JVM 测试也只能断言句子。
 */
internal enum class QuotaReasonText {
    LocalAuthorization,
    AdminKey,
    ExperimentalConsent,
    RateLimited,
    UpstreamUnavailableOrg,
    UpstreamUnavailable,
    BalanceUnavailable,
    SecureStorage,
    SourceSchemaUnsupportedOrg,
    SourceSchemaUnsupported,
    ObservationStale,
    ResetElapsed,
    CreditsUnlimited,
    NoWindow,
    Unknown
}

internal fun quotaReasonText(reason: String?, scope: QuotaScope? = null): QuotaReasonText = when (reason) {
    "local_authorization_required", "claude_local_authorization_required" -> QuotaReasonText.LocalAuthorization
    "admin_key_required", "api_key_required" -> QuotaReasonText.AdminKey
    "experimental_consent_required" -> QuotaReasonText.ExperimentalConsent
    "rate_limited" -> QuotaReasonText.RateLimited
    "upstream_unavailable" -> QuotaReasonText.UpstreamUnavailableOrg
    "balance_unavailable" -> QuotaReasonText.BalanceUnavailable
    "secure_storage_unavailable" -> QuotaReasonText.SecureStorage
    "source_temporarily_unavailable" ->
        if (scope == QuotaScope.ApiOrganization) QuotaReasonText.UpstreamUnavailableOrg else QuotaReasonText.UpstreamUnavailable
    "source_schema_unsupported" ->
        if (scope == QuotaScope.ApiOrganization) QuotaReasonText.SourceSchemaUnsupportedOrg else QuotaReasonText.SourceSchemaUnsupported
    "observation_stale" -> QuotaReasonText.ObservationStale
    "reset_elapsed" -> QuotaReasonText.ResetElapsed
    "credits_unlimited" -> QuotaReasonText.CreditsUnlimited
    null -> QuotaReasonText.NoWindow
    else -> QuotaReasonText.Unknown
}

internal fun QuotaReasonText.render(res: Resources): String = res.getString(
    when (this) {
        QuotaReasonText.LocalAuthorization -> R.string.quota_reason_local_authorization
        QuotaReasonText.AdminKey -> R.string.quota_reason_admin_key
        QuotaReasonText.ExperimentalConsent -> R.string.quota_reason_experimental_consent
        QuotaReasonText.RateLimited -> R.string.quota_reason_rate_limited
        QuotaReasonText.UpstreamUnavailableOrg -> R.string.quota_reason_upstream_unavailable_org
        QuotaReasonText.UpstreamUnavailable -> R.string.quota_reason_upstream_unavailable
        QuotaReasonText.BalanceUnavailable -> R.string.quota_reason_balance_unavailable
        QuotaReasonText.SecureStorage -> R.string.quota_reason_secure_storage
        QuotaReasonText.SourceSchemaUnsupportedOrg -> R.string.quota_reason_schema_unsupported_org
        QuotaReasonText.SourceSchemaUnsupported -> R.string.quota_reason_schema_unsupported
        QuotaReasonText.ObservationStale -> R.string.quota_reason_observation_stale
        QuotaReasonText.ResetElapsed -> R.string.quota_reason_reset_elapsed
        QuotaReasonText.CreditsUnlimited -> R.string.quota_reason_credits_unlimited
        QuotaReasonText.NoWindow -> R.string.quota_reason_no_window
        QuotaReasonText.Unknown -> R.string.quota_reason_unknown
    }
)

