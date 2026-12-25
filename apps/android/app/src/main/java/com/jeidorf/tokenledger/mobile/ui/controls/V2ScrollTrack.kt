package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.foundation.ScrollState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import kotlin.math.floor
import kotlin.math.roundToInt

/** 溢出侧渐隐的宽度（§4.3：28dp）。 */
internal val V2_EDGE_FADE: Dp = LedgerSpace.xxxl - LedgerSpace.xs

/**
 * 放不下就横向滚动的一行（范围轨道、用量子页签）：每一项在哪、多宽，选中的一项滚到哪才不被渐隐盖住。
 * 坐标一律从起始边量（LTR 即从左量），摆放用 `placeRelative`，RTL 自动镜像。
 * 测量时写、同一帧的绘制与摆放前读；普通字段，写了不触发重组。
 */
internal class V2ScrollTrack {
    private var starts = FloatArray(0)
    private var widths = FloatArray(0)
    private var contentWidth = 0f
    private var revealedViewport = -1
    private var revealedContent = -1f
    private var present = false

    /** 测量时写：各项从哪开始、多宽，一共多宽。 */
    fun record(starts: FloatArray, widths: FloatArray, content: Float) {
        this.starts = starts
        this.widths = widths
        contentWidth = content
    }

    /** 动画中的「第几项」对应的那一块：见 [v2SlotRect]；还没量过时返回 null。 */
    fun slotRect(slot: Float, height: Float, inset: Float = 0f): Rect? = v2SlotRect(slot, starts, widths, height, inset)

    /**
     * 首帧与视口 / 内容宽度变化时：在摆放之前把选中项直接滚到渐隐之外（`dispatchRawDelta` 同步改
     * 滚动位置，紧接着的摆放就读到新值，所以第一帧就是滚好的）。人换了选择不走这里，见 [slideTo]。
     */
    fun reveal(index: Int, viewport: Int, scroll: ScrollState, fade: Float) {
        if (widths.isEmpty() || (viewport == revealedViewport && contentWidth == revealedContent)) return
        revealedViewport = viewport
        revealedContent = contentWidth
        val target = revealTarget(index, scroll.value, fade) ?: return
        if (target != scroll.value) scroll.dispatchRawDelta((target - scroll.value).toFloat())
    }

    /** 人换了选择：滚到两侧渐隐之外，和胶囊、下划线同一拍。 */
    suspend fun slideTo(index: Int, scroll: ScrollState, fade: Float, motion: Boolean) {
        val target = revealTarget(index, scroll.value, fade) ?: return
        if (target == scroll.value) return
        scroll.animateScrollTo(target, ledgerTween(LedgerMotion.INDICATOR_MILLIS, motion, easing = LedgerEasing.EaseOutExpo))
    }

    /** 这一行此刻在不在屏上：重新出现的那一次直接落位，不是人换了选择。离开时什么都不动，那一页还在淡出。 */
    fun shown(now: Boolean) {
        if (now && !present) revealedViewport = -1
        present = now
    }

    fun copy(): V2ScrollTrack = V2ScrollTrack().also {
        it.record(starts, widths, contentWidth)
        it.revealedViewport = revealedViewport
        it.revealedContent = revealedContent
    }

    /** 让第 [index] 项落在渐隐之外的滚动位置；还没量过或没有这一项时返回 null。 */
    private fun revealTarget(index: Int, current: Int, fade: Float): Int? {
        if (index !in widths.indices || revealedViewport < 0) return null
        return v2RevealScroll(
            current = current.toFloat(),
            itemStart = starts[index],
            itemEnd = starts[index] + widths[index],
            viewport = revealedViewport.toFloat(),
            content = contentWidth,
            fade = fade
        ).roundToInt()
    }
}

/** 摆放之前把第 [index] 项滚到渐隐之外（[V2ScrollTrack.reveal]）；写在 `horizontalScroll` 外面。 */
internal fun Modifier.v2RevealSlot(track: V2ScrollTrack, index: Int, scroll: ScrollState, fade: Float): Modifier =
    layout { measurable, constraints ->
        val viewport = measurable.measure(constraints)
        track.reveal(index, viewport.width, scroll, fade)
        layout(viewport.width, viewport.height) { viewport.place(0, 0) }
    }

/**
 * 选中标记占的那一块：[slot] 是动画中的「第几项」（可带小数），左右在相邻两项之间线性插值；上下各内缩
 * [inset]（范围轨道的胶囊：§4.3「内缩 4」）。没有项时返回 null。
 */
internal fun v2SlotRect(
    slot: Float,
    starts: FloatArray,
    widths: FloatArray,
    height: Float,
    inset: Float
): Rect? {
    if (starts.isEmpty() || widths.size != starts.size) return null
    val clamped = slot.coerceIn(0f, starts.lastIndex.toFloat())
    val index = floor(clamped).toInt().coerceAtMost(starts.lastIndex)
    val next = (index + 1).coerceAtMost(starts.lastIndex)
    val fraction = clamped - index
    val start = starts[index] + (starts[next] - starts[index]) * fraction
    val width = widths[index] + (widths[next] - widths[index]) * fraction
    return Rect(start, inset, start + width, height - inset)
}

/**
 * 把 [itemStart, itemEnd] 这一项滚到渐隐之外的滚动位置（从起始边量）。渐隐只画在还能往那一侧
 * 滚的一边：滚到头时那一侧没有渐隐，只要落在视口内即可。项比「视口 − 两侧渐隐」还宽时保起始边。
 */
internal fun v2RevealScroll(
    current: Float,
    itemStart: Float,
    itemEnd: Float,
    viewport: Float,
    content: Float,
    fade: Float
): Float {
    val max = (content - viewport).coerceAtLeast(0f)
    if (max == 0f) return 0f
    var target = current.coerceIn(0f, max)
    if (itemEnd > target + viewport - fade) target = (itemEnd + fade - viewport).coerceAtMost(max)
    if (itemStart < target + fade) target = (itemStart - fade).coerceAtLeast(0f)
    return target
}

/** 起始侧、末尾侧的渐隐各有多浓（0–1）：那一侧还藏着多少就多浓，藏满一个 [fade] 到顶；跟着手慢慢出来，不是一滚就冒出一截。 */
internal fun v2EdgeFades(scroll: Int, maxScroll: Int, fade: Float): Pair<Float, Float> {
    if (fade <= 0f) return 0f to 0f
    return (scroll / fade).coerceIn(0f, 1f) to ((maxScroll - scroll) / fade).coerceIn(0f, 1f)
}
