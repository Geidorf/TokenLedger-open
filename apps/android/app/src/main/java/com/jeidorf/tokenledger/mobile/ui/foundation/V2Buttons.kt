package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled

/*
 * 带边界的按钮只有两种（§4.10）：主要动作填色，次要动作描边。圆角、高度、内边距、按压、忙和停用的样子
 * 都在这里定，两个并排时只差填色。只有字的用 [V2TextButton]，只有图标的用 [V2IconButton]；
 * 界面库的按钮不直接用，否则墨水屏上按下没有反馈（[v2StillPress]）。
 */

private val V2_BUTTON_SHAPE = RoundedCornerShape(LedgerRadius.md)
private val V2_BUTTON_PADDING = PaddingValues(horizontal = LedgerSpace.lg, vertical = LedgerSpace.xs)
private val V2_BUTTON_LABEL = LedgerType.label.copy(textAlign = TextAlign.Center)

/** 主要动作停用时的底：正文色的一成多，压在哪种面上都还看得出是个按钮。 */
private const val V2_DISABLED_FILL_ALPHA = 0.12f

/**
 * 主要动作，每屏至多一个。
 *
 * [busy] 时当场停用，不会按出第二次；但那是进度，不是不能按，所以颜色不变，忙满一阵字才换成 [busyLabel]、
 * [icon] 才换成转圈，都占原来的位置。因为别的事按不了时传 [enabled] = false：也等一阵才变淡，快的不闪。
 */
@Composable
internal fun V2PrimaryButton(
    palette: MobileV2Palette,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    busyLabel: String = label,
    busy: Boolean = false,
    enabled: Boolean = true,
    icon: ImageVector? = null
) {
    val tokens = palette.tokens
    val motion = ledgerMotionEnabled(palette.isEInk)
    val interaction = remember { MutableInteractionSource() }
    val lit by rememberV2Lit(palette, on = !rememberV2Overdue(!enabled && !busy))
    val disabledFill = if (tokens.isEInk) tokens.raised else tokens.text.copy(alpha = V2_DISABLED_FILL_ALPHA)
    val fill = v2Blend(disabledFill, tokens.primaryFill, lit)
    val ink = v2Blend(palette.faint, tokens.onPrimaryFill, lit)
    Button(
        onClick = onClick,
        enabled = enabled && !busy,
        interactionSource = interaction,
        shape = V2_BUTTON_SHAPE,
        colors = ButtonDefaults.buttonColors(
            containerColor = fill,
            contentColor = ink,
            disabledContainerColor = fill,
            disabledContentColor = ink
        ),
        contentPadding = V2_BUTTON_PADDING,
        modifier = modifier
            .heightIn(min = LedgerSize.button)
            .pressScale(interaction, motion)
            .v2StillPress(interaction, V2_BUTTON_SHAPE, ink = tokens.onPrimaryFill)
    ) {
        icon?.let {
            // 关掉动画时转不起来的圈什么都没说，图标不换，在忙由字说明。
            V2Swap(palette, rememberV2Overdue(busy) && motion, Modifier.size(V2_ICON_INLINE)) { working ->
                if (working) {
                    CircularProgressIndicator(Modifier.fillMaxSize(), color = ink, strokeWidth = LedgerStroke.focus)
                } else {
                    Icon(it, contentDescription = null, tint = ink, modifier = Modifier.fillMaxSize())
                }
            }
            Spacer(Modifier.width(LedgerSpace.sm))
        }
        V2BusyLabel(label, busyLabel, busy, style = V2_BUTTON_LABEL, color = ink)
    }
}

/**
 * 次要动作（再读一次、加载更多、取消）。[busy] 与 [enabled] 的规矩同 [V2PrimaryButton]；
 * 会丢东西的（退出登录）用 [contentColor] 说明分量。
 */
@Composable
internal fun V2SecondaryButton(
    palette: MobileV2Palette,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    busyLabel: String = label,
    busy: Boolean = false,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    contentColor: Color = palette.text
) {
    val interaction = remember { MutableInteractionSource() }
    val lit by rememberV2Lit(palette, on = !rememberV2Overdue(!enabled && !busy))
    val ink = v2Blend(palette.faint, contentColor, lit)
    OutlinedButton(
        onClick = onClick,
        enabled = enabled && !busy,
        interactionSource = interaction,
        shape = V2_BUTTON_SHAPE,
        border = BorderStroke(LedgerStroke.hairline, palette.outline),
        contentPadding = V2_BUTTON_PADDING,
        modifier = modifier
            .heightIn(min = LedgerSize.button)
            .pressScale(interaction, ledgerMotionEnabled(palette.isEInk))
            .v2StillPress(interaction, V2_BUTTON_SHAPE)
    ) {
        icon?.let {
            Icon(it, contentDescription = null, tint = ink, modifier = Modifier.size(V2_ICON_INLINE))
            Spacer(Modifier.width(LedgerSpace.sm))
        }
        V2BusyLabel(label, busyLabel, busy, style = V2_BUTTON_LABEL, color = ink)
    }
}

/** 只有字的动作：对话框里的确定与取消、卡片里的展开与跳转。 */
@Composable
internal fun V2TextButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape = ButtonDefaults.textShape,
    colors: ButtonColors = ButtonDefaults.textButtonColors(),
    border: BorderStroke? = null,
    contentPadding: PaddingValues = ButtonDefaults.TextButtonContentPadding,
    content: @Composable RowScope.() -> Unit
) {
    val interaction = remember { MutableInteractionSource() }
    TextButton(
        onClick = onClick,
        modifier = modifier.v2StillPress(interaction, shape),
        enabled = enabled,
        shape = shape,
        colors = colors,
        border = border,
        contentPadding = contentPadding,
        interactionSource = interaction,
        content = content
    )
}

/**
 * 只有图标的动作。常见的两种直接用 [V2RoundIconButton]（顶栏）与 [V2IconAction]（卡片里），图标要换、
 * 读屏说明要另写的用这个。压在深色画面上时 [ink] 传图标的颜色。
 */
@Composable
internal fun V2IconButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    interactionSource: MutableInteractionSource = remember { MutableInteractionSource() },
    ink: Color = Color.Unspecified,
    content: @Composable () -> Unit
) {
    IconButton(
        onClick = onClick,
        modifier = modifier.v2StillPress(interactionSource, CircleShape, ink),
        enabled = enabled,
        interactionSource = interactionSource,
        content = content
    )
}
