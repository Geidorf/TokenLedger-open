package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.ReportMetricMode
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Segment
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SegmentedToggle
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE
import com.jeidorf.tokenledger.mobile.ui.foundation.tokenModeToggle
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.renderLabel
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderTokensLabel

@Composable
internal fun V2MetricModeToggle(
    palette: MobileV2Palette,
    current: ReportMetricMode,
    onBounds: ((String, List<Int>) -> Unit)? = null,
    enabled: Boolean = true,
    onChange: (ReportMetricMode) -> Unit
) {
    V2SegmentedToggle(
        palette = palette,
        options = ReportMetricMode.entries.map { mode ->
            V2Segment(
                value = mode,
                label = mode.renderLabel(LocalContext.current.resources),
                contentDescription = stringResource(R.string.controls_view_suffix, mode.renderLabel(LocalContext.current.resources))
            )
        },
        selected = current,
        onSelect = onChange,
        // 宽度交给 V2SegmentedToggle 自己按最宽文案算；这里再写死就会截断文案。
        enabled = enabled,
        boundsKeyPrefix = "metric",
        onBounds = onBounds
    )
}

@Composable
internal fun V2CurrencyToggle(
    palette: MobileV2Palette,
    current: CurrencyUnit,
    onBounds: ((String, List<Int>) -> Unit)? = null,
    enabled: Boolean = true,
    onChange: (CurrencyUnit) -> Unit
) {
    V2SegmentedToggle(
        palette = palette,
        options = CurrencyUnit.entries.map { unit ->
            V2Segment(
                value = unit,
                label = unit.symbol,
                contentDescription = LocalContext.current.resources.getString(
                    R.string.controls_currency_suffix,
                    LocalContext.current.resources.getString(unit.labelRes)
                )
            )
        },
        selected = current,
        onSelect = onChange,
        // 触达下限已经是控件自己的兜底，这里不必也不该再写死。
        enabled = enabled,
        boundsKeyPrefix = "currency",
        onBounds = onBounds
    )
}

@Composable
internal fun V2TokenModeToggle(
    palette: MobileV2Palette,
    current: TokenDisplayMode,
    onChange: (TokenDisplayMode) -> Unit
) {
    androidx.compose.foundation.layout.Row(
        Modifier.heightIn(min = 48.dp).tokenModeToggle(
            current,
            onChange,
            LocalContext.current.resources
        ),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(current.renderTokensLabel(LocalContext.current.resources), color = palette.blue, fontSize = LedgerFont.body)
        Icon(Icons.Default.SwapHoriz, null, tint = palette.blue, modifier = Modifier.size(V2_ICON_INLINE))
    }
}
