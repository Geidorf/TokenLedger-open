package com.jeidorf.tokenledger.mobile.ui.me

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material.icons.filled.Storage
import androidx.compose.material.icons.filled.Wallpaper
import androidx.compose.material.icons.filled.Widgets
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.res.stringResource
import com.jeidorf.tokenledger.mobile.R
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.jeidorf.tokenledger.mobile.AmbientMode
import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.LedgerAppearance
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.LocalCostMaskEnabled
import com.jeidorf.tokenledger.mobile.LocalDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalLedgerNow
import com.jeidorf.tokenledger.mobile.LocalSetDashboardCurrency
import com.jeidorf.tokenledger.mobile.LocalToggleCostMask
import com.jeidorf.tokenledger.mobile.QuotaUiState
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.budget.BudgetAlertNotifier
import com.jeidorf.tokenledger.mobile.budget.BudgetAlertScheduler
import com.jeidorf.tokenledger.mobile.budget.BudgetAlertStore
import com.jeidorf.tokenledger.mobile.budget.BudgetAlertWorker
import com.jeidorf.tokenledger.mobile.dashboardQuerySummary
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Card
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_TEXT
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.onboarding.LocalOpenFirstRunGuide
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2EmptyState
import com.jeidorf.tokenledger.mobile.ui.onboarding.doneCount
import com.jeidorf.tokenledger.mobile.ui.onboarding.rememberV2DeviceFacts
import com.jeidorf.tokenledger.mobile.ui.onboarding.v2OnboardingFacts
import com.jeidorf.tokenledger.mobile.ui.onboarding.v2OnboardingSteps
import com.jeidorf.tokenledger.mobile.ui.settings.V2SignOutConfirmDialog
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.ResourceTextLookup

/** 「我的」页要往外调的动作。偏好类的回调直接改持久化设置，由上层回写状态。 */
internal class V2MeActions(
    val forceLandscape: Boolean = false,
    val onAppearanceChange: (LedgerAppearance) -> Unit = {},
    val onForceLandscapeChange: (Boolean) -> Unit = {},
    val onSignOut: () -> Unit = {}
)

/**
 * 「我的」一级页（重构 R5）：账号、同步、展示、偏好四组，行式卡片 + 字距加宽的小节眉题。
 *
 * 手机端只读云端，不做 WebDAV 与密钥管理；这两行照实写明在桌面端，不放假的开关。
 * 待机屏 / 墨水屏是一层子页（V2MeStandby.kt）：预览舞台、全屏入口、显示模式与屏幕设置。
 */
