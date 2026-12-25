package com.jeidorf.tokenledger.mobile.routing

import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup
import org.json.JSONArray
import org.json.JSONObject
import java.time.OffsetDateTime

/**
 * 实时路由快照（契约 docs/contracts/routing-snapshot-v1.md）的 Android 侧模型：解析
 * `get_routing_snapshots_v1` 的返回体，合并多台桌面的快照，再按设计文档
 * docs/design/routing-animation-v1.md 的场景结构算出节点与统计。路由页与锁屏动态壁纸共用，
 * 这里只有纯 Kotlin，不碰 Android 与 Compose，便于单测；要说的话从 [TextLookup] 取，跟着系统语言。
 *
 * 诚实规则与桌面一致：每条流都对应桌面上的一条真实记录；没有快照、快照过期时只给出原因，
 * 不编流量；`routed` 只表示已接通（可能仍在流式），不算完成。
 */

enum class RoutingSourceId(val wire: String, @StringRes val labelRes: Int) {
    TokenLedger("tokenledger", R.string.routing_source_builtin),
    External("external", R.string.routing_source_external);

    companion object {
        fun fromWire(value: String): RoutingSourceId? = entries.firstOrNull { it.wire == value }
    }
}

enum class RoutingHopOutcome(val wire: String) {
    Ok("ok"), Failed("failed"), Rejected("rejected"), Skipped("skipped"), Pending("pending");

    companion object {
        fun fromWire(value: String): RoutingHopOutcome? = entries.firstOrNull { it.wire == value }
    }
}

/** 含义同设计文档：在途、已接通（可能仍在流式）、已结束且成功、没有成员接通。 */
enum class RoutingFlowPhase(val wire: String) {
    Inflight("inflight"), Routed("routed"), Done("done"), Failed("failed");

    companion object {
        fun fromWire(value: String): RoutingFlowPhase? = entries.firstOrNull { it.wire == value }
    }
}

data class RoutingHop(
    /** `供应商/模型`。 */
    val target: String,
    val outcome: RoutingHopOutcome,
    val status: Int? = null
)

data class RoutingFlow(
    /** 16 位十六进制，同一请求在前后快照中相同。 */
    val id: String,
    val source: RoutingSourceId,
    val agent: String,
    /** `group/<组 ID>` 或直连请求的模型名。 */
    val via: String,
    val phase: RoutingFlowPhase,
    /** 记录时间换算到服务器时钟后的毫秒数（在途流为开始时间）。 */
    val atServerMs: Long,
    /** 在途流在等什么：slot / rpm / upstream。 */
    val waitingOn: String? = null,
    val hops: List<RoutingHop> = emptyList(),
    /** 来自哪台桌面（契约 §3.1 的设备哈希）。 */
    val device: String = ""
)

data class RoutingSourceState(
    val id: RoutingSourceId,
    val reachable: Boolean,
    val note: String? = null
)

data class RoutingDeviceSnapshot(
    val device: String,
    /** 服务器收到这份快照的时间。 */
    val receivedAtMs: Long,
    val sources: List<RoutingSourceState>,
    /** 新在前；时间已换算到服务器时钟。 */
    val flows: List<RoutingFlow>
)

data class RoutingSnapshotsResult(
    val serverTimeMs: Long,
    /** 按 receivedAt 新在前。 */
    val snapshots: List<RoutingDeviceSnapshot>,
    /** 结构不合规而被跳过的快照条数（旧客户端遇到 v2 等）。 */
    val skipped: Int = 0
)

class RoutingSnapshotFormatException(message: String) : IllegalArgumentException(message)

enum class RoutingNodeState { Ok, Failed, Busy, Idle }

data class RoutingNode(
    val id: String,
    val label: String,
    /** 折叠的 `+N` 节点。 */
    val more: Int? = null,
    val state: RoutingNodeState = RoutingNodeState.Idle,
    /** 最近一次失败的状态码。 */
    val status: Int? = null
)

data class RoutingStats(val requests: Int, val rerouted: Int, val failed: Int, val inflight: Int)

