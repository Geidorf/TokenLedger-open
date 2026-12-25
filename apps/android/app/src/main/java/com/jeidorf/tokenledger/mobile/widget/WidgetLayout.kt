package com.jeidorf.tokenledger.mobile.widget

import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import java.time.ZonedDateTime
import kotlin.math.ceil
import kotlin.math.floor
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup

/** 实际 Launcher 尺寸决定内容预算；旧 MultiBar 保持既有档位。 */
internal data class WidgetRingLayout(val visibleCount: Int, val diameterDp: Float, val compactOverflow: Boolean = false)

internal fun widgetRingLayout(widthDp: Float, heightDp: Float, fontScale: Float, count: Int): WidgetRingLayout {
    if (!widthDp.isFinite() || !heightDp.isFinite() || !fontScale.isFinite() || count <= 0) {
        return WidgetRingLayout(0, 0f)
    }
    val scale = fontScale.coerceAtLeast(1f)
    val contentWidth = (widthDp - 20f).coerceAtLeast(0f)
    val slots = floor(contentWidth / (84f * scale)).toInt().coerceIn(0, 3)
    val visible = minOf(count, slots)
    val footer = if (count > visible) 16f * scale else 0f
    // 环下面三行 11sp：名字约 15dp，带中文的周期与状态各约 16dp。算少了，矮卡上末行会被切掉一截。
    val diameter = minOf(72f, heightDp - 14f - 47f * scale - footer)
    if (visible > 0 && diameter >= maxOf(40f, 30f * scale)) {
        return WidgetRingLayout(visible, diameter)
    }

    // 紧凑卡始终收束为一个来源：标题在上，圆环与周期/状态并排。
    // 内边距由 WidgetMetrics 与 WidgetBody 共用，不再两边各写一份；
    // 不要求宽度原本只有一槽，也不把100dp当断点。
    val innerWidth = WidgetMetrics.innerWidthDp(widthDp)
    val innerHeight = WidgetMetrics.innerHeightDp(heightDp)
    val compactDiameter = 40f * scale
    val bodyHeight = maxOf(compactDiameter, 48f * scale) // 周期最多2行、状态1行
    val fits = innerWidth >= compactDiameter + 6f + 48f * scale &&
        innerHeight >= 16f * scale + 2f + bodyHeight
    return if (fits) WidgetRingLayout(1, compactDiameter, compactOverflow = true)
        else WidgetRingLayout(0, 0f)
}

internal data class WidgetComboLayout(
    val sufficient: Boolean,
    val stackedUsage: Boolean,
    val visibleCount: Int,
    val usageHeightDp: Float,
    val quotaRowHeightDp: Float
)

internal fun widgetComboLayout(widthDp: Float, heightDp: Float, fontScale: Float, count: Int): WidgetComboLayout {
    val scale = fontScale.coerceAtLeast(1f)
    val stacked = widthDp < 280f * scale
    val usageHeight = (if (stacked) 43f else 42f) * scale
    val rowHeight = 37f * scale
    val remaining = heightDp - 14f - usageHeight - 12f
    val slots = floor(remaining / rowHeight).toInt().coerceIn(0, 3)
    val fits = widthDp >= 150f * scale && slots >= 1
    val visible = if (fits) minOf(count, slots) else 0
    // 放几行仍按最低行高算，剩下的高度匀给每一行（每行最多加 8dp）：条才跟着自己那一行，不贴着下一行的名字。
    val spread = if (visible > 0) (remaining / visible).coerceIn(rowHeight, rowHeight + 8f) else rowHeight
    return WidgetComboLayout(fits, stacked, visible, usageHeight, spread)
}

/**
 * 单行文字大约多宽（dp）。小组件由 Launcher 用 RemoteViews 画，拿不到真实字宽，超宽的单行会被直接裁掉、
 * 没有省略号，金额少一位就成了另一个数；所以放不放得下只能事先估。按偏宽取：中日韩与全角 1em，
 * 标点与空格 0.3em，`M` `W` 0.95em，其余大写 0.75em，数字、`≈`、币种符号与小写 0.6em，粗体再加 3%。
 * 系统字号放大多少就乘多少（小组件的 sp 不做补偿）。
 */
