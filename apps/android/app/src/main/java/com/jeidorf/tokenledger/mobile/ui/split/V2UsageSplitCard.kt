package com.jeidorf.tokenledger.mobile.ui.split

import com.jeidorf.tokenledger.mobile.inSentence
import com.jeidorf.tokenledger.mobile.toolDisplayName
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.formatSharePercent
import com.jeidorf.tokenledger.mobile.stableToolColorIndex
import com.jeidorf.tokenledger.mobile.ui.controls.V2SourceTile
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2DisclosureToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankedRows
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Segment
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SegmentedToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE
import com.jeidorf.tokenledger.mobile.ui.foundation.v2DataBarBackground
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import com.jeidorf.tokenledger.mobile.renderTokensLabel
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.pluralQuantity
import com.jeidorf.tokenledger.mobile.recordCountText
import androidx.compose.ui.res.stringResource
import android.content.Context

private const val SPLIT_COLLAPSED_ROWS = 8

/**
 * 用量拆分（对齐桌面「用量 › 概览 › 用量拆分」）：同一份云端统计按 Agent、模型、设备或账号拆，
 * 指标在 Token、记录数与预估费用之间切换。Agent 与模型行点开专属看板；设备行只读；
 * 账号维度云端没有数据，整卡写明原因而不是显示空列表。
 */
