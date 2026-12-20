package com.jeidorf.tokenledger.mobile.ui.navigation

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.TableRows
import androidx.compose.ui.graphics.vector.ImageVector
import com.jeidorf.tokenledger.mobile.DashboardSection
import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.R

/**
 * 一级分区（重构方案 v1/v2，对齐参考设计的窄屏分区）：
 * 用量（概览 · 趋势 · 来源 · 日历 · 请求 · 会话）、路由（网关动画）、额度、我的（同步与展示）。
 */
internal enum class MobileDestination(@param:StringRes val labelRes: Int, val icon: ImageVector) {
    Usage(R.string.dest_usage, LedgerNavIcons.Usage),
    Routing(R.string.dest_routing, LedgerNavIcons.Routing),
    Quota(R.string.dest_quota, LedgerNavIcons.Quota),
    Me(R.string.dest_me, LedgerNavIcons.Me)
}

/**
 * 导航栏与侧边栏展示的一级目的地列表。
 * 云端没有任何路由快照且当前不在路由页时隐藏「路由」，避免新用户或未开启网关同步的用户点进空白页。
 */
internal fun visibleMobileDestinations(showRouting: Boolean): List<MobileDestination> =
    if (showRouting) {
        MobileDestination.entries
    } else {
        listOf(MobileDestination.Usage, MobileDestination.Quota, MobileDestination.Me)
    }

/**
 * 「用量」下的子页；原「今日」成了概览，原「明细」对齐桌面端改叫「请求」。
 * 「会话」对齐桌面同名子页，云端只有小时聚合，所以显示活动节律而不是会话列表。
 */
internal enum class InsightPane(@param:StringRes val labelRes: Int, val icon: ImageVector) {
    Overview(R.string.pane_overview, Icons.Default.Dashboard),
    Trend(R.string.pane_trend, Icons.AutoMirrored.Filled.ShowChart),
    Sources(R.string.pane_sources, Icons.Default.BarChart),
    Calendar(R.string.pane_calendar, Icons.Default.CalendarMonth),
    Details(R.string.pane_details, Icons.Default.TableRows),
    Sessions(R.string.pane_sessions, Icons.Default.Schedule)
}

internal enum class TodayReviewAction(@param:StringRes val labelRes: Int, val targetPane: InsightPane?) {
    ExplainChange(R.string.action_view_trend, InsightPane.Trend)
}

internal data class V2NavigationSelection(
    val destination: MobileDestination,
    val insightPane: InsightPane
) {
    fun openInsight(next: InsightPane): V2NavigationSelection = copy(
        destination = MobileDestination.Usage,
        insightPane = next
    )

}

internal fun InsightPane.dashboardSection(): DashboardSection = when (this) {
    InsightPane.Overview -> DashboardSection.Overview
    InsightPane.Trend, InsightPane.Calendar -> DashboardSection.Trends
    InsightPane.Sources -> DashboardSection.Contributions
    InsightPane.Details -> DashboardSection.Details
    // 活动节律另走自己的接口；看板仍按趋势口径刷新，不触发明细分页。
    InsightPane.Sessions -> DashboardSection.Trends
}

internal fun MobileDestination.dashboardSection(insightPane: InsightPane): DashboardSection? = when (this) {
    MobileDestination.Usage -> insightPane.dashboardSection()
    MobileDestination.Routing, MobileDestination.Quota, MobileDestination.Me -> null
}
