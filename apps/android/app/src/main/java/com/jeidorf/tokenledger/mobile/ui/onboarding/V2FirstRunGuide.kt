package com.jeidorf.tokenledger.mobile.ui.onboarding

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.ui.controls.V2ChoiceDialog
import com.jeidorf.tokenledger.mobile.ui.controls.V2GroupEyebrow
import com.jeidorf.tokenledger.mobile.ui.controls.V2RowDivider
import com.jeidorf.tokenledger.mobile.ui.controls.V2RowGroup
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2PrimaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Reserved
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SecondaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Swap
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_TEXT
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_TOUCH_TARGET
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween

/** 截图夹具钉死系统事实用；正式运行时为 null，照常读系统。 */
internal val LocalV2DeviceFactsOverride = staticCompositionLocalOf<V2DeviceFacts?> { null }

/** 从系统壁纸页、桌面添加小组件回来时状态会变，每次回到前台重读一次；预览里不碰系统服务。 */
@Composable
internal fun rememberV2DeviceFacts(): V2DeviceFacts {
    LocalV2DeviceFactsOverride.current?.let { return it }
    val context = LocalContext.current
    val inspection = LocalInspectionMode.current
    var facts by remember { mutableStateOf(V2DeviceFacts()) }
    val lifecycleOwner = LocalLifecycleOwner.current
    if (!inspection) {
        LaunchedEffect(lifecycleOwner, context) {
            lifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                facts = V2DeviceFacts(
                    wallpaper = V2SystemLinks.wallpaperState(context),
                    placedWidgets = V2SystemLinks.placedWidgetCount(context),
                    canPinWidget = V2SystemLinks.canPinWidget(context)
                )
            }
        }
    }
    return facts
}

/**
 * 首次启动引导（整屏，盖住看板与底栏）。读事实、接系统入口，画面交给 [V2FirstRunGuideContent]。
 * [onClose] 的参数表示四步是否都已完成：完成记 Completed，否则记 Dismissed，之后都不再自动打开。
 */
@Composable
internal fun V2FirstRunGuide(
    palette: MobileV2Palette,
    state: DashboardUiState,
    stats: StatsData?,
    onRefresh: () -> Unit,
    onClose: (completed: Boolean) -> Unit
) {
    val context = LocalContext.current
    val device = rememberV2DeviceFacts()
    val steps = v2OnboardingSteps(v2OnboardingFacts(state, stats, device), ResourceTextLookup(LocalContext.current.resources))
    var showWidgetPicker by rememberSaveable { mutableStateOf(false) }
    V2FirstRunGuideContent(
        palette = palette,
        steps = steps,
        refreshing = state.dashboardLoading,
        onAction = { action ->
            when (action) {
                V2OnboardingAction.Recheck -> onRefresh()
                V2OnboardingAction.SetWallpaper -> V2SystemLinks.openWallpaperPicker(context)
                V2OnboardingAction.AddWidget -> showWidgetPicker = true
            }
        },
        onClose = { onClose(steps.all { it.status == V2OnboardingStatus.Done }) }
    )
    if (showWidgetPicker) {
        V2ChoiceDialog(
            palette = palette,
            title = stringResource(R.string.onboarding_widget_title),
            options = V2SystemLinks.WidgetKind.entries,
            selected = null,
            label = { stringResource(it.labelRes) },
            onDismiss = { showWidgetPicker = false },
            onSelect = { kind ->
                showWidgetPicker = false
                V2SystemLinks.requestPinWidget(context, kind)
            }
        )
    }
}

@Composable
internal fun V2FirstRunGuideContent(
    palette: MobileV2Palette,
    steps: List<V2OnboardingStep>,
    refreshing: Boolean,
    onAction: (V2OnboardingAction) -> Unit,
    onClose: () -> Unit
) {
    val done = steps.doneCount()
    val allDone = done == steps.size
    Box(
        Modifier
            .fillMaxSize()
            .background(palette.background)
            .safeDrawingPadding(),
        contentAlignment = Alignment.TopCenter
    ) {
        Column(
            Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = LedgerSpace.lg, vertical = LedgerSpace.sm),
            verticalArrangement = Arrangement.spacedBy(LedgerSpace.md)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                V2GroupEyebrow(palette, stringResource(R.string.guide_eyebrow_progress, done, steps.size))
                Spacer(Modifier.weight(1f))
                // 四步都完成后没有「以后再说」了，但位子留着，下面的内容不上移。
                V2Reserved(palette, visible = !allDone) {
                    TextButton(onClick = onClose, modifier = Modifier.heightIn(min = V2_TOUCH_TARGET)) {
                        Text(stringResource(R.string.guide_later), style = LedgerType.label, color = palette.muted)
                    }
                }
            }
            Text(
                stringResource(R.string.guide_title),
                style = LedgerType.titleL,
                color = palette.text,
                modifier = Modifier.semantics { heading() }
            )
            Text(
                stringResource(R.string.guide_body),
                style = LedgerType.body,
                color = palette.muted
            )
            V2OnboardingProgress(palette, steps)
            V2RowGroup(palette) {
                steps.forEachIndexed { index, step ->
                    if (index > 0) V2RowDivider(palette)
                    V2OnboardingStepRow(palette, index + 1, step, refreshing, onAction)
                }
            }
            V2PrimaryButton(
                palette,
                stringResource(if (allDone) R.string.guide_done_action else R.string.guide_enter_dashboard),
                onClose,
                Modifier.fillMaxWidth()
            )
            V2EmptyFootnote(palette, stringResource(R.string.guide_footnote))
            Spacer(Modifier.height(LedgerSpace.lg))
        }
    }
}

