package com.jeidorf.tokenledger.mobile.ui

import com.jeidorf.tokenledger.mobile.LocalSetCnyExchangeRate
import com.jeidorf.tokenledger.mobile.LocalCnyExchangeRate
import com.jeidorf.tokenledger.mobile.toolDisplayName
import com.jeidorf.tokenledger.mobile.DashboardEntity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudSync
import androidx.compose.material.icons.filled.FilterAltOff
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.jeidorf.tokenledger.mobile.AmbientMode
import com.jeidorf.tokenledger.mobile.CalendarHeatmapUiState
import com.jeidorf.tokenledger.mobile.ContributionMode
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.DashboardLayoutMode
import com.jeidorf.tokenledger.mobile.DashboardQuery
import com.jeidorf.tokenledger.mobile.DashboardSection
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.InsightCalendarAxis
import com.jeidorf.tokenledger.mobile.LedgerAppearance
import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalSetDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalToggleCostMask
import com.jeidorf.tokenledger.mobile.PrivacyStore
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.buildInsightCalendarAxis
import com.jeidorf.tokenledger.mobile.dashboardContentBottomPaddingDp
import com.jeidorf.tokenledger.mobile.dashboardLayoutMode
import com.jeidorf.tokenledger.mobile.dashboardQuerySummary
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.share.SharePosterSheet
import com.jeidorf.tokenledger.mobile.ui.dimensions.DimensionsFeed
import com.jeidorf.tokenledger.mobile.ui.dimensions.rememberDimensionsFeed
import com.jeidorf.tokenledger.mobile.ui.dimensions.v2DimensionItems
import com.jeidorf.tokenledger.mobile.ui.rhythm.RhythmFeed
import com.jeidorf.tokenledger.mobile.ui.rhythm.rememberRhythmFeed
import com.jeidorf.tokenledger.mobile.ui.rhythm.v2RhythmItems
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2AdaptivePanes
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2PaneArrangement
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2PaneEyebrow
import com.jeidorf.tokenledger.mobile.ui.adaptive.v2CompanionPane
import com.jeidorf.tokenledger.mobile.ui.adaptive.v2PaneArrangement
import com.jeidorf.tokenledger.mobile.ui.adaptive.v2UsesTwoPane
import com.jeidorf.tokenledger.mobile.ui.adaptive.v2WidePageArrangement
import com.jeidorf.tokenledger.mobile.ui.adaptive.v2UsesWideContentFrame
import com.jeidorf.tokenledger.mobile.ui.routing.LocalRoutingFeedOverride
import com.jeidorf.tokenledger.mobile.ui.routing.RoutingFeed
import com.jeidorf.tokenledger.mobile.ui.routing.rememberRoutingFeed
import com.jeidorf.tokenledger.mobile.ui.routing.v2RoutingItems
import com.jeidorf.tokenledger.mobile.ui.calendar.V2DayReviewSummary
import com.jeidorf.tokenledger.mobile.ui.calendar.V2InsightCalendarCard
import com.jeidorf.tokenledger.mobile.ui.controls.V2CustomRangeDialog
import com.jeidorf.tokenledger.mobile.ui.controls.V2FilterSheet
import com.jeidorf.tokenledger.mobile.ui.controls.V2FilterSheetContent
import com.jeidorf.tokenledger.mobile.ui.controls.V2GlobalRangeControl
import com.jeidorf.tokenledger.mobile.ui.controls.V2InsightStrip
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailListHeader
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailRow
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailSearch
import com.jeidorf.tokenledger.mobile.ui.details.detailListSummary
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2FullState
import com.jeidorf.tokenledger.mobile.ui.foundation.V2LoadingState
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RetainedDataHolder
import com.jeidorf.tokenledger.mobile.ui.foundation.dashboardDataForFrame
import com.jeidorf.tokenledger.mobile.ui.foundation.render
import com.jeidorf.tokenledger.mobile.ui.foundation.v2TopStatus
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Palette
import com.jeidorf.tokenledger.mobile.ui.hero.V2HeroCard
import com.jeidorf.tokenledger.mobile.ui.hero.hasEmptyUsageFilter
import com.jeidorf.tokenledger.mobile.ui.hero.render as renderUsageCaption
import com.jeidorf.tokenledger.mobile.ui.hero.usageStatusCaption
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import com.jeidorf.tokenledger.mobile.ui.navigation.MobileDestination
import com.jeidorf.tokenledger.mobile.ui.navigation.V2NavigationBar
import com.jeidorf.tokenledger.mobile.ui.navigation.V2NavigationRail
import com.jeidorf.tokenledger.mobile.ui.navigation.V2NavigationSelection
import com.jeidorf.tokenledger.mobile.ui.navigation.V2ScrollUnderConnection
import com.jeidorf.tokenledger.mobile.ui.navigation.V2TopBar
import com.jeidorf.tokenledger.mobile.ui.navigation.v2EntityIdentitySlot
import com.jeidorf.tokenledger.mobile.ui.navigation.v2ScrolledUnder
import com.jeidorf.tokenledger.mobile.ui.navigation.v2TopBarSubtitle
import com.jeidorf.tokenledger.mobile.ui.navigation.v2TopBarTitle
import com.jeidorf.tokenledger.mobile.ui.navigation.visibleMobileDestinations
import com.jeidorf.tokenledger.mobile.ui.navigation.dashboardSection
import com.jeidorf.tokenledger.mobile.ui.quota.TODAY_QUOTA_LIMIT
import com.jeidorf.tokenledger.mobile.ui.quota.TODAY_SOURCE_LIMIT
import com.jeidorf.tokenledger.mobile.ui.quota.V2QuotaSummaryCard
import com.jeidorf.tokenledger.mobile.ui.quota.v2QuotaItems
import com.jeidorf.tokenledger.mobile.ui.settings.V2SettingsPage
import com.jeidorf.tokenledger.mobile.ui.me.V2MeActions
import com.jeidorf.tokenledger.mobile.ui.me.V2MePage
import com.jeidorf.tokenledger.mobile.ui.me.v2MeItems
import com.jeidorf.tokenledger.mobile.ui.onboarding.LocalOpenFirstRunGuide
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2EmptyAction
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2EmptyState
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2FirstRunGuide
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2OnboardingStore
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2OnboardingVisibility
import com.jeidorf.tokenledger.mobile.ui.onboarding.v2DesktopData
import com.jeidorf.tokenledger.mobile.ui.onboarding.v2HasDesktopData
import com.jeidorf.tokenledger.mobile.ui.onboarding.v2ShouldAutoOpenGuide
import com.jeidorf.tokenledger.mobile.ui.sources.V2EntityContent
import com.jeidorf.tokenledger.mobile.ui.sources.V2PaginationErrorCard
import com.jeidorf.tokenledger.mobile.ui.split.V2UsageSplitCard
import com.jeidorf.tokenledger.mobile.ui.sources.V2ToolDistributionCard
import com.jeidorf.tokenledger.mobile.ui.trend.V2TrendInsightCard
import kotlinx.coroutines.launch
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.R
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.CalendarNotice
import com.jeidorf.tokenledger.mobile.calendarNoticeRes
import com.jeidorf.tokenledger.mobile.widget.WidgetRefresher

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun LedgerDashboardV2Screen(
    state: DashboardUiState,
    appearance: LedgerAppearance,
    forceLandscape: Boolean,
    tokenDisplayMode: TokenDisplayMode,
    ambientMode: AmbientMode,
    onForceLandscapeChange: (Boolean) -> Unit,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    onAmbientModeChange: (AmbientMode) -> Unit,
    onRangeChange: (RangeKey) -> Unit,
    onMachineChange: (String) -> Unit,
    onToolChange: (String?) -> Unit,
    onModelChange: (String?) -> Unit,
    onSearchChange: (String?) -> Unit = {},
    onClearFilters: () -> Unit,
    onSectionChange: (DashboardSection) -> Unit,
    onContributionModeChange: (ContributionMode) -> Unit,
    onOpenTool: (String) -> Unit,
    onOpenModel: (String) -> Unit,
    onBack: () -> Unit,
    onLoadMore: () -> Unit,
    onAppearanceChange: (LedgerAppearance) -> Unit,
    onOpenLowPowerDisplay: () -> Unit,
    onRefresh: () -> Unit,
    onSignOut: () -> Unit,
    onCustomRangeChange: (String, String) -> Unit = { _, _ -> },
    onOpenDay: (String) -> Boolean = { false },
    onOpenTrendBucket: (String, DashboardSection) -> Boolean = { _, _ -> false },
    onReturnFromDay: () -> Unit = {},
    initialDestination: MobileDestination = MobileDestination.Usage,
    initialInsightPane: InsightPane = InsightPane.Overview,
    initialSettingsVisible: Boolean = false,
    initialMePage: V2MePage = V2MePage.Root,
    initialGuideVisible: Boolean = false
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val palette = remember(appearance) { v2Palette(appearance) }
    var costMasked by remember { mutableStateOf(PrivacyStore.isCostMaskEnabled(context)) }
    DisposableEffect(context) {
        val dispose = PrivacyStore.observeCostMask(context) { costMasked = it }
        onDispose(dispose)
    }
    val entityMode = state.section == DashboardSection.Entity
    var destination by rememberSaveable { mutableStateOf(initialDestination) }
    var insightPane by rememberSaveable { mutableStateOf(initialInsightPane) }
    var showSettings by rememberSaveable { mutableStateOf(initialSettingsVisible) }
    var showSharePoster by rememberSaveable { mutableStateOf(false) }
    var filterSheet by remember { mutableStateOf<V2FilterSheet?>(null) }
    var showCustomRangeDialog by rememberSaveable { mutableStateOf(false) }
    var destinationScrolledUnder by remember { mutableStateOf(false) }
    var entityScrolledUnder by remember { mutableStateOf(false) }
    val pageStateHolder = rememberSaveableStateHolder()
    val dataRetentionKey = (state.entity?.let { "${it.kind}:${it.id}" } ?: "dashboard-root") +
        if (state.dayReviewReturn != null) ":day:${state.query.start}" else ":global"
    val contentStateKey = when {
        showSettings -> "settings"
        entityMode -> "entity:$dataRetentionKey"
        else -> "destinations"
    }
    LaunchedEffect(dataRetentionKey) { entityScrolledUnder = false }
    val retainedHolder = remember(dataRetentionKey) { V2RetainedDataHolder() }
    if (state.visibleData != null) {
        retainedHolder.value = state.visibleData
    } else if (!state.dashboardLoading) {
        retainedHolder.value = null
    }
    val displayedData = dashboardDataForFrame(
        visibleData = state.visibleData,
        retainedData = retainedHolder.value,
        dashboardLoading = state.dashboardLoading
    )
    var dayReviewOriginPane by rememberSaveable { mutableStateOf(InsightPane.Calendar) }
    var dayReviewOpen by rememberSaveable { mutableStateOf(state.dayReviewReturn != null) }
    val returnFromDayReview = {
        dayReviewOpen = false
        onReturnFromDay()
        val selection = V2NavigationSelection(destination, insightPane).openInsight(dayReviewOriginPane)
        destination = selection.destination
        insightPane = selection.insightPane
    }
    val currentDayReturn by rememberUpdatedState(returnFromDayReview)
    val dayBackCallback = remember {
        object : OnBackPressedCallback(false) {
            override fun handleOnBackPressed() {
                isEnabled = false
                currentDayReturn()
            }
        }
    }
    val backDispatcher = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(backDispatcher, lifecycleOwner) {
        backDispatcher?.addCallback(lifecycleOwner, dayBackCallback)
        onDispose { dayBackCallback.remove() }
    }
    SideEffect {
        dayBackCallback.isEnabled = !showSettings && (dayReviewOpen || state.dayReviewReturn != null)
    }
    val openDayReview: (String) -> Unit = { date ->
        val origin = insightPane
        if (onOpenDay(date)) {
            if (!dayReviewOpen) dayReviewOriginPane = origin
            dayReviewOpen = true
            dayBackCallback.isEnabled = true
            val selection = V2NavigationSelection(destination, insightPane).openInsight(InsightPane.Details)
            destination = selection.destination
            insightPane = selection.insightPane
        }
    }

    val openTrendDay: (String, InsightPane) -> Unit = { bucket, target ->
        if (onOpenTrendBucket(bucket, target.dashboardSection())) {
            // 双栏时趋势可能在右栏（日历、请求的伴随栏），返回要回到左栏原来的子页。
            if (!dayReviewOpen) dayReviewOriginPane = insightPane
            dayReviewOpen = true
            dayBackCallback.isEnabled = true
            destination = MobileDestination.Usage
            insightPane = target
        }
    }

    BackHandler(enabled = showSettings || entityMode) {
        when {
            showSettings -> showSettings = false
            else -> onBack()
        }
    }

    fun selectDestination(next: MobileDestination) {
        if (dayReviewOpen || state.dayReviewReturn != null) {
            dayReviewOpen = false
            onReturnFromDay()
            insightPane = dayReviewOriginPane
        }
        destination = next
        showSettings = false
        next.dashboardSection(insightPane)?.let(onSectionChange)
    }

    fun selectInsight(next: InsightPane) {
        if ((dayReviewOpen || state.dayReviewReturn != null) && next != InsightPane.Details) {
            dayReviewOpen = false
            onReturnFromDay()
        }
        val selection = V2NavigationSelection(destination, insightPane).openInsight(next)
        destination = selection.destination
        insightPane = selection.insightPane
        onSectionChange(next.dashboardSection())
    }

    var preferredCurrency by rememberSaveable { mutableStateOf(PrivacyStore.getPreferredCurrency(context)) }
    // 不用 rememberSaveable：汇率以存储为准，进程重建后重新读，不让一份旧的界面状态盖住它。
    var cnyExchangeRate by remember { mutableStateOf(PrivacyStore.getCnyExchangeRate(context)) }

    // 首次启动引导：从没见过、且云端一次桌面数据都没有时自动打开（与桌面端「账本为空才弹」一致）。
    var showGuide by rememberSaveable { mutableStateOf(initialGuideVisible) }
    val inspection = LocalInspectionMode.current
    val desktopData = v2DesktopData(state, displayedData)
    LaunchedEffect(desktopData, inspection) {
        if (!inspection && v2ShouldAutoOpenGuide(V2OnboardingStore.read(context), desktopData)) showGuide = true
    }
    val closeGuide: (Boolean) -> Unit = { completed ->
        V2OnboardingStore.write(
            context,
            if (completed) V2OnboardingVisibility.Completed else V2OnboardingVisibility.Dismissed
        )
        showGuide = false
    }
    // 路由页仅在可见时周期轮询云端快照，平时在已登录状态下做一次轻量初始探测以决定是否展示「路由」入口。
    val routingFeed = rememberRoutingFeed(
        state.session,
        active = !showSettings && !entityMode && destination == MobileDestination.Routing
    )
    val showRouting = LocalRoutingFeedOverride.current != null ||
        destination == MobileDestination.Routing ||
        routingFeed.result?.snapshots?.isNotEmpty() == true
    val visibleDestinations = visibleMobileDestinations(showRouting)

    CompositionLocalProvider(
        LocalCostMaskEnabled provides costMasked,
        LocalToggleCostMask provides {
            costMasked = PrivacyStore.toggleCostMaskEnabled(context)
            scope.launch { WidgetRefresher.redrawQuotaWidgets(context) }
        },
        LocalDashboardCurrency provides preferredCurrency,
        LocalSetDashboardCurrency provides { unit ->
            preferredCurrency = unit
            PrivacyStore.setPreferredCurrency(context, unit)
            // 小组件与快捷开关显示同一币种，改了就重绘，不等下一次数据刷新。
            scope.launch { WidgetRefresher.redrawAll(context) }
        },
        LocalCnyExchangeRate provides cnyExchangeRate,
        LocalSetCnyExchangeRate provides { rate ->
            PrivacyStore.setCnyExchangeRate(context, rate)
            cnyExchangeRate = PrivacyStore.getCnyExchangeRate(context)
            scope.launch { WidgetRefresher.redrawAll(context) }
        },
        LocalOpenFirstRunGuide provides { showGuide = true }
    ) {
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .background(palette.background)
        ) {
            val fontScale = LocalDensity.current.fontScale
            val windowWidthDp = maxWidth.value.toInt()
            val layoutMode = dashboardLayoutMode(windowWidthDp, fontScale)
            val wide = maxWidth >= 600.dp && layoutMode == DashboardLayoutMode.Standard
            // 平板横屏、手机横屏、折叠屏展开横放：Expanded 宽度再拆成双栏。
            val twoPane = wide && v2UsesTwoPane(windowWidthDp, fontScale)
            // 独立页面用实际窗口宽度决定限宽与分栏；导航侧轨仍只看上面的 wide。
            val widePageArrangement = v2WidePageArrangement(windowWidthDp, fontScale)
            val contentBottomPadding = dashboardContentBottomPaddingDp(windowWidthDp, fontScale).dp
            val navWidth = if (wide && !showSettings && !entityMode) 76.dp else 0.dp
            Scaffold(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(start = navWidth),
                containerColor = palette.background,
                bottomBar = {
                    if (!wide && !showSettings && !entityMode) {
                        V2NavigationBar(
                            palette = palette,
                            selected = destination,
                            onSelect = ::selectDestination,
                            destinations = visibleDestinations
                        )
                    }
                }
            ) { padding ->
                // §4.1 顶栏 scroll-under：目的地与专属看板按当前主列表报告；设置页在外层累计滚动量。
                val pageScrollKey = when {
                    showSettings -> "settings"
                    else -> "destinations"
                }
                val pageScrollOffset = rememberSaveable(pageScrollKey) { mutableFloatStateOf(0f) }
                val pageScroll = remember(pageScrollOffset) { V2ScrollUnderConnection(pageScrollOffset) }
                val pageScrolledUnder by remember(pageScroll) { derivedStateOf { pageScroll.scrolledUnder } }
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                        .then(if (showSettings) Modifier.nestedScroll(pageScroll) else Modifier)
                ) {
                    // 专属看板标题/面包屑：优先用看板自带的 EntityDescriptor（有 label），
                    // 数据还没到时退回查询里的 DashboardEntity（只有 kind/id，没有 label）。
                    val entityDescriptor = displayedData?.entityDashboard?.entity
                    val entityKind = entityDescriptor?.kind ?: state.entity?.kind
                    val entityName = entityDescriptor?.label ?: state.entity?.id
                    val entityLabel = when {
                        entityName == null -> stringResource(R.string.entity_drill_down)
                        entityKind == DashboardEntity.TOOL -> toolDisplayName(entityName, LocalContext.current.resources)
                        else -> entityName
                    }
                    val querySummary = dashboardQuerySummary(state.query, ResourceTextLookup(LocalContext.current.resources))
                    // 用量汇总的旧帧不能被误认为路由或额度的刷新状态。
                    val showUsageStatus = !showSettings && (entityMode || destination == MobileDestination.Usage)
                    val usageStatus = if (showUsageStatus) {
                        v2TopStatus(state, displayedData)?.render(LocalContext.current.resources)
                    } else {
                        null
                    }
                    val statusResources = LocalContext.current.resources
                    V2TopBar(
                        palette = palette,
                        title = v2TopBarTitle(
                            showSettings,
                            entityMode,
                            destination,
                            entityLabel,
                            ResourceTextLookup(LocalContext.current.resources)
                        ),
                        subtitle = v2TopBarSubtitle(
                            showSettings, entityMode, destination, entityKind, entityLabel, querySummary
                        ),
                        compact = layoutMode == DashboardLayoutMode.Compact,
                        loading = state.dashboardLoading,
                        statusText = if (state.dashboardLoading && displayedData != null && usageStatus != null) {
                            statusResources.getString(R.string.top_status_still_previous, usageStatus)
                        } else {
                            usageStatus
                        },
                        statusCaption = usageStatusCaption(
                            state,
                            displayedData,
                            usageStatus,
                            layoutMode == DashboardLayoutMode.Compact
                        )?.renderUsageCaption(statusResources),
                        showRefreshProgress = showUsageStatus && state.dashboardLoading && displayedData != null,
                        showBack = showSettings || entityMode,
                        onBack = { if (showSettings) showSettings = false else onBack() },
                        onRefresh = onRefresh,
                        onSettings = { showSettings = true },
                        // 额度页只有刷新与设置（design §4.1「额度页只有刷新与设置」），不像其余
                        // 目的地那样带分享；旧版这里没按 destination 分支，额度页其实也在分享，
                        // 顺手把这处也修了。
                        // 「我的」是设置与展示入口，没有可分享的统计画面（重构 R5）。
                        // 新账户还没有任何桌面数据时没有可分享的内容。
                        onShare = displayedData
                            ?.takeIf { destination == MobileDestination.Usage && desktopData != false }
                            ?.let { { showSharePoster = true } },
                        filtersActive = state.hasActiveFilters,
                        onOpenFilters = { filterSheet = V2FilterSheet.All },
                        identityColor = if (entityMode) {
                            palette.tokens.chartSlot(v2EntityIdentitySlot(entityKind, entityName ?: entityLabel))
                        } else {
                            null
                        },
                        scrolledUnder = when {
                            showSettings -> pageScrolledUnder
                            entityMode -> entityScrolledUnder
                            else -> destinationScrolledUnder
                        }
                    )
                    // 页面退出组合时保存列表状态，按实体隔离下钻前后的阅读位置。
                    pageStateHolder.SaveableStateProvider(contentStateKey) {
                        when {
                            showSettings -> V2SettingsPage(
                                palette = palette,
                                state = state,
                                appearance = appearance,
                                forceLandscape = forceLandscape,
                                arrangement = widePageArrangement,
                                onAppearanceChange = onAppearanceChange,
                                onForceLandscapeChange = onForceLandscapeChange,
                                onOpenLowPowerDisplay = onOpenLowPowerDisplay,
                                onSignOut = onSignOut
                            )
                            entityMode -> V2EntityContent(
                                palette = palette,
                                state = state,
                                displayedStats = displayedData,
                                arrangement = widePageArrangement,
                                tokenDisplayMode = tokenDisplayMode,
                                onTokenDisplayModeChange = onTokenDisplayModeChange,
                                onFilter = { filterSheet = V2FilterSheet.All },
                                onOpenModel = onOpenModel,
                                onLoadMore = onLoadMore,
                                onRefresh = onRefresh,
                                onSearchChange = onSearchChange,
                                onScrolledUnderChange = { entityScrolledUnder = it }
                            )
                            else -> V2DestinationContent(
                                palette = palette,
                                destination = destination,
                                insightPane = insightPane,
                                appearance = appearance,
                                ambientMode = ambientMode,
                                tokenDisplayMode = tokenDisplayMode,
                                state = state,
                                displayedStats = displayedData,
                                routingFeed = routingFeed,
                                wide = wide,
                                windowWidthDp = windowWidthDp,
                                twoPane = twoPane,
                                contentBottomPadding = contentBottomPadding,
                                onRangeChange = onRangeChange,
                                onFilter = { filterSheet = V2FilterSheet.All },
                                onOpenInsights = ::selectInsight,
                                onInsightPaneChange = ::selectInsight,
                                onOpenQuota = { selectDestination(MobileDestination.Quota) },
                                onAmbientModeChange = onAmbientModeChange,
                                onTokenDisplayModeChange = onTokenDisplayModeChange,
                                onOpenLowPowerDisplay = onOpenLowPowerDisplay,
                                onOpenTool = onOpenTool,
                                onToolFilterChange = onToolChange,
                                onOpenModel = onOpenModel,
                                onSearchChange = onSearchChange,
                                onLoadMore = onLoadMore,
                                onRefresh = onRefresh,
                                onClearFilters = onClearFilters,
                                onRequestCustomRange = { showCustomRangeDialog = true },
                                onOpenDay = openDayReview,
                                onReturnFromDay = returnFromDayReview,
                                onOpenTrendDay = openTrendDay,
                                onScrolledUnderChange = { destinationScrolledUnder = it },
                                initialMePage = initialMePage,
                                meActions = V2MeActions(
                                    forceLandscape = forceLandscape,
                                    onAppearanceChange = onAppearanceChange,
                                    onForceLandscapeChange = onForceLandscapeChange,
                                    onSignOut = onSignOut
                                )
                            )
                        }
                    }
                }
            }
            if (wide && !showSettings && !entityMode) {
                V2NavigationRail(
                    palette = palette,
                    selected = destination,
                    onSelect = ::selectDestination,
                    modifier = Modifier.align(Alignment.CenterStart),
                    destinations = visibleDestinations
                )
            }
            if (showGuide) {
                // 后注册的返回回调先拿到返回键：引导盖在看板上时，返回只关引导。
                BackHandler { closeGuide(false) }
                V2FirstRunGuide(
                    palette = palette,
                    state = state,
                    stats = displayedData,
                    onRefresh = onRefresh,
                    onClose = closeGuide
                )
            }
        }

        if (filterSheet != null) {
            ModalBottomSheet(
                onDismissRequest = { filterSheet = null },
                containerColor = palette.raised,
                contentColor = palette.text
            ) {
                V2FilterSheetContent(
                    palette = palette,
                    state = state,
                    displayedStats = displayedData,
                    onMachineChange = onMachineChange,
                    onToolChange = onToolChange,
                    onModelChange = onModelChange,
                    onClearFilters = onClearFilters,
                    onDone = { filterSheet = null }
                )
            }
        }
        if (showSharePoster) {
            SharePosterSheet(
                // 切换查询后可能仍显示旧筛选的结果，不能作为新报表的分享数据。
                stats = state.visibleData.takeUnless { state.dashboardLoading },
                range = state.query.range,
                appearance = appearance,
                onRangeChange = onRangeChange,
                onDismiss = { showSharePoster = false }
            )
        }
        if (showCustomRangeDialog) {
            V2CustomRangeDialog(
                palette = palette,
                query = state.query,
                onDismiss = { showCustomRangeDialog = false },
                onApply = { start, end ->
                    showCustomRangeDialog = false
                    onCustomRangeChange(start, end)
                }
            )
        }
    }
}

