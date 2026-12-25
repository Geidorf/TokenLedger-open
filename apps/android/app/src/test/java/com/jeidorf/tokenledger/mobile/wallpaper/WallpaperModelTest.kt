package com.jeidorf.tokenledger.mobile.wallpaper

import com.jeidorf.tokenledger.mobile.routing.RoutingDeviceSnapshot
import com.jeidorf.tokenledger.mobile.routing.RoutingFlow
import com.jeidorf.tokenledger.mobile.routing.RoutingFlowPhase
import com.jeidorf.tokenledger.mobile.routing.RoutingHop
import com.jeidorf.tokenledger.mobile.routing.RoutingHopOutcome
import com.jeidorf.tokenledger.mobile.routing.RoutingReadFailure
import com.jeidorf.tokenledger.mobile.routing.RoutingSnapshotsResult
import com.jeidorf.tokenledger.mobile.routing.RoutingSourceId
import com.jeidorf.tokenledger.mobile.routing.RoutingSourceState
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.resourceTexts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WallpaperModelTest {
    private val look = resourceTexts()
    private val server = 1_800_000_000_000L

    private fun flow(id: String, ageMs: Long, phase: RoutingFlowPhase = RoutingFlowPhase.Routed) = RoutingFlow(
        id = id,
        source = RoutingSourceId.TokenLedger,
        agent = "codex",
        via = "group/coding",
        phase = phase,
        atServerMs = server - ageMs,
        hops = if (phase == RoutingFlowPhase.Inflight) {
            listOf(RoutingHop("openai/gpt-5", RoutingHopOutcome.Pending))
        } else {
            listOf(RoutingHop("openai/gpt-5", RoutingHopOutcome.Failed, 429), RoutingHop("deepseek/deepseek-chat", RoutingHopOutcome.Ok, 200))
        },
        device = "d1"
    )

    /** 云端在 [at] 毫秒之后给出的快照。 */
    private fun result(vararg flows: RoutingFlow, snapshotAgeMs: Long = 3_000, at: Long = 0) = RoutingSnapshotsResult(
        serverTimeMs = server + at,
        snapshots = listOf(
            RoutingDeviceSnapshot("d1", server + at - snapshotAgeMs, listOf(RoutingSourceState(RoutingSourceId.TokenLedger, true)), flows.toList())
        )
    )

    private fun ok(result: RoutingSnapshotsResult, readAtElapsedMs: Long, account: String = "user-a") =
        WallpaperRead.Ok(result, readAtElapsedMs, account)

    @Test
    fun theGapBetweenSegmentsStillCountsAsPlaying() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 1_000)), 0), 0)
        assertTrue(model.frame(0, false).playing)
        val gap = WallpaperTimeline.SEGMENT_MS + WallpaperTimeline.GAP_MS / 2
        val inGap = model.frame(gap, false)
        assertNull("no dot is drawn between segments", inGap.active)
        assertTrue("but frames must keep coming so the next segment is shown", inGap.playing)
        assertEquals("the caption still speaks about the request being played", model.frame(0, false).caption, inGap.caption)
        assertEquals(1, model.frame(WallpaperTimeline.SEGMENT_MS + WallpaperTimeline.GAP_MS + 10, false).active!!.segment)
    }

    @Test
    fun switchingAccountsWhileHiddenDropsTheOldAccountsScene() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 1_000)), 0, account = "user-a"), 0)
        // Signed out and into another account while the wallpaper was hidden: the first read fails.
        model.accept(WallpaperRead.Failed(RoutingReadFailure.Unavailable, account = "user-b"), 5_000)
        val frame = model.frame(5_000, false)
        assertNull(frame.scene)
        assertNull(frame.active)
        assertTrue(frame.lit.isEmpty())
        assertTrue("the old account's nodes are gone at once, not fading", frame.agents.isEmpty() && frame.targets.isEmpty())
        assertFalse(frame.playing)

        // A failure with no known account (the stored login itself was unreadable) keeps what is there.
        val same = WallpaperModel(look)
        same.accept(ok(result(flow("a", ageMs = 1_000)), 0, account = "user-a"), 0)
        same.accept(WallpaperRead.Failed(RoutingReadFailure.Unavailable), 5_000)
        assertNotNull(same.frame(5_000, false).scene)
    }

    @Test
    fun aNewFlowPlaysOnceThenStaysLitThenFades() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 4_000)), readAtElapsedMs = 0), nowElapsedMs = 0)
        val first = model.frame(0, reduceMotion = false)
        assertNotNull(first.active)
        assertEquals(0, first.active!!.segment)
        assertEquals("刚刚", first.caption!!.ago)
        assertEquals(StatusTone.Live, first.status.tone)

        // Same flow in the next snapshot: not replayed.
        model.accept(ok(result(flow("a", ageMs = 4_000), at = 5_000), readAtElapsedMs = 5_000), nowElapsedMs = 5_000)
        val afterPlay = model.frame(5_000, reduceMotion = false)
        assertNull(afterPlay.active)
        assertEquals(listOf("a"), afterPlay.lit.map { it.flow.id })
        assertEquals("the same sentence as on the routing page, no jump when the dot arrives", first.caption!!.sentence, afterPlay.caption!!.sentence)
        assertEquals("9 秒前", afterPlay.caption!!.ago)

        // The dot arrived after the gap; the wires light up from there, and go out twelve seconds later.
        val arrived = WallpaperTimeline.plan(2).totalMs
        assertEquals(arrived + WallpaperTimeline.LINGER_MS - 5_000, afterPlay.nextLingerEndMs)
        val out = arrived + WallpaperTimeline.LINGER_MS
        val fading = model.frame(out, reduceMotion = false)
        assertTrue("fading, so frames must keep coming", fading.moving)
        assertNull(fading.nextLingerEndMs)
        assertTrue(model.frame(out + LedgerMotion.FAST_MILLIS / 2, reduceMotion = false).lit.single().alpha in 0.01f..0.99f)
        val dark = model.frame(out + LedgerMotion.FAST_MILLIS, reduceMotion = false)
        assertTrue(dark.lit.isEmpty())
        assertFalse(dark.moving)
    }

    @Test
    fun anOldRequestIsCalledRecentOnlyAfterHalfAMinute() {
        fun captionOf(ageMs: Long) = WallpaperModel(look).apply { accept(ok(result(flow("a", ageMs)), 0), 0) }.frame(0, reduceMotion = true).caption!!
        assertFalse(captionOf(29_000).sentence.startsWith("最近："))
        assertTrue(captionOf(31_000).sentence.startsWith("最近："))
        assertEquals("31 秒前", captionOf(31_000).ago)
    }

    @Test
    fun theCaptionAndStatusFollowTheSystemLanguage() {
        val model = WallpaperModel(resourceTexts("values-en"))
        model.accept(ok(result(flow("a", ageMs = 9_000)), 0), 0)
        val frame = model.frame(0, reduceMotion = true)
        assertEquals("Live · updated just now", frame.status.text)
        assertEquals(
            "A request from codex (group/coding): openai/gpt-5 returned 429; switched to deepseek/deepseek-chat, connected",
            frame.caption!!.sentence
        )
        assertEquals("9 s ago", frame.caption!!.ago)
    }

    @Test
    fun aNodeSlidesToItsNewPlaceAndTheStageBelowMovesWithIt() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 9_000)), 0), 0)
        val before = model.frame(0, false)
        assertEquals(listOf(-0.5f, 0.5f), before.targets.map { it.row })
        assertTrue("the first frame is simply there", before.targets.all { it.alpha == 1f } && before.agents.all { it.alpha == 1f })

        // A newer request goes to a provider the stage has not shown yet: it takes the first row.
        val newer = flow("b", ageMs = 1_000).copy(hops = listOf(RoutingHop("anthropic/claude", RoutingHopOutcome.Ok, 200)))
        model.accept(ok(result(newer, flow("a", ageMs = 14_000)), 5_000), 5_000)
        val start = model.frame(5_000, false)
        assertTrue(start.moving)
        assertEquals("nobody jumps", listOf(-0.5f, 0.5f), start.targets.filter { it.node.id != "anthropic/claude" }.map { it.row })
        assertEquals(0.5f, start.lastRow, 0f)
        val halfway = model.frame(5_000L + LedgerMotion.UPDATE_MILLIS / 2, false)
        assertTrue(halfway.targets.first { it.node.id == "openai/gpt-5" }.row in -0.49f..-0.01f)
        assertTrue(halfway.lastRow in 0.51f..0.99f)
        val settled = model.frame(5_000L + LedgerMotion.UPDATE_MILLIS, false)
        assertEquals(mapOf("anthropic/claude" to -1f, "openai/gpt-5" to 0f, "deepseek/deepseek-chat" to 1f), settled.targets.associate { it.node.id to it.row })
        assertEquals(1f, settled.lastRow, 0f)
        assertFalse(settled.moving)
    }

    @Test
    fun comingBackToTheScreenShowsTheCurrentStageRightAway() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("live", ageMs = 1_000, phase = RoutingFlowPhase.Inflight)), 0), 0)
        assertEquals(1, model.frame(0, false).waiting.size)
        // An hour with the screen off: the desktop has long gone quiet, nothing fades out in front of the person.
        model.appear()
        val back = model.frame(3_600_000, false)
        assertTrue(back.waiting.isEmpty())
        assertTrue(back.agents.isEmpty())
        assertFalse(back.moving)
    }

    @Test
    fun reducedMotionMovesNodesInOneStep() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 9_000)), 0), 0)
        model.frame(0, reduceMotion = true)
        val newer = flow("b", ageMs = 1_000).copy(hops = listOf(RoutingHop("anthropic/claude", RoutingHopOutcome.Ok, 200)))
        model.accept(ok(result(newer, flow("a", ageMs = 14_000)), 5_000), 5_000)
        val frame = model.frame(5_000, reduceMotion = true)
        assertEquals(listOf(-1f, 0f, 1f), frame.targets.map { it.row }.sorted())
        assertFalse(frame.moving)
    }

    @Test
    fun oldFlowsAndOfflineDesktopsDoNotPlay() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("old", ageMs = 11 * 60_000L)), 0), 0)
        assertNull(model.frame(0, false).active)

        val offline = WallpaperModel(look)
        offline.accept(ok(result(flow("x", ageMs = 2_000), snapshotAgeMs = 5 * 60_000L), 0), 0)
        val frame = offline.frame(0, false)
        assertNull(frame.active)
        assertTrue(frame.waiting.isEmpty())
        assertEquals("桌面已离线 5 分钟", frame.status.text)
    }

    @Test
    fun aQueuedFlowIsDroppedWhenItsOwnDeviceGoesOffline() {
        val model = WallpaperModel(look)
        fun twoDevices(now: Long, vararg d1Flows: RoutingFlow) = RoutingSnapshotsResult(
            serverTimeMs = now,
            snapshots = listOf(
                RoutingDeviceSnapshot("d2", now - 2_000, listOf(RoutingSourceState(RoutingSourceId.TokenLedger, true)), emptyList()),
                RoutingDeviceSnapshot("d1", server - 3_000, listOf(RoutingSourceState(RoutingSourceId.TokenLedger, true)), d1Flows.toList())
            )
        )
        model.accept(ok(twoDevices(server, flow("a", 3_000), flow("b", 2_000)), 0), 0)
        assertEquals("a", model.frame(0, false).active!!.flow.id)

        // d1 stops publishing while "b" waits; d2 staying online must not let it play late.
        val later = 5 * 60_000L
        model.accept(ok(twoDevices(server + later, flow("a", 3_000), flow("b", 2_000)), later), later)
        assertNull(model.frame(later, false).active)
    }

    @Test
    fun inFlightRequestsAnimateOnlyWhileLive() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("live", ageMs = 1_000, phase = RoutingFlowPhase.Inflight)), 0), 0)
        val frame = model.frame(0, false)
        assertEquals(listOf("live"), frame.waiting.map { it.flow.id })
        assertNull("in-flight flows are not played as dots", frame.active)
        assertTrue(frame.caption!!.sentence.contains("正发往 openai/gpt-5"))
        assertNull(frame.caption!!.ago)
    }

    @Test
    fun reducedMotionLightsWithoutPlaying() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 1_000)), 0), 0)
        val frame = model.frame(0, reduceMotion = true)
        assertNull(frame.active)
        assertEquals(listOf("a"), frame.lit.map { it.flow.id })
    }

    @Test
    fun everyEmptyStateSaysWhy() {
        assertEquals("正在读取实时路由", WallpaperModel(look).frame(0, false).status.text)
        fun statusOf(read: WallpaperRead) = WallpaperModel(look).apply { accept(read, 0) }.frame(0, false)
        assertTrue(statusOf(WallpaperRead.SignedOut).status.text.contains("登录"))
        assertTrue(statusOf(WallpaperRead.NotConfigured).status.text.contains("没有配置"))
        assertTrue(statusOf(WallpaperRead.Failed(RoutingReadFailure.NotDeployed)).status.text.contains("尚未部署"))
        assertTrue(statusOf(WallpaperRead.Failed(RoutingReadFailure.Unavailable)).status.text.contains("稍后会自动重试"))
        assertTrue(statusOf(WallpaperRead.Failed(RoutingReadFailure.BadFormat)).status.text.contains("更新应用"))
        val none = statusOf(ok(RoutingSnapshotsResult(server, emptyList()), 0))
        assertTrue(none.status.text.contains("打开同步"))
        assertNull(none.caption)
        val idle = statusOf(ok(result(), 0))
        assertEquals("桌面在线 · 暂无请求", idle.status.text)
        assertEquals("有请求时这里会实时流动", idle.caption!!.sentence)
    }

    @Test
    fun signingOutDropsTheOldAccountsScene() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 1_000)), 0), 0)
        model.accept(WallpaperRead.SignedOut, 1_000)
        val frame = model.frame(1_000, false)
        assertNull(frame.scene)
        assertNull(frame.active)
        assertTrue(frame.lit.isEmpty())
    }

    @Test
    fun aFailedReadKeepsTheLastSceneButSaysSo() {
        val model = WallpaperModel(look)
        model.accept(ok(result(flow("a", ageMs = 1_000)), 0), 0)
        model.accept(WallpaperRead.Failed(RoutingReadFailure.Unavailable), 5_000)
        val frame = model.frame(5_000, false)
        assertNotNull(frame.scene)
        assertEquals(StatusTone.Warning, frame.status.tone)
        assertEquals("实时 · 8 秒前更新（读取失败，显示上次结果）", frame.status.text)
    }
}
