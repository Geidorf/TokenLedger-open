package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.details.recordFullTime
import com.jeidorf.tokenledger.mobile.ui.details.recordTime
import com.jeidorf.tokenledger.mobile.ui.details.spansDays
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 记录的时间怎么写，以及名字放在句子里、放在一行开头时的写法。 */
class RecordTimeAndNamesTest {
    @Test
    fun `a list that covers several days says which day a record is from`() {
        assertEquals("12:00", recordTime("2026-07-14 12:00:00", spansDays = false, fallback = "当前进度"))
        assertEquals("07-14 12:00", recordTime("2026-07-14 12:00:00", spansDays = true, fallback = "当前进度"))
        // 照云端记的写，不换算成手机时间。
        assertEquals("07-14 23:30", recordTime("2026-07-14T23:30:00Z", spansDays = true, fallback = "当前进度"))
        assertEquals("当前进度", recordTime("2026-07-14", spansDays = true, fallback = "当前进度"))
    }

    @Test
    fun `only a query over more than one day needs dates`() {
        assertFalse(DashboardQuery(range = RangeKey.Today).spansDays())
        assertFalse(DashboardQuery(range = RangeKey.Custom, start = "2026-07-14", end = "2026-07-14").spansDays())
        assertTrue(DashboardQuery(range = RangeKey.Custom, start = "2026-07-13", end = "2026-07-14").spansDays())
        assertTrue(DashboardQuery(range = RangeKey.Week).spansDays())
        assertTrue(DashboardQuery(range = RangeKey.All).spansDays())
    }

    @Test
    fun `the full time drops empty seconds and keeps the zone it came with`() {
        assertEquals("2026-07-15 12:00", recordFullTime("2026-07-15 12:00:00"))
        assertEquals("2026-07-15 12:55 +08:00", recordFullTime("2026-07-15T12:55:00.000+08:00"))
        assertEquals("not a time", recordFullTime("not a time"))
    }

    @Test
    fun `names read right inside a sentence and at the start of a line`() {
        assertEquals("effective tokens", "Effective tokens".inSentence())
        assertEquals("USD", "USD".inSentence())
        assertEquals("有效 Token", "有效 Token".inSentence())
        assertEquals("Quota tight", "quota tight".atLineStart())
        assertEquals("额度偏紧", "额度偏紧".atLineStart())
    }
}
