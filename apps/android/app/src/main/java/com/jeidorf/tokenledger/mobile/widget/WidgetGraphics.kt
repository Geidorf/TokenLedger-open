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
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

// 挂件的位图图形：环形仪表与条形位图。
//
// 从 `TokenLedgerWidget.kt` 拆出。它们是唯一直接使用 `android.graphics` 的地方（Canvas/Paint/Bitmap），
// 与 Glance 的组合式 UI 是两种渲染方式，混在一起时最容易误改。
//
// 注意：本文件不得出现任何色值字面量——色值只在 `ui/foundation/LedgerTokens.kt`（另有海报与
// 画布原语两处豁免），由 `WidgetColors` 派生后传进来。

@Composable
internal fun QuotaRingGauge(provider: WidgetQuotaProvider?, diameter: Dp) {
    val colors = LocalWidgetColors.current
    val window = provider?.primary
    val fraction = window?.availableFraction
    val status = provider?.status ?: QuotaProviderStatus.Unsupported
    val ringColor = when (status) {
        QuotaProviderStatus.Stale, QuotaProviderStatus.AuthRequired -> colors.amberArgb
        QuotaProviderStatus.Error -> colors.dangerArgb
        else -> fraction?.let { widgetProgressArgb(colors, it) } ?: colors.faintArgb()
    }
    val bitmap = remember(fraction, status, colors.night) {
        createRingBitmap(
            fraction = when {
                status == QuotaProviderStatus.Ok || status == QuotaProviderStatus.Stale ->
                    fraction ?: 0f
                status == QuotaProviderStatus.Error -> 1f
                else -> 0f
            },
            trackArgb = colors.trackArgb,
            progressArgb = ringColor
        )
    }
    val gaugeLook = ResourceTextLookup(LocalContext.current.resources)
    val description = when {
        provider == null -> gaugeLook.text(R.string.widget_quota_unsynced_a11y)
        else -> providerAccessibilityDescription(provider, gaugeLook)
    }
    Box(
        modifier = GlanceModifier
            .size(diameter)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center
    ) {
        Image(
            provider = ImageProvider(bitmap),
            contentDescription = null,
            modifier = GlanceModifier.fillMaxSize(),
            contentScale = ContentScale.Fit
        )
        WidgetText(
            if (status == QuotaProviderStatus.Ok || status == QuotaProviderStatus.Stale) {
                window?.value?.render(gaugeLook) ?: "—"
            } else {
                "—"
            },
            if (status == QuotaProviderStatus.Ok) colors.text else providerAccentColor(colors, provider),
            if (diameter >= 56.dp) 17.sp else 14.sp,
            FontWeight.Bold,
            align = TextAlign.Center
        )
    }
}


internal fun createBarBitmap(fraction: Float, trackArgb: Int, progressArgb: Int): Bitmap {
    val width = 720
    val height = 32
    val radius = 16f
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    val rect = RectF(0f, 0f, width.toFloat(), height.toFloat())
    paint.color = trackArgb
    canvas.drawRoundRect(rect, radius, radius, paint)

    if (fraction > 0f) {
        val path = android.graphics.Path().apply {
            addRoundRect(rect, radius, radius, android.graphics.Path.Direction.CW)
        }
        canvas.save()
        canvas.clipPath(path)
        paint.color = progressArgb
        val fillWidth = width * fraction.coerceIn(0f, 1f)
        canvas.drawRect(0f, 0f, fillWidth, height.toFloat(), paint)
        canvas.restore()
    }
    return bitmap
}


internal fun createRingBitmap(fraction: Float, trackArgb: Int, progressArgb: Int): Bitmap {
    val side = 384
    val stroke = 32f
    val bitmap = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val bounds = RectF(stroke / 2f, stroke / 2f, side - stroke / 2f, side - stroke / 2f)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = stroke
        strokeCap = Paint.Cap.ROUND
    }
    paint.color = trackArgb
    canvas.drawArc(bounds, -90f, 360f, false, paint)
    if (fraction > 0f) {
        paint.color = progressArgb
        canvas.drawArc(bounds, -90f, 360f * fraction.coerceIn(0f, 1f), false, paint)
    }
    return bitmap
}

