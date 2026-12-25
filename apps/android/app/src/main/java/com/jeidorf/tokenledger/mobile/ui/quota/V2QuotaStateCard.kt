package com.jeidorf.tokenledger.mobile.ui.quota

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SecondaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.foundation.observeChoiceBounds
import com.jeidorf.tokenledger.mobile.ui.navigation.V2IconAction
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R

@Composable
internal fun V2QuotaStateCard(
    palette: MobileV2Palette,
    title: String,
    body: String,
    actionLabel: String? = null,
    busyLabel: String? = null,
    busy: Boolean = false,
    actionEnabled: Boolean = true,
    onAction: (() -> Unit)? = null,
    onBounds: ((String, List<Int>) -> Unit)? = null
) {
    V2Card(palette) {
        Text(
            title,
            color = palette.text,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() }
        )
        Text(
            body,
            color = palette.muted,
            fontSize = LedgerFont.caption,
            lineHeight = 16.sp,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
        )
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.height(LedgerSpace.md))
            V2SecondaryButton(
                palette = palette,
                label = actionLabel,
                onClick = onAction,
                modifier = Modifier.fillMaxWidth().observeChoiceBounds("refresh", onBounds),
                busyLabel = busyLabel ?: actionLabel,
                busy = busy,
                enabled = actionEnabled
            )
        }
    }
}

/**
 * 额度页顶部的传输状态：一行文字 + 一个刷新图标，替代原来的整张说明卡。
 * 完整时间戳留在 contentDescription 里，读屏仍能拿到精确值。
 */
@Composable
internal fun V2QuotaTransportLine(
    palette: MobileV2Palette,
    label: String,
    timestamp: String,
    refreshing: Boolean,
    onRefresh: () -> Unit
) {
    // `semantics { }` 不是 composable（ADR-ARCH-272）：两句话先算好。
    val transportRes = LocalContext.current.resources
    val spoken = transportRes.getString(R.string.quota_transport_a11y, label, timestamp)
    val visible = transportRes.getString(R.string.quota_transport_visible, label, timestamp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = V2_TOUCH_TARGET)
            .semantics(mergeDescendants = true) {
                contentDescription = spoken
                liveRegion = LiveRegionMode.Polite
            },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            visible,
            color = palette.faint,
            fontSize = LedgerFont.caption,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        V2IconAction(
            palette = palette,
            icon = Icons.Default.Refresh,
            contentDescription = transportRes.getString(
                if (refreshing) R.string.quota_refresh_action_busy else R.string.quota_refresh_action
            ),
            onClick = onRefresh,
            enabled = !refreshing,
            spinning = refreshing
        )
    }
}
