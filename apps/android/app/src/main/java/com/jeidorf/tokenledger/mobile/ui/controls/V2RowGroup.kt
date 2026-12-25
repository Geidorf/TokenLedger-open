package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2TextButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET

@Composable
internal fun V2GroupEyebrow(palette: MobileV2Palette, text: String) {
    Text(
        text,
        color = palette.muted,
        style = LedgerType.caption.copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.08.em),
        modifier = Modifier
            .padding(start = 2.dp, top = LedgerSpace.xs)
            .semantics { heading() }
    )
}

/** 一组行：发丝线卡片，行与行之间一条发丝线，不再给每行单独描边。 */
@Composable
internal fun V2RowGroup(palette: MobileV2Palette, content: @Composable ColumnScope.() -> Unit) {
    V2Card(palette, cornerRadius = if (palette.isEInk) LedgerRadius.einkCard else LedgerRadius.xl, contentPadding = PaddingValues(0.dp)) {
        content()
    }
}

@Composable
internal fun V2RowDivider(palette: MobileV2Palette) {
    HorizontalDivider(color = palette.divider, thickness = LedgerStroke.hairline)
}

@Composable
internal fun <T> V2ChoiceDialog(
    palette: MobileV2Palette,
    title: String,
    options: List<T>,
    selected: T?,
    label: @Composable (T) -> String,
    onDismiss: () -> Unit,
    onSelect: (T) -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.tokens.popover,
        title = { Text(title) },
        text = {
            Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                options.forEach { option ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = V2_TOUCH_TARGET)
                            .clip(V2_PRESS_SHAPE)
                            .selectable(selected = option == selected, role = Role.RadioButton, onClick = { onSelect(option) }),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (selected != null) {
                            RadioButton(selected = option == selected, onClick = null)
                            Spacer(Modifier.width(LedgerSpace.sm))
                        }
                        Text(label(option), style = LedgerType.body)
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { V2TextButton(onClick = onDismiss) { Text(stringResource(R.string.me_cancel)) } }
    )
}
