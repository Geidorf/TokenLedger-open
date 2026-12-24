package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.ExperimentalAnimationApi
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.Transition
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateOffset
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import kotlinx.coroutines.launch

/*
 * 整页的进退（设计文档 §5）。画面只在绘制阶段读动画值：途中不重新测量，也不重组列表。
 * 随时能反向，从眼前的位置接着走；关掉动画（系统设置、墨水屏）时同一帧就是终态。
 */

/** 换到的那一页在哪边。方向说的是「人走到了哪」，不是装饰。 */
internal enum class V2PageMove {
    /** 旁边的一页（底栏、页签）：新的淡入并轻轻升到位，旧的原地淡出。 */
    Across,
    /** 往里一层（设置、专属看板、待机屏）：新的从尾侧进来。 */
    In,
    /** 退回来：来时的那一页从首侧回来，退掉的往尾侧去。 */
    Out,
    /** 整屏换成另一样，谈不上哪边（恢复会话、登录、待机全屏）：只淡入淡出。 */
    Replace
}

/** 一页画面走到哪了：[shown] 淡到几成，[offset] 离就位还差多少像素。 */
@Stable
internal class V2PageMotion(private val readShown: () -> Float, private val readOffset: () -> Offset) {
    val shown: Float get() = readShown()
    val offset: Offset get() = readOffset()
}

/** 最近一次换页往哪边走。换页那一刻定下，途中重组不再变。 */
internal open class V2PageTurn<T>(var page: T, var move: V2PageMove = V2PageMove.Across)

/**
 * 这一页从哪来、往哪去。来的方向进场时就定了，去的方向在开始离开的那一刻定，途中不再变。
 * 刚走完又马上回来的一页是重新挂上的，从「已离开」起步，那时按来的方向算。
 */
private class V2PagePath(val from: Offset) {
    var to: Offset = from
    var leaving: Boolean = false
}

/** 旧的一页先走开，新的一页落定；半路反向也从眼前的位置接着走。 */
private fun <T> Transition.Segment<EnterExitState>.pageSpec(motion: Boolean): FiniteAnimationSpec<T> =
    if (targetState == EnterExitState.Visible) {
        ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion, easing = LedgerEasing.EaseOutExpo)
    } else {
        ledgerTween(LedgerMotion.EXIT_MILLIS, motion)
    }

/**
 * `AnimatedContent` 里一页的进退，用来代替它自带的进退场（两头都传 `None`）：
 * 自带的只能整页一起动，这里交给 [v2PageLayer] 或 [v2PageBelow] 画，后者能让两页共有的头留在原处。
 *
 * [pulled] 是返回手势把当前这一页拖开了几成（[rememberV2PageBackHandler]）；离开的一页带着自己的那份走。
 */
@OptIn(ExperimentalAnimationApi::class)
@Composable
internal fun AnimatedVisibilityScope.rememberV2PageMotion(
    palette: MobileV2Palette,
    move: V2PageMove,
    leaving: Boolean,
    pulled: State<Float>
): V2PageMotion {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val rise = with(LocalDensity.current) { LedgerMotion.ENTER_OFFSET.toPx() }
    val shift = with(LocalDensity.current) { LedgerMotion.PAGE_OFFSET.toPx() }
    val path = remember {
        V2PagePath(
            when (move) {
                V2PageMove.Across -> Offset(0f, rise)
                V2PageMove.In -> Offset(shift, 0f)
                V2PageMove.Out -> Offset(-shift, 0f)
                V2PageMove.Replace -> Offset.Zero
            }
        )
    }
    if (leaving && !path.leaving) path.to = if (move == V2PageMove.Out) Offset(shift, 0f) else Offset.Zero
    path.leaving = leaving
    val shown = transition.animateFloat({ pageSpec(motion) }, label = "pageShown") {
        if (it == EnterExitState.Visible) 1f else 0f
    }
    val offset = transition.animateOffset({ pageSpec(motion) }, label = "pageOffset") {
        when (it) {
            EnterExitState.PreEnter -> path.from
            EnterExitState.Visible -> Offset.Zero
            EnterExitState.PostExit -> path.to
        }
    }
    val pull = rememberV2Held(pulled, keep = leaving)
    return remember(shown, offset, pull, shift) {
        V2PageMotion(
            readShown = { shown.value * (1f - V2_BACK_PULL_FADE * pull.value) },
            readOffset = { offset.value + Offset(shift * pull.value, 0f) }
        )
    }
}

/** 返回手势拖到底时，这一页淡掉几成：看得出要走了，又还读得清。 */
private const val V2_BACK_PULL_FADE = 0.3f

/**
 * 往里走的一页怎么退。返回键按下就退；返回手势拖着时这一页跟着手指让开一点、淡一点，说明「松手就退」，
 * 中途收回就回到原位。返回值是拖开了几成（0..1），传给 [rememberV2PageMotion]，每一页各有一份。
 * 关掉动画时不跟手，只在松手时退。
 */