@Composable
internal fun V2DestinationContent(
    palette: MobileV2Palette,
    destination: MobileDestination,
    insightPane: InsightPane,
    appearance: LedgerAppearance,
    ambientMode: AmbientMode,
    tokenDisplayMode: TokenDisplayMode,
    state: DashboardUiState,
    displayedStats: StatsData?,
    routingFeed: RoutingFeed,
    wide: Boolean,
    windowWidthDp: Int,
    twoPane: Boolean = false,
    contentBottomPadding: Dp,
    onRangeChange: (RangeKey) -> Unit,
    onFilter: () -> Unit,
    onOpenInsights: (InsightPane) -> Unit,
    onInsightPaneChange: (InsightPane) -> Unit,
    onOpenQuota: () -> Unit,
    onAmbientModeChange: (AmbientMode) -> Unit,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    onOpenLowPowerDisplay: () -> Unit,
    onOpenTool: (String) -> Unit,
    onToolFilterChange: (String?) -> Unit,
    onOpenModel: (String) -> Unit,
    onSearchChange: (String?) -> Unit,
    onLoadMore: () -> Unit,
    onRefresh: () -> Unit,
    onClearFilters: () -> Unit,
    onRequestCustomRange: () -> Unit,
    onOpenDay: (String) -> Unit,
    onReturnFromDay: () -> Unit,
    onOpenTrendDay: (String, InsightPane) -> Unit,
    onScrolledUnderChange: (Boolean) -> Unit = {},
    initialMePage: V2MePage = V2MePage.Root,
    meActions: V2MeActions = V2MeActions()
) {
    var trendMetric by rememberSaveable { mutableStateOf(ReportMetricMode.Tokens) }
    val trendCurrency = LocalDashboardCurrency.current
    val setTrendCurrency = LocalSetDashboardCurrency.current
    val calendarAxis = remember(state.calendarHeatmap) { buildInsightCalendarAxis(state.calendarHeatmap) }
    val calendarGlobalQuery = state.dayReviewReturn?.query ?: state.query
    var calendarOpenedDate by rememberSaveable(calendarGlobalQuery) { mutableStateOf<String?>(null) }
    var calendarFocusPending by rememberSaveable(calendarGlobalQuery) { mutableStateOf(false) }
    val calendarFocusDate = calendarOpenedDate.takeIf { calendarFocusPending && state.dayReviewReturn == null }
    val openCalendarDay: (String) -> Unit = { date ->
        calendarOpenedDate = date
        calendarFocusPending = true
        onOpenDay(date)
    }
    val overviewListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_overview") { LazyListState() }
    val quotaListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_quota") { LazyListState() }
    val widgetListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_widget") { LazyListState() }
    val routingListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_routing") { LazyListState() }
    // 「会话」子页只在可见时按当前查询读云端活动节律（activity-rhythm-cloud-v1）。
    val rhythmFeed = rememberRhythmFeed(
        state.session,
        state.query,
        active = destination == MobileDestination.Usage && insightPane == InsightPane.Sessions,
        // 看板每次重新取数（顶部刷新、下拉刷新、跨日）都会换 generatedAt，节律跟着重读。
        refreshKey = state.visibleData?.meta?.generatedAt
    )
    // 会话排行与 Context 构成来自桌面开启后上传的用量维度，和节律共用页面可见性与刷新代次。
    val dimensionsFeed = rememberDimensionsFeed(
        state.session,
        state.query,
        active = destination == MobileDestination.Usage && insightPane == InsightPane.Sessions,
        refreshKey = state.visibleData?.meta?.generatedAt
    )
    val meStandbyListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_me_standby") { LazyListState() }
    var mePage by rememberSaveable { mutableStateOf(initialMePage) }
    // 双栏时待机屏常驻右栏，返回键不用先退子页。
    BackHandler(enabled = destination == MobileDestination.Me && mePage != V2MePage.Root && !twoPane) { mePage = V2MePage.Root }

    val trendListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_insight_trend") { LazyListState() }
    val sourcesListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_insight_sources") { LazyListState() }
    val calendarListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_insight_calendar") { LazyListState() }
    val detailsListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_insight_details") { LazyListState() }
    val sessionsListState = rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_insight_sessions") { LazyListState() }

    // 双栏右栏（伴随子页）的滚动位置也提到 AnimatedContent 外面：切页、开当天复盘再回来时不回到顶部。
    val companionListStates = InsightPane.entries.associateWith { pane ->
        rememberSaveable(saver = LazyListState.Saver, key = "v2_scroll_companion_${pane.name}") { LazyListState() }
    }
    fun companionListStateFor(pane: InsightPane): LazyListState = companionListStates.getValue(pane)

    fun listStateFor(dest: MobileDestination, pane: InsightPane): LazyListState = when (dest) {
        MobileDestination.Usage -> when (pane) {
            InsightPane.Overview -> overviewListState
            InsightPane.Trend -> trendListState
            InsightPane.Sources -> sourcesListState
            InsightPane.Calendar -> calendarListState
            InsightPane.Details -> detailsListState
            InsightPane.Sessions -> sessionsListState
        }
        MobileDestination.Routing -> routingListState
        MobileDestination.Quota -> quotaListState
        // 双栏时左栏固定是「我的」根页，待机屏的列表状态归右栏。
        MobileDestination.Me -> if (mePage == V2MePage.Root || twoPane) widgetListState else meStandbyListState
    }
    val revealMotion = ledgerMotionEnabled(palette.isEInk)
    val revealDensity = LocalDensity.current

    // §4.1 顶栏 scroll-under：当前页（目的地 × 洞察页签）的列表是否已离开顶部，只在翻转时报告；
    // 没有数据、显示的是状态壳时列表不在屏上，一律算在顶部。
    val activeListState = listStateFor(destination, insightPane)
    // 路由页与「我的」不依赖用量统计：统计还没到或读取失败时它们照常显示自己的内容。
    val routingIndependent = destination == MobileDestination.Routing || destination == MobileDestination.Me
    val listShown = displayedStats != null || routingIndependent
    val reportScrolledUnder by rememberUpdatedState(onScrolledUnderChange)
    LaunchedEffect(activeListState, listShown) {
        snapshotFlow { listShown && activeListState.v2ScrolledUnder() }.collect { reportScrolledUnder(it) }
    }

    val stats = displayedStats
    when {
        stats == null && !routingIndependent && state.dashboardLoading -> V2DestinationStateShell(
            palette, destination, insightPane, state.query, state.dayReviewReturn != null,
            onRangeChange, onRequestCustomRange, onInsightPaneChange, onReturnFromDay
        ) { V2LoadingState(palette = palette, showingCachedData = state.showingCachedData) }
        stats == null && !routingIndependent && state.error != null -> V2DestinationStateShell(
            palette, destination, insightPane, state.query, state.dayReviewReturn != null,
            onRangeChange, onRequestCustomRange, onInsightPaneChange, onReturnFromDay
        ) {
            V2FullState(
                palette,
                stringResource(R.string.dashboard_unavailable),
                state.userVisibleError(LocalContext.current.resources).orEmpty(),
                stringResource(R.string.common_retry),
                onRefresh
            )
        }
        stats == null && !routingIndependent -> V2DestinationStateShell(
            palette, destination, insightPane, state.query, state.dayReviewReturn != null,
            onRangeChange, onRequestCustomRange, onInsightPaneChange, onReturnFromDay
        ) {
            if (state.hasActiveFilters) {
                V2FullState(
                    palette,
                    stringResource(R.string.dashboard_no_match_title),
                    stringResource(R.string.dashboard_no_match_body),
                    stringResource(R.string.dashboard_clear_filters),
                    onClearFilters
                )
            } else {
                Box(Modifier.fillMaxSize().padding(14.dp)) {
                    V2NoDesktopDataState(palette, destination == MobileDestination.Quota, onRefresh, state.dashboardLoading)
                }
            }
        }
        else -> AnimatedContent(
            targetState = destination to insightPane,
            modifier = Modifier.fillMaxSize(),
            transitionSpec = {
                // design §5「只在挂载时揭示一次」+「EMPHASIZED（enter）420ms，位移 10dp…
                // 切一级页、切复盘页签：新页淡入并上移 10dp，旧页 90ms 淡出」：目的地或洞察页签
                // 任一变化都换一把新的 targetState、这棵 LazyColumn 真的重新「挂载」；仅数据刷新时
                // destination/insightPane 不变，AnimatedContent 不重触发，原地更新数据、不播放揭示。
                val enter = fadeIn(
                    ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, revealMotion, easing = LedgerEasing.EaseOutExpo)
                ) + slideInVertically(
                    ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, revealMotion, easing = LedgerEasing.EaseOutExpo)
                ) { with(revealDensity) { LedgerMotion.ENTER_OFFSET.roundToPx() } }
                val exit = fadeOut(ledgerTween(LedgerMotion.EXIT_MILLIS, revealMotion))
                enter togetherWith exit
            },
            label = "destinationReveal"
        ) { (targetDestination, targetPane) ->
            val arrangement = v2PaneArrangement(
                wide = v2UsesWideContentFrame(windowWidthDp, wide),
                twoPane = twoPane,
                destination = targetDestination,
                insightPane = targetPane
            )
            val split = arrangement == V2PaneArrangement.Split
            val spread = arrangement == V2PaneArrangement.Spread
            val companionPane = if (split && targetDestination == MobileDestination.Usage) targetPane.v2CompanionPane() else null
            // 右栏（伴随栏）：用量子页配一个相关子页，「我的」配待机屏子页；没有统计时用量不拆栏。
            val secondary: (@Composable (Modifier) -> Unit)? = when {
                !split -> null
                targetDestination == MobileDestination.Me -> @Composable { paneModifier: Modifier ->
                    LazyColumn(
                        modifier = paneModifier,
                        state = meStandbyListState,
                        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = contentBottomPadding),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        v2MeItems(
                            palette, V2MePage.Standby, { mePage = it }, state, stats, appearance, ambientMode,
                            tokenDisplayMode, meActions, onAmbientModeChange, onTokenDisplayModeChange,
                            onOpenLowPowerDisplay, onRefresh, embedded = true
                        )
                    }
                }
                companionPane != null && stats != null -> @Composable { paneModifier: Modifier ->
                    LazyColumn(
                        modifier = paneModifier,
                        state = companionListStateFor(companionPane),
                        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = contentBottomPadding),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        item(key = "companion-eyebrow", contentType = "eyebrow") {
                            V2PaneEyebrow(palette, stringResource(companionPane.labelRes))
                        }
                        v2InsightsItems(
                            palette,
                            state,
                            stats,
                            companionPane,
                            true,
                            tokenDisplayMode,
                            onInsightPaneChange,
                            onTokenDisplayModeChange,
                            onOpenTool,
                            onOpenModel,
                            onToolFilterChange,
                            onSearchChange,
                            onLoadMore,
                            openCalendarDay,
                            onReturnFromDay,
                            calendarOpenedDate,
                            trendMetric, trendCurrency,
                            { trendMetric = it }, setTrendCurrency, onOpenTrendDay, calendarAxis,
                            onRefresh,
                            showTabs = false,
                            calendarFocusDate = calendarFocusDate,
                            onCalendarFocusRestored = { calendarFocusPending = false }
                        )
                    }
                }
                else -> null
            }
            V2AdaptivePanes(
                arrangement = arrangement,
                secondary = secondary,
                primary = { paneModifier ->
                    LazyColumn(
                        modifier = paneModifier,
                        state = listStateFor(targetDestination, targetPane),
                        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = contentBottomPadding),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        val meItems: () -> Unit = {
                            v2MeItems(
                                palette, if (secondary != null) V2MePage.Root else mePage, { mePage = it }, state, stats,
                                appearance, ambientMode, tokenDisplayMode, meActions, onAmbientModeChange,
                                onTokenDisplayModeChange, onOpenLowPowerDisplay, onRefresh
                            )
                        }
                        if (stats == null) {
                            // 只有路由页与「我的」会在没有统计时走到这里；切页过渡里旧页也可能短暂落在这一支。
                            when (targetDestination) {
                                MobileDestination.Routing -> v2RoutingItems(palette, routingFeed, spread)
                                MobileDestination.Me -> meItems()
                                else -> Unit
                            }
                            return@LazyColumn
                        }
                        when (targetDestination) {
                            MobileDestination.Usage -> if (targetPane == InsightPane.Overview) v2OverviewItems(
                                palette,
                                state,
                                stats,
                                tokenDisplayMode,
                                onRangeChange,
                                onTokenDisplayModeChange,
                                onFilter,
                                onOpenInsights,
                                onOpenQuota,
                                onOpenTool,
                                onRequestCustomRange,
                                onSearchChange,
                                onClearFilters,
                                onRefresh,
                                // 双栏时右栏就是完整的来源，左栏不再重复「主要来源」前几名。
                                showSources = companionPane != InsightPane.Sources
                            ) else v2InsightsItems(
                                palette,
                                state,
                                stats,
                                targetPane,
                                wide,
                                tokenDisplayMode,
                                onInsightPaneChange,
                                onTokenDisplayModeChange,
                                onOpenTool,
                                onOpenModel,
                                onToolFilterChange,
                                onSearchChange,
                                onLoadMore,
                                openCalendarDay,
                                onReturnFromDay,
                                calendarOpenedDate,
                                trendMetric, trendCurrency,
                                { trendMetric = it }, setTrendCurrency, onOpenTrendDay, calendarAxis,
                                onRefresh,
                                rhythmFeed = rhythmFeed,
                                dimensionsFeed = dimensionsFeed,
                                calendarFocusDate = calendarFocusDate,
                                onCalendarFocusRestored = { calendarFocusPending = false }
                            )
                            MobileDestination.Routing -> v2RoutingItems(palette, routingFeed, spread)
                            MobileDestination.Quota -> v2QuotaItems(
                                palette = palette,
                                quota = state.quota,
                                onRefresh = onRefresh,
                                dashboardLoading = state.dashboardLoading,
                                columns = if (spread) 2 else 1
                            )
                            MobileDestination.Me -> meItems()
                        }
                    }
                }
            )
        }
    }
}

