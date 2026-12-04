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

// 挂件里的行：供应商条形、组合配额、配额条、路由页脚。
//
// 从 `TokenLedgerWidget.kt` 拆出。行组件被多张模式卡复用，因此它们的变化面比卡片本身更广。

@Composable
internal fun ProviderBarRow(provider: WidgetQuotaProvider, compact: Boolean = false) {
    val widgetLook = ResourceTextLookup(LocalContext.current.resources)

    val colors = LocalWidgetColors.current
    val window = provider.primary
    val status = provider.status
    val mayShowValue =
        status == QuotaProviderStatus.Ok || status == QuotaProviderStatus.Stale
    val fraction = window?.availableFraction.takeIf { mayShowValue }
    val progressColor = providerAccentArgb(colors, provider)
    val barBitmap = remember(fraction, status, colors.night) {
        createBarBitmap(
            fraction = fraction ?: 0f,
            trackArgb = colors.trackArgb,
            progressArgb = progressColor
        )
    }

    Column(
        modifier = GlanceModifier
            .fillMaxWidth()
            .semantics { contentDescription = providerAccessibilityDescription(provider, widgetLook) }
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            StatusDot(provider, compact)
            Spacer(GlanceModifier.width(if (compact) 4.dp else 5.dp))
            WidgetText(
                provider.compactName,
                colors.text,
                if (compact) 9.sp else 11.sp,
                FontWeight.Bold,
                modifier = GlanceModifier.defaultWeight()
            )
            // 窗口标签常驻。真机截图（2026-07-25）里这一行只有"Codex 100%"，用户无从判断这
            // 100% 说的是周额度还是 5 小时窗口——而当时它说的正是后者。一个不写明窗口的百分比
            // 没有意义，compact 版面也不例外；替换窗口同时显示“替代”文字，不能只靠高亮色。
            if (status == QuotaProviderStatus.Ok && window != null) {
                WidgetText(
                    formatWidgetWindowLabel(window.label, provider.primaryIsRoleSubstitute, widgetLook),
                    if (provider.primaryIsRoleSubstitute) colors.amber else colors.faint,
                    8.sp
                )
                Spacer(GlanceModifier.width(if (compact) 3.dp else 5.dp))
            }
            WidgetText(
                when {
                    status == QuotaProviderStatus.Ok -> window?.value?.render(widgetLook)
                        ?: widgetLook.text(R.string.widget_unavailable)
                    status == QuotaProviderStatus.Stale ->
                        window?.value?.let {
                            widgetLook.text(R.string.widget_value_stale_suffix, it.render(widgetLook))
                        } ?: widgetLook.text(R.string.widget_status_stale)
                    else -> statusLabel(status, widgetLook)
                },
                if (status == QuotaProviderStatus.Ok) colors.text else providerAccentColor(colors, provider),
                if (compact) 9.sp else 11.sp,
                FontWeight.Bold
            )
            formatHiddenWindowCount(provider.hiddenWindowCount)?.let { hiddenLabel ->
                Spacer(GlanceModifier.width(if (compact) 3.dp else 5.dp))
                WidgetText(hiddenLabel, colors.faint, 8.sp, FontWeight.Medium)
            }
        }
        Spacer(GlanceModifier.height(if (compact) 2.dp else 4.dp))
        Image(
            provider = ImageProvider(barBitmap),
            contentDescription = null,
            modifier = GlanceModifier.fillMaxWidth().height(if (compact) 5.dp else 8.dp),
            contentScale = ContentScale.FillBounds
        )
    }
}


