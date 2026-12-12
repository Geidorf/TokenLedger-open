package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.controls.filterChoiceOptions
import com.jeidorf.tokenledger.mobile.ui.hero.hasEmptyUsageFilter
import com.jeidorf.tokenledger.mobile.ui.hero.todayMetricStrip
import com.jeidorf.tokenledger.mobile.ui.hero.usageStatusCaption
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class UsageReportPresentationTest {
    @Test
    fun localFilterSearchCanReachTailWithoutChangingQueryOrDroppingSelectedOptions() {
        val base = requireNotNull(ledgerSnapshotFixture().data)
        val page = requireNotNull(base.detailsPage)
        val facets = page.availableFilters.copy(models = (1..120).map { FilterOption("model-%03d".format(java.util.Locale.ROOT, it), 1L) })
        val query = DashboardQuery(models = listOf("selected-elsewhere"), search = "cloud-term")
        val options = v2FilterOptions(base.copy(detailsPage = page.copy(availableFilters = facets)), query).models
        assertTrue(options.indexOfFirst { it.first == "model-119" } > 32)
        assertSame(options, filterChoiceOptions(options, "  "))
        assertEquals(listOf("model-119"), filterChoiceOptions(options, " MODEL-119 ").map { it.first })
        assertEquals(listOf("selected-elsewhere"), filterChoiceOptions(options, "elsewhere").map { it.first })
        assertTrue(filterChoiceOptions(options, "no-such-model").isEmpty())
        assertEquals("cloud-term", query.search)
    }

    @Test
    fun emptyFilterNeedsCurrentQueryAndBothEmptySummaries() {
        val state = emptySearch()
        val data = requireNotNull(state.data)
        val page = requireNotNull(data.detailsPage)
        assertTrue(hasEmptyUsageFilter(state, data))
        assertFalse(hasEmptyUsageFilter(state.copy(query = DashboardQuery()), data))
        assertFalse(hasEmptyUsageFilter(state.copy(query = state.query.copy(search = "different")), data))
        assertFalse(hasEmptyUsageFilter(state, data.copy(meta = null)))
        assertFalse(hasEmptyUsageFilter(state, data.copy(detailsPage = null)))
        assertFalse(hasEmptyUsageFilter(state, data.copy(legacyRpc = true)))
        assertFalse(hasEmptyUsageFilter(state, data.copy(capabilities = DashboardCapabilities())))
        assertFalse(hasEmptyUsageFilter(state, data.copy(detailsPage = page.copy(hasMore = true))))
        assertFalse(hasEmptyUsageFilter(state, data.copy(detailsPage = page.copy(totalCount = 1L))))
        assertFalse(hasEmptyUsageFilter(state, data.copy(detailsPage = page.copy(filteredSummary = Summary(totalRequests = 1L)))))
    }

    @Test
    fun cachedStaleFailedAndRetainedFramesCannotClaimNoMatches() {
        val state = emptySearch()
        val data = requireNotNull(state.data)
        assertFalse(hasEmptyUsageFilter(state.copy(loadingMode = DashboardLoadingMode.Refreshing), data))
        assertFalse(hasEmptyUsageFilter(state.copy(showingCachedData = true), data))
        assertFalse(hasEmptyUsageFilter(state.copy(error = DashboardUiError.Network("网络不可用")), data))
        assertFalse(hasEmptyUsageFilter(state, data.copy(meta = requireNotNull(data.meta).copy(stale = true))))
    }

    @Test
    fun aRealZeroPriceOrCachedOnlyRecordIsNotEmpty() {
        val state = emptySearch()
        val data = requireNotNull(state.data)
        listOf(
            Summary(inputTokens = 5), Summary(totalCost = 0.01), Summary(cachedTokens = 4),
            Summary(cacheWriteTokens = 1), Summary(totalRequests = 1L, totalCost = 0.0)
        ).forEach { summary -> assertFalse(hasEmptyUsageFilter(state, data.copy(summary = summary))) }
    }

    @Test
    fun statusKeepsPreviousReadingDistinctFromFreshCloudData() {
        val idle = ledgerSnapshotFixture()
        val data = requireNotNull(idle.data)
        val refreshing = ledgerRefreshingSnapshotFixture()
        val full = requireNotNull(v2DashboardTopStatusText(refreshing))
        assertTrue(full.contains("快照截至"))
        assertEquals("更新中 · 仍是上次结果", usageStatusCaption(refreshing, refreshing.visibleData, full, true))
        assertNull(usageStatusCaption(refreshing, null, full, true))
        assertNull(usageStatusCaption(idle, data, v2DashboardTopStatusText(idle), false))
        val stale = idle.copy(data = data.copy(meta = requireNotNull(data.meta).copy(stale = true)))
        assertEquals("云端汇总待刷新", usageStatusCaption(stale, stale.visibleData, v2DashboardTopStatusText(stale), true))
        val offline = refreshing.copy(loadingMode = DashboardLoadingMode.Idle)
        val timestamp = requireNotNull(v2DashboardTopStatusText(offline)).substringAfter("截至 ")
        assertEquals("离线快照 $timestamp", usageStatusCaption(offline, data, v2DashboardTopStatusText(offline), true))
    }

    @Test
    fun networkFailureDoesNotLoseTheSnapshotTimeOrMaskARecoverableError() {
        val offline = ledgerRefreshingSnapshotFixture().copy(
            loadingMode = DashboardLoadingMode.Idle,
            error = DashboardUiError.Network("网络不可用，继续显示上次成功的数据")
        )
        val status = v2DashboardTopStatusText(offline)
        assertEquals(status, usageStatusCaption(offline, offline.visibleData, status, false))
        val short = usageStatusCaption(offline, offline.visibleData, status, true)
        assertTrue(short?.matches(Regex("""离线快照 [0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}""")) == true)
        val error = offline.copy(error = DashboardUiError.Unexpected("无法保存退出登录状态"))
        assertEquals(error.userVisibleError, usageStatusCaption(error, error.visibleData, error.userVisibleError, true))
    }

    @Test
    fun chartLegendMatchesActualPathsIncludingUnpairedAndMissingPoints() {
        val data = requireNotNull(ledgerSnapshotFixture().data)
        val comparison = requireNotNull(data.comparison)
        val noCurrent = comparison.copy(current = comparison.current.copy(series = emptyList()))
        val noPrevious = comparison.copy(previous = comparison.previous.copy(series = emptyList()))
        val fallback = listOf(TrendPoint("2026-12-01", mapOf("tool" to 0L)))
        ReportMetricMode.entries.forEach { metric ->
            assertEquals(TrendCoverage.Empty, trendCoverage(noCurrent, fallback, metric))
            assertEquals(TrendCoverage.Current, trendCoverage(noPrevious, fallback, metric))
            assertEquals(TrendCoverage.Compared, trendCoverage(comparison, fallback, metric))
            for (source in listOf(comparison, noCurrent, noPrevious, null)) {
                val (current, previous) = metricSeriesValues(source, fallback, metric)
                val expected = when {
                    current.isEmpty() -> TrendCoverage.Empty
                    previous.isEmpty() -> TrendCoverage.Current
                    else -> TrendCoverage.Compared
                }
                assertEquals(expected, trendCoverage(source, fallback, metric))
            }
        }
        assertEquals(TrendCoverage.Empty, trendCoverage(null, fallback, ReportMetricMode.Cost))
        assertEquals(TrendCoverage.Current, trendCoverage(null, fallback, ReportMetricMode.Tokens))
    }

    @Test
    fun onlyRecordCountIsAnEntryPointEvenWhenOtherMetricsAreUnavailable() {
        val stats = requireNotNull(ledgerSnapshotFixture().data)
        val minimal = stats.copy(summary = Summary(), comparison = null, heatmap = emptyMap())
        for (sample in listOf(stats, minimal)) {
            assertEquals(
                listOf("记录数"),
                todayMetricStrip(sample).filterNotNull().filter { it.opensDetails }.map { it.label }
            )
        }
    }

    private fun emptySearch(): DashboardUiState {
        val base = ledgerSnapshotFixture()
        val data = requireNotNull(base.data)
        val meta = requireNotNull(data.meta)
        val page = requireNotNull(data.detailsPage)
        val query = base.query.copy(search = "absent-tool", models = listOf("model-a"))
        return base.copy(
            query = query,
            data = data.copy(
                meta = meta.copy(query = requireNotNull(meta.query).copy(search = query.search, models = query.models)),
                summary = Summary(),
                tools = emptyMap(),
                models = emptyMap(),
                history = emptyList(),
                comparison = null,
                detailsPage = page.copy(items = emptyList(), totalCount = 0, filteredSummary = Summary())
            )
        )
    }
}
