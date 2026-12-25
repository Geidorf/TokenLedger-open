package com.jeidorf.tokenledger.mobile.share

import android.content.ActivityNotFoundException
import android.content.Intent
import android.view.View
import androidx.compose.animation.core.animate
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.jeidorf.tokenledger.mobile.LedgerAppearance
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.PrivacyStore
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.shouldWrapSharePeriodSelector
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerPalettes
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2BottomSheet
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Floating
import com.jeidorf.tokenledger.mobile.ui.foundation.V2IconButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2IconSwap
import com.jeidorf.tokenledger.mobile.ui.foundation.V2PrimaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2StableChoiceText
import com.jeidorf.tokenledger.mobile.ui.foundation.V2TextButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2HeldFade
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Lit
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Outgoing
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Overdue
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Blend
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Palette
import com.jeidorf.tokenledger.mobile.widget.WidgetRefresher
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class ShareSheetColors(
    val backdrop: Color,
    val surface: Color,
    val raised: Color,
    val selected: Color,
    val text: Color,
    val muted: Color,
    val divider: Color,
    val accent: Color,
    val danger: Color
)

private data class HostSafeBounds(val widthPx: Int, val heightPx: Int)

/**
 * Compose Dialog has its own window. On API 36 it may report zero local safe insets while its
 * decor still extends through the gesture area. Use the hosting activity view's actual root size
 * and system-bar/cutout insets to give the preview a stable, screen-safe content rectangle.
 */
private fun hostSafeBounds(view: View): HostSafeBounds? {
    val root = view.rootView ?: return null
    if (root.width <= 0 || root.height <= 0) return null
    val insets = ViewCompat.getRootWindowInsets(view)
        ?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        ?: return null
    val width = root.width - insets.left - insets.right
    val height = root.height - insets.top - insets.bottom
    return HostSafeBounds(width, height).takeIf { it.widthPx > 0 && it.heightPx > 0 }
}

/**
 * 分享面板的预览色板，只从 `LedgerTokens` 派生（T10.173 §3.1，T10.177）。墨水屏外观沿用浅色一套，
 * 与改造前一致。`selected` 是选中底（`primaryContainerSolid`），上面画 `accent` / `text`；
 * `accent` 取 `primary`（文字与图形用色）。主按钮的一对色由 `V2PrimaryButton` 定；
 * 海报本体的艺术色在 `SharePosterRenderer`，不在此列。
 */
private fun shareSheetColors(appearance: LedgerAppearance): ShareSheetColors {
    val tokens = if (appearance == LedgerAppearance.Dark) LedgerPalettes.Dark else LedgerPalettes.Light
    return ShareSheetColors(
        backdrop = tokens.page,
        surface = tokens.card,
        raised = tokens.raised,
        selected = tokens.primaryContainerSolid,
        text = tokens.text,
        muted = tokens.muted,
        divider = tokens.divider,
        accent = tokens.primary,
        danger = tokens.dangerText
    )
}

/**
 * [stats] 是 [range] 的统计；换了周期、新的还没到时为空，[loading] 说明是在路上还是没读到，
 * 没读到时 [onRetry] 再读一次。
 */