/** 路由页与壁纸顶部的一句状态。 */
sealed interface RoutingLiveness {
    /** 云端没有任何快照：桌面没打开「把实时路由同步到手机」。 */
    data object NoSnapshot : RoutingLiveness
    /** 至少一台桌面在 90 秒内发过快照。[ageMs] 是最新那份的年龄。 */
    data class Live(val ageMs: Long) : RoutingLiveness
    /** 所有快照都超过 90 秒：桌面已离线 [minutes] 分钟（不足 1 分钟按 1 算）。 */
    data class Offline(val minutes: Long) : RoutingLiveness
}

data class RoutingDeviceSources(val device: String, val live: Boolean, val sources: List<RoutingSourceState>)

data class RoutingScene(
    val liveness: RoutingLiveness,
    val devices: List<RoutingDeviceSources>,
    val agents: List<RoutingNode>,
    val targets: List<RoutingNode>,
    /** 新在前，按 id 去重。 */
    val flows: List<RoutingFlow>,
    val stats: RoutingStats,
    /** null 表示有流可画。 */
    val empty: RoutingEmptyReason?
) {
    val playable: Boolean get() = liveness is RoutingLiveness.Live

    /** 每个 Agent 的身份色是第几个图表色，见 [RoutingSnapshots.agentChartSlots]；折叠的 `+N` 没有。 */
    val agentSlots: Map<String, Int> by lazy {
        RoutingSnapshots.agentChartSlots(agents.filter { it.more == null }.map { it.id })
    }

    /**
     * 这条流能不能播放：整体在线之外，它所属的设备自己也得在线。另一台设备在线不能让已离线设备的旧记录重新播放；
     * 没标设备的流（单机预览、测试）只看整体。
     */
    fun canPlay(flow: RoutingFlow, nowServerMs: Long): Boolean {
        if (!playable) return false
        if (nowServerMs - flow.atServerMs !in -5_000L until RoutingSnapshots.PLAYABLE_WITHIN_MS) return false
        return flow.device.isEmpty() || devices.isEmpty() || devices.any { it.device == flow.device && it.live }
    }
}

enum class RoutingEmptyReason { NoSnapshot, Offline, Idle }

/** 一条请求的说明：[sentence] 说它怎么样了，[ago] 是多久以前；在途的没有 [ago]。 */
internal data class RoutingCaption(val sentence: String, val ago: String?) {
    /** 写成一行。 */
    val text: String get() = if (ago == null) sentence else "$sentence · $ago"
}

object RoutingSnapshots {
    /** 快照超过这个年龄就算桌面离线（契约 §5）。 */
    const val OFFLINE_AFTER_MS = 90_000L
    /** 早于这个年龄的流不播放（契约 §5）。 */
    const val PLAYABLE_WITHIN_MS = 10 * 60_000L
    /** 结束后这么久以内算刚刚发生：路由页上连线还按结果亮着，说明前面不加「最近：」。 */
    const val RECENT_LIT_MS = 30_000L
    const val MAX_AGENTS = 4
    const val MAX_TARGETS = 5
    const val UNKNOWN_AGENT = "Agent"

    /**
     * 解析 `get_routing_snapshots_v1` 的返回体。外层结构不对时抛 [RoutingSnapshotFormatException]；
     * 单份快照不合规（例如以后的 v2）只跳过那一份并计入 [RoutingSnapshotsResult.skipped]。
     */
    fun parse(json: String): RoutingSnapshotsResult {
        val root = try {
            JSONObject(json)
        } catch (error: Exception) {
            throw RoutingSnapshotFormatException("routing snapshots: not a JSON object")
        }
        val serverTime = parseTime(root.optString("serverTime"))
            ?: throw RoutingSnapshotFormatException("routing snapshots: serverTime missing")
        val rows = root.optJSONArray("snapshots") ?: JSONArray()
        var skipped = 0
        val snapshots = buildList {
            for (index in 0 until rows.length()) {
                val parsed = rows.optJSONObject(index)?.let(::parseRow)
                if (parsed == null) skipped++ else add(parsed)
            }
        }.sortedByDescending { it.receivedAtMs }
        return RoutingSnapshotsResult(serverTime, snapshots, skipped)
    }

