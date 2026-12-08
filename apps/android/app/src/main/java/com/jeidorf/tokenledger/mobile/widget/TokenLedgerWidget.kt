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
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.R

/**
 * Ledger Rings Android 桌面小组件家族（T8.8）。实例配置决定内容，尺寸只做诚实降级：
 * 环形额度、单行消耗与组合卡不会再因为 4×2/2×2 断点而被静默替换成另一种组件。
 */
internal class TokenLedgerWidget(
    private val defaultMode: WidgetMode = WidgetMode.BarUsage,
    private val fixedMode: Boolean = false
) : GlanceAppWidget() {
    override val sizeMode: SizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val appWidgetId = runCatching {
            GlanceAppWidgetManager(context).getAppWidgetId(id)
        }.getOrDefault(INVALID_APPWIDGET_ID)
        val config = if (appWidgetId == INVALID_APPWIDGET_ID) {
            WidgetConfig(mode = defaultMode)
        } else {
            WidgetConfigStore.load(context, appWidgetId, defaultMode).let { stored ->
                if (fixedMode) stored.copy(mode = defaultMode) else stored
            }
        }
        val state = WidgetStateRepository(context).load(
            range = config.range.rangeKey,
            includeRouting = config.mode == WidgetMode.QuotaBars && config.showRouting
        )
        provideContent { WidgetBody(state, config) }
    }

    private companion object {
        const val INVALID_APPWIDGET_ID = -1
    }
}

@Composable
internal fun WidgetBody(
    state: WidgetState,
    config: WidgetConfig,
    costMasked: Boolean = com.jeidorf.tokenledger.mobile.PrivacyStore.isCostMaskEnabled(LocalContext.current)
) {
    val colors = rememberWidgetColors(config.theme)
    val size = LocalSize.current
    val fontScale = LocalContext.current.resources.configuration.fontScale
    val fontCompensation = widgetFontCompensation(
        fontScale = fontScale,
        maxRenderedScale = if (WidgetMetrics.isShort(size.height)) 1f else 1.2f
    )
    // `semantics { }` 不是 composable（ADR-ARCH-272）：先取资源与取文本通道。
    val widgetRes = LocalContext.current.resources
    val widgetLook = ResourceTextLookup(widgetRes)
    val visibleSummary = if (state is WidgetState.Ready) {
        val count = state.displayedProviders(config).size
        when (config.mode) {
            WidgetMode.MultiRing -> widgetRingLayout(size.width.value, size.height.value, fontScale, count)
                .let {
                    if (count > 0 && it.visibleCount == 0) {
                        widgetLook.text(R.string.widget_size_too_small_rings)
                    } else if (count > it.visibleCount) {
                        widgetLook.text(R.string.widget_extra_sources, count - it.visibleCount)
                    } else {
                        ""
                    }
                }
            WidgetMode.BarUsage -> widgetComboLayout(size.width.value, size.height.value, fontScale, count)
                .let {
                    if (!it.sufficient) {
                        widgetLook.text(R.string.widget_size_too_small_usage)
                    } else if (count > it.visibleCount) {
                        widgetLook.text(R.string.widget_extra_sources, count - it.visibleCount)
                    } else {
                        ""
                    }
                }
            WidgetMode.QuotaBars -> {
                val rows = widgetQuotaBarRowsFor(state.quota?.rows.orEmpty(), config.providerId)
                widgetQuotaBarsLayout(size.width.value, size.height.value, fontScale, rows, config.showRouting)
                    .let { if (!it.sufficient) widgetLook.text(R.string.widget_size_too_small_bars) else
                        formatHiddenQuotaWindows(it.hiddenCount, widgetLook)
                            ?.let { hidden -> widgetLook.text(R.string.widget_hidden_not_shown, hidden) }
                            ?: "" }
            }
            else -> ""
        }
    } else ""
    // `semantics { }` 不是 composable（ADR-ARCH-272）：先取资源与取文本通道。
    CompositionLocalProvider(
        LocalWidgetColors provides colors,
        LocalWidgetFontCompensation provides fontCompensation
    ) {
        val root = GlanceModifier
            .fillMaxSize()
            .appWidgetBackground()
            .background(colors.background)
            .widgetContainerCorner()
            .clickable(actionStartActivity<MainActivity>())
            .semantics {
                contentDescription = widgetLayoutDescription(state, config, costMasked, widgetLook) + visibleSummary + widgetRes.getString(R.string.widget_a11y_open_app_suffix)
            }

        Box(root, contentAlignment = Alignment.Center) {
            when (state) {
                WidgetState.NeedLogin -> CenterMessage(
                    widgetLook.text(R.string.widget_center_need_login_title),
                    widgetLook.text(R.string.widget_center_need_login_subtitle)
                )
                WidgetState.NoData -> CenterMessage(
                    widgetLook.text(R.string.widget_center_no_data_title),
                    widgetLook.text(R.string.widget_center_no_data_subtitle)
                )
                is WidgetState.Ready -> Box(
                    GlanceModifier.fillMaxSize().padding(
                        horizontal = WidgetMetrics.horizontalPadding(size.width),
                        vertical = WidgetMetrics.verticalPadding(size.height)
                    )
                ) {
                    when (config.mode) {
                        WidgetMode.MultiRing -> MultiRingQuotaCard(
                            state.displayedProviders(config),
                            size,
                            fontScale
                        )
                        WidgetMode.SingleUsage -> SingleUsageCard(state.usage, size, fontScale, costMasked)
                        WidgetMode.MultiBar -> MultiBarQuotaCard(
                            state.displayedProviders(config),
                            size,
                            fontScale
                        )
                        WidgetMode.BarUsage -> BarUsageComboCard(
                            providers = state.displayedProviders(config),
                            usage = state.usage,
                            size = size,
                            fontScale = fontScale,
                            costMasked = costMasked
                        )
                        WidgetMode.QuotaBars -> QuotaBarsCard(
                            state = state,
                            config = config,
                            size = size,
                            fontScale = fontScale,
                            costMasked = costMasked
                        )
                    }
                }
            }
        }
    }
}

