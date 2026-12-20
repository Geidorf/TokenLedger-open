package com.jeidorf.tokenledger.mobile.ui.onboarding

import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.ui.me.V2MeWallpaperState
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup

/**
 * 首次启动引导的四步，口径与桌面端引导一致：桌面那边是「扫描 / 网关 / 云端同步 / 手机壁纸」，
 * 手机这边接着最后两步往下走——登录同一账户、等桌面完成云端同步、设锁屏壁纸、放桌面小组件。
 *
 * 每一步的状态都从已有事实推出来，不另存进度：登录态、统计里有没有桌面数据、系统当前壁纸、
 * 桌面上放了几个小组件。手机只读云端，不保存服务商密钥，也不直连 WebDAV。
 */
internal enum class V2OnboardingStepId { Account, DesktopSync, Wallpaper, Widget }

/**
 * - [Done]：这一步不用再做。
 * - [Todo]：现在就能做（有没有按钮看 [V2OnboardingStep.action]）。
 * - [Blocked]：本机做不了（例如这个版本没带壁纸服务）。
 * - [Unknown]：事实还没读到，不给按钮。
 */
internal enum class V2OnboardingStatus { Done, Todo, Blocked, Unknown }

/** 步骤按钮做的事，由界面映射到具体回调。 */
internal enum class V2OnboardingAction { Recheck, SetWallpaper, AddWidget }

internal data class V2OnboardingStep(
    val id: V2OnboardingStepId,
    val title: String,
    val status: V2OnboardingStatus,
    val detail: String,
    val action: V2OnboardingAction? = null,
    val actionLabel: String? = null
)

internal data class V2OnboardingFacts(
    val signedIn: Boolean,
    /** 桌面端有没有同步过数据；null 表示统计还没读到。 */
    val desktopData: Boolean?,
    /** 云端看到的设备数，只用来写说明。 */
    val machineCount: Int,
    val wallpaper: V2MeWallpaperState,
    val placedWidgets: Int,
    val canPinWidget: Boolean
)

/**
 * 云端有没有桌面端同步来的数据。新账户的统计照样返回一份全零的结果，所以不能只看是否为 null：
 * 设备表空、请求数为 0 才算「一次都没同步过」。带筛选时可能只是筛空了，不算。
 */
internal fun v2HasDesktopData(stats: StatsData?, filtered: Boolean): Boolean? = when {
    stats == null -> null
    filtered -> true
    else -> stats.machines.isNotEmpty() || stats.summary.totalRequests > 0L || stats.summary.totalTokens > 0L
}

/** 系统那边的事实：壁纸、已放的小组件、桌面能不能应用内固定。每次回到前台重读。 */
internal data class V2DeviceFacts(
    val wallpaper: V2MeWallpaperState = V2MeWallpaperState.Unavailable,
    val placedWidgets: Int = 0,
    val canPinWidget: Boolean = false
)

/** 看板当前这一帧有没有桌面数据。统计没读到、不在读、也没出错，就是云端什么都没有。 */
internal fun v2DesktopData(state: DashboardUiState, stats: StatsData?): Boolean? =
    if (stats == null && !state.dashboardLoading && state.error == null) false
    else v2HasDesktopData(stats, state.hasActiveFilters)

internal fun v2OnboardingFacts(state: DashboardUiState, stats: StatsData?, device: V2DeviceFacts) = V2OnboardingFacts(
    signedIn = state.session != null,
    desktopData = v2DesktopData(state, stats),
    machineCount = stats?.machines?.size ?: 0,
    wallpaper = device.wallpaper,
    placedWidgets = device.placedWidgets,
    canPinWidget = device.canPinWidget
)

internal fun v2OnboardingSteps(facts: V2OnboardingFacts, look: TextLookup): List<V2OnboardingStep> =
    listOf(accountStep(facts, look), desktopStep(facts, look), wallpaperStep(facts, look), widgetStep(facts, look))

internal fun List<V2OnboardingStep>.doneCount(): Int = count { it.status == V2OnboardingStatus.Done }

