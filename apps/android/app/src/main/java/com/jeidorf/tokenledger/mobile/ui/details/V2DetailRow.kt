package com.jeidorf.tokenledger.mobile.ui.details

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import com.jeidorf.tokenledger.mobile.CostPrecision
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LogHistoryItem
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.VALUE_UNAVAILABLE
import com.jeidorf.tokenledger.mobile.detailRequestCountLabel
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.formatCostForDisplay
import com.jeidorf.tokenledger.mobile.shortTime
import com.jeidorf.tokenledger.mobile.shouldStackDashboardHeroValues
import com.jeidorf.tokenledger.mobile.toolChartSlot
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSize
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.sources.V2SourceTile
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens

private const val DetailIdentityMaxLines = 3
private const val DetailIdentitySeparators = "-_/\\"

private fun Char.isLatinIdentityPart(): Boolean = this in 'A'..'Z' || this in 'a'..'z' || this in '0'..'9'

private fun String.isDeviceIdentityBreak(offset: Int): Boolean =
    offset > 1 && offset < length && this[offset - 1] in DetailIdentitySeparators &&
        this[offset - 2].isLatinIdentityPart() && this[offset].isLatinIdentityPart()

// 不重排包含表意字符、emoji、双向控制或其它标点的标识；让系统原样换行。
private fun String.canMeasureDeviceIdentityBreak(): Boolean =
    all { it.isLatinIdentityPart() || it in DetailIdentitySeparators } &&
        (2 until length).any(::isDeviceIdentityBreak)

private fun firstIdentityWordSplit(layout: TextLayoutResult, deviceStart: Int): Int? {
    val text = layout.layoutInput.text.text
    return (1 until layout.lineCount).firstNotNullOfOrNull { line ->
        val offset = layout.getLineStart(line)
        offset.takeIf {
            it > deviceStart && it < text.length &&
                text[it - 1].isLatinIdentityPart() && text[it].isLatinIdentityPart()
        }
    }
}

// 只在真实排版拆词时试一次已有分隔符；不改原标识，超长或无法改善就沿用原排版。
private fun measuredDeviceIdentity(
    original: String,
    deviceStart: Int,
    measure: (String) -> TextLayoutResult
): String {
    val before = measure(original)
    if (before.hasVisualOverflow) return original
    val split = firstIdentityWordSplit(before, deviceStart) ?: return original
    val minimum = maxOf(deviceStart, before.getLineStart(before.getLineForOffset(split - 1)))
    val breakBefore = (split downTo minimum + 1).firstOrNull(original::isDeviceIdentityBreak)
        ?: return original
    val candidate = original.substring(0, breakBefore) + "\n" + original.substring(breakBefore)
    val after = measure(candidate)
    if (after.hasVisualOverflow || after.lineCount > before.lineCount ||
        firstIdentityWordSplit(after, deviceStart) != null) return original
    val lastLine = after.lineCount - 1
    val visibleEnd = after.getLineEnd(lastLine, visibleEnd = true)
    if (visibleEnd != candidate.length || after.isLineEllipsized(lastLine)) return original
    val tail = candidate.substring(after.getLineStart(lastLine), visibleEnd).trim()
    return if (tail.length == 1 && tail[0].isLatinIdentityPart()) original else candidate
}

@Composable
private fun DetailIdentityMetadata(time: String, machineId: String, color: Color) {
    val prefix = "$time · "
    val original = prefix + machineId
    val style = remember(color) { LedgerType.meta.copy(color = color) }
    val render: @Composable (String) -> Unit = { displayed ->
        Text(
            displayed,
            modifier = if (displayed == original) Modifier else Modifier.semantics {
                text = AnnotatedString(original)
            },
            style = style,
            softWrap = true,
            maxLines = DetailIdentityMaxLines,
            overflow = TextOverflow.Ellipsis
        )
    }
    if (!remember(machineId) { machineId.canMeasureDeviceIdentityBreak() }) {
        render(original)
    } else {
        BoxWithConstraints {
            val measurer = rememberTextMeasurer(cacheSize = 2)
            // Box 默认不给子元素传递最小约束；Text 与探测同用盒子的可用上限。
            val bounds = Constraints(maxWidth = constraints.maxWidth, maxHeight = constraints.maxHeight)
            val displayed = remember(original, prefix, style, bounds, measurer) {
                if (!bounds.hasBoundedWidth || bounds.maxWidth == 0) original
                else measuredDeviceIdentity(original, prefix.length) { value ->
                    measurer.measure(
                        text = value,
                        style = style,
                        softWrap = true,
                        overflow = TextOverflow.Ellipsis,
                        maxLines = DetailIdentityMaxLines,
                        constraints = bounds
                    )
                }
            }
            render(displayed)
        }
    }
}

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

internal fun v2DetailDialogTitle(granularity: String): String =
    if (v2DetailIsCloudAggregate(granularity)) "小时聚合记录" else "会话详情"

/** 云端小时聚合行没有单次会话概念，用说明句代替会话 ID；本机真实会话保持原样（返回 null）。 */
internal fun v2DetailAggregateNotice(granularity: String): String? =
    if (v2DetailIsCloudAggregate(granularity)) "云端按小时聚合，不含单次会话" else null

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
internal fun v2DetailRowClickLabel(granularity: String): String =
    "打开${v2DetailDialogTitle(granularity)}"

