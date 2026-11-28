package com.jeidorf.tokenledger.mobile

import java.time.Instant
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import org.json.JSONArray
import org.json.JSONObject

// 额度窗口与状态的本地化标签：把机器的 window id / status 翻成界面上的短标签。
//
// 从 `QuotaSnapshots.kt` 拆出。这一族只做「怎么念」，不判断「该显示哪个窗口」——后者在
// `QuotaDisplayLogic.kt`，解析与校验仍在 `QuotaSnapshots.kt`。
internal val GENERIC_QUOTA_WINDOW_LABELS = setOf(
    "primary", "primary window", "secondary", "secondary window", "tertiary", "tertiary window",
    "5-hour", "5-hour window", "5 hour", "5 hour window",
    "7-day", "7-day window", "7 day", "7 day window", "weekly", "weekly window",
    "credits", "credits balance", "included credits",
    "5 小时窗口", "7 天窗口", "周窗口", "主要窗口", "次要窗口", "附加窗口"
)


/**
 * 「<时长>窗口」这类原始标签是构造出来的，不该逐个列举。
 *
 * 上面那张表漏了「30 天窗口」，于是 30 天那档在额度页显示成
 * **「30 天窗口 · 30 天额度」**——同一件事说两遍，而兄弟行是「5 小时额度」「每周额度」。
 * 补一条进表里只能挡住 30，下一个 90 天、14 天照样漏；这是模式，不是枚举。
 */
internal val DURATION_WINDOW_LABEL = Regex(
    """^\d+\s*(?:分钟|小时|天|周|个?月)窗口$|^\d+\s*[-\s]?(?:minute|hour|day|week|month)s?\s+window$"""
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


internal fun QuotaProviderEnvelope.localizedDisplayName(): String {
    if (scope == QuotaScope.ManualBudget || providerId == "manual-budget") return "手动预算"
    val canonicalName = quotaProviderCanonicalName(providerId) ?: return displayName
    val raw = displayName.trim()
    val normalized = raw.lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")
    val technicalNames = when (canonicalName) {
        "Codex" -> setOf("codex", "codex account usage", "codex local usage")
        "Claude" -> setOf("claude", "claude consumer usage", "claude code")
        else -> setOf("antigravity", "antigravity consumer usage")
    }
    if (normalized in technicalNames) return "$canonicalName 订阅额度"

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
        suffix == null -> raw
        suffix.lowercase(Locale.ROOT) in setOf("account usage", "local usage", "consumer usage") ->
            "$canonicalName 订阅额度"
        else -> "$canonicalName · $suffix"
    }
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


internal fun QuotaWindowSnapshot.localizedWindowLabel(providerName: String? = null): String {
    val kind = stableWindowKind()
    val semanticLabel = when {
        isCreditsWindow() -> "额外用量余额"
        windowMinutes != null -> localizedQuotaDuration(windowMinutes)
        kind == "five-hour" -> "5 小时额度"
        kind == "seven-day" || kind == "weekly" -> "每周额度"
        kind == "primary" -> "主要额度窗口"
        kind == "secondary" -> "次要额度窗口"
        kind == "tertiary" -> "附加额度窗口"
        else -> return windowLabel
    }
    val rawPrefix = windowLabel.substringBeforeLast('·', missingDelimiterValue = "")
        .trim()
        .takeIf(String::isNotEmpty)
    if (rawPrefix != null) {
        val meaningfulPrefix = rawPrefix.meaningfulWindowPrefix(providerName, providerId)
        return meaningfulPrefix?.let { "$it · $semanticLabel" } ?: semanticLabel
    }
    val normalizedRawLabel = windowLabel.trim().lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")
    return if (normalizedRawLabel == semanticLabel.lowercase(Locale.ROOT) || normalizedRawLabel.isGenericQuotaWindowLabel()) {
        semanticLabel
    } else {
        "${windowLabel.trim()} · $semanticLabel"
    }
}


internal fun QuotaWindowSnapshot.localizedCompactWindowLabel(providerName: String? = null): String {
    val kind = stableWindowKind()
    val semanticLabel = when {
        isCreditsWindow() -> "额度余额"
        windowMinutes == 7 * 24 * 60 -> "每周"
        windowMinutes != null -> localizedQuotaDuration(windowMinutes).removeSuffix("额度").trim()
        kind == "five-hour" -> "5 小时"
        kind == "seven-day" || kind == "weekly" -> "每周"
        kind == "primary" -> "主要额度"
        kind == "secondary" -> "次要额度"
        kind == "tertiary" -> "附加额度"
        else -> localizedWindowLabel(providerName).take(20)
    }
    val prefix = windowLabel.substringBeforeLast('·', missingDelimiterValue = "")
        .trim()
        .takeIf(String::isNotEmpty)
        ?.meaningfulWindowPrefix(providerName, providerId)
    return if (prefix != null) {
        "$prefix · $semanticLabel"
    } else {
        semanticLabel
    }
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
        .removeSuffix("订阅额度")
        .removeSuffix("额度")
        .trim()
    val canonical = when (providerId) {
        "openai-codex-local", "codex-app-server" -> "codex"
        "anthropic-claude-consumer", "claude-code" -> "claude"
        "google-antigravity-consumer" -> "antigravity"
        else -> null
    }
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


internal fun localizedQuotaDuration(minutes: Int): String = when {
    minutes == 7 * 24 * 60 -> "每周额度"
    minutes == 24 * 60 -> "每日额度"
    minutes % (24 * 60) == 0 -> "${minutes / (24 * 60)} 天额度"
    minutes % 60 == 0 -> "${minutes / 60} 小时额度"
    else -> "$minutes 分钟额度"
}

