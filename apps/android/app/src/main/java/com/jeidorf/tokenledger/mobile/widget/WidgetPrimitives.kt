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

// 挂件的通用原语：标题行、变化徽标、空态文案、状态点、文本包装。
//
// 从 `TokenLedgerWidget.kt` 拆出。它们不认识任何业务类型的数据形状，只决定「一行字/一个点怎么排」。

@Composable
internal fun WidgetHeaderRow(title: String = "TokenLedger") {
    val colors = LocalWidgetColors.current
    Row(
        modifier = GlanceModifier.fillMaxWidth().padding(bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        WidgetText(
            title,
            colors.text,
            11.sp,
            FontWeight.Bold,
            modifier = GlanceModifier.defaultWeight()
        )
    }
}


@Composable
internal fun DeltaBadge(delta: WidgetDelta) {
    val colors = LocalWidgetColors.current
    Box(
        GlanceModifier.cornerRadius(8.dp).background(colors.amberTrack).padding(horizontal = 5.dp, vertical = 3.dp),
        contentAlignment = Alignment.Center
    ) {
        WidgetText(
            formatDeltaArrow(delta.direction) + formatDeltaPercent(delta.percent),
            deltaColor(colors, delta.direction),
            9.sp,
            FontWeight.Bold
        )
    }
}


@Composable
internal fun CenterMessage(title: String, subtitle: String) {
    val colors = LocalWidgetColors.current
    val size = LocalSize.current
    val fontScale = LocalContext.current.resources.configuration.fontScale
    if (shouldUseCompactWidgetMessage(size.height.value, fontScale)) {
        Column(
            modifier = GlanceModifier.fillMaxSize().padding(
                horizontal = 8.dp,
                vertical = 5.dp
            ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            WidgetText(
                "$title · $subtitle",
                colors.text,
                if (size.height < 72.dp) 10.sp else 11.sp,
                FontWeight.Bold,
                maxLines = 2,
                align = TextAlign.Center
            )
        }
        return
    }
    Column(
        modifier = GlanceModifier.fillMaxSize().padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        WidgetText(title, colors.text, 15.sp, FontWeight.Bold, align = TextAlign.Center)
        Spacer(GlanceModifier.height(4.dp))
        WidgetText(subtitle, colors.muted, 11.sp, maxLines = 2, align = TextAlign.Center)
    }
}


@Composable
internal fun StatusDot(provider: WidgetQuotaProvider, compact: Boolean = false) {
    val colors = LocalWidgetColors.current
    Box(
        GlanceModifier
            .size(if (compact) 6.dp else 7.dp)
            .cornerRadius(4.dp)
            .background(providerAccentColor(colors, provider))
    ) {}
}


@Composable
internal fun WidgetText(
    text: String,
    color: ColorProvider,
    fontSize: TextUnit,
    weight: FontWeight = FontWeight.Normal,
    maxLines: Int = 1,
    align: TextAlign = TextAlign.Start,
    modifier: GlanceModifier = GlanceModifier
) {
    Text(
        text = text,
        maxLines = maxLines,
        modifier = modifier,
        style = TextStyle(
            color = color,
            fontSize = fontSize.forWidgetFontScale(),
            fontWeight = weight,
            textAlign = align
        )
    )
}