@Composable
internal fun SharePosterSheet(
    stats: StatsData?,
    loading: Boolean,
    range: RangeKey,
    appearance: LedgerAppearance,
    onRangeChange: (RangeKey) -> Unit,
    onRetry: () -> Unit,
    onDismiss: () -> Unit
) {
    val shareRes = LocalContext.current.resources
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var costMasked by remember { mutableStateOf(PrivacyStore.isCostMaskEnabled(context)) }
    var generating by remember { mutableStateOf(false) }
    var generationError by remember { mutableStateOf<String?>(null) }
    // 旧数据不能换个名字充当新周期的：拿不出周期证明的，按还没读到处理。
    val statsMatchRange = stats?.matchesShareRange(range) == true
    // 海报上的金额与应用内同一币种、同一汇率（P5-b）。
    val currency = remember(context) { PrivacyStore.getPreferredCurrency(context) }
    val cnyExchangeRate = remember(context) { PrivacyStore.getCnyExchangeRate(context) }
    val summary = remember(stats, range, costMasked, statsMatchRange, currency, cnyExchangeRate) {
        stats?.takeIf { statsMatchRange }?.let {
            buildShareSummary(
                it,
                range,
                costMasked,
                generatedAt = Instant.now(),
                currency = currency,
                cnyExchangeRate = cnyExchangeRate,
                look = ResourceTextLookup(context.resources)
            )
        }
    }
    val colors = remember(appearance) { shareSheetColors(appearance) }
    val palette = remember(appearance) { v2Palette(appearance) }

    V2BottomSheet(palette, onClosed = onDismiss, container = colors.backdrop) {
        SharePosterPanel(
            summary = summary,
            loading = loading,
            selectedRange = range,
            appearance = appearance,
            costMasked = costMasked,
            generating = generating,
            generationError = generationError,
            onRangeChange = {
                generationError = null
                onRangeChange(it)
            },
            onCostMaskedChange = { next ->
                costMasked = next
                PrivacyStore.setCostMaskEnabled(context, next)
                scope.launch { WidgetRefresher.redrawQuotaWidgets(context) }
            },
            onRetry = onRetry,
            onShare = { selectedSummary, layout ->
                if (!generating) {
                    scope.launch {
                        generating = true
                        generationError = null
                        runCatching {
                            withContext(Dispatchers.IO) {
                                SharePosterFileStore.createSharePayload(context, selectedSummary, layout)
                            }
                        }.onSuccess { payload ->
                            try {
                                context.startActivity(Intent.createChooser(payload.intent, shareRes.getString(R.string.share_chooser_title)))
                            } catch (error: ActivityNotFoundException) {
                                generationError = sharePosterFailureMessage(error, ResourceTextLookup(shareRes))
                            } catch (error: SecurityException) {
                                generationError = sharePosterFailureMessage(error, ResourceTextLookup(shareRes))
                            }
                        }.onFailure { error ->
                            generationError = sharePosterFailureMessage(error, ResourceTextLookup(shareRes))
                        }
                        generating = false
                    }
                }
            }
        )
    }
}

/**
 * 分享面板。周期、海报、版式、费用开关和底下的按钮一直在原位：换了周期，旧海报留着变淡，新的画好直接换上；
 * 没读到就撤下旧海报，说明原因，按钮变成重试。面板不会忽高忽低，手下的东西不挪走。
 */
