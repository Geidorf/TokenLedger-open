package com.jeidorf.tokenledger.mobile.wallpaper

import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RectF
import android.graphics.Typeface
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup
import com.jeidorf.tokenledger.mobile.routing.RoutingCaption
import com.jeidorf.tokenledger.mobile.routing.RoutingFlow
import com.jeidorf.tokenledger.mobile.routing.RoutingFlowPhase
import com.jeidorf.tokenledger.mobile.routing.RoutingHop
import com.jeidorf.tokenledger.mobile.routing.RoutingHopOutcome
import com.jeidorf.tokenledger.mobile.routing.RoutingNodeState
import com.jeidorf.tokenledger.mobile.routing.RoutingScene
import com.jeidorf.tokenledger.mobile.routing.RoutingSnapshots
import com.jeidorf.tokenledger.mobile.routing.RoutingStats
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerColors
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerPalettes
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Blend

/**
 * 用 Canvas 画锁屏动态壁纸：Agent（左）→ 网关（中）→ 供应商/模型（右），结构与桌面路由舞台一致。
 * 舞台放在屏幕中段，避开锁屏顶部时钟与底部快捷入口。颜色取自设计令牌，不另起一套。
 */
internal class RoutingWallpaperRenderer(private val density: Float, private val look: TextLookup) {
    private var colors: LedgerColors = LedgerPalettes.Dark

    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.DEFAULT }
    private val path = Path()
    private val measure = PathMeasure()
    private val pos = FloatArray(2)
    private val rect = RectF()

    // 光点在跑、节点在滑时一秒要画几十帧，字没变就不重新量。
    private val statusLines = Wrapped()
    private val captionLines = Wrapped()
    private val fittedLabels = HashMap<Pair<String, Float>, String>()

    fun setDark(dark: Boolean) {
        colors = if (dark) LedgerPalettes.Dark else LedgerPalettes.Light
    }

    private fun dp(value: Float) = value * density

    /** 这一帧的尺寸。节点画在哪由 [PlacedNode.row] 定，这里只说一行多高。 */
    private inner class Stage(width: Float, val height: Float, lastRow: Float) {
        // 平板上不拉满，连线不至于横跨整块屏；矮屏（手机横放）留着两边，免得节点压到中间的字。
        private val span = if (height >= dp(600f)) width.coerceAtMost(dp(560f)) else width
        val textWidth = span - dp(32f)
        val nodeWidth = (textWidth * 0.34f).coerceAtMost(dp(168f))
        val nodeHeight = dp(34f)
        val hubRadius = dp(22f)
        val hubX = width / 2f
        val hubY = height * 0.52f
        val agentX = hubX - textWidth / 2f + nodeWidth / 2f
        val targetX = hubX + textWidth / 2f - nodeWidth / 2f

        /** 行距；屏幕矮、节点多时收紧，把下面的说明和统计留在屏内。 */
        private val gap = if (lastRow <= 0f) {
            dp(52f)
        } else {
            ((height - hubY - nodeHeight / 2f - dp(STATS_BELOW_STAGE + 8f)) / lastRow).coerceIn(nodeHeight + dp(4f), dp(52f))
        }
        val bottom = hubY + maxOf(lastRow * gap + nodeHeight / 2f, hubRadius)

        fun y(node: PlacedNode) = hubY + node.row * gap
    }

    // 流动虚线的相位每帧一变；同一帧里所有在途连线共用一个 DashPathEffect。
    private var dashPhase = Float.NaN
    private var dashEffect: DashPathEffect? = null

    private fun flowingDash(phase: Float): DashPathEffect {
        val cached = dashEffect
        if (cached != null && phase == dashPhase) return cached
        return DashPathEffect(floatArrayOf(dp(6f), dp(5f)), -phase * dp(11f)).also {
            dashPhase = phase
            dashEffect = it
        }
    }

    fun draw(canvas: Canvas, frame: WallpaperFrame, nowElapsedMs: Long) {
        canvas.drawColor(colors.chrome.toArgb())
        val stage = Stage(canvas.width.toFloat(), canvas.height.toFloat(), frame.lastRow)
        drawStatus(canvas, stage, frame.status)

        // 空闲连线：每个 Agent 与每个上游都连到网关。
        stroke.pathEffect = null
        stroke.strokeWidth = dp(1.25f)
        frame.agents.forEach { node ->
            stroke.color = faded(colors.outline, IDLE_WIRE_ALPHA * node.alpha)
            drawAgentWire(canvas, stage, node)
        }
        frame.targets.forEach { node ->
            stroke.color = faded(colors.outline, IDLE_WIRE_ALPHA * node.alpha)
            drawTargetWire(canvas, stage, node)
        }

        // 停留：按结果点亮（成功绿色、失败危险色虚线）。上游连线各按自己那次尝试的结果画，
        // 失败后改道成功时，失败的那条仍是危险色虚线。
        frame.lit.forEach { lit ->
            val ok = lit.flow.phase != RoutingFlowPhase.Failed
            drawFlowWires(canvas, stage, frame, lit, if (ok) colors.success else colors.danger, dashed = !ok, phase = 0f) { hop ->
                when (hop.outcome) {
                    RoutingHopOutcome.Ok -> colors.success to false
                    RoutingHopOutcome.Failed, RoutingHopOutcome.Rejected -> colors.danger to true
                    RoutingHopOutcome.Skipped -> colors.faint to true
                    RoutingHopOutcome.Pending -> colors.warning to true
                }
            }
        }

        // 在途：两段连线虚线流动，网关外圈脉冲。
        val busy = frame.waiting.maxOfOrNull { it.alpha } ?: 0f
        if (busy > 0f) {
            val dashPhase = (nowElapsedMs % WallpaperTimeline.DASH_PERIOD_MS).toFloat() / WallpaperTimeline.DASH_PERIOD_MS
            frame.waiting.forEach { drawFlowWires(canvas, stage, frame, it, colors.warning, dashed = true, phase = dashPhase) }
            val pulse = (nowElapsedMs % 1_400L).toFloat() / 1_400f
            stroke.strokeWidth = dp(2f)
            stroke.color = faded(colors.primary, (1f - pulse) * 0.63f * busy)
            canvas.drawCircle(stage.hubX, stage.hubY, stage.hubRadius + dp(4f) + pulse * dp(14f), stroke)
        }

        drawHub(canvas, stage)
        frame.agents.forEach { node -> drawNode(canvas, stage, node, stage.agentX, agentColor(node)) }
        frame.targets.forEach { node -> drawNode(canvas, stage, node, stage.targetX, null) }
        frame.active?.let { drawDot(canvas, stage, frame, it) }

        frame.caption?.let { drawCaption(canvas, stage, it) }
        frame.scene?.takeIf { it.flows.isNotEmpty() }?.let { drawStats(canvas, stage, it.stats) }
    }

    /** 状态贴着舞台往上排：折成两行时把名字顶上去，不往舞台里挤。 */
    private fun drawStatus(canvas: Canvas, stage: Stage, status: StatusLine) {
        text.textAlign = Paint.Align.CENTER
        text.textSize = dp(13f)
        text.color = when (status.tone) {
            StatusTone.Live -> colors.success
            StatusTone.Warning -> colors.warning
            StatusTone.Neutral -> colors.muted
        }.toArgb()
        val lines = statusLines.of(status.text, null, stage.textWidth, text::measureText)
        val firstY = stage.height * 0.30f - (lines.size - 1) * dp(18f)
        lines.forEachIndexed { index, line -> canvas.drawText(line, stage.hubX, firstY + index * dp(18f), text) }
        text.textSize = dp(11f)
        text.color = colors.faint.toArgb()
        canvas.drawText(look.text(R.string.routing_wallpaper_label), stage.hubX, firstY - dp(22f), text)
    }

    private fun drawHub(canvas: Canvas, stage: Stage) {
        fill.color = colors.primaryFill.toArgb()
        canvas.drawCircle(stage.hubX, stage.hubY, stage.hubRadius, fill)
        val label = look.text(R.string.routing_hub_gateway)
        text.textAlign = Paint.Align.CENTER
        text.textSize = dp(11f)
        // 「Gateway」比「网关」长，缩到圆里放得下。
        val room = stage.hubRadius * 2f - dp(8f)
        val wide = text.measureText(label)
        if (wide > room) text.textSize = dp(11f) * room / wide
        text.color = colors.onPrimaryFill.toArgb()
        canvas.drawText(label, stage.hubX, stage.hubY + dp(4f), text)
    }

    private fun drawNode(canvas: Canvas, stage: Stage, placed: PlacedNode, x: Float, accent: Color?) {
        val node = placed.node
        val y = stage.y(placed)
        rect.set(x - stage.nodeWidth / 2f, y - stage.nodeHeight / 2f, x + stage.nodeWidth / 2f, y + stage.nodeHeight / 2f)
        fill.color = faded(colors.card, placed.alpha)
        canvas.drawRoundRect(rect, dp(10f), dp(10f), fill)
        stroke.pathEffect = null
        stroke.strokeWidth = dp(1f)
        stroke.color = faded(v2Blend(borderColor(placed.was), borderColor(node.state), placed.settled), placed.alpha)
        canvas.drawRoundRect(rect, dp(10f), dp(10f), stroke)

        val dotX = rect.left + dp(12f)
        fill.color = faded(accent ?: v2Blend(stateColor(placed.was), stateColor(node.state), placed.settled), placed.alpha)
        canvas.drawCircle(dotX, y, dp(3.5f), fill)

        text.textAlign = Paint.Align.LEFT
        text.textSize = dp(12f)
        text.color = faded(colors.text, placed.alpha)
        val tag = node.status?.takeIf { node.state == RoutingNodeState.Failed }?.toString()
        val tagWidth = tag?.let { text.measureText(it) + dp(8f) } ?: 0f
        canvas.drawText(fitLabel(node.label, rect.right - dotX - dp(10f) - tagWidth), dotX + dp(8f), y + dp(4f), text)
        if (tag != null) {
            text.textAlign = Paint.Align.RIGHT
            text.color = faded(colors.dangerText, placed.alpha * placed.settled)
            canvas.drawText(tag, rect.right - dp(8f), y + dp(4f), text)
        }
    }

    private fun borderColor(state: RoutingNodeState): Color =
        if (state == RoutingNodeState.Failed) colors.danger else colors.cardBorder

    private fun stateColor(state: RoutingNodeState): Color = when (state) {
        RoutingNodeState.Ok -> colors.success
        RoutingNodeState.Failed -> colors.danger
        RoutingNodeState.Busy -> colors.warning
        RoutingNodeState.Idle -> colors.faint
    }

    /** Agent 的身份色（[RoutingScene.agentSlots]）；折叠进 `+N` 的没有，用灰。 */
    private fun agentColor(node: PlacedNode): Color = node.chartSlot?.let { colors.chart[it] } ?: colors.faint

    /**
     * 一条流经过的连线：Agent→网关，以及网关→它尝试过的每个成员（折叠的落到 +N）。
     * [hopStyle] 给每条上游连线单独定颜色与是否虚线；默认与 Agent 那段相同。
     */
    private fun drawFlowWires(
        canvas: Canvas,
        stage: Stage,
        frame: WallpaperFrame,
        wires: FlowWires,
        color: Color,
        dashed: Boolean,
        phase: Float,
        hopStyle: (RoutingHop) -> Pair<Color, Boolean> = { color to dashed },
    ) {
        fun style(wireColor: Color, wireDashed: Boolean, node: PlacedNode) {
            stroke.color = faded(wireColor, wires.alpha * node.alpha)
            stroke.pathEffect = if (wireDashed) flowingDash(phase) else null
        }
        stroke.strokeWidth = dp(2f)
        agentOf(frame, wires.flow)?.let { node ->
            style(color, dashed, node)
            drawAgentWire(canvas, stage, node)
        }
        wires.flow.hops.forEach { hop ->
            val node = targetOf(frame, hop) ?: return@forEach
            val (hopColor, hopDashed) = hopStyle(hop)
            style(hopColor, hopDashed, node)
            drawTargetWire(canvas, stage, node)
        }
        stroke.pathEffect = null
    }

    private fun drawDot(canvas: Canvas, stage: Stage, frame: WallpaperFrame, active: ActivePlay) {
        val flow = active.flow
        val agent = agentOf(frame, flow) ?: return
        val agentColor = if (agent.chartSlot == null) colors.primary else agentColor(agent)
        var position = active.progress
        var failed = false
        val color: Color
        if (active.segment == 0) {
            setAgentWire(stage, agent)
            color = agentColor
        } else {
            val hop = flow.hops.getOrNull(active.segment - 1) ?: return
            setTargetWire(stage, targetOf(frame, hop) ?: return)
            color = when (hop.outcome) {
                RoutingHopOutcome.Ok -> colors.success
                RoutingHopOutcome.Skipped -> colors.faint
                RoutingHopOutcome.Pending -> agentColor
                RoutingHopOutcome.Failed, RoutingHopOutcome.Rejected -> {
                    failed = true
                    position = WallpaperTimeline.failedPosition(position)
                    colors.danger
                }
            }
        }
        val alpha = WallpaperTimeline.dotAlpha(active.progress, failed)
        measure.setPath(path, false)
        measure.getPosTan(measure.length * position.coerceIn(0f, 1f), pos, null)
        fill.color = faded(color, alpha / 3f)
        canvas.drawCircle(pos[0], pos[1], dp(7f), fill)
        fill.color = faded(color, alpha)
        canvas.drawCircle(pos[0], pos[1], dp(3.5f), fill)
    }

    /** 说明最多两行，位子按两行留：换成一句短的也不带着下面的统计上下跳，一行时放在正中。 */
    private fun drawCaption(canvas: Canvas, stage: Stage, caption: RoutingCaption) {
        text.textAlign = Paint.Align.CENTER
        text.textSize = dp(12f)
        text.color = colors.muted.toArgb()
        val lines = captionLines.of(caption.sentence, caption.ago, stage.textWidth, text::measureText)
        val firstY = stage.bottom + dp(if (lines.size > 1) 28f else 36f)
        lines.forEachIndexed { index, line -> canvas.drawText(line, stage.hubX, firstY + index * dp(17f), text) }
    }

    private fun drawStats(canvas: Canvas, stage: Stage, stats: RoutingStats) {
        text.textAlign = Paint.Align.CENTER
        text.textSize = dp(11f)
        text.color = colors.faint.toArgb()
        val line = listOf(
            R.string.routing_phase_inflight to stats.inflight,
            R.string.routing_stat_rerouted to stats.rerouted,
            R.string.routing_stat_failed to stats.failed
        ).joinToString(" · ") { (label, count) -> "${look.text(label)} $count" }
        canvas.drawText(line, stage.hubX, stage.bottom + dp(STATS_BELOW_STAGE), text)
    }

    /** 这条流画在哪个 Agent 上：名单上的那个，折叠了就是 `+N`，都没有时是它正在淡出的那个。 */
    private fun agentOf(frame: WallpaperFrame, flow: RoutingFlow): PlacedNode? =
        find(frame.agents, flow.agent, RoutingSnapshots.FOLDED_AGENTS)

    private fun targetOf(frame: WallpaperFrame, hop: RoutingHop): PlacedNode? =
        find(frame.targets, hop.target, RoutingSnapshots.FOLDED_TARGETS)

    private fun find(nodes: List<PlacedNode>, id: String, folded: String): PlacedNode? =
        nodes.firstOrNull { it.node.id == id && !it.leaving }
            ?: nodes.firstOrNull { it.node.id == folded && !it.leaving }
            ?: nodes.firstOrNull { it.node.id == id }

    private fun setAgentWire(stage: Stage, node: PlacedNode) =
        setWire(stage.agentX + stage.nodeWidth / 2f, stage.y(node), stage.hubX - stage.hubRadius, stage.hubY)

    private fun setTargetWire(stage: Stage, node: PlacedNode) =
        setWire(stage.hubX + stage.hubRadius, stage.hubY, stage.targetX - stage.nodeWidth / 2f, stage.y(node))

    private fun setWire(x1: Float, y1: Float, x2: Float, y2: Float) {
        val mid = (x1 + x2) / 2f
        path.reset()
        path.moveTo(x1, y1)
        path.cubicTo(mid, y1, mid, y2, x2, y2)
    }

    private fun drawAgentWire(canvas: Canvas, stage: Stage, node: PlacedNode) {
        setAgentWire(stage, node)
        canvas.drawPath(path, stroke)
    }

    private fun drawTargetWire(canvas: Canvas, stage: Stage, node: PlacedNode) {
        setTargetWire(stage, node)
        canvas.drawPath(path, stroke)
    }

    /** 保留尾部（模型名不同的部分通常在后面），中间用省略号。 */
    private fun fitLabel(label: String, maxWidth: Float): String {
        if (fittedLabels.size > 64) fittedLabels.clear()
        return fittedLabels.getOrPut(label to maxWidth) {
            if (text.measureText(label) <= maxWidth) return@getOrPut label
            var keep = label.length - 1
            while (keep > 2) {
                val head = (keep - 1) / 2
                val candidate = label.take(head) + "…" + label.takeLast(keep - head)
                if (text.measureText(candidate) <= maxWidth) return@getOrPut candidate
                keep--
            }
            "…"
        }
    }

    private fun faded(color: Color, alpha: Float): Int = color.copy(alpha = color.alpha * alpha).toArgb()

    /** 排好行的一句话；句子和宽度都没变就用上次排好的。 */
    private class Wrapped {
        private var asked: Triple<String, String?, Float>? = null
        private var lines = emptyList<String>()

        fun of(sentence: String, ago: String?, maxWidth: Float, measure: (String) -> Float): List<String> {
            val now = Triple(sentence, ago, maxWidth)
            if (now != asked) {
                asked = now
                lines = twoLines(sentence, ago, maxWidth, measure)
            }
            return lines
        }
    }

    private companion object {
        const val IDLE_WIRE_ALPHA = 1f / 3f

        /** 统计写在舞台下面多远（dp），中间是说明的两行位子。 */
        const val STATS_BELOW_STAGE = 73f
    }
}
