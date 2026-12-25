package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.Interaction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/*
 * 按下的反馈跟着看得见的形状走：整张可点的卡交给 [V2Card] 的 `action`，卡片里的行先按 [V2_PRESS_SHAPE] 裁，
 * 内容顶着边、裁了会切掉角的用 [V2PressLayer]，分段用 [V2SegmentPress]。按钮另有缩放，见 [pressScale]。
 */

/** 卡片里可点的一行、一格：点按之前先按它裁一下，水波纹带小圆角，不露出一个直角方块。 */
internal val V2_PRESS_SHAPE = RoundedCornerShape(LedgerRadius.sm)

/**
 * 按下的反馈单独画成一层：带小圆角，不连着内容一起裁。上下各让开 [inset]。
 * 点按本身挂在外面整格上（`indication = null`），能按到的范围不随它缩小。
 */
@Composable
internal fun BoxScope.V2PressLayer(interactions: InteractionSource, inset: Dp = 0.dp) {
    Box(
        Modifier
            .matchParentSize()
            .padding(vertical = inset)
            .clip(V2_PRESS_SHAPE)
            .indication(interactions, LocalIndication.current)
    )
}

/** 分段里按下的反馈：水波纹就画在选中胶囊会落到的位置和形状里，按下去先看见会选中哪一格。 */
@Composable
internal fun BoxScope.V2SegmentPress(interactions: InteractionSource) {
    V2PressLayer(interactions, V2_SEGMENT_INSET)
}

/**
 * 界面库的按钮、芯片自带反馈，不看 [LocalIndication]。墨水屏上主题关掉了它们按下时的水波纹
 * （见 [LedgerMaterialTheme]），这里按控件看得见的 [shape] 补上停住的一层；彩屏上什么也不加。
 * 本身是深色底的控件传 [ink] = 它的字色：深色叠在深色上看不出来。
 */
@Composable
internal fun Modifier.v2StillPress(
    interactions: InteractionSource,
    shape: Shape,
    ink: Color = Color.Unspecified
): Modifier {
    val press = LocalIndication.current as? V2StillPress
    val own = remember(press, shape, ink) { press?.onControl(shape, ink) }
    return if (own == null) this else indication(interactions, own)
}

/** 深色底上那一层要浓一些才看得出。 */
private const val EINK_PRESS_ON_DARK_ALPHA = 0.3f

/**
 * 墨水屏的按下：按住时铺一层 [color]，松手立刻撤掉。水波纹是一圈圈扩散的动画，
 * 墨水屏每一帧都要刷新一次，会留残影。键盘和翻页键走到的那一块也用这层标出来；
 * 界面库的控件自己会标，它们只补按下（[pressOnly]）。
 */
internal data class V2StillPress(
    private val color: Color,
    private val shape: Shape = RectangleShape,
    private val pressOnly: Boolean = false
) : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode =
        V2StillPressNode(interactionSource, color, shape, pressOnly)

    fun onControl(shape: Shape, ink: Color): V2StillPress = V2StillPress(
        color = if (ink.isSpecified) ink.copy(alpha = EINK_PRESS_ON_DARK_ALPHA) else color,
        shape = shape,
        pressOnly = true
    )
}

private class V2StillPressNode(
    private val source: InteractionSource,
    private val color: Color,
    private val shape: Shape,
    private val pressOnly: Boolean
) : Modifier.Node(), DrawModifierNode {
    private val held = mutableSetOf<Interaction>()

    override fun onAttach() {
        coroutineScope.launch {
            source.interactions.collect { interaction ->
                when (interaction) {
                    is PressInteraction.Press -> held += interaction
                    is FocusInteraction.Focus, is HoverInteraction.Enter -> if (!pressOnly) held += interaction
                    is PressInteraction.Release -> held -= interaction.press
                    is PressInteraction.Cancel -> held -= interaction.press
                    is FocusInteraction.Unfocus -> held -= interaction.focus
                    is HoverInteraction.Exit -> held -= interaction.enter
                }
                invalidateDraw()
            }
        }
    }

    override fun onDetach() {
        held.clear()
    }

    override fun ContentDrawScope.draw() {
        drawContent()
        if (held.isNotEmpty()) drawOutline(shape.createOutline(size, layoutDirection, this), color)
    }
}
