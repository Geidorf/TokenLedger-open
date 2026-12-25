package com.jeidorf.tokenledger.mobile.ui.routing

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.routing.RoutingEmptyReason
import com.jeidorf.tokenledger.mobile.routing.RoutingFlow
import com.jeidorf.tokenledger.mobile.routing.RoutingFlowPhase
import com.jeidorf.tokenledger.mobile.routing.RoutingHopOutcome
import com.jeidorf.tokenledger.mobile.routing.RoutingLiveness
import com.jeidorf.tokenledger.mobile.routing.RoutingReadFailure
import com.jeidorf.tokenledger.mobile.routing.RoutingScene
import com.jeidorf.tokenledger.mobile.routing.RoutingSnapshots
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankedRows
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Reserved
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SecondaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Overdue
import com.jeidorf.tokenledger.mobile.ui.onboarding.LocalOpenFirstRunGuide
import android.content.res.Resources
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.TextLookup

/** 「最近调用」最多列几条（快照本身最多 24 条）。 */
private const val RECENT_ROWS = 12

/**
 * 「路由」一级页（重构 R4）：桌面网关的实时路由经云端快照（契约 routing-snapshot-v1）中转到手机，
 * 这里画 Agent → 网关 → 上游成员的舞台和最近调用。没有快照、桌面离线、云端没部署时如实说明，
 * 不画假的流向、不编数字；快照有 5～10 秒延迟，时间一律写「N 秒前」。
 */
internal fun LazyListScope.v2RoutingItems(palette: MobileV2Palette, feed: RoutingFeed, spread: Boolean = false) {
    item(key = "routing-page", contentType = "routing") {
        V2RoutingPage(palette, feed, spread)
    }
}

/**
 * [spread]：平板横屏与手机横屏（Expanded 宽度）把舞台和最近调用左右并排，舞台占六成宽、
 * 横向铺开，不用先往下滚才看到最近调用。
 */
@Composable
private fun V2RoutingPage(palette: MobileV2Palette, feed: RoutingFeed, spread: Boolean = false) {
    val now = rememberRoutingServerNow(feed)
    val scene = remember(feed.result, now / 1_000L) { feed.result?.let { RoutingSnapshots.merge(it, now) } }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        V2RoutingEyebrow(palette, feed, scene)
        val blocker = routingBlocker(feed, scene, LocalContext.current.resources)
        if (blocker != null) {
            // 桌面还没开路由同步时给接入步骤的入口；外壳没提供引导（单独预览）时不画。
            val openGuide = LocalOpenFirstRunGuide.current
                ?.takeIf { scene?.empty == RoutingEmptyReason.NoSnapshot }
            // 第一次读取先等一阵才说「正在读取」，位子先留好；很快就到的不会先闪一句再换成舞台。
            val saysSo = rememberV2Overdue(feed.loading, atStart = false) || !feed.loading
            V2Card(palette) {
                V2Reserved(palette, visible = saysSo) {
                    Column {
                        Text(blocker.first, color = palette.text, style = LedgerType.titleM)
                        Text(blocker.second, color = palette.muted, fontSize = LedgerFont.label, modifier = Modifier.padding(top = 4.dp))
                    }
                }
                if (openGuide != null) {
                    V2SecondaryButton(
                        palette,
                        stringResource(R.string.routing_open_guide),
                        onClick = openGuide,
                        modifier = Modifier.padding(top = 12.dp).fillMaxWidth()
                    )
                }
            }
        }
        if (scene != null && scene.empty == null) {
            if (spread) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.Top) {
                    V2Card(palette, modifier = Modifier.weight(3f)) {
                        V2RoutingStage(palette, scene, now)
                        V2RoutingFooter(palette, scene, now)
                    }
                    Column(Modifier.weight(2f)) {
                        V2RoutingRecent(palette, scene.flows.take(RECENT_ROWS), now)
                    }
                }
            } else {
                V2Card(palette) {
                    V2RoutingStage(palette, scene, now)
                    V2RoutingFooter(palette, scene, now)
                }
                V2RoutingRecent(palette, scene.flows.take(RECENT_ROWS), now)
            }
        }
    }
}