internal fun LazyListScope.v2MeItems(
    palette: MobileV2Palette,
    page: V2MePage,
    onPageChange: (V2MePage) -> Unit,
    state: DashboardUiState,
    stats: StatsData?,
    appearance: LedgerAppearance,
    ambientMode: AmbientMode,
    tokenDisplayMode: TokenDisplayMode,
    actions: V2MeActions,
    onAmbientModeChange: (AmbientMode) -> Unit,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit,
    onOpenLowPowerDisplay: () -> Unit,
    onRefresh: () -> Unit,
    embedded: Boolean = false
) {
    when (page) {
        V2MePage.Standby -> {
            item(key = "me-standby-header", contentType = "heading") {
                // 预览按用量页当前的查询出数，顶栏在「我的」不挂查询摘要，这里补上范围与筛选，免得小计没有出处。
                // 平板双栏时待机屏常驻右栏，没有可返回的上一层，不画返回键。
                V2MeSubPageHeader(
                    palette,
                    stringResource(R.string.me_standby_title),
                    dashboardQuerySummary(state.query, ResourceTextLookup(LocalContext.current.resources)),
                    onBack = if (embedded) null else ({ onPageChange(V2MePage.Root) })
                )
            }
            if (stats != null) {
                v2MeStandbyItems(
                    palette, state, stats, appearance, ambientMode, tokenDisplayMode, actions,
                    onAmbientModeChange, onTokenDisplayModeChange, onOpenLowPowerDisplay
                )
            } else {
                item(key = "me-standby-empty", contentType = "status") {
                    V2EmptyState(
                        palette = palette,
                        icon = Icons.Default.Monitor,
                        title = stringResource(R.string.me_standby_empty_title),
                        body = stringResource(R.string.me_standby_empty_body)
                    )
                }
            }
        }
        V2MePage.Root -> {
            item(key = "me-account", contentType = "account") { V2MeAccountCard(palette, state) }
            item(key = "me-sync-label", contentType = "eyebrow") { V2MeEyebrow(palette, stringResource(R.string.me_section_sync)) }
            item(key = "me-sync", contentType = "group") { V2MeSyncCard(palette, state, onRefresh) }
            item(key = "me-display-label", contentType = "eyebrow") { V2MeEyebrow(palette, stringResource(R.string.me_section_display)) }
            item(key = "me-display", contentType = "group") {
                V2MeDisplayCard(palette, appearance, ambientMode) { onPageChange(V2MePage.Standby) }
            }
            item(key = "me-prefs-label", contentType = "eyebrow") { V2MeEyebrow(palette, stringResource(R.string.me_section_prefs)) }
            item(key = "me-prefs", contentType = "group") {
                V2MePreferencesCard(palette, appearance, tokenDisplayMode, actions, onTokenDisplayModeChange)
            }
            item(key = "me-data-label", contentType = "eyebrow") { V2MeEyebrow(palette, stringResource(R.string.me_section_data)) }
            item(key = "me-data", contentType = "group") { V2MeDataCard(palette, state) }
            item(key = "me-help-label", contentType = "eyebrow") { V2MeEyebrow(palette, stringResource(R.string.me_section_help)) }
            item(key = "me-help", contentType = "group") { V2MeHelpCard(palette, state, stats) }
            if (state.session != null) {
                item(key = "me-sign-out", contentType = "group") {
                    V2MeSignOutRow(palette, actions.onSignOut)
                }
            }
        }
    }
}

@Composable
private fun V2MeSignOutRow(palette: MobileV2Palette, onSignOut: () -> Unit) {
    var confirmOpen by rememberSaveable { mutableStateOf(false) }
    V2MeGroup(palette) {
        V2MeRow(
            palette,
            title = stringResource(R.string.me_sign_out),
            titleColor = palette.danger,
            onClick = { confirmOpen = true }
        )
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
internal fun V2MeEyebrow(palette: MobileV2Palette, text: String) {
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
internal fun V2MeGroup(palette: MobileV2Palette, content: @Composable ColumnScope.() -> Unit) {
    V2Card(palette, cornerRadius = if (palette.isEInk) LedgerRadius.einkCard else LedgerRadius.xl, contentPadding = PaddingValues(0.dp)) {
        content()
    }
}

@Composable
internal fun V2MeDivider(palette: MobileV2Palette) {
    HorizontalDivider(color = palette.divider, thickness = LedgerStroke.hairline)
}

@Composable
internal fun V2MeRow(
    palette: MobileV2Palette,
    title: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    meta: String? = null,
    metaDot: Color? = null,
    value: String? = null,
    titleColor: Color = palette.text,
    chevron: Boolean = false,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null
) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = V2_TOUCH_TARGET + 8.dp)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (icon != null) {
            V2MeIconTile(palette, icon)
            Spacer(Modifier.width(LedgerSpace.md))
        }
        Column(Modifier.weight(1f)) {
            Text(title, color = titleColor, style = LedgerType.label)
            if (meta != null) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                    if (metaDot != null) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(metaDot).clearAndSetSemantics { })
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(meta, color = palette.muted, style = LedgerType.meta, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        if (value != null) {
            Spacer(Modifier.width(LedgerSpace.sm))
            // 值按内容取宽，标题优先；数据组的口径说明较长，限宽后最多折两行。
            Text(
                value,
                color = palette.muted,
                style = LedgerType.meta,
                textAlign = TextAlign.End,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 168.dp)
            )
        }
        if (trailing != null) {
            Spacer(Modifier.width(LedgerSpace.sm))
            trailing()
        }
        if (chevron) {
            Text(
                "›",
                color = palette.muted,
                style = LedgerType.titleM,
                modifier = Modifier.padding(start = 6.dp).clearAndSetSemantics { }
            )
        }
    }
}

