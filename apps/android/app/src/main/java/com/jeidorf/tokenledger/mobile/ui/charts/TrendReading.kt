package com.jeidorf.tokenledger.mobile.ui.charts

import android.view.ViewConfiguration
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.PointerInputScope
import com.jeidorf.tokenledger.mobile.shouldAnchorTooltipToRight
import kotlin.math.abs

/**
 * 趋势图上正在读的一格：第几格、叫什么。后台刷新换上新的一份序列时按名字认，还在就接着读它（数字换成新的），
 * 不在了就当没在读；正看着读数的时候，它不会因为一次刷新就没了。
 */
internal data class TrendReading(val index: Int, val bucket: String) {
    fun indexIn(buckets: List<String>): Int? =
        if (buckets.getOrNull(index) == bucket) index else buckets.indexOf(bucket).takeIf { it >= 0 }
}

/**
 * 读数气泡靠哪边：读的那一格在左半边就靠右，不盖着它。
 * 已经露着的时候，要越过中线再多走一点才换边，手指在中线附近来回一点点不会左右跳。
 */
internal class TrendReadoutSide {
    var onRight = false
        private set
    private var shown = false

    /** [fraction] 是读的那一格在图上从左到右的位置（0..1），没在读时为空：留在原来那边淡出。 */
    fun follow(fraction: Float?) {
        if (fraction != null) {
            val hold = if (!shown) 0f else if (onRight) -SIDE_HOLD else SIDE_HOLD
            onRight = shouldAnchorTooltipToRight(fraction + hold, chartWidth = 1f)
        }
        shown = fraction != null
    }

    private companion object {
        const val SIDE_HOLD = 0.06f
    }
}

/** 手指落在图上以后是来做什么的。 */
private enum class TrendTouch { Tap, Drag, Scroll }

/**
 * 在图上读数。手指落下先分清是来做什么的：
 * - 点一下，读那一格；点的就是正在读的那一格，收起来；
 * - 按住不动，先读着，抬手还在；
 * - 横着划，跟着手指一格一格读，页面不跟着动；
 * - 竖着划，那是在滚页面：图放手，读数回到原来的样子。
 *
 * [now] 是眼前读的那一格，[at] 是图上某个横坐标对应的那一格，[onRead] 的第二个参数说明手指是不是正划着。
 */
internal suspend fun PointerInputScope.detectTrendReading(
    now: () -> TrendReading?,
    at: (x: Float) -> TrendReading?,
    onRead: (reading: TrendReading?, dragging: Boolean) -> Unit
) = awaitEachGesture {
    val down = awaitFirstDown()
    val before = now()
    val pressed = at(down.position.x)
    // 和系统里能滚的列表一样先等一小会儿：落下就读的话，每次从图上起手滚页面都会冒一下气泡。
    val quick = withTimeoutOrNull(ViewConfiguration.getTapTimeout().toLong()) { awaitTrendTouch(down) }
    if (quick == null) onRead(pressed, false)
    when (quick ?: awaitTrendTouch(down)) {
        TrendTouch.Tap -> onRead(pressed.takeIf { it?.bucket != before?.bucket }, false)
        TrendTouch.Scroll -> onRead(before, false)
        TrendTouch.Drag -> {
            var change = currentEvent.changes.firstOrNull { it.id == down.id }
            while (change != null && change.pressed) {
                onRead(at(change.position.x), true)
                change.consume()
                change = awaitPointerEvent().changes.firstOrNull { it.id == down.id }
            }
        }
    }
}

/** 等到看得出来为止。被别处拿走、被系统取消的都算滚动：那不是在读数。 */
private suspend fun AwaitPointerEventScope.awaitTrendTouch(down: PointerInputChange): TrendTouch {
    val slop = viewConfiguration.touchSlop
    while (true) {
        val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id }
        if (change == null || change.isConsumed) return TrendTouch.Scroll
        if (!change.pressed) return TrendTouch.Tap
        val across = abs(change.position.x - down.position.x)
        val along = abs(change.position.y - down.position.y)
        if (along > slop && along >= across) return TrendTouch.Scroll
        if (across > slop) return TrendTouch.Drag
    }
}
