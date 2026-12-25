package com.jeidorf.tokenledger.mobile.ui.routing
import com.jeidorf.tokenledger.mobile.ui.controls.sourceTileInitials
import com.jeidorf.tokenledger.mobile.wallpaper.FadingWires
import com.jeidorf.tokenledger.mobile.wallpaper.WallpaperTimeline

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.routing.RoutingFlow
import com.jeidorf.tokenledger.mobile.routing.RoutingFlowPhase
import com.jeidorf.tokenledger.mobile.routing.RoutingHopOutcome
import com.jeidorf.tokenledger.mobile.routing.RoutingNode
import com.jeidorf.tokenledger.mobile.routing.RoutingNodeState
import com.jeidorf.tokenledger.mobile.routing.RoutingPlaybackQueue
import com.jeidorf.tokenledger.mobile.routing.RoutingPlaybackTracker
import com.jeidorf.tokenledger.mobile.routing.RoutingScene
import com.jeidorf.tokenledger.mobile.routing.RoutingSnapshots
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankedSpots
import com.jeidorf.tokenledger.mobile.ui.foundation.readableOn
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Lit
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Blend
import kotlin.math.roundToInt
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.LocalContext

private val AGENT_TILE_HEIGHT = 60.dp
private val AGENT_INITIALS_SIZE = 24.dp
private val AGENT_GAP = 8.dp
private val AGENT_MAX_WIDTH = 96.dp
private val HUB_GAP = 34.dp
private val HUB_HEIGHT = 56.dp
private val HUB_MAX_WIDTH = 150.dp
private val TARGET_TOP_GAP = 26.dp
private val TARGET_ROW_HEIGHT = 40.dp
private val TARGET_ROW_GAP = 6.dp
private val TARGET_INSET = 22.dp
private val GUTTER_X = 8.dp

/** 虚线流动只要 30 帧就看起来连贯；不跟着 90/120 Hz 屏逐帧重画。 */
internal const val DASH_FRAME_MS = 33L

// 段落时长、段间隔与总时长上限都取自 [WallpaperTimeline]：那才是这套动画时序的权威定义
//（它的注释写着「数字与桌面路由舞台一致」）。此前这里自己写了一份 700 / 250 / 4000，
// 漂开时壁纸与看板的路由动画快慢会不同——而两处都只是数字，没有测试会提醒。
private val SEGMENT_MS get() = WallpaperTimeline.SEGMENT_MS.toInt()
private val SEGMENT_GAP_MS get() = WallpaperTimeline.GAP_MS
private val MAX_PLAY_MS get() = WallpaperTimeline.MAX_PLAY_MS.toInt()

/** Agent 身份色，按名字定（[RoutingScene.agentSlots]），换了名次颜色跟着人走；折叠的 `+N` 没有，用灰。 */
private fun routingAgentColor(palette: MobileV2Palette, scene: RoutingScene, agent: String): Color {
    val slot = scene.agentSlots[agent] ?: return palette.muted
    return if (palette.isEInk) palette.muted else palette.tokens.chart[slot]
}

/**
 * 大字号时块要跟着文字长高：[base] 是 100% 字号下的块高，[textNow] 是此刻字号下块里文字占的高度，
 * [textAtBase] 是同样文字在 100% 下的高度。只长不缩，100% 时与原版面逐像素一致。
 */
internal fun grownBlockHeight(base: Float, textNow: Float, textAtBase: Float): Float =
    base + (textNow - textAtBase).coerceAtLeast(0f)

/** 此刻字号下块里各行文字的高度（像素），以及它们在 100% 字号下的高度。 */
private data class StageText(
    val agentNow: Float,
    val agentBase: Float,
    val hubNow: Float,
    val hubBase: Float,
    val targetNow: Float,
    val targetBase: Float
)

