package com.jeidorf.tokenledger.mobile.ui.ambient

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jeidorf.tokenledger.mobile.AmbientFont
import com.jeidorf.tokenledger.mobile.AmbientRenderProfile
import com.jeidorf.tokenledger.mobile.AmbientRhythmSeries
import com.jeidorf.tokenledger.mobile.AmbientViewportPolicy
import com.jeidorf.tokenledger.mobile.ChartStyle
import com.jeidorf.tokenledger.mobile.DailyQuoteSnapshot
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.DeltaPresentation
import com.jeidorf.tokenledger.mobile.DeltaTone
import com.jeidorf.tokenledger.mobile.FillPolicy
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalLedgerNow
import com.jeidorf.tokenledger.mobile.LowPowerPolicy
import com.jeidorf.tokenledger.mobile.MINUS_SIGN
import com.jeidorf.tokenledger.mobile.ProgressStyle
import com.jeidorf.tokenledger.mobile.QuotaProviderEnvelope
import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.QuotaUiState
import com.jeidorf.tokenledger.mobile.QuotaWindowSnapshot
import com.jeidorf.tokenledger.mobile.RefreshCadence
import com.jeidorf.tokenledger.mobile.SmoothCurvePoint
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TABULAR_NUMERALS
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.addSmoothCurve
import com.jeidorf.tokenledger.mobile.comparisonKindPresentation
import com.jeidorf.tokenledger.mobile.dailyQuoteFor
import com.jeidorf.tokenledger.mobile.deltaPresentation
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.drawableProgressWindows
import com.jeidorf.tokenledger.mobile.effectiveQuotaProgressPresentation
import com.jeidorf.tokenledger.mobile.groupedQuotaWindowsForDisplay
import com.jeidorf.tokenledger.mobile.orderedQuotaProvidersForDisplay
import com.jeidorf.tokenledger.mobile.paddedChartMaximum
import com.jeidorf.tokenledger.mobile.quotaAvailableAccessibilityLabel
import com.jeidorf.tokenledger.mobile.quotaProgressWindowsForDisplay
import com.jeidorf.tokenledger.mobile.quotaWindowAccessibilityDescription
import com.jeidorf.tokenledger.mobile.rankedQuotaWindowsForDisplay
import com.jeidorf.tokenledger.mobile.ui.charts.V2HeatmapChart
import com.jeidorf.tokenledger.mobile.ui.charts.V2LineLegend
import com.jeidorf.tokenledger.mobile.ui.charts.V2TrendChart
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.tokenModeToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.v2CacheHit
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatMoney
import com.jeidorf.tokenledger.mobile.ui.foundation.v2FormatPercent
import com.jeidorf.tokenledger.mobile.ui.foundation.quotaReasonText
import com.jeidorf.tokenledger.mobile.ui.foundation.render
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ResetLabel
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime
import com.jeidorf.tokenledger.mobile.ui.hero.V2MetricDivider
import com.jeidorf.tokenledger.mobile.ui.hero.V2MiniMetric
import com.jeidorf.tokenledger.mobile.ui.quota.v2QuotaStatusColor
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import com.jeidorf.tokenledger.mobile.renderCompactWindowLabel
import com.jeidorf.tokenledger.mobile.renderDisplayName
import com.jeidorf.tokenledger.mobile.renderLabel
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

// 环境屏（Ambient）里的额度组件：环形、聚合簇、面板、行、进度轨、新鲜度与条卡。
//
// 从 `V2AmbientComponents.kt`（1,278 行）拆出。这些组件只画额度——与 token 块、节奏图、
// 对比表、水印互不相干；拆开后「改额度在环境屏上的样子」只需打开这一个文件。
//
// 同包 internal 组件之间不需要 import，调用方零改动。

/**
 * 单个额度窗口的 220° 半环仪表盘。
 *
 * [emphasized] 为 true 时（额度墙档）放开字号上限并加厚描边。
 */
