package com.jeidorf.tokenledger.mobile.wallpaper

import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.routing.RoutingFlow
import com.jeidorf.tokenledger.mobile.routing.RoutingNode
import com.jeidorf.tokenledger.mobile.routing.RoutingNodeState

/**
 * 一个数从此刻的值走到新的值。自己画帧的地方（动态壁纸、路由页的连线）没有 Compose 的补间可用，按时间现算；
 * 时长与曲线仍是应用里那一套（[LedgerMotion]、[LedgerEasing]）。半路换了目标就从当时的值接着走。
 */
internal class Glide(initial: Float) {
    private var from = initial
    private var to = initial
    private var startMs = 0L
    private var durationMs = 0

    /** [animate] 为 false（减少动态效果、省电、刚亮屏）时当场就位。 */
    fun aim(target: Float, nowMs: Long, durationMs: Int, animate: Boolean) {
        if (!animate) {
            from = target
            to = target
            return
        }
        if (target == to) return
        from = at(nowMs)
        to = target
        startMs = nowMs
        this.durationMs = durationMs
    }

    fun at(nowMs: Long): Float {
        if (!moving(nowMs)) return to
        val progress = ((nowMs - startMs).toFloat() / durationMs).coerceIn(0f, 1f)
        return from + (to - from) * LedgerEasing.EaseOutQuart.transform(progress)
    }

    fun moving(nowMs: Long): Boolean = from != to && nowMs - startMs < durationMs
}

/** 一个节点此刻画在哪、多亮。 */
internal data class PlacedNode(
    val node: RoutingNode,
    /** Agent 的身份色是第几个图表色；上游与折叠的 `+N` 没有。 */
    val chartSlot: Int?,
    /** 离舞台正中几行，往下为正；换名次途中是小数。 */
    val row: Float,
    val alpha: Float,
    /** 上一个状态，以及换到现在这个状态走了多少（1 是换完）。 */
    val was: RoutingNodeState,
    val settled: Float,
    /** 已经不在名单上，正在淡出。 */
    val leaving: Boolean
)

/** 舞台上的一列节点，按名字认：换了名次滑过去，新来的淡入，走了的在原处淡出，状态变了颜色过渡过去。 */
internal class NodeColumn {
    private class Entry(var node: RoutingNode, row: Float) {
        var chartSlot: Int? = null
        var leaving = false
        val row = Glide(row)
        val alpha = Glide(0f)
        var was = node.state
        var tone = Glide(1f)
    }

    private val entries = LinkedHashMap<String, Entry>()

    fun arrange(nodes: List<RoutingNode>, chartSlots: Map<String, Int>, nowMs: Long, animate: Boolean) {
        nodes.forEachIndexed { index, node ->
            val row = index - lastRow(nodes.size)
            val entry = entries.getOrPut(node.id) { Entry(node, row) }
            if (entry.node.state != node.state) {
                entry.was = entry.node.state
                entry.tone = Glide(0f)
            }
            entry.node = node
            entry.chartSlot = chartSlots[node.id]
            entry.leaving = false
            entry.row.aim(row, nowMs, LedgerMotion.UPDATE_MILLIS, animate)
            entry.alpha.aim(1f, nowMs, LedgerMotion.FAST_MILLIS, animate)
            entry.tone.aim(1f, nowMs, LedgerMotion.FAST_MILLIS, animate)
        }
        val present = nodes.mapTo(HashSet()) { it.id }
        for (id in entries.keys - present) {
            val entry = entries.getValue(id)
            entry.leaving = true
            entry.alpha.aim(0f, nowMs, LedgerMotion.FAST_MILLIS, animate)
            if (!entry.alpha.moving(nowMs)) entries.remove(id)
        }
    }

    fun clear() = entries.clear()

    fun placed(nowMs: Long): List<PlacedNode> = entries.values.map {
        PlacedNode(it.node, it.chartSlot, it.row.at(nowMs), it.alpha.at(nowMs), it.was, it.tone.at(nowMs), it.leaving)
    }

    fun moving(nowMs: Long): Boolean =
        entries.values.any { it.row.moving(nowMs) || it.alpha.moving(nowMs) || it.tone.moving(nowMs) }

    companion object {
        /** [count] 个节点上下居中时，最下面那个离正中几行。 */
        fun lastRow(count: Int): Float = (count - 1).coerceAtLeast(0) / 2f
    }
}

/** 一条请求走过的连线，和它们此刻有多亮。 */
internal data class FlowWires(val flow: RoutingFlow, val alpha: Float)

/** 几条请求的连线，按请求认：来了淡入，走了淡出，淡完才拿掉。 */
internal class FadingWires {
    private class Entry(var flow: RoutingFlow) {
        val alpha = Glide(0f)
    }

    private val entries = LinkedHashMap<String, Entry>()

    fun update(flows: Collection<RoutingFlow>, nowMs: Long, animate: Boolean) {
        for (flow in flows) {
            val entry = entries.getOrPut(flow.id) { Entry(flow) }
            entry.flow = flow
            entry.alpha.aim(1f, nowMs, LedgerMotion.FAST_MILLIS, animate)
        }
        val present = flows.mapTo(HashSet()) { it.id }
        for (id in entries.keys - present) {
            val alpha = entries.getValue(id).alpha
            alpha.aim(0f, nowMs, LedgerMotion.FAST_MILLIS, animate)
            if (!alpha.moving(nowMs)) entries.remove(id)
        }
    }

    fun clear() = entries.clear()

    fun shown(nowMs: Long): List<FlowWires> = entries.values.map { FlowWires(it.flow, it.alpha.at(nowMs)) }

    fun moving(nowMs: Long): Boolean = entries.values.any { it.alpha.moving(nowMs) }
}
