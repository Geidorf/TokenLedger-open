package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selectableGroup
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.DashboardQuery
import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SegmentPress
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_SEGMENT_GAP
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_SEGMENT_INSET
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.foundation.drawV2SelectionPill
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Lit
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Blend
import com.jeidorf.tokenledger.mobile.ui.foundation.v2SegmentTrackHeight
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R

/**
 * 范围轨道（§4.3，「永远一行」）：按内容取宽（每项最小 48dp），不再等分挤压；轨道整体放不下时
 * 横向滚动，选中项自动滚到 28dp 渐隐之外；「自定义」是紧跟轨道右侧 8dp 的 48dp 方形按钮，
 * 生效时滑动胶囊离开轨道。
 *
 * **首帧就对（R-67 修复 P1-3）：** 各项的位置由下面的 `Layout` 在测量时写进 [V2ScrollTrack]
 * （普通数组，不是快照状态），同一帧稍后的绘制（胶囊）与摆放之前的滚入（[V2ScrollTrack.reveal]）
 * 直接读——不再等 `onGloballyPositioned` 写回快照状态、下一帧才出胶囊。胶囊坐标就是各项在轨道
 * 内容里的坐标，左右与各项对齐、上下内缩 4（轨道 10 − 4 = 胶囊 6 的同心关系，§3.4）。
 * 渐隐在绘制阶段读滚动位置：内容不溢出时一侧也不画（P2-3，首帧不再有「幽灵渐隐」）。
 */
