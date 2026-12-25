package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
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
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToDown
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import kotlinx.coroutines.delay

/*
 * 状态变化的共用写法（设计文档 §5）。同一种变化只有一处实现，时长与曲线都在这里定，调用方不再各写一份。
 * 每一样都随时能反向：从眼前的位置接着走；关掉动画（系统设置、墨水屏）时没有中间画面，直接就是终态。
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
 * 正在离开（或位子还在、东西已经收走）的内容：读屏读不到、点不到，外接键盘也停不上去。
 * 只吃掉「按下」，不碰拖动，所以手指落在上面照样能滚动列表。
 */
internal fun Modifier.v2Leaving(leaving: Boolean): Modifier = if (!leaving) this else {
    clearAndSetSemantics { }.focusProperties { canFocus = false }.pointerInput(Unit) {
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

/** 时有时无的小块：位子一直占着，只淡入淡出，旁边的东西不挪。看不见时读不到也点不到，见 [v2Leaving]。 */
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
            .v2Leaving(!visible)
    ) { content() }
}

/**
 * 浮在别的东西上面、不占位的小块（进度线、读数气泡）：淡入淡出。
 * 要一直占着位子的用 [V2Reserved]，会推开下面的用 [V2Disclosure]。
 */
@Composable
internal fun V2Floating(
    palette: MobileV2Palette,
    visible: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit
) {
    val motion = ledgerMotionEnabled(palette.isEInk)
    AnimatedVisibility(
        visible = visible,
        modifier = modifier,
        enter = fadeIn(ledgerTween(LedgerMotion.FAST_MILLIS, motion)),
        exit = fadeOut(ledgerTween(LedgerMotion.FAST_MILLIS, motion)),
        label = "floating"
    ) {
        Box(Modifier.v2Leaving(!visible)) { content() }
    }
}

/**
 * 同一个位置换了内容（图标换了意思、数字换成对勾、一句状态换成另一句）：旧的淡出、新的同时淡入，
 * 位置不变。[content] 只管画，读屏一份也读不到（淡出的那份还写着上一句）：
 * 名字写在外层，换的是字就由 [modifier] 写出那一句。
 */
@Composable
internal fun <T> V2Swap(
    palette: MobileV2Palette,
    value: T,
    modifier: Modifier = Modifier,
    content: @Composable (T) -> Unit
) {
    Crossfade(
        targetState = value,
        modifier = modifier.clearAndSetSemantics { },
        animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, ledgerMotionEnabled(palette.isEInk)),
        label = "swap",
        content = content
    )
}

/** 图标换了意思（看得见 / 看不见）。按钮的名字由按钮自己写。 */
@Composable
internal fun V2IconSwap(
    palette: MobileV2Palette,
    icon: ImageVector,
    tint: Color,
    modifier: Modifier = Modifier,
    size: Dp = V2_ICON_ACTION
) {
    V2Swap(palette, icon, modifier) { shown ->
        Icon(shown, contentDescription = null, tint = tint, modifier = Modifier.size(size))
    }
}

/**
 * 图换了数据：新的一份当场画好，旧的一份盖在上面淡出，看得出换的是同一张图里的内容。
 * 坐标和数字不跟着淡，当场就是新的。[animate] 为 false（待机屏）或关掉动画时没有旧的那一份。
 */
@Composable
internal fun <T : Any> rememberV2Outgoing(palette: MobileV2Palette, value: T, animate: Boolean = true): V2Outgoing<T> {
    val motion = animate && ledgerMotionEnabled(palette.isEInk)
    val outgoing = remember { V2Outgoing(value) }
    outgoing.replaceWith(value, motion)
    LaunchedEffect(value) { outgoing.fadeOut() }
    return outgoing
}

/** 正在盖在上面淡出的旧内容，见 [rememberV2Outgoing]。 */
internal class V2Outgoing<T : Any>(private var shown: T) {
    /** 没有在淡出的东西时为空。 */
    var value: T? by mutableStateOf(null)
        private set

    /** 只在绘制阶段读。 */
    var alpha: Float by mutableFloatStateOf(0f)
        private set

    fun replaceWith(next: T, motion: Boolean) {
        if (next == shown) return
        value = shown.takeIf { motion }
        // 从第一帧起就是盖满的：等动画自己起步的话，旧的会先没了一帧再冒出来。
        alpha = 1f
        shown = next
    }

    suspend fun fadeOut() {
        if (value == null) return
        animate(1f, 0f, animationSpec = ledgerTween(LedgerMotion.POP_MILLIS, enabled = true)) { now, _ -> alpha = now }
        value = null
    }
}