internal fun estimateWidgetTextWidthDp(text: String, fontSp: Float, fontScale: Float, bold: Boolean = false): Float {
    if (!fontSp.isFinite() || fontSp <= 0f) return 0f
    val scale = if (fontScale.isFinite()) fontScale.coerceAtLeast(1f) else 1f
    var em = 0f
    var index = 0
    while (index < text.length) {
        val codePoint = text.codePointAt(index)
        index += Character.charCount(codePoint)
        em += when {
            codePoint >= 0x2E80 -> 1f
            codePoint == ' '.code || codePoint == ','.code || codePoint == '.'.code ||
                codePoint == ':'.code || codePoint == '·'.code || codePoint == '*'.code -> 0.3f
            codePoint == 'M'.code || codePoint == 'W'.code -> 0.95f
            codePoint in 'A'.code..'Z'.code -> 0.75f
            else -> 0.6f
        }
    }
    return em * fontSp * scale * (if (bold) 1.03f else 1f)
}

/**
 * 从长到短挑第一个放得下的写法；都放不下时用最短的那个。小组件上的预估费用按这个顺序让位：
 * 「预估费用 ≈¥128,640.34」→ 批准缩写「预估 ≈¥128,640.34」（T10.154 §4.11）→ 只写金额。
 * 金额本身（含 ≈）始终完整，省掉的只是标签。
 */
internal fun widgetFittingText(
    candidates: List<String>,
    fontSp: Float,
    availableWidthDp: Float,
    fontScale: Float,
    bold: Boolean = false
): String = candidates.firstOrNull { estimateWidgetTextWidthDp(it, fontSp, fontScale, bold) <= availableWidthDp }
    ?: candidates.lastOrNull().orEmpty()

/**
 * 环中间那个数多大（sp）：平时 17sp，小环 14sp。「100%」「剩 128K」这类长的，或系统字号放大之后，
 * 按环内圈的宽度收小，不压到环上，最小到放大后的 8dp。环宽是直径的 1/12（[createRingBitmap]），两边再各留 2dp。
 */
internal fun widgetRingValueSp(text: String, diameterDp: Float, fontScale: Float): Int {
    val preferred = if (diameterDp >= 56f) 17 else 14
    val inner = diameterDp * 10f / 12f - 4f
    val width = estimateWidgetTextWidthDp(text, preferred.toFloat(), fontScale, bold = true)
    if (width <= inner) return preferred
    val smallest = ceil(8f / (if (fontScale.isFinite()) fontScale.coerceAtLeast(1f) else 1f)).toInt()
    return floor(preferred * inner / width).toInt().coerceAtLeast(smallest)
}

/** 只留主数字时写什么、用多大字。 */
internal data class WidgetPrimaryLine(val text: String, val fontSp: Float)

/**
 * 只留主 Token 的那一行怎么写：先试「本月 987.6M」，放不下省掉时间范围只写 [fallback]，还放不下就把字号
 * 逐级降到 [WIDGET_PRIMARY_MIN_SP]。数字与单位始终完整；省掉的范围和金额都在整卡读屏里。
 * [fallback] 平时是数字本身；数据已跨期时调用方传「待更新」，旧数不能丢了日期单独出现。
 */
internal fun widgetPrimaryLine(
    inline: String,
    fallback: String,
    baseFontSp: Float,
    availableWidthDp: Float,
    fontScale: Float
): WidgetPrimaryLine {
    fun fits(text: String, sp: Float) = estimateWidgetTextWidthDp(text, sp, fontScale, bold = true) <= availableWidthDp
    if (fits(inline, baseFontSp)) return WidgetPrimaryLine(inline, baseFontSp)
    var sp = baseFontSp
    while (sp > WIDGET_PRIMARY_MIN_SP && !fits(fallback, sp)) sp -= 1f
    return WidgetPrimaryLine(fallback, sp.coerceAtLeast(WIDGET_PRIMARY_MIN_SP))
}

internal const val WIDGET_PRIMARY_MIN_SP = 9f

/** 先保留完整来源集再由尺寸裁决，+N 才能覆盖第四个及之后的来源。 */
internal fun widgetLayoutProviders(providers: List<WidgetQuotaProvider>, providerId: String?): List<WidgetQuotaProvider> =
    providerId?.let { id -> providers.firstOrNull { it.id == id } }?.let(::listOf) ?: providers