@Composable
private fun V2MeIconTile(palette: MobileV2Palette, icon: ImageVector) {
    val shape = RoundedCornerShape(LedgerRadius.lg)
    Box(
        Modifier
            .size(30.dp)
            .clip(shape)
            .then(
                if (palette.isEInk) Modifier.border(LedgerStroke.hairline, palette.text, shape)
                else Modifier.background(palette.raised)
            ),
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, contentDescription = null, tint = palette.muted, modifier = Modifier.size(V2_ICON_TEXT))
    }
}

@Composable
private fun V2MeSubPageHeader(palette: MobileV2Palette, title: String, subtitle: String, onBack: (() -> Unit)?) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .then(if (onBack == null) Modifier.padding(start = 2.dp, top = 12.dp) else Modifier)
    ) {
        if (onBack != null) Box(
            Modifier
                .size(V2_TOUCH_TARGET)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClickLabel = stringResource(R.string.me_back_to_me), onClick = onBack),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.me_back_to_me), tint = palette.text)
        }
        Column {
            Text(title, color = palette.text, style = LedgerType.titleM, modifier = Modifier.semantics { heading() })
            Text(subtitle, color = palette.muted, style = LedgerType.meta)
        }
    }
}

@Composable
private fun V2MeAccountCard(palette: MobileV2Palette, state: DashboardUiState) {
    val resources = LocalContext.current.resources
    val account = v2MeAccount(state)
    V2MeGroup(palette) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .then(
                        if (palette.isEInk) Modifier.border(LedgerStroke.hairline, palette.text, CircleShape)
                        else Modifier.background(palette.blueSoft)
                    )
                    .clearAndSetSemantics { },
                contentAlignment = Alignment.Center
            ) {
                Text(account.initial, color = if (palette.isEInk) palette.text else palette.blue, style = LedgerType.titleS)
            }
            Spacer(Modifier.width(LedgerSpace.md))
            Column(Modifier.weight(1f)) {
                Text(
                    account.title(resources),
                    color = palette.text,
                    style = LedgerType.titleS,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                    if (account.signedIn) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(palette.green).clearAndSetSemantics { })
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(account.status(resources), color = palette.muted, style = LedgerType.meta)
                }
            }
        }
    }
}

@Composable
private fun V2MeSyncCard(palette: MobileV2Palette, state: DashboardUiState, onRefresh: () -> Unit) {
    val resources = LocalContext.current.resources
    val sync = v2MeSync(state, LocalLedgerNow.current())
    val dot = when (sync.tone) {
        V2MeSyncTone.Ok -> palette.green
        V2MeSyncTone.Stale -> palette.amber
        V2MeSyncTone.Missing -> palette.faint
    }
    V2MeGroup(palette) {
        V2MeRow(
            palette,
            title = stringResource(R.string.me_cloud_sync),
            icon = Icons.Default.Cloud,
            meta = sync.state.render(resources),
            metaDot = dot,
            value = if (state.dashboardLoading) stringResource(R.string.me_refreshing) else stringResource(R.string.me_refresh),
            onClick = if (state.dashboardLoading) null else onRefresh
        )
        V2MeDivider(palette)
        V2MeRow(
            palette,
            title = stringResource(R.string.me_webdav_backup),
            icon = Icons.Default.Storage,
            meta = stringResource(R.string.me_webdav_meta),
            value = stringResource(R.string.me_desktop)
        )
        V2MeDivider(palette)
        V2MeRow(
            palette,
            title = stringResource(R.string.me_provider_keys),
            icon = Icons.Default.Key,
            meta = stringResource(R.string.me_provider_keys_meta),
            value = stringResource(R.string.me_desktop)
        )
    }
}