@Composable
internal fun V2DestinationStateShell(
    palette: MobileV2Palette,
    destination: MobileDestination,
    insightPane: InsightPane,
    query: DashboardQuery,
    dayReviewActive: Boolean,
    onRangeChange: (RangeKey) -> Unit,
    onRequestCustomRange: () -> Unit,
    onInsightPaneChange: (InsightPane) -> Unit,
    onReturnFromDay: () -> Unit,
    content: @Composable () -> Unit
) {
    Column(Modifier.fillMaxSize()) {
        when (destination) {
            MobileDestination.Usage -> Box(Modifier.fillMaxWidth().padding(horizontal = 14.dp)) {
                Column {
                    V2InsightStrip(palette, insightPane, onInsightPaneChange)
                    if (insightPane == InsightPane.Overview) {
                        V2GlobalRangeControl(palette, query, onRangeChange, onRequestCustomRange)
                    }
                    if (dayReviewActive) {
                        TextButton(
                            onClick = onReturnFromDay,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        ) { Text(stringResource(R.string.dashboard_back_to_overview)) }
                    }
                }
            }
            MobileDestination.Routing, MobileDestination.Quota, MobileDestination.Me -> Unit
        }
        // 错误说明和接入步骤可能超过小屏剩余高度，不能把重试和清除按钮裁掉。
        Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
            Box(
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                contentAlignment = Alignment.Center
            ) { content() }
        }
    }
}

