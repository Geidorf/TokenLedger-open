package com.jeidorf.tokenledger.mobile.ui.quota

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import com.jeidorf.tokenledger.mobile.toolChartSlot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalLedgerNow
import com.jeidorf.tokenledger.mobile.QuotaCardWindowPresentation
import com.jeidorf.tokenledger.mobile.QuotaDisplayValue
import com.jeidorf.tokenledger.mobile.QuotaProviderEnvelope
import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.QuotaScope
import com.jeidorf.tokenledger.mobile.QuotaSource
import com.jeidorf.tokenledger.mobile.QuotaUiState
import com.jeidorf.tokenledger.mobile.QuotaWindowStatus
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.quotaProviderCanonicalName
import com.jeidorf.tokenledger.mobile.quotaCacheTimestamp
import com.jeidorf.tokenledger.mobile.quotaCardPresentation
import com.jeidorf.tokenledger.mobile.quotaFullTimestamp
import com.jeidorf.tokenledger.mobile.quotaRecoveryGuide
import com.jeidorf.tokenledger.mobile.quotaSeverityForFraction
import com.jeidorf.tokenledger.mobile.QuotaProviderHeadline
import com.jeidorf.tokenledger.mobile.quotaValueLabel
import com.jeidorf.tokenledger.mobile.quotaWindowAccessibilityDescription
import com.jeidorf.tokenledger.mobile.renderDisplayName
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.renderWindowLabel
import com.jeidorf.tokenledger.mobile.ui.controls.V2SourceTile
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2BadgeTone
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2StableChoiceText
import com.jeidorf.tokenledger.mobile.ui.foundation.V2StatusBadge
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_CONTROL_HEIGHT
import com.jeidorf.tokenledger.mobile.ui.foundation.quotaReasonText
import com.jeidorf.tokenledger.mobile.ui.foundation.render
import com.jeidorf.tokenledger.mobile.ui.foundation.v2ShortDateTime
import java.time.Instant
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.QuotaValueText
import com.jeidorf.tokenledger.mobile.quotaValueText
import com.jeidorf.tokenledger.mobile.render
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