private data class StageGeometry(
    val width: Float,
    val height: Float,
    val agentTileHeight: Float,
    val hubHeight: Float,
    val targetRowHeight: Float,
    val agentCenters: List<Offset>,
    val agentWidth: Float,
    val hubTop: Float,
    val hubBottom: Float,
    val hubCenterX: Float,
    val hubWidth: Float,
    val targetCenters: List<Offset>,
    val targetLeft: Float,
    val gutterX: Float
)

private fun stageGeometry(widthPx: Float, agents: Int, targets: Int, text: StageText, px: (Dp) -> Float): StageGeometry {
    val agentTileHeight = grownBlockHeight(px(AGENT_TILE_HEIGHT), text.agentNow, text.agentBase)
    val hubHeight = grownBlockHeight(px(HUB_HEIGHT), text.hubNow, text.hubBase)
    val targetRowHeight = grownBlockHeight(px(TARGET_ROW_HEIGHT), text.targetNow, text.targetBase)
    val agentCount = agents.coerceAtLeast(1)
    // Agent 少时块不拉满整行，按最大宽度居中排。
    val agentWidth = minOf((widthPx - px(AGENT_GAP) * (agentCount - 1)) / agentCount, px(AGENT_MAX_WIDTH))
    val agentRowStart = (widthPx - agentWidth * agentCount - px(AGENT_GAP) * (agentCount - 1)) / 2f
    val agentCenters = List(agents) { index ->
        Offset(agentRowStart + index * (agentWidth + px(AGENT_GAP)) + agentWidth / 2f, agentTileHeight)
    }
    val hubTop = agentTileHeight + px(HUB_GAP)
    val hubBottom = hubTop + hubHeight
    val targetTop = hubBottom + px(TARGET_TOP_GAP)
    val rowStep = targetRowHeight + px(TARGET_ROW_GAP)
    val targetCenters = List(targets) { index ->
        Offset(px(TARGET_INSET), targetTop + index * rowStep + targetRowHeight / 2f)
    }
    val height = if (targets == 0) hubBottom else targetTop + targets * rowStep - px(TARGET_ROW_GAP)
    return StageGeometry(
        width = widthPx,
        height = height,
        agentTileHeight = agentTileHeight,
        hubHeight = hubHeight,
        targetRowHeight = targetRowHeight,
        agentCenters = agentCenters,
        agentWidth = agentWidth,
        hubTop = hubTop,
        hubBottom = hubBottom,
        hubCenterX = widthPx / 2f,
        hubWidth = minOf(px(HUB_MAX_WIDTH), widthPx * 0.5f),
        targetCenters = targetCenters,
        targetLeft = px(TARGET_INSET),
        gutterX = px(GUTTER_X)
    )
}

private fun agentWire(g: StageGeometry, index: Int): Path = Path().apply {
    val from = g.agentCenters[index]
    moveTo(from.x, from.y)
    val bend = (g.hubTop - from.y) * 0.55f
    cubicTo(from.x, from.y + bend, g.hubCenterX, g.hubTop - bend, g.hubCenterX, g.hubTop)
}

private fun targetWire(g: StageGeometry, index: Int): Path = Path().apply {
    val to = g.targetCenters[index]
    moveTo(g.hubCenterX, g.hubBottom)
    val curveEnd = minOf(to.y, g.hubBottom + (g.targetCenters.first().y - g.hubBottom) * 0.7f)
    cubicTo(g.hubCenterX, g.hubBottom + 16f, g.gutterX, g.hubBottom + 6f, g.gutterX, curveEnd)
    lineTo(g.gutterX, to.y)
    lineTo(to.x, to.y)
}

/** 播放中的一条流：第几段、段内进度、这段的颜色与是否失败回弹。 */
private data class PlayingDot(val path: Path, val progress: Float, val color: Color, val bounce: Boolean)

/** 一套几何下的全部连线，几何不变就一直复用，不在每帧里重新建 Path。 */
private class StageWires(g: StageGeometry, agents: Int, targets: Int) {
    val agents: List<Path> = List(agents) { agentWire(g, it) }
    val targets: List<Path> = List(targets) { targetWire(g, it) }
}

