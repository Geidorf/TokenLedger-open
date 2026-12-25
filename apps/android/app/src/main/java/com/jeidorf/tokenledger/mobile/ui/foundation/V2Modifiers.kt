package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import android.content.res.Resources
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import com.jeidorf.tokenledger.mobile.LedgerEasing
import com.jeidorf.tokenledger.mobile.LedgerMotion
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.inSentence
import com.jeidorf.tokenledger.mobile.renderLabel
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import com.jeidorf.tokenledger.mobile.ledgerTween
import com.jeidorf.tokenledger.mobile.TextLookup
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderTokensLabel

/**
 * 离散对象（按钮、卡片、分段、图标按钮）的按压反馈：缩到 97%（§3.9 `PRESS`，桌面 `--press-scale`）。
 * 列表行保留 M3 水波纹，不缩放。缩放值在绘制阶段读，按一下只重画这一块，不重组它里面的内容。
 */
@Composable
internal fun Modifier.pressScale(
    interactionSource: InteractionSource,
    motionEnabled: Boolean,
    pressedScale: Float = LedgerMotion.PRESSED_SCALE
): Modifier {
    val pressed by interactionSource.collectIsPressedAsState()
    val scale = animateFloatAsState(
        targetValue = if (pressed) pressedScale else 1f,
        animationSpec = ledgerTween(LedgerMotion.PRESS_MILLIS, motionEnabled),
        label = "pressScale"
    )
    return graphicsLayer { scaleX = scale.value; scaleY = scale.value }
}

/**
 * §3.3 L1 卡片纵深，一律不用色调抬升：
 * - 深色：1dp `cardBorder`（= divider）边 + 顶部 1dp 白 3.5% 内高光，无投影（深色下阴影看不见）；
 * - 浅色：1dp 墨 6% 边 + 短柔阴影（桌面 `--shadow-card`），阴影色取 `shadow`；
 * - 墨水屏：1.5dp 黑边，无阴影、无高光。
 * 内容裁到 [shape]；底色是 `card`。
 */
internal fun Modifier.ledgerCardDepth(colors: LedgerColors, shape: Shape): Modifier {
    val lifted = if (colors.shadow.alpha > 0f && !colors.isDark) {
        shadow(
            elevation = LedgerElevation.card,
            shape = shape,
            clip = false,
            ambientColor = colors.shadow,
            spotColor = colors.shadow
        )
    } else {
        this
    }
    val stroke = if (colors.isEInk) LedgerStroke.einkCard else LedgerStroke.hairline
    return lifted
        .border(stroke, colors.cardBorder, shape)
        .background(colors.card, shape)
        .clip(shape)
        .then(
            if (colors.cardHighlight.alpha > 0f) {
                Modifier.drawBehind {
                    // 紧贴 1dp 边框内侧的一条高光带；圆角处由外层裁剪自然收口。
                    val band = LedgerStroke.hairline.toPx()
                    drawRect(colors.cardHighlight, topLeft = Offset(0f, band), size = Size(size.width, band))
                }
            } else {
                Modifier
            }
        )
}

/**
 * 条填到了几成。读数换了滑到新长度，第一次出现直接就位；行底的数据条、占比、步骤、额度都是这一拍。
 * 同一个位置换了另一个人时不该滑——列表行要按名字认身份（`key(...)`），否则条会从上一个占这行的人的
 * 长度滑过来，说的是假话。请在绘制阶段读，动画进行中只重画，不重组整行。
 */
@Composable
internal fun rememberV2Fill(palette: MobileV2Palette, fraction: Float): State<Float> = animateFloatAsState(
    targetValue = fraction.coerceIn(0f, 1f),
    animationSpec = ledgerTween(
        LedgerMotion.GROW_MILLIS,
        ledgerMotionEnabled(palette.isEInk),
        easing = LedgerEasing.EaseOutExpo
    ),
    label = "fill"
)

/**
 * 一条从行首往行尾填的条，应用里的条都长这样：两头圆，填到哪就到哪，中间不断开，末端不另点一个点
 * （界面库自带的进度条两样都有，没人知道那个点说的是什么）。
 * 颜色与 [fraction] 在绘制阶段读；宽度由调用方给。
 */
internal fun Modifier.v2Bar(
    height: Dp,
    track: () -> Color,
    color: () -> Color,
    fraction: () -> Float
): Modifier = height(height).clip(CircleShape).drawBehind {
    drawRect(track())
    val width = size.width * fraction()
    if (width > 0f) {
        val left = if (layoutDirection == LayoutDirection.Ltr) 0f else size.width - width
        drawRoundRect(color(), Offset(left, 0f), Size(width, size.height), CornerRadius(size.height / 2f))
    }
}

