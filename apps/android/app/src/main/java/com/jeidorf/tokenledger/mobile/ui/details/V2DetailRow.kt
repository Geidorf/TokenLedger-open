package com.jeidorf.tokenledger.mobile.ui.details

import com.jeidorf.tokenledger.mobile.DashboardQuery
import com.jeidorf.tokenledger.mobile.LocalCnyExchangeRate
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.renderTokensLabel
import com.jeidorf.tokenledger.mobile.toolDisplayName
import android.content.res.Resources

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import com.jeidorf.tokenledger.mobile.CostPrecision
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LogHistoryItem
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.detailRequestCountLabel
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.formatCostForDisplayOrNull
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.shortTime
import com.jeidorf.tokenledger.mobile.shouldStackDashboardHeroValues
import com.jeidorf.tokenledger.mobile.toolChartSlot
import com.jeidorf.tokenledger.mobile.ui.controls.V2SourceTile
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSize
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2TextButton
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens

internal fun displayedHistoryTokenCount(
    mode: TokenDisplayMode,
    detail: LogHistoryItem
): Long = displayedTokenCount(mode, detail.effectiveTokens, detail.cachedTokens)

/**
 * 云端明细按小时聚合上传，同步时 `session_id` 固定为 `"agg"`（见桌面
 * `src-tauri/src/commands/mod.rs`），会话 ID 与「按此会话过滤」对这类行没有意义
 * （T10.172 P1-3 / C3）。`granularity` 取自详情 v2 RPC 的 `UsageDetailsPage.granularity`；
 * 旧版三参 RPC 回退同样读云端聚合表，因此调用方缺省也传 `"hour"`。本机若存在真实
 * 会话 ID 的明细来源（非 `"hour"` 粒度），以下判断保持原会话详情行为不变。
 */
internal fun v2DetailIsCloudAggregate(granularity: String): Boolean =
    granularity.equals("hour", ignoreCase = true)

/**
 * 明细弹窗的两种身份（ADR-ARCH-238）：云端小时聚合 vs 真实会话。
 *
 * 以前这里是「返回一句中文」，于是标题、读屏提示与说明句各写一遍同一个判断，还各自是中文。
 * 现在只回答「是哪一种」，措辞由 `values/` 与 `values-en/` 的资源文件决定。
 */
internal enum class V2DetailDialogKind { CloudAggregate, Session }

internal fun v2DetailDialogKind(granularity: String): V2DetailDialogKind =
    if (v2DetailIsCloudAggregate(granularity)) V2DetailDialogKind.CloudAggregate else V2DetailDialogKind.Session

/** 身份的标题键：两种身份必须是**不同的键**，否则读屏提示与弹窗标题会各说各话（评审 P1-4）。 */
internal fun v2DetailDialogTitleRes(kind: V2DetailDialogKind): Int = when (kind) {
    V2DetailDialogKind.CloudAggregate -> R.string.detail_dialog_aggregate
    V2DetailDialogKind.Session -> R.string.detail_dialog_session
}

internal fun v2DetailDialogTitle(kind: V2DetailDialogKind, res: Resources): String =
    res.getString(v2DetailDialogTitleRes(kind))

/** 云端小时聚合行没有单次会话概念，用说明句代替会话 ID；本机真实会话不需要这句。 */
internal fun v2DetailNeedsAggregateNotice(granularity: String): Boolean = v2DetailIsCloudAggregate(granularity)

/** 云端聚合行永不提供「按此会话过滤」；本机真实会话仍需要处理器与非空会话 ID。 */
internal fun v2DetailShowSessionFilter(
    granularity: String,
    sessionId: String,
    hasFilterHandler: Boolean
): Boolean = hasFilterHandler && sessionId.isNotBlank() && !v2DetailIsCloudAggregate(granularity)

/**
 * TalkBack 点击提示需要说清楚会打开什么，而不是笼统的“操作”；直接派生自弹窗标题，
 * 保证提示文案与实际打开的弹窗标题不会各说各话。
 */
internal fun v2DetailRowClickLabel(kind: V2DetailDialogKind, res: Resources): String =
    v2DetailOpenLabel(res.getString(R.string.detail_open), v2DetailDialogTitle(kind, res))

/**
 * 把「打开 %1$s」这类模板套上标题。抽成纯函数是为了能在 JVM 单测里覆盖**渲染后的点击语义**：
 * `Resources` 在纯 JUnit 里拿不到，而「模板 + 标题 → 一句话」这一步才是唯一可能拼错的地方。
 * 用 `Locale.ROOT` 而不是 `String.format` 的默认 locale：这里只做 `%1$s` 替换，不该受地区数字格式影响。
 */
internal fun v2DetailOpenLabel(template: String, title: String): String =
    String.format(java.util.Locale.ROOT, template, title)

/** 这个查询是不是跨了几天：跨了，记录要带上日期才分得清是哪一天的。 */
internal fun DashboardQuery.spansDays(): Boolean =
    range != RangeKey.Today && (range != RangeKey.Custom || start != end)

