package com.jeidorf.tokenledger.mobile.ui.sources

import com.jeidorf.tokenledger.mobile.toolDisplayName
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.formatInteger
import com.jeidorf.tokenledger.mobile.normalizedDataBarFraction
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSize
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2RankedRows
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import kotlin.math.max
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderLabel
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

@Composable
internal fun V2ToolDistributionCard(
    palette: MobileV2Palette,
    stats: StatsData,
    tokenDisplayMode: TokenDisplayMode,
    onOpenTool: (String) -> Unit,
    limit: Int = 4,
    title: String = stringResource(R.string.sources_tool_distribution),
    actionLabelOverride: String? = null,
    onOpenRemainder: (() -> Unit)? = null
) {
    val res = LocalContext.current.resources
    val otherLabel = ResourceTextLookup(res).text(R.string.dimensions_other)
    val displayedTokens = remember(stats.summary, tokenDisplayMode) {
        displayedTokenCount(tokenDisplayMode, stats.summary.effectiveTokens, stats.summary.cachedTokens)
    }
    val total = remember(displayedTokens) { max(displayedTokens, 1L) }
    val rows = remember(stats.tools, tokenDisplayMode, total, limit, otherLabel) {
        todaySourceRows(stats.tools.values, tokenDisplayMode, total, limit, otherLabel)
    }
    val maximum = rows.maxOfOrNull { it.tokens } ?: 0L

    V2Card(palette) {
        Column(Modifier.fillMaxWidth()) {
            // 即使工具不足一屏、没有「其他」行，仍能直接打开模型和设备排行。
            if (onOpenRemainder != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = LedgerSize.button)
                        .clip(V2_PRESS_SHAPE)
                        .clickable(
                            role = Role.Button,
                            onClickLabel = res.getString(R.string.sources_view_all),
                            onClick = onOpenRemainder
                        ),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(LedgerSpace.xs)
                ) {
                    Text(title, color = palette.text, style = LedgerType.titleM, modifier = Modifier.weight(1f))
                    Text(res.getString(R.string.sources_all), color = palette.blue, style = LedgerType.label)
                    Icon(
                        Icons.AutoMirrored.Filled.KeyboardArrowRight,
                        contentDescription = null,
                        tint = palette.blue,
                        modifier = Modifier.size(LedgerSize.iconText)
                    )
                }
            } else Text(title, color = palette.text, style = LedgerType.titleM)
            if (rows.isEmpty()) Text(res.getString(R.string.sources_no_tools), color = palette.muted, fontSize = LedgerFont.label)
            Spacer(Modifier.height(LedgerSpace.sm))
            V2RankedRows(palette, rows, identity = { it.name }, spacing = LedgerSpace.xs) { _, item ->
                val opensEntity = item.opensEntity
                V2SourceRow(
                    palette = palette,
                    color = palette.tokens.chartSlot(item.slot),
                    label = if (opensEntity) toolDisplayName(item.name, res) else item.name,
                    value = item.tokensLabel,
                    note = item.share,
                    barFraction = normalizedDataBarFraction(item.tokens, maximum),
                    onClick = {
                        if (opensEntity) onOpenTool(item.name)
                        else onOpenRemainder?.invoke()
                    },
                    actionLabelOverride = when {
                        actionLabelOverride != null && opensEntity -> actionLabelOverride
                        opensEntity -> null
                        else -> res.getString(R.string.sources_view_other)
                    },
                    accessibilityValue = res.getString(
                        R.string.sources_tokens_accessibility,
                        formatInteger(item.tokens),
                        tokenDisplayMode.renderLabel(res)
                    )
                )
            }
        }
    }
}
