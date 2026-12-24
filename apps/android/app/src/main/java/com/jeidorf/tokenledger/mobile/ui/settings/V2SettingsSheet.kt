package com.jeidorf.tokenledger.mobile.ui.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.LedgerAppearance
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2AdaptivePanes
import com.jeidorf.tokenledger.mobile.ui.adaptive.V2PaneArrangement
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_CONTROL_HEIGHT
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ui.navigation.v2ScrolledUnder

@Composable
internal fun V2SettingsPage(
    palette: MobileV2Palette,
    state: DashboardUiState,
    appearance: LedgerAppearance,
    forceLandscape: Boolean,
    arrangement: V2PaneArrangement,
    onAppearanceChange: (LedgerAppearance) -> Unit,
    onForceLandscapeChange: (Boolean) -> Unit,
    onOpenLowPowerDisplay: () -> Unit,
    onSignOut: () -> Unit,
    onScrolledUnderChange: (Boolean) -> Unit = {}
) {
    val twoColumns = arrangement == V2PaneArrangement.Split
    val listState = rememberLazyListState()
    val reportScrolledUnder by rememberUpdatedState(onScrolledUnderChange)
    LaunchedEffect(listState) {
        snapshotFlow { listState.v2ScrolledUnder() }.collect { reportScrolledUnder(it) }
    }
    V2AdaptivePanes(
        arrangement = if (twoColumns) V2PaneArrangement.Spread else arrangement,
        primary = { paneModifier ->
            LazyColumn(
                modifier = if (twoColumns) paneModifier.testTag("wide-settings-content") else paneModifier,
                state = listState,
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(stringResource(R.string.settings_mobile_preferences), color = palette.text, fontSize = LedgerFont.subtitle, fontWeight = FontWeight.SemiBold)
                    }
                }
                item {
                    if (twoColumns) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                            V2OrientationSettings(palette, forceLandscape, onForceLandscapeChange, Modifier.weight(1f))
                            V2AppearanceSettings(palette, appearance, onAppearanceChange, Modifier.weight(1f))
                        }
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            V2OrientationSettings(palette, forceLandscape, onForceLandscapeChange)
                            V2AppearanceSettings(palette, appearance, onAppearanceChange)
                        }
                    }
                }
                item {
                    if (twoColumns) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                            V2DataSettings(palette, state, Modifier.weight(1f))
                            V2WidgetSettings(palette, onOpenLowPowerDisplay, Modifier.weight(1f))
                        }
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            V2DataSettings(palette, state)
                            V2WidgetSettings(palette, onOpenLowPowerDisplay)
                        }
                    }
                }
                item { SignOutButton(palette, onSignOut) }
            }
        },
        secondary = null
    )
}

@Composable
private fun SignOutButton(palette: MobileV2Palette, onSignOut: () -> Unit) {
    var confirmOpen by rememberSaveable { mutableStateOf(false) }
    OutlinedButton(
        onClick = { confirmOpen = true },
        modifier = Modifier.fillMaxWidth().heightIn(min = V2_CONTROL_HEIGHT),
        border = BorderStroke(1.dp, palette.divider),
        shape = RoundedCornerShape(LedgerRadius.xl)
    ) {
        Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, tint = palette.danger)
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.me_sign_out), color = palette.danger)
    }
    if (confirmOpen) {
        V2SignOutConfirmDialog(
            palette = palette,
            onDismiss = { confirmOpen = false },
            onConfirm = {
                confirmOpen = false
                onSignOut()
            }
        )
    }
}

@Composable
internal fun V2SignOutConfirmDialog(
    palette: MobileV2Palette,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.surface,
        title = {
            Text(
                stringResource(R.string.me_sign_out_confirm_title),
                color = palette.text,
                fontWeight = FontWeight.SemiBold
            )
        },
        text = {
            Text(
                stringResource(R.string.me_sign_out_confirm_body),
                color = palette.muted
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.me_cancel), color = palette.text)
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(stringResource(R.string.me_sign_out), color = palette.danger)
            }
        }
    )
}