    private fun parseRow(row: JSONObject): RoutingDeviceSnapshot? {
        val device = row.optString("device").takeIf { it.isNotBlank() } ?: return null
        val receivedAt = parseTime(row.optString("receivedAt")) ?: return null
        val snapshot = row.optJSONObject("snapshot") ?: return null
        if (snapshot.optInt("v", -1) != 1) return null
        val generatedAt = parseTime(snapshot.optString("generatedAt")) ?: return null
        // 桌面时钟 → 服务器时钟：收到时间减生成时间（含一次网络延迟，秒级够用）。
        val offset = receivedAt - generatedAt
        val sources = snapshot.optJSONArray("sources").objects().mapNotNull { source ->
            val id = RoutingSourceId.fromWire(source.optString("id")) ?: return@mapNotNull null
            RoutingSourceState(id, source.optBoolean("reachable", false), source.optStringOrNull("note"))
        }.distinctBy { it.id }
        val flows = snapshot.optJSONArray("flows").objects().mapNotNull { parseFlow(it, offset, device) }
        return RoutingDeviceSnapshot(device, receivedAt, sources, flows)
    }

    private fun parseFlow(flow: JSONObject, offsetMs: Long, device: String): RoutingFlow? {
        val id = flow.optString("id").takeIf { it.isNotBlank() } ?: return null
        val source = RoutingSourceId.fromWire(flow.optString("source")) ?: return null
        val phase = RoutingFlowPhase.fromWire(flow.optString("phase")) ?: return null
        val at = parseTime(flow.optString("at")) ?: return null
        val hops = flow.optJSONArray("hops").objects().mapNotNull { hop ->
            val target = hop.optString("target").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val outcome = RoutingHopOutcome.fromWire(hop.optString("outcome")) ?: RoutingHopOutcome.Failed
            val status = if (hop.has("status") && !hop.isNull("status")) hop.optInt("status").takeIf { it in 100..599 } else null
            RoutingHop(target, outcome, status)
        }
        return RoutingFlow(
            id = id,
            source = source,
            agent = flow.optString("agent").trim().ifEmpty { UNKNOWN_AGENT },
            via = flow.optString("via").trim(),
            phase = phase,
            atServerMs = at + offsetMs,
            waitingOn = if (phase == RoutingFlowPhase.Inflight) flow.optStringOrNull("waitingOn") else null,
            hops = hops,
            device = device
        )
    }

    /**
     * 合并所有设备的快照并算出场景。[nowServerMs] 是手机此刻对应的服务器时间：
     * 读取时的 serverTime 加上读取后流逝的时间，不依赖手机与桌面时钟一致。
     */
    fun merge(result: RoutingSnapshotsResult, nowServerMs: Long = result.serverTimeMs): RoutingScene {
        if (result.snapshots.isEmpty()) {
            return emptyScene(RoutingLiveness.NoSnapshot, RoutingEmptyReason.NoSnapshot)
        }
        val freshest = result.snapshots.maxOf { it.receivedAtMs }
        val freshestAge = (nowServerMs - freshest).coerceAtLeast(0L)
        val liveness = if (freshestAge <= OFFLINE_AFTER_MS) {
            RoutingLiveness.Live(freshestAge)
        } else {
            RoutingLiveness.Offline((freshestAge / 60_000L).coerceAtLeast(1L))
        }
        val devices = result.snapshots.map { snapshot ->
            RoutingDeviceSources(snapshot.device, nowServerMs - snapshot.receivedAtMs <= OFFLINE_AFTER_MS, snapshot.sources)
        }
        val liveDevices = devices.filter { it.live }.map { it.device }.toSet()
        // 离线设备的在途流不能再当在途画（不知道它后来怎样了），只留已结束的记录给「最近调用」。
        val flows = result.snapshots
            .flatMap { it.flows }
            .filter { it.phase != RoutingFlowPhase.Inflight || it.device in liveDevices }
            .distinctBy { it.id }
            .sortedWith(compareByDescending<RoutingFlow> { it.atServerMs }.thenBy { it.id })
        val scene = sceneFromFlows(flows)
        val empty = when {
            liveness is RoutingLiveness.Offline && flows.isEmpty() -> RoutingEmptyReason.Offline
            flows.isEmpty() -> RoutingEmptyReason.Idle
            else -> null
        }
        return scene.copy(liveness = liveness, devices = devices, empty = empty)
    }

