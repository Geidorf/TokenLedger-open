package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.toRect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selectableGroup
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.foundation.observeChoiceBounds
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2MarkerSlot
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Blend
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import kotlin.math.roundToInt
import kotlin.math.sign

/**
 * 页签条现在的画面：选中 [selected]，下划线滑到第几格（[marker]），每一格的字亮到几成（[lit]），
 * 放不下时滚到哪（[scroll]、[track]）。
 *
 * 每个子页的列表里各有一条页签条，新的一页刚挂上时它无从知道上一格在哪；把这份状态提到列表外面
 * （[LocalV2InsightStripMotion]），下划线就是真的从旧的一格滑过去，整行也从眼前的位置接着滚。
 */
internal data class V2InsightStripMotion(
    val selected: InsightPane,
    val marker: State<Float>,
    val lit: List<State<Float>>,
    val scroll: ScrollState,
    val track: V2ScrollTrack
) {
    /** 正在离开的那一页手里的这一份：停在它离开时的样子，接下来怎么滑、怎么滚是新的一页的事。 */
    fun parkedAt(pane: InsightPane): V2InsightStripMotion = V2InsightStripMotion(
        selected = pane,
        marker = mutableFloatStateOf(InsightPane.entries.indexOf(pane).toFloat()),
        lit = InsightPane.entries.map { mutableFloatStateOf(if (it == pane) 1f else 0f) },
        scroll = ScrollState(Snapshot.withoutReadObservation { scroll.value }),
        track = track.copy()
    )
}

/** 没有提供时页签条自己管自己；说的不是这一格，是这一页正在离开（[V2InsightStripMotion.parkedAt]）。 */
internal val LocalV2InsightStripMotion = compositionLocalOf<V2InsightStripMotion?> { null }

/** [present]：页签条此刻在不在屏上。离开「用量」再回来不算换页签，下划线和整行都直接就位，不补滑一次。 */
@Composable
internal fun rememberV2InsightStripMotion(
    palette: MobileV2Palette,
    selected: InsightPane,
    present: Boolean = true
): V2InsightStripMotion {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val panes = InsightPane.entries
    val index = panes.indexOf(selected)
    val scroll = rememberScrollState()
    val track = remember { V2ScrollTrack() }
    track.shown(present)
    val fade = with(LocalDensity.current) { V2_EDGE_FADE.toPx() }
    LaunchedEffect(index) { track.slideTo(index, scroll, fade, motion) }
    return key(present) {
        V2InsightStripMotion(
            selected = selected,
            marker = rememberV2MarkerSlot(palette, index, panes.size),
            lit = panes.map { pane ->
                animateFloatAsState(
                    targetValue = if (pane == selected) 1f else 0f,
                    animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, motion),
                    label = "insightTabLit"
                )
            },
            scroll = scroll,
            track = track
        )
    }
}

/**
 * 用量子页签（重构方案 v2）：下划线页签——一整行文字，选中项正文色加粗，下方一条 2dp 指示线
 * 滑到选中项，整行底部一条发丝分隔线。
 *
 * 永远一行，不缩字、不截断、不把一个词拆成两行；每项至少 48dp 见方。放得下时铺满整行，词与词之间的空一样宽
 * （中文都是两个字，也就是等分）；英文在窄屏上、或者字号放大后放不下，就横向滚动，和范围轨道同一套手法：
 * 还能滚的一侧渐隐，选中项自动滚到渐隐之外。各格多宽见 [v2InsightTabWidths]。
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
    val shared = LocalV2InsightStripMotion.current
    val motion = when {
        shared == null -> rememberV2InsightStripMotion(palette, selected)
        shared.selected == selected -> shared
        else -> remember(shared.track, selected) { shared.parkedAt(selected) }
    }
    val track = motion.track
    val labels = panes.map { stringResource(it.labelRes) }
    val measurer = rememberTextMeasurer()
    // 一律按选中的字重量：选中会加粗，按眼前的样子量的话，换一次选择各格就要跟着变宽变窄。
    val texts = remember(labels, measurer) {
        labels.map { measurer.measure(it, INSIGHT_TAB_TYPE.copy(fontWeight = FontWeight.SemiBold), softWrap = false).size.width }
    }
    val measurePolicy = remember(track, texts) { track.tabsPolicy(texts) }
    val fade = with(LocalDensity.current) { V2_EDGE_FADE.toPx() }
    val divider = tokens.divider
    val indicator = tokens.text
    Layout(
        content = {
            panes.forEachIndexed { index, pane ->
                val active = pane == selected
                // `semantics { }` 不是 composable 上下文（ADR-ARCH-272）。
                val selectedWord = LocalContext.current.resources.getString(R.string.common_selected)
                val unselectedWord = LocalContext.current.resources.getString(R.string.common_unselected)
                Box(
                    modifier = Modifier
                        .heightIn(min = V2_TOUCH_TARGET)
                        .observeChoiceBounds("pane-${pane.labelRes}", onBounds)
                        .clip(V2_PRESS_SHAPE)
                        .clickable(enabled = enabled, role = Role.Tab) { onSelect(pane) }
                        .semantics {
                            this.selected = active
                            stateDescription = if (active) selectedWord else unselectedWord
                        }
                        .padding(horizontal = LedgerSpace.xs, vertical = LedgerSpace.sm),
                    contentAlignment = Alignment.Center
                ) {
                    V2InsightTabLabel(palette, labels[index], active, motion.lit[index])
                }
            }
        },
        modifier = Modifier
            .fillMaxWidth()
            .semantics { selectableGroup() }
            .drawBehind {
                val line = LedgerStroke.hairline.toPx()
                drawRect(divider, topLeft = Offset(0f, size.height - line), size = Size(size.width, line))
            }
            .fadeScrolledEdges(motion.scroll, mask = indicator)
            .v2RevealSlot(track, panes.indexOf(selected), motion.scroll, fade)
            .horizontalScroll(motion.scroll)
            .drawBehind {
                val barHeight = INSIGHT_TAB_INDICATOR_HEIGHT.toPx()
                val slot = track.slotRect(motion.marker.value, size.height) ?: return@drawBehind
                val barWidth = minOf(INSIGHT_TAB_INDICATOR_WIDTH.toPx(), slot.width)
                val start = slot.left + (slot.width - barWidth) / 2f
                drawRoundRect(
                    color = indicator,
                    topLeft = Offset(
                        if (layoutDirection == LayoutDirection.Ltr) start else size.width - start - barWidth,
                        size.height - barHeight
                    ),
                    size = Size(barWidth, barHeight),
                    cornerRadius = CornerRadius(barHeight / 2f)
                )
            },
        measurePolicy = measurePolicy
    )
}

/** 单独成一个组合函数：字色渐变的那几帧只重组这一个字，不带着整行。 */
@Composable
private fun V2InsightTabLabel(palette: MobileV2Palette, text: String, active: Boolean, lit: State<Float>) {
    Text(
        text,
        color = v2Blend(palette.tokens.muted, palette.tokens.text, lit.value),
        style = INSIGHT_TAB_TYPE,
        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
        textAlign = TextAlign.Center,
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Visible
    )
}