@Composable
internal fun SharePosterPanel(
    summary: ShareSummary?,
    loading: Boolean,
    selectedRange: RangeKey,
    appearance: LedgerAppearance,
    costMasked: Boolean,
    generating: Boolean,
    generationError: String?,
    initialLayout: ShareLayoutKey = ShareLayoutKey.Scorecard,
    onRangeChange: (RangeKey) -> Unit,
    onCostMaskedChange: (Boolean) -> Unit,
    onRetry: () -> Unit,
    onShare: (ShareSummary, ShareLayoutKey) -> Unit
) {
    val context = LocalContext.current
    // 版式名与说明进资源（ADR-ARCH-296）；`semantics { }` 里不能调 composable，所以取资源实例。
    val shareRes = context.resources
    val largeText = LocalDensity.current.fontScale >= 1.5f
    val colors = remember(appearance) { shareSheetColors(appearance) }
    val palette = remember(appearance) { v2Palette(appearance) }
    var selectedLayoutKey by rememberSaveable(initialLayout.stableKey) {
        mutableStateOf(initialLayout.stableKey)
    }
    var fullscreenLayoutKey by rememberSaveable { mutableStateOf<String?>(null) }
    val selectedLayout = ShareLayoutKey.entries.firstOrNull { it.stableKey == selectedLayoutKey }
        ?: ShareLayoutKey.Scorecard
    val waiting = summary == null && loading
    val unread = remember { ShareUnread() }.at(selectedRange, missing = summary == null, loading = loading)
    val previewWidth = with(LocalDensity.current) { SHARE_PREVIEW_WIDTH.roundToPx() }
        .coerceIn(SHARE_POSTER_PREVIEW_MIN_WIDTH, SHARE_POSTER_PREVIEW_MAX_WIDTH)
    val previews = rememberSharePreviews(summary, withdrawn = unread, widthPx = previewWidth)
    // 面板上这张还是换周期之前的。开关费用、同一周期来了新数据不算：那是同一张海报重画，画好直接换上。
    val outdated = previews != null && previews.summary.range != selectedRange
    val shown = rememberSharePreviewImages(palette, previews, outdated)
    val exportDimensions = remember(context) {
        SharePosterFileStore.targetExportDimensions(context)
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = 790.dp)
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .padding(top = if (largeText) 12.dp else 0.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (largeText) {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    ShareSheetTitle(colors)
                    ShareExportSizePill(colors, exportDimensions)
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        ShareSheetTitle(colors)
                    }
                    ShareExportSizePill(colors, exportDimensions)
                }
            }

            SharePeriodSelector(palette, colors, selectedRange, onRangeChange)

            SharePosterStage(
                palette = palette,
                colors = colors,
                layout = selectedLayout,
                images = shown,
                note = when {
                    unread -> ShareStageNote.Unread
                    waiting || outdated -> ShareStageNote.Reading
                    previews == null -> ShareStageNote.Drawing
                    else -> ShareStageNote.OpenHint
                },
                range = selectedRange,
                onOpen = { fullscreenLayoutKey = selectedLayout.stableKey }.takeIf { previews != null }
            )

            Text(
                shareRes.getString(R.string.share_choose_layout),
                color = colors.text,
                fontSize = LedgerFont.body,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.semantics { heading() }
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                ShareLayoutKey.entries.forEach { layout ->
                    ShareLayoutOption(
                        palette = palette,
                        colors = colors,
                        layout = layout,
                        selected = selectedLayout == layout,
                        images = shown,
                        onSelect = { selectedLayoutKey = layout.stableKey }
                    )
                }
            }

            HorizontalDivider(color = colors.divider)
            ShareCostRow(palette, colors, costMasked, onCostMaskedChange)
        }

        Surface(
            color = colors.backdrop,
            tonalElevation = 3.dp,
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                // 分隔线与错误算一格：错误的上间距写在自己身上，出现和收走时按钮平滑让位。
                Column {
                    HorizontalDivider(color = colors.divider)
                    val shownError = rememberV2Held(generationError, keep = generationError == null)
                    V2Disclosure(palette, generationError != null) {
                        shownError?.let { error ->
                            Surface(
                                modifier = Modifier.padding(top = 8.dp),
                                shape = RoundedCornerShape(12.dp),
                                color = colors.danger.copy(alpha = 0.12f)
                            ) {
                                Text(
                                    error,
                                    color = colors.danger,
                                    fontSize = LedgerFont.caption,
                                    modifier = Modifier
                                        .padding(12.dp)
                                        .semantics { liveRegion = LiveRegionMode.Assertive }
                                )
                            }
                        }
                    }
                }
                V2PrimaryButton(
                    palette = palette,
                    label = shareRes.getString(
                        when {
                            unread -> R.string.common_retry
                            generationError == null -> R.string.share_generate_and_share
                            else -> R.string.share_retry_generate
                        }
                    ),
                    onClick = { if (unread) onRetry() else summary?.let { onShare(it, selectedLayout) } },
                    modifier = Modifier.fillMaxWidth(),
                    busyLabel = shareRes.getString(if (unread) R.string.common_loading else R.string.share_generating_png),
                    busy = generating || (unread && waiting),
                    enabled = unread || summary != null,
                    icon = if (unread) Icons.Default.Refresh else Icons.Default.Image
                )
                Text(
                    shareRes.getString(R.string.share_transport_note),
                    color = colors.muted,
                    fontSize = LedgerFont.caption,
                    lineHeight = 13.sp
                )
            }
        }
    }

    // 大图放大的就是面板上这一张。
    previews?.let { drawn ->
        fullscreenLayoutKey
            ?.let { stableKey -> ShareLayoutKey.entries.firstOrNull { it.stableKey == stableKey } }
            ?.let { layout ->
                SharePosterFullscreenPreview(
                    palette = palette,
                    summary = drawn.summary,
                    layout = layout,
                    preview = drawn[layout],
                    onDismiss = { fullscreenLayoutKey = null }
                )
            }
    }
}