private fun WidgetState.Ready.displayedProviders(config: WidgetConfig): List<WidgetQuotaProvider> {
    return if (config.mode == WidgetMode.MultiBar) {
        selectWidgetProviders(quota?.providers.orEmpty(), config.providerId)
    } else widgetLayoutProviders(quota?.providers.orEmpty(), config.providerId)
}

@Composable
internal fun providerCaptionColor(provider: WidgetQuotaProvider): ColorProvider =
    if (provider.status == QuotaProviderStatus.Ok) {
        LocalWidgetColors.current.muted
    } else {
        providerAccentColor(LocalWidgetColors.current, provider)
    }

internal fun providerAccentColor(colors: WidgetColors, provider: WidgetQuotaProvider?): ColorProvider =
    when (provider?.status ?: QuotaProviderStatus.Unsupported) {
        QuotaProviderStatus.Ok -> provider?.primary?.availableFraction?.let { widgetProgressColor(colors, it) }
            ?: colors.faint
        QuotaProviderStatus.Stale, QuotaProviderStatus.AuthRequired -> colors.amber
        QuotaProviderStatus.Error -> colors.danger
        QuotaProviderStatus.Unsupported -> colors.faint
    }

internal fun providerAccentArgb(colors: WidgetColors, provider: WidgetQuotaProvider): Int =
    when (provider.status) {
        QuotaProviderStatus.Ok -> provider.primary?.availableFraction?.let { widgetProgressArgb(colors, it) }
            ?: colors.faintArgb()
        QuotaProviderStatus.Stale, QuotaProviderStatus.AuthRequired -> colors.amberArgb
        QuotaProviderStatus.Error -> colors.dangerArgb
        QuotaProviderStatus.Unsupported -> colors.faintArgb()
    }

internal fun deltaColor(colors: WidgetColors, direction: String): ColorProvider = when (direction) {
    "down" -> colors.green
    "up" -> colors.amber
    else -> colors.muted
}

// 第三份手抄本也去掉：直接从唯一色源派生，Glance 有几处只收 Int。
internal fun WidgetColors.faintArgb(): Int = faintColor.toArgb()
