package com.jeidorf.tokenledger.mobile.ui.sources

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.LastBaseline
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.CompositionEntry
import com.jeidorf.tokenledger.mobile.DashboardEntity
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.EntityDashboard
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalToggleCostMask
import com.jeidorf.tokenledger.mobile.PaginationFailure
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.buildInsightCalendarAxis
import com.jeidorf.tokenledger.mobile.costMaskAccessibilityDescription
import com.jeidorf.tokenledger.mobile.costMaskActionLabel
import com.jeidorf.tokenledger.mobile.costMaskStateDescription
import com.jeidorf.tokenledger.mobile.detailGranularityLabel
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.entityKindLabel
import com.jeidorf.tokenledger.mobile.formatInteger
import com.jeidorf.tokenledger.mobile.formatSharePercent
import com.jeidorf.tokenledger.mobile.isLandscapeOrCompactHeight
import com.jeidorf.tokenledger.mobile.normalizedDataBarFraction
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2AdaptivePanes
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2PaneArrangement
import com.jeidorf.tokenledger.mobile.ui.calendar.V2HeatmapCard
import com.jeidorf.tokenledger.mobile.ui.charts.V2LineLegend
import com.jeidorf.tokenledger.mobile.ui.charts.V2TrendChart
import com.jeidorf.tokenledger.mobile.ui.controls.V2TokenModeToggle
import com.jeidorf.tokenledger.mobile.ui.details.V2DetailRow
import com.jeidorf.tokenledger.mobile.ui.details.spansDays
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2FullState
import com.jeidorf.tokenledger.mobile.ui.foundation.V2HeldContent
import com.jeidorf.tokenledger.mobile.ui.foundation.V2IconSwap
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ListRow
import com.jeidorf.tokenledger.mobile.ui.foundation.V2LoadingState
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankedRows
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SecondaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ShownStats
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_TEXT
import com.jeidorf.tokenledger.mobile.ui.foundation.comparisonKindText
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Arrival
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2HeldFade
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2ListBatch
import com.jeidorf.tokenledger.mobile.ui.foundation.render
import com.jeidorf.tokenledger.mobile.ui.foundation.v2DataBarBackground
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.foundation.v2PageBelow
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime
import com.jeidorf.tokenledger.mobile.ui.hero.V2KpiGrid
import com.jeidorf.tokenledger.mobile.ui.hero.V2MetricDivider
import com.jeidorf.tokenledger.mobile.ui.hero.V2MetricRow
import com.jeidorf.tokenledger.mobile.ui.hero.V2MiniMetric
import com.jeidorf.tokenledger.mobile.ui.navigation.v2ScrolledUnder
import com.jeidorf.tokenledger.mobile.ui.quota.V2QuotaStateCard
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.renderTokensLabel
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.formatSharePercentOrNull
import com.jeidorf.tokenledger.mobile.pluralQuantity
import com.jeidorf.tokenledger.mobile.recordCountText

/**
 * 占比的三种结果（ADR-ARCH-243）：有值 / 被脱敏 / 不可得。
 *
 * 以前这里直接返回中文，于是纯函数把界面语言钉死在自己身上；现在只回答「哪一种」，
 * 措辞由资源决定（与 ADR-ARCH-235/238 同一形状）。
 */
internal sealed interface ModelCostShare {
    data class Value(val text: String) : ModelCostShare
    data object Hidden : ModelCostShare
    data object Unavailable : ModelCostShare
}

/** 费用占比与其余占比同一写法（[formatSharePercent]，四舍五入到整数）。 */
internal fun modelCostShare(costMasked: Boolean, sharePercent: Double?): ModelCostShare = when {
    costMasked -> ModelCostShare.Hidden
    sharePercent != null && sharePercent.isFinite() ->
        formatSharePercentOrNull(sharePercent)?.let { ModelCostShare.Value(it) } ?: ModelCostShare.Unavailable
    else -> ModelCostShare.Unavailable
}

internal fun ModelCostShare.render(res: android.content.res.Resources): String = when (this) {
    is ModelCostShare.Value -> text
    ModelCostShare.Hidden -> res.getString(R.string.share_hidden)
    ModelCostShare.Unavailable -> res.getString(R.string.share_unavailable)
}