/**
 * 网关舞台（设计文档 docs/design/routing-animation-v1.md 的手机竖排版）：Agent 一排在上，
 * 网关居中，上游成员一列在下；连线从网关下沿弯到左侧竖线再接到各成员行。
 *
 * - 在途：Agent→网关、网关→成员两段虚线流动；成员行描白边，写「应答中…」。
 * - 新出现的已结束流：光点按尝试顺序依次跑，失败的一段变危险色、跑到近处回弹消失。
 * - 最近 [RoutingSnapshots.RECENT_LIT_MS] 内结束的最新一条流，连线按结果点亮（成功绿、失败危险色虚线），到点自己淡掉。
 *   手机读到的快照比桌面晚 5～10 秒，所以停留比桌面的 12 秒长。
 * - 最近用过的总排在最前，来一条新请求就会换位：Agent 与成员按身份认，从原来那格滑过去，颜色跟着人走。
 * - 关闭动画（系统设置或墨水屏）时不流动、不跑光点，只保留点亮状态与说明。
 */
@Composable
internal fun V2RoutingStage(
    palette: MobileV2Palette,
    scene: RoutingScene,
    nowServerMs: Long,
    modifier: Modifier = Modifier
) {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val agentIndex = scene.agents.withIndex().associate { (index, node) -> node.id to index }
    val targetIndex = scene.targets.withIndex().associate { (index, node) -> node.id to index }
    val agentColor = { agent: String -> routingAgentColor(palette, scene, agent) }
    val latest = scene.flows.firstOrNull { it.phase != RoutingFlowPhase.Inflight }
        ?.takeIf { nowServerMs - it.atServerMs in 0 until RoutingSnapshots.RECENT_LIT_MS }
    val inflight = scene.flows.filter { it.phase == RoutingFlowPhase.Inflight }
    val lifecycleOwner = LocalLifecycleOwner.current

    // 点亮的和在途的连线：来了淡入，走了淡出。虚线流动用帧时钟推相位（0.7 秒一周期），不经 tween：关动画时根本不跑。
    // 每 DASH_FRAME_MS 才推一次，高刷屏上也只重画 30 次/秒。
    val litWires = remember { FadingWires().apply { update(listOfNotNull(latest), 0L, animate = false) } }
    val flowingWires = remember { FadingWires().apply { update(inflight, 0L, animate = false) } }
    var frameMs by remember { mutableLongStateOf(0L) }
    LaunchedEffect(latest, inflight, motion) {
        do {
            withFrameMillis { ms ->
                litWires.update(listOfNotNull(latest), ms, motion)
                flowingWires.update(inflight, ms, motion)
                frameMs = ms
            }
            delay(DASH_FRAME_MS)
        } while (motion && (inflight.isNotEmpty() || litWires.moving(frameMs) || flowingWires.moving(frameMs)))
    }

    // 新出现的流排队依次播放；只在动画开启时跑光点。
    val tracker = remember { RoutingPlaybackTracker() }
    var playing by remember { mutableStateOf<Pair<RoutingFlow, Float>?>(null) }
    val queue = remember { RoutingPlaybackQueue() }
    // 有新流入队时叫醒播放循环；队列空时循环挂起等它，不再每 250 ms 醒一次查队列。
    val wake = remember { Channel<Unit>(Channel.CONFLATED) }
    val currentNow by rememberUpdatedState(nowServerMs)
    val currentScene by rememberUpdatedState(scene)
    // 键里带上阶段：同一个在途请求变成已结束时也要重新判断要不要播放。
    val flowIds = scene.flows.joinToString(",") { "${it.id}:${it.phase}" }
    LaunchedEffect(flowIds, scene.playable) {
        val fresh = tracker.takeNew(scene, currentNow)
        if (motion && fresh.isNotEmpty()) {
            queue.offer(fresh)
            wake.trySend(Unit)
        }
    }
    LaunchedEffect(motion, lifecycleOwner) {
        if (!motion) return@LaunchedEffect
        // 应用退到后台就停下，回到前台再接着播队列里还能播的。
        lifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
            val progress = Animatable(0f)
            try {
                while (true) {
                    val next = queue.next(currentScene, currentNow)
                    if (next == null) {
                        wake.receive()
                        continue
                    }
                    val segments = 1 + next.hops.size
                    val perSegment = minOf(SEGMENT_MS.toLong(), MAX_PLAY_MS / segments.toLong()).toInt()
                    for (segment in 0 until segments) {
                        progress.snapTo(0f)
                        playing = next to segment.toFloat()
                        progress.animateTo(1f, ledgerTween(perSegment, motion, easing = LinearEasing)) {
                            playing = next to (segment + value)
                        }
                        delay(SEGMENT_GAP_MS.coerceAtMost(perSegment / 2L))
                    }
                    playing = null
                }
            } finally {
                playing = null
            }
        }
    }

    BoxWithConstraints(modifier.fillMaxWidth()) {
        val density = LocalDensity.current
        val px = { dp: Dp -> with(density) { dp.toPx() } }
        val widthPx = with(density) { maxWidth.toPx() }
        val g = remember(widthPx, scene.agents.size, scene.targets.size, density) {
            val caption = with(density) { LedgerType.caption.lineHeight.toPx() }
            val title = with(density) { LedgerType.titleS.lineHeight.toPx() }
            val label = with(density) { LedgerType.label.lineHeight.toPx() }
            val text = StageText(
                agentNow = maxOf(px(AGENT_INITIALS_SIZE), caption) + caption,
                agentBase = px(AGENT_INITIALS_SIZE) + px(16.dp),
                hubNow = title + caption,
                hubBase = px(20.dp) + px(16.dp),
                targetNow = label,
                targetBase = px(20.dp)
            )
            stageGeometry(widthPx, scene.agents.size, scene.targets.size, text, px)
        }
        val wires = remember(g) { StageWires(g, scene.agents.size, scene.targets.size) }
        val measure = remember { PathMeasure() }
        val heightDp = with(density) { g.height.toDp() }
        val agentWidthDp = with(density) { g.agentWidth.toDp() }
        val agentTileHeightDp = with(density) { g.agentTileHeight.toDp() }
        val targetWidthDp = with(density) { (g.width - g.targetLeft).toDp() }
        val targetRowHeightDp = with(density) { g.targetRowHeight.toDp() }
        val agentSpots = remember(g) {
            g.agentCenters.map { IntOffset((it.x - g.agentWidth / 2f).roundToInt(), 0) }
        }
        val targetSpots = remember(g) {
            g.targetCenters.map { IntOffset(it.x.roundToInt(), (it.y - g.targetRowHeight / 2f).roundToInt()) }
        }
        val summary = stageSummary(scene, ResourceTextLookup(LocalContext.current.resources))

        Box(
            Modifier
                .fillMaxWidth()
                .height(heightDp)
                .clearAndSetSemantics { contentDescription = summary }
        ) {
            Canvas(Modifier.fillMaxSize()) {
                val idle = palette.divider
                val thin = Stroke(width = 1.25.dp.toPx(), cap = StrokeCap.Round)
                val lit = Stroke(width = 1.5.dp.toPx(), cap = StrokeCap.Round)
                val failedLit = Stroke(
                    width = 1.5.dp.toPx(),
                    cap = StrokeCap.Round,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))
                )
                wires.agents.forEach { drawPath(it, idle, style = thin) }
                wires.targets.forEach { drawPath(it, idle, style = thin) }

                // 最近结束的一条：按结果点亮。
                litWires.shown(frameMs).forEach { (flow, alpha) ->
                    agentIndex[flow.agent]?.let {
                        drawPath(wires.agents[it], agentColor(flow.agent), alpha = alpha, style = lit)
                    }
                    flow.hops.forEach { hop ->
                        val index = targetIndex[hop.target] ?: return@forEach
                        val ok = hop.outcome == RoutingHopOutcome.Ok
                        drawPath(
                            wires.targets[index],
                            if (ok) palette.tokens.success else palette.tokens.danger,
                            alpha = alpha,
                            style = if (ok) lit else failedLit
                        )
                    }
                }
                // 在途：两段虚线流动。相位每帧都变，所以只有这一个 Stroke 按帧新建，所有在途连线共用。
                val waiting = flowingWires.shown(frameMs)
                if (waiting.isNotEmpty()) {
                    val dash = -18f * ((frameMs % SEGMENT_MS) / SEGMENT_MS.toFloat())
                    val flowing = Stroke(
                        width = 1.5.dp.toPx(),
                        cap = StrokeCap.Round,
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 4.dp.toPx()), dash.dp.toPx())
                    )
                    waiting.forEach { (flow, alpha) ->
                        val color = agentColor(flow.agent)
                        agentIndex[flow.agent]?.let { drawPath(wires.agents[it], color, alpha = alpha, style = flowing) }
                        flow.hops.forEach { hop ->
                            targetIndex[hop.target]?.let { drawPath(wires.targets[it], color, alpha = alpha, style = flowing) }
                        }
                    }
                }
                playing?.let { (flow, position) ->
                    playingDot(wires, flow, position, agentIndex, targetIndex, agentColor(flow.agent), palette)?.let { drawDot(it, measure) }
                }
            }

            V2RankedSpots(
                palette = palette,
                items = scene.agents,
                identity = { it.id },
                spots = agentSpots,
                modifier = Modifier.fillMaxSize()
            ) { _, node ->
                V2RoutingAgentTile(
                    palette = palette,
                    node = node,
                    color = agentColor(node.id),
                    modifier = Modifier.width(agentWidthDp).height(agentTileHeightDp)
                )
            }
            V2RoutingHub(
                palette = palette,
                scene = scene,
                busy = inflight.isNotEmpty(),
                modifier = Modifier
                    .offset(
                        x = with(density) { (g.hubCenterX - g.hubWidth / 2f).toDp() },
                        y = with(density) { g.hubTop.toDp() }
                    )
                    .width(with(density) { g.hubWidth.toDp() })
                    .height(with(density) { g.hubHeight.toDp() })
            )
            V2RankedSpots(
                palette = palette,
                items = scene.targets,
                identity = { it.id },
                spots = targetSpots,
                modifier = Modifier.fillMaxSize()
            ) { _, node ->
                V2RoutingTargetRow(
                    palette = palette,
                    node = node,
                    lit = latest?.hops?.any { it.target == node.id && it.outcome == RoutingHopOutcome.Ok } == true,
                    modifier = Modifier.width(targetWidthDp).height(targetRowHeightDp)
                )
            }
        }
    }
}

