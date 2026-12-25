package com.jeidorf.tokenledger.mobile.ui.rhythm

import com.jeidorf.tokenledger.mobile.toolDisplayName
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.rhythm.ActivityRhythm
import com.jeidorf.tokenledger.mobile.rhythm.RhythmReadFailure
import com.jeidorf.tokenledger.mobile.stableToolColorIndex
import com.jeidorf.tokenledger.mobile.ui.controls.V2SourceTile
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2FetchStateCard
import com.jeidorf.tokenledger.mobile.ui.foundation.V2HeldContent
import com.jeidorf.tokenledger.mobile.ui.foundation.V2LastResultNote
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankedRows
import com.jeidorf.tokenledger.mobile.ui.foundation.v2DataBarBackground
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Share
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import java.time.format.DateTimeFormatter
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.pluralQuantity
import com.jeidorf.tokenledger.mobile.recordCountText
import androidx.compose.ui.res.stringResource
import kotlin.math.roundToInt

private const val RHYTHM_HOURS = 24
/** 星期那一列至少这么宽；更宽的名字按名字来。 */
private val RHYTHM_WEEKDAY_WIDTH = 18.dp

/** 星期标签（周一起）：文案在资源里，取哪一种语言由调用点决定（ADR-ARCH-260）。 */
private val WEEKDAY_LABEL_RES = listOf(
    R.string.rhythm_weekday_mon, R.string.rhythm_weekday_tue, R.string.rhythm_weekday_wed,
    R.string.rhythm_weekday_thu, R.string.rhythm_weekday_fri, R.string.rhythm_weekday_sat,
    R.string.rhythm_weekday_sun
)

internal fun weekdayLabel(day: Int, res: android.content.res.Resources): String =
    res.getString(WEEKDAY_LABEL_RES[day % WEEKDAY_LABEL_RES.size])

/** 日期格式由资源给（中文 `M月d日`、英文 `MMM d`）：格式本身也是文案。 */
internal fun rhythmDateFormatter(res: android.content.res.Resources): DateTimeFormatter =
    DateTimeFormatter.ofPattern(res.getString(R.string.rhythm_date_pattern))

internal fun RhythmReadFailure.render(res: android.content.res.Resources): String = res.getString(
    when (this) {
        RhythmReadFailure.NotDeployed -> R.string.rhythm_failure_not_deployed
        RhythmReadFailure.Unauthorized -> R.string.rhythm_failure_unauthorized
        RhythmReadFailure.BadFormat -> R.string.rhythm_failure_bad_format
        RhythmReadFailure.Unavailable -> R.string.rhythm_failure_unavailable
    }
)

/**
 * 「用量 › 会话」子页（对齐桌面「用量 › 会话」的云端可得部分）：总量、24 小时分布、
 * 星期 × 小时热力、Agent 与模型排行。独立用量维度由同页的其他卡片展示。
 * 换了查询、新的还没到时，旧的几张卡跟着 [held] 变淡（[RhythmFeed.previous]）。
 */
internal fun LazyListScope.v2RhythmItems(palette: MobileV2Palette, feed: RhythmFeed, held: State<Float>) {
    val rhythm = feed.rhythm
    if (rhythm == null) {
        item(key = "rhythm-state", contentType = "context") {
            V2FetchStateCard(
                palette = palette,
                message = feed.failure?.render(LocalContext.current.resources)
                    ?: LocalContext.current.resources.getString(
                        if (feed.signedIn) R.string.rhythm_state_loading else R.string.rhythm_state_signed_out
                    ),
                pending = feed.loading,
                onRetry = feed.retry.takeIf { feed.failure == RhythmReadFailure.Unavailable },
                retrying = feed.reading
            )
        }
        item(key = "rhythm-note", contentType = "context") { V2RhythmNote(palette) }
        return
    }
    item(key = "rhythm-summary", contentType = "summary") {
        V2HeldContent(held) { V2RhythmSummaryCard(palette, rhythm, lastResult = feed.failure != null) }
    }
    if (rhythm.summary.requests == 0L) {
        item(key = "rhythm-note", contentType = "context") { V2RhythmNote(palette) }
        return
    }
    item(key = "rhythm-hours", contentType = "chart") {
        V2HeldContent(held) { V2RhythmHourCard(palette, rhythm) }
    }
    item(key = "rhythm-weekday", contentType = "chart") {
        V2HeldContent(held) { V2RhythmWeekdayCard(palette, rhythm) }
    }
    item(key = "rhythm-tools", contentType = "sources") {
        V2HeldContent(held) {
            V2RhythmRanking(palette, rhythm.tools.map { it.id to it.tokens }, rhythm.summary.tokens, agent = true)
        }
    }
    item(key = "rhythm-models", contentType = "sources") {
        V2HeldContent(held) {
            V2RhythmRanking(palette, rhythm.modelTotals, rhythm.summary.tokens, agent = false)
        }
    }
    item(key = "rhythm-note", contentType = "context") { V2RhythmNote(palette) }
}

