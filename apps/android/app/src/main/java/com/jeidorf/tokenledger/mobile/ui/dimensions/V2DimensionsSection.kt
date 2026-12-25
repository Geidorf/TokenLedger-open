package com.jeidorf.tokenledger.mobile.ui.dimensions

import com.jeidorf.tokenledger.mobile.toolDisplayName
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
import com.jeidorf.tokenledger.mobile.ui.controls.V2SourceTile
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2FetchStateCard
import com.jeidorf.tokenledger.mobile.ui.foundation.V2HeldContent
import com.jeidorf.tokenledger.mobile.ui.foundation.V2LastResultNote
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankedRows
import com.jeidorf.tokenledger.mobile.ui.foundation.v2DataBarBackground
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import java.time.format.DateTimeFormatter
import java.util.Locale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.pluralQuantity
import com.jeidorf.tokenledger.mobile.recordCountText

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

/**
 * 「用量 › 会话」子页里的三张维度卡；节律由既有 v2RhythmItems 单独渲染。
 * 换了查询、新的还没到时，旧的几张卡跟着 [held] 变淡（[DimensionsFeed.previous]）。
 */
internal fun LazyListScope.v2DimensionItems(palette: MobileV2Palette, feed: DimensionsFeed, held: State<Float>) {
    val dimensions = feed.dimensions
    if (dimensions == null) {
        if (!feed.signedIn) return
        item(key = "dimensions-state", contentType = "context") {
            V2FetchStateCard(
                palette = palette,
                title = stringResource(R.string.dimensions_sessions_title),
                message = feed.failure?.render(LocalContext.current.resources)
                    ?: LocalContext.current.resources.getString(R.string.dimensions_state_loading),
                pending = feed.loading,
                onRetry = feed.retry.takeIf { feed.failure == DimensionsReadFailure.Unavailable },
                retrying = feed.reading
            )
        }
        return
    }
    item(key = "dimensions-sessions", contentType = "sources") {
        V2HeldContent(held) { V2CloudSessionsCard(palette, dimensions, lastResult = feed.failure != null) }
    }
    item(key = "dimensions-providers", contentType = "sources") {
        V2HeldContent(held) { V2CloudProvidersCard(palette, dimensions) }
    }
    item(key = "dimensions-context", contentType = "chart") {
        V2HeldContent(held) { V2CloudContextCard(palette, dimensions) }
    }
}

