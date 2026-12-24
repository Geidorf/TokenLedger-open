package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.foundation.V2RowSlide
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Runnable
import org.junit.Assert.assertEquals
import org.junit.Test

/** 名次变了的那一帧：每一行先停在人刚才看到的位置，再滑过去。只看摆放那一刻，不等动画走。 */
class V2RankedRowsTest {
    /** 下一帧一直不来的作用域：动画起了头，一步还没走。 */
    private val beforeNextFrame = CoroutineScope(object : CoroutineDispatcher() {
        override fun dispatch(context: CoroutineContext, block: Runnable) = Unit
    })

    @Test
    fun aRowSettlesInPlaceTheFirstTime() {
        val slide = V2RowSlide().apply { settleAt(2, 96, null) }
        assertEquals(0f, slide.offset, 0f)
        assertEquals(1f, slide.shown, 0f)
    }

    @Test
    fun aRowThatChangedRankStartsFromWhereItWas() {
        val slide = V2RowSlide().apply { settleAt(0, 0, null) }
        slide.settleAt(2, 96, beforeNextFrame)
        assertEquals("当帧仍画在原来的上沿 0", -96f, slide.offset, 0f)
        assertEquals("它一直都在，不淡入", 1f, slide.shown, 0f)
    }

    @Test
    fun aSecondChangeMidwayContinuesFromWhereItIsNow() {
        val slide = V2RowSlide().apply { settleAt(0, 0, null) }
        slide.settleAt(2, 96, beforeNextFrame)
        slide.settleAt(1, 48, beforeNextFrame)
        assertEquals("眼前还在上沿 0，新名次在 48", -48f, slide.offset, 0f)
    }

    @Test
    fun aTallerRowAboveDoesNotMakeTheOthersSlide() {
        val slide = V2RowSlide().apply { settleAt(1, 48, null) }
        slide.settleAt(1, 64, beforeNextFrame)
        assertEquals(0f, slide.offset, 0f)
    }

    @Test
    fun aNewcomerFadesInAtItsOwnRank() {
        val slide = V2RowSlide()
        slide.settleAt(3, 144, beforeNextFrame)
        assertEquals("没有来处可滑", 0f, slide.offset, 0f)
        assertEquals(0f, slide.shown, 0f)
    }

    @Test
    fun withoutMotionARowIsAtOnceWhereItBelongs() {
        val slide = V2RowSlide().apply { settleAt(0, 0, null) }
        slide.settleAt(2, 96, null)
        assertEquals(0f, slide.offset, 0f)
        assertEquals(1f, slide.shown, 0f)
    }
}