internal fun LazyListScope.v2OverviewItems(
    palette: MobileV2Palette,
    state: DashboardUiState,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode,
    onRangeChange: (RangeKey) -> Unit,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    onFilter: () -> Unit,
    onOpenInsights: (InsightPane) -> Unit,
    onOpenQuota: () -> Unit,
    onOpenTool: (String) -> Unit,
    onRequestCustomRange: () -> Unit,
    onSearchChange: (String?) -> Unit = {},
    onClearFilters: () -> Unit = {},
    onRefresh: () -> Unit = {},
    showSources: Boolean = true
) {
    item(key = "overview-tabs", contentType = "controls") {
        V2InsightStrip(palette, InsightPane.Overview, onOpenInsights)
    }
    item(key = "overview-range", contentType = "controls") {
        V2GlobalRangeControl(palette, state.query, onRangeChange, onRequestCustomRange)
    }
    // 新账户：云端还没有任何桌面数据，全零的英雄卡说明不了什么，换成接入说明。
    if (v2HasDesktopData(stats, state.hasActiveFilters) == false) {
        item(key = "overview-no-desktop", contentType = "status") {
            V2NoDesktopDataState(palette, quota = false, onRefresh = onRefresh, refreshing = state.dashboardLoading)
        }
        return
    }

    val emptyFilter = hasEmptyUsageFilter(state, stats)
    if (emptyFilter) {
        item(key = "overview-empty-filter", contentType = "empty") {
            val hasSearch = !state.query.search.isNullOrBlank()
            val facets = state.query.machines.isNotEmpty() || state.query.tools.isNotEmpty() ||
                state.query.models.isNotEmpty()
            V2EmptyState(
                palette = palette,
                icon = Icons.Default.FilterAltOff,
                title = stringResource(R.string.dashboard_no_match_title),
                body = stringResource(
                    when {
                        hasSearch && facets -> R.string.dashboard_empty_filter_search_and_facets
                        hasSearch -> R.string.dashboard_empty_filter_search
                        else -> R.string.dashboard_empty_filter_facets
                    }
                ),
                primary = if (hasSearch) {
                    V2EmptyAction(stringResource(R.string.dashboard_remove_search)) { onSearchChange(null) }
                } else {
                    V2EmptyAction(stringResource(R.string.dashboard_adjust_filters), onClick = onFilter)
                },
                secondary = if (facets) {
                    V2EmptyAction(stringResource(R.string.dashboard_clear_all_filters), onClick = onClearFilters)
                } else {
                    null
                }
            )
        }
    } else item(key = "overview-hero", contentType = "hero") {
        V2HeroCard(palette, stats, tokenDisplayMode, onTokenDisplayModeChange, onOpenInsights)
    }
    if (showSources && !emptyFilter) item(key = "overview-tools", contentType = "chart") {
        V2ToolDistributionCard(
            palette = palette,
            stats = stats,
            tokenDisplayMode = tokenDisplayMode,
            onOpenTool = onOpenTool,
            onOpenRemainder = { onOpenInsights(InsightPane.Sources) },
            limit = TODAY_SOURCE_LIMIT,
            title = stringResource(R.string.dashboard_top_source)
        )
    }
    // 重构 R2：额度有了自己的一级分区，概览只在来源之后留一张摘要卡作入口，主区与参考设计同序。
    item(key = "overview-quota", contentType = "quota") {
        V2QuotaSummaryCard(palette, state.quota, onOpenQuota, limit = TODAY_QUOTA_LIMIT)
    }
}

