package com.jeidorf.tokenledger.mobile.ui.sources

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.ui.controls.V2SourceTile
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2DisclosureChevron
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE
import com.jeidorf.tokenledger.mobile.ui.foundation.v2DataBarBackground
import com.jeidorf.tokenledger.mobile.R

@Composable
internal fun V2SourceRow(
    palette: MobileV2Palette,
    color: Color,
    label: String,
    value: String,
    note: String,
    barFraction: Float,
    onClick: () -> Unit,
    isExpanded: Boolean? = null,
    secondaryValue: String? = null,
    actionLabelOverride: String? = null,
    accessibilityValue: String = value,
    accessibilityNote: String = note
) {
    val res = LocalContext.current.resources
    val actionLabel = actionLabelOverride ?: if (isExpanded != null) {
        res.getString(if (isExpanded) R.string.sources_collapse_details else R.string.sources_expand_details)
    } else {
        res.getString(R.string.sources_open_tool_dashboard, label)
    }
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .v2DataBarBackground(palette, color, barFraction)
            .clickable(role = Role.Button, onClickLabel = actionLabel, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = listOfNotNull(label, accessibilityValue, secondaryValue, accessibilityNote)
                    .joinToString(res.getString(R.string.a11y_list_separator)) +
                    res.getString(R.string.widget_a11y_clause_separator) + actionLabel
            }
            .padding(start = 4.dp, end = 4.dp, top = 8.dp, bottom = 10.dp)
    ) {
        val stacked = maxWidth < 280.dp || LocalDensity.current.fontScale > 1.3f
        val chevron: @Composable () -> Unit = {
            if (isExpanded != null) {
                V2DisclosureChevron(palette, isExpanded, tint = if (isExpanded) palette.blue else palette.faint)
            } else {
                Icon(Icons.Default.ChevronRight, contentDescription = null, tint = palette.faint, modifier = Modifier.size(V2_ICON_INLINE))
            }
        }
        // 并排时数值和箭头都对着整行的正中，和用量拆分的行一个样子。
        Row(verticalAlignment = if (stacked) Alignment.Top else Alignment.CenterVertically) {
            V2SourceTile(palette, label, color)
            Spacer(Modifier.width(12.dp))
            if (stacked) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        label,
                        color = palette.text,
                        fontSize = LedgerFont.body,
                        fontWeight = FontWeight.Medium,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        note,
                        color = palette.faint,
                        fontSize = LedgerFont.caption,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(value, color = palette.text, fontSize = LedgerFont.body, fontWeight = FontWeight.SemiBold)
                            if (secondaryValue != null) {
                                Text(secondaryValue, color = palette.faint, fontSize = LedgerFont.caption, fontWeight = FontWeight.Normal)
                            }
                        }
                        chevron()
                    }
                }
            } else {
                Column(Modifier.weight(1f)) {
                    Text(label, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(note, color = palette.faint, fontSize = LedgerFont.caption, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Spacer(Modifier.width(8.dp))
                Column(horizontalAlignment = Alignment.End) {
                    Text(value, color = palette.text, fontSize = LedgerFont.label, fontWeight = FontWeight.SemiBold)
                    if (secondaryValue != null) {
                        Text(secondaryValue, color = palette.faint, fontSize = LedgerFont.caption, fontWeight = FontWeight.Normal)
                    }
                }
                chevron()
            }
        }
    }
}