@Composable
internal fun V2EntityContent(
    palette: MobileV2Palette,
    state: DashboardUiState,
    shown: V2ShownStats,
    arrangement: V2PaneArrangement,
    tokenDisplayMode: TokenDisplayMode,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    onFilter: () -> Unit,
    onOpenModel: (String) -> Unit,
    onLoadMore: () -> Unit,
    onRefresh: () -> Unit,
    onSearchChange: ((String?) -> Unit)? = null,
    onScrolledUnderChange: (Boolean) -> Unit = {}
) {
    val res = LocalContext.current.resources
    val stats = shown.stats
    val entity = stats?.entityDashboard
    val split = arrangement == V2PaneArrangement.Split
    // 两个列表的状态放在布局分支外：切到单栏再切回双栏时，主栏仍从原位置继续。
    val primaryListState = rememberLazyListState()
    val secondaryListState = rememberLazyListState()
    val reportScrolledUnder by rememberUpdatedState(onScrolledUnderChange)
    LaunchedEffect(primaryListState, stats, entity) {
        if (stats == null || entity == null || !stats.capabilities.entityDashboard) {
            reportScrolledUnder(false)
            return@LaunchedEffect
        }
        // 顶栏只跟随主栏；副栏滚动不参与同一状态，避免两列表累计成一次位移。
        snapshotFlow { primaryListState.v2ScrolledUnder() }.collect { reportScrolledUnder(it) }
    }
    val arrival = rememberV2Arrival(palette, present = stats != null)
    // 换了范围或筛选、新的还没到：旧内容留在原位，一阵之后变淡，到了亮回来。
    val held = rememberV2HeldFade(palette, shown.previous)
    val listBatch = rememberV2ListBatch(stats)
    // 失败后点「重试」：说明留在原处，由按钮自己说在忙。
    val failure = key(state.query) {
        rememberV2Held(
            if (stats != null || state.dashboardLoading) null
            else state.userVisibleError(res) ?: res.getString(R.string.entity_no_data_body),
            keep = stats == null && state.dashboardLoading
        )
    }
    when {
        stats == null && failure == null -> V2LoadingState(
            palette = palette,
            showingCachedData = state.showingCachedData
        )
        stats == null -> V2FullState(
            palette = palette,
            title = res.getString(R.string.entity_error_title),
            body = failure.orEmpty(),
            action = res.getString(R.string.common_retry),
            onAction = onRefresh,
            busyLabel = res.getString(R.string.common_loading),
            busy = state.dashboardLoading
        )
        !stats.capabilities.entityDashboard || entity == null -> V2FullState(
            palette = palette,
            title = res.getString(R.string.entity_unsupported_title),
            body = res.getString(R.string.entity_unsupported_body),
            action = res.getString(R.string.common_retry),
            onAction = onRefresh
        )
        else -> {
            fun LazyListScope.primaryItems() {
                item(key = "entity-hero", contentType = "hero") {
                    V2HeldContent(held) {
                        V2EntityHeroCard(
                            palette = palette,
                            entity = entity,
                            stats = stats,
                            tokenDisplayMode = tokenDisplayMode,
                            onTokenDisplayModeChange = onTokenDisplayModeChange
                        )
                    }
                }
                item(key = "entity-kpis", contentType = "metrics") {
                    // KPI 看左栏实际可用宽度，不拿整窗宽度强行排成四列。
                    V2HeldContent(held) {
                        BoxWithConstraints(Modifier.fillMaxWidth()) {
                            V2KpiGrid(palette, stats, tokenDisplayMode, wide = maxWidth >= 560.dp)
                        }
                    }
                }
                item(key = "entity-context", contentType = "context") {
                    V2HeldContent(held) { V2EntityContextCard(palette, entity, tokenDisplayMode) }
                }
                if (entity.entity.kind == DashboardEntity.TOOL && entity.composition.models.isNotEmpty()) {
                    item(key = "entity-models-heading", contentType = "heading") {
                        V2PlainSectionHeader(palette, res.getString(R.string.entity_models_heading), res.getString(R.string.entity_models_subtitle))
                    }
                    item(key = "entity-models", contentType = "sources") {
                        V2HeldContent(held) { V2EntityModelsCard(palette, entity, tokenDisplayMode, onOpenModel) }
                    }
                }
            }

            fun LazyListScope.secondaryItems() {
                item(key = "entity-calendar-heading", contentType = "heading") {
                    V2PlainSectionHeader(palette, res.getString(R.string.entity_calendar_heading), res.getString(R.string.entity_calendar_subtitle))
                }
                item(key = "entity-calendar", contentType = "chart") {
                    // 按这份数自己回答的查询核对覆盖范围：按人刚换的那个去核对，旧日历会先闪成一句「不可得」。
                    V2HeldContent(held) {
                        V2HeatmapCard(palette, buildInsightCalendarAxis(stats.copy(heatmap = entity.heatmap), shown.query), compact = true, onClick = null)
                    }
                }
                item(key = "entity-details-heading", contentType = "heading") {
                    V2PlainSectionHeader(
                        palette,
                        res.getString(R.string.entity_details_heading),
                        res.getString(
                            R.string.entity_details_subtitle,
                            detailGranularityLabel(
                                entity.historyPage.granularity,
                                entity.historyPage.items,
                                ResourceTextLookup(LocalContext.current.resources)
                            )
                        )
                    )
                }
                items(
                    items = entity.historyPage.items,
                    key = { "entity-detail-${it.timestamp}|${it.id}" },
                    contentType = { "detail" }
                ) { detail ->
                    V2ListRow(palette, held, listBatch) {
                        V2DetailRow(
                            palette,
                            detail,
                            tokenDisplayMode,
                            granularity = entity.historyPage.granularity,
                            spansDays = state.query.spansDays(),
                            onFilterSession = onSearchChange?.let { fn -> { fn(it) } }
                        )
                    }
                }
                when {
                    state.showingCachedData && entity.historyPage.hasMore -> item(
                        key = "entity-pagination-offline",
                        contentType = "status"
                    ) {
                        V2QuotaStateCard(palette, res.getString(R.string.entity_offline_title), res.getString(R.string.entity_offline_body))
                    }
                    entity.historyPage.hasMore && state.paginationError == null -> item(key = "entity-pagination", contentType = "action") {
                        V2SecondaryButton(
                            palette = palette,
                            label = res.getString(R.string.common_load_more),
                            onClick = onLoadMore,
                            modifier = Modifier.fillMaxWidth(),
                            busyLabel = res.getString(R.string.common_loading),
                            busy = state.loadingMore,
                            enabled = !state.dashboardLoading
                        )
                    }
                }
                state.paginationError?.let { error ->
                    item(key = "entity-pagination-error", contentType = "status") {
                        V2PaginationErrorCard(
                            palette = palette,
                            error = error,
                            loading = state.loadingMore,
                            onRetry = onLoadMore
                        )
                    }
                }
            }

            V2AdaptivePanes(
                arrangement = arrangement,
                primary = { paneModifier ->
                    LazyColumn(
                        modifier = (if (split) paneModifier.testTag("wide-entity-primary") else paneModifier)
                            .v2PageBelow(arrival),
                        state = primaryListState,
                        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        primaryItems()
                        // 单栏保持原有纵向顺序；双栏时日历和明细归右栏。
                        if (!split) secondaryItems()
                    }
                },
                secondary = if (split) {
                    @Composable { paneModifier: Modifier ->
                        LazyColumn(
                            modifier = paneModifier.testTag("wide-entity-secondary").v2PageBelow(arrival),
                            state = secondaryListState,
                            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 24.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            secondaryItems()
                        }
                    }
                } else {
                    null
                }
            )
        }
    }
}

