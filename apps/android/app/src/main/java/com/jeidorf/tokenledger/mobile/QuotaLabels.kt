package com.jeidorf.tokenledger.mobile

import android.content.res.Resources
import java.util.Locale

// 额度窗口与状态的语义解析与本地化标签：先把机器字段（windowId / windowMinutes / status）
// 归一化成结构化语义身份（QuotaProviderLabel / QuotaWindowSemantic），再由渲染层翻成界面短标签。
//
// 从 `QuotaSnapshots.kt` 拆出。这一族只做「语义归类 + 怎么念」，不判断「该显示哪个窗口」——后者在
// `QuotaDisplayLogic.kt`，解析与校验仍在 `QuotaSnapshots.kt`。
//
// 渲染一律走 `values/` + `values-en/` 资源（ADR-ARCH-235）：结构化语义 → `Resources`。
// 本文件仍然保留的中文只出现在**上游标签匹配表**里（`GENERIC_QUOTA_WINDOW_LABELS`），
// 那是「识别器要认出的数据」，翻掉就再也认不出来了。

internal sealed interface QuotaProviderLabel {
    data object ManualBudget : QuotaProviderLabel
    data class CanonicalSubscription(val canonicalName: String) : QuotaProviderLabel
    data class CanonicalSuffixed(val canonicalName: String, val suffix: String) : QuotaProviderLabel
    data class Raw(val text: String) : QuotaProviderLabel
}

internal sealed interface QuotaWindowSemantic {
    data object Credits : QuotaWindowSemantic
    data object Weekly : QuotaWindowSemantic
    data object Daily : QuotaWindowSemantic
    data class DurationDays(val days: Int) : QuotaWindowSemantic
    data class DurationHours(val hours: Int) : QuotaWindowSemantic
    data class DurationMinutes(val minutes: Int) : QuotaWindowSemantic
    data object FiveHour : QuotaWindowSemantic
    data object Primary : QuotaWindowSemantic
    data object Secondary : QuotaWindowSemantic
    data object Tertiary : QuotaWindowSemantic
    data class Raw(val text: String) : QuotaWindowSemantic
}

internal data class ResolvedQuotaWindowLabel(
    val prefix: String?,
    val semantic: QuotaWindowSemantic
)

internal val GENERIC_QUOTA_WINDOW_LABELS = setOf(
    "primary", "primary window", "primary quota window",
    "secondary", "secondary window", "secondary quota window",
    "tertiary", "tertiary window", "tertiary quota window", "additional quota window",
    "5-hour", "5-hour window", "5-hour quota", "5 hour", "5 hour window", "5 hour quota",
    "7-day", "7-day window", "7-day quota", "7 day", "7 day window", "7 day quota",
    "weekly", "weekly window", "weekly quota", "daily", "daily window", "daily quota",
    "credits", "credits balance", "included credits", "extra usage balance", "quota balance",
    "5 小时窗口", "7 天窗口", "周窗口", "主要窗口", "次要窗口", "附加窗口",
    // 以下这些是**我们自己的全量标签**曾经渲染出来的样子。上游有时直接把它当 `windowLabel`
    // 送回来，此时它不含任何新信息，前缀去重必须认得出——这是数据，不是文案（ADR-ARCH-235）。
    "额外用量余额", "契约余额", "每周额度", "每日额度", "5 小时额度",
    "主要额度窗口", "次要额度窗口", "附加额度窗口"
)


/**
 * 「<时长>窗口 / <时长>额度」这类原始标签是构造出来的，不该逐个列举。
 *
 * 上面那张表漏了「30 天窗口」，于是 30 天那档在额度页显示成
 * **「30 天窗口 · 30 天额度」**——同一件事说两遍，而兄弟行是「5 小时额度」「每周额度」。
 * 补一条进表里只能挡住 30，下一个 90 天、14 天照样漏；这是模式，不是枚举。
 */
internal val DURATION_WINDOW_LABEL = Regex(
    """^\d+\s*(?:分钟|小时|天|周|个?月)(?:窗口|额度)$|^\d+\s*[-\s]?(?:minute|hour|day|week|month)s?\s+(?:window|quota)$"""
)


internal fun String.isGenericQuotaWindowLabel(): Boolean =
    this in GENERIC_QUOTA_WINDOW_LABELS || DURATION_WINDOW_LABEL.matches(this)


/** 已知来源 ID 的规范名（同一工具的不同采集方式归到一个名字）；未知 ID 返回 null。 */
internal fun quotaProviderCanonicalName(providerId: String): String? = when (providerId) {
    "openai-codex-local", "codex-app-server" -> "Codex"
    "anthropic-claude-consumer", "claude-code" -> "Claude"
    "google-antigravity-consumer" -> "Antigravity"
    else -> null
}


