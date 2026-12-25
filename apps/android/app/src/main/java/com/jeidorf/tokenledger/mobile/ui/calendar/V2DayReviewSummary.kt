package com.jeidorf.tokenledger.mobile.ui.calendar

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.recordCountText

@Composable
internal fun V2DayReviewSummary(
    palette: MobileV2Palette,
    date: String,
    stats: StatsData,
    onReturnFromDay: () -> Unit
) {
    V2Card(palette) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.calendar_day_review, date), color = palette.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() })
            }
            V2TextButton(onClick = onReturnFromDay, modifier = Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.calendar_return_to_view)) }
        }
        Text(
            listOf(
                recordCountText(stats.summary.totalRequests, LocalContext.current.resources),
                pluralStringResource(R.plurals.count_models, stats.models.size, stats.models.size),
                pluralStringResource(R.plurals.count_tools, stats.tools.size, stats.tools.size)
            ).joinToString(" · "),
            color = palette.muted,
            fontSize = LedgerFont.label
        )
    }
}