@Composable
internal fun V2ProviderCard(
    palette: MobileV2Palette,
    provider: QuotaProviderEnvelope,
    available: QuotaUiState.Available,
    initiallyExpanded: Boolean = false
) {
    var expanded by rememberSaveable(provider.stableKey) { mutableStateOf(initiallyExpanded) }
    val motion = ledgerMotionEnabled(palette.isEInk)
    val now = Instant.ofEpochMilli(available.evaluatedAtEpochMillis)
    val presentation = quotaCardPresentation(provider, now, available.showingCachedData)
    val androidRes = LocalContext.current.resources
    val providerName = provider.renderDisplayName(androidRes)
    val largeText = LocalDensity.current.fontScale >= 1.5f
    // 历史组标题已说明全局状态；历史窗口在行内各自说明状态和观测时间。
    // 只有混合、授权或错误等不能由窗口行概括的来源状态才显示卡片徽标。
    val showProviderHeadline = presentation.headline !is QuotaProviderHeadline.Historical &&
        presentation.headline !is QuotaProviderHeadline.CachedSnapshot
    V2Card(palette) {
        val badgeTone = when (presentation.status) {
            QuotaProviderStatus.Ok -> V2BadgeTone.Positive
            QuotaProviderStatus.AuthRequired -> V2BadgeTone.Warning
            QuotaProviderStatus.Error -> V2BadgeTone.Danger
            QuotaProviderStatus.Stale -> V2BadgeTone.Warning
            QuotaProviderStatus.Unsupported -> V2BadgeTone.Neutral
        }
        if (largeText) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    providerName, color = palette.text, style = LedgerType.titleM,
                    modifier = Modifier.semantics { heading() },
                    maxLines = Int.MAX_VALUE
                )
                if (showProviderHeadline) V2StatusBadge(
                    palette = palette,
                    label = presentation.headline.renderLabel(androidRes),
                    tone = badgeTone
                )
                TextButton(
                    onClick = { expanded = !expanded },
                    modifier = Modifier.align(Alignment.End).heightIn(min = V2_CONTROL_HEIGHT)
                        .semantics {
                            stateDescription = if (expanded) {
                                androidRes.getString(R.string.quota_details_expanded)
                            } else {
                                androidRes.getString(R.string.quota_details_collapsed)
                            }
                            contentDescription = androidRes.getString(R.string.quota_provider_details_aria, providerName)
                        }
                ) {
                    V2StableChoiceText(
                        listOf(androidRes.getString(R.string.quota_details_action), androidRes.getString(R.string.quota_collapse_action)),
                        if (expanded) androidRes.getString(R.string.quota_collapse_action) else androidRes.getString(R.string.quota_details_action),
                        TextStyle(fontSize = LedgerFont.label, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center), palette.blue
                    )
                }
            }
        } else {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                // 图块按规范名取字与配色（Codex → Cd），和来源页同一工具一致；显示名带“订阅额度”等后缀、
                // 来源 ID 带连字符（codex-app-server → CA），都不适合取字。
                val tileName = quotaProviderCanonicalName(provider.providerId) ?: providerName
                V2SourceTile(palette, tileName, palette.tokens.chartSlot(toolChartSlot(tileName)))
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        providerName, color = palette.text, style = LedgerType.titleM,
                        modifier = Modifier.semantics { heading() },
                        maxLines = 2, overflow = TextOverflow.Ellipsis
                    )
                    if (showProviderHeadline) V2StatusBadge(
                        palette = palette,
                        label = presentation.headline.renderLabel(androidRes),
                        tone = badgeTone
                    )
                }
                Spacer(Modifier.width(8.dp))
                TextButton(
                    onClick = { expanded = !expanded },
                    modifier = Modifier.width(maxOf(64f, 48f * LocalDensity.current.fontScale).dp).heightIn(min = V2_CONTROL_HEIGHT)
                        .semantics {
                            stateDescription = if (expanded) {
                                androidRes.getString(R.string.quota_details_expanded)
                            } else {
                                androidRes.getString(R.string.quota_details_collapsed)
                            }
                            contentDescription = androidRes.getString(R.string.quota_provider_details_aria, providerName)
                        }
                ) {
                    V2StableChoiceText(
                        listOf(androidRes.getString(R.string.quota_details_action), androidRes.getString(R.string.quota_collapse_action)),
                        if (expanded) androidRes.getString(R.string.quota_collapse_action) else androidRes.getString(R.string.quota_details_action),
                        TextStyle(fontSize = LedgerFont.label, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center), palette.blue
                    )
                }
            }
        }
        presentation.windows.forEachIndexed { index, window ->
            if (index > 0) HorizontalDivider(color = palette.divider)
            V2ProviderWindowRow(palette, provider, window)
        }
        if (provider.windows.isEmpty() || (provider.status != QuotaProviderStatus.Ok &&
            provider.reasonCode !in setOf(null, "observation_stale", "reset_elapsed"))) {
            val reason = if (provider.reasonCode == "upstream_unavailable" && provider.scope != QuotaScope.ApiOrganization) androidRes.getString(R.string.quota_source_unavailable) else quotaReasonText(provider.reasonCode, provider.scope).render(androidRes)
            Text(reason, color = palette.muted, fontSize = LedgerFont.label)
            Text(quotaRecoveryGuide(provider).render(androidRes), color = palette.muted, fontSize = LedgerFont.label)
        }
        AnimatedVisibility(
            visible = expanded,
            enter = expandVertically(ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion)) +
                fadeIn(ledgerTween(LedgerMotion.STANDARD_MILLIS, motion)),
            exit = shrinkVertically(ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion)) +
                fadeOut(ledgerTween(LedgerMotion.FAST_MILLIS, motion))
        ) {
            Column {
                HorizontalDivider(color = palette.divider)
                V2QuotaProviderDetails(palette, provider, available)
            }
        }
    }
}