private fun accountStep(facts: V2OnboardingFacts, look: TextLookup) = if (facts.signedIn) {
    V2OnboardingStep(
        V2OnboardingStepId.Account,
        look.text(R.string.onboarding_account_title),
        V2OnboardingStatus.Done,
        look.text(R.string.onboarding_account_done)
    )
} else {
    V2OnboardingStep(
        V2OnboardingStepId.Account,
        look.text(R.string.onboarding_account_title),
        V2OnboardingStatus.Todo,
        look.text(R.string.onboarding_account_todo)
    )
}

private fun desktopStep(facts: V2OnboardingFacts, look: TextLookup): V2OnboardingStep {
    val title = look.text(R.string.onboarding_desktop_title)
    return when (facts.desktopData) {
        null -> V2OnboardingStep(
            V2OnboardingStepId.DesktopSync,
            title,
            V2OnboardingStatus.Unknown,
            look.text(R.string.onboarding_desktop_reading)
        )
        true -> V2OnboardingStep(
            V2OnboardingStepId.DesktopSync,
            title,
            V2OnboardingStatus.Done,
            if (facts.machineCount > 0) {
                look.text(R.string.onboarding_desktop_done_machines, facts.machineCount)
            } else {
                look.text(R.string.onboarding_desktop_done)
            }
        )
        false -> V2OnboardingStep(
            V2OnboardingStepId.DesktopSync,
            title,
            V2OnboardingStatus.Todo,
            look.text(R.string.onboarding_desktop_todo),
            V2OnboardingAction.Recheck,
            look.text(R.string.onboarding_desktop_recheck)
        )
    }
}

private fun wallpaperStep(facts: V2OnboardingFacts, look: TextLookup): V2OnboardingStep {
    val title = look.text(R.string.onboarding_wallpaper_title)
    return when (facts.wallpaper) {
        V2MeWallpaperState.Unavailable -> V2OnboardingStep(
            V2OnboardingStepId.Wallpaper,
            title,
            V2OnboardingStatus.Blocked,
            look.text(R.string.onboarding_wallpaper_unavailable)
        )
        V2MeWallpaperState.Active -> V2OnboardingStep(
            V2OnboardingStepId.Wallpaper,
            title,
            V2OnboardingStatus.Done,
            look.text(R.string.onboarding_wallpaper_done)
        )
        V2MeWallpaperState.Available -> V2OnboardingStep(
            V2OnboardingStepId.Wallpaper,
            title,
            V2OnboardingStatus.Todo,
            look.text(R.string.onboarding_wallpaper_todo),
            V2OnboardingAction.SetWallpaper,
            look.text(R.string.onboarding_wallpaper_action)
        )
    }
}

private fun widgetStep(facts: V2OnboardingFacts, look: TextLookup): V2OnboardingStep {
    val title = look.text(R.string.onboarding_widget_title)
    return when {
        facts.placedWidgets > 0 -> V2OnboardingStep(
            V2OnboardingStepId.Widget,
            title,
            V2OnboardingStatus.Done,
            look.text(R.string.onboarding_widget_done, facts.placedWidgets)
        )
        facts.canPinWidget -> V2OnboardingStep(
            V2OnboardingStepId.Widget,
            title,
            V2OnboardingStatus.Todo,
            look.text(R.string.onboarding_widget_todo),
            V2OnboardingAction.AddWidget,
            look.text(R.string.onboarding_widget_action)
        )
        else -> V2OnboardingStep(
            V2OnboardingStepId.Widget,
            title,
            V2OnboardingStatus.Todo,
            look.text(R.string.onboarding_widget_manual)
        )
    }
}

/** 引导在这台手机上的去留。没有记录表示从没出现过。 */
internal enum class V2OnboardingVisibility { Dismissed, Completed }

/**
 * 只在从没见过引导、且云端一次桌面数据都没有时自动打开，和桌面端「本机账本为空才弹」一致：
 * 已经在用的人不会被打断，想看可以从「我的 › 接入步骤」打开。
 */
internal fun v2ShouldAutoOpenGuide(stored: V2OnboardingVisibility?, desktopData: Boolean?): Boolean =
    stored == null && desktopData == false
