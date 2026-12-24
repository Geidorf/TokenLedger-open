package com.jeidorf.tokenledger.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Milestone 2 Coordinate Math & Boundary Adversarial Challenge Tests.
 * Stress-tests heatmapCellAtPosition, shouldAnchorTooltipToRight,
 * and formatTrendAnchorLabel against edge cases, boundary conditions, and invalid inputs.
 */
class LedgerM2ChallengeTest {

    // =========================================================================
    // 1. heatmapCellAtPosition Adversarial Stress Tests
    // =========================================================================

    @Test
    fun heatmapCellAtPosition_negativeTouchCoordinates_returnsNull() {
        val width = 200f
        val height = 70f
        val cols = 10
        val rows = 7

        assertNull(heatmapCellAtPosition(-0.01f, 20f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(20f, -0.01f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(-50f, -50f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(-1000f, 35f, width, height, cols, rows))
    }

    @Test
    fun heatmapCellAtPosition_beyondCanvasWidthHeight_returnsNull() {
        val width = 200f
        val height = 70f
        val cols = 10
        val rows = 7

        // Exact boundary (x >= widthPx or y >= heightPx)
        assertNull(heatmapCellAtPosition(200f, 35f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(100f, 70f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(200f, 70f, width, height, cols, rows))

        // Outside canvas bounds
        assertNull(heatmapCellAtPosition(200.5f, 35f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(100f, 70.5f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(500f, 500f, width, height, cols, rows))
        assertNull(heatmapCellAtPosition(Float.MAX_VALUE, Float.MAX_VALUE, width, height, cols, rows))

        // Just inside canvas bounds
        val cellNearBottomRight = heatmapCellAtPosition(199.9f, 69.9f, width, height, cols, rows)
        assertNotNull(cellNearBottomRight)
        assertTrue("Col must be in 0 until cols", cellNearBottomRight!!.first in 0 until cols)
        assertTrue("Row must be in 0 until rows", cellNearBottomRight.second in 0 until rows)
    }

    @Test
    fun heatmapCellAtPosition_zeroOrNegativeCanvasDimensions_returnsNull() {
        assertNull(heatmapCellAtPosition(10f, 10f, 0f, 70f, 10, 7))
        assertNull(heatmapCellAtPosition(10f, 10f, 200f, 0f, 10, 7))
        assertNull(heatmapCellAtPosition(10f, 10f, 0f, 0f, 10, 7))
        assertNull(heatmapCellAtPosition(10f, 10f, -100f, 70f, 10, 7))
        assertNull(heatmapCellAtPosition(10f, 10f, 200f, -50f, 10, 7))
    }

    @Test
    fun heatmapCellAtPosition_zeroOrNegativeGridRowsOrColumns_returnsNull() {
        val width = 200f
        val height = 70f

        assertNull(heatmapCellAtPosition(10f, 10f, width, height, columns = 0, rows = 7))
        assertNull(heatmapCellAtPosition(10f, 10f, width, height, columns = 10, rows = 0))
        assertNull(heatmapCellAtPosition(10f, 10f, width, height, columns = -5, rows = 7))
        assertNull(heatmapCellAtPosition(10f, 10f, width, height, columns = 10, rows = -1))
        assertNull(heatmapCellAtPosition(10f, 10f, width, height, columns = 0, rows = 0))
    }

    @Test
    fun heatmapCellAtPosition_denseGridCellMappingStressTest() {
        val width = 300f
        val height = 140f
        val cols = 15
        val rows = 7
        val gap = 2f

        val cellWidth = ((width - gap * (cols - 1)) / cols).coerceAtLeast(1f)
        val cellHeight = ((height - gap * (rows - 1)) / rows).coerceAtLeast(1f)

        // Verify that center of every single cell maps to its expected coordinate
        for (c in 0 until cols) {
            for (r in 0 until rows) {
                val cx = c * (cellWidth + gap) + cellWidth / 2f
                val cy = r * (cellHeight + gap) + cellHeight / 2f
                val result = heatmapCellAtPosition(cx, cy, width, height, cols, rows, gap)
                assertEquals("Cell center ($cx, $cy) must map to ($c, $r)", c to r, result)
            }
        }
    }

    // =========================================================================
    // 2. shouldAnchorTooltipToRight Boundary Stress Tests
    // =========================================================================

    @Test
    fun shouldAnchorTooltipToRight_adversarialInputs() {
        val chartWidth = 1000f

        // touchX < 0: strictly on the left of chart, tooltip should anchor to the right
        assertTrue(shouldAnchorTooltipToRight(touchX = -10f, chartWidth = chartWidth))
        assertTrue(shouldAnchorTooltipToRight(touchX = -500f, chartWidth = chartWidth))
        assertTrue(shouldAnchorTooltipToRight(touchX = -0.001f, chartWidth = chartWidth))

        // touchX == width / 2: exactly at center threshold (500f), not < 500f -> false (anchors to left)
        assertFalse(shouldAnchorTooltipToRight(touchX = 500f, chartWidth = chartWidth))

        // Just on either side of width / 2
        assertTrue(shouldAnchorTooltipToRight(touchX = 499.99f, chartWidth = chartWidth))
        assertFalse(shouldAnchorTooltipToRight(touchX = 500.01f, chartWidth = chartWidth))

        // touchX > width: strictly on the right of chart, tooltip should anchor to the left (false)
        assertFalse(shouldAnchorTooltipToRight(touchX = 1000.01f, chartWidth = chartWidth))
        assertFalse(shouldAnchorTooltipToRight(touchX = 1500f, chartWidth = chartWidth))
        assertFalse(shouldAnchorTooltipToRight(touchX = 50000f, chartWidth = chartWidth))

        // chartWidth <= 0
        // width = 0f: 0 * 0.5 = 0f. touchX < 0 is true, touchX >= 0 is false
        assertFalse(shouldAnchorTooltipToRight(touchX = 0f, chartWidth = 0f))
        assertFalse(shouldAnchorTooltipToRight(touchX = 10f, chartWidth = 0f))
        assertTrue(shouldAnchorTooltipToRight(touchX = -10f, chartWidth = 0f))

        // Negative chartWidth (e.g. unmeasured or corrupted layout)
        // chartWidth = -100f, midpoint = -50f
        assertTrue(shouldAnchorTooltipToRight(touchX = -60f, chartWidth = -100f))
        assertFalse(shouldAnchorTooltipToRight(touchX = -40f, chartWidth = -100f))
    }

    // =========================================================================
    // 3. formatTrendAnchorLabel Adversarial Stress Tests
    // =========================================================================

    @Test
    fun formatTrendAnchorLabel_emptyAndBlankStrings() {
        assertEquals("", formatTrendAnchorLabel(""))
        assertEquals("", formatTrendAnchorLabel("   "))
        assertEquals("", formatTrendAnchorLabel("\t\n  \r"))
    }

    @Test
    fun formatTrendAnchorLabel_malformedDates_doesNotThrowAndPreservesInput() {
        assertEquals("2026-9-4", formatTrendAnchorLabel("2026-9-4"))
        assertEquals("2026/09/04", formatTrendAnchorLabel("2026/09/04"))
        assertEquals("2026-", formatTrendAnchorLabel("2026-"))
        assertEquals("2026", formatTrendAnchorLabel("2026"))
        assertEquals("random-bucket-key", formatTrendAnchorLabel("random-bucket-key"))
        assertEquals("!!!", formatTrendAnchorLabel("!!!"))
        assertEquals("2026-09-04-invalid-extra", formatTrendAnchorLabel("2026-09-04-invalid-extra"))
    }

    @Test
    fun formatTrendAnchorLabel_edgeTimestamps() {
        // Daily ISO buckets (YYYY-MM-DD) -> extracts MM-DD
        assertEquals("01-01", formatTrendAnchorLabel("1970-01-01"))
        assertEquals("12-31", formatTrendAnchorLabel("9999-12-31"))
        assertEquals("01-01", formatTrendAnchorLabel("0001-01-01"))
        assertEquals("02-29", formatTrendAnchorLabel("2024-02-29")) // Leap day

        // Monthly ISO buckets (YYYY-MM) -> extracts MM
        assertEquals("01", formatTrendAnchorLabel("2026-01"))
        assertEquals("12", formatTrendAnchorLabel("2026-12"))

        // Full ISO timestamps with 'T' separator -> extracts MM-DD HH:MM
        assertEquals("09-04 00:00", formatTrendAnchorLabel("2026-09-04T00:00:00Z"))
        assertEquals("09-04 12:34", formatTrendAnchorLabel("2026-09-04T12:34:56.789Z"))
        assertEquals("01-01 00:00", formatTrendAnchorLabel("2026-01-01T00:00:00+08:00"))

        // Timestamps with space separator
        assertEquals("09-04 23:59", formatTrendAnchorLabel("2026-09-04 23:59:59"))
        assertEquals("09-04 08:30", formatTrendAnchorLabel("2026-09-04 08:30"))

        // Outer whitespace trimmed
        assertEquals("09-04", formatTrendAnchorLabel("   2026-09-04   "))
        assertEquals("09-04 14:00", formatTrendAnchorLabel("  2026-09-04T14:00:00Z \n"))
    }

    @Test
    fun formatTrendAnchorLabel_leapSeconds_handledCleanly() {
        // Leap seconds in ISO format (second = 60)
        // RegEx parser gracefully captures date and hour:minute without rejecting second 60
        assertEquals("12-31 23:59", formatTrendAnchorLabel("2016-12-31T23:59:60Z"))
        assertEquals("12-31 23:59", formatTrendAnchorLabel("2016-12-31 23:59:60"))
        assertEquals("06-30 23:59", formatTrendAnchorLabel("2015-06-30T23:59:60+00:00"))
    }
}