@Composable
internal fun V2PaginationErrorCard(
    palette: MobileV2Palette,
    error: PaginationFailure,
    loading: Boolean,
    onRetry: () -> Unit
) {
    val res = LocalContext.current.resources
    V2Card(palette) {
        Text(
            res.getString(R.string.entity_load_more_failed),
            color = palette.text,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() }
        )
        Text(
            paginationFailureText(error, res),
            color = palette.danger,
            fontSize = LedgerFont.label,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }
        )
        Spacer(Modifier.height(LedgerSpace.md))
        V2SecondaryButton(
            palette = palette,
            label = res.getString(R.string.entity_retry_load_more),
            onClick = onRetry,
            modifier = Modifier.fillMaxWidth(),
            busyLabel = res.getString(R.string.common_loading),
            busy = loading
        )
    }
}

@Composable
internal fun V2EntityHeroCard(
    palette: MobileV2Palette,
    entity: EntityDashboard,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit
) {
    // `semantics { }` 不是 composable（ADR-ARCH-272）：先取文本通道。
    val costMaskLook = ResourceTextLookup(LocalContext.current.resources)
    val res = LocalContext.current.resources
    val summary = entity.summary
    val displayedTokens = displayedTokenCount(tokenDisplayMode, summary.effectiveTokens, summary.cachedTokens)
    V2Card(
        palette = palette,
        contentPadding = PaddingValues(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(entityKindLabel(entity.entity.kind, costMaskLook), color = palette.blue, fontSize = LedgerFont.caption, fontWeight = FontWeight.Bold)
                Text(tokenDisplayMode.renderTokensLabel(LocalContext.current.resources), color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
            }
            V2TokenModeToggle(palette, tokenDisplayMode, onTokenDisplayModeChange)
        }
        Spacer(Modifier.height(4.dp))
        // 两个数落在同一条基线上。
        Row {
            Text(
                v2FormatTokens(displayedTokens),
                color = palette.text,
                style = LedgerType.numXL,
                modifier = Modifier.alignByBaseline()
            )
            Spacer(Modifier.weight(1f))
            val context = LocalContext.current
            val isCostMasked = LocalCostMaskEnabled.current
            val onToggleCostMask = LocalToggleCostMask.current
            val currency = LocalDashboardCurrency.current
            Column(
                horizontalAlignment = Alignment.End,
                modifier = Modifier
                    .alignBy(LastBaseline)
                    .heightIn(min = 48.dp)
                    .widthIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .toggleable(
                        value = isCostMasked,
                        role = Role.Switch,
                        onValueChange = { onToggleCostMask() }
                    )
                    .semantics {
                        contentDescription = costMaskAccessibilityDescription(isCostMasked, costMaskLook)
                        stateDescription = costMaskStateDescription(isCostMasked, costMaskLook)
                        onClick(costMaskActionLabel(isCostMasked, costMaskLook), null)
                    }
                    .padding(horizontal = 4.dp, vertical = 2.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(res.getString(R.string.entity_estimated_cost), color = palette.faint, fontSize = LedgerFont.caption)
                    Spacer(Modifier.width(4.dp))
                    V2IconSwap(
                        palette,
                        if (isCostMasked) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                        tint = palette.faint,
                        size = V2_ICON_TEXT
                    )
                }
                Text(v2FormatMoney(context, summary.totalCost, isCostMasked, currency), color = palette.text, fontSize = LedgerFont.subtitle, fontWeight = FontWeight.SemiBold)
            }
        }
        Text(
            comparisonKindText(entity.comparison).render(res),
            color = palette.faint,
            fontSize = LedgerFont.caption
        )
        Spacer(Modifier.height(6.dp))
        val isCompactHeight = isLandscapeOrCompactHeight(LocalConfiguration.current.screenHeightDp)
        V2TrendChart(
            palette = palette,
            comparison = entity.comparison,
            fallback = stats.trends,
            modifier = Modifier.fillMaxWidth().height(if (isCompactHeight) 100.dp else 142.dp),
            compact = false
        )
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            V2LineLegend(palette.blue, false, res.getString(R.string.entity_legend_current), palette)
            if (entity.comparison != null) V2LineLegend(palette.muted, true, res.getString(R.string.entity_legend_previous), palette)
        }
    }
}

