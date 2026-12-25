package com.jeidorf.tokenledger.mobile.wallpaper

import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup
import com.jeidorf.tokenledger.mobile.routing.RoutingCaption
import com.jeidorf.tokenledger.mobile.routing.RoutingEmptyReason
import com.jeidorf.tokenledger.mobile.routing.RoutingFlow
import com.jeidorf.tokenledger.mobile.routing.RoutingFlowPhase
import com.jeidorf.tokenledger.mobile.routing.RoutingLiveness
import com.jeidorf.tokenledger.mobile.routing.RoutingPlaybackQueue
import com.jeidorf.tokenledger.mobile.routing.RoutingPlaybackTracker
import com.jeidorf.tokenledger.mobile.routing.RoutingReadFailure
import com.jeidorf.tokenledger.mobile.routing.RoutingScene
import com.jeidorf.tokenledger.mobile.routing.RoutingSnapshots
import com.jeidorf.tokenledger.mobile.routing.RoutingSnapshotsResult

/**
 * 一次读取云端快照的结果。时间用 `SystemClock.elapsedRealtime()`，不受手机改时间影响。
 * [account] 是这次读取用的已保存登录的用户 id；读取失败时也带上（读不到登录本身时为 null），
 * 换了账号就丢掉上一个账号留下的画面。
 */
internal sealed interface WallpaperRead {
    data class Ok(val result: RoutingSnapshotsResult, val readAtElapsedMs: Long, val account: String) : WallpaperRead
    /** 手机上没有登录云端账户。 */
    data object SignedOut : WallpaperRead
    /** 这个安装包没有配置云端地址。 */
    data object NotConfigured : WallpaperRead
    data class Failed(val reason: RoutingReadFailure, val account: String? = null) : WallpaperRead
}

internal enum class StatusTone { Live, Neutral, Warning }

internal data class StatusLine(val text: String, val tone: StatusTone)

/** 正在播放的一条流：光点在第 [segment] 段，走到 [progress]。 */
internal data class ActivePlay(val flow: RoutingFlow, val segment: Int, val progress: Float)

/** 画一帧需要的一切；渲染器只读它，不做决定。 */
internal data class WallpaperFrame(
    val status: StatusLine,
    /** null：还没读到过数据，或读不到（未登录、未部署）。 */
    val scene: RoutingScene?,
    /** 左右两列节点此刻画在哪、多亮，连同正在淡出的。 */
    val agents: List<PlacedNode>,
    val targets: List<PlacedNode>,
    /** 最下面的节点离舞台正中几行；说明跟在它下面，增减节点时一起滑。 */
    val lastRow: Float,
    val active: ActivePlay?,
    /** 播完后按结果点亮的连线。 */
    val lit: List<FlowWires>,
    /** 桌面在线时的在途请求：虚线流动、网关脉冲。 */
    val waiting: List<FlowWires>,
    val caption: RoutingCaption?,
    /** 最近一条点亮连线还要多久开始熄灭。 */
    val nextLingerEndMs: Long?,
    /** 还有一条流没播完；段与段之间的间隔里 [active] 为 null，但仍要继续排帧。 */
    val playing: Boolean,
    /** 有节点在换位，或有东西在淡入淡出。 */
    val moving: Boolean,
)

/**
 * 壁纸的状态机：吃进每次读取的结果，按契约 §5 决定播放什么，再按需要吐出一帧。
 * 纯 Kotlin，时间全部由调用方传入，便于单测；要说的话从 [look] 取，跟着系统语言。
 *
 * 诚实规则：
 * - 每条光点都对应快照里一条真实记录，且只在它第一次出现时播一次（[RoutingPlaybackTracker]）。
 * - 是否可播一律问 [RoutingScene.canPlay]：整体在线、所属设备在线、10 分钟内；排队的流出队时再问一遍。
 * - 桌面离线、没有快照、未登录、云端未部署时只显示原因，不播放。
 * - 说明里写「N 秒前」，不把几秒到一分钟后的回放说成实时。
 */