/**
 * 选中的标记（底栏的底、页签的下划线）现在在第几格：换了选择就从眼前的位置滑到新的一格。
 * 首帧直接就位；格子自己多了少了（[slots] 变了）也直接就位，那不是人换了选择。
 * 返回的是状态，请在绘制阶段读。
 */
@Composable
internal fun rememberV2MarkerSlot(palette: MobileV2Palette, slot: Int, slots: Int): State<Float> = key(slots) {
    animateFloatAsState(
        targetValue = slot.coerceAtLeast(0).toFloat(),
        animationSpec = ledgerTween(
            LedgerMotion.INDICATOR_MILLIS,
            ledgerMotionEnabled(palette.isEInk),
            easing = LedgerEasing.EaseOutExpo
        ),
        label = "markerSlot"
    )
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
        V2StableChoiceText(
            options = listOf(collapsedLabel, expandedLabel),
            value = if (expanded) expandedLabel else collapsedLabel,
            style = LedgerType.labelS,
            color = palette.blue,
            alignment = Alignment.CenterEnd
        )
        V2DisclosureChevron(palette, expanded, tint = palette.blue, size = V2_ICON_TEXT)
    }
}

/**
 * 忙了一阵了没有：[active] 连续满 [LedgerMotion.GRACE_MILLIS] 才为真，停下立刻为假。
 * 忙的样子（变灰、转圈、换字、旧内容变淡）都等它：很快就回来的活没什么可说的，灰一下又亮只是一闪。
 * 能不能按、读屏说什么不等它，当场就变。
 *
 * 一出现就已经在忙的默认立刻为真；[atStart] 传 false 时也先等一等（开机恢复、整页第一次读取、刚换到的一页的顶栏）。
 * 静态预览没有「过一会儿」，一律立刻为真。
 */
@Composable
internal fun rememberV2Overdue(active: Boolean, atStart: Boolean = true): Boolean {
    val immediate = atStart || LocalInspectionMode.current
    var overdue by remember { mutableStateOf(active && immediate) }
    LaunchedEffect(active) {
        if (active && !overdue) delay(LedgerMotion.GRACE_MILLIS.toLong())
        overdue = active
    }
    return active && overdue
}

/** 按钮上忙时会换的字：两种说法占同一个槽，按宽的那个定宽，按钮不变宽；忙满一阵才换，见 [rememberV2Overdue]。 */
@Composable
internal fun V2BusyLabel(
    idle: String,
    busy: String,
    active: Boolean,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    alignment: Alignment = Alignment.Center
) {
    V2StableChoiceText(
        options = listOf(idle, busy),
        value = if (rememberV2Overdue(active)) busy else idle,
        style = style,
        color = color,
        modifier = modifier,
        alignment = alignment
    )
}

/**
 * 刷新图标现在转到多少度：忙满一阵才开始转；活干完了走完这一圈再停，不半途定住，也不倒回去。
 * 关掉动画时不转，在忙由旁边的文字说明。
 */
@Composable
internal fun rememberV2SpinAngle(palette: MobileV2Palette, spinning: Boolean): State<Float> {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val turning = rememberV2Overdue(spinning, atStart = false) && motion
    val angle = remember { Animatable(0f) }
    LaunchedEffect(turning) {
        // 停下时从眼前的角度接着走到正上方；又忙起来也从眼前的角度接着转。
        while (turning || angle.value > 0f) {
            val left = (LedgerMotion.SPIN_MILLIS * (1f - angle.value / 360f)).toInt()
            angle.animateTo(360f, ledgerTween(left, motion, easing = LinearEasing))
            angle.snapTo(0f)
        }
    }
    return angle.asState()
}

/**
 * 同一样东西的两种样子（选没选中、能不能按）之间走到哪了：0 是没有，1 是有。颜色在用到的地方按它现混
 * （[v2Blend]），不直接给颜色做动画——那样换主题时会从旧主题的颜色渐变过来，而换主题要一帧到位。
 */
@Composable
internal fun rememberV2Lit(palette: MobileV2Palette, on: Boolean): State<Float> = animateFloatAsState(
    targetValue = if (on) 1f else 0f,
    animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, ledgerMotionEnabled(palette.isEInk)),
    label = "lit"
)

/** 两种颜色之间的中间色；两头就是原色本身，不带换算误差。 */
internal fun v2Blend(from: Color, to: Color, fraction: Float): Color = when {
    fraction <= 0f -> from
    fraction >= 1f -> to
    else -> lerp(from, to, fraction)
}
