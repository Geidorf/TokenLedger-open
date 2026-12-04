package com.jeidorf.tokenledger.mobile.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.compose.ui.graphics.toArgb
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.jeidorf.tokenledger.mobile.MainActivity
import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

// 挂件的五种模式卡：环组 / 单指标 / 多环 / 条形组合 / 纯条形。
//
// 从 `TokenLedgerWidget.kt` 拆出。每张卡只消费 `WidgetBody` 传入的 provider 列表与尺寸，
// 与 Glance 入口、状态装载、色板派生分开后，「改某一种挂件长什么样」只需要打开这一个文件。

/** Glance 里取资源：`LocalContext` 本身是 composable 的，包一层省得到处写。 */
@Composable
private fun widgetString(@StringRes id: Int, vararg args: Any): String =
    LocalContext.current.resources.getString(id, *args)

@Composable
internal fun MultiRingQuotaCard(
    providers: List<WidgetQuotaProvider>,
    size: DpSize,
    fontScale: Float
) {
    val widgetLook = ResourceTextLookup(LocalContext.current.resources)
    if (providers.isEmpty()) {
        CenterMessage(
            widgetString(R.string.widget_quota_unsynced_short),
            widgetString(R.string.widget_open_app_to_sync)
        )
        return
    }
    val plan = widgetRingLayout(size.width.value, size.height.value, fontScale, providers.size)
    if (plan.visibleCount == 0) {
        // 不复用通用长提示的额外padding/15sp标题，避免大字窄宿主产生省略号。
        Column(GlanceModifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
            verticalAlignment = Alignment.CenterVertically) {
            WidgetText(
                widgetString(R.string.widget_need_larger),
                LocalWidgetColors.current.text,
                11.sp,
                align = TextAlign.Center
            )
            WidgetText(
                widgetString(R.string.widget_enlarge),
                LocalWidgetColors.current.muted,
                11.sp,
                align = TextAlign.Center
            )
        }
        return
    }
    val visible = providers.take(plan.visibleCount)
    val hidden = providers.size - visible.size
    if (plan.compactOverflow) {
        val provider = visible.single()
        Column(GlanceModifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
            verticalAlignment = Alignment.CenterVertically) {
            WidgetText(provider.compactName + if (hidden > 0) " · +$hidden" else "",
                LocalWidgetColors.current.text, 11.sp, FontWeight.Bold, align = TextAlign.Center)
            Spacer(GlanceModifier.height(2.dp))
            // 最终布局服从RemoteViews父容器，不把options中的宽度再写成固定子View宽度。
            Row(GlanceModifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally,
                verticalAlignment = Alignment.CenterVertically) {
                QuotaRingGauge(provider, plan.diameterDp.dp)
                Spacer(GlanceModifier.width(6.dp))
                Column() {
                    WidgetText(widgetQuotaCaption(provider, widgetLook), providerCaptionColor(provider), 11.sp, maxLines = 2)
                    WidgetText("${widgetQuotaStatusSymbol(provider)} ${statusLabel(provider.status, widgetLook)}",
                        providerAccentColor(LocalWidgetColors.current, provider), 11.sp)
                }
            }
        }
        return
    }
    Column(GlanceModifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(GlanceModifier.defaultWeight().fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically) {
            visible.forEach { provider ->
                Column(GlanceModifier.defaultWeight(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalAlignment = Alignment.CenterVertically) {
                    QuotaRingGauge(provider, plan.diameterDp.dp)
                    WidgetText(provider.compactName +
                        if (plan.compactOverflow && hidden > 0) " · +$hidden" else "", LocalWidgetColors.current.text,
                        11.sp, FontWeight.Bold, align = TextAlign.Center)
                    WidgetText(widgetQuotaCaption(provider, widgetLook), providerCaptionColor(provider),
                        11.sp, align = TextAlign.Center)
                    WidgetText("${widgetQuotaStatusSymbol(provider)} ${statusLabel(provider.status, widgetLook)}",
                        providerAccentColor(LocalWidgetColors.current, provider), 11.sp,
                        align = TextAlign.Center)
                }
            }
        }
        if (hidden > 0 && !plan.compactOverflow) WidgetText(
            widgetString(R.string.widget_hidden_sources, hidden),
            LocalWidgetColors.current.muted,
            11.sp
        )
    }
}


@Composable
internal fun SingleUsageCard(
    usage: WidgetUsage?,
    size: DpSize,
    fontScale: Float,
    isCostMasked: Boolean
) {
    val widgetLook = ResourceTextLookup(LocalContext.current.resources)
    val colors = LocalWidgetColors.current
    if (usage == null) {
        CenterMessage(
            widgetString(R.string.widget_usage_unsynced_short),
            widgetString(R.string.widget_open_app_to_sync)
        )
        return
    }
    val description = widgetUsageDescription(usage, isCostMasked, widgetLook)
    val modifier = GlanceModifier.fillMaxSize().semantics { contentDescription = description }
    when (widgetUsageLayout(size.width.value, size.height.value, fontScale)) {
        WidgetUsageLayout.PrimaryOnly -> Row(
            modifier = modifier,
            verticalAlignment = Alignment.CenterVertically
        ) {
            WidgetText(
                widgetString(
                    R.string.widget_range_inline,
                    widgetString(usage.range.labelRes),
                    formatCompactTokens(usage.effectiveTokens)
                ),
                colors.text,
                if (WidgetMetrics.isNarrow(size.width)) 15.sp else 17.sp,
                FontWeight.Bold,
                modifier = GlanceModifier.defaultWeight()
            )
        }

        WidgetUsageLayout.Stacked -> Column(
            modifier = modifier,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                modifier = GlanceModifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                WidgetText(
                    widgetString(R.string.widget_range_effective_tokens, widgetString(usage.range.labelRes)),
                    colors.muted,
                    9.sp,
                    modifier = GlanceModifier.defaultWeight()
                )
                WidgetText(
                    formatCompactTokens(usage.effectiveTokens),
                    colors.text,
                    17.sp,
                    FontWeight.Bold,
                    align = TextAlign.End
                )
            }
            Spacer(GlanceModifier.height(2.dp))
            WidgetText(
                widgetString(R.string.widget_cost_label_value, formatCnyOrNull(usage.costCny, isCostMasked) ?: widgetString(R.string.common_unavailable)),
                colors.text, 10.sp, FontWeight.Bold,
                modifier = GlanceModifier.fillMaxWidth()
            )
            WidgetText(widgetString(R.string.widget_updated_at, widgetFreshnessText(usage.freshnessAtMillis, widgetLook)), colors.muted, 8.sp,
                align = TextAlign.End, modifier = GlanceModifier.fillMaxWidth())
        }

        WidgetUsageLayout.Split -> Row(
            modifier = modifier,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = GlanceModifier.defaultWeight()) {
                WidgetText(widgetString(R.string.widget_range_effective_tokens, widgetString(usage.range.labelRes)), colors.muted, 9.sp)
                WidgetText(
                    formatCompactTokens(usage.effectiveTokens),
                    colors.text,
                    if (WidgetMetrics.isNarrow(size.width)) 17.sp else 21.sp,
                    FontWeight.Bold
                )
            }
            Spacer(GlanceModifier.width(10.dp))
            Column(modifier = GlanceModifier.defaultWeight(), horizontalAlignment = Alignment.End) {
                WidgetText(widgetString(R.string.widget_cost_label), colors.muted, 8.sp, align = TextAlign.End)
                WidgetText(formatCnyOrNull(usage.costCny, isCostMasked) ?: widgetString(R.string.common_unavailable), colors.text, 11.sp, FontWeight.Bold)
                if (size.width >= 210.dp) {
                    WidgetText(widgetString(R.string.widget_updated_at, widgetFreshnessText(usage.freshnessAtMillis, widgetLook)), colors.faint, 8.sp, align = TextAlign.End)
                }
            }
        }
    }
}