@Composable
internal fun V2EntityContextCard(
    palette: MobileV2Palette,
    entity: EntityDashboard,
    tokenDisplayMode: TokenDisplayMode
) {
    val res = LocalContext.current.resources
    val visibleMachines = entity.composition.machines.take(4)
    val machineMaximum = visibleMachines.mapNotNull { v2CompositionTokens(it, tokenDisplayMode) }.maxOrNull() ?: 0L
    V2Card(palette) {
        Text(res.getString(R.string.entity_context), color = palette.text, fontWeight = FontWeight.SemiBold, fontSize = LedgerFont.body)
        Spacer(Modifier.height(8.dp))
        V2MetricRow {
            V2MiniMetric(
                res.getString(R.string.entity_active_days),
                res.getQuantityString(R.plurals.entity_active_days_value, pluralQuantity(entity.activity.activeDays), entity.activity.activeDays),
                palette,
                Modifier.weight(1f)
            )
            V2MetricDivider(palette)
            V2MiniMetric(res.getString(R.string.entity_peak), v2FormatTokens(entity.peak.tokens), palette, Modifier.weight(1f))
            V2MetricDivider(palette)
            V2MiniMetric(res.getString(R.string.entity_devices), v2FormatNumber(entity.composition.machines.size.toLong()), palette, Modifier.weight(1f))
        }
        V2EntityContextRow(palette, res.getString(R.string.entity_peak_time), entity.peak.bucket?.let { v2ShortDateTime(it, res) } ?: "—")
        V2EntityContextRow(palette, res.getString(R.string.entity_first_seen), v2ShortDateTime(entity.activity.firstSeenAt, res))
        V2EntityContextRow(palette, res.getString(R.string.entity_last_seen), v2ShortDateTime(entity.activity.lastSeenAt, res))
        V2RankedRows(palette, visibleMachines, identity = { it.value }) { _, machine ->
            val machineTokens = v2CompositionTokens(machine, tokenDisplayMode)
            V2EntityMachineRow(
                palette = palette,
                label = res.getString(R.string.entity_machine_label, machine.value),
                value = machineTokens?.let(::v2FormatTokens) ?: res.getString(R.string.common_unavailable),
                fraction = machineTokens?.let { normalizedDataBarFraction(it, machineMaximum) } ?: 0f
            )
        }
    }
}