@Composable
internal fun V2AmbientQuotaRing(
    palette: MobileV2Palette,
    provider: QuotaProviderEnvelope,
    window: QuotaWindowSnapshot,
    forceStale: Boolean,
    profile: AmbientRenderProfile,
    modifier: Modifier,
    emphasized: Boolean = false
) {
    val dithered = profile.progressStyle == ProgressStyle.DitheredRing
    val now = LocalLedgerNow.current()
    val res = LocalContext.current.resources
    val presentation = effectiveQuotaProgressPresentation(provider, window, now, forceStale)
    val providerName = provider.renderDisplayName(res)
    val remainingFraction = presentation.availableFraction
    val status = presentation.status
    val statusText = status.renderLabel(res)
    val valueText = presentation.availablePercent?.let { "$it%" } ?: statusText
    val accent = if (status == QuotaProviderStatus.Ok) {
        palette.blue
    } else {
        v2QuotaStatusColor(palette, status)
    }
    val displayName = remember(providerName, emphasized) {
        when {
            emphasized -> providerName
            providerName.contains("claude", ignoreCase = true) -> "Claude"
            providerName.contains("codex", ignoreCase = true) -> "Codex"
            else -> providerName.substringBefore(' ').take(12)
        }
    }
    val compactWindowLabel = remember(
        providerName,
        window.windowId,
        window.windowLabel,
        window.windowMinutes
    ) {
        window.renderCompactWindowLabel(res, providerName)
    }
    BoxWithConstraints(
        modifier = modifier.semantics {
            contentDescription = quotaWindowAccessibilityDescription(
                providerName = providerName,
                windowLabel = compactWindowLabel,
                statusLabel = statusText,
                valueLabel = presentation.availablePercent?.let { quotaAvailableAccessibilityLabel(it, ResourceTextLookup(res)) },
                resetLabel = v2ResetLabel(window.resetsAt, res),
                observedLabel = v2ShortDateTime(window.observedAt, res),
                res = res
            )
        }
    ) {
        val gaugeSize = minOf(maxHeight * 0.68f, maxWidth * 0.78f).coerceAtLeast(1.dp)
        val labelTextSize = (gaugeSize.value * 0.095f)
            .coerceIn(7f, if (emphasized) 14f else 9f).sp
        val percentTextSize = (gaugeSize.value * 0.25f)
            .coerceIn(18f, if (emphasized) 56f else 28f).sp
        val statusValueTextSize = (gaugeSize.value * 0.14f)
            .coerceIn(10f, if (emphasized) 24f else 15f).sp
        val detailTextSize = (gaugeSize.value * 0.085f)
            .coerceIn(7f, if (emphasized) 12f else 9f).sp
        val verticalGap = (gaugeSize * 0.035f).coerceIn(2.dp, 5.dp)
        Column(
            modifier = Modifier
                .fillMaxSize()
                .align(Alignment.Center),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Text(
                "$displayName · $compactWindowLabel",
                color = palette.muted,
                fontSize = labelTextSize,
                lineHeight = (labelTextSize.value * 1.15f).sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(0.92f)
            )
            Spacer(Modifier.height(verticalGap))
            Box(
                Modifier.size(gaugeSize),
                contentAlignment = Alignment.Center
            ) {
                Spacer(
                    modifier = Modifier
                        .fillMaxSize()
                        .drawWithCache {
                            val minDimension = size.minDimension.coerceAtLeast(1f)
                            val strokeWidth = minDimension * if (dithered) 0.085f else 0.055f
                            val cap = if (dithered) StrokeCap.Butt else StrokeCap.Round
                            val dashEffect = if (dithered) {
                                PathEffect.dashPathEffect(floatArrayOf(strokeWidth * 1.1f, strokeWidth * 1.45f))
                            } else null
                            val trackStroke = Stroke(
                                width = strokeWidth,
                                cap = cap,
                                pathEffect = dashEffect
                            )
                            val progressStroke = Stroke(
                                width = strokeWidth,
                                cap = cap
                            )
                            val inset = minDimension * 0.09f
                            val diameter = (minDimension - inset * 2f).coerceAtLeast(1f)
                            val arcSize = Size(diameter, diameter)
                            val topLeft = Offset((size.width - diameter) / 2f, (size.height - diameter) / 2f)
                            val trackColor = if (palette.isEInk) palette.faint else palette.divider

                            onDrawBehind {
                                drawArc(
                                    color = trackColor,
                                    startAngle = 70f,
                                    sweepAngle = 220f,
                                    useCenter = false,
                                    topLeft = topLeft,
                                    size = arcSize,
                                    style = trackStroke
                                )
                                remainingFraction?.let { safeFraction ->
                                    drawArc(
                                        color = accent,
                                        startAngle = 70f,
                                        sweepAngle = 220f * safeFraction,
                                        useCenter = false,
                                        topLeft = topLeft,
                                        size = arcSize,
                                        style = progressStroke
                                    )
                                }
                            }
                        }
                )
                Text(
                    valueText,
                    color = accent,
                    fontSize = if (remainingFraction == null) statusValueTextSize else percentTextSize,
                    lineHeight = if (remainingFraction == null) statusValueTextSize else percentTextSize,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.align(Alignment.Center)
                )
                Text(
                    when {
                        status == QuotaProviderStatus.Ok ->
                            stringResource(R.string.ambient_quota_available)
                        status == QuotaProviderStatus.Stale ->
                            stringResource(R.string.ambient_quota_history)
                        else -> stringResource(R.string.ambient_quota_status)
                    },
                    color = if (status == QuotaProviderStatus.Ok) palette.muted else accent,
                    fontSize = detailTextSize,
                    lineHeight = detailTextSize,
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = gaugeSize * 0.16f)
                )
            }
            Spacer(Modifier.height(verticalGap))
            Text(
                when (status) {
                    QuotaProviderStatus.Ok -> v2ResetLabel(window.resetsAt, res)
                    QuotaProviderStatus.Stale -> stringResource(
                        R.string.ambient_quota_history_updated,
                        v2ShortDateTime(window.observedAt, res)
                    )
                    else -> stringResource(
                        R.string.ambient_quota_status_updated,
                        statusText,
                        v2ShortDateTime(window.observedAt, res)
                    )
                },
                color = if (status == QuotaProviderStatus.Ok) palette.faint else accent,
                fontSize = detailTextSize,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
internal fun V2AmbientQuotaCluster(
    palette: MobileV2Palette,
    state: DashboardUiState,
    profile: AmbientRenderProfile,
    policy: LowPowerPolicy,
    modifier: Modifier
) {
    val quota = state.quota as? QuotaUiState.Available
    val providers = quota?.snapshot?.providers.orEmpty()
    val allWindows = quotaProgressWindowsForDisplay(providers, Int.MAX_VALUE)
    val windows = allWindows.take(policy.visibleQuotaWindowLimit.coerceIn(0, 2))
    val hiddenWindows = allWindows.size - windows.size
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (hiddenWindows > 0) {
                    stringResource(R.string.ambient_quota_label_hidden, hiddenWindows)
                } else {
                    stringResource(R.string.ambient_quota_label)
                },
                color = palette.faint,
                fontSize = AmbientFont.micro,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.8.sp
            )
            Spacer(Modifier.weight(1f))
        }
        Spacer(Modifier.height(8.dp))
        if (windows.isEmpty()) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
                Text(
                    stringResource(R.string.ambient_quota_pending),
                    color = palette.muted,
                    fontSize = AmbientFont.title
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    stringResource(R.string.ambient_quota_unsynced_note),
                    color = palette.faint,
                    fontSize = AmbientFont.small
                )
            }
        } else if (profile.progressStyle == ProgressStyle.Ring ||
            profile.progressStyle == ProgressStyle.DitheredRing
        ) {
            Row(
                Modifier.fillMaxWidth().weight(1f),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                windows.forEach { (provider, window) ->
                    V2AmbientQuotaRing(
                        palette = palette,
                        provider = provider,
                        window = window,
                        forceStale = quota?.showingCachedData == true,
                        profile = profile,
                        modifier = Modifier.fillMaxHeight().weight(1f)
                    )
                }
            }
        } else {
            Column(
                Modifier.fillMaxWidth().weight(1f),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                windows.forEach { (provider, window) ->
                    V2AmbientQuotaRow(
                        palette = palette,
                        provider = provider,
                        window = window,
                        forceStale = quota?.showingCachedData == true,
                        profile = profile,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun V2AmbientQuotaBoard(
    palette: MobileV2Palette,
    state: DashboardUiState,
    profile: AmbientRenderProfile,
    limit: Int,
    columns: Int,
    modifier: Modifier = Modifier
) {
    val quota = state.quota
    if (quota !is QuotaUiState.Available) {
        val message = when (quota) {
            is QuotaUiState.Unsynced -> stringResource(quota.notice.messageRes)
            is QuotaUiState.Unavailable -> stringResource(quota.notice.messageRes)
            else -> stringResource(R.string.ambient_quota_loading)
        }
        Column(modifier) {
            Text(message, color = palette.text, fontSize = AmbientFont.label)
            Text(
                stringResource(R.string.ambient_quota_unsynced_note),
                color = palette.faint,
                fontSize = AmbientFont.body
            )
        }
        return
    }
    val res = LocalContext.current.resources
    val providers = remember(quota.snapshot) {
        quota.snapshot.providers.orderedQuotaProvidersForDisplay()
    }
    val entries = remember(quota.snapshot, limit) {
        if (limit == Int.MAX_VALUE) {
            quota.snapshot.providers.groupedQuotaWindowsForDisplay()
        } else {
            quota.snapshot.providers.rankedQuotaWindowsForDisplay()
        }
    }
    val budget = if (limit <= 0) 0 else limit
    val shown = entries.take(budget)
    val hidden = entries.size - shown.size
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (entries.isEmpty()) {
            Text(
                stringResource(R.string.ambient_quota_empty),
                color = palette.text,
                fontSize = AmbientFont.label
            )
            Text(
                stringResource(R.string.ambient_quota_unsynced_note),
                color = palette.faint,
                fontSize = AmbientFont.body
            )
        } else {
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                maxItemsInEachRow = columns.coerceAtLeast(1)
            ) {
                val fraction = if (columns >= 2) 0.485f else 1f
                shown.forEach { (provider, window) ->
                    V2AmbientQuotaRow(
                        palette = palette,
                        provider = provider,
                        window = window,
                        forceStale = quota.showingCachedData,
                        profile = profile,
                        modifier = Modifier.fillMaxWidth(fraction)
                    )
                }
            }
        }
        if (hidden > 0) {
            Text(
                stringResource(R.string.ambient_quota_hidden_windows, hidden),
                color = palette.muted,
                fontSize = AmbientFont.body
            )
        }
        providers.filter { it.drawableProgressWindows().isEmpty() }.forEach { provider ->
            Text(
                "${provider.renderDisplayName(res)} · ${quotaReasonText(provider.reasonCode, provider.scope).render(res)}",
                color = palette.faint,
                fontSize = AmbientFont.body
            )
        }
    }
}

@Composable
internal fun V2AmbientQuotaRow(
    palette: MobileV2Palette,
    provider: QuotaProviderEnvelope,
    window: QuotaWindowSnapshot,
    forceStale: Boolean,
    profile: AmbientRenderProfile,
    modifier: Modifier = Modifier
) {
    val res = LocalContext.current.resources
    val presentation = effectiveQuotaProgressPresentation(
        provider = provider,
        window = window,
        now = LocalLedgerNow.current(),
        forceStale = forceStale
    )
    val providerName = provider.renderDisplayName(res)
    val status = presentation.status
    val statusText = status.renderLabel(res)
    val remainingFraction = presentation.availableFraction
    val valueText = presentation.availablePercent?.let { "$it%" } ?: statusText
    val accent = if (status == QuotaProviderStatus.Ok) {
        palette.blue
    } else {
        v2QuotaStatusColor(palette, status)
    }
    val windowLabel = remember(
        providerName,
        window.windowId,
        window.windowLabel,
        window.windowMinutes
    ) {
        window.renderCompactWindowLabel(res, providerName)
    }
    val shape = RoundedCornerShape(profile.cornerRadiusDp.dp)
    val mono = if (profile.useMonospaceNumerals) FontFamily.Monospace else FontFamily.Default
    Column(
        modifier
            .clip(shape)
            .then(
                if (profile.fillPolicy == FillPolicy.Outline) {
                    Modifier.border(profile.strokeWidthDp.dp, palette.divider, shape)
                } else {
                    Modifier.background(palette.surface)
                }
            )
            .padding(10.dp)
            .semantics {
                contentDescription = quotaWindowAccessibilityDescription(
                    providerName = providerName,
                    windowLabel = windowLabel,
                    statusLabel = statusText,
                    valueLabel = presentation.availablePercent?.let { quotaAvailableAccessibilityLabel(it, ResourceTextLookup(res)) },
                    resetLabel = v2ResetLabel(window.resetsAt, res),
                    observedLabel = v2ShortDateTime(window.observedAt, res),
                    res = res
                )
            },
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "$providerName · $windowLabel",
                color = palette.text,
                fontSize = AmbientFont.bodyLarge,
                fontFamily = mono,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Text(
                valueText,
                color = if (status == QuotaProviderStatus.Ok) palette.text else accent,
                fontSize = AmbientFont.title,
                fontWeight = FontWeight.Bold,
                fontFamily = mono
            )
        }
        if (remainingFraction != null) {
            V2AmbientProgressTrack(
                palette = palette,
                fraction = remainingFraction,
                accent = accent,
                profile = profile,
                modifier = Modifier.fillMaxWidth()
            )
        }
        Text(
            when (status) {
                QuotaProviderStatus.Ok -> v2ResetLabel(window.resetsAt, res)
                QuotaProviderStatus.Stale ->
                    res.getString(
                        R.string.ambient_quota_history_updated,
                        v2ShortDateTime(window.observedAt, res)
                    )
                else -> res.getString(
                    R.string.ambient_quota_status_updated,
                    statusText,
                    v2ShortDateTime(window.observedAt, res)
                )
            },
            color = if (status == QuotaProviderStatus.Ok) palette.faint else accent,
            fontSize = AmbientFont.small,
            style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS)
        )
    }
}