    private fun emptyScene(liveness: RoutingLiveness, reason: RoutingEmptyReason) = RoutingScene(
        liveness = liveness,
        devices = emptyList(),
        agents = emptyList(),
        targets = emptyList(),
        flows = emptyList(),
        stats = RoutingStats(0, 0, 0, 0),
        empty = reason
    )

    /** 节点与统计：与桌面 `buildRoutingScene` 同一套规则（最新的流决定节点状态，多出的折叠成 +N）。 */
    internal fun sceneFromFlows(flows: List<RoutingFlow>): RoutingScene {
        data class Ranked(var node: RoutingNode, val at: Long)

        val agents = LinkedHashMap<String, Ranked>()
        val targets = LinkedHashMap<String, Ranked>()
        for (flow in flows) {
            val agent = agents[flow.agent]
            if (agent == null) {
                val state = if (flow.phase == RoutingFlowPhase.Inflight) RoutingNodeState.Busy else RoutingNodeState.Idle
                agents[flow.agent] = Ranked(RoutingNode(flow.agent, flow.agent, state = state), flow.atServerMs)
            } else if (flow.phase == RoutingFlowPhase.Inflight) {
                agent.node = agent.node.copy(state = RoutingNodeState.Busy)
            }
            for (hop in flow.hops) {
                val existing = targets[hop.target]
                if (existing != null) {
                    if (hop.outcome == RoutingHopOutcome.Pending) existing.node = existing.node.copy(state = RoutingNodeState.Busy)
                    continue
                }
                val state = when (hop.outcome) {
                    RoutingHopOutcome.Pending -> RoutingNodeState.Busy
                    RoutingHopOutcome.Ok -> RoutingNodeState.Ok
                    RoutingHopOutcome.Skipped -> RoutingNodeState.Idle
                    RoutingHopOutcome.Failed, RoutingHopOutcome.Rejected -> RoutingNodeState.Failed
                }
                val status = if (hop.outcome == RoutingHopOutcome.Ok || hop.outcome == RoutingHopOutcome.Pending) null else hop.status
                targets[hop.target] = Ranked(RoutingNode(hop.target, hop.target, state = state, status = status), flow.atServerMs)
            }
        }
        fun fold(items: Collection<Ranked>, limit: Int, foldId: String): List<RoutingNode> {
            val sorted = items.sortedByDescending { it.at }
            val kept = sorted.take(limit).map { it.node }
            val folded = sorted.size - kept.size
            return if (folded > 0) kept + RoutingNode(foldId, "+$folded", more = folded) else kept
        }
        val stats = RoutingStats(
            requests = flows.count { it.phase != RoutingFlowPhase.Inflight },
            rerouted = flows.count { it.hops.size > 1 },
            failed = flows.count { it.phase == RoutingFlowPhase.Failed },
            inflight = flows.count { it.phase == RoutingFlowPhase.Inflight }
        )
        return RoutingScene(
            liveness = RoutingLiveness.NoSnapshot,
            devices = emptyList(),
            agents = fold(agents.values, MAX_AGENTS, FOLDED_AGENTS),
            targets = fold(targets.values, MAX_TARGETS, FOLDED_TARGETS),
            flows = flows,
            stats = stats,
            empty = if (flows.isEmpty()) RoutingEmptyReason.Idle else null
        )
    }

    /** Agent 身份色能用的图表色（`LedgerColors.chart` 的下标）：不用红绿琥珀，免得和状态混淆；与桌面同序。 */
    private val AGENT_CHART_SLOTS = intArrayOf(0, 1, 6, 2)

