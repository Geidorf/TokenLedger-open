package com.jeidorf.tokenledger.mobile.widget

import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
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
    val diameter = minOf(72f, heightDp - 14f - 44f * scale - footer)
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
    return WidgetComboLayout(fits, stacked, if (fits) minOf(count, slots) else 0, usageHeight, rowHeight)
}

/** 先保留完整来源集再由尺寸裁决，+N 才能覆盖第四个及之后的来源。 */
internal fun widgetLayoutProviders(providers: List<WidgetQuotaProvider>, providerId: String?): List<WidgetQuotaProvider> =
    providerId?.let { id -> providers.firstOrNull { it.id == id } }?.let(::listOf) ?: providers

internal fun widgetUsageDescription(usage: WidgetUsage, masked: Boolean, look: TextLookup): String =
    look.text(
        R.string.widget_usage_description,
        look.text(usage.range.labelRes),
        formatCompactTokens(usage.effectiveTokens),
        formatWidgetCostOrNull(usage.cost, usage.currency, masked) ?: look.text(R.string.common_unavailable),
        widgetFreshnessText(usage.freshnessAtMillis, look)
    )

internal fun widgetQuotaCaption(provider: WidgetQuotaProvider, look: TextLookup): String = buildList {
    add(
        formatWidgetWindowLabel(
            provider.primary?.label ?: look.text(R.string.ambient_quota_label),
            provider.primaryIsRoleSubstitute,
            look
        )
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
        else -> rows.sortedWith(compareBy({ it.groupOrder }, { it.rank })).forEach { add(widgetQuotaBarAccessibility(it, look)) }
    }
    if (config.showRouting) add(widgetRoutingLine(state.routing, nowEpochMs, look).text)
}.joinToString("；")
