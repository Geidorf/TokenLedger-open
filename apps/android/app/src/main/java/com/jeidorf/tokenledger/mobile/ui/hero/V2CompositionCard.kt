package com.jeidorf.tokenledger.mobile.ui.hero

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Share
import kotlin.math.max
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderLabel

@Composable
internal fun V2SectionHeader(palette: MobileV2Palette, title: String, action: String, onAction: () -> Unit) {
    Row(modifier = Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = palette.text, fontSize = LedgerFont.subtitle, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
        TextButton(onClick = onAction, modifier = Modifier.heightIn(min = 48.dp)) {
            Text(action, color = palette.blue, fontSize = LedgerFont.caption)
            Icon(Icons.Default.ChevronRight, contentDescription = null, tint = palette.blue, modifier = Modifier.size(V2_ICON_INLINE))
        }
    }
}

@Composable
internal fun V2CompositionCard(
    palette: MobileV2Palette,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode
) {
    val res = LocalContext.current.resources
    val summary = stats.summary
    val total = max(displayedTokenCount(tokenDisplayMode, summary.effectiveTokens, summary.cachedTokens), 1L)
    val segments = buildList {
        add(Triple(summary.inputTokens, palette.blue, res.getString(R.string.composition_input)))
        add(Triple(summary.outputTokens, palette.green, res.getString(R.string.composition_output)))
        if (tokenDisplayMode == TokenDisplayMode.All) add(Triple(summary.cachedTokens, palette.amber, res.getString(R.string.composition_cached)))
    }
    V2Card(palette) {
        Text(if (tokenDisplayMode == TokenDisplayMode.All) res.getString(R.string.composition_title_all) else res.getString(R.string.composition_title_effective), color = palette.text, fontWeight = FontWeight.SemiBold, fontSize = LedgerFont.body)
        Text(
            if (tokenDisplayMode == TokenDisplayMode.All) {
                res.getString(R.string.composition_subtitle_all)
            } else {
                res.getString(R.string.composition_subtitle_effective)
            },
            color = palette.faint,
            fontSize = LedgerFont.caption
        )
        Spacer(Modifier.height(14.dp))
        val activeSegments = segments.filter { it.first > 0L }
        if (activeSegments.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(10.dp)
                    .semantics {
                        contentDescription = res.getString(
                            R.string.composition_a11y,
                            tokenDisplayMode.renderLabel(res),
                            segments.joinToString(", ") { (value, _, label) -> res.getString(R.string.composition_legend, label, v2Share(value, total)) }
                        )
                    },
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                activeSegments.forEach { (value, color, _) ->
                    Box(
                        Modifier
                            .weight(value.toFloat())
                            .fillMaxHeight()
                            .clip(RoundedCornerShape(999.dp))
                            .background(color)
                    )
                }
            }
        } else {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(10.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (palette.isEInk) palette.raised else palette.surfaceContainerHigh)
            )
        }
        if (segments.all { it.first == 0L }) Text(res.getString(R.string.composition_empty), color = palette.muted, fontSize = LedgerFont.label)
        Spacer(Modifier.height(10.dp))
        Row {
            segments.forEach { (value, color, label) ->
                V2LegendDot(color, res.getString(R.string.composition_legend, label, v2Share(value, total)), palette, Modifier.weight(1f))
            }
        }
    }
}

@Composable
internal fun V2LegendDot(color: Color, text: String, palette: MobileV2Palette, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(6.dp))
        Text(text, color = palette.muted, fontSize = LedgerFont.caption)
    }
}