/**
 * 选中的周期没读到。点了重试、正在重读的时候也算：原因和「重试」留在原处，由按钮说在忙；
 * 换一个周期就是另一件事，从头说起。
 */
internal class ShareUnread {
    private var range: RangeKey? = null

    fun at(selected: RangeKey, missing: Boolean, loading: Boolean): Boolean {
        if (missing && !loading) range = selected else if (!missing || range != selected) range = null
        return range != null
    }
}

/** 主预览现在是怎么回事：能点开看、选中的周期还在读、读到了正在画第一张、没读到。 */
private enum class ShareStageNote { OpenHint, Reading, Drawing, Unread }

/** 主预览在屏上的宽；海报一律 9:16。 */
private val SHARE_PREVIEW_WIDTH = 184.dp
private const val SHARE_POSTER_ASPECT = SHARE_POSTER_WIDTH / SHARE_POSTER_HEIGHT.toFloat()

/** 屏上正在画的一套预览。大小六张用同一份深浅：一起出现、一起变淡、一起亮回来。 */
private class SharePreviewImages(val previews: SharePreviews?, val dim: Modifier)

@Composable
private fun rememberSharePreviewImages(
    palette: MobileV2Palette,
    previews: SharePreviews?,
    outdated: Boolean
): SharePreviewImages {
    val here = rememberV2Lit(palette, on = previews != null)
    val held = rememberV2HeldFade(palette, previous = outdated)
    val drawn = rememberV2Held(previews, keep = previews == null)
    val dim = remember(here, held) { Modifier.graphicsLayer { alpha = here.value * held.value } }
    return remember(drawn, dim) { SharePreviewImages(drawn, dim) }
}

/**
 * 主预览和它下面的一句话（[note]）。没有海报时是一张空卡，位子不变；等得够久才转圈、才说在读。
 * 换版式时旧的一张盖在上面淡出，看得出换的是同一张海报的版式。
 */
@Composable
private fun ColumnScope.SharePosterStage(
    palette: MobileV2Palette,
    colors: ShareSheetColors,
    layout: ShareLayoutKey,
    images: SharePreviewImages,
    note: ShareStageNote,
    range: RangeKey,
    onOpen: (() -> Unit)?
) {
    val shareRes = LocalContext.current.resources
    val overdue = rememberV2Overdue(
        active = note == ShareStageNote.Reading || note == ShareStageNote.Drawing,
        atStart = false
    )
    // 点按挂在卡片裁切的里面，按下的水波纹跟着圆角走。
    val open = if (onOpen == null) Modifier else Modifier
        .clickable(
            role = Role.Button,
            onClickLabel = shareRes.getString(R.string.share_open_fullscreen),
            onClick = onOpen
        )
        .semantics {
            contentDescription = shareRes.getString(
                R.string.share_poster_preview_a11y,
                shareRes.getString(layout.labelRes)
            )
        }
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = colors.raised,
        shadowElevation = 4.dp,
        modifier = Modifier
            .align(Alignment.CenterHorizontally)
            .width(SHARE_PREVIEW_WIDTH)
    ) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(SHARE_POSTER_ASPECT).then(open),
            contentAlignment = Alignment.Center
        ) {
            images.previews?.let { previews ->
                // 换了一套预览就从头来：旧版式的淡出只在同一套里有意义。
                val outgoing = key(previews) { rememberV2Outgoing(palette, layout) }
                Box(images.dim.fillMaxSize()) {
                    Image(
                        bitmap = previews[layout],
                        contentDescription = shareRes.getString(
                            R.string.share_poster_preview_916_a11y,
                            shareRes.getString(layout.labelRes)
                        ).takeIf { onOpen != null },
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize()
                    )
                    outgoing.value?.let { leaving ->
                        Image(
                            bitmap = previews[leaving],
                            contentDescription = null,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize().graphicsLayer { alpha = outgoing.alpha }
                        )
                    }
                }
            }
            // 关掉动画时转不起来的圈什么都没说，在读由下面那句话说明。
            V2Floating(palette, visible = overdue && onOpen == null && ledgerMotionEnabled(palette.isEInk)) {
                CircularProgressIndicator(color = colors.accent)
            }
        }
    }
    val hint = shareRes.getString(R.string.share_open_fullscreen_hint)
    val reading = shareRes.getString(R.string.share_reading_range, shareRes.getString(range.labelRes))
    val failed = shareRes.getString(R.string.share_read_failed, shareRes.getString(range.labelRes))
    V2StableChoiceText(
        options = listOf(hint, reading, failed),
        value = when (note) {
            ShareStageNote.OpenHint -> hint
            ShareStageNote.Unread -> failed
            // 读得快的不闪一句「正在读取」：没到时候之前，有海报就还是原来那句，没有就先空着。
            ShareStageNote.Reading -> if (overdue) reading else if (onOpen != null) hint else ""
            ShareStageNote.Drawing -> ""
        },
        style = LocalTextStyle.current.copy(fontSize = LedgerFont.caption, textAlign = TextAlign.Center),
        color = colors.muted,
        modifier = Modifier
            .align(Alignment.CenterHorizontally)
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }
    )
}