/**
 * 把来源名称归一化为结构化语义（ADR-ARCH-233）：上游文本解析与界面语言解耦，
 * 后续 Compose / Context 只需按四个分支映射 `values` / `values-en` 资源文件。
 */
internal fun QuotaProviderEnvelope.resolveDisplayLabel(): QuotaProviderLabel {
    if (scope == QuotaScope.ManualBudget || providerId == "manual-budget") {
        return QuotaProviderLabel.ManualBudget
    }
    val canonicalName = quotaProviderCanonicalName(providerId)
        ?: return QuotaProviderLabel.Raw(displayName)
    val raw = displayName.trim()
    val normalized = raw.lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")
    val technicalNames = when (canonicalName) {
        "Codex" -> setOf("codex", "codex account usage", "codex local usage")
        "Claude" -> setOf("claude", "claude consumer usage", "claude code")
        else -> setOf("antigravity", "antigravity consumer usage")
    }
    if (normalized in technicalNames) {
        return QuotaProviderLabel.CanonicalSubscription(canonicalName)
    }

    // 只移除确实等于当前 Provider 的技术前缀。其后的团队、账号或套餐名是用户用来
    // 区分多个授权来源的有效信息，不能像旧实现那样一律覆盖成通用产品名。
    val afterCanonicalName = raw
        .takeIf { it.startsWith(canonicalName, ignoreCase = true) }
        ?.drop(canonicalName.length)
    val suffix = afterCanonicalName
        ?.takeIf { remainder ->
            remainder.isEmpty() ||
                remainder.first().isWhitespace() ||
                remainder.first() in setOf('·', ':', '-', '—')
        }
        ?.trimStart(' ', '·', ':', '-', '—')
        ?.takeIf(String::isNotBlank)
    return when {
        suffix == null -> QuotaProviderLabel.Raw(raw)
        suffix.lowercase(Locale.ROOT) in setOf("account usage", "local usage", "consumer usage") ->
            QuotaProviderLabel.CanonicalSubscription(canonicalName)
        else -> QuotaProviderLabel.CanonicalSuffixed(canonicalName, suffix)
    }
}


internal fun QuotaProviderLabel.renderName(res: Resources): String = when (this) {
    QuotaProviderLabel.ManualBudget -> res.getString(R.string.quota_provider_manual_budget)
    is QuotaProviderLabel.CanonicalSubscription ->
        res.getString(R.string.quota_provider_subscription, canonicalName)
    is QuotaProviderLabel.CanonicalSuffixed ->
        res.getString(R.string.quota_provider_suffixed, canonicalName, suffix)
    is QuotaProviderLabel.Raw -> text
}


internal fun QuotaProviderEnvelope.renderDisplayName(res: Resources): String = resolveDisplayLabel().renderName(res)

/**
 * 紧凑名（ADR-ARCH-249）：额度条 / 环形 / 组合卡那份窄宽度只放得下「Codex」，放不下
 * 「Codex subscription quota」。以前是靠 `name.replace(" 订阅额度", "")` 从**渲染好的文本**里削后缀，
 * 英文界面下那串后缀是 " subscription quota"，削不掉，于是 240dp 的额度条只剩 93dp 标题位时
 * 会直接把额度周期挤掉。这里改成从语义标签派生：翻译怎么变都不会再把紧凑名撑爆。
 */
internal fun QuotaProviderLabel.compactName(manualBudgetLabel: String): String = when (this) {
    QuotaProviderLabel.ManualBudget -> manualBudgetLabel
    is QuotaProviderLabel.CanonicalSubscription -> canonicalName
    is QuotaProviderLabel.CanonicalSuffixed -> "$canonicalName · $suffix"
    is QuotaProviderLabel.Raw -> text
}

internal fun QuotaProviderEnvelope.renderCompactName(res: Resources): String =
    resolveDisplayLabel().compactName(res.getString(R.string.quota_provider_manual_budget))


internal fun QuotaProviderStatus.renderLabel(res: Resources): String = when (this) {
    QuotaProviderStatus.Ok -> res.getString(R.string.quota_provider_status_ok)
    QuotaProviderStatus.Stale -> res.getString(R.string.quota_provider_status_stale)
    QuotaProviderStatus.Unsupported -> res.getString(R.string.quota_provider_status_unsupported)
    QuotaProviderStatus.AuthRequired -> res.getString(R.string.quota_provider_status_auth_required)
    QuotaProviderStatus.Error -> res.getString(R.string.quota_provider_status_error)
}


