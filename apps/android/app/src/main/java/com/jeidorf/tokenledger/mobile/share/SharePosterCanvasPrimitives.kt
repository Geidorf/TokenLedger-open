package com.jeidorf.tokenledger.mobile.share

import android.graphics.Color

// 海报画布的像素原语：五种版式共用的色板、Lucide 图标（1.17.0，ISC 见
// assets/licenses/share_icons/LUCIDE-ISC.txt）的矢量路径数据，以及两色插值。
// 这里只有纯值与纯函数；写画布的 Paint 原语仍留在 SharePosterRenderer 里共享同一份可变状态。

internal const val WHITE = Color.WHITE
internal const val INK = Color.BLACK
internal val PAPER = Color.rgb(247, 243, 233)
internal val MUTED = Color.rgb(166, 169, 184)
internal val BLUE = Color.rgb(66, 91, 255)
internal val INDIGO = Color.rgb(42, 48, 205)
internal val VIOLET = Color.rgb(110, 50, 244)
internal val MINT = Color.rgb(84, 222, 174)
internal val NEON = Color.rgb(207, 255, 33)
internal val RED = Color.rgb(184, 40, 34)
internal val CYAN = Color.rgb(59, 223, 255)
internal val MAGENTA = Color.rgb(212, 50, 255)
internal val LUCIDE_CALENDAR_DAYS_PATHS = listOf(
    "M8 2v4",
    "M16 2v4",
    "M3 10h18",
    "M8 14h.01",
    "M12 14h.01",
    "M16 14h.01",
    "M8 18h.01",
    "M12 18h.01",
    "M16 18h.01"
)
internal val LUCIDE_CHART_PIE_PATHS = listOf(
    "M21 12c.552 0 1.005-.449.95-.998a10 10 0 0 0-8.953-8.951c-.55-.055-.998.398-.998.95v8a1 1 0 0 0 1 1z",
    "M21.21 15.89A10 10 0 1 1 8 2.83"
)
internal val LUCIDE_PIGGY_BANK_PATHS = listOf(
    "M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z",
    "M16 10h.01",
    "M2 8v1a2 2 0 0 0 2 2h1"
)

internal fun blend(foreground: Int, background: Int, fraction: Float): Int {
    val t = fraction.coerceIn(0f, 1f)
    fun channel(a: Int, b: Int) = (a * t + b * (1f - t)).toInt().coerceIn(0, 255)
    return Color.rgb(
        channel(Color.red(foreground), Color.red(background)),
        channel(Color.green(foreground), Color.green(background)),
        channel(Color.blue(foreground), Color.blue(background))
    )
}
