package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.share.SharePosterFrame
import com.jeidorf.tokenledger.mobile.share.SharePosterZoom
import com.jeidorf.tokenledger.mobile.share.ShareUnread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 战报面板：全屏看图的放大与拖动，和「这个周期没读到」算到什么时候。 */
class SharePosterZoomTest {
    /** 400×800 的画面，一倍时图占 300×600。 */
    private val frame = SharePosterFrame(width = 400f, height = 800f, imageWidth = 300f, imageHeight = 600f)

    /** 图上离图中心 [offset] 的一点，此刻画在离画面中心多远。 */
    private fun SharePosterZoom.placeX(offset: Float) = x + offset * scale
    private fun SharePosterZoom.placeY(offset: Float) = y + offset * scale

    @Test
    fun thePosterIsFittedWholeInsideTheInsets() {
        val tall = SharePosterFrame.fit(400f, 800f, insetX = 10f, insetY = 50f, posterWidth = 1080, posterHeight = 2400)
        assertEquals(700f, tall.imageHeight, 0.01f)
        assertEquals(315f, tall.imageWidth, 0.01f)
        val wide = SharePosterFrame.fit(400f, 800f, insetX = 10f, insetY = 50f, posterWidth = 1080, posterHeight = 1080)
        assertEquals(380f, wide.imageWidth, 0.01f)
        assertEquals(380f, wide.imageHeight, 0.01f)
    }

    @Test
    fun doubleTapMagnifiesTheSpotUnderTheFinger() {
        // 点在离画面中心 (60, -150) 的地方：放大之后，图上那一点还在手指下。
        val zoomed = SharePosterZoom().magnifiedAt(60f, -150f, frame)
        assertEquals(2.5f, zoomed.scale, 0f)
        assertEquals(60f, zoomed.placeX(60f), 0.01f)
        assertEquals(-150f, zoomed.placeY(-150f), 0.01f)
        // 半路上也在手指下，不会先甩出去再回来。
        val halfway = SharePosterZoom().towards(zoomed, 0.5f)
        assertEquals(60f, halfway.placeX(60f), 0.01f)
        assertEquals(-150f, halfway.placeY(-150f), 0.01f)
    }

    @Test
    fun pinchingKeepsThePointBetweenTheFingersAndFollowsThePan() {
        val start = SharePosterZoom(scale = 2f, x = 40f, y = 30f)
        val spot = (25f - start.x) / start.scale
        val next = start.pinched(by = 1.5f, atX = 25f, atY = 0f, panX = 7f, panY = 0f, frame = frame)
        assertEquals(3f, next.scale, 0.001f)
        assertEquals(25f + 7f, next.placeX(spot), 0.01f)
        // 只拖不捏：手走多少图走多少，和放大了几倍无关。
        assertEquals(12f, start.pinched(1f, 0f, 0f, 12f, 0f, frame).x - start.x, 0.01f)
    }

    @Test
    fun thePosterNeverLeavesTheScreen() {
        // 一倍时整张都在，拖不动。
        assertEquals(SharePosterZoom(), SharePosterZoom().pinched(1f, 0f, 0f, 500f, 500f, frame))
        // 放大之后最多拖到图边。
        val dragged = SharePosterZoom(scale = 2f).pinched(1f, 0f, 0f, 5_000f, -5_000f, frame)
        assertEquals((300f * 2f - 400f) / 2f, dragged.x, 0.01f)
        assertEquals(-(600f * 2f - 800f) / 2f, dragged.y, 0.01f)
        // 倍率也有两头，缩回一倍时图自己回到正中。
        assertEquals(5f, SharePosterZoom(scale = 4f).pinched(3f, 0f, 0f, 0f, 0f, frame).scale, 0f)
        assertEquals(SharePosterZoom(), SharePosterZoom(2f, 50f, 50f).pinched(0.1f, 80f, 80f, 0f, 0f, frame))
    }

    @Test
    fun aFailedReadStaysFailedWhileItIsBeingRetried() {
        val unread = ShareUnread()
        // 换了周期还在路上，不算没读到。
        assertFalse(unread.at(RangeKey.Month, missing = true, loading = true))
        assertTrue(unread.at(RangeKey.Month, missing = true, loading = false))
        // 点了重试：原因和按钮留在原处。
        assertTrue(unread.at(RangeKey.Month, missing = true, loading = true))
        assertFalse(unread.at(RangeKey.Month, missing = false, loading = false))
    }

    @Test
    fun switchingToAnotherPeriodStartsOver() {
        val unread = ShareUnread()
        assertTrue(unread.at(RangeKey.Month, missing = true, loading = false))
        assertFalse(unread.at(RangeKey.Year, missing = true, loading = true))
        assertFalse(unread.at(RangeKey.Month, missing = true, loading = true))
    }
}