@Composable
internal fun MultiBarQuotaCard(
    providers: List<WidgetQuotaProvider>,
    size: DpSize,
    fontScale: Float
) {
    val cardLook = ResourceTextLookup(LocalContext.current.resources)
    if (providers.isEmpty()) {
        CenterMessage(
            widgetString(R.string.widget_quota_unsynced_short),
            widgetString(R.string.widget_open_app_to_sync)
        )
        return
    }
    val compact = WidgetMetrics.isShort(size.height) || fontScale >= 1.4f
    val visibleProviders = providers.take(
        visibleWidgetProviderCount(
            providerCount = providers.size,
            widthDp = size.width.value,
            heightDp = if (fontScale < 1.4f) 100f else size.height.value,
            fontScale = fontScale
        )
    )
    Column(
        modifier = GlanceModifier.fillMaxSize(),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (!compact) {
            WidgetHeaderRow()
        }
        visibleProviders.forEachIndexed { index, provider ->
            if (index > 0) {
                Spacer(GlanceModifier.height(if (compact) 2.dp else 6.dp))
            }
            ProviderBarRow(provider, compact)
        }
        val hiddenCount = providers.size - visibleProviders.size
        if (hiddenCount > 0) {
            Spacer(GlanceModifier.height(2.dp))
            WidgetText(widgetString(R.string.widget_hidden_sources, hiddenCount), LocalWidgetColors.current.muted, 8.sp)
        }
        providers.firstOrNull { it.status == QuotaProviderStatus.Stale }?.let { stale ->
            Spacer(GlanceModifier.height(2.dp))
            WidgetText(
                widgetString(R.string.widget_updated_at, widgetFreshnessText(stale.freshnessAtMillis, cardLook)),
                LocalWidgetColors.current.amber,
                8.sp
            )
        }
    }
}


