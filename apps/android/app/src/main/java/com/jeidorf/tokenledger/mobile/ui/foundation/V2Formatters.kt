package com.jeidorf.tokenledger.mobile.ui.foundation

import android.content.res.Resources

import android.content.Context
import com.jeidorf.tokenledger.mobile.ESTIMATE_MARK
import com.jeidorf.tokenledger.mobile.CostPrecision
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.PrivacyStore
import com.jeidorf.tokenledger.mobile.QuotaCapability
import com.jeidorf.tokenledger.mobile.QuotaScope
import com.jeidorf.tokenledger.mobile.Summary
import com.jeidorf.tokenledger.mobile.UsageComparison
import com.jeidorf.tokenledger.mobile.formatChangePercent
import com.jeidorf.tokenledger.mobile.formatCostForDisplay
import com.jeidorf.tokenledger.mobile.formatSignedInteger
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.isLegacyBridgeQuotaFailureReason
import com.jeidorf.tokenledger.mobile.formatSharePercentOrNull
import com.jeidorf.tokenledger.mobile.formatCostForDisplayOrNull

/**
 * 美元金额 → 本币种文案（[formatCostForDisplay]）；读不到写「不可得」，明细单条记录用 [CostPrecision.Record]。
 * 汇率默认取用户当前生效的值（[PrivacyStore.getCnyExchangeRate]），不直接读构建常量。
 */
internal fun v2FormatMoney(
    context: Context,
    value: Double?,
    masked: Boolean = PrivacyStore.isCostMaskEnabled(context),
    currency: CurrencyUnit = CurrencyUnit.DEFAULT,
    precision: CostPrecision = CostPrecision.Summary,
    exchangeRate: Double = PrivacyStore.getCnyExchangeRate(context)
): String = formatCostForDisplayOrNull(value, exchangeRate, masked, currency, precision)
    ?: context.getString(R.string.common_unavailable)

/** 坐标刻度上的金额：同一换算，但不带 ≈（桌面坐标刻度同理，T10.154 §4.1）。 */
internal fun v2FormatAxisMoney(
    context: Context,
    value: Double?,
    masked: Boolean,
    currency: CurrencyUnit,
    exchangeRate: Double = PrivacyStore.getCnyExchangeRate(context)
): String = v2FormatMoney(context, value, masked, currency, exchangeRate = exchangeRate).removePrefix(ESTIMATE_MARK)

/** 变化率（[formatChangePercent]）；没有百分比时回退到「基线缺失」（比较语义由 C2 统一，ADR-ARCH-269）。 */
internal fun v2FormatPercent(value: Double?, res: Resources): String =
    value?.let(::formatChangePercent) ?: res.getString(R.string.comparison_baseline_missing)

internal fun v2Share(value: Long, total: Long): String =
    if (total <= 0) "—" else formatSharePercentOrNull(value * 100.0 / total) ?: "—"

/** 指标缺失时统一的占位符（`—` 是符号，不进词表）。 */
internal const val V2_METRIC_UNAVAILABLE = "—"


/** 整数差值：`+348`、`−12`（U+2212）；读不到写「—」。 */
internal fun v2SignedNumber(value: Double?): String =
    value?.takeIf { it.isFinite() }?.let { formatSignedInteger(it.toLong()) } ?: "—"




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
    CodexSignIn,
    ClaudeStatuslineMissing,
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
    "app_server_auth_required" -> QuotaReasonText.CodexSignIn
    "claude_statusline_snapshot_missing" -> QuotaReasonText.ClaudeStatuslineMissing
    "rate_limited" -> QuotaReasonText.RateLimited
    "upstream_unavailable" -> QuotaReasonText.UpstreamUnavailableOrg
    "balance_unavailable" -> QuotaReasonText.BalanceUnavailable
    "secure_storage_unavailable" -> QuotaReasonText.SecureStorage
    "source_temporarily_unavailable" ->
        if (scope == QuotaScope.ApiOrganization) QuotaReasonText.UpstreamUnavailableOrg else QuotaReasonText.UpstreamUnavailable
    "app_server_timeout",
    "app_server_unavailable",
    "claude_statusline_snapshot_invalid",
    "consumer_api_unavailable",
    "permission_denied",
    "provider_cache_unavailable",
    "provider_worker_failed",
    "source_not_found",
    "source_scan_truncated" -> QuotaReasonText.UpstreamUnavailable
    "source_schema_unsupported" ->
        if (scope == QuotaScope.ApiOrganization) QuotaReasonText.SourceSchemaUnsupportedOrg else QuotaReasonText.SourceSchemaUnsupported
    "observation_stale" -> QuotaReasonText.ObservationStale
    "reset_elapsed" -> QuotaReasonText.ResetElapsed
    "credits_unlimited" -> QuotaReasonText.CreditsUnlimited
    null -> QuotaReasonText.NoWindow
    else -> if (isLegacyBridgeQuotaFailureReason(reason)) {
        QuotaReasonText.UpstreamUnavailable
    } else {
        QuotaReasonText.Unknown
    }
}

internal fun QuotaReasonText.render(res: Resources): String = res.getString(
    when (this) {
        QuotaReasonText.LocalAuthorization -> R.string.quota_reason_local_authorization
        QuotaReasonText.AdminKey -> R.string.quota_reason_admin_key
        QuotaReasonText.ExperimentalConsent -> R.string.quota_reason_experimental_consent
        QuotaReasonText.CodexSignIn -> R.string.quota_reason_codex_sign_in
        QuotaReasonText.ClaudeStatuslineMissing -> R.string.quota_reason_claude_statusline_missing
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

