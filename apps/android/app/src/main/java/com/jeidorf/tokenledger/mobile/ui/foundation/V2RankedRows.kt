package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.animation.core.animate
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * 一列按名次排的行（来源、模型、设备、会话、最近调用）。每一行按 [identity] 认身份：数据换了，
 * 还是同一个人就还是同一行——条滑到新读数，名次变了从原来的位置滑到新的名次，新上榜的在自己的位置淡入。
 * 整列换成另一批人（换了维度）谈不上谁动了谁，直接就位；第一次出现也是。
 *
 * 排版一步到位、画面追上去：列高当场就是新的，途中只在绘制阶段挪每一行自己的图层，不重新测量，
 * 所以上面某一行长高时下面跟着让位，不会拖在后面。
 */
@Composable
internal fun <T> V2RankedRows(
    palette: MobileV2Palette,
    rows: List<T>,
    identity: (T) -> Any,
    modifier: Modifier = Modifier,
    spacing: Dp = 0.dp,
    row: @Composable (index: Int, item: T) -> Unit
) {
    V2Ranked(palette, rows, identity, modifier.fillMaxWidth(), Modifier.fillMaxWidth(), row) { measurables, constraints ->
        val gap = spacing.roundToPx()
        val loose = constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)
        val placeables = measurables.map { it.measure(loose) }
        val height = placeables.sumOf { it.height } + gap * (placeables.size - 1).coerceAtLeast(0)
        var top = 0
        V2RankedPlan(
            width = if (constraints.hasBoundedWidth) constraints.maxWidth else placeables.maxOfOrNull { it.width } ?: 0,
            height = height.coerceAtLeast(constraints.minHeight),
            placeables = placeables,
            spots = placeables.map { placeable -> IntOffset(0, top).also { top += placeable.height + gap } }
        )
    }
}

/**
 * 按格子摆的几块（路由舞台的 Agent 与成员）：第几名放在 [spots] 的第几格，换了名次、或者多了少了人重新分格，
 * 都从原来那格滑过去，其余规矩同 [V2RankedRows]。块的大小由 [item] 自己定，这里只占满给它的地方。
 */
@Composable
internal fun <T> V2RankedSpots(
    palette: MobileV2Palette,
    items: List<T>,
    identity: (T) -> Any,
    spots: List<IntOffset>,
    modifier: Modifier = Modifier,
    item: @Composable (index: Int, item: T) -> Unit
) {
    V2Ranked(palette, items, identity, modifier, Modifier, item, slideWithSpot = true) { measurables, constraints ->
        V2RankedPlan(
            width = constraints.maxWidth,
            height = constraints.maxHeight,
            placeables = measurables.map { it.measure(Constraints()) },
            spots = spots
        )
    }
}

/** 排好的一版：整块多大、每一块量出来的样子、各自摆在哪。 */
private class V2RankedPlan(
    val width: Int,
    val height: Int,
    val placeables: List<Placeable>,
    val spots: List<IntOffset>
)

@Composable
private fun <T> V2Ranked(
    palette: MobileV2Palette,
    items: List<T>,
    identity: (T) -> Any,
    modifier: Modifier,
    eachModifier: Modifier,
    content: @Composable (index: Int, item: T) -> Unit,
    slideWithSpot: Boolean = false,
    plan: MeasureScope.(List<Measurable>, Constraints) -> V2RankedPlan
) {
    val motion = ledgerMotionEnabled(palette.isEInk)
    val scope = rememberCoroutineScope()
    Layout(
        content = {
            items.forEachIndexed { index, item ->
                key(identity(item)) {
                    val slide = remember { V2RankSlide(slideWithSpot) }
                    Box(eachModifier.layoutId(slide)) { content(index, item) }
                }
            }
        },
        modifier = modifier
    ) { measurables, constraints ->
        val slides = measurables.map { it.layoutId as V2RankSlide }
        val planned = plan(measurables, constraints)
        layout(planned.width, planned.height) {
            // 上一次就在这里的人一个都没有，说明整批都换了。
            val moves = motion && slides.any { it.placed }
            planned.placeables.forEachIndexed { index, placeable ->
                val slide = slides[index]
                val spot = planned.spots[index]
                slide.settleAt(index, spot.x, spot.y, if (moves) scope else null)
                placeable.placeWithLayer(spot) {
                    translationX = slide.offsetX
                    translationY = slide.offsetY
                    alpha = slide.shown
                }
            }
        }
    }
}

/**
 * 长列表（请求明细）里的一行：筛掉的淡出，新来的淡入，留下的滑到新位置。滚进屏幕的不算新来，第一次打开也不演。
 * 换查询时先跟着 [held] 变淡，见 [V2HeldContent]。要直接写在 `items(…) { }` 里，那一项的 key 得稳定。
 */
@Composable
internal fun LazyItemScope.V2ListRow(palette: MobileV2Palette, held: State<Float>, content: @Composable () -> Unit) {
    // 关掉动画时整个不挂：时长归零的淡入仍会空一帧。
    val moves = if (!ledgerMotionEnabled(palette.isEInk)) Modifier else Modifier.animateItem(
        fadeInSpec = ledgerTween(LedgerMotion.UPDATE_MILLIS),
        placementSpec = ledgerTween(LedgerMotion.UPDATE_MILLIS),
        fadeOutSpec = ledgerTween(LedgerMotion.FAST_MILLIS)
    )
    Box(moves) { V2HeldContent(held, content) }
}

/**
 * 一块上一次排第几、摆在哪，以及这一次还差多少没滑到。
 * 名次变了就滑；[withSpot] 为真时位置变了也滑。一列行里不能这样：上面某一行长高、整列挪位，都不算谁动了谁。
 */
internal class V2RankSlide(private val withSpot: Boolean = false) {
    private var place = -1
    private var x = 0
    private var y = 0
    private var job: Job? = null

    /** 开始滑的那一刻离新位置多远；0 就是没有在滑。 */
    private var fromX by mutableFloatStateOf(0f)
    private var fromY by mutableFloatStateOf(0f)
    /** 开始淡入的那一刻还差几成；0 就是已经在了。 */
    private var hidden by mutableFloatStateOf(0f)
    /** 这一程还剩几成。 */
    private var left by mutableFloatStateOf(0f)

    val placed: Boolean get() = place >= 0
    val offsetX: Float get() = fromX * left
    val offsetY: Float get() = fromY * left
    val shown: Float get() = 1f - hidden * left

    /**
     * 摆到第 [newPlace] 名、左上角 ([newX], [newY])。[scope] 为空时直接就位。
     * 在摆放时调用，写下的起点当帧就被图层读到，不会先闪到新位置。
     */
    fun settleAt(newPlace: Int, newX: Int, newY: Int, scope: CoroutineScope?) = Snapshot.withoutReadObservation {
        val changed = newPlace != place || (withSpot && (newX != x || newY != y))
        if (changed) {
            job?.cancel()
            if (scope == null) {
                left = 0f
            } else {
                // 半路又换了名次：从眼前的位置、眼前的深浅接着走。
                val nowX = if (placed) x + offsetX else newX.toFloat()
                val nowY = if (placed) y + offsetY else newY.toFloat()
                hidden = if (placed) 1f - shown else 1f
                fromX = nowX - newX
                fromY = nowY - newY
                left = 1f
                job = scope.launch {
                    animate(1f, 0f, animationSpec = ledgerTween(LedgerMotion.UPDATE_MILLIS)) { value, _ -> left = value }
                }
            }
        }
        place = newPlace
        x = newX
        y = newY
    }
}