/** 一种版式：缩略图、名字、一句说明。选中的底和边框渐显，卡的大小不变。 */
@Composable
private fun ShareLayoutOption(
    palette: MobileV2Palette,
    colors: ShareSheetColors,
    layout: ShareLayoutKey,
    selected: Boolean,
    images: SharePreviewImages,
    onSelect: () -> Unit
) {
    val shareRes = LocalContext.current.resources
    val lit by rememberV2Lit(palette, selected)
    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = Modifier
            .width(112.dp)
            .clip(shape)
            .background(v2Blend(colors.surface, colors.selected, lit))
            .border(1.5.dp, colors.accent.copy(alpha = lit), shape)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect)
            .semantics(mergeDescendants = true) {
                this.selected = selected
                role = Role.RadioButton
                stateDescription = shareRes.getString(
                    if (selected) R.string.share_selected else R.string.share_not_selected
                )
                contentDescription = shareRes.getString(
                    R.string.share_layout_option_a11y,
                    shareRes.getString(layout.labelRes),
                    shareRes.getString(layout.descriptionRes)
                )
            }
            .padding(8.dp)
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(SHARE_POSTER_ASPECT)
                .clip(RoundedCornerShape(8.dp))
                .background(colors.raised)
        ) {
            images.previews?.let { previews ->
                Image(
                    bitmap = previews[layout],
                    contentDescription = null,
                    contentScale = ContentScale.Fit,
                    modifier = images.dim.fillMaxSize()
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(shareRes.getString(layout.labelRes), color = colors.text, fontSize = LedgerFont.caption, fontWeight = FontWeight.SemiBold, maxLines = 1)
        Text(shareRes.getString(layout.descriptionRes), color = colors.muted, fontSize = LedgerFont.caption, lineHeight = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/** 隐藏费用：整行都能点，不用对准开关。 */
@Composable
private fun ShareCostRow(
    palette: MobileV2Palette,
    colors: ShareSheetColors,
    costMasked: Boolean,
    onCostMaskedChange: (Boolean) -> Unit
) {
    val shareRes = LocalContext.current.resources
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(V2_PRESS_SHAPE)
            .toggleable(value = costMasked, role = Role.Switch, onValueChange = onCostMaskedChange)
            .semantics(mergeDescendants = true) {
                stateDescription = shareRes.getString(
                    if (costMasked) R.string.share_cost_hidden else R.string.share_cost_visible
                )
            },
        verticalAlignment = Alignment.CenterVertically
    ) {
        V2IconSwap(palette, if (costMasked) Icons.Default.VisibilityOff else Icons.Default.Visibility, colors.muted)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(shareRes.getString(R.string.share_hide_cost), color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = LedgerFont.body)
            Text(
                shareRes.getString(
                    if (costMasked) R.string.share_cost_policy_hidden else R.string.share_cost_policy_visible
                ),
                color = colors.muted,
                fontSize = LedgerFont.caption
            )
        }
        Switch(checked = costMasked, onCheckedChange = null)
    }
}

/**
 * 全屏看图。打开就先把预览放大垫着，高清的在后台画好再淡入，点开不等。
 * 双击从手指点的那一处放大，捏合与拖动都跟着手，随时能接手正在放大的那一段。
 */
@Composable
private fun SharePosterFullscreenPreview(
    palette: MobileV2Palette,
    summary: ShareSummary,
    layout: ShareLayoutKey,
    preview: ImageBitmap,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val shareRes = context.resources
    val hostView = LocalView.current
    val density = LocalDensity.current
    // Reading configuration re-evaluates the host bounds after an orientation change.
    val configuration = LocalConfiguration.current
    val safeBounds = remember(hostView, configuration.screenWidthDp, configuration.screenHeightDp) {
        hostSafeBounds(hostView)
    }
    val safeWidth = safeBounds?.let { with(density) { it.widthPx.toDp() } }
    val safeHeight = safeBounds?.let { with(density) { it.heightPx.toDp() } }
    val (posterWidth, posterHeight) = remember(context) { SharePosterFileStore.targetExportDimensions(context) }
    val poster = rememberFullSharePoster(summary, layout, posterWidth, posterHeight)
    val sharp = rememberV2Lit(palette, on = poster != null)
    val motion = ledgerMotionEnabled(palette.isEInk)
    val scope = rememberCoroutineScope()
    val zoom = remember(layout, safeBounds) { SharePosterZoomState(scope) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false
        )
    ) {
        Box(
            modifier = Modifier
                .then(
                    if (safeWidth != null && safeHeight != null) {
                        Modifier.width(safeWidth).height(safeHeight)
                    } else {
                        Modifier.fillMaxSize()
                    }
                )
                .background(Color.Black)
                .semantics {
                    contentDescription = shareRes.getString(
                        R.string.share_fullscreen_preview_a11y,
                        shareRes.getString(layout.labelRes)
                    )
                }
                // 手势挂在不缩放的外层：挂在图上的话，放大几倍，拖动就慢几倍。
                .pointerInput(zoom, motion, posterWidth, posterHeight) {
                    detectTapGestures(
                        onDoubleTap = { at ->
                            zoom.doubleTapped(at.x - size.width / 2f, at.y - size.height / 2f, posterFrame(posterWidth, posterHeight), motion)
                        }
                    )
                }
                .pointerInput(zoom, posterWidth, posterHeight) {
                    detectTransformGestures { at, pan, by, _ ->
                        zoom.pinched(by, at.x - size.width / 2f, at.y - size.height / 2f, pan.x, pan.y, posterFrame(posterWidth, posterHeight))
                    }
                }
        ) {
            Box(
                Modifier
                    .align(Alignment.Center)
                    .padding(horizontal = SHARE_FULLSCREEN_INSET_X, vertical = SHARE_FULLSCREEN_INSET_Y)
                    .aspectRatio(posterWidth / posterHeight.toFloat())
                    .graphicsLayer {
                        scaleX = zoom.shown.scale
                        scaleY = zoom.shown.scale
                        translationX = zoom.shown.x
                        translationY = zoom.shown.y
                    }
            ) {
                // 预览一律 9:16，导出的图跟着这台设备的屏幕走：高清的盖在上面淡入，图不会突然长高一截。
                Image(
                    bitmap = preview,
                    contentDescription = null,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize()
                )
                poster?.let { full ->
                    Image(
                        bitmap = full,
                        contentDescription = null,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize().graphicsLayer { alpha = sharp.value }
                    )
                }
            }
            Surface(
                color = Color.Black.copy(alpha = 0.72f),
                shape = RoundedCornerShape(999.dp),
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(start = 16.dp, top = 18.dp)
            ) {
                val scaleText by remember(zoom) {
                    derivedStateOf { String.format(java.util.Locale.US, "%.1f", zoom.target.scale) }
                }
                Text(
                    shareRes.getString(
                        R.string.share_fullscreen_caption,
                        shareRes.getString(layout.labelRes),
                        posterWidth,
                        posterHeight,
                        scaleText
                    ),
                    color = Color.White,
                    fontSize = LedgerFont.caption,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                )
            }
            V2IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(end = 10.dp, top = 8.dp)
                    .semantics { contentDescription = shareRes.getString(R.string.share_close_fullscreen) },
                ink = Color.White
            ) {
                Icon(Icons.Default.Close, contentDescription = null, tint = Color.White)
            }
            Text(
                shareRes.getString(R.string.share_zoom_hint),
                color = Color.White.copy(alpha = 0.78f),
                fontSize = LedgerFont.caption,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 20.dp)
            )
        }
    }
}