@Composable
internal fun V2QuotaProviderDetails(palette: MobileV2Palette, provider: QuotaProviderEnvelope, available: QuotaUiState.Available) {
    val androidRes = LocalContext.current.resources
    val providerName = provider.renderDisplayName(androidRes)
    var diagnosticsExpanded by rememberSaveable(provider.providerId) { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .clip(RoundedCornerShape(LedgerRadius.md))
            .background(if (palette.isEInk) Color.Transparent else palette.surfaceContainerHigh)
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        if (provider.status != QuotaProviderStatus.Ok &&
            provider.reasonCode !in setOf(null, "observation_stale", "reset_elapsed") && provider.windows.isNotEmpty()) {
            val reason = if (provider.reasonCode == "upstream_unavailable" && provider.scope != QuotaScope.ApiOrganization) androidRes.getString(R.string.quota_source_unavailable) else quotaReasonText(provider.reasonCode, provider.scope).render(androidRes)
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (palette.isEInk) Color.Transparent else palette.surfaceContainer)
                    .then(if (palette.isEInk) Modifier.border(1.dp, palette.divider, RoundedCornerShape(8.dp)) else Modifier)
                    .padding(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(reason, color = palette.amber, fontSize = LedgerFont.label, fontWeight = FontWeight.Medium)
                Text(quotaRecoveryGuide(provider).render(androidRes), color = palette.muted, fontSize = LedgerFont.caption)
            }
        }
        provider.reasonCode?.let { reasonCode ->
            Text(androidRes.getString(R.string.quota_reason, quotaReasonText(reasonCode, provider.scope).render(androidRes)), color = palette.amber, fontSize = LedgerFont.caption)
        }
        TextButton(
            onClick = { diagnosticsExpanded = !diagnosticsExpanded },
            modifier = Modifier.heightIn(min = 36.dp)
        ) {
            Text(
                if (diagnosticsExpanded) androidRes.getString(R.string.quota_diagnostics_hide) else androidRes.getString(R.string.quota_diagnostics_show),
                color = palette.blue,
                fontSize = LedgerFont.label,
                fontWeight = FontWeight.Medium
            )
        }
        if (diagnosticsExpanded) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (palette.isEInk) Color.Transparent else palette.surfaceContainer)
                    .padding(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text("${provider.scope.render(androidRes)} · ${provider.capability.render(androidRes)}", color = palette.muted, fontSize = LedgerFont.caption)
                Text(androidRes.getString(R.string.quota_cloud_projection, quotaFullTimestamp(available.snapshot.generatedAt) ?: androidRes.getString(R.string.common_unknown)), color = palette.muted, fontSize = LedgerFont.caption)
                Text(androidRes.getString(R.string.quota_local_cache, quotaCacheTimestamp(available.savedAtEpochMillis) ?: androidRes.getString(R.string.common_unknown)), color = palette.muted, fontSize = LedgerFont.caption)
                provider.windows.forEach { window ->
                    Text(window.renderWindowLabel(androidRes, providerName), color = palette.text, fontSize = LedgerFont.caption, fontWeight = FontWeight.Medium)
                    val sourceLabel = when (window.source) {
                        QuotaSource.OfficialApi -> androidRes.getString(R.string.quota_source_official_api)
                        QuotaSource.LocalAuthorized -> androidRes.getString(R.string.quota_source_local_authorized)
                        QuotaSource.Manual -> androidRes.getString(R.string.quota_source_manual)
                    }
                    Text(
                        androidRes.getString(R.string.quota_source_prefix, sourceLabel),
                        color = palette.muted,
                        fontSize = LedgerFont.caption
                    )
                    Text(androidRes.getString(R.string.quota_observed_at, quotaFullTimestamp(window.observedAt) ?: androidRes.getString(R.string.common_unknown)), color = palette.muted, fontSize = LedgerFont.caption)
                    Text(androidRes.getString(R.string.quota_fetched_at, quotaFullTimestamp(window.fetchedAt) ?: androidRes.getString(R.string.common_unknown)), color = palette.muted, fontSize = LedgerFont.caption)
                    Text(androidRes.getString(R.string.quota_resets_at, quotaFullTimestamp(window.resetsAt) ?: androidRes.getString(R.string.common_unknown)), color = palette.muted, fontSize = LedgerFont.caption)
                }
                if (provider.windows.isEmpty()) Text(androidRes.getString(R.string.quota_times_unknown), color = palette.muted, fontSize = LedgerFont.caption)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun V2ProviderWindowRow(
    palette: MobileV2Palette,
    provider: QuotaProviderEnvelope,
    presentation: QuotaCardWindowPresentation
) {
    val window = presentation.window
    val value = presentation.value
    val androidRes = LocalContext.current.resources
    val providerName = provider.renderDisplayName(androidRes)
    val name = window.renderWindowLabel(androidRes, providerName)
    val resetsAt = quotaFullTimestamp(window.resetsAt) ?: androidRes.getString(R.string.common_unknown)
    val cardLook = ResourceTextLookup(androidRes)
    val resetPrefixRes = if (value == null) R.string.quota_reset_last_known else R.string.quota_reset_prefix
    val resetText = cardLook.text(R.string.quota_reset_full, cardLook.text(resetPrefixRes), resetsAt)
    val compactResetText = cardLook.text(
        R.string.quota_reset_full,
        cardLook.text(resetPrefixRes),
        v2RelativeReset(window.resetsAt, LocalLedgerNow.current(), cardLook)
            ?: androidRes.getString(R.string.common_unknown)
    )
    val severity = (value as? QuotaDisplayValue.Progress)
        ?.let { quotaSeverityForFraction(v2QuotaRemainingFraction(it)) }
    val now = LocalLedgerNow.current()
    val okProgress = (value as? QuotaDisplayValue.Progress)
        ?.takeIf { presentation.status == QuotaWindowStatus.Ok }
    val remainingFraction = okProgress?.let(::v2QuotaRemainingFraction)
    // experimental 来源的窗口时长或重置时间由推断得到，匀速线不画（与桌面速度规则同一资格）。
    // 用尽预测按 GLB-11 / T10.172 Q5 待桌面稳定一个版本后再移植，这里只画按时间的匀速参考线。
    val trustedTimeline = quotaCapabilityTrustsTimeline(provider.capability)
    val pace = okProgress?.takeIf { trustedTimeline }
        ?.let { quotaPaceRemainingFraction(window.windowMinutes, window.resetsAt, now) }
    // 匀速线只画在画布上，读屏要靠这里的文字拿到同样的比较（父级 clearAndSetSemantics 会吞掉子节点语义）。
    val paceNote = if (remainingFraction != null && pace != null) {
        quotaPaceAccessibilityNote(remainingFraction, pace, ResourceTextLookup(androidRes))
    } else null
    val statusColor = when {
        presentation.status == QuotaWindowStatus.Stale ||
            presentation.status == QuotaWindowStatus.AuthRequired -> palette.amber
        presentation.status == QuotaWindowStatus.Error -> palette.danger
        severity != null -> v2SeverityColor(palette, severity)
        else -> palette.text
    }

    Column(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp)
            .clearAndSetSemantics {
                contentDescription = quotaWindowAccessibilityDescription(
                    providerName, name, presentation.status.renderLabel(androidRes),
                    quotaValueLabel(value, androidRes)?.let { label -> severity?.let { androidRes.getString(R.string.quota_value_with_severity, label, androidRes.getString(it.labelRes)) } ?: label },
                    resetText,
                    quotaFullTimestamp(window.observedAt) ?: androidRes.getString(R.string.common_unknown),
                    res = androidRes
                ) + paceNote?.let { "，$it" }.orEmpty()
            },
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            if (maxWidth < 330.dp || LocalDensity.current.fontScale >= 1.5f) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        name, color = palette.text, style = LedgerType.label,
                        maxLines = 2, overflow = TextOverflow.Ellipsis
                    )
                    V2QuotaHeadlineValue(palette, value, presentation.status, statusColor)
                }
            } else {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.Bottom
                ) {
                    Text(
                        name, color = palette.text, style = LedgerType.label,
                        modifier = Modifier.weight(1f).padding(end = 8.dp),
                        maxLines = 2, overflow = TextOverflow.Ellipsis
                    )
                    V2QuotaHeadlineValue(palette, value, presentation.status, statusColor)
                }
            }
        }

        if (value is QuotaDisplayValue.Progress) {
            V2QuotaProgressBar(
                palette = palette,
                fraction = v2QuotaRemainingFraction(value),
                degraded = presentation.status != QuotaWindowStatus.Ok,
                pace = pace
            )
        }

        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            severity?.let {
                Text(
                    androidRes.getString(it.labelRes),
                    color = statusColor,
                    style = LedgerType.caption
                )
                Text("·", color = palette.faint, style = LedgerType.caption)
            }
            Text(
                compactResetText, color = palette.faint, style = LedgerType.caption,
                maxLines = 1, overflow = TextOverflow.Ellipsis
            )
            if (value != null && presentation.status != QuotaWindowStatus.Ok) {
                Text("·", color = palette.faint, style = LedgerType.caption)
                Text(
                    if (presentation.status == QuotaWindowStatus.Stale) {
                        androidRes.getString(R.string.quota_history_observed, v2ShortDateTime(window.observedAt, androidRes))
                    } else {
                        presentation.status.renderLabel(androidRes)
                    },
                    color = statusColor,
                    style = LedgerType.caption
                )
            }
        }
    }
}

