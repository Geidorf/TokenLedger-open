package com.jeidorf.tokenledger.mobile.ui.dimensions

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
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.dimensions.CloudContextComposition
import com.jeidorf.tokenledger.mobile.dimensions.CloudProvider
import com.jeidorf.tokenledger.mobile.dimensions.CloudSession
import com.jeidorf.tokenledger.mobile.dimensions.CloudSessions
import com.jeidorf.tokenledger.mobile.dimensions.DimensionPart
import com.jeidorf.tokenledger.mobile.dimensions.DimensionsReadFailure
import com.jeidorf.tokenledger.mobile.dimensions.UsageDimensions
import com.jeidorf.tokenledger.mobile.stableToolColorIndex
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.v2DataBarBackground
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.sources.V2SourceTile
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import java.time.format.DateTimeFormatter
import java.util.Locale
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R

/** 首屏显示的会话行数；其余写「另有 N 个」。 */
private const val SESSIONS_SHOWN = 20
private fun sessionDateFormatter(res: android.content.res.Resources): DateTimeFormatter =
    DateTimeFormatter.ofPattern(res.getString(R.string.dimensions_date_pattern))

/** 维度读取失败的四种说法（ADR-ARCH-262）：语义在枚举里，措辞在资源里。 */
internal fun DimensionsReadFailure.render(res: android.content.res.Resources): String = res.getString(
    when (this) {
        DimensionsReadFailure.NotDeployed -> R.string.dimensions_failure_not_deployed
        DimensionsReadFailure.Unauthorized -> R.string.dimensions_failure_unauthorized
        DimensionsReadFailure.BadFormat -> R.string.dimensions_failure_bad_format
        DimensionsReadFailure.Unavailable -> R.string.dimensions_failure_unavailable
    }
)

