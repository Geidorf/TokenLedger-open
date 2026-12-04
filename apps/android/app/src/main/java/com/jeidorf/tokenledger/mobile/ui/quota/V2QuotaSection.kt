package com.jeidorf.tokenledger.mobile.ui.quota

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material3.Icon
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.QuotaProviderEnvelope
import com.jeidorf.tokenledger.mobile.QuotaUiState
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.orderedQuotaProvidersForFullDisplay
import com.jeidorf.tokenledger.mobile.quotaRecoveryActionRes
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2EmptyAction
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2EmptyState
import java.time.Instant
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import androidx.compose.ui.platform.LocalContext

internal fun LazyListScope.v2QuotaItems(
    palette: MobileV2Palette,
    quota: QuotaUiState,
    onRefresh: () -> Unit,
    dashboardLoading: Boolean,
    columns: Int = 1
) {
    item(key = "quota-heading", contentType = "heading") {
        Text(stringResource(R.string.quota_section_title), color = palette.text, style = LedgerType.titleM)
    }
    when (quota) {
        QuotaUiState.Loading -> item(key = "quota-loading", contentType = "status") {
            V2QuotaStateCard(
                palette,
                stringResource(R.string.quota_state_loading_title),
                stringResource(R.string.quota_state_loading_body)
            )
        }
        is QuotaUiState.Unsynced -> item(key = "quota-unsynced", contentType = "status") {
            V2QuotaStateCard(
                palette = palette,
                title = stringResource(R.string.quota_state_unsynced),
                body = stringResource(quota.notice.messageRes),
                actionLabel = quotaRecoveryActionRes(quota, refreshing = dashboardLoading)?.let { stringResource(it) },
                actionEnabled = !dashboardLoading,
                onAction = onRefresh
            )
        }
        is QuotaUiState.Unavailable -> item(key = "quota-unavailable", contentType = "status") {
            V2QuotaStateCard(
                palette = palette,
                title = stringResource(R.string.quota_state_unavailable),
                body = stringResource(quota.notice.messageRes),
                actionLabel = quotaRecoveryActionRes(quota, refreshing = dashboardLoading)?.let { stringResource(it) },
                actionEnabled = !dashboardLoading,
                onAction = onRefresh
            )
        }
        is QuotaUiState.Available -> {
            // 离线总状态已在顶栏说明；历史分组和窗口行各自保留语义与观测时间，
            // 不再在这里重复同一份缓存时间或把缓存误称为已更新。
            if (!quota.showingCachedData) item(key = "quota-transport", contentType = "status") {
                V2QuotaTransportLine(
                    palette = palette,
                    label = stringResource(R.string.quota_synced_label),
                    timestamp = v2ShortDateTime(quota.snapshot.generatedAt, LocalContext.current.resources),
                    refreshing = quota.refreshing || dashboardLoading,
                    onRefresh = onRefresh
                )
            }
            val providers = quota.snapshot.providers.orderedQuotaProvidersForFullDisplay()
            if (providers.isEmpty()) {
                item(key = "quota-empty", contentType = "status") {
                    V2EmptyState(
                        palette = palette,
                        icon = Icons.Default.Speed,
                        title = stringResource(R.string.quota_empty_title),
                        body = stringResource(R.string.quota_empty_body),
                        secondary = V2EmptyAction(
                            if (dashboardLoading) {
                                stringResource(R.string.common_refreshing)
                            } else {
                                stringResource(R.string.me_refresh)
                            },
                            enabled = !dashboardLoading,
                            onClick = onRefresh
                        )
                    )
                }
            } else {
                val now = Instant.ofEpochMilli(quota.evaluatedAtEpochMillis)
                val groups = groupQuotaProviders(providers, now, quota.showingCachedData)
                if (groups.attention.isNotEmpty()) {
                    item(key = "quota-attention-heading", contentType = "heading") {
                        V2QuotaGroupHeading(palette, QuotaDisplayGroup.Attention, groups.attention.size)
                    }
                    v2QuotaProviderRows(palette, "quota-attention", groups.attention, quota, initiallyExpanded = true, columns)
                }
                if (groups.available.isNotEmpty()) {
                    item(key = "quota-available-heading", contentType = "heading") {
                        V2QuotaGroupHeading(palette, QuotaDisplayGroup.Available, groups.available.size)
                    }
                    v2QuotaProviderRows(palette, "quota-available", groups.available, quota, initiallyExpanded = false, columns)
                }
                if (groups.history.isNotEmpty()) {
                    item(key = "quota-history", contentType = "quota-history") {
                        V2QuotaHistoryGroup(palette, groups.history, quota)
                    }
                }
            }
            quota.warning?.let { warning ->
                item(key = "quota-warning", contentType = "status") {
                    V2QuotaStateCard(
                        palette,
                        stringResource(R.string.quota_warning_title),
                        stringResource(warning.messageRes)
                    )
                }
            }
            val paceNow = Instant.ofEpochMilli(quota.evaluatedAtEpochMillis)
            val anyPaceLine = providers.any { provider ->
                quotaCapabilityTrustsTimeline(provider.capability) &&
                    provider.windows.any { quotaPaceRemainingFraction(it.windowMinutes, it.resetsAt, paceNow) != null }
            }
            if (anyPaceLine) item(key = "quota-pace-note", contentType = "note") {
                Text(
                    stringResource(R.string.quota_pace_note),
                    color = palette.muted,
                    style = LedgerType.meta,
                    modifier = Modifier.padding(horizontal = 2.dp)
                )
            }
        }
    }
}

