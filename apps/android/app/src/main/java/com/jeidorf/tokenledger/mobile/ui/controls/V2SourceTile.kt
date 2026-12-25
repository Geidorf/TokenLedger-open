package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerStroke
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.readableOn

/**
 * 来源身份块（重构方案 v2，对齐参考设计）：30dp 圆角方块，身份色淡底 + 同色缩写，
 * 取代原先的 8dp 色点。缩写只是装饰，读屏由整行的合并描述念出完整名称。
 * 墨水屏没有淡底，改成 1dp 黑边加正文色缩写。
 */
@Composable
internal fun V2SourceTile(palette: MobileV2Palette, label: String, color: Color) {
    val shape = RoundedCornerShape(LedgerRadius.lg)
    val eInk = palette.isEInk
    // 方块不随字号变大，缩写最多放到 14dp：再大就放不下两个字母，MiniMax 会只剩一个 M。
    val initialsSize = with(LocalDensity.current) { minOf(LedgerFont.caption.toDp(), 14.dp).toSp() }
    Box(
        modifier = Modifier
            .size(30.dp)
            .clip(shape)
            .then(
                if (eInk) Modifier.border(LedgerStroke.hairline, palette.text, shape)
                else Modifier.background(color.copy(alpha = 0.16f))
            )
            .clearAndSetSemantics { },
        contentAlignment = Alignment.Center
    ) {
        Text(
            sourceTileInitials(label),
            // 身份色直接当小字在浅色下只有 2.8～3.6:1，按色块底色调到至少 4.5:1，色相不变。
            color = if (eInk) palette.text else readableOn(color, color.copy(alpha = 0.16f).compositeOver(palette.surface), palette.text),
            fontSize = initialsSize,
            fontWeight = FontWeight.Bold,
            maxLines = 1
        )
    }
}

/**
 * 身份块缩写：多词名取前两个词的首字母（Claude Code → CC），单个拉丁词取首字母加下一个辅音
 * （Codex → Cd，Gemini → Gm，没有辅音时取前两个字母），中日韩等非拉丁名取第一个字。
 */
internal fun sourceTileInitials(name: String): String {
    val trimmed = name.trim()
    if (trimmed.isEmpty()) return "?"
    val first = trimmed.first()
    if (!first.isLetterOrDigit() || first.code > 0x24F) return trimmed.take(1)
    val words = trimmed.split(Regex("[\\s_\\-./]+")).filter { it.isNotEmpty() }
    if (words.size >= 2) {
        return words.take(2).joinToString("") { it.first().uppercase() }
    }
    val word = words.first()
    val second = word.drop(1).firstOrNull { it.isLetter() && it.lowercaseChar() !in "aeiou" }
        ?: word.getOrNull(1)
        ?: return word.first().uppercase()
    return word.first().uppercase() + second.lowercaseChar()
}