    /**
     * 每个 Agent 的身份色是第几个图表色，路由页、动态壁纸、小组件共用。
     * 名次每来一条请求就会变，颜色跟着名次发的话，同一个 Agent 一会儿一个色；所以按名字算：
     * 与桌面舞台同一个算法，撞上的往后找空的，谁先挑按名字排，与谁最近用过无关。
     */
    fun agentChartSlots(agents: Collection<String>): Map<String, Int> {
        val taken = LinkedHashMap<String, Int>()
        for (agent in agents.toSortedSet()) {
            val first = agent.hashCode().mod(AGENT_CHART_SLOTS.size)
            val order = AGENT_CHART_SLOTS.indices.map { AGENT_CHART_SLOTS[(first + it) % AGENT_CHART_SLOTS.size] }
            taken[agent] = order.firstOrNull { it !in taken.values } ?: order.first()
        }
        return taken
    }

    const val FOLDED_AGENTS = "+agents"
    const val FOLDED_TARGETS = "+targets"

    /** 一句话说明（与桌面 `describeFlow` 同一措辞），用于舞台下方说明、动态壁纸与读屏。 */
    internal fun describe(flow: RoutingFlow, look: TextLookup): String {
        val who = if (flow.agent == UNKNOWN_AGENT) {
            look.text(R.string.routing_flow_who_unknown)
        } else {
            look.text(R.string.routing_flow_who_agent, flow.agent)
        }
        val via = flow.via.ifEmpty { look.text(flow.source.labelRes) }
        if (flow.phase == RoutingFlowPhase.Inflight) {
            val wait = look.text(
                when (flow.waitingOn) {
                    "slot" -> R.string.routing_flow_wait_slot
                    "rpm" -> R.string.routing_flow_wait_rpm
                    "upstream" -> R.string.routing_flow_wait_upstream
                    else -> R.string.routing_flow_wait_other
                }
            )
            val target = flow.hops.firstOrNull()?.target
                ?: return look.text(R.string.routing_flow_inflight_routing, who, wait)
            return look.text(R.string.routing_flow_inflight_target, who, target, wait)
        }
        val last = flow.hops.lastOrNull()
        if (flow.phase == RoutingFlowPhase.Failed) {
            return when {
                flow.hops.size > 1 -> look.text(R.string.routing_flow_failed_all, who, via, flow.hops.size)
                last?.status != null -> look.text(R.string.routing_flow_failed_status, who, via, last.status)
                else -> look.text(R.string.routing_flow_failed, who, via)
            }
        }
        if (last == null) return look.text(R.string.routing_flow_handled, who, via)
        val failedHops = flow.hops.filter { it.outcome != RoutingHopOutcome.Ok }
        if (failedHops.isEmpty()) {
            return if (flow.phase == RoutingFlowPhase.Routed) {
                look.text(R.string.routing_flow_routed, who, via, last.target)
            } else {
                look.text(R.string.routing_flow_done, who, last.target)
            }
        }
        val switched = look.text(
            R.string.routing_flow_switched,
            failedHops.joinToString(look.text(R.string.a11y_list_separator)) { describeHop(it, look) },
            last.target
        )
        return if (flow.phase == RoutingFlowPhase.Routed) {
            look.text(R.string.routing_flow_routed_switched, who, via, switched)
        } else {
            look.text(R.string.routing_flow_done_switched, who, switched)
        }
    }

    /** 没走通的一跳：「openai/gpt-5 返回 429」；没有状态码就说失败。 */
    private fun describeHop(hop: RoutingHop, look: TextLookup): String =
        hop.status?.let { look.text(R.string.routing_flow_hop_status, hop.target, it) }
            ?: look.text(R.string.routing_flow_hop_failed, hop.target)