/** 挡住舞台的原因：标题 + 说明。null 表示可以画舞台。句子进资源（ADR-ARCH-294）。 */
internal fun routingBlocker(feed: RoutingFeed, scene: RoutingScene?, res: Resources): Pair<String, String>? {
    if (!feed.signedIn) {
        return res.getString(R.string.routing_blocked_sign_in_title) to
            res.getString(R.string.routing_blocked_sign_in_body)
    }
    if (scene == null) {
        return when (feed.failure) {
            null -> res.getString(R.string.routing_blocked_loading_title) to
                res.getString(R.string.routing_blocked_loading_body)
            RoutingReadFailure.NotDeployed -> res.getString(R.string.routing_blocked_not_deployed_title) to
                res.getString(R.string.routing_blocked_not_deployed_body)
            RoutingReadFailure.Unauthorized -> res.getString(R.string.routing_blocked_unauthorized_title) to
                res.getString(R.string.routing_blocked_unauthorized_body)
            RoutingReadFailure.BadFormat -> res.getString(R.string.routing_blocked_bad_format_title) to
                res.getString(R.string.routing_blocked_bad_format_body)
            RoutingReadFailure.Unavailable -> res.getString(R.string.routing_blocked_unavailable_title) to
                res.getString(R.string.routing_blocked_unavailable_body)
        }
    }
    return when (scene.empty) {
        RoutingEmptyReason.NoSnapshot -> res.getString(R.string.routing_empty_no_snapshot_title) to
            res.getString(R.string.routing_empty_no_snapshot_body)
        RoutingEmptyReason.Offline -> {
            val minutes = (scene.liveness as? RoutingLiveness.Offline)?.minutes ?: 1L
            res.getString(R.string.routing_empty_offline_title, minutes) to
                res.getString(R.string.routing_empty_offline_body)
        }
        RoutingEmptyReason.Idle -> res.getString(R.string.routing_empty_idle_title) to
            res.getString(R.string.routing_empty_idle_body)
        null -> null
    }
}