/** 页签的字；选中的加粗，量宽度时一律按加粗的量。 */
private val INSIGHT_TAB_TYPE = LedgerType.label

/** 下划线指示器：宽度对齐两字页签的文字宽度，高 2dp。 */
private val INSIGHT_TAB_INDICATOR_WIDTH = 28.dp
private val INSIGHT_TAB_INDICATOR_HEIGHT = 2.dp

/**
 * 按 [v2InsightTabWidths] 摆成一行。外面是横向滚动，所以最大宽度不限，最小宽度就是视口。
 * 取整和 `Row` 的 `weight` 同一算法：各格四舍五入，差的几个像素从头几格补；下划线按没取整的位置画。
 */
private fun V2ScrollTrack.tabsPolicy(texts: List<Int>) = MeasurePolicy { measurables, constraints ->
    val widths = v2InsightTabWidths(
        texts = texts,
        viewport = constraints.minWidth,
        tight = LedgerSpace.xs.roundToPx(),
        roomy = LedgerSpace.sm.roundToPx(),
        touch = V2_TOUCH_TARGET.roundToPx()
    )
    val content = widths.sum()
    var spare = content.roundToInt() - widths.sumOf { it.roundToInt() }
    val placeables = measurables.mapIndexed { index, tab ->
        val unit = spare.sign
        spare -= unit
        tab.measure(Constraints.fixedWidth(widths[index].roundToInt() + unit))
    }
    var start = 0f
    record(
        starts = FloatArray(widths.size) { index -> start.also { start += widths[index] } },
        widths = widths,
        content = content
    )
    layout(content.roundToInt(), placeables.maxOf { it.height }) {
        var x = 0
        placeables.forEach { tab ->
            tab.placeRelative(x, 0)
            x += tab.width
        }
    }
}

/**
 * 页签条里各格多宽（px）。[texts] 是各页签加粗时的字宽，每格至少 [touch]。
 *
 * 字的两边各留得出 [tight] 就全放在一行里，多出来的平分给各格；留不出就比视口宽，由外面横向滚动，
 * 这时不必再省地方，两边各留 [roomy]。
 */
internal fun v2InsightTabWidths(texts: List<Int>, viewport: Int, tight: Int, roomy: Int, touch: Int): FloatArray {
    fun widths(room: Int) = texts.map { maxOf(it + 2 * room, touch) }
    val packed = widths(tight)
    val spare = viewport - packed.sum()
    if (spare < 0) return widths(roomy).let { free -> FloatArray(free.size) { free[it].toFloat() } }
    return FloatArray(packed.size) { packed[it] + spare / packed.size.toFloat() }
}

/**
 * 还能往哪边滚，哪边的 [V2_EDGE_FADE] 渐隐（[v2EdgeFades]）。淡的是页签自己，底下是什么颜色都对，
 * 底边的发丝线也不断开；不溢出时不多画一层。绘制阶段读滚动位置。[mask] 只用它的不透明度，是什么颜色都一样。
 */
private fun Modifier.fadeScrolledEdges(scroll: ScrollState, mask: Color): Modifier = drawWithContent {
    val fade = V2_EDGE_FADE.toPx()
    val (start, end) = v2EdgeFades(scroll.value, scroll.maxValue, fade)
    if (start == 0f && end == 0f) {
        drawContent()
        return@drawWithContent
    }
    val (left, right) = if (layoutDirection == LayoutDirection.Ltr) start to end else end to start
    val stop = (fade / size.width).coerceAtMost(0.5f)
    val canvas = drawContext.canvas
    canvas.saveLayer(size.toRect(), Paint())
    drawContent()
    drawRect(
        Brush.horizontalGradient(
            0f to mask.copy(alpha = 1f - left),
            stop to mask,
            1f - stop to mask,
            1f to mask.copy(alpha = 1f - right)
        ),
        blendMode = BlendMode.DstIn
    )
    canvas.restore()
}
