package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.charts.TrendReading
import com.jeidorf.tokenledger.mobile.ui.charts.TrendReadoutSide
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 趋势图上正在读的那一格，和读数气泡靠哪边。 */
class TrendReadingTest {
    @Test
    fun aBackgroundRefreshKeepsReadingTheSameBucket() {
        val reading = TrendReading(index = 2, bucket = "2026-09-03")
        assertEquals(2, reading.indexIn(listOf("2026-09-01", "2026-09-02", "2026-09-03")))
        // 窗口往前滚了一天，那一格还在，只是换了位置。
        assertEquals(1, reading.indexIn(listOf("2026-09-02", "2026-09-03", "2026-09-04")))
        // 已经滚出去了：不拿同一个位置上别的日子冒充它。
        assertNull(reading.indexIn(listOf("2026-09-04", "2026-09-05", "2026-09-06")))
        assertNull(reading.indexIn(emptyList()))
    }

    @Test
    fun theReadoutStaysOutOfTheWayOfTheBucketBeingRead() {
        assertTrue(TrendReadoutSide().apply { follow(0.1f) }.onRight)
        assertFalse(TrendReadoutSide().apply { follow(0.9f) }.onRight)
    }

    @Test
    fun movingBackAndForthAroundTheMiddleDoesNotFlipTheReadout() {
        val side = TrendReadoutSide()
        side.follow(0.48f)
        assertTrue(side.onRight)
        side.follow(0.52f)
        assertTrue(side.onRight)
        side.follow(0.6f)
        assertFalse(side.onRight)
        side.follow(0.48f)
        assertFalse(side.onRight)
        side.follow(0.4f)
        assertTrue(side.onRight)
    }

    @Test
    fun aClosingReadoutStaysWhereItIsAndTheNextOneStartsAfresh() {
        val side = TrendReadoutSide()
        side.follow(0.48f)
        side.follow(null)
        assertTrue(side.onRight)
        // 重新露出来时没有「眼前在哪边」可留恋，直接按中线定。
        side.follow(0.52f)
        assertFalse(side.onRight)
    }
}