/** 页首一行：ROUTING · 状态点 · 实时 / 离线 / 读取失败。 */
@Composable
private fun V2RoutingEyebrow(palette: MobileV2Palette, feed: RoutingFeed, scene: RoutingScene?) {
    val (dot, text) = routingStatusLine(palette, feed, scene, LocalContext.current.resources)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 2.dp)
            .semantics(mergeDescendants = true) { heading() },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text("ROUTING", color = palette.muted, style = LedgerType.caption, fontWeight = FontWeight.SemiBold)
        Box(Modifier.size(6.dp).background(dot, CircleShape))
        Text(text, color = palette.muted, style = LedgerType.meta, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

private fun routingStatusLine(
    palette: MobileV2Palette,
    feed: RoutingFeed,
    scene: RoutingScene?,
    res: Resources
): Pair<Color, String> {
    val stale = if (feed.failure != null && scene != null) res.getString(R.string.routing_stale_suffix) else ""
    return when (val liveness = scene?.liveness) {
        is RoutingLiveness.Live -> palette.tokens.success to
            res.getString(R.string.routing_status_live, ago(liveness.ageMs, ResourceTextLookup(res)), stale)
        is RoutingLiveness.Offline -> palette.tokens.warning to
            res.getString(R.string.routing_status_offline, liveness.minutes, stale)
        RoutingLiveness.NoSnapshot -> palette.faint to res.getString(R.string.routing_status_never_opened)
        null -> (if (feed.failure != null) palette.tokens.danger else palette.faint) to
            res.getString(
                if (feed.failure != null) R.string.routing_status_failed else R.string.routing_status_reading
            )
    }
}

/** 「N 秒前」：快照有延迟，不把回放说成此刻。句子从资源取（ADR-ARCH-358）。 */
internal fun ago(ageMs: Long, look: TextLookup): String {
    val seconds = (ageMs / 1_000L).coerceAtLeast(0L)
    return when {
        seconds < 5 -> look.text(R.string.routing_ago_just_now)
        seconds < 60 -> look.text(R.string.routing_ago_seconds, seconds)
        seconds < 3_600 -> look.text(R.string.routing_ago_minutes, seconds / 60)
        else -> look.text(R.string.routing_ago_hours, seconds / 3_600)
    }
}

/** 舞台下方那句说明：最新一条流 + 多久之前；「N 秒前」每秒都变。 */
internal fun routingFooterCaption(latest: RoutingFlow?, now: Long, look: TextLookup): String = latest?.let { flow ->
    val age = now - flow.atServerMs
    val prefix = if (flow.phase != RoutingFlowPhase.Inflight && age >= RECENT_LIT_MS) {
        look.text(R.string.routing_footer_recent_prefix)
    } else {
        ""
    }
    "$prefix${RoutingSnapshots.describe(flow)}" +
        if (flow.phase == RoutingFlowPhase.Inflight) "" else " · ${ago(age, look)}"
}.orEmpty()

/** 读屏礼貌播报区此刻的内容，以及它说的是哪条流。 */
internal data class RoutingAnnouncement(val flowId: String?, val text: String)


/**
 * 读屏礼貌播报的内容：只说流本身，不带「N 秒前」与「最近：」。
 * 播报区的文字一变 TalkBack 就念一遍；带上每秒都变的时间，一条流在第一分钟里会被念五十多次。
 * 反过来，换了一条流但说法完全相同（同一 Agent、同一上游、同样结果）时文字不变，就不会念，
 * 所以这时加「又一条：」与上一句区分开。时间仍能在「最近调用」列表里逐行读到。
 */
internal fun nextRoutingAnnouncement(
    previous: RoutingAnnouncement?,
    latest: RoutingFlow?,
    look: TextLookup
): RoutingAnnouncement {
    if (latest == null) return RoutingAnnouncement(null, "")
    val base = RoutingSnapshots.describe(latest)
    val againPrefix = look.text(R.string.routing_announce_again_prefix)
    if (previous?.flowId == latest.id && previous.text.removePrefix(againPrefix) == base) return previous
    val text = if (previous?.flowId != latest.id && previous?.text == base) againPrefix + base else base
    return RoutingAnnouncement(latest.id, text)
}

/** 记住上一次播报的内容，跨重组比较；不是状态，改它不触发重组。 */
private class RoutingAnnouncementHolder(var last: RoutingAnnouncement? = null)

/** 舞台下方：最新一条流的一句话说明（读屏礼貌播报）+ 请求 / 转路 / 报错。 */
@Composable
private fun V2RoutingFooter(palette: MobileV2Palette, scene: RoutingScene, now: Long) {
    val latest = scene.flows.firstOrNull()
    val footerLook = ResourceTextLookup(LocalContext.current.resources)
    val caption = routingFooterCaption(latest, now, footerLook)
    val holder = remember { RoutingAnnouncementHolder() }
    val announcement = remember(latest?.id, latest?.let(RoutingSnapshots::describe)) {
        nextRoutingAnnouncement(holder.last, latest, footerLook).also { holder.last = it }
    }.text
    HorizontalDivider(color = palette.divider, modifier = Modifier.padding(top = 12.dp))
    val captionText = @Composable { modifier: Modifier ->
        Text(
            caption,
            color = palette.text,
            style = LedgerType.meta,
            modifier = modifier.clearAndSetSemantics {
                contentDescription = announcement
                liveRegion = LiveRegionMode.Polite
            }
        )
    }
    val stats = @Composable {
        V2RoutingStat(
            palette,
            scene.stats.requests + scene.stats.inflight,
            stringResource(R.string.routing_stat_requests)
        )
        V2RoutingStat(palette, scene.stats.rerouted, stringResource(R.string.routing_stat_rerouted))
        V2RoutingStat(palette, scene.stats.failed, stringResource(R.string.routing_stat_failed))
    }
    if (routingFooterStacks(LocalDensity.current.fontScale)) {
        // 大字号时三个数字会把说明挤成一列窄条（200% 下一句话折成九行），改成说明在上、数字在下。
        Column(
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            captionText(Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) { stats() }
        }
    } else {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            captionText(Modifier.weight(1f))
            stats()
        }
    }
}

/** 字号放大到 150% 及以上时，舞台下方的说明与三个数字改成上下排。 */
internal fun routingFooterStacks(fontScale: Float): Boolean = fontScale >= 1.5f