/**
 * 一组额度卡。[columns] 为 2 时（平板横屏、手机横屏）每行并排两张，顶端对齐；
 * 单数时最后一张占左半，右半留空，不拉宽成整行。
 */
private fun LazyListScope.v2QuotaProviderRows(
    palette: MobileV2Palette,
    keyPrefix: String,
    providers: List<QuotaProviderEnvelope>,
    quota: QuotaUiState.Available,
    initiallyExpanded: Boolean,
    columns: Int
) {
    if (columns <= 1) {
        providers.forEach { provider ->
            item(key = "$keyPrefix-${provider.stableKey}", contentType = "quota-provider") {
                V2ProviderCard(palette, provider, quota, initiallyExpanded = initiallyExpanded)
            }
        }
        return
    }
    providers.chunked(columns).forEach { row ->
        item(key = "$keyPrefix-${row.joinToString("+") { it.stableKey }}", contentType = "quota-provider-row") {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
                row.forEach { provider ->
                    Box(Modifier.weight(1f)) {
                        V2ProviderCard(palette, provider, quota, initiallyExpanded = initiallyExpanded)
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
internal fun V2QuotaGroupHeading(
    palette: MobileV2Palette,
    group: QuotaDisplayGroup,
    count: Int
) {
    Text(
        stringResource(R.string.quota_group_heading, stringResource(group.labelRes), count),
        color = palette.text,
        style = LedgerType.titleS,
        modifier = Modifier.semantics { heading() }
    )
}

@Composable
internal fun V2QuotaHistoryGroup(
    palette: MobileV2Palette,
    providers: List<QuotaProviderEnvelope>,
    available: QuotaUiState.Available
) {
    var expanded by rememberSaveable { mutableStateOf(QUOTA_HISTORY_DEFAULT_EXPANDED) }
    val motion = ledgerMotionEnabled(palette.isEInk)
    val res = LocalContext.current.resources
    val latestObservedAt = latestQuotaObservedAt(providers)?.let { v2ShortDateTime(it, res) }
        ?: res.getString(R.string.quota_observed_unknown)
    // `semantics { }` 里不能调 composable：三个句子先算好（ADR-ARCH-272）。
    val expandedWord = res.getString(R.string.quota_history_expanded)
    val collapsedWord = res.getString(R.string.quota_history_collapsed)
    val historyA11y = res.getString(R.string.quota_history_a11y, providers.size, latestObservedAt)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = V2_TOUCH_TARGET)
                .clickable(role = Role.Button) { expanded = !expanded }
                .semantics {
                    heading()
                    // `semantics { }` 不是 composable 上下文（ADR-ARCH-272）。
                    stateDescription = if (expanded) expandedWord else collapsedWord
                    contentDescription = historyA11y
                },
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    res.getString(R.string.quota_history_title, providers.size),
                    color = palette.text,
                    style = LedgerType.titleS
                )
                Text(
                    res.getString(R.string.quota_last_observed_at, latestObservedAt),
                    color = palette.muted,
                    style = LedgerType.meta
                )
            }
            Icon(
                imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                contentDescription = null,
                tint = palette.blue
            )
        }
        AnimatedVisibility(
            visible = expanded,
            enter = expandVertically(ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion)) +
                fadeIn(ledgerTween(LedgerMotion.STANDARD_MILLIS, motion)),
            exit = shrinkVertically(ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion)) +
                fadeOut(ledgerTween(LedgerMotion.FAST_MILLIS, motion))
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                providers.forEach { provider ->
                    V2ProviderCard(palette, provider, available, initiallyExpanded = false)
                }
            }
        }
    }
}

