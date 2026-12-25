package com.jeidorf.tokenledger.mobile.ui.trend

import com.jeidorf.tokenledger.mobile.LocalCnyExchangeRate
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.formatInteger
import com.jeidorf.tokenledger.mobile.formatTrendAnchorLabel
import com.jeidorf.tokenledger.mobile.trendAvailabilityMessage
import com.jeidorf.tokenledger.mobile.trendTableRows
import com.jeidorf.tokenledger.mobile.trendTableValue
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2DisclosureChevron
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.TrendTableRow
import com.jeidorf.tokenledger.mobile.TrendTableSections
import com.jeidorf.tokenledger.mobile.trendTableSections

@Composable
internal fun V2TrendTable(
    palette: MobileV2Palette,
    stats: StatsData,
    metricMode: ReportMetricMode,
    currency: CurrencyUnit,
    collapsible: Boolean = false,
    embedded: Boolean = false
) {
    val resources = LocalContext.current.resources
    var expanded by rememberSaveable { mutableStateOf(false) }
    val isCostMasked = LocalCostMaskEnabled.current
    val rows = remember(stats, metricMode) { trendTableRows(stats, metricMode, limit = Int.MAX_VALUE) }
    val content: @Composable ColumnScope.() -> Unit = content@{
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(V2_PRESS_SHAPE).then(
                if (collapsible && rows.isNotEmpty()) {
                    Modifier.semantics {
                        stateDescription = if (expanded) {
                            resources.getString(R.string.trend_table_expanded)
                        } else {
                            resources.getString(R.string.trend_table_collapsed)
                        }
                    }
                        .clickable(
                            role = Role.Button,
                            onClickLabel = if (expanded) {
                                resources.getString(R.string.trend_table_collapse)
                            } else {
                                resources.getString(R.string.trend_table_expand)
                            }
                        ) {
                            expanded = !expanded
                        }
                } else {
                    Modifier
                }
            ),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(resources.getString(R.string.trend_table_heading, rows.size), color = palette.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f).semantics { heading() })
            if (collapsible && rows.isNotEmpty()) {
                V2DisclosureChevron(palette, expanded, tint = palette.muted)
            }
        }
        Text(
            if (metricMode == ReportMetricMode.Tokens) {
                resources.getString(R.string.trend_table_unit_tokens)
            } else {
                resources.getString(R.string.trend_table_unit_cost, resources.getString(currency.labelRes))
            },
            color = palette.muted,
            fontSize = LedgerFont.caption
        )
        if (rows.isEmpty()) {
            Text(
                trendAvailabilityMessage(
                    stats.comparison, stats.trends, metricMode,
                    ResourceTextLookup(LocalContext.current.resources)
                )
                    ?: resources.getString(R.string.trend_table_empty),
                color = palette.muted,
                fontSize = LedgerFont.label
            )
            return@content
        }
        Spacer(Modifier.height(8.dp))
        // 对齐表可能在当前期末尾带着尚未发生的未来桶；收起态应先按当前期实际
        // 已观测的桶筛选，再显示最后三行。展开态仍完整保留两期的对齐关系和缺值。
        val sections = if (collapsible) trendTableSections(rows) else TrendTableSections(emptyList(), rows, emptyList())
        Row(Modifier.fillMaxWidth().padding(top = 6.dp)) {
            Text(resources.getString(R.string.trend_table_bucket), color = palette.faint, fontSize = LedgerFont.caption, modifier = Modifier.weight(0.8f))
            Text(resources.getString(R.string.trend_current), color = palette.faint, fontSize = LedgerFont.caption, textAlign = TextAlign.End, modifier = Modifier.weight(1.5f))
            Text(resources.getString(R.string.trend_previous), color = palette.faint, fontSize = LedgerFont.caption, textAlign = TextAlign.End, modifier = Modifier.weight(1.5f))
        }
        val exchangeRate = LocalCnyExchangeRate.current
        val tableRow: @Composable (TrendTableRow) -> Unit = { row ->
            val currentLabel = trendTableValue(
                row.current,
                metricMode,
                currency,
                exchangeRate,
                isCostMasked,
                ResourceTextLookup(LocalContext.current.resources)
            )
            val previousLabel = trendTableValue(
                row.previous,
                metricMode,
                currency,
                exchangeRate,
                isCostMasked,
                ResourceTextLookup(LocalContext.current.resources)
            )
            Row(
                Modifier.fillMaxWidth().clearAndSetSemantics {
                    contentDescription = resources.getString(
                        R.string.trend_table_bucket_a11y,
                        row.current?.bucket ?: resources.getString(R.string.common_unavailable),
                        currentLabel,
                        row.previous?.bucket ?: resources.getString(R.string.common_unavailable),
                        previousLabel
                    )
                }.padding(vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(formatTrendAnchorLabel(row.bucket), color = palette.muted, fontSize = LedgerFont.caption, modifier = Modifier.weight(0.8f))
                Text(if (metricMode == ReportMetricMode.Tokens) row.current?.tokens?.let(::formatInteger) ?: "—" else currentLabel, color = palette.text, fontSize = LedgerFont.caption, textAlign = TextAlign.End, modifier = Modifier.weight(1.5f))
                Text(if (metricMode == ReportMetricMode.Tokens) row.previous?.tokens?.let(::formatInteger) ?: "—" else previousLabel, color = palette.muted, fontSize = LedgerFont.caption, textAlign = TextAlign.End, modifier = Modifier.weight(1.5f))
            }
        }
        // 更早的行从表头底下整张滑出来，正在看的几行跟着往下走，读到哪一行不用重找；没发生的桶接在后面露出来。
        V2Disclosure(palette, expanded, anchor = Alignment.Bottom) {
            sections.earlier.forEachIndexed { index, row ->
                tableRow(row)
                if (index < sections.earlier.lastIndex || sections.pinned.isNotEmpty()) HorizontalDivider(color = palette.divider)
            }
        }
        sections.pinned.forEachIndexed { index, row ->
            if (index > 0) HorizontalDivider(color = palette.divider)
            tableRow(row)
        }
        V2Disclosure(palette, expanded) {
            sections.later.forEach { row ->
                HorizontalDivider(color = palette.divider)
                tableRow(row)
            }
        }
    }
    if (embedded) Column(Modifier.fillMaxWidth(), content = content) else V2Card(palette, content = content)
}
