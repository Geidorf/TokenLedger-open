package com.jeidorf.tokenledger.mobile.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.ScreenRotation
import androidx.compose.material.icons.filled.Widgets
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.LedgerAppearance
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.QuotaUiState
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_ACTION
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.V2ChoiceChip
import com.jeidorf.tokenledger.mobile.ui.foundation.V2TextButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_TEXT
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role

@Composable
internal fun V2OrientationSettings(
    palette: MobileV2Palette,
    forceLandscape: Boolean,
    onChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier
) {
    val res = LocalContext.current.resources
    V2Card(palette, modifier) {
        // 和「我的」里的开关一样，整行都能按。
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = V2_TOUCH_TARGET)
                .clip(V2_PRESS_SHAPE)
                .toggleable(value = forceLandscape, role = Role.Switch, onValueChange = onChange),
            verticalAlignment = Alignment.CenterVertically
        ) {
            V2SettingsIcon(palette, Icons.Default.ScreenRotation)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(res.getString(R.string.me_force_landscape), color = palette.text, fontWeight = FontWeight.SemiBold)
                Text(
                    if (forceLandscape) res.getString(R.string.settings_orientation_sensor) else res.getString(R.string.me_follow_system_orientation),
                    color = palette.faint,
                    fontSize = LedgerFont.caption
                )
            }
            Switch(checked = forceLandscape, onCheckedChange = null)
        }
        // 开关本身与它旁边的状态行已经说清了这是什么；此前下面还挂着一整段两行小字，
        // 开、关各一版。只保留一条界面上看不出来的约束：多窗口下系统说了算。
        V2Disclosure(palette, forceLandscape) {
            Text(
                res.getString(R.string.me_force_landscape_meta),
                color = palette.faint,
                fontSize = LedgerFont.caption,
                modifier = Modifier.padding(top = 6.dp)
            )
        }
    }
}

@Composable
internal fun V2AppearanceSettings(
    palette: MobileV2Palette,
    appearance: LedgerAppearance,
    onChange: (LedgerAppearance) -> Unit,
    modifier: Modifier = Modifier
) {
    val res = LocalContext.current.resources
    V2Card(palette, modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            V2SettingsIcon(palette, Icons.Default.Widgets)
            Spacer(Modifier.width(10.dp))
            Column {
                Text(res.getString(R.string.settings_display_mode), color = palette.text, fontWeight = FontWeight.SemiBold)
            }
        }
        Spacer(Modifier.height(12.dp))
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LedgerAppearance.entries.forEach { option ->
                V2ChoiceChip(
                    palette,
                    stringResource(option.labelRes),
                    selected = appearance == option,
                    onClick = { onChange(option) }
                )
            }
        }
    }
}

@Composable
internal fun V2DataSettings(palette: MobileV2Palette, state: DashboardUiState, modifier: Modifier = Modifier) {
    val res = LocalContext.current.resources
    V2Card(palette, modifier) {
        Text(res.getString(R.string.settings_section_contract), color = palette.text, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(6.dp))
        V2SettingsValue(palette, res.getString(R.string.me_stats_basis), res.getString(R.string.me_stats_basis_value))
        V2SettingsValue(palette, res.getString(R.string.me_cache), res.getString(R.string.settings_cache_meta))
        // 断网走查时这两行写着「已连接 / 已同步」，而同一个 App 的顶栏正写着
        // 「网络不可用，正在显示 09-07 21:36 的数据」、额度页正写着「本机历史快照」。
        // 设置页不该替另外两屏改口。
        //
        // Stats v2 这行说的本来就不是连接，而是契约版本谈成了哪一档（而且断网时读的是
        // 缓存里那次响应的版本）；额度那行的 Available 只表示"有快照可显示"，
        // 快照是不是历史的，Available 自己就带着答案。
        V2SettingsValue(palette, "Stats v2", if ((state.visibleData?.meta?.contractVersion ?: 1) >= 2) res.getString(R.string.me_contract_enabled) else res.getString(R.string.me_contract_compat))
        V2SettingsValue(
            palette,
            res.getString(R.string.me_quota_snapshot),
            when (val quota = state.quota) {
                is QuotaUiState.Available -> if (quota.showingCachedData) res.getString(R.string.me_quota_local_snapshot) else res.getString(R.string.me_quota_synced)
                else -> res.getString(R.string.me_quota_unsynced)
            }
        )
    }
}

@Composable
internal fun V2WidgetSettings(palette: MobileV2Palette, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val res = LocalContext.current.resources
    V2Card(palette, modifier) {
        Text(res.getString(R.string.settings_section_standby), color = palette.text, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(6.dp))
        V2SettingsValue(palette, res.getString(R.string.settings_live_widget), res.getString(R.string.settings_live_widget_meta))
        V2SettingsValue(palette, res.getString(R.string.settings_eink), res.getString(R.string.settings_eink_meta))
        V2SettingsValue(palette, res.getString(R.string.settings_system_constraints), res.getString(R.string.settings_system_constraints_meta))
        V2TextButton(onClick = onOpen, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text(res.getString(R.string.settings_open_fullscreen), color = palette.blue)
            Icon(Icons.Default.ChevronRight, contentDescription = null, tint = palette.blue, modifier = Modifier.size(V2_ICON_TEXT))
        }
    }
}

@Composable
internal fun V2SettingsIcon(palette: MobileV2Palette, icon: ImageVector) {
    Box(Modifier.size(38.dp).clip(RoundedCornerShape(LedgerRadius.md)).background(palette.raised), contentAlignment = Alignment.Center) {
        Icon(icon, contentDescription = null, tint = palette.blue, modifier = Modifier.size(V2_ICON_ACTION))
    }
}

@Composable
internal fun V2SettingsValue(palette: MobileV2Palette, label: String, value: String) {
    // 按首行基线对齐：一边只有西文、一边有中文时，按顶边摆会差出两三个像素。
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Text(label, color = palette.muted, fontSize = LedgerFont.caption, modifier = Modifier.width(82.dp).alignByBaseline())
        Text(value, color = palette.text, fontSize = LedgerFont.caption, modifier = Modifier.weight(1f).alignByBaseline(), textAlign = TextAlign.End)
    }
    HorizontalDivider(color = palette.divider)
}