@Composable
internal fun ComboQuotaRow(provider: WidgetQuotaProvider, heightDp: Float, hiddenSources: Int) {
    val widgetLook = ResourceTextLookup(LocalContext.current.resources)

    val colors = LocalWidgetColors.current
    val fraction = provider.primary?.availableFraction.takeIf {
        provider.status == QuotaProviderStatus.Ok || provider.status == QuotaProviderStatus.Stale
    }
    val bitmap = remember(fraction, provider.status, colors.night) {
        createBarBitmap(fraction ?: 0f, colors.trackArgb, providerAccentArgb(colors, provider))
    }
    Column(GlanceModifier.fillMaxWidth().height(heightDp.dp)
        .semantics { contentDescription = providerAccessibilityDescription(provider, widgetLook) + "，" + widgetQuotaCaption(provider, widgetLook) }) {
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            WidgetText("${widgetQuotaStatusSymbol(provider)} ${provider.compactName}",
                colors.text, 11.sp, FontWeight.Bold, modifier = GlanceModifier.defaultWeight())
            WidgetText(widgetQuotaValue(provider, widgetLook), providerAccentColor(colors, provider), 11.sp, FontWeight.Bold)
        }
        WidgetText(
            widgetQuotaCaption(provider, widgetLook) +
                (if (hiddenSources > 0) {
                    widgetLook.text(R.string.widget_extra_sources_compact, hiddenSources)
                } else {
                    ""
                }),
            colors.muted,
            11.sp
        )
        Spacer(GlanceModifier.height(2.dp))
        Image(ImageProvider(bitmap), contentDescription = null,
            modifier = GlanceModifier.fillMaxWidth().height(4.dp), contentScale = ContentScale.FillBounds)
    }
}


@Composable
internal fun QuotaBarRow(row: WidgetQuotaBarRow, plan: WidgetQuotaBarsLayout, pinned: Boolean) {
    val widgetLook = ResourceTextLookup(LocalContext.current.resources)

    val colors = LocalWidgetColors.current
    val fraction = row.availableFraction
    val accentArgb = when (row.status) {
        QuotaProviderStatus.Ok -> fraction?.let { widgetProgressArgb(colors, it) } ?: colors.faintArgb()
        QuotaProviderStatus.Stale, QuotaProviderStatus.AuthRequired -> colors.amberArgb
        QuotaProviderStatus.Error -> colors.dangerArgb
        QuotaProviderStatus.Unsupported -> colors.faintArgb()
    }
    val valueColor = when (row.status) {
        QuotaProviderStatus.Ok -> colors.text
        QuotaProviderStatus.Stale, QuotaProviderStatus.AuthRequired -> colors.amber
        QuotaProviderStatus.Error -> colors.danger
        QuotaProviderStatus.Unsupported -> colors.faint
    }
    // 错误、需授权与不支持只画空轨道：不伪造进度，状态由右侧文字说明。
    val bitmap = remember(fraction, row.status, colors.night) {
        createBarBitmap(fraction ?: 0f, colors.trackArgb, accentArgb)
    }
    Column(
        GlanceModifier.fillMaxWidth().height(plan.rowHeightDp.dp)
            .semantics { contentDescription = widgetQuotaBarAccessibility(row, widgetLook) },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            WidgetText(
                widgetQuotaBarTitle(row, pinned, widgetLook),
                if (row.roleSubstitute) colors.amber else colors.text,
                12.sp, FontWeight.Medium, modifier = GlanceModifier.defaultWeight()
            )
            val resetLabel = row.resetAtMillis
                ?.let { formatQuotaBarReset(it - System.currentTimeMillis(), widgetLook) }
            if (plan.showReset && resetLabel != null) {
                WidgetText(resetLabel, colors.muted, 11.sp, align = TextAlign.End)
                Spacer(GlanceModifier.width(8.dp))
            }
            WidgetText(widgetQuotaBarValueText(row, widgetLook), valueColor, 12.sp, FontWeight.Bold, align = TextAlign.End)
        }
        Spacer(GlanceModifier.height(4.dp))
        Image(
            ImageProvider(bitmap), contentDescription = null,
            modifier = GlanceModifier.fillMaxWidth().height(4.dp), contentScale = ContentScale.FillBounds
        )
    }
}


@Composable
internal fun RoutingFooterLine(line: WidgetRoutingLine, fontScale: Float) {
    val colors = LocalWidgetColors.current
    val dot = when (line.tone) {
        WidgetRoutingTone.Ok -> colors.blue
        WidgetRoutingTone.Failed -> colors.danger
        WidgetRoutingTone.Warning -> colors.amber
        WidgetRoutingTone.Neutral -> colors.faint
    }
    Row(
        GlanceModifier.fillMaxWidth().height(WidgetQuotaBarsMetrics.ROUTING_DP.dp * fontScale.coerceAtLeast(1f))
            .semantics { contentDescription = line.text },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(GlanceModifier.size(6.dp).cornerRadius(4.dp).background(dot)) {}
        Spacer(GlanceModifier.width(6.dp))
        WidgetText(line.text, if (line.tone == WidgetRoutingTone.Warning) colors.amber else colors.muted, 10.sp,
            modifier = GlanceModifier.defaultWeight())
    }
}