@Composable
private fun V2RhythmSummaryCard(palette: MobileV2Palette, rhythm: ActivityRhythm, lastResult: Boolean) {
    val res = LocalContext.current.resources
    val summary = rhythm.summary
    V2Card(palette) {
        Text(res.getString(R.string.rhythm_title), color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
        Text(
            res.getString(
                if (rhythm.rangeTruncated) R.string.rhythm_range_truncated else R.string.rhythm_range,
                rhythm.start.format(rhythmDateFormatter(res)),
                rhythm.end.format(rhythmDateFormatter(res))
            ),
            color = palette.faint,
            fontSize = LedgerFont.caption
        )
        V2LastResultNote(palette, lastResult)
        Spacer(Modifier.height(LedgerSpace.sm))
        Text(v2FormatTokens(summary.tokens), color = palette.text, style = LedgerType.numL)
        Text(res.getString(R.string.rhythm_effective_tokens), color = palette.muted, fontSize = LedgerFont.caption)
        Spacer(Modifier.height(LedgerSpace.sm))
        Text(
            listOf(
                recordCountText(summary.requests, res),
                res.getQuantityString(R.plurals.rhythm_active_days, pluralQuantity(summary.activeDays), summary.activeDays),
                res.getQuantityString(R.plurals.count_agents, pluralQuantity(summary.toolCount), summary.toolCount),
                res.getQuantityString(R.plurals.count_models, pluralQuantity(summary.modelCount), summary.modelCount)
            ).joinToString(" · "),
            color = palette.muted,
            fontSize = LedgerFont.label
        )
    }
}

/**
 * 柱图与热力格画在 Canvas 里，TalkBack 读不到单个格子，所以把每个有用量的小时连同数值写进说明，
 * 没用量的小时不念，避免一行念 24 遍「0」。
 */
/**
 * 读屏用的「有量的小时」列表（ADR-ARCH-260）：只挑出有量的小时与它们的值，
 * 措辞与分隔符由调用点用资源渲染——中文是「、」，英文是 `, `。
 */
internal fun rhythmHourUsage(tokensByHour: List<Long>): List<Pair<Int, Long>> =
    tokensByHour.withIndex().filter { it.value > 0L }.map { it.index to it.value }

internal fun rhythmHourBreakdown(tokensByHour: List<Long>, res: android.content.res.Resources): String {
    val active = rhythmHourUsage(tokensByHour)
    if (active.isEmpty()) return res.getString(R.string.rhythm_hours_empty)
    return res.getString(R.string.rhythm_hours_prefix) + active.joinToString(
        res.getString(R.string.rhythm_hours_separator)
    ) { (hour, tokens) -> res.getString(R.string.rhythm_hour_usage, hour, v2FormatTokens(tokens)) }
}

@Composable
private fun V2RhythmHourCard(palette: MobileV2Palette, rhythm: ActivityRhythm) {
    val res = LocalContext.current.resources
    val hours = rhythm.hourTotals
    val peakHour = hours.indices.maxByOrNull { hours[it].tokens } ?: 0
    val maximum = hours.maxOf { it.tokens }.coerceAtLeast(1L)
    val description = res.getString(
        R.string.rhythm_hour_a11y,
        peakHour,
        peakHour + 1,
        v2FormatTokens(hours[peakHour].tokens),
        rhythmHourBreakdown(hours.map { it.tokens }, res)
    )
    V2Card(palette) {
        Text(res.getString(R.string.rhythm_hour_title), color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
        Text(
            res.getString(
                R.string.rhythm_busiest_hour,
                "%02d".format(peakHour),
                "00",
                "%02d".format((peakHour + 1) % 24),
                "00",
                v2FormatTokens(hours[peakHour].tokens)
            ),
            color = palette.muted,
            fontSize = LedgerFont.caption
        )
        Spacer(Modifier.height(LedgerSpace.md))
        val bar = palette.blue
        val track = palette.divider
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(96.dp)
                .semantics { contentDescription = description }
        ) {
            val slot = size.width / RHYTHM_HOURS
            val width = (slot * 0.64f).coerceAtLeast(1.dp.toPx())
            hours.forEachIndexed { hour, bucket ->
                val x = slot * hour + (slot - width) / 2f
                val fraction = bucket.tokens.toFloat() / maximum
                val height = (size.height * fraction).coerceAtLeast(if (bucket.tokens > 0) 2.dp.toPx() else 1.dp.toPx())
                drawRoundRect(
                    color = if (bucket.tokens > 0) bar else track,
                    topLeft = Offset(x, size.height - height),
                    size = Size(width, height),
                    cornerRadius = CornerRadius(width / 3f)
                )
            }
        }
        V2RhythmHourAxis(palette, hours = listOf(0, 6, 12, 18, 23), Modifier.padding(top = LedgerSpace.xs))
    }
}

/** 柱图下面的钟点：每个数字正对着它那一根柱子，靠边的往里收，不出图。 */
@Composable
private fun V2RhythmHourAxis(palette: MobileV2Palette, hours: List<Int>, modifier: Modifier = Modifier) {
    Layout(
        content = {
            hours.forEach { Text(it.toString(), color = palette.faint, fontSize = LedgerFont.caption, maxLines = 1) }
        },
        modifier = modifier.fillMaxWidth()
    ) { measurables, constraints ->
        val labels = measurables.map { it.measure(Constraints()) }
        layout(constraints.maxWidth, labels.maxOf { it.height }) {
            labels.forEachIndexed { index, label ->
                val center = constraints.maxWidth * (hours[index] + 0.5f) / RHYTHM_HOURS
                val last = (constraints.maxWidth - label.width).coerceAtLeast(0)
                label.place((center - label.width / 2f).roundToInt().coerceIn(0, last), 0)
            }
        }
    }
}

@Composable
private fun V2RhythmWeekdayCard(palette: MobileV2Palette, rhythm: ActivityRhythm) {
    val res = LocalContext.current.resources
    val grid = rhythm.weekdayHourTokens
    val maximum = grid.maxOf { row -> row.maxOrNull() ?: 0L }.coerceAtLeast(1L)
    val busiest = grid.indices.maxByOrNull { grid[it].sum() } ?: 0
    V2Card(palette) {
        Text(res.getString(R.string.rhythm_weekday_title), color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
        Text(
            res.getString(R.string.rhythm_busiest_weekday, weekdayLabel(busiest, res)),
            color = palette.muted,
            fontSize = LedgerFont.caption
        )
        Spacer(Modifier.height(LedgerSpace.md))
        val hot = palette.blue
        val empty = palette.divider
        V2RhythmWeekdayRows(palette, labels = grid.indices.map { weekdayLabel(it, res) }) { day ->
            val row = grid[day]
            Canvas(
                Modifier
                    .fillMaxWidth()
                    .height(14.dp)
                    .semantics {
                        contentDescription = res.getString(
                            R.string.rhythm_weekday_total,
                            weekdayLabel(day, res),
                            v2FormatTokens(row.sum())
                        ) +
                            rhythmHourBreakdown(row.toList(), res)
                    }
            ) {
                val slot = size.width / RHYTHM_HOURS
                val gap = LedgerSpace.hairline.toPx()
                val corner = CornerRadius(3.dp.toPx())
                row.forEachIndexed { hour, tokens ->
                    val alpha = if (tokens <= 0L) 0f else 0.18f + 0.82f * (tokens.toFloat() / maximum)
                    drawRoundRect(
                        color = if (tokens <= 0L) empty else hot.copy(alpha = alpha),
                        topLeft = Offset(slot * hour + gap / 2f, 0f),
                        size = Size((slot - gap).coerceAtLeast(1f), size.height),
                        cornerRadius = corner
                    )
                }
            }
        }
    }
}

/**
 * 「星期 + 24 格」的七行一起量：标签列取最宽的那个，英文星期名、放大字号时都不压到格子上，七行的格子仍上下对齐；
 * 每一行里标签与格子居中对齐。
 */
@Composable
private fun V2RhythmWeekdayRows(palette: MobileV2Palette, labels: List<String>, cells: @Composable (day: Int) -> Unit) {
    Layout(
        content = {
            labels.forEachIndexed { day, label ->
                Text(label, color = palette.faint, fontSize = LedgerFont.caption, maxLines = 1)
                cells(day)
            }
        },
        modifier = Modifier.fillMaxWidth()
    ) { measurables, constraints ->
        val names = measurables.filterIndexed { index, _ -> index % 2 == 0 }.map { it.measure(Constraints()) }
        val nameWidth = maxOf(RHYTHM_WEEKDAY_WIDTH.roundToPx(), names.maxOf { it.width } + LedgerSpace.xs.roundToPx())
        val rowConstraints = Constraints.fixedWidth((constraints.maxWidth - nameWidth).coerceAtLeast(0))
        val rows = measurables.filterIndexed { index, _ -> index % 2 == 1 }.map { it.measure(rowConstraints) }
        val heights = names.zip(rows) { name, row -> maxOf(name.height, row.height) }
        val gap = LedgerSpace.hairline.roundToPx()
        layout(constraints.maxWidth, heights.sum() + gap * (heights.size - 1)) {
            var top = 0
            heights.forEachIndexed { day, height ->
                names[day].place(0, top + (height - names[day].height) / 2)
                rows[day].place(nameWidth, top + (height - rows[day].height) / 2)
                top += height + gap
            }
        }
    }
}

@Composable
private fun V2RhythmRanking(
    palette: MobileV2Palette,
    rows: List<Pair<String, Long>>,
    total: Long,
    agent: Boolean
) {
    val res = LocalContext.current.resources
    val shown = rows.take(8)
    val maximum = shown.maxOfOrNull { it.second }?.coerceAtLeast(1L) ?: 1L
    V2Card(palette) {
        Text(res.getString(if (agent) R.string.rhythm_by_agent else R.string.rhythm_by_model), color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
        Text(
            res.getQuantityString(if (agent) R.plurals.rhythm_agents_count else R.plurals.rhythm_models_count, rows.size, rows.size),
            color = palette.muted,
            fontSize = LedgerFont.caption,
            modifier = Modifier.padding(bottom = LedgerSpace.sm)
        )
        HorizontalDivider(color = palette.divider)
        V2RankedRows(palette, shown, identity = { it.first }) { _, (name, tokens) ->
            val color = if (agent) {
                listOf(palette.blue, palette.green, palette.amber, palette.violet)[stableToolColorIndex(name)]
            } else {
                palette.violet
            }
            val label = if (agent) toolDisplayName(name, res) else name
            val share = v2Share(tokens, total)
            Row(
                Modifier
                    .fillMaxWidth()
                    .v2DataBarBackground(palette, color, tokens.toFloat() / maximum)
                    .semantics(mergeDescendants = true) { contentDescription = res.getString(
                        R.string.rhythm_ranking_row_a11y,
                        label,
                        v2FormatTokens(tokens),
                        share
                    ) }
                    .padding(vertical = LedgerSpace.sm, horizontal = LedgerSpace.xs)
            ) {
                V2SourceTile(palette, label, color)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(label, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.Medium, maxLines = 2)
                    Text(share, color = palette.faint, fontSize = LedgerFont.caption)
                }
                Spacer(Modifier.width(LedgerSpace.sm))
                Text(v2FormatTokens(tokens), color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.SemiBold)
            }
        }
        val more = rows.size - shown.size
        if (more > 0) {
            Text(
                res.getQuantityString(if (agent) R.plurals.rhythm_agents_more else R.plurals.rhythm_models_more, more, more),
                color = palette.faint,
                fontSize = LedgerFont.caption,
                modifier = Modifier.padding(top = LedgerSpace.sm)
            )
        }
    }
}

@Composable
private fun V2RhythmNote(palette: MobileV2Palette) {
    Text(
        stringResource(R.string.rhythm_cloud_note),
        color = palette.faint,
        fontSize = LedgerFont.caption,
        modifier = Modifier.padding(horizontal = LedgerSpace.lg, vertical = LedgerSpace.sm)
    )
}