@Composable
private fun V2DimensionHeader(palette: MobileV2Palette, title: String, subtitle: String, lastResult: Boolean = false) {
    Text(title, color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
    Text(subtitle, color = palette.muted, fontSize = LedgerFont.caption)
    V2LastResultNote(palette, lastResult)
    Spacer(Modifier.height(LedgerSpace.sm))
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
private fun V2CloudSessionsCard(palette: MobileV2Palette, dimensions: UsageDimensions, lastResult: Boolean) {
    V2Card(palette) {
        when (val part = dimensions.sessions) {
            is DimensionPart.Ok -> V2CloudSessionsContent(
                palette,
                part.value,
                retentionNote(dimensions, LocalContext.current.resources),
                lastResult
            )
            else -> {
                V2DimensionHeader(
                    palette,
                    stringResource(R.string.dimensions_sessions_title),
                    stringResource(R.string.dimensions_metric_effective),
                    lastResult
                )
                V2DimensionNotice(palette, part, stringResource(R.string.dimensions_sessions_label))
            }
        }
    }
}

@Composable
private fun V2CloudSessionsContent(
    palette: MobileV2Palette,
    sessions: CloudSessions,
    retention: String?,
    lastResult: Boolean
) {
    V2DimensionHeader(
        palette,
        stringResource(R.string.dimensions_sessions_title),
        pluralStringResource(R.plurals.dimensions_sessions_count, pluralQuantity(sessions.sessionCount), v2FormatNumber(sessions.sessionCount)),
        lastResult
    )
    HorizontalDivider(color = palette.divider)
    val shown = sessions.rows.take(SESSIONS_SHOWN)
    val maximum = shown.maxOfOrNull { it.tokens }?.coerceAtLeast(1L) ?: 1L
    V2RankedRows(palette, shown, identity = { it.id }) { _, session ->
        V2CloudSessionRow(palette, session, session.tokens.toFloat() / maximum)
    }
    val hidden = sessions.sessionCount - shown.size
    val notes = buildList {
        if (hidden > 0) add(pluralStringResource(R.plurals.dimensions_sessions_hidden, pluralQuantity(hidden), v2FormatNumber(hidden)))
        if (sessions.truncatedDays > 0) {
            add(pluralStringResource(R.plurals.dimensions_sessions_truncated, pluralQuantity(sessions.truncatedDays), sessions.truncatedDays))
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
    val detail = listOfNotNull(
        session.machine,
        dates,
        pluralStringResource(R.plurals.record_count_short, pluralQuantity(session.requests), v2FormatNumber(session.requests)),
        session.topModel,
        cost
    ).joinToString(" · ")
    val sessionRes = LocalContext.current.resources
    val toolName = toolDisplayName(session.tool, sessionRes)
    val sessionDescription = sessionRes.getString(
        R.string.dimensions_session_a11y,
        toolName,
        v2FormatTokens(session.tokens),
        detail
    )
    Row(
        Modifier
            .fillMaxWidth()
            .v2DataBarBackground(palette, color, fraction)
            .semantics(mergeDescendants = true) {
                contentDescription = sessionDescription
            }
            .padding(vertical = LedgerSpace.sm, horizontal = LedgerSpace.xs),
        verticalAlignment = Alignment.CenterVertically
    ) {
        V2SourceTile(palette, toolName, color)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(toolName, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.Medium, maxLines = 1)
            Text(detail, color = palette.faint, fontSize = LedgerFont.caption)
        }
        Spacer(Modifier.width(LedgerSpace.sm))
        Text(v2FormatTokens(session.tokens), color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.SemiBold)
    }
}

/** 账号名直接使用云端白名单规范名，只把合并项换成中文。 */
private fun cloudProviderLabel(provider: CloudProvider, res: android.content.res.Resources): String =
    if (provider.isOther) res.getString(R.string.dimensions_other) else provider.provider

@Composable
private fun V2CloudProvidersCard(palette: MobileV2Palette, dimensions: UsageDimensions) {
    V2Card(palette) {
        when (val part = dimensions.providers) {
            is DimensionPart.Ok -> V2CloudProvidersContent(palette, part.value, dimensions)
            else -> {
                V2DimensionHeader(
                    palette,
                    stringResource(R.string.dimensions_providers_title),
                    stringResource(R.string.dimensions_providers_metric)
                )
                V2DimensionNotice(palette, part, stringResource(R.string.dimensions_accounts_label))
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
        stringResource(R.string.dimensions_providers_title),
        pluralStringResource(R.plurals.dimensions_providers_count, pluralQuantity(requests), v2FormatNumber(requests))
    )
    HorizontalDivider(color = palette.divider)
    if (providers.isEmpty()) {
        Text(
            stringResource(R.string.dimensions_providers_empty),
            color = palette.muted,
            fontSize = LedgerFont.label,
            modifier = Modifier.padding(top = LedgerSpace.sm)
        )
    }
    val maximum = providers.maxOfOrNull { it.total }?.coerceAtLeast(1L) ?: 1L
    V2RankedRows(palette, providers, identity = { it.provider }) { _, provider ->
        V2CloudProviderRow(palette, provider, provider.total.toFloat() / maximum)
    }
    Spacer(Modifier.height(LedgerSpace.xs))
    val retentionRes = LocalContext.current.resources
    val retention = if (dimensions.rangeBeforeRetention) {
        retentionRes.getString(
            R.string.dimensions_accounts_retention,
            dimensions.retentionDays,
            dimensions.coverageStart.format(sessionDateFormatter(retentionRes))
        )
    } else {
        retentionRes.getString(R.string.dimensions_accounts_retention_short, dimensions.retentionDays)
    }
    Text(
        retentionRes.getString(R.string.dimensions_accounts_footnote, retention),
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
    val res = LocalContext.current.resources
    val label = cloudProviderLabel(provider, res)
    val color = listOf(palette.blue, palette.green, palette.amber, palette.violet)[stableToolColorIndex(provider.provider)]
    val masked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    val formattedCost = provider.cost?.let { v2FormatMoney(LocalContext.current, it, masked, currency) }
    val costText = if (provider.cost == null) {
        res.getString(R.string.dimensions_cost_unavailable)
    } else {
        res.getString(R.string.dimensions_cost, formattedCost ?: res.getString(R.string.common_unavailable))
    }
    val visibleCost = costText
    val accessibleCost = if (masked) res.getString(R.string.dimensions_cost_hidden) else costText
    val detail = listOf(
        recordCountText(provider.requests, res),
        res.getString(R.string.dimensions_tokens_input, v2FormatTokens(provider.input)),
        res.getString(R.string.dimensions_tokens_output, v2FormatTokens(provider.output)),
        res.getString(R.string.dimensions_cache_read, v2FormatTokens(provider.cacheRead)),
        res.getString(R.string.dimensions_cache_write, v2FormatTokens(provider.cacheWrite))
    ).joinToString(" · ")
    Column(
        Modifier
            .fillMaxWidth()
            .v2DataBarBackground(palette, color, fraction)
            .semantics(mergeDescendants = true) {
                contentDescription = res.getString(
                    R.string.dimensions_provider_a11y,
                    label,
                    v2FormatTokens(provider.total),
                    detail,
                    accessibleCost
                )
            }
            .padding(vertical = LedgerSpace.sm, horizontal = LedgerSpace.xs)
    ) {
        Row(Modifier.fillMaxWidth()) {
            Text(
                label,
                color = palette.text,
                fontSize = LedgerFont.label,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.weight(1f).alignByBaseline()
            )
            Spacer(Modifier.width(LedgerSpace.sm))
            Text(
                v2FormatTokens(provider.total),
                color = palette.text,
                fontSize = LedgerFont.label,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.alignByBaseline()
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
internal enum class ContextSliceKind { System, Tools, History, ToolResults, Attachments }

internal data class ContextSlice(val kind: ContextSliceKind, val averageBytes: Long, val share: Double)

/** 各段平均字节与占比；总字节为 0 时返回空表（不画全 0 的条）。 */
internal fun contextSlices(context: CloudContextComposition): List<ContextSlice> {
    val parts = listOf(
        ContextSliceKind.System to context.systemBytes,
        ContextSliceKind.Tools to context.toolsBytes,
        ContextSliceKind.History to context.historyBytes,
        ContextSliceKind.ToolResults to context.toolResultsBytes,
        ContextSliceKind.Attachments to context.attachmentsBytes
    )
    val total = parts.fold(0L) { sum, (_, bytes) -> runCatching { Math.addExact(sum, bytes) }.getOrElse { Long.MAX_VALUE } }
    if (total <= 0L) return emptyList()
    return parts.map { (kind, bytes) -> ContextSlice(kind, bytes / context.requests, bytes.toDouble() / total) }
}

internal fun formatContextBytes(bytes: Long): String = when {
    bytes >= 1_048_576L -> String.format(Locale.ROOT, "%.1f MB", bytes / 1_048_576.0)
    bytes >= 1_024L -> String.format(Locale.ROOT, "%.1f KB", bytes / 1_024.0)
    else -> "$bytes B"
}

@Composable
private fun V2CloudContextCard(palette: MobileV2Palette, dimensions: UsageDimensions) {
    val res = LocalContext.current.resources
    V2Card(palette) {
        when (val part = dimensions.context) {
            is DimensionPart.Ok -> {
                val context = part.value
                val slices = contextSlices(context)
                V2DimensionHeader(
                    palette,
                    stringResource(R.string.dimensions_context_title),
                    pluralStringResource(
                        R.plurals.dimensions_context_subtitle,
                        pluralQuantity(context.requests),
                        v2FormatNumber(context.requests),
                        v2FormatTokens(context.promptTokens / context.requests)
                    )
                )
                HorizontalDivider(color = palette.divider)
                if (slices.isEmpty()) {
                    Text(stringResource(R.string.dimensions_context_empty), color = palette.muted, fontSize = LedgerFont.label, modifier = Modifier.padding(top = LedgerSpace.sm))
                }
                slices.forEach { slice ->
                    val percent = String.format(Locale.ROOT, "%.0f%%", slice.share * 100)
                    // `semantics { }` 不是 composable 上下文：说明句要在这里先算好。
                    val sliceLabel = slice.kind.render(res)
                    val sliceDescription = res.getString(
                        R.string.dimensions_context_slice_a11y,
                        sliceLabel,
                        formatContextBytes(slice.averageBytes),
                        percent
                    )
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .v2DataBarBackground(palette, palette.violet, slice.share.toFloat())
                            .semantics(mergeDescendants = true) {
                                contentDescription = sliceDescription
                            }
                            .padding(vertical = LedgerSpace.sm, horizontal = LedgerSpace.xs)
                    ) {
                        Text(sliceLabel, color = palette.text, fontSize = LedgerFont.label, modifier = Modifier.weight(1f).alignByBaseline())
                        Text(
                            "${formatContextBytes(slice.averageBytes)} · $percent",
                            color = palette.muted,
                            fontSize = LedgerFont.label,
                            modifier = Modifier.alignByBaseline()
                        )
                    }
                }
                Spacer(Modifier.height(LedgerSpace.xs))
                Text(
                    listOfNotNull(
                        LocalContext.current.resources.getString(R.string.dimensions_context_footnote),
                        retentionNote(dimensions, LocalContext.current.resources)
                    ).joinToString(LocalContext.current.resources.getString(R.string.dimensions_notes_separator)),
                    color = palette.faint,
                    fontSize = LedgerFont.caption
                )
            }
            else -> {
                V2DimensionHeader(
                    palette,
                    stringResource(R.string.dimensions_context_title),
                    stringResource(R.string.dimensions_context_gateway)
                )
                V2DimensionNotice(palette, part, stringResource(R.string.dimensions_composition_label))
            }
        }
    }
}

internal fun ContextSliceKind.render(res: android.content.res.Resources): String = res.getString(
    when (this) {
        ContextSliceKind.System -> R.string.context_slice_system
        ContextSliceKind.Tools -> R.string.context_slice_tools
        ContextSliceKind.History -> R.string.context_slice_history
        ContextSliceKind.ToolResults -> R.string.context_slice_tool_results
        ContextSliceKind.Attachments -> R.string.context_slice_attachments
    }
)
