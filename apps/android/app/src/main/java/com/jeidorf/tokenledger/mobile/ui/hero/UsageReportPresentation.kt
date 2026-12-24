package com.jeidorf.tokenledger.mobile.ui.hero

import android.content.res.Resources
import com.jeidorf.tokenledger.mobile.DashboardErrorKind
import com.jeidorf.tokenledger.mobile.DashboardQueryContract
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.Summary
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime

/**
 * 上次结果可以留下来阅读，但不能挂在新范围名下分享。刷新栏只容一行；完整时间和原因由读屏播报。
 * 手机端不会触发云端物化视图重算，云端汇总过期不应被描述成本机断网。
 *
 * 这里只回答状态种类。措辞由资源渲染，JVM 测试不断言中文句子。
 */
internal sealed interface UsageStatusCaption {
    data object UpdatingPrevious : UsageStatusCaption
    data class Full(val text: String) : UsageStatusCaption
    data class OfflineSnapshot(val snapshotAt: String) : UsageStatusCaption
    data class PreviousResult(val head: String) : UsageStatusCaption
    data object StaleCloud : UsageStatusCaption
}

internal fun usageStatusCaption(
    state: DashboardUiState,
    displayedStats: StatsData?,
    fullStatus: String?,
    compact: Boolean
): UsageStatusCaption? = when {
    displayedStats == null || fullStatus == null -> null
    state.dashboardLoading -> UsageStatusCaption.UpdatingPrevious
    state.error?.kind == DashboardErrorKind.Network -> when {
        !compact -> UsageStatusCaption.Full(fullStatus)
        state.showingCachedData -> UsageStatusCaption.OfflineSnapshot(
            v2ShortDateTime(displayedStats.meta?.generatedAt).orEmpty()
        )
        else -> UsageStatusCaption.PreviousResult(fullStatus.substringBefore('·').trim())
    }
    state.error != null -> UsageStatusCaption.Full(fullStatus)
    state.showingCachedData -> if (compact) {
        UsageStatusCaption.OfflineSnapshot(v2ShortDateTime(displayedStats.meta?.generatedAt).orEmpty())
    } else {
        UsageStatusCaption.Full(fullStatus)
    }
    displayedStats.meta?.stale == true -> UsageStatusCaption.StaleCloud
    else -> UsageStatusCaption.Full(fullStatus)
}

internal fun UsageStatusCaption.render(res: Resources): String = when (this) {
    UsageStatusCaption.UpdatingPrevious -> res.getString(R.string.top_status_updating_previous)
    is UsageStatusCaption.Full -> text
    is UsageStatusCaption.OfflineSnapshot -> res.getString(
        R.string.top_status_offline_short,
        snapshotAt.ifBlank { res.getString(R.string.common_unknown) }
    )
    is UsageStatusCaption.PreviousResult -> res.getString(R.string.top_status_previous_result, head)
    UsageStatusCaption.StaleCloud -> res.getString(R.string.top_status_stale_short)
}

private fun Summary.hasNoUsage(): Boolean =
    totalRequests == 0L && totalTokens == 0L && inputTokens == 0L && outputTokens == 0L &&
        cachedTokens == 0L && cacheReadTokens == 0L && cacheWriteTokens == 0L && totalCost == 0.0

/** 只有当前查询、完整明细和汇总都证明筛空时才给恢复操作；零费用、缓存命中和缺字段都不是空账本。 */
internal fun hasEmptyUsageFilter(state: DashboardUiState, stats: StatsData): Boolean {
    if (!state.hasActiveFilters || state.dashboardLoading || state.error != null || state.showingCachedData) return false
    if (stats.legacyRpc || !stats.capabilities.details || stats.meta?.stale != false || !stats.summary.hasNoUsage()) return false
    val page = stats.detailsPage ?: return false
    if (page.totalCount != 0L || page.hasMore || page.nextCursor != null || page.items.isNotEmpty() ||
        !page.filteredSummary.hasNoUsage() || stats.history.isNotEmpty()) return false
    val echo = stats.meta.query ?: return false
    val timezone = echo.timezone?.takeIf { it.isNotBlank() } ?: return false
    return runCatching {
        DashboardQueryContract.canonical(echo) == DashboardQueryContract.canonical(state.query, timezone)
    }.getOrDefault(false)
}

/**
 * 「筛空了」要读完才判得准（[hasEmptyUsageFilter]），所以同一份统计重读的途中沿用读完那一刻的结论。
 * 不然在空状态上点一下刷新或「清除筛选」，会先换成一张全是 0 的卡，读完再换回来。
 */
internal class EmptyUsageFilterVerdict {
    private var stats: StatsData? = null
    private var empty = false

    fun of(state: DashboardUiState, stats: StatsData): Boolean {
        if (!state.dashboardLoading || stats !== this.stats) {
            this.stats = stats
            empty = hasEmptyUsageFilter(state, stats)
        }
        return empty
    }
}