@Composable
internal fun BarUsageComboCard(
    providers: List<WidgetQuotaProvider>,
    usage: WidgetUsage?,
    size: DpSize,
    fontScale: Float,
    costMasked: Boolean
) {
    val colors = LocalWidgetColors.current
    val plan = widgetComboLayout(size.width.value, size.height.value, fontScale, providers.size)
    if (!plan.sufficient) {
        CenterMessage(
            widgetString(R.string.widget_need_larger),
            widgetString(R.string.widget_enlarge_for_combo)
        )
        return
    }
    Column(GlanceModifier.fillMaxSize()) {
        Column(GlanceModifier.fillMaxWidth().height(plan.usageHeightDp.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (usage == null) {
                WidgetText(widgetString(R.string.widget_dash_usage_unsynced), colors.text, 12.sp, FontWeight.Bold)
            } else if (plan.stackedUsage) {
                Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    WidgetText(widgetString(R.string.widget_range_effective_tokens, widgetString(usage.range.labelRes)), colors.muted, 9.sp,
                        modifier = GlanceModifier.defaultWeight())
                    WidgetText(formatCompactTokens(usage.effectiveTokens),
                        colors.text, 17.sp, FontWeight.Bold, align = TextAlign.End)
                }
                WidgetText(widgetString(R.string.widget_cost_prefix, formatCnyOrNull(usage.costCny, costMasked) ?: widgetString(R.string.common_unavailable)), colors.muted, 12.sp)
            } else {
                Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(GlanceModifier.defaultWeight()) {
                        WidgetText(widgetString(R.string.widget_range_effective_tokens, widgetString(usage.range.labelRes)), colors.muted, 11.sp)
                        WidgetText(formatCompactTokens(usage.effectiveTokens), colors.text, 22.sp, FontWeight.Bold)
                    }
                    Spacer(GlanceModifier.width(12.dp))
                    Column(GlanceModifier.defaultWeight(), horizontalAlignment = Alignment.End) {
                        WidgetText(widgetString(R.string.widget_cost_label), colors.muted, 11.sp, align = TextAlign.End)
                        WidgetText(formatCnyOrNull(usage.costCny, costMasked) ?: widgetString(R.string.common_unavailable), colors.text, 15.sp, FontWeight.Bold,
                            align = TextAlign.End)
                    }
                }
            }
        }
        Spacer(GlanceModifier.height(4.dp))
        Box(GlanceModifier.fillMaxWidth().height(1.dp).background(colors.divider)) {}
        Spacer(GlanceModifier.height(6.dp))
        if (providers.isEmpty()) {
            WidgetText(widgetString(R.string.widget_dash_quota_unsynced), colors.text, 12.sp, FontWeight.Bold)
        } else {
            val hidden = providers.size - plan.visibleCount
            providers.take(plan.visibleCount).forEachIndexed { index, provider ->
                ComboQuotaRow(provider, plan.quotaRowHeightDp,
                    hiddenSources = if (index == plan.visibleCount - 1) hidden else 0)
            }
        }
    }
}


