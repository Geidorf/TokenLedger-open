package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween

/*
 * 旧内容留在原位（DESIGN §6.2「稳定画布」）：查询先换、数据后到，中间这一段不清空、不收拢、不把人推回顶部。
 * 屏上放哪一份由 V2ShownStatsTracker（看板统计）和 V2Fetched（页面自己去读的内容）说了算，
 * 它看起来还算不算数由这里统一画。
 */

/** 旧内容变淡到几成；与桌面 `.tl-held` 同值。 */
private const val V2_HELD_ALPHA = 0.55f

/**
 * 屏上这份是换查询之前的（[previous]），新的还在路上：过了一阵还没到才变淡，到了就亮回来，见 [rememberV2Overdue]。
 * 很快就回来的看不到任何变化。变淡只说明「这些数还不是新的」，照样能读、能点。
 * 墨水屏没有半透明，由顶栏那行「仍是上次结果」说明。
 *
 * 一页里所有随查询变的内容共用同一份返回值，同一拍变淡、同一拍亮回来；只在绘制阶段读。
 */
@Composable
internal fun rememberV2HeldFade(palette: MobileV2Palette, previous: Boolean): State<Float> = animateFloatAsState(
    targetValue = if (rememberV2Overdue(previous) && !palette.isEInk) V2_HELD_ALPHA else 1f,
    animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, ledgerMotionEnabled(palette.isEInk)),
    label = "heldFade"
)

/** 随查询变的一小块（不在卡片里的那几行字），[held] 由 [rememberV2HeldFade] 给出。 */
internal fun Modifier.v2HeldFade(held: State<Float>): Modifier = graphicsLayer { alpha = held.value }

/** 正在作用于这一处的 [rememberV2HeldFade]；由 [V2Card] 自己接住。 */
internal val LocalV2HeldFade = staticCompositionLocalOf<State<Float>?> { null }

/**
 * 列表里随查询变的一项：里面的 [V2Card] 只淡内容，底、边、影留在原处，页面的骨架不跟着闪。
 * 控件（页签、范围条、搜索框、加载更多）和不随查询变的卡（额度、接入说明）不套。
 */
@Composable
internal fun V2HeldContent(held: State<Float>, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalV2HeldFade provides held, content = content)
}

/**
 * 页面自己去云端读来的一份内容，连同它回答的是哪个问题（[asked]：查询、时区这些）。重读从不先清空：
 * - 同一个问题重读：内容留在原位，读到了直接换上；没读到就还是它，[failure] 说明这一次没读成；
 * - 换了问题：旧的一份留在原位，但不算数（[isPreviousFor]）；新的到了直接换上，没读到就撤下来，不拿它充数；
 * - 换了账号：由持有它的一方整个换新，什么都不留。
 */
internal data class V2Fetched<T : Any, F : Any>(
    val asked: Any? = null,
    val value: T? = null,
    val failure: F? = null
) {
    fun read(asked: Any, value: T): V2Fetched<T, F> = V2Fetched(asked, value)

    fun failed(asked: Any, failure: F): V2Fetched<T, F> =
        V2Fetched(asked, value.takeIf { this.asked == asked }, failure)

    /** 手里这份回答的不是 [asked]。 */
    fun isPreviousFor(asked: Any): Boolean = value != null && this.asked != asked

    /** 问 [asked] 时没读成的原因；换了问题，上一个问题的原因就不再提。 */
    fun failureFor(asked: Any): F? = failure.takeIf { this.asked == asked }
}

/**
 * 页面自己去读的一块还没有内容时的卡：在读、没读成、没登录各一句 [message]，能重试的带按钮。
 * 第一次读（[pending]）先等一阵才说「正在读取」，位子先留好；重试途中原因留在原处，由按钮自己说在忙。
 */
@Composable
internal fun V2FetchStateCard(
    palette: MobileV2Palette,
    message: String,
    pending: Boolean,
    title: String? = null,
    onRetry: (() -> Unit)? = null,
    retrying: Boolean = false
) {
    val overdue = rememberV2Overdue(pending, atStart = false)
    V2Card(palette) {
        title?.let { Text(it, color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold) }
        V2Reserved(palette, visible = !pending || overdue) {
            Text(
                message,
                color = palette.muted,
                fontSize = LedgerFont.label,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
            )
        }
        onRetry?.let {
            Spacer(Modifier.height(LedgerSpace.md))
            V2SecondaryButton(
                palette = palette,
                label = stringResource(R.string.common_retry),
                onClick = it,
                modifier = Modifier.fillMaxWidth(),
                busyLabel = stringResource(R.string.common_loading),
                busy = retrying
            )
        }
    }
}

/** 这一次没读成、屏上还是上次读到的：在标题下面说一句，内容不动；下次读成了自己收起。 */
@Composable
internal fun V2LastResultNote(palette: MobileV2Palette, visible: Boolean) {
    V2Disclosure(palette, visible) {
        Text(
            stringResource(R.string.common_showing_last_result),
            color = palette.muted,
            fontSize = LedgerFont.caption,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
        )
    }
}
