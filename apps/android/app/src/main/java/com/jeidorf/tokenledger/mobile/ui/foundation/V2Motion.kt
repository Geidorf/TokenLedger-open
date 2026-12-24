package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToDown
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween

/*
 * 状态变化的共用写法（设计文档 §5）。同一种变化只有一处实现，时长与曲线都在这里定，调用方不再各写一份。
 * 每一样都随时能反向：从眼前的位置接着走；关掉动画（系统设置、墨水屏）时同一帧就是终态。
 */

/**
 * 展开与收起。内容自己不动，由裁切边露出来，读到一半的字不会跟着滑；收起途中它已经不算数了，见 [v2Leaving]。
 *
 * [anchor] 是不动的那一头：默认上沿不动、往下露；内容从标题底下整张滑出来时传 [Alignment.Bottom]。
 * 与上下文的间距写进 [content] 里：靠父级 `spacedBy` 的话，这一格出现和消失的那一帧会各跳一个间距。
 */
@Composable
internal fun V2Disclosure(
    palette: MobileV2Palette,
    expanded: Boolean,
    modifier: Modifier = Modifier,
    anchor: Alignment.Vertical = Alignment.Top,
    content: @Composable ColumnScope.() -> Unit
) {
    val motion = ledgerMotionEnabled(palette.isEInk)
    AnimatedVisibility(
        visible = expanded,
        modifier = modifier,
        enter = expandVertically(ledgerTween(LedgerMotion.STANDARD_MILLIS, motion), expandFrom = anchor) +
            fadeIn(ledgerTween(LedgerMotion.STANDARD_MILLIS, motion)),
        exit = shrinkVertically(ledgerTween(LedgerMotion.STANDARD_MILLIS, motion), shrinkTowards = anchor) +
            fadeOut(ledgerTween(LedgerMotion.FAST_MILLIS, motion)),
        label = "disclosure"
    ) {
        Column(Modifier.fillMaxWidth().v2Leaving(!expanded), content = content)
    }
}

/**
 * 正在离开的内容：读屏读不到、点不到。只吃掉「按下」，不碰拖动，所以手指落在上面照样能滚动列表。
 */
internal fun Modifier.v2Leaving(leaving: Boolean): Modifier = if (!leaving) this else {
    clearAndSetSemantics { }.pointerInput(Unit) {
        awaitPointerEventScope {
            while (true) {
                awaitPointerEvent(PointerEventPass.Initial).changes.forEach { change ->
                    if (change.changedToDown()) change.consume()
                }
            }
        }
    }
}

/**
 * [keep] 为真时返回上一次的值：内容已经要走了，退场途中看到的仍是它自己，不会先变空再收。
 */
@Composable
internal fun <T> rememberV2Held(value: T, keep: Boolean): T {
    val held = remember { V2Held(value) }
    if (!keep) held.value = value
    return held.value
}

private class V2Held<T>(var value: T)

/** 时有时无的小块：位子一直占着，只淡入淡出，旁边的东西不挪。看不见时读屏也读不到。 */
@Composable
internal fun V2Reserved(
    palette: MobileV2Palette,
    visible: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit
) {
    val alpha = animateFloatAsState(
        targetValue = if (visible) 1f else 0f,
        animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, ledgerMotionEnabled(palette.isEInk)),
        label = "reserved"
    )
    Box(
        modifier
            .graphicsLayer { this.alpha = alpha.value }
            .then(if (visible) Modifier else Modifier.clearAndSetSemantics { })
    ) { content() }
}

/** 展开的箭头，写在行尾：收着朝下，打开朝上，和内容同一拍转过去。 */
@Composable
internal fun V2DisclosureChevron(
    palette: MobileV2Palette,
    expanded: Boolean,
    tint: Color,
    modifier: Modifier = Modifier,
    size: Dp = V2_ICON_INLINE
) {
    val turn = animateFloatAsState(
        targetValue = if (expanded) 180f else 0f,
        animationSpec = ledgerTween(LedgerMotion.STANDARD_MILLIS, ledgerMotionEnabled(palette.isEInk)),
        label = "disclosureChevron"
    )
    Icon(
        Icons.Default.ExpandMore,
        contentDescription = null,
        tint = tint,
        modifier = modifier.size(size).graphicsLayer { rotationZ = turn.value }
    )
}

/**
 * 展开与收起的文字按钮：字和箭头一起说明现在是开是关。两种文案共用一个槽，切换时按钮不变宽，
 * 手下的位置不动。语义（在说哪一块、现在是开是关）由调用方写在 [modifier] 里。
 */
@Composable
internal fun V2DisclosureToggle(
    palette: MobileV2Palette,
    expanded: Boolean,
    collapsedLabel: String,
    expandedLabel: String,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier
) {
    TextButton(
        onClick = onToggle,
        modifier = modifier.heightIn(min = V2_TOUCH_TARGET),
        contentPadding = PaddingValues(horizontal = LedgerSpace.md)
    ) {
        Box(contentAlignment = Alignment.CenterEnd) {
            listOf(collapsedLabel, expandedLabel).distinct().forEach { label ->
                val current = label == if (expanded) expandedLabel else collapsedLabel
                Text(
                    label,
                    style = LedgerType.labelS,
                    color = if (current) palette.blue else Color.Transparent,
                    modifier = if (current) Modifier else Modifier.clearAndSetSemantics { }
                )
            }
        }
        V2DisclosureChevron(palette, expanded, tint = palette.blue, size = V2_ICON_TEXT)
    }
}