internal class WallpaperModel(
    private val look: TextLookup,
    private val tracker: RoutingPlaybackTracker = RoutingPlaybackTracker(),
) {
    private data class Playing(val flow: RoutingFlow, val startMs: Long, val plan: WallpaperTimeline.Plan)
    private data class Lit(val flow: RoutingFlow, val finishedAtMs: Long)

    private var latest: WallpaperRead? = null
    private var account: String? = null
    private var lastGood: WallpaperRead.Ok? = null
    private var queue = RoutingPlaybackQueue()
    private var playing: Playing? = null
    private val lit = LinkedHashMap<String, Lit>()

    private val agents = NodeColumn()
    private val targets = NodeColumn()
    private val lastRow = Glide(0f)
    private val litWires = FadingWires()
    private val waitingWires = FadingWires()
    /** 上一帧之后没有熄过屏：有变化就从上一帧的样子过渡过来。 */
    private var onScreen = false

    /** 刚亮屏：下一帧直接画成此刻的样子，不从熄屏前的样子滑过来。 */
    fun appear() {
        onScreen = false
    }

    fun accept(read: WallpaperRead, nowElapsedMs: Long) {
        latest = read
        val readAccount = when (read) {
            is WallpaperRead.Ok -> read.account
            is WallpaperRead.Failed -> read.account
            else -> null
        }
        // 壁纸不可见期间换了账号时收不到 SignedOut：按读取所用的账号判断，先清掉旧账号的画面。
        if (readAccount != null && readAccount != account) {
            clear()
            account = readAccount
        }
        when (read) {
            is WallpaperRead.Ok -> {
                lastGood = read
                val scene = sceneAt(nowElapsedMs) ?: return
                queue.offer(tracker.takeNew(scene, serverNow(nowElapsedMs)))
            }
            // 换账号或退出登录：旧账号的数据不能再画。
            WallpaperRead.SignedOut, WallpaperRead.NotConfigured -> {
                clear()
                account = null
            }
            is WallpaperRead.Failed -> if (read.reason == RoutingReadFailure.NotDeployed) clear()
        }
    }

    private fun clear() {
        lastGood = null
        queue = RoutingPlaybackQueue()
        playing = null
        lit.clear()
        // 旧账号的东西当场拿掉，不淡出。
        agents.clear()
        targets.clear()
        litWires.clear()
        waitingWires.clear()
    }

    private fun serverNow(nowElapsedMs: Long): Long {
        val good = lastGood ?: return 0L
        return good.result.serverTimeMs + (nowElapsedMs - good.readAtElapsedMs).coerceAtLeast(0L)
    }

    private fun sceneAt(nowElapsedMs: Long): RoutingScene? =
        lastGood?.let { RoutingSnapshots.merge(it.result, serverNow(nowElapsedMs)) }

    fun frame(nowElapsedMs: Long, reduceMotion: Boolean): WallpaperFrame {
        val scene = sceneAt(nowElapsedMs)
        val serverNow = serverNow(nowElapsedMs)
        val animate = onScreen && !reduceMotion
        onScreen = true
        advance(nowElapsedMs, reduceMotion, scene, serverNow)
        arrange(scene, nowElapsedMs, animate)
        val active = playing?.let { current ->
            WallpaperTimeline.cursor(current.plan, nowElapsedMs - current.startMs)
                ?.let { ActivePlay(current.flow, it.segment, it.progress) }
        }
        return WallpaperFrame(
            status = status(scene),
            scene = scene,
            agents = agents.placed(nowElapsedMs),
            targets = targets.placed(nowElapsedMs),
            lastRow = lastRow.at(nowElapsedMs),
            active = active,
            lit = litWires.shown(nowElapsedMs),
            waiting = waitingWires.shown(nowElapsedMs),
            caption = caption(scene, serverNow),
            nextLingerEndMs = lit.values.minOfOrNull { it.finishedAtMs + WallpaperTimeline.LINGER_MS - nowElapsedMs },
            playing = playing != null,
            moving = agents.moving(nowElapsedMs) || targets.moving(nowElapsedMs) || lastRow.moving(nowElapsedMs) ||
                litWires.moving(nowElapsedMs) || waitingWires.moving(nowElapsedMs),
        )
    }

    /** 把舞台摆成这一刻的样子；[animate] 时从上一帧的样子走过来。 */
    private fun arrange(scene: RoutingScene?, nowMs: Long, animate: Boolean) {
        agents.arrange(scene?.agents.orEmpty(), scene?.agentSlots.orEmpty(), nowMs, animate)
        targets.arrange(scene?.targets.orEmpty(), emptyMap(), nowMs, animate)
        val longest = maxOf(scene?.agents?.size ?: 0, scene?.targets?.size ?: 0)
        lastRow.aim(NodeColumn.lastRow(longest), nowMs, LedgerMotion.UPDATE_MILLIS, animate)
        litWires.update(lit.values.map { it.flow }, nowMs, animate)
        val waiting = scene?.takeIf { it.playable }?.flows.orEmpty().filter { it.phase == RoutingFlowPhase.Inflight }
        waitingWires.update(waiting, nowMs, animate)
    }

    private fun advance(nowMs: Long, reduceMotion: Boolean, scene: RoutingScene?, serverNow: Long) {
        playing?.let { current ->
            if (nowMs - current.startMs >= current.plan.totalMs) {
                lit[current.flow.id] = Lit(current.flow, current.startMs + current.plan.totalMs)
                playing = null
            }
        }
        // 出队时按当前场景复查：离线、设备掉线或已超出窗口的流直接丢掉，恢复在线后也不补播。
        fun nextPlayable(): RoutingFlow? = scene?.let { queue.next(it, serverNow) }
        if (reduceMotion) {
            // 减少动态效果：不跑光点，直接按结果点亮。
            playing?.let { lit[it.flow.id] = Lit(it.flow, nowMs) }
            playing = null
            while (true) {
                val flow = nextPlayable() ?: break
                lit[flow.id] = Lit(flow, nowMs)
            }
        } else if (playing == null) {
            nextPlayable()?.let { flow ->
                playing = Playing(flow, nowMs, WallpaperTimeline.plan(flow.hops.size))
            }
        }
        lit.entries.removeAll { !WallpaperTimeline.lit(it.value.finishedAtMs, nowMs) }
    }

    private fun status(scene: RoutingScene?): StatusLine {
        fun says(@StringRes id: Int, tone: StatusTone) = StatusLine(look.text(id), tone)
        return when (val read = latest) {
            null -> says(R.string.routing_live_empty_reading, StatusTone.Neutral)
            WallpaperRead.NotConfigured -> says(R.string.routing_wallpaper_not_configured, StatusTone.Warning)
            WallpaperRead.SignedOut -> says(R.string.routing_live_empty_signed_out, StatusTone.Warning)
            is WallpaperRead.Failed -> when {
                read.reason == RoutingReadFailure.NotDeployed ->
                    says(R.string.routing_live_empty_not_deployed, StatusTone.Warning)
                read.reason == RoutingReadFailure.Unauthorized ->
                    says(R.string.routing_live_empty_unauthorized, StatusTone.Warning)
                read.reason == RoutingReadFailure.BadFormat ->
                    says(R.string.routing_blocked_bad_format_body, StatusTone.Warning)
                scene == null || scene.liveness == RoutingLiveness.NoSnapshot ->
                    says(R.string.routing_blocked_unavailable_body, StatusTone.Warning)
                else -> StatusLine(RoutingSnapshots.freshness(scene.liveness, stale = true, look), StatusTone.Warning)
            }
            is WallpaperRead.Ok -> when (val liveness = scene?.liveness) {
                null -> says(R.string.routing_live_empty_reading, StatusTone.Neutral)
                // 路由页有整张卡片教怎么打开，这里只有一行，直接说去哪里开。
                RoutingLiveness.NoSnapshot -> says(R.string.routing_live_empty_unsynced, StatusTone.Neutral)
                is RoutingLiveness.Live -> StatusLine(
                    if (scene.empty == RoutingEmptyReason.Idle) {
                        look.text(R.string.routing_live_online, look.text(R.string.routing_live_empty_no_requests))
                    } else {
                        RoutingSnapshots.freshness(liveness, stale = false, look)
                    },
                    StatusTone.Live
                )
                is RoutingLiveness.Offline ->
                    StatusLine(RoutingSnapshots.freshness(liveness, stale = false, look), StatusTone.Neutral)
            }
        }
    }

    /** 舞台下面那句话：正在播的、在途的、刚播完的、最近的一条，依次找；桌面在线但还没有请求时说清这里会出现什么。 */
    private fun caption(scene: RoutingScene?, serverNow: Long): RoutingCaption? {
        if (scene == null) return null
        val flow = playing?.flow
            ?: scene.flows.firstOrNull { scene.playable && it.phase == RoutingFlowPhase.Inflight }
            ?: lit.values.maxByOrNull { it.finishedAtMs }?.flow
            ?: scene.flows.firstOrNull { it.phase != RoutingFlowPhase.Inflight }
        return when {
            flow != null -> RoutingSnapshots.caption(flow, serverNow, look)
            scene.playable -> RoutingCaption(look.text(R.string.routing_wallpaper_idle_hint), null)
            else -> null
        }
    }
}