/** 全屏看图时图的四周：左右留一线，上下让出说明和关闭按钮。 */
private val SHARE_FULLSCREEN_INSET_X = 12.dp
private val SHARE_FULLSCREEN_INSET_Y = 52.dp

private fun PointerInputScope.posterFrame(posterWidth: Int, posterHeight: Int): SharePosterFrame = SharePosterFrame.fit(
    width = size.width.toFloat(),
    height = size.height.toFloat(),
    insetX = SHARE_FULLSCREEN_INSET_X.toPx(),
    insetY = SHARE_FULLSCREEN_INSET_Y.toPx(),
    posterWidth = posterWidth,
    posterHeight = posterHeight
)

private class SharePosterZoomState(private val scope: CoroutineScope) {
    /** 此刻画出来的样子，只在绘制阶段读。 */
    var shown by mutableStateOf(SharePosterZoom())
        private set

    /** 要去的样子。角标按它写：双击放大的途中，倍率不一路数上去。 */
    var target by mutableStateOf(SharePosterZoom())
        private set

    private var glide: Job? = null

    /** 从此刻画出来的样子接着走，正在放大时捏住也不跳一下。 */
    fun pinched(by: Float, atX: Float, atY: Float, panX: Float, panY: Float, frame: SharePosterFrame) {
        glide?.cancel()
        target = shown.pinched(by, atX, atY, panX, panY, frame)
        shown = target
    }