@Composable
internal fun V2UsageSplitCard(
    palette: MobileV2Palette,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode,
    machineFiltered: Boolean,
    onOpenTool: (String) -> Unit,
    onOpenModel: (String) -> Unit,
    initialDimension: SplitDimension = SplitDimension.Agent,
    initialMetric: SplitMetric = SplitMetric.Tokens
) {
    var dimension by rememberSaveable { mutableStateOf(initialDimension) }
    var metric by rememberSaveable { mutableStateOf(initialMetric) }
    var expanded by rememberSaveable(dimension) { mutableStateOf(false) }
    val masked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    val context = LocalContext.current
    val tokensLabel = tokenDisplayMode.renderTokensLabel(context.resources)
    val result = splitUsage(stats, dimension, metric, tokenDisplayMode, machineFiltered)
    val hideCost = metric == SplitMetric.Cost && masked

    // 缺值文案来自资源（ADR-ARCH-328），不再引用常量。
    val unavailable = context.getString(R.string.common_unavailable)

    fun format(metricValue: Double?, target: SplitMetric): String = when {
        metricValue == null -> unavailable
        target == SplitMetric.Tokens -> v2FormatTokens(metricValue.toLong())
        target == SplitMetric.Requests -> context.resources.getQuantityString(R.plurals.record_count_short, pluralQuantity(metricValue.toLong()), v2FormatNumber(metricValue.toLong()))
        else -> v2FormatMoney(context, metricValue, masked, currency)
    }

    V2Card(palette) {
        Text(
            stringResource(R.string.split_title),
            color = palette.text,
            fontSize = LedgerFont.body,
            fontWeight = FontWeight.SemiBold
        )
        Spacer(Modifier.height(LedgerSpace.sm))
        V2SegmentedToggle(
            palette = palette,
            options = SplitDimension.entries.map {
                val label = stringResource(it.labelRes)
                V2Segment(it, label, contentDescription = stringResource(R.string.split_dimension_a11y, spacedLabel(label)).singleSpaced())
            },
            selected = dimension,
            onSelect = { dimension = it },
            // 放大字号时四段排成两行，不把「Agent」拆成两截。
            columns = if (LocalDensity.current.fontScale > 1.3f) 2 else SplitDimension.entries.size,
            boundsKeyPrefix = "split-dimension"
        )
        Spacer(Modifier.height(LedgerSpace.sm))
        V2SegmentedToggle(
            palette = palette,
            options = SplitMetric.entries.map {
                val label = metricLabel(it, tokensLabel, context)
                V2Segment(
                    it,
                    label,
                    contentDescription = context.getString(R.string.split_metric_sort_a11y, spacedLabel(label.inSentence())).singleSpaced()
                )
            },
            selected = metric,
            onSelect = { metric = it },
            boundsKeyPrefix = "split-metric"
        )
        when (result) {
            is SplitResult.Unavailable -> Text(
                stringResource(result.reasonRes),
                color = palette.muted,
                fontSize = LedgerFont.label,
                modifier = Modifier.padding(vertical = LedgerSpace.lg)
            )
            is SplitResult.Available -> {
                val rows = if (hideCost) result.rows.sortedBy { it.name } else result.rows
                Row(Modifier.fillMaxWidth().padding(top = LedgerSpace.md), verticalAlignment = Alignment.Bottom) {
                    Text(
                        format(result.total, metric),
                        color = palette.text,
                        style = LedgerType.numL,
                        modifier = Modifier.weight(1f)
                    )
                }
                Text(
                    buildString {
                        append(context.resources.getQuantityString(dimension.countRes, rows.size, rows.size))
                        if (result.unknownCount > 0) {
                            append(
                                context.getString(
                                    R.string.split_summary_unknown,
                                    result.unknownCount,
                                    spacedLabel(metricLabel(metric, tokensLabel, context).inSentence())
                                )
                            )
                        }
                        append(
                            if (hideCost) {
                                context.getString(R.string.split_summary_hidden)
                            } else {
                                context.getString(
                                    R.string.split_summary_sorted,
                                    spacedLabel(metricLabel(metric, tokensLabel, context).inSentence())
                                )
                            }
                        )
                    }.singleSpaced(),
                    color = palette.muted,
                    fontSize = LedgerFont.caption,
                    modifier = Modifier.padding(vertical = LedgerSpace.sm)
                )
                HorizontalDivider(color = palette.divider)
                val maximum = rows.maxOfOrNull { it.value(metric) ?: 0.0 } ?: 0.0
                val splitRow: @Composable (SplitRow) -> Unit = { row ->
                    val value = row.value(metric)
                    val share = result.sharePercent(row, metric)
                    val secondary = if (metric == SplitMetric.Tokens) {
                        recordCountText(row.requests, context.resources)
                    } else {
                        "${row.tokens?.let(::v2FormatTokens) ?: unavailable} ${tokenDisplayMode.renderTokensLabel(LocalContext.current.resources)}"
                    }
                    V2SplitRow(
                        palette = palette,
                        color = splitColor(palette, dimension, row.name),
                        label = if (dimension == SplitDimension.Agent) {
                            toolDisplayName(row.name, context.resources)
                        } else {
                            row.name
                        },
                        value = format(value, metric),
                        note = listOfNotNull(
                            if (hideCost) null else share?.let(::formatSharePercent),
                            secondary
                        ).joinToString(" · "),
                        barFraction = if (hideCost || maximum <= 0.0 || value == null) 0f else (value / maximum).toFloat(),
                        onClick = when (dimension) {
                            SplitDimension.Agent -> ({ onOpenTool(row.name) })
                            SplitDimension.Model -> ({ onOpenModel(row.name) })
                            SplitDimension.Device, SplitDimension.Account -> null
                        }
                    )
                }
                // 行按「哪个维度的谁」认身份：换指标是同一批人重新排名次，换维度是另一批人。
                V2RankedRows(palette, rows.take(SPLIT_COLLAPSED_ROWS), identity = { dimension to it.name }) { _, row -> splitRow(row) }
                if (rows.isEmpty()) {
                    Text(
                        stringResource(R.string.split_empty),
                        color = palette.muted,
                        fontSize = LedgerFont.label,
                        modifier = Modifier.padding(vertical = LedgerSpace.lg)
                    )
                }
                // 换维度是换了一张表：展开状态各记各的，新表直接以收起的样子出现，不把旧表「收」给人看。
                if (rows.size > SPLIT_COLLAPSED_ROWS) key(dimension) {
                    V2Disclosure(palette, expanded) {
                        V2RankedRows(palette, rows.drop(SPLIT_COLLAPSED_ROWS), identity = { it.name }) { _, row -> splitRow(row) }
                    }
                    V2DisclosureToggle(
                        palette = palette,
                        expanded = expanded,
                        collapsedLabel = stringResource(R.string.split_expand_all, rows.size),
                        expandedLabel = stringResource(R.string.split_collapse),
                        onToggle = { expanded = !expanded },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }
    }
}

private fun splitColor(palette: MobileV2Palette, dimension: SplitDimension, name: String): Color = when (dimension) {
    SplitDimension.Agent -> listOf(palette.blue, palette.green, palette.amber, palette.violet)[stableToolColorIndex(name)]
    SplitDimension.Model -> palette.violet
    SplitDimension.Device, SplitDimension.Account -> palette.green
}

/** Token 指标带上当前口径（有效 / 含缓存），与概览的口径开关一致。 */
private fun metricLabel(metric: SplitMetric, tokensLabel: String, context: Context): String =
    if (metric == SplitMetric.Tokens) tokensLabel else context.getString(metric.labelRes)

/** 名字夹在句子里：哪一头是拉丁字母，哪一头就空一格（「按有效 Token 排序」「按 Agent 拆分」）。 */
private fun spacedLabel(label: String): String = buildString {
    if (label.first().code < 0x80) append(' ')
    append(label)
    if (label.last().code < 0x80) append(' ')
}

/** 英文模板自己带了空格，和名字两边补的那格合成一个。 */
private fun String.singleSpaced(): String = replace("  ", " ").trimEnd()

/**
 * 拆分行：身份块 + 名称与占比 + 右侧数值，底部数据条；[onClick] 为 null 时只读。
 * 窄屏或放大字号时数值换到名称下方，名称不被挤成一列。
 */
@Composable
private fun V2SplitRow(
    palette: MobileV2Palette,
    color: Color,
    label: String,
    value: String,
    note: String,
    barFraction: Float,
    onClick: (() -> Unit)?
) {
    val res = LocalContext.current.resources
    val clickModifier = if (onClick != null) {
        Modifier.clickable(
            role = Role.Button,
            onClickLabel = res.getString(R.string.sources_open_tool_dashboard, label),
            onClick = onClick
        )
    } else {
        Modifier
    }
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .v2DataBarBackground(palette, color, barFraction)
            .then(clickModifier)
            .semantics(mergeDescendants = true) {
                contentDescription = listOf(label, value, note).joinToString(res.getString(R.string.a11y_list_separator))
            }
            .padding(start = 4.dp, end = 4.dp, top = 8.dp, bottom = 10.dp)
    ) {
        val stacked = maxWidth < 280.dp || LocalDensity.current.fontScale > 1.3f
        Row(verticalAlignment = if (stacked) Alignment.Top else Alignment.CenterVertically) {
            V2SourceTile(palette, label, color)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(label, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.Medium, maxLines = 3, overflow = TextOverflow.Ellipsis)
                Text(note, color = palette.faint, fontSize = LedgerFont.caption, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (stacked) {
                    Text(value, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.SemiBold)
                }
            }
            if (!stacked) {
                Spacer(Modifier.width(8.dp))
                Text(value, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.SemiBold)
            }
            if (onClick != null) {
                Icon(Icons.Default.ChevronRight, contentDescription = null, tint = palette.faint, modifier = Modifier.size(V2_ICON_INLINE))
            }
        }
    }
}
