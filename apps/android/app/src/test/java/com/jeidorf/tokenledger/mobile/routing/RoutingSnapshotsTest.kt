package com.jeidorf.tokenledger.mobile.routing

import com.jeidorf.tokenledger.mobile.DashboardAuthExpiredException
import com.jeidorf.tokenledger.mobile.SupabaseHttpException
import com.jeidorf.tokenledger.mobile.resourceTexts
import com.jeidorf.tokenledger.mobile.sharedFixture
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RoutingSnapshotsTest {
    private val look = resourceTexts()

    private fun row(
        device: String,
        receivedAt: String,
        generatedAt: String,
        flows: String,
        sources: String = """[{"id":"tokenledger","reachable":true}]""",
        version: Int = 1
    ) = """{"device":"$device","receivedAt":"$receivedAt","snapshot":{"v":$version,"generatedAt":"$generatedAt","sources":$sources,"flows":$flows}}"""

    private fun envelope(serverTime: String, vararg rows: String) =
        """{"serverTime":"$serverTime","snapshots":[${rows.joinToString(",")}]}"""

    private val failover = """{"id":"9f2c4e1a7b3d5f60","source":"tokenledger","agent":"codex","via":"group/coding","phase":"routed","at":"2026-10-24T06:59:58.120Z","hops":[{"target":"openai/gpt-5","outcome":"failed","status":429},{"target":"deepseek/deepseek-chat","outcome":"ok"}]}"""

    @Test
    fun `parses the contract example and maps desktop time onto the server clock`() {
        // 桌面时钟比服务器慢 2 秒：生成于 06:59:58，服务器 07:00:00 收到。
        val result = RoutingSnapshots.parse(
            envelope(
                "2026-10-24T07:00:05+00:00",
                row("a1b2c3d4e5f60718", "2026-10-24T07:00:00.000+00:00", "2026-10-24T06:59:58.000Z", "[$failover]")
            )
        )
        val snapshot = result.snapshots.single()
        val flow = snapshot.flows.single()
        assertEquals("codex", flow.agent)
        assertEquals(RoutingFlowPhase.Routed, flow.phase)
        assertEquals(listOf(429, null), flow.hops.map { it.status })
        assertEquals(RoutingSnapshots.parseTime("2026-10-24T07:00:00.120Z"), flow.atServerMs)

        val scene = RoutingSnapshots.merge(result)
        assertEquals(RoutingLiveness.Live(5_000L), scene.liveness)
        assertNull(scene.empty)
        assertEquals(listOf("codex"), scene.agents.map { it.label })
        assertEquals(listOf(RoutingNodeState.Failed, RoutingNodeState.Ok), scene.targets.map { it.state })
        assertEquals(429, scene.targets.first().status)
        assertEquals(RoutingStats(requests = 1, rerouted = 1, failed = 0, inflight = 0), scene.stats)
        assertEquals(
            "codex 的请求（group/coding）：openai/gpt-5 返回 429，已切换到 deepseek/deepseek-chat，已接通",
            RoutingSnapshots.describe(scene.flows.single(), look)
        )
    }

    /** 样例由桌面发布端的测试生成并核对，手机必须把每条流逐字段读出来。 */
    @Test
    fun `reads every field of the snapshot the desktop publishes`() {
        val response = JSONObject(sharedFixture("fixtures/routing-snapshot-v1/response.json")).getJSONObject("response")
        val row = response.getJSONArray("snapshots").getJSONObject(0)
        val written = row.getJSONObject("snapshot")

        val result = RoutingSnapshots.parse(response.toString())
        assertEquals(0, result.skipped)
        val snapshot = result.snapshots.single()
        assertEquals(row.getString("device"), snapshot.device)

        val sources = written.getJSONArray("sources")
        assertEquals(
            (0 until sources.length()).map { sources.getJSONObject(it) }.map { it.getString("id") to it.getBoolean("reachable") },
            snapshot.sources.map { it.id.wire to it.reachable }
        )

        val offset = RoutingSnapshots.parseTime(row.getString("receivedAt"))!! -
            RoutingSnapshots.parseTime(written.getString("generatedAt"))!!
        val flows = written.getJSONArray("flows")
        assertEquals(flows.length(), snapshot.flows.size)
        for ((index, flow) in snapshot.flows.withIndex()) {
            val expected = flows.getJSONObject(index)
            val id = expected.getString("id")
            assertEquals(id, flow.id)
            assertEquals(id, expected.getString("source"), flow.source.wire)
            assertEquals(id, expected.getString("agent"), flow.agent)
            assertEquals(id, expected.getString("via"), flow.via)
            assertEquals(id, expected.getString("phase"), flow.phase.wire)
            assertEquals(id, RoutingSnapshots.parseTime(expected.getString("at"))!! + offset, flow.atServerMs)
            assertEquals(id, if (expected.has("waitingOn")) expected.getString("waitingOn") else null, flow.waitingOn)
            val hops = expected.getJSONArray("hops")
            assertEquals(
                id,
                (0 until hops.length()).map { hops.getJSONObject(it) }.map {
                    Triple(it.getString("target"), it.getString("outcome"), if (it.has("status")) it.getInt("status") else null)
                },
                flow.hops.map { Triple(it.target, it.outcome.wire, it.status) }
            )
        }
        assertEquals(RoutingFlowPhase.entries.toSet(), snapshot.flows.map { it.phase }.toSet())
        assertEquals(RoutingHopOutcome.entries.toSet(), snapshot.flows.flatMap { it.hops }.map { it.outcome }.toSet())
    }

    @Test
    fun `no snapshot means no-snapshot, never an idle animation`() {
        val scene = RoutingSnapshots.merge(RoutingSnapshots.parse("""{"serverTime":"2026-10-24T07:00:00Z","snapshots":[]}"""))
        assertEquals(RoutingLiveness.NoSnapshot, scene.liveness)
        assertEquals(RoutingEmptyReason.NoSnapshot, scene.empty)
        assertTrue(scene.flows.isEmpty())
    }

    @Test
    fun `stale snapshots are offline, drop in-flight flows and keep finished ones for the list`() {
        val inflight = """{"id":"00000000000000aa","source":"external","agent":"claude","via":"m","phase":"inflight","at":"2026-10-24T06:50:00Z","waitingOn":"rpm","hops":[{"target":"x/m","outcome":"pending"}]}"""
        val result = RoutingSnapshots.parse(
            envelope(
                "2026-10-24T07:00:00Z",
                row("a1b2c3d4e5f60718", "2026-10-24T06:57:00Z", "2026-10-24T06:57:00Z", "[$inflight,$failover]")
            )
        )
        val scene = RoutingSnapshots.merge(result)
        assertEquals(RoutingLiveness.Offline(3L), scene.liveness)
        assertEquals(listOf("9f2c4e1a7b3d5f60"), scene.flows.map { it.id })
        assertEquals(0, scene.stats.inflight)
        assertNull(scene.empty)
        assertTrue(!scene.playable)
    }

    @Test
    fun `merges devices, de-duplicates flows by id and keeps newest first`() {
        val older = """{"id":"00000000000000b1","source":"tokenledger","agent":"Agent","via":"gpt-5","phase":"failed","at":"2026-10-24T06:59:00Z","hops":[{"target":"openai/gpt-5","outcome":"failed","status":500}]}"""
        val result = RoutingSnapshots.parse(
            envelope(
                "2026-10-24T07:00:10Z",
                row("aaaaaaaaaaaaaaaa", "2026-10-24T07:00:00Z", "2026-10-24T07:00:00Z", "[$failover]"),
                row("bbbbbbbbbbbbbbbb", "2026-10-24T07:00:05Z", "2026-10-24T07:00:05Z", "[$older,$failover]")
            )
        )
        assertEquals(listOf("bbbbbbbbbbbbbbbb", "aaaaaaaaaaaaaaaa"), result.snapshots.map { it.device })
        val scene = RoutingSnapshots.merge(result)
        assertEquals(listOf("9f2c4e1a7b3d5f60", "00000000000000b1"), scene.flows.map { it.id })
        assertEquals(RoutingStats(requests = 2, rerouted = 1, failed = 1, inflight = 0), scene.stats)
        assertEquals("请求（gpt-5）失败：500", RoutingSnapshots.describe(scene.flows[1], look))
    }

    @Test
    fun `unknown snapshot versions are skipped, not guessed`() {
        val result = RoutingSnapshots.parse(
            envelope(
                "2026-10-24T07:00:00Z",
                row("aaaaaaaaaaaaaaaa", "2026-10-24T07:00:00Z", "2026-10-24T07:00:00Z", "[]", version = 2)
            )
        )
        assertEquals(1, result.skipped)
        assertEquals(RoutingEmptyReason.NoSnapshot, RoutingSnapshots.merge(result).empty)
    }

    @Test(expected = RoutingSnapshotFormatException::class)
    fun `missing server time is a format error`() {
        RoutingSnapshots.parse("""{"snapshots":[]}""")
    }

    @Test
    fun `folds extra agents and targets into +N nodes`() {
        val flows = (1..7).map { index ->
            RoutingFlow(
                id = "f$index",
                source = RoutingSourceId.TokenLedger,
                agent = "agent$index",
                via = "group/g",
                phase = RoutingFlowPhase.Done,
                atServerMs = 1_000L * index,
                hops = listOf(RoutingHop("p$index/m", RoutingHopOutcome.Ok))
            )
        }.sortedByDescending { it.atServerMs }
        val scene = RoutingSnapshots.sceneFromFlows(flows)
        assertEquals(listOf("agent7", "agent6", "agent5", "agent4", "+3"), scene.agents.map { it.label })
        assertEquals(3, scene.agents.last().more)
        assertEquals(6, scene.targets.size)
        assertEquals("+2", scene.targets.last().label)
    }

    /** 期望值按桌面 `RoutingStage.tsx` 的 `agentColor` 算出来：同一个 Agent 在手机和桌面是同一种颜色。 */
    @Test
    fun `an agent keeps its own colour, whoever was used last`() {
        assertEquals(mapOf("claude-code" to 0, "codex" to 2, "gemini" to 1), RoutingSnapshots.agentChartSlots(listOf("codex", "gemini", "claude-code")))
        assertEquals(
            RoutingSnapshots.agentChartSlots(listOf("codex", "claude-code")),
            RoutingSnapshots.agentChartSlots(listOf("claude-code", "codex"))
        )
    }

    @Test
    fun `agents that want the same colour still look different`() {
        val slots = RoutingSnapshots.agentChartSlots(listOf("opencode", "codex", "qwen", "cline"))
        assertEquals("四个人抢同一个色，各拿一个", 4, slots.values.toSet().size)
        assertEquals("名字排在前面的先挑", 2, slots.getValue("cline"))
    }

    @Test
    fun `the folded node has no colour of its own`() {
        val flows = (1..6).map { index ->
            RoutingFlow("f$index", RoutingSourceId.TokenLedger, "agent$index", "group/g", RoutingFlowPhase.Done, atServerMs = 1_000L * index)
        }.sortedByDescending { it.atServerMs }
        val scene = RoutingSnapshots.sceneFromFlows(flows)
        assertEquals(setOf("agent6", "agent5", "agent4", "agent3"), scene.agentSlots.keys)
    }

    @Test
    fun `plays a flow once, only while live and only when recent`() {
        val result = RoutingSnapshots.parse(
            envelope(
                "2026-10-24T07:00:05Z",
                row("aaaaaaaaaaaaaaaa", "2026-10-24T07:00:00Z", "2026-10-24T07:00:00Z", "[$failover]")
            )
        )
        val now = result.serverTimeMs
        val tracker = RoutingPlaybackTracker()
        val scene = RoutingSnapshots.merge(result)
        assertEquals(listOf("9f2c4e1a7b3d5f60"), tracker.takeNew(scene, now).map { it.id })
        assertTrue(tracker.takeNew(scene, now).isEmpty())

        val stale = RoutingPlaybackTracker()
        assertTrue(stale.takeNew(scene, now + RoutingSnapshots.PLAYABLE_WITHIN_MS + 1_000L).isEmpty())
    }

    @Test
    fun `describes in-flight requests by what they wait on`() {
        val flow = RoutingFlow(
            id = "x",
            source = RoutingSourceId.External,
            agent = "claude",
            via = "sonnet",
            phase = RoutingFlowPhase.Inflight,
            atServerMs = 0L,
            waitingOn = "slot",
            hops = listOf(RoutingHop("anthropic/sonnet", RoutingHopOutcome.Pending))
        )
        assertEquals("claude 的请求正发往 anthropic/sonnet，排队等空位", RoutingSnapshots.describe(flow, look))
    }

    /** 每一种说法都有英文，词与词之间的空格也在。 */
    @Test
    fun `describes every kind of request in English`() {
        val english = resourceTexts("values-en")
        fun says(phase: RoutingFlowPhase, vararg hops: RoutingHop, waitingOn: String? = null, agent: String = "codex", via: String = "group/coding") =
            RoutingSnapshots.describe(RoutingFlow("x", RoutingSourceId.TokenLedger, agent, via, phase, 0L, waitingOn, hops.toList()), english)
        val pending = RoutingHop("openai/gpt-5", RoutingHopOutcome.Pending)
        val limited = RoutingHop("openai/gpt-5", RoutingHopOutcome.Failed, 429)
        val refused = RoutingHop("zhipu/glm-4.6", RoutingHopOutcome.Rejected)
        val ok = RoutingHop("deepseek/deepseek-chat", RoutingHopOutcome.Ok)

        assertEquals("A request from codex is going to openai/gpt-5, waiting for the upstream", says(RoutingFlowPhase.Inflight, pending, waitingOn = "upstream"))
        assertEquals("A request from codex is being routed, waiting for a free slot", says(RoutingFlowPhase.Inflight, waitingOn = "slot"))
        assertEquals("A request from codex (group/coding) connected to deepseek/deepseek-chat", says(RoutingFlowPhase.Routed, ok))
        assertEquals(
            "A request from codex (group/coding): openai/gpt-5 returned 429, zhipu/glm-4.6 failed; switched to deepseek/deepseek-chat, connected",
            says(RoutingFlowPhase.Routed, limited, refused, ok)
        )
        assertEquals("A request from codex: openai/gpt-5 returned 429; switched to deepseek/deepseek-chat, done", says(RoutingFlowPhase.Done, limited, ok))
        assertEquals("A request from codex was served by deepseek/deepseek-chat", says(RoutingFlowPhase.Done, ok))
        assertEquals("A request from codex (group/coding) tried 2 members and none succeeded", says(RoutingFlowPhase.Failed, limited, refused))
        assertEquals("A request (Built-in) failed: 429", says(RoutingFlowPhase.Failed, limited, agent = RoutingSnapshots.UNKNOWN_AGENT, via = ""))
    }

    @Test
    fun `an in-flight request plays once it finishes under the same id`() {
        fun flow(phase: RoutingFlowPhase) = RoutingFlow(
            id = "same",
            source = RoutingSourceId.External,
            agent = "claude",
            via = "sonnet",
            phase = phase,
            atServerMs = 1_000L,
            hops = listOf(RoutingHop("anthropic/sonnet", if (phase == RoutingFlowPhase.Inflight) RoutingHopOutcome.Pending else RoutingHopOutcome.Ok))
        )
        val tracker = RoutingPlaybackTracker()
        val live = RoutingLiveness.Live(0L)
        val inflight = RoutingSnapshots.sceneFromFlows(listOf(flow(RoutingFlowPhase.Inflight))).copy(liveness = live)
        assertTrue(tracker.takeNew(inflight, 2_000L).isEmpty())
        val done = RoutingSnapshots.sceneFromFlows(listOf(flow(RoutingFlowPhase.Done))).copy(liveness = live)
        assertEquals(listOf("same"), tracker.takeNew(done, 2_000L).map { it.id })
    }

    @Test
    fun `playback queue keeps only the newest and drops stale or offline flows`() {
        fun flow(id: String, at: Long) = RoutingFlow(
            id = id,
            source = RoutingSourceId.TokenLedger,
            agent = "a",
            via = "m",
            phase = RoutingFlowPhase.Done,
            atServerMs = at,
            hops = listOf(RoutingHop("p/m", RoutingHopOutcome.Ok))
        )
        val live = RoutingSnapshots.sceneFromFlows(emptyList()).copy(liveness = RoutingLiveness.Live(0L))
        val queue = RoutingPlaybackQueue(capacity = 3)
        queue.offer((1..5).map { flow("f$it", it * 1_000L) })
        assertEquals(3, queue.size)
        assertEquals("f3", queue.next(live, nowServerMs = 6_000L)?.id)

        val later = 4_000L + RoutingSnapshots.PLAYABLE_WITHIN_MS
        assertEquals("f5", queue.next(live, nowServerMs = later)?.id)
        assertNull(queue.next(live, nowServerMs = later))

        queue.offer(listOf(flow("g", 10_000L)))
        assertNull(queue.next(live.copy(liveness = RoutingLiveness.Offline(2L)), nowServerMs = 10_000L))
        assertEquals(0, queue.size)
    }

    private val finishedOnB = """{"id":"00000000000000c1","source":"tokenledger","agent":"codex","via":"m","phase":"done","at":"2026-10-24T06:57:00Z","hops":[{"target":"x/m","outcome":"ok"}]}"""

    @Test
    fun `an offline device's finished flow stays in the list but never plays while another device is live`() {
        val result = RoutingSnapshots.parse(
            envelope(
                "2026-10-24T07:00:00Z",
                row("aaaaaaaaaaaaaaaa", "2026-10-24T06:59:58Z", "2026-10-24T06:59:58Z", "[]"),
                row("bbbbbbbbbbbbbbbb", "2026-10-24T06:57:00Z", "2026-10-24T06:57:00Z", "[$finishedOnB]")
            )
        )
        val scene = RoutingSnapshots.merge(result)
        assertTrue(scene.playable)
        assertEquals(listOf("00000000000000c1"), scene.flows.map { it.id })
        assertTrue(RoutingPlaybackTracker().takeNew(scene, result.serverTimeMs).isEmpty())
    }

    @Test
    fun `a queued flow is dropped once its own device goes offline`() {
        val now = RoutingSnapshots.parseTime("2026-10-24T06:57:05Z")!!
        val fresh = RoutingSnapshots.merge(
            RoutingSnapshots.parse(
                envelope(
                    "2026-10-24T06:57:05Z",
                    row("aaaaaaaaaaaaaaaa", "2026-10-24T06:57:00Z", "2026-10-24T06:57:00Z", "[]"),
                    row("bbbbbbbbbbbbbbbb", "2026-10-24T06:57:00Z", "2026-10-24T06:57:00Z", "[$finishedOnB]")
                )
            )
        )
        val queue = RoutingPlaybackQueue()
        queue.offer(RoutingPlaybackTracker().takeNew(fresh, now))
        assertEquals(1, queue.size)

        val later = RoutingSnapshots.parse(
            envelope(
                "2026-10-24T06:59:00Z",
                row("aaaaaaaaaaaaaaaa", "2026-10-24T06:58:58Z", "2026-10-24T06:58:58Z", "[]"),
                row("bbbbbbbbbbbbbbbb", "2026-10-24T06:57:00Z", "2026-10-24T06:57:00Z", "[$finishedOnB]")
            )
        )
        assertNull(queue.next(RoutingSnapshots.merge(later), later.serverTimeMs))
    }

    /**
     * classify 的五条分支各锁一次；DashboardAuthExpiredException 这条是 ADR-ARCH-499 收进来的
     * （此前只有 WallpaperReader 在 classify 之外单独 catch 补判，维度则放在 classify 里）。
     */
    @Test
    fun `classify maps each failure kind onto one reason`() {
        val missing = SupabaseHttpException(
            status = 404,
            code = "PGRST202",
            detail = "Could not find the function public.get_routing_snapshots_v1(p_user) in the schema cache",
            displayMessage = "not found"
        )
        assertEquals(RoutingReadFailure.NotDeployed, RoutingReadFailure.classify(missing))
        assertEquals(
            RoutingReadFailure.BadFormat,
            RoutingReadFailure.classify(RoutingSnapshotFormatException("x"))
        )
        assertEquals(
            RoutingReadFailure.Unauthorized,
            RoutingReadFailure.classify(DashboardAuthExpiredException())
        )
        assertEquals(
            RoutingReadFailure.Unauthorized,
            RoutingReadFailure.classify(SupabaseHttpException(401, null, "expired", "expired"))
        )
        assertEquals(RoutingReadFailure.Unavailable, RoutingReadFailure.classify(IllegalStateException()))
    }
}