internal data class QuotaHeadlinePresentation(
    val primary: String,
    val qualifier: String?
)

/**
 * 把「可用」从真实额度值中拆成次级标签（ADR-ARCH-256）。
 *
 * 判断只看 `QuotaValueText` 的**语义**，不再对渲染好的中文做 `startsWith("可用 ")` /
 * `removePrefix("可用 ")`——那种写法在英文界面下（`5 h available`）会整个失效。
 */
internal fun quotaHeadlinePresentation(
    value: QuotaDisplayValue?,
    status: QuotaWindowStatus,
    statusLabel: String,
    res: android.content.res.Resources
): QuotaHeadlinePresentation {
    val text = quotaValueText(value)
    if (text is QuotaValueText.Available) {
        return QuotaHeadlinePresentation(
            primary = text.amount.render(res),
            qualifier = res.getString(R.string.quota_value_available_word)
        )
    }
    return QuotaHeadlinePresentation(primary = text?.render(res) ?: statusLabel, qualifier = null)
}

@Composable
private fun V2QuotaHeadlineValue(
    palette: MobileV2Palette,
    value: QuotaDisplayValue?,
    status: QuotaWindowStatus,
    statusColor: Color
) {
    val res = LocalContext.current.resources
    val presentation = quotaHeadlinePresentation(value, status, status.renderLabel(res), res)
    when (value) {
        is QuotaDisplayValue.Progress -> {
            V2QuotaHeadlineWithQualifier(palette, presentation, LedgerType.numM)
        }
        is QuotaDisplayValue.Absolute,
        QuotaDisplayValue.UnlimitedCredits -> {
            V2QuotaHeadlineWithQualifier(palette, presentation, LedgerType.numS)
        }
        null -> {
            Text(
                text = presentation.primary,
                color = statusColor,
                fontSize = LedgerFont.body,
                fontWeight = FontWeight.Medium
            )
        }
    }
}

@Composable
private fun V2QuotaHeadlineWithQualifier(
    palette: MobileV2Palette,
    presentation: QuotaHeadlinePresentation,
    numberStyle: TextStyle
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = presentation.primary,
            color = palette.text,
            style = numberStyle
        )
        presentation.qualifier?.let {
            Text(
                text = it,
                color = palette.muted,
                style = LedgerType.caption
            )
        }
    }
}
