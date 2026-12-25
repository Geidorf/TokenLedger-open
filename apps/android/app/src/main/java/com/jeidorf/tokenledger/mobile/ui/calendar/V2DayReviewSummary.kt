package com.jeidorf.tokenledger.mobile.ui.calendar

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2TextButton
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.recordCountText

/**
 * 单日复盘页顶上的卡：在看哪一天、怎么回去。当天的数还没到时（[stats] 为空）下面那行先空着，位子留好，
 * 到了按 [countsShown] 淡进来，卡片不变高。
 */
@Composable
internal fun V2DayReviewSummary(
    palette: MobileV2Palette,
    date: String,
    stats: StatsData?,
    onReturnFromDay: () -> Unit,
    countsShown: () -> Float = { 1f }
) {
    V2Card(palette) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.calendar_day_review, date), color = palette.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() })
            }
            V2TextButton(onClick = onReturnFromDay, modifier = Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.calendar_return_to_view)) }
        }
        Text(
            stats?.let {
                listOf(
                    recordCountText(it.summary.totalRequests, LocalContext.current.resources),
                    pluralStringResource(R.plurals.count_models, it.models.size, it.models.size),
                    pluralStringResource(R.plurals.count_tools, it.tools.size, it.tools.size)
                ).joinToString(" · ")
            }.orEmpty(),
            color = palette.muted,
            fontSize = LedgerFont.label,
            modifier = Modifier.graphicsLayer { alpha = countsShown() }
        )
    }
}
