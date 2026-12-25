package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.lifecycle.ViewModel
import com.jeidorf.tokenledger.mobile.DashboardQuery
import com.jeidorf.tokenledger.mobile.StatsData

/**
 * 这一帧屏上放的统计。[previous] 为真说明它是上一个查询读来的，新的还没到。
 * [query] 是它回答的那个查询：解释这份数（有没有筛选、日历可不可信）要按它，不能按人刚换的那个。
 */
internal data class V2ShownStats(val stats: StatsData?, val previous: Boolean, val query: DashboardQuery)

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
        val answers = slot.query.takeIf { loading && stats != null } ?: query
        return V2ShownStats(stats, previous = answers != query, query = answers)
    }

    private fun slotFor(page: String): V2RetainedDataHolder {
        val at = trail.indexOfFirst { it.first == page }
        if (at < 0) return V2RetainedDataHolder().also { trail += page to it }
        while (trail.lastIndex > at) trail.removeAt(trail.lastIndex)
        return trail[at].second
    }
}

/**
 * [V2ShownStatsTracker] 放在这里，转屏、从待机屏回来时界面重建也不丢。查询和数据都留在 ViewModel 里，
 * 只有它要重新记的话，重建后的第一帧会把上一个查询的数认成新查询的。
 * 换了账号、退出登录就换一本新的，不拿上一个账号的数顶着。
 */
internal class V2ShownStatsHolder : ViewModel() {
    private var account: String? = null
    private var tracker = V2ShownStatsTracker()

    fun trackerFor(account: String?): V2ShownStatsTracker {
        if (account != this.account) {
            this.account = account
            tracker = V2ShownStatsTracker()
        }
        return tracker
    }
}
