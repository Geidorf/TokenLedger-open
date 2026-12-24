package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selectableGroup
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Segment
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SegmentedToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.foundation.observeChoiceBounds
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2MarkerSlot
import com.jeidorf.tokenledger.mobile.ui.foundation.tokenModeToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Blend
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.renderLabel
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R

/**
 * 页签条现在的画面：选中 [selected]，下划线滑到第几格（[marker]），每一格的字亮到几成（[lit]）。
 *
 * 每个子页的列表里各有一条页签条，新的一页刚挂上时它无从知道上一格在哪；把这份状态提到列表外面
 * （[LocalV2InsightStripMotion]），下划线就是真的从旧的一格滑过去。
 */
internal data class V2InsightStripMotion(
    val selected: InsightPane,
    val marker: State<Float>,
    val lit: List<State<Float>>
)

/** 没有提供、或说的不是这一格（正在离开的那一页）时，页签条自己管自己。 */
internal val LocalV2InsightStripMotion = compositionLocalOf<V2InsightStripMotion?> { null }

@Composable
internal fun rememberV2InsightStripMotion(palette: MobileV2Palette, selected: InsightPane): V2InsightStripMotion {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val panes = InsightPane.entries
    return V2InsightStripMotion(
        selected = selected,
        marker = rememberV2MarkerSlot(palette, panes.indexOf(selected), panes.size),
        lit = panes.map { pane ->
            animateFloatAsState(
                targetValue = if (pane == selected) 1f else 0f,
                animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, motion),
                label = "insightTabLit"
            )
        }
    )
}

/**
 * 用量子页签（重构方案 v2）：下划线页签——一整行文字，选中项正文色加粗，下方一条 2dp 指示线
 * 滑到选中项，整行底部一条发丝分隔线。
 *
 * 各项等分整行宽度、永远一行；每项至少 48dp 高，文字放不下时先换成两行，不截断。
 * 语义是一组单选（`selectableGroup` + 每项 `selected` / `stateDescription`），角色 [Role.Tab]，
 * 与底部导航一致；`onBounds` 按 `pane-<名称>` 上报每项的位置，供几何稳定性测试使用。
 */
@Composable
internal fun V2InsightStrip(
    palette: MobileV2Palette,
    selected: InsightPane,
    onSelect: (InsightPane) -> Unit,
    enabled: Boolean = true,
    onBounds: ((String, List<Int>) -> Unit)? = null
) {
    val tokens = palette.tokens
    val panes = InsightPane.entries
    val motion = LocalV2InsightStripMotion.current?.takeIf { it.selected == selected }
        ?: rememberV2InsightStripMotion(palette, selected)
    val divider = tokens.divider
    val indicator = tokens.text
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .semantics { selectableGroup() }
            .drawBehind {
                val line = LedgerStroke.hairline.toPx()
                drawRect(divider, topLeft = Offset(0f, size.height - line), size = Size(size.width, line))
                val slotWidth = size.width / panes.size
                val barWidth = minOf(INSIGHT_TAB_INDICATOR_WIDTH.toPx(), slotWidth)
                val barHeight = INSIGHT_TAB_INDICATOR_HEIGHT.toPx()
                drawRoundRect(
                    color = indicator,
                    topLeft = Offset(
                        slotWidth * motion.marker.value + (slotWidth - barWidth) / 2f,
                        size.height - barHeight
                    ),
                    size = Size(barWidth, barHeight),
                    cornerRadius = CornerRadius(barHeight / 2f)
                )
            }
    ) {
        panes.forEachIndexed { index, pane ->
            val active = pane == selected
            // `semantics { }` 不是 composable 上下文（ADR-ARCH-272）。
            val selectedWord = LocalContext.current.resources.getString(R.string.common_selected)
            val unselectedWord = LocalContext.current.resources.getString(R.string.common_unselected)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = V2_TOUCH_TARGET)
                    .observeChoiceBounds("pane-${pane.labelRes}", onBounds)
                    .clickable(enabled = enabled, role = Role.Tab) { onSelect(pane) }
                    .semantics {
                        this.selected = active
                        stateDescription = if (active) selectedWord else unselectedWord
                    }
                    .padding(horizontal = LedgerSpace.xs, vertical = LedgerSpace.sm),
                contentAlignment = Alignment.Center
            ) {
                V2InsightTabLabel(palette, stringResource(pane.labelRes), active, motion.lit[index])
            }
        }
    }
}

/** 单独成一个组合函数：字色渐变的那几帧只重组这一个字，不带着整行。 */
@Composable
private fun V2InsightTabLabel(palette: MobileV2Palette, text: String, active: Boolean, lit: State<Float>) {
    Text(
        text,
        color = v2Blend(palette.tokens.muted, palette.tokens.text, lit.value),
        style = LedgerType.label,
        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
        textAlign = TextAlign.Center,
        maxLines = 2
    )
}

/** 下划线指示器：宽度对齐两字页签的文字宽度，高 2dp。 */
private val INSIGHT_TAB_INDICATOR_WIDTH = 28.dp
private val INSIGHT_TAB_INDICATOR_HEIGHT = 2.dp

@Composable
internal fun V2MetricModeToggle(
    palette: MobileV2Palette,
    current: ReportMetricMode,
    onBounds: ((String, List<Int>) -> Unit)? = null,
    enabled: Boolean = true,
    onChange: (ReportMetricMode) -> Unit
) {
    V2SegmentedToggle(
        palette = palette,
        options = ReportMetricMode.entries.map { mode ->
            V2Segment(
                value = mode,
                label = mode.renderLabel(LocalContext.current.resources),
                contentDescription = stringResource(R.string.controls_view_suffix, mode.renderLabel(LocalContext.current.resources)),
                activeContent = palette.blue,
                activeContainer = palette.blueSoft
            )
        },
        selected = current,
        onSelect = onChange,
        // 宽度交给 V2SegmentedToggle 自己按最宽文案算；这里再写死就会截断文案。
        enabled = enabled,
        boundsKeyPrefix = "metric",
        onBounds = onBounds
    )
}

@Composable
internal fun V2CurrencyToggle(
    palette: MobileV2Palette,
    current: CurrencyUnit,
    onBounds: ((String, List<Int>) -> Unit)? = null,
    enabled: Boolean = true,
    onChange: (CurrencyUnit) -> Unit
) {
    V2SegmentedToggle(
        palette = palette,
        options = CurrencyUnit.entries.map { unit ->
            V2Segment(
                value = unit,
                label = unit.symbol,
                contentDescription = LocalContext.current.resources.getString(
                    R.string.controls_currency_suffix,
                    LocalContext.current.resources.getString(unit.labelRes)
                ),
                activeContent = palette.blue,
                activeContainer = palette.blueSoft
            )
        },
        selected = current,
        onSelect = onChange,
        // 触达下限已经是控件自己的兜底，这里不必也不该再写死。
        enabled = enabled,
        boundsKeyPrefix = "currency",
        onBounds = onBounds
    )
}

@Composable
internal fun V2TokenModeToggle(
    palette: MobileV2Palette,
    current: TokenDisplayMode,
    onChange: (TokenDisplayMode) -> Unit
) {
    androidx.compose.foundation.layout.Row(
        Modifier.heightIn(min = 48.dp).tokenModeToggle(
            current,
            onChange,
            LocalContext.current.resources
        ),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text("${current.renderLabel(LocalContext.current.resources)} Token", color = palette.blue, fontSize = LedgerFont.body)
        Icon(Icons.Default.SwapHoriz, null, tint = palette.blue, modifier = Modifier.size(V2_ICON_INLINE))
    }
}
