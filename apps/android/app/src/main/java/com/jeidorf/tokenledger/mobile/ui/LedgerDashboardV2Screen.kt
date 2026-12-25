package com.jeidorf.tokenledger.mobile.ui

import com.jeidorf.tokenledger.mobile.LocalSetCnyExchangeRate
import com.jeidorf.tokenledger.mobile.LocalCnyExchangeRate
import com.jeidorf.tokenledger.mobile.toolDisplayName
import com.jeidorf.tokenledger.mobile.DashboardEntity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.Modifier
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudSync
import androidx.compose.material.icons.filled.FilterAltOff
import androidx.compose.runtime.snapshots.Snapshot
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
import com.jeidorf.tokenledger.mobile.LedgerFont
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
import com.jeidorf.tokenledger.mobile.share.SharePosterSheet
import com.jeidorf.tokenledger.mobile.ui.details.spansDays
import com.jeidorf.tokenledger.mobile.ui.dimensions.DimensionsFeed
import com.jeidorf.tokenledger.mobile.ui.dimensions.rememberDimensionsFeed
import com.jeidorf.tokenledger.mobile.ui.dimensions.v2DimensionItems
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Overdue
import com.jeidorf.tokenledger.mobile.ui.foundation.V2PageMotion
import com.jeidorf.tokenledger.mobile.ui.rhythm.RhythmFeed
import com.jeidorf.tokenledger.mobile.ui.rhythm.rememberRhythmFeed
import com.jeidorf.tokenledger.mobile.ui.rhythm.v2RhythmItems
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2AdaptivePanes
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2PaneArrangement
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2PaneEyebrow
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2_SINGLE_PANE_MAX_WIDTH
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
import com.jeidorf.tokenledger.mobile.ui.controls.LocalV2InsightStripMotion
import com.jeidorf.tokenledger.mobile.ui.controls.V2CustomRangeDialog
import com.jeidorf.tokenledger.mobile.ui.controls.V2FilterSheet
import com.jeidorf.tokenledger.mobile.ui.controls.V2FilterSheetContent
import com.jeidorf.tokenledger.mobile.ui.controls.V2GlobalRangeControl
import com.jeidorf.tokenledger.mobile.ui.controls.V2InsightStrip
import com.jeidorf.tokenledger.mobile.ui.controls.rememberV2InsightStripMotion
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailListHeader
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailRow
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailSearch
import com.jeidorf.tokenledger.mobile.ui.details.detailListSummary
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2BottomSheet
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2CoveringPage
import com.jeidorf.tokenledger.mobile.ui.foundation.V2FullState
import com.jeidorf.tokenledger.mobile.ui.foundation.V2HeldContent
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ListBatch
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ListRow
import com.jeidorf.tokenledger.mobile.ui.foundation.V2LoadingState
import com.jeidorf.tokenledger.mobile.ui.foundation.V2PageMove
import com.jeidorf.tokenledger.mobile.ui.foundation.V2PageTurn
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SecondaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ShownStats
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ShownStatsTracker
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Arrival
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2HeldFade
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2ListBatch
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2PageBackHandler
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2PageMotion
import com.jeidorf.tokenledger.mobile.ui.foundation.render
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FixedEdge
import com.jeidorf.tokenledger.mobile.ui.foundation.v2HeldFade
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Leaving
import com.jeidorf.tokenledger.mobile.ui.foundation.v2PageBelow
import com.jeidorf.tokenledger.mobile.ui.foundation.v2PageLayer
import com.jeidorf.tokenledger.mobile.ui.foundation.v2TopStatus
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Palette
import com.jeidorf.tokenledger.mobile.ui.hero.EmptyUsageFilterVerdict
import com.jeidorf.tokenledger.mobile.ui.hero.V2HeroCard
import com.jeidorf.tokenledger.mobile.ui.hero.render as renderUsageCaption
import com.jeidorf.tokenledger.mobile.ui.hero.usageStatusCaption
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import com.jeidorf.tokenledger.mobile.ui.navigation.MobileDestination
import com.jeidorf.tokenledger.mobile.ui.navigation.V2NavigationBar
import com.jeidorf.tokenledger.mobile.ui.navigation.V2NavigationRail
import com.jeidorf.tokenledger.mobile.ui.navigation.V2NavigationSelection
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
import com.jeidorf.tokenledger.mobile.entityKindLabel
import com.jeidorf.tokenledger.mobile.R
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.CalendarNotice
import com.jeidorf.tokenledger.mobile.calendarNoticeRes
import com.jeidorf.tokenledger.mobile.widget.WidgetRefresher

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
    shownStatsTracker: V2ShownStatsTracker = remember { V2ShownStatsTracker() },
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
    var filterSheet by rememberSaveable { mutableStateOf<V2FilterSheet?>(null) }
    var showCustomRangeDialog by rememberSaveable { mutableStateOf(false) }
    var destinationScrolledUnder by remember { mutableStateOf(false) }
    var entityScrolledUnder by remember { mutableStateOf(false) }
    var settingsScrolledUnder by remember { mutableStateOf(false) }
    val pageStateHolder = rememberSaveableStateHolder()
    val dataRetentionKey = (state.entity?.let { "${it.kind}:${it.id}" } ?: "dashboard-root") +
        if (state.dayReviewReturn != null) ":day:${state.query.start}" else ":global"
    val contentStateKey = when {
        showSettings -> "settings"
        entityMode -> "entity:$dataRetentionKey"
        else -> "destinations"
    }
    LaunchedEffect(dataRetentionKey) { entityScrolledUnder = false }
    // 查询先换、数据后到：屏上放哪一份由它定，上一页的数不拿来充当这一页的。
    val shownStats = shownStatsTracker.frame(
        page = dataRetentionKey,
        query = state.query,
        visible = state.visibleData,
        loading = state.dashboardLoading
    )
    val displayedData = shownStats.stats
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

    val openSettings = { showSettings = true }
    val leavePage: () -> Unit = { if (showSettings) showSettings = false else onBack() }
    val screenPulled = rememberV2PageBackHandler(enabled = showSettings || entityMode, palette, contentStateKey, leavePage)
    // 设置、专属看板是往里走的一层，叠了几层就有多深；整页（连同底栏、侧轨、顶栏）按深浅一起进退。
    val screenDepth = when {
        showSettings -> Int.MAX_VALUE
        entityMode -> state.navigationStack.size.coerceAtLeast(1)
        else -> 0
    }
    val screenTurn = remember { V2ScreenTurn(contentStateKey, screenDepth) }
    if (screenTurn.page != contentStateKey) {
        screenTurn.move = when {
            screenDepth > screenTurn.depth -> V2PageMove.In
            screenDepth < screenTurn.depth -> V2PageMove.Out
            else -> V2PageMove.Across
        }
        screenTurn.page = contentStateKey
        screenTurn.depth = screenDepth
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
    // 屏上这份数要按它自己回答的查询去解释：刚清掉筛选、新的还没到时，旧的一份仍是筛空的，不是云端没有数据。
    val answeredState = state.copy(query = shownStats.query)
    val desktopData = v2DesktopData(answeredState, displayedData)
    // 新账户还没有任何桌面数据时没有可分享的内容。换到还在读的一页时分享留在原处，面板自己会说正在读。
    val shareReady = rememberV2Held(
        displayedData != null && desktopData != false,
        keep = displayedData == null && state.dashboardLoading
    )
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
        LocalOpenFirstRunGuide provides { showGuide = true },
        // 各子页的页签条读同一份。
        LocalV2InsightStripMotion provides
            rememberV2InsightStripMotion(palette, insightPane, present = destination == MobileDestination.Usage)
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
            AnimatedContent(
                targetState = contentStateKey,
                modifier = Modifier.fillMaxSize(),
                transitionSpec = { EnterTransition.None togetherWith ExitTransition.None },
                label = "screenReveal"
            ) { pageKey ->
                val leaving = pageKey != contentStateKey
                val frame = rememberV2Held(
                    V2ScreenFrame(
                        state = state,
                        shown = shownStats,
                        settings = showSettings,
                        entity = entityMode,
                        scrolledUnder = when {
                            showSettings -> settingsScrolledUnder
                            entityMode -> entityScrolledUnder
                            else -> destinationScrolledUnder
                        }
                    ),
                    keep = leaving
                )
                // 从这里往下只认这一页自己的内容：离开途中外面已经是下一页的了，退掉的要是人刚才看到的那一页。
                @Suppress("NAME_SHADOWING") val state = frame.state
                @Suppress("NAME_SHADOWING") val shownStats = frame.shown
                @Suppress("NAME_SHADOWING") val displayedData = shownStats.stats
                @Suppress("NAME_SHADOWING") val showSettings = frame.settings
                @Suppress("NAME_SHADOWING") val entityMode = frame.entity
                val motion = rememberV2PageMotion(palette, screenTurn.move, leaving, screenPulled)
                Box(Modifier.fillMaxSize().v2Leaving(leaving).v2PageLayer(motion)) {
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
                        Column(Modifier.fillMaxSize().padding(padding)) {
                            // 专属看板标题/面包屑：优先用看板自带的 EntityDescriptor，数据还没到时退回查询里的 DashboardEntity。
                            val entityDescriptor = displayedData?.entityDashboard?.entity
                            val entityKind = entityDescriptor?.kind ?: state.entity?.kind
                            val entityName = entityDescriptor?.id?.ifBlank { null } ?: state.entity?.id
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
                                    showSettings,
                                    entityMode,
                                    destination,
                                    entityKind?.let { entityKindLabel(it, ResourceTextLookup(LocalContext.current.resources)) },
                                    entityLabel,
                                    querySummary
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
                                onBack = leavePage,
                                onRefresh = onRefresh,
                                onSettings = openSettings,
                                // 额度页只有刷新与设置（design §4.1「额度页只有刷新与设置」），不像其余
                                // 目的地那样带分享；旧版这里没按 destination 分支，额度页其实也在分享，
                                // 顺手把这处也修了。
                                // 「我的」是设置与展示入口，没有可分享的统计画面（重构 R5）。
                                onShare = { showSharePoster = true }
                                    .takeIf { destination == MobileDestination.Usage && shareReady },
                                filtersActive = state.hasActiveFilters,
                                onOpenFilters = { filterSheet = V2FilterSheet.All },
                                identityColor = if (entityMode) {
                                    palette.tokens.chartSlot(v2EntityIdentitySlot(entityKind, entityName ?: entityLabel))
                                } else {
                                    null
                                },
                                // §4.1 scroll-under：每一页由自己的主列表报告是不是离开了顶部。
                                scrolledUnder = frame.scrolledUnder
                            )
                            // 页面退出组合时保存列表状态，按实体隔离下钻前后的阅读位置。
                            pageStateHolder.SaveableStateProvider(pageKey) {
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
                                        onSignOut = onSignOut,
                                        onScrolledUnderChange = { settingsScrolledUnder = it }
                                    )
                                    entityMode -> V2EntityContent(
                                        palette = palette,
                                        state = state,
                                        shown = shownStats,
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
                                        shown = shownStats,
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
                                        active = !leaving,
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
                }
            }
            V2CoveringPage(palette, visible = showGuide) {
                V2FirstRunGuide(
                    palette = palette,
                    state = answeredState,
                    stats = displayedData,
                    onRefresh = onRefresh,
                    onClose = closeGuide
                )
            }
            // 每次打开都重新注册，后注册的先拿到返回键：引导盖在看板上时，返回只关引导。
            if (showGuide) BackHandler { closeGuide(false) }
        }

        if (filterSheet != null) {
            V2BottomSheet(palette, onClosed = { filterSheet = null }) { close ->
                V2FilterSheetContent(
                    palette = palette,
                    state = state,
                    // 选项只是名单，这一页还没读到时先用手里那份的，不给一张空面板。
                    displayedStats = displayedData ?: state.visibleData,
                    onMachineChange = onMachineChange,
                    onToolChange = onToolChange,
                    onModelChange = onModelChange,
                    onClearFilters = onClearFilters,
                    onDone = { close { } }
                )
            }
        }
        if (showSharePoster) {
            SharePosterSheet(
                // 换了查询，屏上可能还是旧筛选的结果，不能当作新战报的数据；同一个查询在后台刷新时照样能分享。
                stats = displayedData.takeUnless { shownStats.previous },
                loading = state.dashboardLoading,
                range = state.query.range,
                appearance = appearance,
                onRangeChange = onRangeChange,
                onRetry = onRefresh,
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

/** 一整屏正在显示的内容，离开途中定住不变。 */
private class V2ScreenFrame(
    val state: DashboardUiState,
    val shown: V2ShownStats,
    val settings: Boolean,
    val entity: Boolean,
    val scrolledUnder: Boolean
)

/** 最近一次整屏换页，多记一个深浅：往深处是进，往浅处是退。 */
private class V2ScreenTurn(page: String, var depth: Int) : V2PageTurn<String>(page)

@Composable
internal fun V2DestinationContent(
    palette: MobileV2Palette,
    destination: MobileDestination,
    insightPane: InsightPane,
    appearance: LedgerAppearance,
    ambientMode: AmbientMode,
    tokenDisplayMode: TokenDisplayMode,
    state: DashboardUiState,
    shown: V2ShownStats,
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
    active: Boolean = true,
    initialMePage: V2MePage = V2MePage.Root,
    meActions: V2MeActions = V2MeActions()
) {
    var trendMetric by rememberSaveable { mutableStateOf(ReportMetricMode.Tokens) }
    val trendCurrency = LocalDashboardCurrency.current
    val setTrendCurrency = LocalSetDashboardCurrency.current
    // 日历自己读自己的（自定义范围连刷新都会重读）：新的没到之前上一份留在原位，不先收成一句「正在加载」。
    val calendarLoading = state.calendarHeatmap as? CalendarHeatmapUiState.Loading
    val calendar = rememberV2Held(state.calendarHeatmap, keep = calendarLoading != null)
    val calendarHeld = rememberV2HeldFade(
        palette,
        previous = calendarLoading != null && calendar is CalendarHeatmapUiState.Available &&
            calendar.selectionQuery != calendarLoading.selectionQuery
    )
    val calendarAxis = remember(calendar) { buildInsightCalendarAxis(calendar) }
    val calendarGlobalQuery = state.dayReviewReturn?.query ?: state.query
    var calendarOpenedDate by rememberSaveable(calendarGlobalQuery) { mutableStateOf<String?>(null) }
    var calendarFocusPending by rememberSaveable(calendarGlobalQuery) { mutableStateOf(false) }
    val calendarFocusDate = calendarOpenedDate.takeIf { calendarFocusPending && state.dayReviewReturn == null }
    // 新的覆盖范围没到之前点的日期先记着，到了再打开：那一天可不可信要由新的一份说了算。换了页就不算数了。
    var dayWaiting by remember(destination, insightPane) { mutableStateOf<String?>(null) }
    val openCalendarDay: (String) -> Unit = { date ->
        if (calendarLoading != null) {
            dayWaiting = date
        } else {
            calendarOpenedDate = date
            calendarFocusPending = true
            onOpenDay(date)
        }
    }
    LaunchedEffect(dayWaiting, calendarLoading != null) {
        val date = dayWaiting.takeIf { calendarLoading == null } ?: return@LaunchedEffect
        dayWaiting = null
        if (state.calendarHeatmap is CalendarHeatmapUiState.Available) openCalendarDay(date)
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

    // 单日复盘的列表各用各的：点开某一天从头看，退回来时原来的列表还停在离开时的地方。
    val dayListStates = rememberSaveable(saver = V2DayListStatesSaver) { mutableMapOf<String, LazyListState>() }

    fun listStateFor(page: V2ContentPage): LazyListState = when (page.destination) {
        MobileDestination.Usage -> if (page.day != null) {
            dayListStates.getOrPut("${page.day} ${page.pane}") { LazyListState() }
        } else when (page.pane) {
            InsightPane.Overview -> overviewListState
            InsightPane.Trend -> trendListState
            InsightPane.Sources -> sourcesListState
            InsightPane.Calendar -> calendarListState
            InsightPane.Details -> detailsListState
            InsightPane.Sessions -> sessionsListState
        }
        MobileDestination.Routing -> routingListState
        MobileDestination.Quota -> quotaListState
        MobileDestination.Me -> if (page.mePage == V2MePage.Root) widgetListState else meStandbyListState
    }
    fun arrangementOf(page: V2ContentPage): V2PaneArrangement = v2PaneArrangement(
        wide = v2UsesWideContentFrame(windowWidthDp, wide),
        twoPane = twoPane,
        destination = page.destination,
        insightPane = page.pane
    )

    val page = V2ContentPage(
        destination = destination,
        pane = insightPane,
        // 双栏时左栏固定是「我的」根页，待机屏的列表状态归右栏。
        mePage = if (destination == MobileDestination.Me && !twoPane) mePage else V2MePage.Root,
        day = state.query.start.takeIf { destination == MobileDestination.Usage && state.dayReviewReturn != null }
    )
    val stats = shown.stats
    val waiting = stats == null && destination.v2ReadsUsage()
    // 双栏时待机屏常驻右栏，返回键不用先退子页；整屏正在离开时这一层不再接返回键。
    val pagePulled = rememberV2PageBackHandler(enabled = active && page.mePage != V2MePage.Root, palette, page) {
        mePage = V2MePage.Root
    }
    // 停在顶上时离最顶多少像素，滚开了就是 null；状态壳没有列表，总在最顶。
    fun topOffset(page: V2ContentPage, waiting: Boolean): Int? = if (waiting) 0 else {
        listStateFor(page).run { firstVisibleItemScrollOffset.takeIf { firstVisibleItemIndex == 0 } }
    }
    val turn = remember { V2ContentTurn(page) }
    if (turn.page != page) {
        val from = turn.page
        val withinUsage = from.destination == MobileDestination.Usage && page.destination == MobileDestination.Usage &&
            arrangementOf(from) == arrangementOf(page)
        turn.move = when {
            from.destination != page.destination || from.mePage == page.mePage -> V2PageMove.Across
            page.mePage == V2MePage.Root -> V2PageMove.Out
            else -> V2PageMove.In
        }
        // 两页都停在顶上，页签条才在同一个位置；不然它跟着自己的列表一起换。
        turn.stripStays = withinUsage && Snapshot.withoutReadObservation {
            val top = topOffset(from, turn.waiting)
            top != null && top == topOffset(page, waiting)
        }
        // 状态壳没有右栏；两页都还没内容时是同一张壳，原地换页签，不进退。
        turn.companionStays = withinUsage && !turn.waiting && !waiting &&
            arrangementOf(page) == V2PaneArrangement.Split && from.pane.v2CompanionPane() == page.pane.v2CompanionPane()
        turn.shellStays = withinUsage && turn.waiting && waiting && from.day == page.day
        turn.page = page
        if (page.day == null) dayListStates.clear()
    }
    turn.waiting = waiting

    // §4.1 顶栏 scroll-under：当前页（目的地 × 洞察页签）的列表是否已离开顶部，只在翻转时报告；
    // 没有数据、显示的是状态壳时列表不在屏上，一律算在顶部。
    val activeListState = listStateFor(page)
    val reportScrolledUnder by rememberUpdatedState(onScrolledUnderChange)
    LaunchedEffect(activeListState, waiting) {
        snapshotFlow { !waiting && activeListState.v2ScrolledUnder() }.collect { reportScrolledUnder(it) }
    }
    // 换了范围或筛选，明细就是另一批：从头看。刷新读回来的还是同一批，留在原处。
    val detailsBatch = remember { V2DetailsBatch(shown.query) }
    SideEffect {
        if (page.day == null && detailsBatch.query != shown.query) {
            detailsBatch.query = shown.query
            detailsListState.requestScrollToItem(0)
        }
    }

    // 换了范围或筛选、新的还没到：旧内容留在原位，一阵之后变淡，到了亮回来。
    val held = rememberV2HeldFade(palette, shown.previous)
    // 会话页的两块各读各的，谁的新内容先到谁先亮。
    val rhythmHeld = rememberV2HeldFade(palette, rhythmFeed.previous)
    val dimensionsHeld = rememberV2HeldFade(palette, dimensionsFeed.previous)
    val emptyFilterVerdict = remember { EmptyUsageFilterVerdict() }
    val emptyFilter = stats != null && emptyFilterVerdict.of(state, stats)
    // 转圈只等一次：换页签时同一次读取还没完，不重新等、不闪一下。
    val waitingLong = rememberV2Overdue(active = waiting && state.dashboardLoading, atStart = false)
    AnimatedContent(
        targetState = page,
        modifier = Modifier.fillMaxSize(),
        // 进退由每一页自己画（v2PageBelow）：只有换了页才走一遍，数据刷新时页没变，原地更新。
        transitionSpec = { EnterTransition.None togetherWith ExitTransition.None },
        label = "destinationReveal"
    ) { target ->
        val leaving = target != page
        // 离开的一页带着自己的内容走完，不在淡出途中换成新一页的数。
        val liveState = rememberV2Held(state, keep = leaving)
        val pageShown = rememberV2Held(shown, keep = leaving)
        val pageStats = pageShown.stats
        val pageWaiting = pageStats == null && target.destination.v2ReadsUsage()
        val arrival = rememberV2Arrival(palette, present = !pageWaiting)
        val listBatch = rememberV2ListBatch(pageStats)
        // 内容按这份数自己回答的查询去解释；只有控件（范围条、搜索框）看人刚换的那个。
        val pageState = remember(liveState, pageShown.query, calendar) {
            liveState.copy(query = pageShown.query, calendarHeatmap = calendar)
        }
        val motion = rememberV2PageMotion(palette, turn.move, leaving, pagePulled)
        val targetDestination = target.destination
        val targetPane = target.pane
        // 离开的一页认着自己的那份列表走完，外面清掉了也不跳回顶上。
        val targetList = remember { listStateFor(target) }
        val arrangement = arrangementOf(target)
        if (pageWaiting) {
            // 内容还没到也是这一页的样子，跟着换页一起进退：旧的一页带着自己的内容淡出，不会一下子空掉。
            var stripEdge by remember { mutableFloatStateOf(0f) }
            V2DestinationStateShell(
                palette = palette,
                destination = targetDestination,
                insightPane = targetPane,
                arrangement = arrangement,
                query = liveState.query,
                day = target.day,
                onRangeChange = onRangeChange,
                onRequestCustomRange = onRequestCustomRange,
                onInsightPaneChange = onInsightPaneChange,
                onReturnFromDay = onReturnFromDay,
                onStripPlaced = { stripEdge = it },
                modifier = Modifier.v2Leaving(leaving).v2PageBelow(
                    motion,
                    fixedEdge = {
                        when {
                            turn.shellStays -> Float.MAX_VALUE
                            turn.stripStays -> stripEdge
                            else -> 0f
                        }
                    },
                    drawFixed = !leaving
                )
            ) {
                V2WaitingContent(
                    palette, liveState, targetDestination, spinner = waitingLong, onRefresh, onClearFilters
                )
            }
            return@AnimatedContent
        }
        val split = arrangement == V2PaneArrangement.Split
        val spread = arrangement == V2PaneArrangement.Spread
        val companionPane = if (split && targetDestination == MobileDestination.Usage) targetPane.v2CompanionPane() else null
        // 右栏换了内容才跟着进退；两页配的是同一栏时它原地不动，只由新的一页画。
        val companionMotion = Modifier
            .v2Leaving(leaving)
            .v2PageBelow(motion, fixedEdge = { if (turn.companionStays) Float.MAX_VALUE else 0f }, drawFixed = !leaving)
            .v2PageBelow(arrival)
        // 右栏（伴随栏）：用量子页配一个相关子页，「我的」配待机屏子页；没有统计时用量不拆栏。
        val secondary: (@Composable (Modifier) -> Unit)? = when {
            !split -> null
            targetDestination == MobileDestination.Me -> @Composable { paneModifier: Modifier ->
                LazyColumn(
                    modifier = paneModifier.then(companionMotion),
                    state = meStandbyListState,
                    contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = contentBottomPadding),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    v2MeItems(
                        palette, V2MePage.Standby, { mePage = it }, pageState, pageStats, appearance, ambientMode,
                        tokenDisplayMode, meActions, onAmbientModeChange, onTokenDisplayModeChange,
                        onOpenLowPowerDisplay, onRefresh, embedded = true
                    )
                }
            }
            companionPane != null && pageStats != null -> @Composable { paneModifier: Modifier ->
                LazyColumn(
                    modifier = paneModifier.then(companionMotion),
                    state = companionListStateFor(companionPane),
                    contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = contentBottomPadding),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    item(key = "companion-eyebrow", contentType = "eyebrow") {
                        V2PaneEyebrow(palette, stringResource(companionPane.labelRes))
                    }
                    v2InsightsItems(
                        palette,
                        pageState,
                        liveState.query,
                        pageStats,
                        held,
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
                        { trendMetric = it }, setTrendCurrency, onOpenTrendDay, calendarAxis, calendarHeld,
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
                    modifier = paneModifier
                        .v2Leaving(leaving)
                        .v2PageBelow(
                            motion,
                            fixedEdge = { if (turn.stripStays) targetList.v2FixedEdge(V2_STRIP_KEYS) else 0f },
                            drawFixed = !leaving
                        )
                        .v2PageBelow(arrival, fixedEdge = { targetList.v2FixedEdge(V2_HEADER_KEYS) }),
                    state = targetList,
                    contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = contentBottomPadding),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    val meItems: () -> Unit = {
                        v2MeItems(
                            palette, target.mePage, { mePage = it }, pageState, pageStats,
                            appearance, ambientMode, tokenDisplayMode, meActions, onAmbientModeChange,
                            onTokenDisplayModeChange, onOpenLowPowerDisplay, onRefresh
                        )
                    }
                    if (pageStats == null) {
                        // 只有路由页与「我的」会在没有统计时走到这里。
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
                            pageState,
                            liveState.query,
                            pageStats,
                            held,
                            emptyFilter,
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
                            pageState,
                            liveState.query,
                            pageStats,
                            held,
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
                            { trendMetric = it }, setTrendCurrency, onOpenTrendDay, calendarAxis, calendarHeld,
                            onRefresh,
                            rhythmFeed = rhythmFeed,
                            rhythmHeld = rhythmHeld,
                            dimensionsFeed = dimensionsFeed,
                            dimensionsHeld = dimensionsHeld,
                            listBatch = listBatch,
                            calendarFocusDate = calendarFocusDate,
                            onCalendarFocusRestored = { calendarFocusPending = false },
                            arrival = arrival
                        )
                        MobileDestination.Routing -> v2RoutingItems(palette, routingFeed, spread)
                        MobileDestination.Quota -> v2QuotaItems(
                            palette = palette,
                            quota = pageState.quota,
                            onRefresh = onRefresh,
                            dashboardLoading = pageState.dashboardLoading,
                            columns = if (spread) 2 else 1
                        )
                        MobileDestination.Me -> meItems()
                    }
                }
            }
        )
    }
}

/**
 * 一级页内容区里的一页。「我的」单栏时根页与待机屏是两层，双栏时待机屏常驻右栏，只有根页一层。
 * [day] 是正在复盘的那一天：每一天是单独的一页，点开、换一天、退回来都按换页走。
 */
private data class V2ContentPage(
    val destination: MobileDestination,
    val pane: InsightPane,
    val mePage: V2MePage,
    val day: String?
)

/** 最近一次换页，多记几件事：页签条、右栏、状态壳在两页上是不是还是同一个，当前页是不是还没有内容。 */
private class V2ContentTurn(page: V2ContentPage) : V2PageTurn<V2ContentPage>(page) {
    var stripStays: Boolean = false
    var companionStays: Boolean = false
    var shellStays: Boolean = false
    var waiting: Boolean = false
}

/** 请求列表里放的是哪个查询的明细。 */
private class V2DetailsBatch(var query: DashboardQuery)

/** 路由页与「我的」不依赖用量统计：统计还没到或读取失败时照常显示自己的内容。 */
private fun MobileDestination.v2ReadsUsage(): Boolean = this != MobileDestination.Routing && this != MobileDestination.Me

/** 单日复盘各页的滚动位置，按日期与子页各记一份。 */
private val V2DayListStatesSaver = listSaver<MutableMap<String, LazyListState>, Any>(
    save = { lists ->
        lists.flatMap { (page, list) -> listOf(page, list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset) }
    },
    restore = { saved ->
        saved.chunked(3).associateTo(mutableMapOf()) { (page, index, offset) ->
            page as String to LazyListState(index as Int, offset as Int)
        }
    }
)

/** 页签条在各子页列表里的 key。 */
private val V2_STRIP_KEYS = setOf("overview-tabs", "insights-tabs")

/** 内容还没到时就已经在屏上的那几项：页签条，加上概览的范围条、单日复盘的那张卡。 */
private val V2_HEADER_KEYS = V2_STRIP_KEYS + "overview-range" + "insights-day-summary"

@Composable
internal fun V2DestinationStateShell(
    palette: MobileV2Palette,
    destination: MobileDestination,
    insightPane: InsightPane,
    arrangement: V2PaneArrangement,
    query: DashboardQuery,
    day: String?,
    onRangeChange: (RangeKey) -> Unit,
    onRequestCustomRange: () -> Unit,
    onInsightPaneChange: (InsightPane) -> Unit,
    onReturnFromDay: () -> Unit,
    onStripPlaced: (Float) -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit
) {
    Column(modifier.fillMaxSize()) {
        when (destination) {
            // 与内容到了以后的列表同宽、同位、同间距：等的时候和等到以后，页签条与范围条一动不动。
            MobileDestination.Usage -> Column(
                modifier = when (arrangement) {
                    V2PaneArrangement.Split -> Modifier.fillMaxWidth(0.5f)
                    V2PaneArrangement.Centered -> Modifier
                        .align(Alignment.CenterHorizontally)
                        .widthIn(max = V2_SINGLE_PANE_MAX_WIDTH)
                        .fillMaxWidth()
                    V2PaneArrangement.Full, V2PaneArrangement.Spread -> Modifier.fillMaxWidth()
                }.padding(horizontal = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(Modifier.onSizeChanged { onStripPlaced(it.height.toFloat()) }) {
                    V2InsightStrip(palette, insightPane, onInsightPaneChange)
                }
                if (insightPane == InsightPane.Overview) {
                    V2GlobalRangeControl(palette, query, onRangeChange, onRequestCustomRange)
                }
                if (day != null) V2DayReviewSummary(palette, day, stats = null, onReturnFromDay)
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

/** 状态壳里的那一块：在读、读不到、没有匹配、云端还没有数据，四样之一。[spinner] 是读了一阵还没到。 */
@Composable
private fun V2WaitingContent(
    palette: MobileV2Palette,
    state: DashboardUiState,
    destination: MobileDestination,
    spinner: Boolean,
    onRefresh: () -> Unit,
    onClearFilters: () -> Unit
) {
    // 失败后点「重试」：说明留在原处，由按钮自己说在忙；换成转圈、再失败又换回来只会闪。换了查询就是另一次读取。
    val failure = key(state.query) {
        rememberV2Held(state.userVisibleError(LocalContext.current.resources), keep = state.dashboardLoading)
    }
    when {
        failure != null -> V2FullState(
            palette,
            stringResource(R.string.dashboard_unavailable),
            failure,
            stringResource(R.string.common_retry),
            onRefresh,
            busyLabel = stringResource(R.string.common_loading),
            busy = state.dashboardLoading
        )
        state.dashboardLoading -> V2LoadingState(palette, state.showingCachedData, visible = spinner)
        state.hasActiveFilters -> V2FullState(
            palette,
            stringResource(R.string.dashboard_no_match_title),
            stringResource(R.string.dashboard_no_match_body),
            stringResource(R.string.dashboard_clear_filters),
            onClearFilters
        )
        else -> Box(Modifier.fillMaxSize().padding(14.dp)) {
            V2NoDesktopDataState(palette, destination == MobileDestination.Quota, onRefresh, state.dashboardLoading)
        }
    }
}

/**
 * [state] 里的查询是 [stats] 回答的那个，[liveQuery] 是人现在选的那个；换了查询、新的还没到时两者不同，
 * 随查询变的卡跟着 [held] 变淡。[v2InsightsItems] 同理。
 */
internal fun LazyListScope.v2OverviewItems(
    palette: MobileV2Palette,
    state: DashboardUiState,
    liveQuery: DashboardQuery,
    stats: StatsData,
    held: State<Float>,
    emptyFilter: Boolean,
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
        V2GlobalRangeControl(palette, liveQuery, onRangeChange, onRequestCustomRange)
    }
    // 新账户：云端还没有任何桌面数据，全零的英雄卡说明不了什么，换成接入说明。
    if (v2HasDesktopData(stats, state.hasActiveFilters) == false) {
        item(key = "overview-no-desktop", contentType = "status") {
            V2NoDesktopDataState(palette, quota = false, onRefresh = onRefresh, refreshing = state.dashboardLoading)
        }
        return
    }

    if (emptyFilter) {
        item(key = "overview-empty-filter", contentType = "empty") {
            val hasSearch = !state.query.search.isNullOrBlank()
            val facets = state.query.machines.isNotEmpty() || state.query.tools.isNotEmpty() ||
                state.query.models.isNotEmpty()
            V2HeldContent(held) {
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
        }
    } else item(key = "overview-hero", contentType = "hero") {
        V2HeldContent(held) {
            V2HeroCard(palette, stats, tokenDisplayMode, onTokenDisplayModeChange, onOpenInsights)
        }
    }
    if (showSources && !emptyFilter) item(key = "overview-tools", contentType = "chart") {
        V2HeldContent(held) {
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
    }
    // 重构 R2：额度有了自己的一级分区，概览只在来源之后留一张摘要卡作入口，主区与参考设计同序。
    item(key = "overview-quota", contentType = "quota") {
        V2QuotaSummaryCard(palette, state.quota, onOpenQuota, limit = TODAY_QUOTA_LIMIT)
    }
}

/** 正在复盘的那一天；这份数不是单日复盘时为空。 */
private fun DashboardUiState.v2ReviewedDay(): String? =
    query.start?.takeIf { dayReviewReturn != null && query.range == RangeKey.Custom && it == query.end }

/** 单日复盘页顶上那张卡：内容没到时状态壳里已经有它，到了只在原处补上下面那行数。 */
private fun LazyListScope.v2DaySummaryItem(
    palette: MobileV2Palette,
    day: String,
    stats: StatsData,
    held: State<Float>,
    arrival: V2PageMotion?,
    onReturnFromDay: () -> Unit
) = item(key = "insights-day-summary", contentType = "context") {
    V2HeldContent(held) {
        V2DayReviewSummary(palette, day, stats, onReturnFromDay, countsShown = { arrival?.shown ?: 1f })
    }
}

internal fun LazyListScope.v2InsightsItems(
    palette: MobileV2Palette,
    state: DashboardUiState,
    liveQuery: DashboardQuery,
    stats: StatsData,
    held: State<Float>,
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
    calendarHeld: State<Float>,
    onRefresh: () -> Unit = {},
    rhythmFeed: RhythmFeed = RhythmFeed(signedIn = false),
    rhythmHeld: State<Float> = held,
    dimensionsFeed: DimensionsFeed = DimensionsFeed(signedIn = false),
    dimensionsHeld: State<Float> = held,
    listBatch: V2ListBatch = V2ListBatch(),
    showTabs: Boolean = true,
    calendarFocusDate: String? = null,
    onCalendarFocusRestored: () -> Unit = {},
    arrival: V2PageMotion? = null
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
            v2RhythmItems(palette, rhythmFeed, rhythmHeld)
            v2DimensionItems(palette, dimensionsFeed, dimensionsHeld)
        }
        InsightPane.Trend -> {
            item(key = "insights-trend", contentType = "chart") {
                V2HeldContent(held) {
                    V2TrendInsightCard(
                        palette, stats, tokenDisplayMode, onTokenDisplayModeChange,
                        trendMetric, trendCurrency, onTrendMetricChange, onTrendCurrencyChange,
                        includeDetails = true, onOpenBucket = onOpenTrendDay
                    )
                }
            }
        }
        InsightPane.Sources -> {
            state.v2ReviewedDay()?.let { v2DaySummaryItem(palette, it, stats, held, arrival, onReturnFromDay) }
            item(key = "insights-sources", contentType = "sources") {
                V2HeldContent(held) {
                    V2UsageSplitCard(
                        palette, stats, tokenDisplayMode,
                        machineFiltered = state.query.machines.isNotEmpty(),
                        onOpenTool = onOpenTool,
                        onOpenModel = onOpenModel
                    )
                }
            }
        }
        InsightPane.Calendar -> {
            item(key = "insights-calendar-chart", contentType = "chart") {
                V2HeldContent(calendarHeld) {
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
        }
        InsightPane.Details -> {
            state.v2ReviewedDay()?.let { day ->
                v2DaySummaryItem(palette, day, stats, held, arrival, onReturnFromDay)
                item(key = "insights-day-trend", contentType = "chart") {
                    V2HeldContent(held) {
                        V2TrendInsightCard(
                            palette, stats, tokenDisplayMode, onTokenDisplayModeChange,
                            trendMetric, trendCurrency, onTrendMetricChange, onTrendCurrencyChange
                        )
                    }
                }
            }
            item(key = "insights-detail-search", contentType = "controls") {
                V2DetailSearch(palette, liveQuery.search, stats.detailsPage?.granularity ?: "hour", onSearchChange)
            }
            val details = stats.detailsPage?.items ?: stats.history
            val listSummary = detailListSummary(stats.detailsPage, tokenDisplayMode)
            if (details.isNotEmpty() && listSummary != null) {
                item(key = "insights-detail-summary", contentType = "context") {
                    Box(Modifier.v2HeldFade(held)) { V2DetailListHeader(palette, listSummary) }
                }
            }
            if (details.isEmpty()) {
                item(key = "insights-detail-empty", contentType = "status") {
                    val narrowed = !state.query.search.isNullOrBlank() ||
                        state.query.machines.isNotEmpty() ||
                        state.query.tools.isNotEmpty() ||
                        state.query.models.isNotEmpty()
                    V2HeldContent(held) {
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
                }
            } else {
                items(details, key = { "${it.timestamp}|${it.id}" }, contentType = { "detail" }) { detail ->
                    V2ListRow(palette, held, listBatch) {
                        V2DetailRow(
                            palette,
                            detail,
                            tokenDisplayMode,
                            granularity = stats.detailsPage?.granularity ?: "hour",
                            spansDays = state.query.spansDays(),
                            onFilterSession = { onSearchChange(it) }
                        )
                    }
                }
                if (stats.detailsPage?.hasMore == true && state.paginationError == null) {
                    item(key = "insights-detail-more", contentType = "action") {
                        V2SecondaryButton(
                            palette = palette,
                            label = stringResource(R.string.dashboard_load_more),
                            onClick = onLoadMore,
                            modifier = Modifier.fillMaxWidth(),
                            busyLabel = stringResource(R.string.common_loading),
                            busy = state.loadingMore,
                            enabled = !state.dashboardLoading
                        )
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
            stringResource(R.string.me_refresh),
            busyLabel = stringResource(R.string.common_refreshing),
            busy = refreshing,
            onClick = onRefresh
        )
    )
}