@Composable
private fun V2MeDisplayCard(
    palette: MobileV2Palette,
    appearance: LedgerAppearance,
    ambientMode: AmbientMode,
    onOpenStandby: () -> Unit
) {
    val context = LocalContext.current
    // 本文件 import 了 `androidx.compose.ui.res.stringResource`，局部量不能叫 `res`：
    // 那个名字会撞上包名 `androidx.compose.ui.res`（编译器报「expression expected, but package name found」）。
    val resources = context.resources
    val inspection = LocalInspectionMode.current
    var wallpaper by remember { mutableStateOf(V2MeWallpaperState.Unavailable) }
    var placedWidgets by remember { mutableIntStateOf(0) }
    var canPin by remember { mutableStateOf(false) }
    var showWidgetPicker by rememberSaveable { mutableStateOf(false) }
    val lifecycleOwner = LocalLifecycleOwner.current
    if (!inspection) {
        // 从系统壁纸页、桌面添加小组件回来时状态会变，每次回到前台重读一次。
        LaunchedEffect(lifecycleOwner, context) {
            lifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                wallpaper = V2MeSystemLinks.wallpaperState(context)
                placedWidgets = V2MeSystemLinks.placedWidgetCount(context)
                canPin = V2MeSystemLinks.canPinWidget(context)
            }
        }
    }
    V2MeGroup(palette) {
        V2MeRow(
            palette,
            title = stringResource(R.string.me_live_wallpaper),
            icon = Icons.Default.Wallpaper,
            meta = wallpaper.meta(resources),
            value = wallpaper.value(resources),
            chevron = wallpaper != V2MeWallpaperState.Unavailable,
            onClick = if (wallpaper == V2MeWallpaperState.Unavailable) null else {
                { V2MeSystemLinks.openWallpaperPicker(context); Unit }
            }
        )
        V2MeDivider(palette)
        V2MeRow(
            palette,
            title = stringResource(R.string.me_widget),
            icon = Icons.Default.Widgets,
            meta = if (canPin || inspection) stringResource(R.string.me_widget_meta_available) else stringResource(R.string.me_widget_meta_howto),
            value = v2MeWidgetValue(placedWidgets).render(resources),
            chevron = canPin,
            onClick = if (canPin) { { showWidgetPicker = true } } else null
        )
        V2MeDivider(palette)
        V2MeRow(
            palette,
            title = stringResource(R.string.me_standby_title),
            icon = Icons.Default.Monitor,
            meta = if (appearance == LedgerAppearance.EInk) stringResource(R.string.me_ambient_epaper_meta, stringResource(ambientMode.labelRes)) else stringResource(R.string.me_ambient_charging_meta, stringResource(ambientMode.labelRes)),
            chevron = true,
            onClick = onOpenStandby
        )
    }
    if (showWidgetPicker) {
        V2MeChoiceDialog(
            title = stringResource(R.string.me_widget_picker_title),
            options = V2MeSystemLinks.WidgetKind.entries,
            selected = null,
            label = { stringResource(it.labelRes) },
            onDismiss = { showWidgetPicker = false },
            onSelect = { kind ->
                showWidgetPicker = false
                V2MeSystemLinks.requestPinWidget(context, kind)
            }
        )
    }
}

/** 「接入步骤」：重新打开首次启动引导，副文字写当前完成了几步。 */
@Composable
private fun V2MeHelpCard(palette: MobileV2Palette, state: DashboardUiState, stats: StatsData?) {
    val openGuide = LocalOpenFirstRunGuide.current
    val steps = v2OnboardingSteps(v2OnboardingFacts(state, stats, rememberV2DeviceFacts()), ResourceTextLookup(LocalContext.current.resources))
    V2MeGroup(palette) {
        V2MeRow(
            palette,
            title = stringResource(R.string.me_onboarding_steps),
            icon = Icons.Default.Checklist,
            meta = stringResource(R.string.me_onboarding_steps_meta),
            value = "${steps.doneCount()}/${steps.size}",
            chevron = openGuide != null,
            onClick = openGuide
        )
    }
}