internal fun QuotaWindowStatus.renderLabel(res: Resources): String = when (this) {
    QuotaWindowStatus.Ok -> res.getString(R.string.quota_window_status_ok)
    QuotaWindowStatus.Stale -> res.getString(R.string.quota_window_status_stale)
    QuotaWindowStatus.AuthRequired -> res.getString(R.string.quota_window_status_auth_required)
    QuotaWindowStatus.Error -> res.getString(R.string.quota_window_status_error)
}


internal fun quotaDurationSemantic(minutes: Int): QuotaWindowSemantic = when {
    minutes == 7 * 24 * 60 -> QuotaWindowSemantic.Weekly
    minutes == 24 * 60 -> QuotaWindowSemantic.Daily
    minutes % (24 * 60) == 0 -> QuotaWindowSemantic.DurationDays(minutes / (24 * 60))
    minutes % 60 == 0 -> QuotaWindowSemantic.DurationHours(minutes / 60)
    else -> QuotaWindowSemantic.DurationMinutes(minutes)
}


internal fun QuotaWindowSnapshot.resolveWindowSemantic(): QuotaWindowSemantic {
    val kind = stableWindowKind()
    return when {
        isCreditsWindow() -> QuotaWindowSemantic.Credits
        windowMinutes != null -> quotaDurationSemantic(windowMinutes)
        kind == "five-hour" -> QuotaWindowSemantic.FiveHour
        kind == "seven-day" || kind == "weekly" -> QuotaWindowSemantic.Weekly
        kind == "primary" -> QuotaWindowSemantic.Primary
        kind == "secondary" -> QuotaWindowSemantic.Secondary
        kind == "tertiary" -> QuotaWindowSemantic.Tertiary
        else -> QuotaWindowSemantic.Raw(windowLabel)
    }
}


/**
 * 解析窗口标签为「可选有意义前缀 + 结构化语义身份」（ADR-ARCH-233）。
 * 前缀去重与通用标签识别均不依赖当前界面渲染出的中文结果，后续切英文资源时行为不变。
 */
internal fun QuotaWindowSnapshot.resolveWindowLabel(providerName: String? = null): ResolvedQuotaWindowLabel {
    val semantic = resolveWindowSemantic()
    if (semantic is QuotaWindowSemantic.Raw) {
        return ResolvedQuotaWindowLabel(prefix = null, semantic = semantic)
    }
    val rawPrefix = windowLabel.substringBeforeLast('·', missingDelimiterValue = "")
        .trim()
        .takeIf(String::isNotEmpty)
    if (rawPrefix != null) {
        val meaningfulPrefix = rawPrefix.meaningfulWindowPrefix(providerName, providerId)
        return ResolvedQuotaWindowLabel(prefix = meaningfulPrefix, semantic = semantic)
    }
    val normalizedRawLabel = windowLabel.trim().lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")
    // 只和**语言无关的上游形状表**比对，不再和「当前语言的渲染结果」比对：
    // 后者让去重结果跟着界面语言变（英文界面下「每周额度 · Weekly quota」会说两遍）。
    val isRedundantRaw = normalizedRawLabel.isGenericQuotaWindowLabel()
    return ResolvedQuotaWindowLabel(
        prefix = if (isRedundantRaw) null else windowLabel.trim().takeIf(String::isNotEmpty),
        semantic = semantic
    )
}


internal fun QuotaWindowSemantic.renderFull(res: Resources): String = when (this) {
    QuotaWindowSemantic.Credits -> res.getString(R.string.quota_window_credits_full)
    QuotaWindowSemantic.Weekly -> res.getString(R.string.quota_window_weekly_full)
    QuotaWindowSemantic.Daily -> res.getString(R.string.quota_window_daily_full)
    is QuotaWindowSemantic.DurationDays -> res.getString(R.string.quota_window_days_full, days)
    is QuotaWindowSemantic.DurationHours -> res.getString(R.string.quota_window_hours_full, hours)
    is QuotaWindowSemantic.DurationMinutes -> res.getString(R.string.quota_window_minutes_full, minutes)
    QuotaWindowSemantic.FiveHour -> res.getString(R.string.quota_window_five_hour_full)
    QuotaWindowSemantic.Primary -> res.getString(R.string.quota_window_primary_full)
    QuotaWindowSemantic.Secondary -> res.getString(R.string.quota_window_secondary_full)
    QuotaWindowSemantic.Tertiary -> res.getString(R.string.quota_window_tertiary_full)
    // 未知窗口标签是上游原文（数据），没有可翻译的语义；长标签在紧凑位按字符截断。
    is QuotaWindowSemantic.Raw -> text
}