@Composable
private fun V2RoutingStat(palette: MobileV2Palette, value: Int, label: String) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.clearAndSetSemantics { contentDescription = "$label $value" }
    ) {
        Text(value.toString(), color = palette.text, style = LedgerType.numS)
        Text(label, color = palette.muted, style = LedgerType.caption)
    }
}

@Composable
private fun V2RoutingRecent(palette: MobileV2Palette, flows: List<RoutingFlow>, now: Long) {
    if (flows.isEmpty()) return
    V2Card(palette) {
        Text(
            stringResource(R.string.routing_recent_calls),
            color = palette.text,
            style = LedgerType.titleS,
            modifier = Modifier.semantics { heading() }
        )
        // 新的一条从最上面进来，已经在看的那几条往下让位，看得出是同一条。
        V2RankedRows(palette, flows, identity = { it.id }) { index, flow ->
            Column {
                if (index > 0) HorizontalDivider(color = palette.divider)
                V2RoutingRecentRow(palette, flow, now)
            }
        }
    }
}

/** 调用行的状态词与颜色。 */
internal fun routingPhaseLabel(flow: RoutingFlow, res: Resources): String = res.getString(
    when (flow.phase) {
        RoutingFlowPhase.Inflight -> R.string.routing_phase_inflight
        RoutingFlowPhase.Routed ->
            if (flow.hops.size > 1) R.string.routing_phase_rerouted_connected else R.string.routing_phase_connected
        RoutingFlowPhase.Done ->
            if (flow.hops.size > 1) R.string.routing_phase_rerouted_done else R.string.routing_phase_done
        RoutingFlowPhase.Failed -> R.string.routing_phase_failed
    }
)

/** 尝试链：openai/gpt-5 429 → deepseek/deepseek-chat。 */
internal fun routingHopChain(flow: RoutingFlow, res: Resources): String =
    flow.hops.joinToString(" → ") { hop ->
        val mark = when (hop.outcome) {
            RoutingHopOutcome.Ok, RoutingHopOutcome.Pending -> ""
            // 前导空格由代码给：aapt2 会削掉资源首尾空白（ADR-ARCH-254）。
            RoutingHopOutcome.Skipped -> " " + res.getString(R.string.routing_hop_skipped)
            RoutingHopOutcome.Rejected -> hop.status?.let { " $it" }
                ?: (" " + res.getString(R.string.routing_hop_rejected))
            RoutingHopOutcome.Failed -> hop.status?.let { " $it" }
                ?: (" " + res.getString(R.string.routing_hop_failed))
        }
        hop.target + mark
    }.ifEmpty { res.getString(R.string.routing_hop_choosing) }

@Composable
private fun V2RoutingRecentRow(palette: MobileV2Palette, flow: RoutingFlow, now: Long) {
    val phaseColor = when (flow.phase) {
        RoutingFlowPhase.Failed -> palette.danger
        RoutingFlowPhase.Inflight -> palette.text
        else -> palette.green
    }
    // `clearAndSetSemantics { }` 不是 composable（ADR-ARCH-272）：整句先算好。
    val rowLook = ResourceTextLookup(LocalContext.current.resources)
    val rowAgo = ago(now - flow.atServerMs, rowLook)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 10.dp)
            .clearAndSetSemantics {
                contentDescription = RoutingSnapshots.describe(flow) + "，" + rowAgo
            },
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        // 右边的结果对着第一行：走过的路折成两行时也不往下掉，一列看下来都在同一处。
        Column(Modifier.weight(1f).alignByBaseline(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                buildString {
                    append(flow.agent)
                    if (flow.via.isNotEmpty()) append(" · ").append(flow.via)
                },
                color = palette.text,
                style = LedgerType.label,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                routingHopChain(flow, LocalContext.current.resources),
                color = palette.muted,
                style = LedgerType.meta,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
        Column(
            Modifier.alignByBaseline(),
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            Text(routingPhaseLabel(flow, LocalContext.current.resources), color = phaseColor, style = LedgerType.labelS)
            Text(rowAgo, color = palette.faint, style = LedgerType.caption)
        }
    }
}