@Composable
internal fun V2GlobalRangeControl(
    palette: MobileV2Palette,
    query: DashboardQuery,
    onSelect: (RangeKey) -> Unit,
    onRequestCustomRange: () -> Unit
) {
    val tokens = palette.tokens
    val motion = ledgerMotionEnabled(tokens.isEInk)
    val options = remember { RangeKey.entries.filter { it != RangeKey.Custom } }
    val scrollState = rememberScrollState()
    val density = LocalDensity.current
    val trackHeight = remember(density.fontScale) {
        with(density) { v2SegmentTrackHeight(LedgerType.label.lineHeight.toDp()) }
    }
    val fadePx = with(density) { V2_EDGE_FADE.toPx() }
    val trackShape = RoundedCornerShape(LedgerRadius.segmentTrack)
    val trackColor = if (tokens.isEInk) tokens.card else tokens.raised
    val customActive = query.range == RangeKey.Custom
    val selectedIndex = options.indexOf(query.range)
    val track = remember(options) { V2ScrollTrack() }
    val measurePolicy = remember(track, trackHeight) { track.rangePolicy(trackHeight) }

    // 选中的从轨道换到「自定义」按钮、或换回来，中间没有路可滑：胶囊在原处淡掉，按钮同一拍亮起来。
    val customLit = rememberV2Lit(palette, on = customActive)
    // 胶囊按「第几项」做动画（与 V2SegmentedToggle 同一手法），绘制时在相邻两项的实际位置之间插值。
    // 第一帧的目标就是当前项，直接落位；从「自定义」切回常规项时 heldSelection 仍为假，也直接落位不滑。
    var heldSelection by remember { mutableStateOf(selectedIndex >= 0) }
    val pillSlot = animateFloatAsState(
        targetValue = rememberV2Held(selectedIndex, keep = customActive).coerceAtLeast(0).toFloat(),
        animationSpec = ledgerTween(
            LedgerMotion.INDICATOR_MILLIS,
            motion && heldSelection && selectedIndex >= 0,
            easing = LedgerEasing.EaseOutExpo
        ),
        label = "rangePill"
    )
    SideEffect { heldSelection = selectedIndex >= 0 }

    // 之后换选中项：滚到两侧渐隐之外。第一帧与尺寸变化由下面的 v2RevealSlot 在摆放前直接落位，不走这里。
    LaunchedEffect(selectedIndex) { track.slideTo(selectedIndex, scrollState, fadePx, motion) }

    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Layout(
            content = {
                options.forEach { range ->
                    V2RangeOption(palette, range, query.range == range, onSelect, minHeight = trackHeight)
                }
            },
            modifier = Modifier
                // 按内容取宽、上限为剩余宽度：放得下时视口就是内容本身，按钮紧跟其后（P2-3）。
                .weight(1f, fill = false)
                .v2RevealSlot(track, selectedIndex, scrollState, fadePx)
                // 渐隐画在视口坐标里、不随内容滚动。
                .drawWithContent {
                    drawContent()
                    val (start, end) = v2EdgeFades(scrollState.value, scrollState.maxValue, fadePx)
                    val (leftFade, rightFade) = if (layoutDirection == LayoutDirection.Ltr) start to end else end to start
                    val fade = V2_EDGE_FADE.toPx().coerceAtMost(size.width / 2f)
                    if (leftFade > 0f) {
                        drawRect(
                            Brush.horizontalGradient(
                                listOf(trackColor.copy(alpha = leftFade), trackColor.copy(alpha = 0f)),
                                startX = 0f,
                                endX = fade
                            ),
                            size = Size(fade, size.height)
                        )
                    }
                    if (rightFade > 0f) {
                        drawRect(
                            Brush.horizontalGradient(
                                listOf(trackColor.copy(alpha = 0f), trackColor.copy(alpha = rightFade)),
                                startX = size.width - fade,
                                endX = size.width
                            ),
                            topLeft = Offset(size.width - fade, 0f),
                            size = Size(fade, size.height)
                        )
                    }
                }
                .horizontalScroll(scrollState)
                .semantics { selectableGroup() }
                .clip(trackShape)
                .background(trackColor)
                .then(
                    if (tokens.isEInk) Modifier.border(LedgerStroke.einkCard, tokens.outline, trackShape)
                    else Modifier
                )
                .drawBehind {
                    val shown = 1f - customLit.value
                    if (shown <= 0f) return@drawBehind
                    val pill = track.slotRect(pillSlot.value, size.height, V2_SEGMENT_INSET.toPx())
                        ?: return@drawBehind
                    val left = if (layoutDirection == LayoutDirection.Ltr) pill.left else size.width - pill.right
                    drawV2SelectionPill(tokens, Offset(left, pill.top), pill.size, alpha = shown, fill = tokens.selected)
                },
            measurePolicy = measurePolicy
        )
        Spacer(Modifier.width(LedgerSpace.sm))
        // 「自定义」按钮（§4.3）：轨道右侧独立的 48dp 方形按钮，raised 底、与轨道同圆角、日历图标；
        // 自定义生效时（胶囊离开轨道）切为 primaryContainer 底 + primary 图标。语义与旧实现
        // 同款、只换了视觉：契约「Android dashboard range and insight selectors expose one
        // selected radio option」按字面核对这一段。
        val customShape = RoundedCornerShape(LedgerRadius.segmentTrack)
        val custom = customLit.value
        // `semantics { }` 不是 composable 上下文（ADR-ARCH-272）。
        val selectedWord = LocalContext.current.resources.getString(R.string.common_selected)
        val unselectedWord = LocalContext.current.resources.getString(R.string.common_unselected)
        Box(
            modifier = Modifier
                .size(48.dp)
                .clip(customShape)
                .background(v2Blend(tokens.raised, tokens.primaryContainer, custom))
                .then(
                    when {
                        // 墨水屏：不分选中态、常驻 1.5dp 黑边（与轨道同款），本身就是非颜色线索。
                        tokens.isEInk -> Modifier.border(LedgerStroke.einkCard, tokens.outline, customShape)
                        // 选中的非颜色线索（root 决定 R-18）：旧实现是 IconButton 外挂 1dp `palette.blue`
                        // 描边，这里换成同色的直角描边——按钮本身不参与滑动胶囊，仍要单独钉住这一条。
                        custom > 0f -> Modifier.border(LedgerStroke.hairline, tokens.primary.copy(alpha = custom), customShape)
                        else -> Modifier
                    }
                )
                .clickable(onClickLabel = stringResource(R.string.range_custom_date)) { onRequestCustomRange() }
                .semantics {
                    selected = query.range == RangeKey.Custom
                    role = Role.RadioButton
                    stateDescription = if (query.range == RangeKey.Custom) selectedWord else unselectedWord
                },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                Icons.Default.CalendarMonth,
                contentDescription = stringResource(R.string.range_custom),
                tint = v2Blend(tokens.muted, tokens.primary, custom)
            )
        }
    }
}

