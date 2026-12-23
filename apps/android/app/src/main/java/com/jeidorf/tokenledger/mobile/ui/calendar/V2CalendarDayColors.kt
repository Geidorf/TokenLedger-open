package com.jeidorf.tokenledger.mobile.ui.calendar

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerColors
import com.jeidorf.tokenledger.mobile.ui.foundation.contrastRatio

// 月面板日期数字的文字色（T10.209）：4 级热力在深色主题下填色本身相当亮（与 primary 同色相），
// 直接套主题的"文字用浅色"直觉会失败（复算：深色 4 级 text 只剩 2.415:1）；改成真的算两个候选
// 各自的对比度，选高的那个，不看主题深浅猜。
// R-69 P1-2：1–3 级是带透明度的 chart-1，必须先按 alpha 合成到月面板底色上再比，否则比的是
// 不透明的 chart-1，浅色 1–3 级与深色 1–2 级会挑错（实测 1.31–3.02:1）。

/**
 * 月面板第 [level] 级日格上的日期数字色：把 `heat[level]` 合成到月面板底色 [LedgerColors.popover]
 * （底部面板的 containerColor）上，再在本主题两个候选里挑对比度高的那个——深色 `page`/`text`，
 * 浅色 `text`/`onPrimaryFill`，墨水屏黑/白。`InsightCalendarMonthsTest` 对三套主题的每一级断言 ≥4.5:1。
 */
internal fun monthPanelDayLabelColor(tokens: LedgerColors, level: Int): Color {
    val fill = tokens.heat[level].compositeOver(tokens.popover)
    return when {
        tokens.isEInk -> heatLevelLabelColor(fill, Color.Black, Color.White)
        tokens.isDark -> heatLevelLabelColor(fill, tokens.page, tokens.text)
        else -> heatLevelLabelColor(fill, tokens.text, tokens.onPrimaryFill)
    }
}

/**
 * 在 [darkCandidate] 与 [lightCandidate] 两个"本主题已有"的候选文字色里，挑对 [fill] 对比度更高的
 * 那个——不是按主题深浅猜，是按两边算出来的比值挑。[fill] 必须是合成后的不透明色，见 [monthPanelDayLabelColor]。
 */
private fun heatLevelLabelColor(fill: Color, darkCandidate: Color, lightCandidate: Color): Color =
    if (contrastRatio(darkCandidate, fill) >= contrastRatio(lightCandidate, fill)) darkCandidate else lightCandidate