private fun playingDot(
    wires: StageWires,
    flow: RoutingFlow,
    position: Float,
    agentIndex: Map<String, Int>,
    targetIndex: Map<String, Int>,
    color: Color,
    palette: MobileV2Palette
): PlayingDot? {
    val segment = position.toInt()
    val progress = position - segment
    if (segment == 0) {
        // 折叠进 +N 的 Agent 从折叠节点出发。
        val index = agentIndex[flow.agent] ?: agentIndex[RoutingSnapshots.FOLDED_AGENTS] ?: return null
        return PlayingDot(wires.agents[index], progress, color, bounce = false)
    }
    val hop = flow.hops.getOrNull(segment - 1) ?: return null
    val index = targetIndex[hop.target] ?: targetIndex[RoutingSnapshots.FOLDED_TARGETS] ?: return null
    val ok = hop.outcome == RoutingHopOutcome.Ok || hop.outcome == RoutingHopOutcome.Pending
    return PlayingDot(wires.targets[index], progress, if (ok) color else palette.tokens.danger, bounce = !ok)
}

private fun DrawScope.drawDot(dot: PlayingDot, measure: PathMeasure) {
    measure.setPath(dot.path, false)
    val length = measure.length
    if (length <= 0f) return
    // 失败的一段跑到 85% 处回弹并淡出。
    val travel = if (dot.bounce) {
        if (dot.progress < 0.7f) dot.progress / 0.7f * 0.85f else 0.85f - (dot.progress - 0.7f) / 0.3f * 0.15f
    } else dot.progress
    val alpha = if (dot.bounce && dot.progress > 0.7f) 1f - (dot.progress - 0.7f) / 0.3f else 1f
    val point = measure.getPosition(travel * length)
    drawCircle(dot.color.copy(alpha = alpha * 0.25f), radius = 7.dp.toPx(), center = point)
    drawCircle(dot.color.copy(alpha = alpha), radius = 3.5.dp.toPx(), center = point)
}