/** 范围轨道的排法（§4.3）：左右内缩 4、项间距 4，各项按内容取宽（最小 48dp 由 [V2RangeOption] 保证）、高度等于轨道高。 */
private fun V2ScrollTrack.rangePolicy(trackHeight: Dp) = MeasurePolicy { measurables, _ ->
    val height = trackHeight.roundToPx()
    val placeables = measurables.map { it.measure(Constraints(minHeight = height, maxHeight = height)) }
    val offsets = v2RangeOptionStarts(
        placeables.map { it.width },
        inset = V2_SEGMENT_INSET.roundToPx(),
        gap = V2_SEGMENT_GAP.roundToPx()
    )
    val width = offsets.last()
    record(
        starts = FloatArray(placeables.size) { offsets[it].toFloat() },
        widths = FloatArray(placeables.size) { placeables[it].width.toFloat() },
        content = width.toFloat()
    )
    layout(width, height) {
        placeables.forEachIndexed { index, placeable -> placeable.placeRelative(offsets[index], 0) }
    }
}

/** 各项的起始坐标（末位附带内容总宽）：`inset` + 前面各项宽 + 间距，最后再加一个 `inset`。 */
internal fun v2RangeOptionStarts(widths: List<Int>, inset: Int, gap: Int): List<Int> {
    val starts = ArrayList<Int>(widths.size + 1)
    var x = inset
    widths.forEachIndexed { index, width ->
        starts += x
        x += width + if (index < widths.lastIndex) gap else 0
    }
    starts += x + inset
    return starts
}

/**
 * 范围轨道里的一格：按内容取宽（文字自然宽度 + 左右 [LedgerSpace.sm]），不写死、不等分，
 * 至少 48dp（§4.3「每项最小 48dp」、§6.3 触达下限，R-67 修复 P2-1），所以永远单行、永远不需要缩字
 * 或折行：压窄只会发生在等分宽度的轨道（`V2SegmentedToggle`），这里结构上就不会走到 R-40 的
 * 折行分支。背景与滑动胶囊由 [V2GlobalRangeControl] 统一画，这一格只负责文字、点击与语义；
 * [minHeight] 与轨道可见高度同值，由调用方算一次传下来，不重复计算。
 */
@Composable
internal fun V2RangeOption(
    palette: MobileV2Palette,
    range: RangeKey,
    active: Boolean,
    onSelect: (RangeKey) -> Unit,
    minHeight: Dp,
    modifier: Modifier = Modifier
) {
    // `semantics { }` 不是 composable 上下文（ADR-ARCH-272）。
    val selectedWord = LocalContext.current.resources.getString(R.string.common_selected)
    val unselectedWord = LocalContext.current.resources.getString(R.string.common_unselected)
    val tokens = palette.tokens
    val motion = ledgerMotionEnabled(tokens.isEInk)
    val content by key(palette) {
        animateColorAsState(
            targetValue = if (active) tokens.onSelected else tokens.muted,
            animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, motion),
            label = "rangeOptionContent"
        )
    }
    val press = remember { MutableInteractionSource() }
    Box(
        modifier = modifier
            .widthIn(min = V2_TOUCH_TARGET)
            .heightIn(min = minHeight)
            .clickable(
                press,
                indication = null,
                onClickLabel = if (active) null else LocalContext.current.resources.getString(
                    R.string.range_switch_to,
                    LocalContext.current.resources.getString(range.labelRes)
                )
            ) { onSelect(range) }
            .semantics {
                this.selected = active
                role = Role.RadioButton
                stateDescription = if (active) selectedWord else unselectedWord
            },
        contentAlignment = Alignment.Center
    ) {
        V2SegmentPress(press)
        Text(
            LocalContext.current.resources.getString(range.labelRes),
            modifier = Modifier.padding(horizontal = LedgerSpace.sm),
            color = content,
            fontSize = LedgerFont.label,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Visible
        )
    }
}