internal fun widgetUsageDescription(
    usage: WidgetUsage,
    masked: Boolean,
    look: TextLookup,
    now: ZonedDateTime = widgetNow()
): String =
    look.text(
        R.string.widget_usage_description,
        widgetUsageTokensLabel(usage, look, now),
        formatCompactTokens(usage.effectiveTokens),
        formatWidgetCostOrNull(usage.cost, usage.currency, masked) ?: look.text(R.string.common_unavailable),
        widgetFreshnessText(usage.freshnessAtMillis, look)
    )

internal fun widgetQuotaCaption(provider: WidgetQuotaProvider, look: TextLookup): String = buildList {
    add(
        provider.primary?.label ?: look.text(R.string.ambient_quota_label)
    )
    formatHiddenWindowCount(provider.hiddenWindowCount)?.let(::add)
}.joinToString(" · ")

internal fun widgetQuotaValue(provider: WidgetQuotaProvider, look: TextLookup): String = when (provider.status) {
    QuotaProviderStatus.Ok -> provider.primary?.value?.render(look)
        ?.let { look.text(R.string.widget_available_value, it) }
        ?: look.text(R.string.widget_unavailable)
    QuotaProviderStatus.Stale -> provider.primary?.value?.render(look)
        ?.let { look.text(R.string.widget_stale_value, it) }
        ?: look.text(R.string.ambient_quota_history)
    else -> statusLabel(provider.status, look)
}

internal fun widgetQuotaStatusSymbol(provider: WidgetQuotaProvider): String = when (provider.status) {
    QuotaProviderStatus.Ok -> "●"
    QuotaProviderStatus.Stale -> "◷"
    QuotaProviderStatus.AuthRequired -> "!"
    QuotaProviderStatus.Error -> "×"
    QuotaProviderStatus.Unsupported -> "—"
}

internal fun widgetLayoutDescription(
    state: WidgetState,
    config: WidgetConfig,
    masked: Boolean,
    look: TextLookup,
    nowEpochMs: Long = System.currentTimeMillis()
): String = when (state) {
    WidgetState.NeedLogin -> look.text(R.string.widget_a11y_need_login)
    WidgetState.NoData -> look.text(R.string.widget_a11y_no_data)
    is WidgetState.Ready -> if (config.mode == WidgetMode.QuotaBars) {
        widgetQuotaBarsDescription(state, config, masked, nowEpochMs, look)
    } else buildList {
        if (config.mode != WidgetMode.SingleUsage) {
            val providers = widgetLayoutProviders(state.quota?.providers.orEmpty(), config.providerId)
            if (providers.isEmpty()) add(look.text(R.string.widget_quota_unsynced_short))
            providers.forEach {
                add(
                    look.text(
                        R.string.widget_a11y_provider_clause,
                        providerAccessibilityDescription(it, look),
                        widgetQuotaCaption(it, look)
                    )
                )
            }
        }
        if (config.mode == WidgetMode.SingleUsage || config.mode == WidgetMode.BarUsage) {
            add(
                state.usage?.let { widgetUsageDescription(it, masked, look) }
                    ?: look.text(R.string.widget_usage_unsynced_short)
            )
        }
    }.joinToString(look.text(R.string.widget_a11y_clause_separator))
}

/** 额度条整卡读屏：用量一句、每个窗口一句、路由一句；放不下的窗口另由卡片追加「另有 +N 个窗口」。 */
internal fun widgetQuotaBarsDescription(
    state: WidgetState.Ready,
    config: WidgetConfig,
    masked: Boolean,
    nowEpochMs: Long,
    look: TextLookup
): String = buildList {
    add(
        state.usage?.let { widgetUsageDescription(it, masked, look) }
            ?: look.text(R.string.widget_usage_unsynced_short)
    )
    val all = state.quota?.rows.orEmpty()
    val rows = widgetQuotaBarRowsFor(all, config.providerId)
    when {
        rows.isEmpty() && all.isNotEmpty() -> add(look.text(R.string.widget_pinned_source_missing))
        rows.isEmpty() -> add(look.text(R.string.widget_quota_unsynced_short))
        else -> rows.forEach { add(widgetQuotaBarAccessibility(it, look)) }
    }
    if (config.showRouting) add(widgetRoutingLine(state.routing, nowEpochMs, look).text)
}.joinToString(look.text(R.string.widget_a11y_clause_separator))