private val RECORD_TIME = Regex("^(\\d{4}-(\\d{2}-\\d{2}))[T ](\\d{2}:\\d{2})(?::\\d{2}(?:\\.\\d+)?)?(.*)$")

/** 一行记录的时间：只看一天时写钟点，跨了几天就带上日期。照云端记的写，不换算成手机时间。 */
internal fun recordTime(timestamp: String, spansDays: Boolean, fallback: String): String =
    RECORD_TIME.find(timestamp.trim())?.takeIf { spansDays }?.let { "${it.groupValues[2]} ${it.groupValues[3]}" }
        ?: shortTime(timestamp, fallback)

/** 详情里的完整时间：日期与钟点，云端带了时区就跟着写出来；认不出的原样给。 */
internal fun recordFullTime(timestamp: String): String =
    RECORD_TIME.find(timestamp.trim())?.let { match ->
        val (_, day, _, clock, zone) = match.groupValues
        listOf(day, clock, zone.trim()).filter(String::isNotEmpty).joinToString(" ")
    } ?: timestamp

// 列表与弹窗共用一份可见文本。隐藏时连读屏树都不构造费用节点。
internal fun detailCostText(
    cost: Double?,
    masked: Boolean,
    currency: CurrencyUnit,
    exchangeRate: Double,
    unavailable: String
): String? = when {
    masked -> null
    else -> formatCostForDisplayOrNull(cost, exchangeRate, currency = currency, precision = CostPrecision.Record) ?: unavailable
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun V2DetailRow(
    palette: MobileV2Palette,
    detail: LogHistoryItem,
    tokenDisplayMode: TokenDisplayMode,
    granularity: String = "hour",
    spansDays: Boolean = false,
    onFilterSession: ((String) -> Unit)? = null
) {
    val res = LocalContext.current.resources
    val toolName = toolDisplayName(detail.tool, res)
    val dialogKind = v2DetailDialogKind(granularity)
    val costMasked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    val exchangeRate = LocalCnyExchangeRate.current
    val cost = remember(detail.cost, costMasked, currency, exchangeRate, res) {
        detailCostText(detail.cost, costMasked, currency, exchangeRate, res.getString(R.string.common_unavailable))
    }
    val total = displayedHistoryTokenCount(tokenDisplayMode, detail)
    val compactTotal = remember(total) { v2FormatTokens(total) }
    val requestLabel = remember(detail.requests, res) {
        detailRequestCountLabel(detail.requests, ResourceTextLookup(res))
    }
    var showDialog by remember(detail.id, detail.timestamp, granularity) { mutableStateOf(false) }

    if (showDialog) {
        AlertDialog(
            onDismissRequest = { showDialog = false },
            containerColor = palette.tokens.popover,
            title = { Text(v2DetailDialogTitle(dialogKind, res), color = palette.text, style = LedgerType.titleM) },
            text = {
                // 只滚动内容。窄屏、横屏或超长标识不应把关闭按钮推到屏幕外。
                Column(
                    modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(LedgerSpace.sm)
                ) {
                    if (v2DetailNeedsAggregateNotice(granularity)) {
                        Text(res.getString(R.string.detail_aggregate_notice), color = palette.muted, style = LedgerType.meta)
                    }
                    Column(Modifier.semantics(mergeDescendants = true) { }) {
                        Text(
                            tokenDisplayMode.renderTokensLabel(res),
                            color = palette.muted,
                            style = LedgerType.meta
                        )
                        Text(v2FormatNumber(total), color = palette.text, style = LedgerType.numM)
                    }
                    DetailField(palette, res.getString(R.string.detail_field_input), v2FormatNumber(detail.inputTokens))
                    DetailField(palette, res.getString(R.string.detail_field_output), v2FormatNumber(detail.outputTokens))
                    if (tokenDisplayMode == TokenDisplayMode.All) {
                        DetailField(
                            palette,
                            res.getString(R.string.detail_field_effective),
                            v2FormatNumber(detail.effectiveTokens)
                        )
                    }
                    val cacheLabel = res.getString(
                        if (tokenDisplayMode == TokenDisplayMode.All) R.string.detail_field_cache
                        else R.string.detail_field_cache_excluded
                    )
                    DetailField(palette, cacheLabel, v2FormatNumber(detail.cachedTokens))
                    cost?.let { DetailField(palette, res.getString(R.string.detail_field_cost), it) }
                    HorizontalDivider(color = palette.divider)
                    // 保留原始桶日期和时区；不把云端时间无提示地换算成手机时间。
                    DetailField(palette, res.getString(R.string.detail_field_time), recordFullTime(detail.timestamp))
                    DetailField(palette, res.getString(R.string.detail_field_tool), toolName)
                    DetailField(palette, res.getString(R.string.detail_field_model), detail.model)
                    DetailField(palette, res.getString(R.string.detail_field_device), detail.machineId)
                    requestLabel?.let {
                        DetailField(palette, res.getString(R.string.detail_field_requests), v2FormatNumber(detail.requests))
                    }
                    if (!v2DetailIsCloudAggregate(granularity)) {
                        DetailField(palette, res.getString(R.string.detail_field_session), detail.sessionId)
                    }
                }
            },
            confirmButton = {
                if (v2DetailShowSessionFilter(granularity, detail.sessionId, onFilterSession != null)) {
                    V2TextButton(
                        onClick = {
                            showDialog = false
                            onFilterSession?.invoke(detail.sessionId)
                        },
                        modifier = Modifier.heightIn(min = LedgerSize.touchTarget)
                    ) {
                        Text(res.getString(R.string.detail_filter_session), color = palette.blue, style = LedgerType.label)
                    }
                }
            },
            dismissButton = {
                V2TextButton(
                    onClick = { showDialog = false },
                    modifier = Modifier.heightIn(min = LedgerSize.touchTarget)
                ) {
                    Text(res.getString(R.string.detail_close), color = palette.text, style = LedgerType.label)
                }
            }
        )
    }

    V2Card(
        palette = palette,
        action = Modifier.clickable(
            onClickLabel = v2DetailRowClickLabel(dialogKind, res),
            role = Role.Button
        ) {
            showDialog = true
        },
        contentPadding = PaddingValues(LedgerSpace.md)
    ) {
        val fontScale = LocalDensity.current.fontScale
        val stacked = shouldStackDashboardHeroValues(fontScale, LocalConfiguration.current.screenWidthDp) ||
            (cost?.length ?: 0) > 12
        Row(verticalAlignment = Alignment.CenterVertically) {
            // 固定大小的装饰缩写在大字号时容易裁切，优先把宽度让给完整来源名。
            if (fontScale < 1.5f) {
                V2SourceTile(palette, toolName, palette.tokens.chartSlot(toolChartSlot(detail.tool)))
                Spacer(Modifier.width(LedgerSpace.md))
            }
            Column(Modifier.weight(1f)) {
                Text(
                    "$toolName · ${detail.model}",
                    color = palette.text,
                    style = LedgerType.titleS,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    res.getString(
                        R.string.detail_time_and_device,
                        recordTime(detail.timestamp, spansDays, res.getString(R.string.detail_current_progress)),
                        detail.machineId
                    ),
                    color = palette.muted,
                    style = LedgerType.meta,
                    // 留出长设备名后缀的换行空间；超长标识仍由详情展示全文。
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (!stacked) {
                Spacer(Modifier.width(LedgerSpace.sm))
                Column(horizontalAlignment = Alignment.End) {
                    DetailTotals(palette, tokenDisplayMode, compactTotal, cost)
                }
            }
        }
        if (stacked) {
            Spacer(Modifier.height(LedgerSpace.sm))
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(LedgerSpace.md),
                verticalArrangement = Arrangement.spacedBy(LedgerSpace.xs)
            ) {
                DetailTotals(palette, tokenDisplayMode, compactTotal, cost)
            }
        }
        Spacer(Modifier.height(LedgerSpace.sm))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(LedgerSpace.md),
            verticalArrangement = Arrangement.spacedBy(LedgerSpace.xs)
        ) {
            val input = remember(detail.inputTokens) { v2FormatTokens(detail.inputTokens) }
            val output = remember(detail.outputTokens) { v2FormatTokens(detail.outputTokens) }
            val cached = remember(detail.cachedTokens) { v2FormatTokens(detail.cachedTokens) }
            Text(res.getString(R.string.detail_tokens_input, input), color = palette.muted, style = LedgerType.caption)
            Text(res.getString(R.string.detail_tokens_output, output), color = palette.muted, style = LedgerType.caption)
            Text(res.getString(R.string.detail_tokens_cached, cached), color = palette.muted, style = LedgerType.caption)
            requestLabel?.let { Text(it, color = palette.muted, style = LedgerType.caption) }
        }
    }
}

@Composable
private fun DetailTotals(
    palette: MobileV2Palette,
    mode: TokenDisplayMode,
    total: String,
    cost: String?
) {
    val res = LocalContext.current.resources
    Text(
        total,
        color = palette.text,
        style = LedgerType.numS,
        modifier = Modifier.clearAndSetSemantics {
            contentDescription = res.getString(R.string.detail_token_total_a11y, mode.renderLabel(res), total)
        }
    )
    if (cost != null) {
        Text(
            cost,
            color = palette.muted,
            style = LedgerType.meta,
            modifier = Modifier.clearAndSetSemantics {
                contentDescription = res.getString(R.string.detail_cost_a11y, cost)
            }
        )
    }
}

/** 够宽时值右对齐；单行放不下则自然换到下一行，不截断数字或完整标识。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DetailField(palette: MobileV2Palette, label: String, value: String) {
    FlowRow(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { },
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(label, modifier = Modifier.padding(end = LedgerSpace.sm), color = palette.muted, style = LedgerType.body)
        Text(value.ifBlank { stringResource(R.string.common_unavailable) }, color = palette.text, style = LedgerType.label)
    }
}