/** 行底的细数据条，见 [rememberV2Fill]。先画条、再把里面裁成圆角：圆角是给按下的水波纹的，不该把条的两头切斜。 */
@Composable
internal fun Modifier.v2DataBarBackground(
    palette: MobileV2Palette,
    color: Color,
    fraction: Float
): Modifier {
    val filled = rememberV2Fill(palette, fraction)
    return drawWithCache {
        val thickness = LedgerStroke.dataBarCompact.toPx()
        val barAlpha = if (palette.isEInk) 0.65f else 0.45f
        val barColor = (if (palette.isEInk) palette.text else color).copy(alpha = barAlpha)
        val topLeft = Offset(0f, (size.height - thickness).coerceAtLeast(0f))
        val cornerRadius = CornerRadius(thickness / 2f, thickness / 2f)
        onDrawBehind {
            val width = size.width * filled.value
            if (width > 0f) {
                drawRoundRect(
                    color = barColor,
                    topLeft = topLeft,
                    size = Size(width, thickness),
                    cornerRadius = cornerRadius
                )
            }
        }
    }.clip(RoundedCornerShape(LedgerRadius.sm))
}

/** 占比、几步做完了几步：见 [v2Bar]。墨水屏没有浅底可用，空着的那截只留一圈边，和填满的分得开。 */
@Composable
internal fun Modifier.v2FillBar(palette: MobileV2Palette, fraction: Float, color: Color, track: Color): Modifier {
    val filled = rememberV2Fill(palette, fraction)
    val edge = if (palette.isEInk) Modifier.border(LedgerStroke.hairline, palette.text, CircleShape) else Modifier
    val empty = if (palette.isEInk) Color.Transparent else track
    return this.then(edge).v2Bar(LedgerSize.dataBar, { empty }, { color }, { filled.value })
}

internal fun nextTokenDisplayMode(current: TokenDisplayMode): TokenDisplayMode = when (current) {
    TokenDisplayMode.Effective -> TokenDisplayMode.All
    TokenDisplayMode.All -> TokenDisplayMode.Effective
}

/**
 * 口径切换开关：向 TalkBack 暴露 Switch 状态，点击即在两个口径间切换。
 *
 * 两个标签与 [TextLookup] 都由 `current` 与 `resources` 在这里推出——它们此前在 11 个调用点各写一遍
 * （`LocalContext.current.resources`、`renderLabel(res)`、`nextTokenDisplayMode(current).renderLabel(res)`、
 * `ResourceTextLookup(res)`）。少写或写错一处不会有任何测试红，只会在读屏时念错当前口径；
 * 而这个开关存在的意义正是让读屏念对口径。
 *
 * 为什么是 `@Composable` 而不是纯 Modifier 扩展：ADR-ARCH-269 当初让它保持「拿不到 Resources」，
 * 是为了不让写死的中文进到英文界面。现在资源由调用方以参数传入、文案全在 strings.xml，
 * 那条约束已经由「文案不写死」满足，不需要再靠「扩展拿不到资源」来保证。
 * 合成一个声明后，语义逻辑与取资源在同一处，改动只看一个函数。
 */
@Composable
internal fun Modifier.tokenModeToggle(
    current: TokenDisplayMode,
    onChange: (TokenDisplayMode) -> Unit,
    resources: Resources,
    displayedValue: String? = null
): Modifier {
    val next = nextTokenDisplayMode(current)
    val look = ResourceTextLookup(resources)
    val currentLabel = current.renderTokensLabel(resources)
    val nextLabel = next.renderTokensLabel(resources).inSentence()
    return toggleable(
        value = current == TokenDisplayMode.All,
        role = Role.Switch,
        onValueChange = { showAll ->
            onChange(if (showAll) TokenDisplayMode.All else TokenDisplayMode.Effective)
        }
    ).semantics(mergeDescendants = displayedValue != null) {
        contentDescription = if (displayedValue == null) {
            look.text(R.string.token_toggle_hint, currentLabel, nextLabel)
        } else {
            look.text(R.string.token_toggle_hint_value, currentLabel, displayedValue, nextLabel)
        }
        stateDescription = look.text(R.string.token_toggle_state, currentLabel.inSentence())
        onClick(look.text(R.string.token_toggle_action, nextLabel), null)
    }
}
