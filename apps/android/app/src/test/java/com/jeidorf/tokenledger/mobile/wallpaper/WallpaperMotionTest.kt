package com.jeidorf.tokenledger.mobile.wallpaper

import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.routing.RoutingFlow
import com.jeidorf.tokenledger.mobile.routing.RoutingFlowPhase
import com.jeidorf.tokenledger.mobile.routing.RoutingNode
import com.jeidorf.tokenledger.mobile.routing.RoutingNodeState
import com.jeidorf.tokenledger.mobile.routing.RoutingSourceId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WallpaperMotionTest {
    private val fast = LedgerMotion.FAST_MILLIS.toLong()
    private val update = LedgerMotion.UPDATE_MILLIS.toLong()

    private fun nodes(vararg ids: String, state: RoutingNodeState = RoutingNodeState.Ok) = ids.map { RoutingNode(it, it, state = state) }

    private fun NodeColumn.rows(nowMs: Long) = placed(nowMs).associate { it.node.id to it.row }

    @Test
    fun aGlideInterruptedHalfwayGoesOnFromWhereItIs() {
        val glide = Glide(0f)
        glide.aim(10f, nowMs = 0, durationMs = 100, animate = true)
        val halfway = glide.at(40)
        assertTrue(halfway in 0.1f..9.9f)
        glide.aim(0f, nowMs = 40, durationMs = 100, animate = true)
        assertEquals("no jump at the turn", halfway, glide.at(40), 0f)
        assertTrue(glide.at(80) < halfway)
        assertEquals(0f, glide.at(140), 0f)
        assertFalse(glide.moving(140))
    }

    @Test
    fun aimingAtTheSameTargetAgainDoesNotStartOver() {
        val glide = Glide(0f)
        glide.aim(1f, nowMs = 0, durationMs = 100, animate = true)
        // Every frame aims again with the same target.
        for (now in 16L..96L step 16L) glide.aim(1f, now, durationMs = 100, animate = true)
        assertFalse(glide.moving(100))
        assertEquals(1f, glide.at(100), 0f)
    }

    @Test
    fun theFirstNodesAreInPlaceAndLaterOnesFadeIn() {
        val column = NodeColumn()
        column.arrange(nodes("a", "b"), emptyMap(), nowMs = 0, animate = false)
        assertEquals(mapOf("a" to -0.5f, "b" to 0.5f), column.rows(0))
        assertTrue(column.placed(0).all { it.alpha == 1f })
        assertFalse(column.moving(0))

        column.arrange(nodes("c", "a", "b"), emptyMap(), nowMs = 100, animate = true)
        assertEquals("the newcomer appears where it belongs, the others start from where they were", mapOf("a" to -0.5f, "b" to 0.5f, "c" to -1f), column.rows(100))
        assertEquals(0f, column.placed(100).single { it.node.id == "c" }.alpha, 0f)
        assertTrue(column.moving(100))
        assertEquals(mapOf("a" to 0f, "b" to 1f, "c" to -1f), column.rows(100 + update))
        assertFalse(column.moving(100 + update))
    }

    @Test
    fun aNodeThatLeavesFadesOutInPlaceAndComesBackMidway() {
        val column = NodeColumn()
        column.arrange(nodes("a", "b"), emptyMap(), nowMs = 0, animate = false)
        column.arrange(nodes("a"), emptyMap(), nowMs = 100, animate = true)
        val leaving = column.placed(100 + fast / 2).single { it.node.id == "b" }
        assertTrue(leaving.leaving)
        assertEquals("it stays where it was", 0.5f, leaving.row, 0f)
        assertTrue(leaving.alpha in 0.01f..0.99f)

        column.arrange(nodes("a", "b"), emptyMap(), nowMs = 100 + fast / 2, animate = true)
        val back = column.placed(100 + fast / 2).single { it.node.id == "b" }
        assertFalse(back.leaving)
        assertEquals("picked up from the same brightness", leaving.alpha, back.alpha, 0.001f)

        column.arrange(nodes("a"), emptyMap(), nowMs = 1_000, animate = true)
        column.arrange(nodes("a"), emptyMap(), nowMs = 1_000 + fast, animate = true)
        assertEquals("gone once it has faded", listOf("a"), column.placed(1_000 + fast).map { it.node.id })
    }

    @Test
    fun aChangedStateBlendsFromTheOldOne() {
        val column = NodeColumn()
        column.arrange(nodes("a", state = RoutingNodeState.Busy), emptyMap(), nowMs = 0, animate = false)
        column.arrange(nodes("a", state = RoutingNodeState.Failed), mapOf("a" to 6), nowMs = 100, animate = true)
        val changing = column.placed(100 + fast / 2).single()
        assertEquals(RoutingNodeState.Busy, changing.was)
        assertEquals(RoutingNodeState.Failed, changing.node.state)
        assertTrue(changing.settled in 0.01f..0.99f)
        assertEquals(1f, column.placed(100 + fast).single().settled, 0f)
        assertEquals(6, column.placed(100).single().chartSlot)

        column.arrange(nodes("a", state = RoutingNodeState.Ok), emptyMap(), nowMs = 500, animate = false)
        assertEquals("without motion the new state is simply there", 1f, column.placed(500).single().settled, 0f)
    }

    @Test
    fun wiresFadeOnTheirOwnWhenSeveralRequestsAreInFlight() {
        fun flow(id: String) = RoutingFlow(id, RoutingSourceId.TokenLedger, "codex", "m", RoutingFlowPhase.Inflight, atServerMs = 0)
        val wires = FadingWires()
        wires.update(listOf(flow("a"), flow("b")), nowMs = 0, animate = false)
        wires.update(listOf(flow("b"), flow("c")), nowMs = 100, animate = true)
        val midway = wires.shown(100 + fast / 2).associate { it.flow.id to it.alpha }
        assertEquals("b never stopped", 1f, midway.getValue("b"), 0f)
        assertTrue(midway.getValue("a") in 0.01f..0.99f)
        assertTrue(midway.getValue("c") in 0.01f..0.99f)
        wires.update(listOf(flow("b"), flow("c")), nowMs = 100 + fast, animate = true)
        assertEquals(mapOf("b" to 1f, "c" to 1f), wires.shown(100 + fast).associate { it.flow.id to it.alpha })
        assertFalse(wires.moving(100 + fast))
    }
}
