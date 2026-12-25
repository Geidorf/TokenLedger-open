package com.jeidorf.tokenledger.mobile.ui.charts

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LocalCnyExchangeRate
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.ScrubReadout
import com.jeidorf.tokenledger.mobile.formatScrubBucketLabel
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.recordCountText
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Floating
import com.jeidorf.tokenledger.mobile.ui.foundation.V2TextButton
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatPercent
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import kotlin.math.max
import kotlin.math.min

/**
 * 趋势图的读数气泡，浮在图的上沿。[readout] 有了就淡入，没了就带着刚才的数淡出；读的那一格过了中线，
 * 整块滑到另一边让开（见 [TrendReadoutSide]）。[slots] 是图上一共分几格。
 * [edges] 是气泡离图边的距离，写在淡入淡出的那一层里面：投影落在层内，不会被裁掉半截。
 */
@Composable
internal fun V2TrendReadout(
    palette: MobileV2Palette,
    readout: ScrubReadout?,
    slots: Int,
    metricMode: ReportMetricMode,
    isCostMasked: Boolean,
    currency: CurrencyUnit,
    edges: PaddingValues,
    modifier: Modifier = Modifier,
    onOpenBucket: ((String, InsightPane) -> Unit)? = null
) {
    val closing = readout == null
    val shown = rememberV2Held(readout, keep = closing)
    val shownMetric = rememberV2Held(metricMode, keep = closing)
    val readoutSide = remember { TrendReadoutSide() }
    readoutSide.follow(readout?.let { it.index / max(slots - 1, 1).toFloat() })
    V2Floating(palette, visible = !closing, modifier = modifier) {
        // 写在里面：每次冒出来都直接在该在的那一边，只有看着它的时候换边才滑。
        val side = animateFloatAsState(
            targetValue = if (readoutSide.onRight) 1f else 0f,
            animationSpec = ledgerTween(LedgerMotion.UPDATE_MILLIS, ledgerMotionEnabled(palette.isEInk)),
            label = "readoutSide"
        )
        val widest = remember { WidestReadout() }
        val shape = RoundedCornerShape(LedgerRadius.xl)
        // 不用会挡住点击的容器：气泡总在没读的那半边，下一格多半就在它底下，隔着它照样点得到、划得到。
        Box(
            Modifier
                .padding(edges)
                .layout { measurable, constraints ->
                    // 只宽不窄：手指一路划过去，各格的数有长有短，气泡的边不跟着来回伸缩。
                    val bubble = measurable.measure(constraints.copy(minWidth = min(widest.width, constraints.maxWidth)))
                    widest.width = bubble.width
                    layout(constraints.maxWidth, bubble.height) {
                        bubble.placeWithLayer(0, 0) { translationX = (constraints.maxWidth - bubble.width) * side.value }
                    }
                }
                .then(if (palette.isEInk) Modifier else Modifier.shadow(3.dp, shape))
                .background(palette.tokens.popover, shape)
                .border(LedgerStroke.hairline, palette.tokens.popoverBorder, shape)
                .semantics { isTraversalGroup = true }
        ) {
            shown?.let { V2TrendReadoutContent(palette, it, shownMetric, isCostMasked, currency, onOpenBucket) }
        }
    }
}

private class WidestReadout { var width = 0 }

@Composable
@OptIn(ExperimentalLayoutApi::class)
private fun V2TrendReadoutContent(
    palette: MobileV2Palette,
    readout: ScrubReadout,
    metricMode: ReportMetricMode,
    isCostMasked: Boolean,
    currency: CurrencyUnit,
    onOpenBucket: ((String, InsightPane) -> Unit)?
) {
    val context = LocalContext.current
    val look = ResourceTextLookup(context.resources)
    val exchangeRate = LocalCnyExchangeRate.current
    Column(
        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        if (onOpenBucket != null) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    stringResource(R.string.trend_whole_day_data),
                    color = palette.muted,
                    fontSize = LedgerFont.caption
                )
                V2TextButton(
                    onClick = { onOpenBucket(readout.bucket, InsightPane.Sources) },
                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp)
                ) { Text(stringResource(R.string.trend_open_sources), fontSize = LedgerFont.caption) }
                V2TextButton(
                    onClick = { onOpenBucket(readout.bucket, InsightPane.Details) },
                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp)
                ) { Text(stringResource(R.string.trend_open_details), fontSize = LedgerFont.caption) }
            }
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(
                formatScrubBucketLabel(readout.bucket),
                color = palette.text,
                fontSize = LedgerFont.caption,
                fontWeight = FontWeight.Bold
            )
            val deltaPct = if (metricMode == ReportMetricMode.Tokens) readout.tokenDeltaPercent else readout.costDeltaPercent
            if (deltaPct != null) {
                // 涨跌不论好坏，和卡头的变化胶囊一样用中性色；这里的琥珀只表示费用。
                Text(
                    look.text(
                        R.string.trend_vs_previous,
                        v2FormatPercent(deltaPct, LocalContext.current.resources)
                    ),
                    color = palette.muted,
                    fontSize = LedgerFont.caption,
                    fontWeight = FontWeight.SemiBold
                )
            }
            Text(
                recordCountText(readout.requests, look),
                color = palette.muted,
                fontSize = LedgerFont.caption
            )
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            val tokenLabel = look.text(R.string.trend_token_label, v2FormatTokens(readout.tokens))
            val costLabel = readout.cost?.let {
                look.text(
                    R.string.trend_cost_label,
                    v2FormatMoney(context, it, isCostMasked, currency, exchangeRate = exchangeRate)
                )
            }
            val primaryLabel = if (metricMode == ReportMetricMode.Tokens) tokenLabel else costLabel
            val secondaryLabel = if (metricMode == ReportMetricMode.Tokens) costLabel else tokenLabel
            if (primaryLabel != null) {
                Text(
                    primaryLabel,
                    color = trendLineColor(palette, metricMode),
                    fontSize = LedgerFont.caption,
                    fontWeight = FontWeight.Bold
                )
            }
            if (secondaryLabel != null) {
                Text(
                    secondaryLabel,
                    color = palette.muted,
                    fontSize = LedgerFont.caption
                )
            }
        }
    }
}