/**
 * 额度条（[WidgetMode.QuotaBars]）：卡头左边写「订阅额度」（钉住来源时写来源名），右边写当前范围的
 * 有效 Token 与预估费用；下面一个额度窗口一行，「来源 · 窗口」在左，重置倒计时与可用百分比在右，
 * 一条细进度条按可用长度画。开了路由行时，底部再写最近一条网关调用。
 */
@Composable
internal fun QuotaBarsCard(
    state: WidgetState.Ready,
    config: WidgetConfig,
    size: DpSize,
    fontScale: Float,
    costMasked: Boolean
) {
    val colors = LocalWidgetColors.current
    val widgetLook = ResourceTextLookup(LocalContext.current.resources)
    val allRows = state.quota?.rows.orEmpty()
    val rows = widgetQuotaBarRowsFor(allRows, config.providerId)
    val pinned = config.providerId != null
    val plan = widgetQuotaBarsLayout(size.width.value, size.height.value, fontScale, rows, config.showRouting)
    if (!plan.sufficient) {
        CenterMessage(
            widgetString(R.string.widget_need_larger),
            widgetString(R.string.widget_enlarge_for_bars)
        )
        return
    }
    val usage = state.usage
    Column(GlanceModifier.fillMaxSize()) {
        Row(
            GlanceModifier.fillMaxWidth().height(WidgetQuotaBarsMetrics.HEADER_DP.dp * fontScale.coerceAtLeast(1f)),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // 紧凑名由 `QuotaProviderLabel` 派生（ADR-ARCH-249）；旧状态里没有该字段时退回完整名。
            val title = rows.firstOrNull()?.compactProviderName?.takeIf { pinned } ?: widgetString(R.string.widget_subscription_quota)
            WidgetText(
                formatHiddenQuotaWindows(plan.hiddenCount, widgetLook)?.let { "$title · $it" } ?: title,
                colors.muted, 11.sp, FontWeight.Medium, modifier = GlanceModifier.defaultWeight()
            )
            if (plan.showUsage) {
                WidgetText(
                    usage?.let {
                    widgetString(
                        R.string.widget_range_usage_line,
                        widgetString(it.range.labelRes),
                        formatCompactTokens(it.effectiveTokens),
                        formatCnyOrNull(it.costCny, costMasked) ?: widgetString(R.string.common_unavailable)
                    )
                } ?: widgetString(R.string.widget_usage_unsynced_short),
                    colors.text, 11.sp, FontWeight.Bold, align = TextAlign.End
                )
            }
        }
        when {
            rows.isEmpty() && allRows.isNotEmpty() ->
                WidgetText(widgetString(R.string.widget_source_unavailable), colors.amber, 11.sp, maxLines = 2)
            rows.isEmpty() -> WidgetText(
                    widgetString(R.string.widget_quota_unsynced_line),
                    colors.text,
                    11.sp,
                    FontWeight.Bold,
                    maxLines = 2
                )
            else -> plan.visible.forEach { row -> QuotaBarRow(row, plan, pinned) }
        }
        if (plan.showRouting) {
            Spacer(GlanceModifier.defaultWeight())
            RoutingFooterLine(
                widgetRoutingLine(state.routing, System.currentTimeMillis(), widgetLook),
                fontScale
            )
        }
    }
}