internal fun LazyListScope.v2InsightsItems(
    palette: MobileV2Palette,
    state: DashboardUiState,
    stats: StatsData,
    pane: InsightPane,
    wide: Boolean,
    tokenDisplayMode: TokenDisplayMode,
    onPaneChange: (InsightPane) -> Unit,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    onOpenTool: (String) -> Unit,
    onOpenModel: (String) -> Unit,
    onToolFilterChange: (String?) -> Unit,
    onSearchChange: (String?) -> Unit,
    onLoadMore: () -> Unit,
    onOpenDay: (String) -> Unit,
    onReturnFromDay: () -> Unit,
    calendarOpenedDate: String?,
    trendMetric: ReportMetricMode,
    trendCurrency: CurrencyUnit,
    onTrendMetricChange: (ReportMetricMode) -> Unit,
    onTrendCurrencyChange: (CurrencyUnit) -> Unit,
    onOpenTrendDay: (String, InsightPane) -> Unit,
    calendarAxis: InsightCalendarAxis,
    onRefresh: () -> Unit = {},
    rhythmFeed: RhythmFeed = RhythmFeed(signedIn = false),
    dimensionsFeed: DimensionsFeed = DimensionsFeed(signedIn = false),
    showTabs: Boolean = true,
    calendarFocusDate: String? = null,
    onCalendarFocusRestored: () -> Unit = {}
) {
    if (showTabs) item(key = "insights-tabs", contentType = "controls") { V2InsightStrip(palette, pane, onPaneChange) }
    if (pane != InsightPane.Overview && v2HasDesktopData(stats, state.hasActiveFilters) == false) {
        item(key = "insights-no-desktop", contentType = "status") {
            V2NoDesktopDataState(palette, quota = false, onRefresh = onRefresh, refreshing = state.dashboardLoading)
        }
        return
    }
    when (pane) {
        // 概览由 v2OverviewItems 渲染，调用方不会以概览进入这里。
        InsightPane.Overview -> Unit
        InsightPane.Sessions -> {
            v2RhythmItems(palette, rhythmFeed)
            v2DimensionItems(palette, dimensionsFeed)
        }
        InsightPane.Trend -> {
            item(key = "insights-trend", contentType = "chart") {
                V2TrendInsightCard(
                    palette, stats, tokenDisplayMode, onTokenDisplayModeChange,
                    trendMetric, trendCurrency, onTrendMetricChange, onTrendCurrencyChange,
                    !state.dashboardLoading, includeDetails = true, onOpenBucket = onOpenTrendDay
                )
            }
        }
        InsightPane.Sources -> {
            if (state.dayReviewReturn != null) item(key = "source-day-return", contentType = "context") {
                TextButton(onClick = onReturnFromDay) { Text(stringResource(R.string.dashboard_back_to_overview)) }
            }
            item(key = "insights-sources", contentType = "sources") {
                V2UsageSplitCard(
                    palette, stats, tokenDisplayMode,
                    machineFiltered = state.query.machines.isNotEmpty(),
                    onOpenTool = onOpenTool,
                    onOpenModel = onOpenModel
                )
            }
        }
        InsightPane.Calendar -> {
            item(key = "insights-calendar-chart", contentType = "chart") {
                V2InsightCalendarCard(
                    palette, stats, onOpenDay, state.query, calendarOpenedDate,
                    globalAxis = calendarAxis,
                    calendarNotice = (state.calendarHeatmap as? CalendarHeatmapUiState.Available)?.let {
                        it.warning?.let { notice ->
                            calendarNoticeRes(notice)?.let { res -> stringResource(res) }
                                ?: (notice as? CalendarNotice.Remote)?.message
                        } ?: if (it.showingCachedData) stringResource(R.string.dashboard_cached_calendar) else null
                    },
                    restoreFocusDate = calendarFocusDate,
                    onFocusRestored = onCalendarFocusRestored,
                    calendarState = state.calendarHeatmap
                )
            }
        }
        InsightPane.Details -> {
            if (state.dayReviewReturn != null && state.query.range == RangeKey.Custom && state.query.start == state.query.end) {
                item(key = "insights-day-summary", contentType = "context") {
                    V2DayReviewSummary(palette, state.query.start.orEmpty(), stats, onReturnFromDay)
                }
                item(key = "insights-day-trend", contentType = "chart") {
                    V2TrendInsightCard(
                        palette, stats, tokenDisplayMode, onTokenDisplayModeChange,
                        trendMetric, trendCurrency, onTrendMetricChange, onTrendCurrencyChange,
                        !state.dashboardLoading
                    )
                }
            }
            item(key = "insights-detail-search", contentType = "controls") {
                V2DetailSearch(palette, state.query.search, stats.detailsPage?.granularity ?: "hour", onSearchChange)
            }
            val details = stats.detailsPage?.items ?: stats.history
            val listSummary = detailListSummary(stats.detailsPage, tokenDisplayMode)
            if (details.isNotEmpty() && listSummary != null) {
                item(key = "insights-detail-summary", contentType = "context") {
                    V2DetailListHeader(palette, listSummary)
                }
            }
            if (details.isEmpty()) {
                item(key = "insights-detail-empty", contentType = "status") {
                    val narrowed = !state.query.search.isNullOrBlank() ||
                        state.query.machines.isNotEmpty() ||
                        state.query.tools.isNotEmpty() ||
                        state.query.models.isNotEmpty()
                    V2Card(palette) {
                        Text(
                            if (narrowed) stringResource(R.string.dashboard_no_details) else stringResource(R.string.dashboard_no_details_range),
                            color = palette.text, fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            if (narrowed) stringResource(R.string.dashboard_no_details_hint) else stringResource(R.string.dashboard_no_details_hint_range),
                            color = palette.muted, fontSize = LedgerFont.label
                        )
                    }
                }
            } else {
                items(details, key = { "${it.timestamp}|${it.id}" }, contentType = { "detail" }) { detail ->
                    V2DetailRow(
                        palette,
                        detail,
                        tokenDisplayMode,
                        granularity = stats.detailsPage?.granularity ?: "hour",
                        onFilterSession = { onSearchChange(it) }
                    )
                }
                if (stats.detailsPage?.hasMore == true && state.paginationError == null) {
                    item(key = "insights-detail-more", contentType = "action") {
                        OutlinedButton(
                            onClick = onLoadMore,
                            enabled = !state.loadingMore && !state.dashboardLoading,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                            border = BorderStroke(1.dp, palette.divider)
                        ) {
                            Text(
                                if (state.loadingMore) {
                                    stringResource(R.string.common_loading)
                                } else {
                                    stringResource(R.string.dashboard_load_more)
                                },
                                color = palette.text
                            )
                        }
                    }
                }
                state.paginationError?.let { error ->
                    item(key = "insights-detail-error", contentType = "status") {
                        V2PaginationErrorCard(
                            palette = palette,
                            error = error,
                            loading = state.loadingMore,
                            onRetry = onLoadMore
                        )
                    }
                }
            }
        }
    }
}

/**
 * 云端还没有任何桌面数据时用量各页（与额度页的整页兜底）显示的卡：说清手机的数据从哪来、
 * 去桌面哪里打开，再给「查看接入步骤」与「刷新」。
 */
@Composable
internal fun V2NoDesktopDataState(
    palette: MobileV2Palette,
    quota: Boolean,
    onRefresh: () -> Unit,
    refreshing: Boolean
) {
    V2EmptyState(
        palette = palette,
        icon = Icons.Default.CloudSync,
        title = stringResource(R.string.dashboard_empty_title),
        body = if (quota) {
            stringResource(R.string.dashboard_empty_quota_body)
        } else {
            stringResource(R.string.dashboard_empty_usage_body)
        },
        secondary = V2EmptyAction(
            if (refreshing) stringResource(R.string.common_refreshing) else stringResource(R.string.me_refresh),
            enabled = !refreshing,
            onClick = onRefresh
        )
    )
}