    /** 说明这条请求的一句话；过了 [RECENT_LIT_MS] 前面加「最近：」。路由页与动态壁纸共用。 */
    internal fun caption(flow: RoutingFlow, nowServerMs: Long, look: TextLookup): RoutingCaption {
        val sentence = describe(flow, look)
        if (flow.phase == RoutingFlowPhase.Inflight) return RoutingCaption(sentence, null)
        val age = nowServerMs - flow.atServerMs
        val prefix = if (age >= RECENT_LIT_MS) look.text(R.string.routing_footer_recent_prefix) else ""
        return RoutingCaption(prefix + sentence, ago(age, look))
    }

    /** 数据有多新；[stale] 时说明这一次没读到、显示的是上次的。路由页页首与动态壁纸共用。 */
    internal fun freshness(liveness: RoutingLiveness, stale: Boolean, look: TextLookup): String {
        val suffix = if (stale) look.text(R.string.routing_stale_suffix) else ""
        return when (liveness) {
            is RoutingLiveness.Live -> look.text(R.string.routing_status_live, ago(liveness.ageMs, look), suffix)
            is RoutingLiveness.Offline -> look.text(R.string.routing_status_offline, liveness.minutes, suffix)
            RoutingLiveness.NoSnapshot -> look.text(R.string.routing_status_never_opened)
        }
    }

    /** 「N 秒前」：快照有延迟，不把回放说成此刻。 */
    internal fun ago(ageMs: Long, look: TextLookup): String {
        val seconds = (ageMs / 1_000L).coerceAtLeast(0L)
        return when {
            seconds < 5 -> look.text(R.string.routing_ago_just_now)
            seconds < 60 -> look.text(R.string.routing_ago_seconds, seconds)
            seconds < 3_600 -> look.text(R.string.routing_ago_minutes, seconds / 60)
            else -> look.text(R.string.routing_ago_hours, seconds / 3_600)
        }
    }

    internal fun parseTime(raw: String?): Long? {
        if (raw.isNullOrBlank()) return null
        return runCatching { OffsetDateTime.parse(raw).toInstant().toEpochMilli() }.getOrNull()
    }
}

/**
 * 「第一次出现才播放一次、早于 10 分钟的不播放」（契约 §5）。路由页与壁纸各持一个实例；
 * 只认流 id，不依赖手机时钟。快照离线时不播放，但仍把看到的流记成已见，恢复在线后不补播旧流。
 */
class RoutingPlaybackTracker(private val maxRemembered: Int = 512) {
    private val seen = LinkedHashSet<String>()

    /** 返回本轮新出现、应当播放的流（旧在前，便于按发生顺序依次播）；最多 [limit] 条，取最新的。 */
    fun takeNew(scene: RoutingScene, nowServerMs: Long, limit: Int = 3): List<RoutingFlow> {
        val fresh = scene.flows.filter { flow ->
            flow.phase != RoutingFlowPhase.Inflight && seen.add(flow.id)
        }
        while (seen.size > maxRemembered) seen.remove(seen.first())
        return fresh
            .filter { scene.canPlay(it, nowServerMs) }
            .take(limit)
            .reversed()
    }
}

/**
 * 待播放的流。轮询比播放快时只留最新的几条；取出时按当前场景再查一遍：所属设备离线或已超出可播放窗口的直接丢掉，
 * 不在页面开久了之后补播很早以前的请求。
 */
class RoutingPlaybackQueue(private val capacity: Int = 3) {
    private val pending = ArrayDeque<RoutingFlow>()

    val size: Int get() = pending.size

    fun offer(flows: List<RoutingFlow>) {
        pending.addAll(flows)
        while (pending.size > capacity) pending.removeFirst()
    }

    fun next(scene: RoutingScene, nowServerMs: Long): RoutingFlow? {
        while (true) {
            val flow = pending.removeFirstOrNull() ?: return null
            if (scene.canPlay(flow, nowServerMs)) return flow
        }
    }
}

private fun JSONArray?.objects(): List<JSONObject> =
    if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

private fun JSONObject.optStringOrNull(key: String): String? =
    if (!has(key) || isNull(key)) null else optString(key).trim().takeIf { it.isNotEmpty() }