// 列表与弹窗共用一份可见文本。隐藏时连读屏树都不构造费用节点。
internal fun detailCostText(cost: Double?, masked: Boolean, currency: CurrencyUnit): String? =
    if (masked) null else formatCostForDisplay(cost, currency = currency, precision = CostPrecision.Record)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun V2DetailRow(
    palette: MobileV2Palette,
    detail: LogHistoryItem,
    tokenDisplayMode: TokenDisplayMode,
    granularity: String = "hour",
    onFilterSession: ((String) -> Unit)? = null
) {
    val costMasked = LocalCostMaskEnabled.current
    val currency = LocalDashboardCurrency.current
    val cost = remember(detail.cost, costMasked, currency) { detailCostText(detail.cost, costMasked, currency) }
    val total = displayedHistoryTokenCount(tokenDisplayMode, detail)
    val compactTotal = remember(total) { v2FormatTokens(total) }
    val requestLabel = remember(detail.requests) { detailRequestCountLabel(detail.requests) }
    var showDialog by remember(detail.id, detail.timestamp, granularity) { mutableStateOf(false) }

    if (showDialog) {
        AlertDialog(
            onDismissRequest = { showDialog = false },
            containerColor = palette.tokens.popover,
            title = { Text(v2DetailDialogTitle(granularity), color = palette.text, style = LedgerType.titleM) },
            text = {
                // 只滚动内容。窄屏、横屏或超长标识不应把关闭按钮推到屏幕外。
                Column(
                    modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(LedgerSpace.sm)
                ) {
                    v2DetailAggregateNotice(granularity)?.let {
                        Text(it, color = palette.muted, style = LedgerType.meta)
                    }
                    Column(Modifier.semantics(mergeDescendants = true) { }) {
                        Text("${tokenDisplayMode.label} Token", color = palette.muted, style = LedgerType.meta)
                        Text(v2FormatNumber(total), color = palette.text, style = LedgerType.numM)
                    }
                    DetailField(palette, "输入", v2FormatNumber(detail.inputTokens))
                    DetailField(palette, "输出", v2FormatNumber(detail.outputTokens))
                    if (tokenDisplayMode == TokenDisplayMode.All) {
                        DetailField(palette, "有效（输入 + 输出）", v2FormatNumber(detail.effectiveTokens))
                    }
                    val cacheLabel = if (tokenDisplayMode == TokenDisplayMode.All) "缓存" else "缓存（不计入有效）"
                    DetailField(palette, cacheLabel, v2FormatNumber(detail.cachedTokens))
                    cost?.let { DetailField(palette, "预估费用", it) }
                    HorizontalDivider(color = palette.divider)
                    // 保留原始桶日期和时区；不把云端时间无提示地换算成手机时间。
                    DetailField(palette, "时间", detail.timestamp)
                    DetailField(palette, "工具", detail.tool)
                    DetailField(palette, "模型", detail.model)
                    DetailField(palette, "设备", detail.machineId)
                    requestLabel?.let { DetailField(palette, "记录数", v2FormatNumber(detail.requests)) }
                    if (!v2DetailIsCloudAggregate(granularity)) {
                        DetailField(palette, "会话 ID", detail.sessionId)
                    }
                }
            },
            confirmButton = {
                if (v2DetailShowSessionFilter(granularity, detail.sessionId, onFilterSession != null)) {
                    TextButton(
                        onClick = {
                            showDialog = false
                            onFilterSession?.invoke(detail.sessionId)
                        },
                        modifier = Modifier.heightIn(min = LedgerSize.touchTarget)
                    ) {
                        Text("按此会话过滤", color = palette.blue, style = LedgerType.label)
                    }
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { showDialog = false },
                    modifier = Modifier.heightIn(min = LedgerSize.touchTarget)
                ) {
                    Text("关闭", color = palette.text, style = LedgerType.label)
                }
            }
        )
    }

    V2Card(
        palette = palette,
        modifier = Modifier.clickable(
            onClickLabel = v2DetailRowClickLabel(granularity),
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
                V2SourceTile(palette, detail.tool, palette.tokens.chartSlot(toolChartSlot(detail.tool)))
                Spacer(Modifier.width(LedgerSpace.md))
            }
            Column(Modifier.weight(1f)) {
                Text(
                    "${detail.tool} · ${detail.model}",
                    color = palette.text,
                    style = LedgerType.titleS,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                DetailIdentityMetadata(shortTime(detail.timestamp), detail.machineId, palette.muted)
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
            Text("输入 $input", color = palette.muted, style = LedgerType.caption)
            Text("输出 $output", color = palette.muted, style = LedgerType.caption)
            Text("缓存 $cached", color = palette.muted, style = LedgerType.caption)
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
    Text(
        total,
        color = palette.text,
        style = LedgerType.numS,
        modifier = Modifier.clearAndSetSemantics { contentDescription = "${mode.label} Token $total" }
    )
    if (cost != null) {
        Text(
            cost,
            color = palette.muted,
            style = LedgerType.meta,
            modifier = Modifier.clearAndSetSemantics { contentDescription = "预估费用$cost" }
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
        Text(value.ifBlank { VALUE_UNAVAILABLE }, color = palette.text, style = LedgerType.label)
    }
}