@Composable
internal fun V2AmbientProgressTrack(
    palette: MobileV2Palette,
    fraction: Float,
    accent: Color,
    profile: AmbientRenderProfile,
    modifier: Modifier = Modifier
) {
    val safe = fraction.coerceIn(0f, 1f)
    if (profile.progressStyle == ProgressStyle.CharTrack) {
        val cells = 16
        val filled = Math.round(safe * cells).coerceIn(0, cells)
        Text(
            "[" + "█".repeat(filled) + "░".repeat(cells - filled) + "]",
            color = palette.text,
            fontSize = AmbientFont.bodyLarge,
            fontFamily = FontFamily.Monospace,
            maxLines = 1,
            modifier = modifier
        )
        return
    }
    LinearProgressIndicator(
        progress = { safe },
        modifier = modifier
            .height(if (palette.isEInk) 6.dp else 5.dp)
            .clip(RoundedCornerShape(999.dp)),
        color = accent,
        trackColor = if (palette.isEInk) Color(0xFFE0E0E0) else palette.raised
    )
}

@Composable
internal fun V2AmbientQuotaFreshnessLine(
    palette: MobileV2Palette,
    state: DashboardUiState,
    profile: AmbientRenderProfile,
    modifier: Modifier = Modifier
) {
    val quota = state.quota as? QuotaUiState.Available
    val res = LocalContext.current.resources
    val summary = quota?.snapshot?.providers
        ?.orderedQuotaProvidersForDisplay()
        ?.joinToString(" · ") { provider ->
            val name = provider.renderDisplayName(res).substringBefore(' ')
            val observedAt = provider.windows.maxOfOrNull { it.observedAt }
            "$name ${v2ShortDateTime(observedAt, res)}"
        }
        ?: res.getString(R.string.ambient_quota_pending)
    Text(
        res.getString(R.string.ambient_quota_updated, summary),
        color = palette.muted,
        fontSize = AmbientFont.small,
        style = TextStyle(fontFeatureSettings = TABULAR_NUMERALS),
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier
    )
}