private enum class V2MePreferenceDialog { Appearance, Currency, TokenMode }

@Composable
private fun V2MePreferencesCard(
    palette: MobileV2Palette,
    appearance: LedgerAppearance,
    tokenDisplayMode: TokenDisplayMode,
    actions: V2MeActions,
    onTokenDisplayModeChange: (TokenDisplayMode) -> Unit
) {
    val currency = LocalDashboardCurrency.current
    val setCurrency = LocalSetDashboardCurrency.current
    val costMasked = LocalCostMaskEnabled.current
    val toggleCostMask = LocalToggleCostMask.current
    var dialog by rememberSaveable { mutableStateOf<V2MePreferenceDialog?>(null) }
    V2MeGroup(palette) {
        V2MeRow(palette, title = stringResource(R.string.me_appearance), value = stringResource(appearance.labelRes), chevron = true, onClick = { dialog = V2MePreferenceDialog.Appearance })
        V2MeDivider(palette)
        V2MeRow(palette, title = stringResource(R.string.me_currency), value = "${currency.code} · ${stringResource(currency.labelRes)}", chevron = true, onClick = { dialog = V2MePreferenceDialog.Currency })
        V2MeDivider(palette)
        V2MeRow(palette, title = stringResource(R.string.me_token_mode), value = tokenDisplayMode.renderLabel(LocalContext.current.resources), chevron = true, onClick = { dialog = V2MePreferenceDialog.TokenMode })
        V2MeDivider(palette)
        V2MeSwitchRow(palette, stringResource(R.string.me_hide_costs), stringResource(R.string.me_hide_costs_meta), costMasked) { toggleCostMask() }
        V2MeDivider(palette)
        V2MeSwitchRow(
            palette,
            stringResource(R.string.me_force_landscape),
            if (actions.forceLandscape) stringResource(R.string.me_force_landscape_meta) else stringResource(R.string.me_follow_system_orientation),
            actions.forceLandscape,
            actions.onForceLandscapeChange
        )
        V2MeDivider(palette)
        V2MeBudgetAlertRow(palette)
    }
    when (dialog) {
        V2MePreferenceDialog.Appearance -> V2MeChoiceDialog(
            stringResource(R.string.me_appearance), LedgerAppearance.entries, appearance, { stringResource(it.labelRes) },
            onDismiss = { dialog = null },
            onSelect = { dialog = null; actions.onAppearanceChange(it) }
        )
        V2MePreferenceDialog.Currency -> V2MeChoiceDialog(
            stringResource(R.string.me_currency), CurrencyUnit.entries, currency, { "${it.code} · ${stringResource(it.labelRes)}" },
            onDismiss = { dialog = null },
            onSelect = { dialog = null; setCurrency(it) }
        )
        V2MePreferenceDialog.TokenMode -> V2MeChoiceDialog(
            stringResource(R.string.me_token_mode), TokenDisplayMode.entries, tokenDisplayMode, {
                if (it == TokenDisplayMode.Effective) stringResource(R.string.me_token_mode_effective) else stringResource(R.string.me_token_mode_with_cache)
            },
            onDismiss = { dialog = null },
            onSelect = { dialog = null; onTokenDisplayModeChange(it) }
        )
        null -> Unit
    }
}