internal fun QuotaWindowSemantic.renderCompact(res: Resources): String = when (this) {
    QuotaWindowSemantic.Credits -> res.getString(R.string.quota_window_credits_compact)
    QuotaWindowSemantic.Weekly -> res.getString(R.string.quota_window_weekly_compact)
    QuotaWindowSemantic.Daily -> res.getString(R.string.quota_window_daily_compact)
    is QuotaWindowSemantic.DurationDays -> res.getString(R.string.quota_window_days_compact, days)
    is QuotaWindowSemantic.DurationHours -> res.getString(R.string.quota_window_hours_compact, hours)
    is QuotaWindowSemantic.DurationMinutes -> res.getString(R.string.quota_window_minutes_compact, minutes)
    QuotaWindowSemantic.FiveHour -> res.getString(R.string.quota_window_five_hour_compact)
    QuotaWindowSemantic.Primary -> res.getString(R.string.quota_window_primary_compact)
    QuotaWindowSemantic.Secondary -> res.getString(R.string.quota_window_secondary_compact)
    QuotaWindowSemantic.Tertiary -> res.getString(R.string.quota_window_tertiary_compact)
    is QuotaWindowSemantic.Raw -> text.take(20)
}


internal fun ResolvedQuotaWindowLabel.renderFull(res: Resources): String {
    val semanticText = semantic.renderFull(res)
    return prefix?.let { res.getString(R.string.quota_provider_prefixed_window, it, semanticText) } ?: semanticText
}


internal fun QuotaWindowSnapshot.renderWindowLabel(res: Resources, providerName: String? = null): String =
    resolveWindowLabel(providerName).renderFull(res)


internal fun QuotaWindowSnapshot.renderCompactWindowLabel(res: Resources, providerName: String? = null): String {
    val semanticText = resolveWindowSemantic().renderCompact(res)
    val prefix = windowLabel.substringBeforeLast('·', missingDelimiterValue = "")
        .trim()
        .takeIf(String::isNotEmpty)
        ?.meaningfulWindowPrefix(providerName, providerId)
    return prefix?.let { res.getString(R.string.quota_provider_prefixed_window, it, semanticText) } ?: semanticText
}


internal fun String.meaningfulWindowPrefix(providerName: String?, providerId: String): String? {
    val parts = split('·').map(String::trim).filter(String::isNotEmpty).toMutableList()
    if (parts.firstOrNull()?.isCurrentProviderPrefix(providerName, providerId) == true) {
        parts.removeAt(0)
    }
    val candidate = parts.joinToString(" · ").trim()
    if (candidate.isEmpty()) return null
    val normalized = candidate.lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")
    return candidate.takeUnless { normalized.isGenericQuotaWindowLabel() }
}


internal fun String.isCurrentProviderPrefix(providerName: String?, providerId: String): Boolean {
    fun normalized(value: String): String = value
        .trim()
        .lowercase(Locale.ROOT)
        .removeSuffix("subscription quota")
        .removeSuffix("quota")
        .removeSuffix("订阅额度")
        .removeSuffix("额度")
        .trim()
    val canonical = quotaProviderCanonicalName(providerId)?.lowercase(Locale.ROOT)
    val currentNames = buildSet {
        canonical?.let(::add)
        providerName?.let { add(normalized(it).substringBefore('·').trim()) }
    }
    return normalized(this) in currentNames
}


internal fun QuotaWindowSnapshot.isCreditsWindow(): Boolean {
    val kind = stableWindowKind()
    return unit == QuotaUnit.Credits || reasonCode == "credits_unlimited" || kind.contains("credits")
}


/** 历史第三方标准化桥接的 wire 标识前缀（见 quota-provider-v1 §4，保持兼容）。 */
internal const val LEGACY_BRIDGE_WIRE_PREFIX = "codexbar"

/** 历史第三方标准化桥接的桌面端本机失败原因码，安卓统一呈现为「额度来源暂不可用」。 */
internal fun isLegacyBridgeQuotaFailureReason(reason: String?): Boolean =
    reason == "claude_${LEGACY_BRIDGE_WIRE_PREFIX}_unavailable" ||
        reason == "claude_${LEGACY_BRIDGE_WIRE_PREFIX}_timeout" ||
        reason == "claude_${LEGACY_BRIDGE_WIRE_PREFIX}_response_invalid"


internal fun QuotaWindowSnapshot.stableWindowKind(): String = windowId
    .substringAfterLast(':')
    .removePrefix("${LEGACY_BRIDGE_WIRE_PREFIX}-")
    .lowercase(Locale.ROOT)


internal fun renderQuotaDuration(minutes: Int, res: Resources): String = quotaDurationSemantic(minutes).renderFull(res)

