package com.jeidorf.tokenledger.mobile

import java.util.Locale

// 额度窗口与状态的语义解析与本地化标签：先把机器字段（windowId / windowMinutes / status）
// 归一化成结构化语义身份（QuotaProviderLabel / QuotaWindowSemantic），再由渲染层翻成界面短标签。
//
// 从 `QuotaSnapshots.kt` 拆出。这一族只做「语义归类 + 怎么念」，不判断「该显示哪个窗口」——后者在
// `QuotaDisplayLogic.kt`，解析与校验仍在 `QuotaSnapshots.kt`。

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
    "5 小时窗口", "7 天窗口", "周窗口", "主要窗口", "次要窗口", "附加窗口"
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


internal fun QuotaProviderEnvelope.localizedDisplayName(): String = when (val label = resolveDisplayLabel()) {
    QuotaProviderLabel.ManualBudget -> "手动预算"
    is QuotaProviderLabel.CanonicalSubscription -> "${label.canonicalName} 订阅额度"
    is QuotaProviderLabel.CanonicalSuffixed -> "${label.canonicalName} · ${label.suffix}"
    is QuotaProviderLabel.Raw -> label.text
}


internal fun QuotaProviderStatus.localizedLabel(): String = when (this) {
    QuotaProviderStatus.Ok -> "来源已同步"
    QuotaProviderStatus.Stale -> "历史数据"
    QuotaProviderStatus.Unsupported -> "当前不支持"
    QuotaProviderStatus.AuthRequired -> "需要授权"
    QuotaProviderStatus.Error -> "暂时不可用"
}


internal fun QuotaWindowStatus.localizedLabel(): String = when (this) {
    QuotaWindowStatus.Ok -> "数据新鲜"
    QuotaWindowStatus.Stale -> "历史数据"
    QuotaWindowStatus.AuthRequired -> "需要授权"
    QuotaWindowStatus.Error -> "暂时不可用"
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
    val isRedundantRaw = normalizedRawLabel.isGenericQuotaWindowLabel() ||
        normalizedRawLabel == semantic.renderChineseFull().lowercase(Locale.ROOT)
    return ResolvedQuotaWindowLabel(
        prefix = if (isRedundantRaw) null else windowLabel.trim().takeIf(String::isNotEmpty),
        semantic = semantic
    )
}


internal fun QuotaWindowSemantic.renderChineseFull(): String = when (this) {
    QuotaWindowSemantic.Credits -> "额外用量余额"
    QuotaWindowSemantic.Weekly -> "每周额度"
    QuotaWindowSemantic.Daily -> "每日额度"
    is QuotaWindowSemantic.DurationDays -> "$days 天额度"
    is QuotaWindowSemantic.DurationHours -> "$hours 小时额度"
    is QuotaWindowSemantic.DurationMinutes -> "$minutes 分钟额度"
    QuotaWindowSemantic.FiveHour -> "5 小时额度"
    QuotaWindowSemantic.Primary -> "主要额度窗口"
    QuotaWindowSemantic.Secondary -> "次要额度窗口"
    QuotaWindowSemantic.Tertiary -> "附加额度窗口"
    is QuotaWindowSemantic.Raw -> text
}


internal fun QuotaWindowSemantic.renderChineseCompact(): String = when (this) {
    QuotaWindowSemantic.Credits -> "额度余额"
    QuotaWindowSemantic.Weekly -> "每周"
    QuotaWindowSemantic.Daily -> "每日"
    is QuotaWindowSemantic.DurationDays -> "$days 天"
    is QuotaWindowSemantic.DurationHours -> "$hours 小时"
    is QuotaWindowSemantic.DurationMinutes -> "$minutes 分钟"
    QuotaWindowSemantic.FiveHour -> "5 小时"
    QuotaWindowSemantic.Primary -> "主要额度"
    QuotaWindowSemantic.Secondary -> "次要额度"
    QuotaWindowSemantic.Tertiary -> "附加额度"
    is QuotaWindowSemantic.Raw -> text.take(20)
}


internal fun QuotaWindowSnapshot.localizedWindowLabel(providerName: String? = null): String {
    val resolved = resolveWindowLabel(providerName)
    val semanticText = resolved.semantic.renderChineseFull()
    return resolved.prefix?.let { "$it · $semanticText" } ?: semanticText
}


internal fun QuotaWindowSnapshot.localizedCompactWindowLabel(providerName: String? = null): String {
    val semantic = resolveWindowSemantic()
    val semanticText = semantic.renderChineseCompact()
    val prefix = windowLabel.substringBeforeLast('·', missingDelimiterValue = "")
        .trim()
        .takeIf(String::isNotEmpty)
        ?.meaningfulWindowPrefix(providerName, providerId)
    return prefix?.let { "$it · $semanticText" } ?: semanticText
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


internal fun QuotaWindowSnapshot.stableWindowKind(): String = windowId
    .substringAfterLast(':')
    .removePrefix("codexbar-")
    .lowercase(Locale.ROOT)


internal fun localizedQuotaDuration(minutes: Int): String = quotaDurationSemantic(minutes).renderChineseFull()