/** 「预算提醒」开关下的说明：没开时说清从哪来，开了说清现在收不收得到。 */
@Composable
internal fun budgetAlertMeta(enabled: Boolean, canPost: Boolean, lastResult: String?): String = when {
    !enabled -> stringResource(R.string.me_budget_meta_off)
    !canPost -> stringResource(R.string.me_budget_meta_no_permission)
    lastResult == BudgetAlertWorker.RESULT_SIGNED_OUT -> stringResource(R.string.me_budget_meta_signed_out)
    lastResult == BudgetAlertWorker.RESULT_NOT_DEPLOYED -> stringResource(R.string.me_budget_meta_not_deployed)
    lastResult == BudgetAlertWorker.RESULT_NO_DESKTOP -> stringResource(R.string.me_budget_meta_no_desktop)
    lastResult == BudgetAlertWorker.RESULT_FAILED -> stringResource(R.string.me_budget_meta_failed)
    else -> stringResource(R.string.me_budget_meta_ok)
}

@Composable
private fun V2MeBudgetAlertRow(palette: MobileV2Palette) {
    val context = LocalContext.current
    val preview = LocalInspectionMode.current
    val store = remember(context, preview) { if (preview) null else BudgetAlertStore(context) }
    var enabled by remember(store) { mutableStateOf(store?.enabled == true) }
    var canPost by remember(store) { mutableStateOf(store != null && BudgetAlertNotifier.canPost(context)) }
    var lastResult by remember(store) { mutableStateOf(store?.lastResult) }
    // 后台读取写回结果时刷新说明，不必离开页面再回来。
    DisposableEffect(store) {
        val unsubscribe = store?.observe { lastResult = store.lastResult }
        onDispose { unsubscribe?.invoke() }
    }
    // 从系统设置开关通知或渠道回来时重新判断能否推送。
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(store, lifecycleOwner) {
        if (store == null) return@LaunchedEffect
        lifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            canPost = BudgetAlertNotifier.canPost(context)
        }
    }
    val apply = { on: Boolean ->
        store?.enabled = on
        enabled = on
        canPost = store != null && BudgetAlertNotifier.canPost(context)
        BudgetAlertScheduler.sync(context)
        if (on) BudgetAlertScheduler.runNow(context)
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { apply(true) }
    V2MeSwitchRow(
        palette,
        stringResource(R.string.me_budget_alerts),
        budgetAlertMeta(enabled, canPost, lastResult),
        enabled
    ) { on ->
        if (on && !BudgetAlertNotifier.canPost(context) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            apply(on)
        }
    }
}

@Composable
private fun V2MeSwitchRow(
    palette: MobileV2Palette,
    title: String,
    meta: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    V2MeRow(
        palette,
        title = title,
        meta = meta,
        modifier = Modifier.toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange),
        trailing = { Switch(checked = checked, onCheckedChange = null) }
    )
}

@Composable
private fun V2MeDataCard(palette: MobileV2Palette, state: DashboardUiState) {
    V2MeGroup(palette) {
        V2MeRow(palette, title = stringResource(R.string.me_stats_basis), value = stringResource(R.string.me_stats_basis_value))
        V2MeDivider(palette)
        V2MeRow(palette, title = stringResource(R.string.me_cache), value = stringResource(R.string.me_cache_meta))
        V2MeDivider(palette)
        V2MeRow(
            palette,
            title = "Stats v2",
            value = if ((state.visibleData?.meta?.contractVersion ?: 1) >= 2) stringResource(R.string.me_contract_enabled) else stringResource(R.string.me_contract_compat)
        )
        V2MeDivider(palette)
        V2MeRow(
            palette,
            title = stringResource(R.string.me_quota_snapshot),
            value = when (val quota = state.quota) {
                is QuotaUiState.Available -> if (quota.showingCachedData) stringResource(R.string.me_quota_local_snapshot) else stringResource(R.string.me_quota_synced)
                else -> stringResource(R.string.me_quota_unsynced)
            }
        )
    }
}

@Composable
internal fun <T> V2MeChoiceDialog(
    title: String,
    options: List<T>,
    selected: T?,
    label: @Composable (T) -> String,
    onDismiss: () -> Unit,
    onSelect: (T) -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                options.forEach { option ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = V2_TOUCH_TARGET)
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
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.me_cancel)) } }
    )
}