    fun doubleTapped(atX: Float, atY: Float, frame: SharePosterFrame, motion: Boolean) {
        glide?.cancel()
        val from = shown
        val to = if (target.scale > SharePosterZoom.MIN_SCALE) SharePosterZoom() else from.magnifiedAt(atX, atY, frame)
        target = to
        glide = scope.launch {
            animate(0f, 1f, animationSpec = ledgerTween(LedgerMotion.EMPHASIZED_MILLIS, motion)) { fraction, _ ->
                shown = from.towards(to, fraction)
            }
        }
    }
}

/** 面板标题与副题，直接排进调用方的 Column。 */
@Composable
private fun ShareSheetTitle(colors: ShareSheetColors) {
    val shareRes = LocalContext.current.resources
    Text(
        shareRes.getString(R.string.share_generate_title),
        color = colors.text,
        style = LedgerType.titleL,
        modifier = Modifier.semantics { heading() }
    )
    Text(shareRes.getString(R.string.share_generate_subtitle), color = colors.muted, fontSize = LedgerFont.label)
}

@Composable
private fun ShareExportSizePill(colors: ShareSheetColors, exportDimensions: Pair<Int, Int>) {
    val shareRes = LocalContext.current.resources
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = colors.raised
    ) {
        Text(
            shareRes.getString(
                R.string.share_export_dimensions,
                exportDimensions.first,
                exportDimensions.second,
                shareExportAspectLabel(exportDimensions.first, exportDimensions.second)
            ),
            color = colors.muted,
            fontSize = LedgerFont.caption,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
        )
    }
}