@Composable
internal fun V2EntityContextRow(palette: MobileV2Palette, label: String, value: String) {
    HorizontalDivider(color = palette.divider)
    Row(Modifier.fillMaxWidth().heightIn(min = 42.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = palette.muted, fontSize = LedgerFont.caption, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(value, color = palette.text, fontSize = LedgerFont.caption, fontWeight = FontWeight.Medium)
    }
}

@Composable
internal fun V2EntityMachineRow(
    palette: MobileV2Palette,
    label: String,
    value: String,
    fraction: Float
) {
    val res = LocalContext.current.resources
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 42.dp)
            .v2DataBarBackground(palette, palette.green, fraction)
            .semantics(mergeDescendants = true) {
                contentDescription = listOf(label, value).joinToString(res.getString(R.string.a11y_list_separator))
            },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            label,
            color = palette.muted,
            fontSize = LedgerFont.caption,
            modifier = Modifier.weight(1f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        Spacer(Modifier.width(8.dp))
        Text(value, color = palette.text, fontSize = LedgerFont.caption, fontWeight = FontWeight.Medium)
    }
}

@Composable
internal fun V2EntityModelsCard(
    palette: MobileV2Palette,
    entity: EntityDashboard,
    tokenDisplayMode: TokenDisplayMode,
    onOpenModel: (String) -> Unit
) {
    val res = LocalContext.current.resources
    val visibleModels = entity.composition.models.take(8)
    val modelMaximum = visibleModels.mapNotNull { v2CompositionTokens(it, tokenDisplayMode) }.maxOrNull() ?: 0L
    V2Card(palette) {
        V2RankedRows(palette, visibleModels, identity = { it.value }, spacing = LedgerSpace.xs) { _, model ->
            val modelTokens = v2CompositionTokens(model, tokenDisplayMode)
            V2SourceRow(
                palette = palette,
                color = palette.violet,
                label = model.value,
                value = modelTokens?.let(::v2FormatTokens) ?: res.getString(R.string.common_unavailable),
                note = recordCountText(model.requests, res),
                barFraction = modelTokens?.let { normalizedDataBarFraction(it, modelMaximum) } ?: 0f,
                onClick = { onOpenModel(model.value) },
                accessibilityValue = modelTokens?.let {
                    res.getString(R.string.sources_tokens_accessibility, formatInteger(it), tokenDisplayMode.renderLabel(res))
                } ?: res.getString(R.string.entity_tokens_unavailable),
                accessibilityNote = recordCountText(model.requests, res)
            )
        }
    }
}

@Composable
internal fun V2PlainSectionHeader(palette: MobileV2Palette, title: String, subtitle: String) {
    Column(Modifier.fillMaxWidth().padding(top = 4.dp)) {
        Text(title, color = palette.text, fontSize = LedgerFont.subtitle, fontWeight = FontWeight.Medium, modifier = Modifier.semantics { heading() })
        Text(subtitle, color = palette.faint, fontSize = LedgerFont.caption)
    }
}

internal fun v2CompositionTokens(entry: CompositionEntry, mode: TokenDisplayMode): Long? {
    // 有效 Token 恒等于 输入+输出，不回退到 entry.tokens（与桌面/Rust/Supabase 口径一致）。
    return entry.effectiveTokens?.let { displayedTokenCount(mode, it, entry.cachedTokens) }
}

/** 分页失败原因 → 用户可见的一句（ADR-ARCH-374）。 */
internal fun paginationFailureText(error: PaginationFailure, res: android.content.res.Resources): String =
    when (error) {
        is PaginationFailure.Remote -> error.message
        is PaginationFailure.Local -> res.getString(error.messageRes, *error.args.toTypedArray())
        PaginationFailure.SessionChanged -> res.getString(R.string.pagination_session_changed)
        PaginationFailure.LoadMoreFailed -> res.getString(R.string.pagination_load_more_failed)
    }