/** 「用量 › 会话」子页里的三张维度卡；节律由既有 v2RhythmItems 单独渲染。 */
internal fun LazyListScope.v2DimensionItems(palette: MobileV2Palette, feed: DimensionsFeed) {
    val dimensions = feed.dimensions
    if (dimensions == null) {
        if (!feed.signedIn) return
        item(key = "dimensions-state", contentType = "context") {
            V2Card(palette) {
                Text(stringResource(R.string.dimensions_sessions_title), color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
                Text(
                    feed.failure?.render(LocalContext.current.resources)
                        ?: LocalContext.current.resources.getString(R.string.dimensions_state_loading),
                    color = palette.muted,
                    fontSize = LedgerFont.label
                )
                if (feed.failure == DimensionsReadFailure.Unavailable) {
                    TextButton(onClick = feed.retry) { Text(stringResource(R.string.common_retry)) }
                }
            }
        }
        return
    }
    item(key = "dimensions-sessions", contentType = "sources") { V2CloudSessionsCard(palette, dimensions) }
    item(key = "dimensions-providers", contentType = "sources") { V2CloudProvidersCard(palette, dimensions) }
    item(key = "dimensions-context", contentType = "chart") { V2CloudContextCard(palette, dimensions) }
}

@Composable
private fun V2DimensionHeader(palette: MobileV2Palette, title: String, subtitle: String) {
    Text(title, color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
    Text(subtitle, color = palette.muted, fontSize = LedgerFont.caption, modifier = Modifier.padding(bottom = LedgerSpace.sm))
}

@Composable
private fun V2DimensionNotice(palette: MobileV2Palette, part: DimensionPart<*>, what: String) {
    val res = LocalContext.current.resources
    val message = when (part) {
        DimensionPart.Filtered -> if (what == res.getString(R.string.dimensions_accounts_label)) {
            res.getString(R.string.dimensions_notice_filtered_accounts)
        } else {
            res.getString(R.string.dimensions_notice_filtered, what)
        }
        else -> res.getString(
            R.string.dimensions_notice_missing,
            what,
            res.getString(R.string.dimensions_desktop_hint)
        )
    }
    Text(message, color = palette.muted, fontSize = LedgerFont.label)
}

private fun retentionNote(dimensions: UsageDimensions, res: android.content.res.Resources): String? =
    if (dimensions.rangeBeforeRetention) {
        res.getString(
            R.string.dimensions_retention_note,
            dimensions.retentionDays,
            dimensions.coverageStart.format(sessionDateFormatter(res))
        )
    } else {
        null
    }

@Composable
private fun V2CloudSessionsCard(palette: MobileV2Palette, dimensions: UsageDimensions) {
    V2Card(palette) {
        when (val part = dimensions.sessions) {
            is DimensionPart.Ok -> V2CloudSessionsContent(
                palette,
                part.value,
                retentionNote(dimensions, LocalContext.current.resources)
            )
            else -> {
                V2DimensionHeader(
                palette,
                stringResource(R.string.dimensions_sessions_title),
                stringResource(R.string.dimensions_metric_effective)
            )
                V2DimensionNotice(palette, part, "会话数据")
            }
        }
    }
}

@Composable
private fun V2CloudSessionsContent(palette: MobileV2Palette, sessions: CloudSessions, retention: String?) {
    V2DimensionHeader(
        palette,
        stringResource(R.string.dimensions_sessions_title),
        stringResource(R.string.dimensions_sessions_count, v2FormatNumber(sessions.sessionCount))
    )
    HorizontalDivider(color = palette.divider)
    val shown = sessions.rows.take(SESSIONS_SHOWN)
    val maximum = shown.maxOfOrNull { it.tokens }?.coerceAtLeast(1L) ?: 1L
    shown.forEach { session -> V2CloudSessionRow(palette, session, session.tokens.toFloat() / maximum) }
    val hidden = sessions.sessionCount - shown.size
    val notes = buildList {
        if (hidden > 0) add(stringResource(R.string.dimensions_sessions_hidden, v2FormatNumber(hidden)))
        if (sessions.truncatedDays > 0) {
            add(stringResource(R.string.dimensions_sessions_truncated, sessions.truncatedDays))
        }
        add(stringResource(R.string.dimensions_sessions_multi_device))
        retention?.let(::add)
    }
    Text(notes.joinToString(stringResource(R.string.dimensions_notes_separator)), color = palette.faint, fontSize = LedgerFont.caption, modifier = Modifier.padding(top = LedgerSpace.sm))
}

@Composable
private fun V2CloudSessionRow(palette: MobileV2Palette, session: CloudSession, fraction: Float) {
    val color = listOf(palette.blue, palette.green, palette.amber, palette.violet)[stableToolColorIndex(session.tool)]
    val masked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    val cost = session.cost?.let { v2FormatMoney(LocalContext.current, it, masked, currency) }
    val dateFormatter = sessionDateFormatter(LocalContext.current.resources)
    val dates = if (session.firstDate == session.lastDate) {
        "${session.firstDate.format(dateFormatter)} ${session.firstAt}–${session.lastAt}"
    } else {
        "${session.firstDate.format(dateFormatter)} ${session.firstAt} – ${session.lastDate.format(dateFormatter)} ${session.lastAt}"
    }
    val detail = listOfNotNull(session.machine, dates, "${v2FormatNumber(session.requests)} 条", session.topModel, cost).joinToString(" · ")
    Row(
        Modifier
            .fillMaxWidth()
            .v2DataBarBackground(palette, color, fraction)
            .semantics(mergeDescendants = true) {
                contentDescription = "${session.tool} 会话，${v2FormatTokens(session.tokens)} 有效 Token，$detail"
            }
            .padding(vertical = LedgerSpace.sm, horizontal = LedgerSpace.xs),
        verticalAlignment = Alignment.CenterVertically
    ) {
        V2SourceTile(palette, session.tool, color)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(session.tool, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.Medium, maxLines = 1)
            Text(detail, color = palette.faint, fontSize = LedgerFont.caption)
        }
        Spacer(Modifier.width(LedgerSpace.sm))
        Text(v2FormatTokens(session.tokens), color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.SemiBold)
    }
}

/** 账号名直接使用云端白名单规范名，只把合并项换成中文。 */
private fun cloudProviderLabel(provider: CloudProvider): String =
    if (provider.isOther) "其他" else provider.provider

@Composable
private fun V2CloudProvidersCard(palette: MobileV2Palette, dimensions: UsageDimensions) {
    V2Card(palette) {
        when (val part = dimensions.providers) {
            is DimensionPart.Ok -> V2CloudProvidersContent(palette, part.value, dimensions)
            else -> {
                V2DimensionHeader(palette, "账号用量", "按有效 Token（输入 + 输出）")
                V2DimensionNotice(palette, part, "账号数据")
            }
        }
    }
}

@Composable
private fun V2CloudProvidersContent(
    palette: MobileV2Palette,
    providers: List<CloudProvider>,
    dimensions: UsageDimensions
) {
    val requests = providers.fold(0L) { sum, provider ->
        runCatching { Math.addExact(sum, provider.requests) }.getOrElse { Long.MAX_VALUE }
    }
    V2DimensionHeader(
        palette,
        "账号用量",
        "${v2FormatNumber(requests)} 条经网关记录 · 按有效 Token（输入 + 输出）"
    )
    HorizontalDivider(color = palette.divider)
    if (providers.isEmpty()) {
        Text(
            "云端还没有可显示的账号数据。",
            color = palette.muted,
            fontSize = LedgerFont.label,
            modifier = Modifier.padding(top = LedgerSpace.sm)
        )
    }
    val maximum = providers.maxOfOrNull { it.total }?.coerceAtLeast(1L) ?: 1L
    providers.forEach { provider ->
        V2CloudProviderRow(palette, provider, provider.total.toFloat() / maximum)
    }
    Spacer(Modifier.height(LedgerSpace.xs))
    val retentionRes = LocalContext.current.resources
    val retention = if (dimensions.rangeBeforeRetention) {
        "云端只保留最近 ${dimensions.retentionDays} 天，${dimensions.coverageStart.format(sessionDateFormatter(retentionRes))}之前没有数据"
    } else {
        "云端保留最近 ${dimensions.retentionDays} 天"
    }
    Text(
        "只统计经桌面网关上报的请求；「其他」包含合并账号；$retention。",
        color = palette.faint,
        fontSize = LedgerFont.caption
    )
}

@Composable
private fun V2CloudProviderRow(
    palette: MobileV2Palette,
    provider: CloudProvider,
    fraction: Float
) {
    val label = cloudProviderLabel(provider)
    val color = listOf(palette.blue, palette.green, palette.amber, palette.violet)[stableToolColorIndex(provider.provider)]
    val masked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    val formattedCost = provider.cost?.let { v2FormatMoney(LocalContext.current, it, masked, currency) }
    val visibleCost = if (provider.cost == null) "费用不可得" else "费用 ${formattedCost ?: "不可得"}"
    val accessibleCost = when {
        provider.cost == null -> "费用不可得"
        masked -> "费用已隐藏"
        else -> "费用 ${formattedCost ?: "不可得"}"
    }
    val detail = listOf(
        "${v2FormatNumber(provider.requests)} 条记录",
        "输入 ${v2FormatTokens(provider.input)}",
        "输出 ${v2FormatTokens(provider.output)}",
        "缓存读 ${v2FormatTokens(provider.cacheRead)}",
        "缓存写 ${v2FormatTokens(provider.cacheWrite)}"
    ).joinToString(" · ")
    Column(
        Modifier
            .fillMaxWidth()
            .v2DataBarBackground(palette, color, fraction)
            .semantics(mergeDescendants = true) {
                contentDescription = "$label 账号，${v2FormatTokens(provider.total)} 有效 Token，$detail，$accessibleCost"
            }
            .padding(vertical = LedgerSpace.sm, horizontal = LedgerSpace.xs)
    ) {
        Row(Modifier.fillMaxWidth()) {
            Text(
                label,
                color = palette.text,
                fontSize = LedgerFont.label,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.weight(1f)
            )
            Spacer(Modifier.width(LedgerSpace.sm))
            Text(
                v2FormatTokens(provider.total),
                color = palette.text,
                fontSize = LedgerFont.label,
                fontWeight = FontWeight.SemiBold
            )
        }
        Text(
            detail,
            color = palette.faint,
            fontSize = LedgerFont.caption,
            modifier = Modifier.padding(top = LedgerSpace.xs)
        )
        Text(
            visibleCost,
            color = palette.faint,
            fontSize = LedgerFont.caption,
            modifier = Modifier.padding(top = LedgerSpace.xs)
        )
    }
}

/** 平均 Context 构成的一段：名称、平均字节、占比。 */
internal data class ContextSlice(val label: String, val averageBytes: Long, val share: Double)

/** 各段平均字节与占比；总字节为 0 时返回空表（不画全 0 的条）。 */
internal fun contextSlices(context: CloudContextComposition): List<ContextSlice> {
    val parts = listOf(
        "系统提示" to context.systemBytes,
        "工具定义" to context.toolsBytes,
        "历史对话" to context.historyBytes,
        "工具结果" to context.toolResultsBytes,
        "附件" to context.attachmentsBytes
    )
    val total = parts.fold(0L) { sum, (_, bytes) -> runCatching { Math.addExact(sum, bytes) }.getOrElse { Long.MAX_VALUE } }
    if (total <= 0L) return emptyList()
    return parts.map { (label, bytes) -> ContextSlice(label, bytes / context.requests, bytes.toDouble() / total) }
}

internal fun formatContextBytes(bytes: Long): String = when {
    bytes >= 1_048_576L -> String.format(Locale.ROOT, "%.1f MB", bytes / 1_048_576.0)
    bytes >= 1_024L -> String.format(Locale.ROOT, "%.1f KB", bytes / 1_024.0)
    else -> "$bytes B"
}

@Composable
private fun V2CloudContextCard(palette: MobileV2Palette, dimensions: UsageDimensions) {
    V2Card(palette) {
        when (val part = dimensions.context) {
            is DimensionPart.Ok -> {
                val context = part.value
                val slices = contextSlices(context)
                V2DimensionHeader(
                    palette,
                    "平均 Context 构成",
                    "${v2FormatNumber(context.requests)} 条经网关记录 · 平均输入约 ${v2FormatTokens(context.promptTokens / context.requests)} Token"
                )
                HorizontalDivider(color = palette.divider)
                if (slices.isEmpty()) {
                    Text("这些请求没有记下构成大小。", color = palette.muted, fontSize = LedgerFont.label, modifier = Modifier.padding(top = LedgerSpace.sm))
                }
                slices.forEach { slice ->
                    val percent = String.format(Locale.ROOT, "%.0f%%", slice.share * 100)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .v2DataBarBackground(palette, palette.violet, slice.share.toFloat())
                            .semantics(mergeDescendants = true) {
                                contentDescription = "${slice.label}，平均 ${formatContextBytes(slice.averageBytes)}，占 $percent"
                            }
                            .padding(vertical = LedgerSpace.sm, horizontal = LedgerSpace.xs)
                    ) {
                        Text(slice.label, color = palette.text, fontSize = LedgerFont.label, modifier = Modifier.weight(1f))
                        Text("${formatContextBytes(slice.averageBytes)} · $percent", color = palette.muted, fontSize = LedgerFont.label)
                    }
                }
                Spacer(Modifier.height(LedgerSpace.xs))
                Text(
                    listOfNotNull("只统计经桌面网关、记下了构成的请求；大小按字节，Token 为估算", retentionNote(dimensions, LocalContext.current.resources)).joinToString("；"),
                    color = palette.faint,
                    fontSize = LedgerFont.caption
                )
            }
            else -> {
                V2DimensionHeader(palette, "平均 Context 构成", "经网关的请求")
                V2DimensionNotice(palette, part, "构成数据")
            }
        }
    }
}