@Composable
internal fun V2AmbientQuotaBarCard(
    palette: MobileV2Palette,
    provider: QuotaProviderEnvelope,
    window: QuotaWindowSnapshot,
    forceStale: Boolean,
    profile: AmbientRenderProfile,
    modifier: Modifier
) {
    val res = LocalContext.current.resources
    val presentation = effectiveQuotaProgressPresentation(
        provider = provider,
        window = window,
        now = LocalLedgerNow.current(),
        forceStale = forceStale
    )
    val providerName = provider.renderDisplayName(res)
    val status = presentation.status
    val statusText = status.renderLabel(res)
    val remainingFraction = presentation.availableFraction
    val valueText = presentation.availablePercent?.let { "$it%" } ?: statusText
    val accent = if (status == QuotaProviderStatus.Ok) {
        palette.blue
    } else {
        v2QuotaStatusColor(palette, status)
    }
    val label = "${providerName.substringBefore(' ')} · ${window.renderCompactWindowLabel(res, providerName)}"
    Column(
        modifier
            .clip(RoundedCornerShape(profile.cornerRadiusDp.dp))
            .background(palette.surface)
            .border(profile.strokeWidthDp.dp, palette.divider, RoundedCornerShape(profile.cornerRadiusDp.dp))
            .padding(16.dp)
            .semantics {
                contentDescription = quotaWindowAccessibilityDescription(
                    providerName = providerName,
                    windowLabel = window.renderCompactWindowLabel(res, providerName),
                    statusLabel = statusText,
                    valueLabel = presentation.availablePercent?.let { quotaAvailableAccessibilityLabel(it, ResourceTextLookup(res)) },
                    resetLabel = v2ResetLabel(window.resetsAt, res),
                    observedLabel = v2ShortDateTime(window.observedAt, res),
                    res = res
                )
            },
        verticalArrangement = Arrangement.Center
    ) {
        Text(label, color = palette.muted, fontSize = AmbientFont.label, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(8.dp))
        Text(
            valueText,
            color = accent,
            fontSize = if (remainingFraction == null) AmbientFont.numeral else AmbientFont.display,
            lineHeight = if (remainingFraction == null) 28.sp else 42.sp,
            fontWeight = FontWeight.Bold
        )
        if (remainingFraction != null) {
            Spacer(Modifier.height(12.dp))
            LinearProgressIndicator(
                progress = { remainingFraction },
                modifier = Modifier.fillMaxWidth().height(12.dp).clip(RoundedCornerShape(999.dp)),
                color = accent,
                trackColor = palette.raised
            )
        }
        Spacer(Modifier.height(8.dp))
        Text(
            when (status) {
                QuotaProviderStatus.Ok -> v2ResetLabel(window.resetsAt, res)
                QuotaProviderStatus.Stale ->
                    res.getString(
                        R.string.ambient_quota_history_updated,
                        v2ShortDateTime(window.observedAt, res)
                    )
                else -> res.getString(
                    R.string.ambient_quota_status_updated,
                    statusText,
                    v2ShortDateTime(window.observedAt, res)
                )
            },
            color = if (status == QuotaProviderStatus.Ok) palette.faint else accent,
            fontSize = AmbientFont.body,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
    }
}
