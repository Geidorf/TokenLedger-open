package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.foundation.V2ListBatch
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankSlide
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Runnable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 名次变了的那一帧：每一行先停在人刚才看到的位置，再滑过去。只看摆放那一刻，不等动画走。 */
class V2RankedRowsTest {
    /** 下一帧一直不来的作用域：动画起了头，一步还没走。 */
    private val beforeNextFrame = CoroutineScope(object : CoroutineDispatcher() {
        override fun dispatch(context: CoroutineContext, block: Runnable) = Unit
    })

    @Test
    fun aRowSettlesInPlaceTheFirstTime() {
        val slide = V2RankSlide().apply { settleAt(2, 0, 96, null) }
        assertEquals(0f, slide.offsetY, 0f)
        assertEquals(1f, slide.shown, 0f)
    }

    @Test
    fun aRowThatChangedRankStartsFromWhereItWas() {
        val slide = V2RankSlide().apply { settleAt(0, 0, 0, null) }
        slide.settleAt(2, 0, 96, beforeNextFrame)
        assertEquals("当帧仍画在原来的上沿 0", -96f, slide.offsetY, 0f)
        assertEquals("它一直都在，不淡入", 1f, slide.shown, 0f)
    }

    @Test
    fun aSecondChangeMidwayContinuesFromWhereItIsNow() {
        val slide = V2RankSlide().apply { settleAt(0, 0, 0, null) }
        slide.settleAt(2, 0, 96, beforeNextFrame)
        slide.settleAt(1, 0, 48, beforeNextFrame)
        assertEquals("眼前还在上沿 0，新名次在 48", -48f, slide.offsetY, 0f)
    }

    @Test
    fun aTallerRowAboveDoesNotMakeTheOthersSlide() {
        val slide = V2RankSlide().apply { settleAt(1, 0, 48, null) }
        slide.settleAt(1, 0, 64, beforeNextFrame)
        assertEquals(0f, slide.offsetY, 0f)
    }

    @Test
    fun aNewcomerFadesInAtItsOwnRank() {
        val slide = V2RankSlide()
        slide.settleAt(3, 0, 144, beforeNextFrame)
        assertEquals("没有来处可滑", 0f, slide.offsetY, 0f)
        assertEquals(0f, slide.shown, 0f)
    }

    /** 舞台上的 Agent 横着排一行：换位是左右滑，高低不动。 */
    @Test
    fun aTileOnTheStageSlidesSideways() {
        val slide = V2RankSlide(withSpot = true).apply { settleAt(1, 104, 0, null) }
        slide.settleAt(0, 0, 0, beforeNextFrame)
        assertEquals("当帧仍画在原来那格", 104f, slide.offsetX, 0f)
        assertEquals(0f, slide.offsetY, 0f)
    }

    @Test
    fun aTileOnTheStageFollowsItsSpotEvenAtTheSameRank() {
        val slide = V2RankSlide(withSpot = true).apply { settleAt(0, 40, 0, null) }
        slide.settleAt(0, 92, 0, beforeNextFrame)
        assertEquals("少了一个人，重新分格", -52f, slide.offsetX, 0f)
        assertEquals("它一直都在，不淡入", 1f, slide.shown, 0f)
    }

    @Test
    fun withoutMotionARowIsAtOnceWhereItBelongs() {
        val slide = V2RankSlide().apply { settleAt(0, 0, 0, null) }
        slide.settleAt(2, 0, 96, null)
        assertEquals(0f, slide.offsetY, 0f)
        assertEquals(1f, slide.shown, 0f)
    }

    @Test
    fun aLongListTellsNewcomersApartOnlyOnTheFrameItsDataChanges() {
        val batch = V2ListBatch()
        val first = listOf("a")
        batch.take(first)
        assertFalse("第一次打开，没有谁是新来的", batch.fresh)
        batch.take(first)
        assertFalse("滚动、重组时还是同一份", batch.fresh)
        batch.take(listOf("b", "a"))
        assertTrue(batch.fresh)
        batch.settle()
        assertFalse("下一帧起露出来的行都不算新来", batch.fresh)
    }
}
