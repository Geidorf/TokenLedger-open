package com.jeidorf.tokenledger.mobile.ui.hero

import com.jeidorf.tokenledger.mobile.DashboardQueryContract
import com.jeidorf.tokenledger.mobile.DashboardUiError
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.Summary
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime

/**
 * 上次结果可以留下来阅读，但不能挂在新范围名下分享。刷新栏只容一行；完整时间和原因由读屏播报。
 * 手机端不会触发云端物化视图重算，云端汇总过期不应被描述成本机断网。
 */
internal fun usageStatusCaption(
    state: DashboardUiState,
    displayedStats: StatsData?,
    fullStatus: String?,
    compact: Boolean
): String? = when {
    displayedStats == null || fullStatus == null -> null
    state.dashboardLoading -> "更新中 · 仍是上次结果"
    state.error is DashboardUiError.Network -> when {
        !compact -> fullStatus
        state.showingCachedData -> "离线快照 ${v2ShortDateTime(displayedStats.meta?.generatedAt)}"
        else -> "${fullStatus.substringBefore('，')} · 上次结果"
    }
    state.error != null -> fullStatus
    state.showingCachedData -> if (compact) "离线快照 ${v2ShortDateTime(displayedStats.meta?.generatedAt)}" else fullStatus
    displayedStats.meta?.stale == true -> "云端汇总待刷新"
    else -> fullStatus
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