/** 四段进度条：完成的段填主色，其余发丝线色。 */
@Composable
private fun V2OnboardingProgress(palette: MobileV2Palette, steps: List<V2OnboardingStep>) {
    val description = stringResource(R.string.guide_progress_a11y, steps.doneCount(), steps.size)
    Row(
        Modifier
            .fillMaxWidth()
            .clearAndSetSemantics { contentDescription = description },
        horizontalArrangement = Arrangement.spacedBy(LedgerSpace.xs)
    ) {
        val motion = ledgerMotionEnabled(palette.isEInk)
        steps.forEach { step ->
            // 从系统设置回来、这一步刚做完时，这一段从左往右填满。
            val fill = animateFloatAsState(
                targetValue = if (step.status == V2OnboardingStatus.Done) 1f else 0f,
                animationSpec = ledgerTween(LedgerMotion.GROW_MILLIS, motion, easing = LedgerEasing.EaseOutExpo),
                label = "guideProgress"
            )
            Box(
                Modifier
                    .weight(1f)
                    .height(LedgerSpace.xs)
                    .clip(RoundedCornerShape(LedgerRadius.xs))
                    .background(palette.divider)
                    .drawBehind {
                        val width = size.width * fill.value
                        val left = if (layoutDirection == LayoutDirection.Ltr) 0f else size.width - width
                        drawRect(if (palette.isEInk) palette.text else palette.blue, Offset(left, 0f), Size(width, size.height))
                    }
            )
        }
    }
}

@Composable
private fun V2OnboardingStepRow(
    palette: MobileV2Palette,
    number: Int,
    step: V2OnboardingStep,
    refreshing: Boolean,
    onAction: (V2OnboardingAction) -> Unit
) {
    val statusText = when (step.status) {
        V2OnboardingStatus.Done -> stringResource(R.string.guide_status_done)
        V2OnboardingStatus.Todo -> stringResource(R.string.guide_status_todo)
        V2OnboardingStatus.Blocked -> stringResource(R.string.guide_status_blocked)
        V2OnboardingStatus.Unknown -> stringResource(R.string.guide_status_reading)
    }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = LedgerSpace.md + LedgerSpace.hairline, vertical = LedgerSpace.md)
    ) {
        V2OnboardingBadge(palette, number, step.status)
        Spacer(Modifier.width(LedgerSpace.md))
        Column(Modifier.weight(1f)) {
            Row(
                Modifier.semantics(mergeDescendants = true) {
                    heading()
                    stateDescription = statusText
                },
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    step.title,
                    style = LedgerType.label,
                    color = if (step.status == V2OnboardingStatus.Blocked) palette.muted else palette.text,
                    modifier = Modifier.weight(1f, fill = false)
                )
                Spacer(Modifier.width(LedgerSpace.sm))
                Text(
                    statusText,
                    style = LedgerType.caption,
                    color = when (step.status) {
                        V2OnboardingStatus.Done -> palette.green
                        V2OnboardingStatus.Todo -> palette.amber
                        else -> palette.faint
                    },
                    modifier = Modifier.clearAndSetSemantics { }
                )
            }
            Text(
                step.detail,
                style = LedgerType.meta,
                color = palette.muted,
                modifier = Modifier.padding(top = LedgerSpace.hairline)
            )
            // 做完了按钮就收走；收的途中字还是原来那句。
            val pending = step.takeIf { it.action != null && it.actionLabel != null && it.status == V2OnboardingStatus.Todo }
            val shown = rememberV2Held(pending, keep = pending == null)
            V2Disclosure(palette, pending != null) {
                shown?.action?.let { action ->
                    val label = shown.actionLabel.orEmpty()
                    val recheck = action == V2OnboardingAction.Recheck
                    V2SecondaryButton(
                        palette = palette,
                        label = label,
                        onClick = { onAction(action) },
                        modifier = Modifier.padding(top = LedgerSpace.sm),
                        busyLabel = if (recheck) stringResource(R.string.guide_checking) else label,
                        busy = recheck && refreshing
                    )
                }
            }
        }
    }
}

/** 步骤号圆标：完成是实心对勾，待完成是描边数字，做不了或读取中是淡色数字。换状态时旧的淡出、新的淡入。 */
@Composable
private fun V2OnboardingBadge(palette: MobileV2Palette, number: Int, status: V2OnboardingStatus) {
    V2Swap(palette, status, Modifier.size(28.dp).clip(CircleShape)) { shown ->
        if (shown == V2OnboardingStatus.Done) {
            Box(
                Modifier.fillMaxSize().background(if (palette.isEInk) palette.text else palette.blue),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    Icons.Default.Check,
                    contentDescription = null,
                    tint = if (palette.isEInk) palette.background else palette.onBlue,
                    modifier = Modifier.size(V2_ICON_TEXT)
                )
            }
        } else {
            Box(
                Modifier.fillMaxSize().border(
                    LedgerStroke.hairline,
                    if (shown == V2OnboardingStatus.Todo) palette.outline else palette.divider,
                    CircleShape
                ),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    "$number",
                    style = LedgerType.caption.copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.em),
                    color = if (shown == V2OnboardingStatus.Todo) palette.text else palette.faint
                )
            }
        }
    }
}