private fun stageSummary(scene: RoutingScene, look: TextLookup): String {
    val separator = look.text(R.string.list_name_separator)
    val agents = scene.agents.filter { it.more == null }.joinToString(separator) { it.label }
    val busy = scene.targets.filter { it.state == RoutingNodeState.Busy }.joinToString(separator) { it.label }
    val failed = scene.targets.filter { it.state == RoutingNodeState.Failed }.joinToString(separator) { node ->
        node.status?.let { look.text(R.string.routing_flow_hop_status, node.label, it) }
            ?: look.text(R.string.routing_flow_hop_failed, node.label)
    }
    return buildString {
        append(look.text(R.string.routing_stage_title))
        append(
            if (agents.isEmpty()) {
                look.text(R.string.routing_stage_no_agents)
            } else {
                look.text(R.string.routing_stage_agents, agents)
            }
        )
        if (busy.isNotEmpty()) append(look.text(R.string.routing_stage_busy_clause, busy))
        if (failed.isNotEmpty()) append(look.text(R.string.routing_stage_failed_clause, failed))
    }
}

@Composable
private fun V2RoutingAgentTile(palette: MobileV2Palette, node: RoutingNode, color: Color, modifier: Modifier) {
    val shape = RoundedCornerShape(LedgerRadius.xl)
    val folded = node.more != null
    val busy by rememberV2Lit(palette, node.state == RoutingNodeState.Busy)
    Column(
        modifier = modifier
            .background(palette.surfaceContainerLow, shape)
            .border(LedgerStroke.hairline, v2Blend(palette.divider, color, busy), shape)
            .padding(horizontal = 4.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)
    ) {
        Box(
            Modifier
                .defaultMinSize(minWidth = AGENT_INITIALS_SIZE, minHeight = AGENT_INITIALS_SIZE)
                .background(if (palette.isEInk || folded) Color.Transparent else color.copy(alpha = 0.18f), RoundedCornerShape(LedgerRadius.md))
                .then(if (palette.isEInk) Modifier.border(LedgerStroke.hairline, palette.text, RoundedCornerShape(LedgerRadius.md)) else Modifier),
            contentAlignment = Alignment.Center
        ) {
            Text(
                if (folded) node.label else sourceTileInitials(node.label),
                // 身份色本身当小字只有 2.8～4.3:1，按底色调到至少 4.5:1，色相不变。
                color = if (palette.isEInk || folded) palette.text else readableOn(color, color.copy(alpha = 0.18f).compositeOver(palette.surfaceContainerLow), palette.text),
                fontSize = LedgerFont.caption,
                fontWeight = FontWeight.Bold,
                maxLines = 1
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (!folded) Box(Modifier.size(6.dp).background(color, CircleShape))
            Text(
                if (folded) stringResource(R.string.routing_node_more) else node.label,
                color = palette.text,
                style = LedgerType.caption,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun V2RoutingHub(palette: MobileV2Palette, scene: RoutingScene, busy: Boolean, modifier: Modifier) {
    val shape = RoundedCornerShape(LedgerRadius.xl + 2.dp)
    val liveSources = scene.devices.filter { it.live }.flatMap { it.sources }.filter { it.reachable }
        .map { it.id }.distinct().map { stringResource(it.labelRes) }
    Column(
        modifier = modifier
            .background(palette.surface, shape)
            .border(1.5.dp, if (busy || scene.playable) palette.text else palette.divider, shape)
            .padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically)
    ) {
        Text(stringResource(R.string.routing_hub_gateway), color = palette.text, style = LedgerType.titleS, maxLines = 1)
        Text(
            if (liveSources.isEmpty()) {
                stringResource(R.string.routing_hub_disconnected)
            } else {
                liveSources.joinToString(" · ")
            },
            color = palette.muted,
            style = LedgerType.caption,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/** 成员行的右侧状态词。 */
internal fun routingTargetStatus(node: RoutingNode, look: TextLookup): String = when (node.state) {
    RoutingNodeState.Busy -> look.text(R.string.routing_node_busy)
    RoutingNodeState.Ok -> look.text(R.string.routing_node_ok)
    RoutingNodeState.Failed -> when (node.status) {
        null -> look.text(R.string.routing_stage_status_failed)
        429 -> look.text(R.string.routing_node_throttled)
        else -> look.text(R.string.routing_stage_status_returned, node.status)
    }
    RoutingNodeState.Idle ->
        if (node.more != null) look.text(R.string.routing_node_others) else look.text(R.string.routing_node_skipped)
}

@Composable
private fun V2RoutingTargetRow(palette: MobileV2Palette, node: RoutingNode, lit: Boolean, modifier: Modifier) {
    val sceneLook = ResourceTextLookup(LocalContext.current.resources)
    val shape = RoundedCornerShape(LedgerRadius.xl)
    // 正在应答、刚用过的成员亮着，到点淡回去。
    val on by rememberV2Lit(palette, node.state == RoutingNodeState.Busy || lit)
    val failed = node.state == RoutingNodeState.Failed
    val provider = node.label.substringBefore('/')
    val model = node.label.substringAfter('/', "")
    Row(
        modifier = modifier
            .background(palette.surfaceContainer.copy(alpha = palette.surfaceContainer.alpha * on), shape)
            .then(
                if (failed) Modifier.dashedBorder(palette.tokens.danger.copy(alpha = 0.7f), shape)
                else Modifier.border(lerp(LedgerStroke.hairline, 1.5.dp, on), v2Blend(palette.divider, palette.text, on), shape)
            )
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Box(
            Modifier
                .size(10.dp)
                // 空心的圈里慢慢填满；两头各画各的一种，不叠边。
                .then(if (on > 0f) Modifier.background(palette.text.copy(alpha = palette.text.alpha * on), CircleShape) else Modifier)
                .then(if (on < 1f) Modifier.border(1.5.dp, v2Blend(palette.muted, palette.text, on), CircleShape) else Modifier)
        )
        // 名字和型号先让：放不下时它们写到省略号为止，右边的状态总是完整的。
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                if (node.more != null) node.label else provider,
                color = if (failed) palette.muted else palette.text,
                style = LedgerType.label,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                model,
                color = palette.muted,
                style = LedgerType.meta,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
        }
        Text(
            routingTargetStatus(node, sceneLook),
            color = if (failed) palette.danger else v2Blend(palette.muted, palette.text, on),
            style = LedgerType.meta,
            maxLines = 1
        )
    }
}

private fun Modifier.dashedBorder(color: Color, shape: Shape): Modifier = drawBehind {
    val path = Path().apply { addOutline(shape.createOutline(size, layoutDirection, this@drawBehind)) }
    drawPath(
        path,
        color,
        style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx())))
    )
}
