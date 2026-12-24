package com.jeidorf.tokenledger.mobile.ui.navigation

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE
import com.jeidorf.tokenledger.mobile.ui.foundation.pressScale
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2MarkerSlot
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R

/** 悬浮导航胶囊的外圆角与选中胶囊圆角（重构方案 v2：容器 16、选中项 11，同心差 5 = 内边距）。 */
private val DockRadius = 16.dp
private val DockItemRadius = 11.dp
private val DockPadding = 5.dp

/**
 * 底部导航（重构方案 v2）：悬浮在页面上方的一整条胶囊——容器是卡片色加 1dp 发丝边，
 * 选中项下面垫一块实底，换页时从旧的一格滑到新的一格，图标与文字由弱色变正文色。
 *
 * 不用 M3 [androidx.compose.material3.NavigationBar]：它的指示器做不出整条胶囊。每一项仍是
 * 带 `切换到 $label` 动作名的单选项（契约「Android dashboard top actions and navigation expose
 * explicit TalkBack actions」），48dp 以上命中区；墨水屏没有阴影也不滑动，选中项靠 `selected` 实底区分。
 */
@Composable
internal fun V2NavigationBar(
    palette: MobileV2Palette,
    selected: MobileDestination,
    onSelect: (MobileDestination) -> Unit,
    destinations: List<MobileDestination> = MobileDestination.entries
) {
    val tokens = palette.tokens
    val shape = RoundedCornerShape(DockRadius)
    val marker = rememberV2MarkerSlot(palette, destinations.indexOf(selected), destinations.size)
    val markerFill = v2DockSelectedFill(palette)
    // 每一格的左沿与宽度，摆放时记下、绘制时用：格宽按整像素分配，另算一遍会和格子差出半个像素。
    val cells = remember(destinations.size) { FloatArray(destinations.size * 2) }
    Box(
        Modifier
            .fillMaxWidth()
            .windowInsetsPadding(WindowInsets.navigationBars)
            .padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 12.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .then(if (tokens.isEInk) Modifier else Modifier.shadow(12.dp, shape, clip = false))
                .clip(shape)
                .background(tokens.card)
                .border(if (tokens.isEInk) LedgerStroke.einkCard else LedgerStroke.hairline, tokens.divider, shape)
                .padding(DockPadding)
                .drawBehind {
                    val slot = marker.value.coerceIn(0f, destinations.lastIndex.toFloat())
                    val from = slot.toInt() * 2
                    val to = (from + 2).coerceAtMost(cells.size - 2)
                    val part = slot - slot.toInt()
                    drawRoundRect(
                        color = markerFill,
                        topLeft = Offset(cells[from] + (cells[to] - cells[from]) * part, 0f),
                        size = Size(cells[from + 1] + (cells[to + 1] - cells[from + 1]) * part, size.height),
                        cornerRadius = CornerRadius(DockItemRadius.toPx())
                    )
                },
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            destinations.forEachIndexed { index, destination ->
                // `semantics { }` 不是 composable 上下文（ADR-ARCH-274）。
                val switchLabel = LocalContext.current.resources.getString(
                    R.string.nav_switch_to,
                    LocalContext.current.resources.getString(destination.labelRes)
                )
                V2DockItem(
                    palette = palette,
                    destination = destination,
                    isSelected = selected == destination,
                    onClick = { onSelect(destination) },
                    onCell = { left, width ->
                        cells[index * 2] = left
                        cells[index * 2 + 1] = width
                    },
                    modifier = Modifier.semantics {
                        onClick(switchLabel, null)
                    }
                )
            }
        }
    }
}

/** 选中胶囊的底色：深色取最高一档容器、浅色取 raised，墨水屏走 selected（纯黑反白之外的实底）。 */
internal fun v2DockSelectedFill(palette: MobileV2Palette): Color {
    val tokens = palette.tokens
    return when {
        tokens.isEInk -> tokens.selected
        tokens.isDark -> tokens.surfaceContainerHighest
        else -> tokens.raised
    }
}

@Composable
private fun RowScope.V2DockItem(
    palette: MobileV2Palette,
    destination: MobileDestination,
    isSelected: Boolean,
    onClick: () -> Unit,
    onCell: (left: Float, width: Float) -> Unit,
    modifier: Modifier
) {
    val tokens = palette.tokens
    val motion = ledgerMotionEnabled(tokens.isEInk)
    val interactionSource = remember { MutableInteractionSource() }
    val content by key(palette) {
        animateColorAsState(
            when {
                isSelected && tokens.isEInk -> tokens.onSelected
                isSelected -> tokens.text
                else -> tokens.muted
            },
            animationSpec = ledgerTween(LedgerMotion.FAST_MILLIS, motion),
            label = "dockContent"
        )
    }
    Column(
        modifier = modifier
            .weight(1f)
            .onPlaced { onCell(it.positionInParent().x, it.size.width.toFloat()) }
            .heightIn(min = 48.dp)
            .pressScale(interactionSource, motion)
            .clip(RoundedCornerShape(DockItemRadius))
            .semantics { selected = isSelected }
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                role = Role.Tab,
                onClick = onClick
            )
            .padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        Icon(destination.icon, contentDescription = null, tint = content, modifier = Modifier.size(V2_ICON_INLINE))
        Text(
            LocalContext.current.resources.getString(destination.labelRes),
            color = content,
            fontSize = LedgerFont.caption,
            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
            textAlign = TextAlign.Center,
            maxLines = 1
        )
    }
}