@Composable
private fun SharePeriodSelector(
    palette: MobileV2Palette,
    colors: ShareSheetColors,
    selectedRange: RangeKey,
    onRangeChange: (RangeKey) -> Unit
) {
    val shareRes = LocalContext.current.resources
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            shareRes.getString(R.string.share_period_title),
            color = colors.text,
            fontSize = LedgerFont.body,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() }
        )
        if (selectedRange == RangeKey.Custom) {
            Text(
                shareRes.getString(R.string.share_custom_range_note),
                color = colors.muted,
                fontSize = LedgerFont.label
            )
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val wrapPeriods = shouldWrapSharePeriodSelector(
                widthDp = maxWidth.value.toInt(),
                fontScale = LocalDensity.current.fontScale
            )
            if (wrapPeriods) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SHARE_PERIOD_RANGES.chunked(3).forEach { rowRanges ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            rowRanges.forEach { range ->
                                SharePeriodOption(
                                    palette = palette,
                                    colors = colors,
                                    range = range,
                                    selected = selectedRange == range,
                                    onRangeChange = onRangeChange,
                                    modifier = Modifier.weight(1f)
                                )
                            }
                            repeat(3 - rowRanges.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    SHARE_PERIOD_RANGES.forEach { range ->
                        SharePeriodOption(
                            palette = palette,
                            colors = colors,
                            range = range,
                            selected = selectedRange == range,
                            onRangeChange = onRangeChange
                        )
                    }
                }
            }
        }
    }
}

/** 分享面板只能直接发起无需额外日期参数的查询。 */
internal val SHARE_PERIOD_RANGES = listOf(
    RangeKey.Today,
    RangeKey.Week,
    RangeKey.Month,
    RangeKey.Year,
    RangeKey.All
)

/** 一个周期。选中靠底色、字色和一圈边说明；字重不变，选中时不会变宽把旁边的挤开。 */
@Composable
private fun SharePeriodOption(
    palette: MobileV2Palette,
    colors: ShareSheetColors,
    range: RangeKey,
    selected: Boolean,
    onRangeChange: (RangeKey) -> Unit,
    modifier: Modifier = Modifier
) {
    val shareRes = LocalContext.current.resources
    val lit by rememberV2Lit(palette, selected)
    V2TextButton(
        onClick = { onRangeChange(range) },
        modifier = modifier
            .heightIn(min = 48.dp)
            .widthIn(min = 66.dp)
            .semantics {
                this.selected = selected
                role = Role.RadioButton
                stateDescription = shareRes.getString(
                    if (selected) R.string.share_selected else R.string.share_not_selected
                )
            },
        colors = ButtonDefaults.textButtonColors(
            containerColor = v2Blend(colors.surface, colors.selected, lit),
            contentColor = v2Blend(colors.muted, colors.accent, lit)
        ),
        border = BorderStroke(LedgerStroke.hairline, colors.accent.copy(alpha = lit)),
        shape = RoundedCornerShape(11.dp)
    ) {
        Text(
            if (range == RangeKey.All) shareRes.getString(R.string.share_period_milestone) else shareRes.getString(range.labelRes),
            fontSize = LedgerFont.label,
            fontWeight = FontWeight.Medium
        )
    }
}

@Composable
internal fun SharePosterPreviewHost(
    summary: ShareSummary,
    appearance: LedgerAppearance = LedgerAppearance.Dark,
    initialLayout: ShareLayoutKey = ShareLayoutKey.Scorecard
) {
    Box(Modifier.fillMaxSize().background(shareSheetColors(appearance).backdrop), contentAlignment = Alignment.BottomCenter) {
        SharePosterPanel(
            summary = summary,
            loading = false,
            selectedRange = summary.range,
            appearance = appearance,
            costMasked = summary.costMasked,
            generating = false,
            generationError = null,
            initialLayout = initialLayout,
            onRangeChange = {},
            onCostMaskedChange = {},
            onRetry = {},
            onShare = { _, _ -> }
        )
    }
}