@Composable
internal fun rememberV2PageBackHandler(
    enabled: Boolean,
    palette: MobileV2Palette,
    page: Any,
    onBack: () -> Unit
): State<Float> {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val scope = rememberCoroutineScope()
    val pulled = remember(page) { Animatable(0f) }
    PredictiveBackHandler(enabled) { progress ->
        try {
            progress.collect { if (motion) pulled.snapTo(it.progress) }
            onBack()
        } finally {
            // 收回了就回原位；真退了也一样放开：这一页正在离开，从眼前的位置接着走。
            scope.launch { pulled.animateTo(0f, ledgerTween(LedgerMotion.FAST_MILLIS, motion)) }
        }
    }
    return pulled.asState()
}

/**
 * 等来的内容补上空位：[present] 由假变真时轻轻升上来淡入一次，说明「刚到」。
 * 一打开就有内容的直接就位；之后的刷新也不再演，那时东西一直在。
 */
@Composable
internal fun rememberV2Arrival(palette: MobileV2Palette, present: Boolean): V2PageMotion {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val rise = with(LocalDensity.current) { LedgerSpace.xs.toPx() }
    val missing = remember { Animatable(if (present) 0f else 1f) }
    LaunchedEffect(present) {
        if (present) {
            missing.animateTo(0f, ledgerTween(LedgerMotion.POP_MILLIS, motion, easing = LedgerEasing.EaseOutCubic))
        } else {
            missing.snapTo(1f)
        }
    }
    return remember(missing, rise) {
        V2PageMotion({ 1f - missing.value }) { Offset(0f, rise * missing.value) }
    }
}

/**
 * 盖在当前页上的一整页（接入引导）：从下面一点升上来淡入，收走时只淡出。下面那一页自始至终没有动，
 * 收走以后人还在原来的地方。
 */
@Composable
internal fun V2CoveringPage(palette: MobileV2Palette, visible: Boolean, content: @Composable () -> Unit) {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val rise = with(LocalDensity.current) { LedgerMotion.ENTER_OFFSET.roundToPx() }
    AnimatedVisibility(
        visible = visible,
        enter = fadeIn(ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion, easing = LedgerEasing.EaseOutExpo)) +
            slideInVertically(ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion, easing = LedgerEasing.EaseOutExpo)) { rise },
        exit = fadeOut(ledgerTween(LedgerMotion.EXIT_MILLIS, motion)),
        label = "coveringPage"
    ) {
        Box(Modifier.fillMaxSize().v2Leaving(!visible)) { content() }
    }
}

/** 整页一起进退。 */
internal fun Modifier.v2PageLayer(page: V2PageMotion): Modifier = graphicsLayer {
    val offset = page.offset
    alpha = page.shown
    translationX = offset.x
    translationY = offset.y
}

/**
 * 只有下面的内容在进退，上面共有的头（页签条、范围条）留在原处不动、不闪。
 *
 * [fixedEdge] 是头在这一页里的下沿；返回 0 就是没有共有的头，整页一起走。
 * 两页叠着的那一会儿头只画一份：离开的一页传 [drawFixed] = false，免得两份字叠在一起发糊。
 */
internal fun Modifier.v2PageBelow(
    page: V2PageMotion,
    fixedEdge: () -> Float = { 0f },
    drawFixed: Boolean = true
): Modifier = drawWithContent {
    val shown = page.shown
    if (shown >= 1f && drawFixed) {
        drawContent()
        return@drawWithContent
    }
    val edge = fixedEdge().coerceIn(0f, size.height)
    val whole = this
    if (drawFixed && edge > 0f) clipRect(bottom = edge) { whole.drawContent() }
    if (shown <= 0f || edge >= size.height) return@drawWithContent
    val offset = page.offset
    drawIntoCanvas { canvas ->
        canvas.saveLayer(Rect(Offset.Zero, size), Paint().apply { alpha = shown })
        // 裁切跟着内容一起移，头的下沿不会从缝里露出来。
        translate(offset.x, offset.y) { clipRect(top = edge) { whole.drawContent() } }
        canvas.restore()
    }
}

/** 列表里 [keys] 这几项（页签条、范围条）里最靠下那一项的下沿；都滚出去了就是 0。 */
internal fun LazyListState.v2FixedEdge(keys: Set<String>): Float =
    layoutInfo.visibleItemsInfo.lastOrNull { it.key in keys }?.let { (it.offset + it.size).toFloat() } ?: 0f

/** 两个列表是不是都停在同一个顶上：是的话第一项在屏上是同一个位置。 */
internal fun LazyListState.v2SameTop(other: LazyListState): Boolean =
    firstVisibleItemIndex == 0 && other.firstVisibleItemIndex == 0 &&
        firstVisibleItemScrollOffset == other.firstVisibleItemScrollOffset
