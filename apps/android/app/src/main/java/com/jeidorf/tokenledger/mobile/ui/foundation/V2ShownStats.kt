package com.jeidorf.tokenledger.mobile.ui.foundation

import com.jeidorf.tokenledger.mobile.DashboardQuery
import com.jeidorf.tokenledger.mobile.StatsData

/** 这一帧屏上放的统计。[previous] 为真说明它是上一个查询读来的，新的还没到。 */
internal data class V2ShownStats(val stats: StatsData?, val previous: Boolean)

/**
 * 查询总是先换、数据后到。中间这一段屏上放什么：
 * - 还在同一页，只是换了范围或筛选：旧的一份留在原位，标成 [V2ShownStats.previous]，新的到了直接换上；
 * - 换了一页（进专属看板、进某一天、退回来）：手里那份是别的页的，不拿来充数。新的一页按「还没有」处理；
 *   退回来过的页先放离开时的那一份，不先空一下再长出来。
 *
 * 一份统计属于哪一页、哪个查询，按它第一次出现的那一刻算；是不是同一份，按是不是同一个对象算。
 */
internal class V2ShownStatsTracker {
    /** 走过来的路，每一页一个槽位；退回某一页，它后面的就丢掉。 */
    private val trail = mutableListOf<Pair<String, V2RetainedDataHolder>>()
    private var latest: StatsData? = null
    private var latestPage: String? = null
    private var latestQuery: DashboardQuery? = null

    fun frame(page: String, query: DashboardQuery, visible: StatsData?, loading: Boolean): V2ShownStats {
        val slot = slotFor(page)
        if (visible !== latest) {
            latest = visible
            latestPage = page
            latestQuery = query
        }
        // 没有请求在路上时，手里这份就是最后的结果，和当前页对不上也交给页面自己去说明。
        val own = visible?.takeIf { latestPage == page || !loading }
        if (own != null) {
            slot.value = own
            slot.query = latestQuery
        } else if (!loading) {
            slot.value = null
        }
        val stats = dashboardDataForFrame(visibleData = own, retainedData = slot.value, dashboardLoading = loading)
        return V2ShownStats(stats, previous = loading && stats != null && slot.query != query)
    }

    private fun slotFor(page: String): V2RetainedDataHolder {
        val at = trail.indexOfFirst { it.first == page }
        if (at < 0) return V2RetainedDataHolder().also { trail += page to it }
        while (trail.lastIndex > at) trail.removeAt(trail.lastIndex)
        return trail[at].second
    }
}
